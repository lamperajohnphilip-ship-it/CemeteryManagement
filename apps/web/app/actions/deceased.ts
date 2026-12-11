'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { requireAdmin, requireRole } from '../../lib/auth';
import {
  calculateAgeAtDeath,
  calculateFinancialStatus,
  evaluateDeceasedDataQuality,
  normalizePersonName,
  parseAndNormalizeGrave,
  parseSafeDate,
} from '../../lib/records-normalizer';
import { normalizeCauseOfDeath } from '../../lib/mortality-analytics';
import { getOrSetServerCache, invalidateServerCache } from '../../lib/server-cache';

// Generate unique Deceased ID (REF_NO)
async function generateUniqueDeceasedId(txClient: any = prisma) {
  const date = new Date();
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');

  for (let i = 0; i < 20; i++) {
    const randomStr = Math.floor(1000 + Math.random() * 9000).toString();
    const refNo = `DEC-${yyyy}${mm}${dd}-${randomStr}`;
    const exists = await txClient.deceasedRecord.findUnique({ where: { REF_NO: refNo } });
    if (!exists) return refNo;
  }
  return `DEC-${yyyy}${mm}${dd}-${Date.now().toString().slice(-5)}`;
}

async function resolvePayorInput(params: {
  payorId?: string | null;
  PAYORS_NAME?: string;
  CONTACT_NO?: string;
  ADDRESS?: string;
}) {
  let resolvedPayorId: string | null = null;
  let resolvedPayorName = 'Unassigned';
  let resolvedContact = params.CONTACT_NO?.trim() || 'N/A';
  let resolvedAddress = params.ADDRESS?.trim() || 'Jasaan, Misamis Oriental';

  if (params.payorId && params.payorId.trim() && params.payorId !== 'unassigned') {
    const existingPayor = await prisma.payor.findUnique({
      where: { id: params.payorId.trim() },
    });
    if (existingPayor) {
      resolvedPayorId = existingPayor.id;
      resolvedPayorName = existingPayor.name;
      if (existingPayor.contactNo && (!resolvedContact || resolvedContact === 'N/A')) {
        resolvedContact = existingPayor.contactNo;
      }
      if (existingPayor.address && (!resolvedAddress || resolvedAddress === 'Jasaan, Misamis Oriental' || resolvedAddress === 'N/A')) {
        resolvedAddress = existingPayor.address;
      }
      return { resolvedPayorId, resolvedPayorName, resolvedContact, resolvedAddress };
    }
  }

  if (params.PAYORS_NAME && params.PAYORS_NAME.trim()) {
    const rawPayorName = normalizePersonName(params.PAYORS_NAME);
    const lower = rawPayorName.toLowerCase();
    const isUnassignedPlaceholder =
      !rawPayorName ||
      lower === 'unassigned' ||
      lower === 'none' ||
      lower === 'unknown' ||
      lower === 'n/a' ||
      lower === 'no payor' ||
      lower === 'to be assigned';

    if (!isUnassignedPlaceholder) {
      resolvedPayorName = rawPayorName;
      let payor = await prisma.payor.findFirst({
        where: { name: { equals: rawPayorName, mode: 'insensitive' } },
      });
      if (!payor) {
        payor = await prisma.payor.create({
          data: {
            name: rawPayorName,
            contactNo: resolvedContact !== 'N/A' ? resolvedContact : null,
            address: resolvedAddress !== 'N/A' ? resolvedAddress : null,
          },
        });
      } else {
        const patchData: { contactNo?: string; address?: string } = {};
        if (!payor.contactNo && resolvedContact && resolvedContact !== 'N/A') {
          patchData.contactNo = resolvedContact;
        }
        if (!payor.address && resolvedAddress && resolvedAddress !== 'N/A') {
          patchData.address = resolvedAddress;
        }
        if (Object.keys(patchData).length > 0) {
          payor = await prisma.payor.update({
            where: { id: payor.id },
            data: patchData,
          });
        }
      }
      resolvedPayorId = payor.id;
      resolvedPayorName = payor.name;
    }
  }

  return { resolvedPayorId, resolvedPayorName, resolvedContact, resolvedAddress };
}

export interface AddDeceasedInput {
  REF_NO?: string;
  PAYORS_NAME?: string;
  CONTACT_NO?: string;
  NAME_OF_DECEASED: string;
  ADDRESS?: string;
  DATE_OF_BIRTH?: string | null;
  DATE_OF_DEATH?: string | null;
  burialDate?: string | null;
  YEAR?: number;
  TOTAL_DUE?: number;
  PAID?: number;
  REMARKS?: string;
  additionalInfo?: string;
  gender?: string;
  ageAtDeath?: number | null;
  civilStatus?: string;
  nationality?: string;
  causeOfDeath?: string | null;
  payorId?: string | null;
  sectionBlock?: string;
  lotNumber?: string;
  graveLocation?: string;
  graveStatus?: string;
  relationship?: string;
  annualRentalRate?: number;
  lastPaymentYear?: number;
  allowDuplicate?: boolean;
}

export async function addDeceasedRecord(data: AddDeceasedInput) {
  try {
    const admin = await requireAdmin();

    // 1. Input normalization & required validation
    const cleanName = normalizePersonName(data.NAME_OF_DECEASED);
    if (!cleanName || cleanName.length < 2) {
      throw new Error('Deceased full name is required.');
    }

    const dob = parseSafeDate(data.DATE_OF_BIRTH);
    const dod = parseSafeDate(data.DATE_OF_DEATH);
    const burial = parseSafeDate(data.burialDate);

    const todayEndUtc = new Date();
    todayEndUtc.setUTCHours(23, 59, 59, 999);
    if (dob && dob.getTime() > todayEndUtc.getTime()) {
      throw new Error('Date of Birth cannot be in the future.');
    }
    if (dod && dod.getTime() > todayEndUtc.getTime()) {
      throw new Error('Date of Death cannot be in the future.');
    }
    if (dob && dod && dod.getTime() < dob.getTime()) {
      throw new Error('Date of Death cannot be earlier than Date of Birth.');
    }
    if (dod && burial && burial.getTime() < dod.getTime()) {
      throw new Error('Burial Date cannot be earlier than Date of Death.');
    }

    const grave = parseAndNormalizeGrave({
      graveLocation: data.graveLocation || data.REMARKS,
      sectionBlock: data.sectionBlock,
      lotNumber: data.lotNumber,
    });

    if (grave.graveLocation === 'Unassigned Plot' && !data.graveLocation && !data.sectionBlock && !data.lotNumber) {
      throw new Error('Section/Block or Grave/Lot Number is required.');
    }

    // 2. Duplicate prevention check (same normalized name + same DOD or same exact name without confirmation)
    if (!data.allowDuplicate) {
      const potentialDuplicates = await prisma.deceasedRecord.findMany({
        where: {
          NOT: { isArchived: true },
          NAME_OF_DECEASED: { equals: cleanName, mode: 'insensitive' },
        },
        select: { id: true, REF_NO: true, NAME_OF_DECEASED: true, DATE_OF_DEATH: true, graveLocation: true },
      });

      if (potentialDuplicates.length > 0) {
        const exactMatch = potentialDuplicates.find((dup) => {
          if (!dod || !dup.DATE_OF_DEATH) return true;
          return dup.DATE_OF_DEATH.toISOString().slice(0, 10) === dod.toISOString().slice(0, 10);
        });
        if (exactMatch) {
          throw new Error(
            `Duplicate prevented: "${exactMatch.NAME_OF_DECEASED}" (${exactMatch.REF_NO}, ${exactMatch.graveLocation || 'Plot N/A'}) already exists in Deceased Information.`
          );
        }
      }
    }

    // 3. Financial calculation
    const rawDue = parseFloat(data.TOTAL_DUE as any) || 0;
    const rawPaid = parseFloat(data.PAID as any) || 0;
    if (rawDue < 0 || rawPaid < 0) {
      throw new Error('Fee and payment amounts cannot be negative.');
    }
    if (rawPaid > rawDue && rawDue > 0) {
      throw new Error('Initial payment cannot exceed total fee due.');
    }
    const { totalDue, totalPaid: paid, balance, status } = calculateFinancialStatus(rawDue, rawPaid);

    // 4. Compute age at death & year
    const computedAge =
      data.ageAtDeath !== undefined && data.ageAtDeath !== null && Number.isFinite(Number(data.ageAtDeath))
        ? Number(data.ageAtDeath)
        : calculateAgeAtDeath(dob, dod);

    const year = parseInt(data.YEAR as any) || (dod ? dod.getUTCFullYear() : burial ? burial.getUTCFullYear() : new Date().getFullYear());
    const annualRate = data.annualRentalRate && Number(data.annualRentalRate) > 0 ? Number(data.annualRentalRate) : 500;
    const lastPayYear = data.lastPaymentYear ? parseInt(data.lastPaymentYear as any) : year;

    // 5. Resolve Deceased ID (REF_NO)
    let refNo = data.REF_NO?.trim();
    if (refNo) {
      const existingRef = await prisma.deceasedRecord.findUnique({ where: { REF_NO: refNo } });
      if (existingRef) {
        throw new Error(`Deceased ID "${refNo}" is already assigned to "${existingRef.NAME_OF_DECEASED}".`);
      }
    } else {
      refNo = await generateUniqueDeceasedId();
    }

    // 6. Resolve Payor association (does NOT auto-create payor if Unassigned)
    const { resolvedPayorId, resolvedPayorName, resolvedContact, resolvedAddress } = await resolvePayorInput({
      payorId: data.payorId,
      PAYORS_NAME: data.PAYORS_NAME,
      CONTACT_NO: data.CONTACT_NO,
      ADDRESS: data.ADDRESS,
    });

    const graveStatus =
      data.graveStatus && data.graveStatus.trim()
        ? data.graveStatus.trim()
        : grave.isVerifiedFormat
          ? 'Occupied'
          : 'Needs Verification';

    const genderClean = data.gender?.trim() || 'Unknown';
    const rel = data.relationship?.trim() || 'Relative';

    const quality = evaluateDeceasedDataQuality({
      REF_NO: refNo,
      NAME_OF_DECEASED: cleanName,
      DATE_OF_BIRTH: dob,
      DATE_OF_DEATH: dod,
      burialDate: burial,
      gender: genderClean,
      sectionBlock: grave.sectionBlock,
      lotNumber: grave.lotNumber,
      graveLocation: grave.graveLocation,
      graveStatus,
      payorId: resolvedPayorId,
      PAYORS_NAME: resolvedPayorName,
      CONTACT_NO: resolvedContact,
      TOTAL_DUE: totalDue,
      PAID: paid,
      BALANCE: balance,
      STATUS: status,
    });

    // 7. Atomic DB write: create DeceasedRecord + genuine PaymentRecord ONLY if paid > 0
    const record = await prisma.$transaction(async (tx) => {
      const decRecord = await tx.deceasedRecord.create({
        data: {
          REF_NO: refNo!,
          PAYORS_NAME: resolvedPayorName,
          CONTACT_NO: resolvedContact,
          NAME_OF_DECEASED: cleanName,
          ADDRESS: resolvedAddress,
          DATE_OF_BIRTH: dob,
          DATE_OF_DEATH: dod,
          YEAR: year,
          TOTAL_DUE: totalDue,
          PAID: paid,
          BALANCE: balance,
          STATUS: status,
          REMARKS: data.REMARKS?.trim() || grave.graveLocation,
          gender: genderClean,
          ageAtDeath: computedAge,
          burialDate: burial,
          sectionBlock: grave.sectionBlock,
          lotNumber: grave.lotNumber,
          graveLocation: grave.graveLocation,
          graveStatus,
          civilStatus: data.civilStatus?.trim() || null,
          nationality: data.nationality?.trim() || 'Filipino',
          additionalInfo: data.additionalInfo?.trim() || null,
          needsReview: quality.needsReview,
          reviewFlags: quality.reviewFlags,
          dataVerified: !quality.needsReview,
          payorId: resolvedPayorId,
          annualRentalRate: annualRate,
          lastPaymentYear: lastPayYear,
          lastPaymentDate: paid > 0 ? new Date() : null,
          relationship: rel,
        },
        include: {
          payor: true,
          payments: true,
        },
      });

      if (paid > 0) {
        const paymentRef = `PAY-${refNo!.replace(/^(REF|DEC)-/, '')}`;
        await tx.paymentRecord.create({
          data: {
            REF_NO: paymentRef,
            PAYORS_NAME: resolvedPayorName,
            CONTACT_NO: resolvedContact !== 'N/A' ? resolvedContact : null,
            NAME_OF_DECEASED: cleanName,
            ADDRESS: resolvedAddress !== 'N/A' ? resolvedAddress : null,
            DATE_OF_BIRTH: dob,
            DATE_OF_DEATH: dod,
            YEAR: year,
            yearCoveredStart: year,
            yearCoveredEnd: year,
            TOTAL_DUE: totalDue,
            PAID: paid,
            BALANCE: balance,
            STATUS: status,
            REMARKS: data.additionalInfo?.trim() || 'Initial burial registration payment',
            reviewNotes: `Recorded by: ${admin.name || admin.email || 'Administrator'}`,
            METHOD: 'Cash',
            DATE_PAID: new Date().toISOString().split('T')[0],
            deceasedRecordId: decRecord.id,
            payorId: resolvedPayorId,
            graveLocation: grave.graveLocation,
            sectionBlock: grave.sectionBlock,
            lotNumber: grave.lotNumber,
            relationship: rel,
            paymentType: 'INITIAL_FEE',
            isPlaceholder: false,
          },
        });
      }

      const cleanCause = normalizeCauseOfDeath(data.causeOfDeath);
      if (cleanCause) {
        await tx.$executeRaw`UPDATE deceased_records SET "causeOfDeath" = ${cleanCause} WHERE id = ${decRecord.id}`;
      }

      return { ...decRecord, causeOfDeath: cleanCause };
    });

    // Optional SMS notification if a real payor mobile number was provided
    if (resolvedContact && resolvedContact !== 'N/A' && resolvedPayorId) {
      try {
        const { sendSmsNotification } = await import('./sms');
        const lotInfo = grave.graveLocation && grave.graveLocation !== 'Unassigned Plot' ? `, ${grave.graveLocation}` : '';
        const burialSms = `Dear ${resolvedPayorName}, the burial record for ${cleanName} (Deceased ID: ${refNo}${lotInfo}) has been registered. - Jasaan Cemetery`;
        await sendSmsNotification({
          recipient: resolvedContact,
          recipientName: resolvedPayorName,
          message: burialSms,
          type: 'BURIAL_RECORDED',
          sentBy: admin.name || 'System Administrator',
          deceasedRecordId: record.id,
          payorId: resolvedPayorId,
        });
      } catch (smsErr) {
        console.warn('Burial confirmation SMS warning:', smsErr);
      }
    }

    invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/payors');
    revalidatePath('/admin/cemetery-overview');
    revalidatePath('/admin/sms');
    revalidatePath('/admin/analytics');
    return { success: true, record };
  } catch (error: any) {
    console.error('Error adding deceased record:', error);
    return { success: false, error: error.message || 'Failed to create deceased record.' };
  }
}

export async function getDeceasedRecords() {
  try {
    const records = await getOrSetServerCache(
      'deceased:active:list',
      30_000,
      ['deceased', 'payments', 'payors'],
      () =>
        prisma.deceasedRecord.findMany({
          where: { NOT: { isArchived: true } },
          select: {
            id: true,
            REF_NO: true,
            PAYORS_NAME: true,
            CONTACT_NO: true,
            NAME_OF_DECEASED: true,
            ADDRESS: true,
            DATE_OF_BIRTH: true,
            DATE_OF_DEATH: true,
            YEAR: true,
            TOTAL_DUE: true,
            PAID: true,
            BALANCE: true,
            STATUS: true,
            REMARKS: true,
            gender: true,
            ageAtDeath: true,
            burialDate: true,
            sectionBlock: true,
            lotNumber: true,
            graveLocation: true,
            graveStatus: true,
            civilStatus: true,
            nationality: true,
            causeOfDeath: true,
            additionalInfo: true,
            needsReview: true,
            reviewFlags: true,
            dataVerified: true,
            payorId: true,
            relationship: true,
            annualRentalRate: true,
            lastPaymentYear: true,
            lastPaymentDate: true,
            createdAt: true,
            payor: {
              select: { id: true, name: true, contactNo: true, address: true },
            },
            payments: {
              where: { NOT: { isArchived: true } },
              select: {
                id: true,
                REF_NO: true,
                DATE_PAID: true,
                PAID: true,
                OR_NO: true,
                METHOD: true,
                REMARKS: true,
                createdAt: true,
              },
              orderBy: { createdAt: 'desc' },
            },
            _count: {
              select: { smsNotifications: true },
            },
          },
          orderBy: { createdAt: 'desc' },
        })
    );
    return { success: true, records };
  } catch (error: any) {
    console.error('Error fetching deceased records:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Lightweight projection of active deceased records for dropdown pickers & modals
 * (Payment Records, Inquiries). Avoids joining payments or SMS counts.
 */
export async function getDeceasedOptionsForSelect() {
  try {
    await requireAdmin();
    const records = await getOrSetServerCache(
      'deceased:options:select',
      30_000,
      ['deceased', 'payors'],
      () =>
        prisma.deceasedRecord.findMany({
          where: { NOT: { isArchived: true } },
          select: {
            id: true,
            REF_NO: true,
            NAME_OF_DECEASED: true,
            DATE_OF_BIRTH: true,
            DATE_OF_DEATH: true,
            burialDate: true,
            sectionBlock: true,
            lotNumber: true,
            graveLocation: true,
            graveStatus: true,
            payorId: true,
            PAYORS_NAME: true,
            CONTACT_NO: true,
            ADDRESS: true,
            annualRentalRate: true,
            payor: {
              select: { id: true, name: true, contactNo: true, address: true },
            },
          },
          orderBy: { NAME_OF_DECEASED: 'asc' },
        })
    );
    return { success: true, records };
  } catch (error: any) {
    console.error('Error fetching deceased options:', error);
    return { success: false, records: [], error: error.message };
  }
}

export async function getArchivedRecords() {
  try {
    await requireAdmin();
    const records = await getOrSetServerCache(
      'deceased:archived:list',
      30_000,
      ['deceased'],
      () =>
        prisma.deceasedRecord.findMany({
          where: { isArchived: true },
          select: {
            id: true,
            REF_NO: true,
            PAYORS_NAME: true,
            CONTACT_NO: true,
            NAME_OF_DECEASED: true,
            ADDRESS: true,
            DATE_OF_BIRTH: true,
            DATE_OF_DEATH: true,
            graveLocation: true,
            TOTAL_DUE: true,
            PAID: true,
            BALANCE: true,
            STATUS: true,
            REMARKS: true,
            archivedAt: true,
            archiveReason: true,
            payor: { select: { id: true, name: true } },
          },
          orderBy: { archivedAt: 'desc' },
        })
    );
    return { success: true, records };
  } catch (error: any) {
    console.error('Error fetching archived records:', error);
    return { success: false, error: error.message };
  }
}

export async function updateDeceasedRecord(
  id: string,
  data: Partial<{
    REF_NO: string;
    PAYORS_NAME: string;
    CONTACT_NO: string;
    NAME_OF_DECEASED: string;
    ADDRESS: string;
    DATE_OF_BIRTH: string | null;
    DATE_OF_DEATH: string | null;
    burialDate: string | null;
    YEAR: number;
    TOTAL_DUE: number;
    PAID: number;
    REMARKS: string;
    additionalInfo: string;
    gender: string;
    ageAtDeath: number | null;
    civilStatus: string;
    nationality: string;
    causeOfDeath: string | null;
    payorId: string | null;
    sectionBlock: string;
    lotNumber: string;
    graveLocation: string;
    graveStatus: string;
    relationship: string;
    annualRentalRate: number;
    lastPaymentYear: number;
    dataVerified: boolean;
  }>
) {
  try {
    await requireAdmin();

    const existing = await prisma.deceasedRecord.findUnique({ where: { id } });
    if (!existing) throw new Error('Deceased record not found.');

    // Validate & prevent REF_NO collision if REF_NO edited
    let nextRefNo = existing.REF_NO;
    if (data.REF_NO !== undefined && data.REF_NO.trim() && data.REF_NO.trim() !== existing.REF_NO) {
      const collision = await prisma.deceasedRecord.findUnique({ where: { REF_NO: data.REF_NO.trim() } });
      if (collision && collision.id !== id) {
        throw new Error(`Deceased ID "${data.REF_NO.trim()}" is already used by "${collision.NAME_OF_DECEASED}".`);
      }
      nextRefNo = data.REF_NO.trim();
    }

    // Name validation & duplicate check
    const nextName =
      data.NAME_OF_DECEASED !== undefined ? normalizePersonName(data.NAME_OF_DECEASED) : existing.NAME_OF_DECEASED;
    if (!nextName || nextName.length < 2) {
      throw new Error('Deceased full name cannot be empty.');
    }

    const nextDob = data.DATE_OF_BIRTH !== undefined ? parseSafeDate(data.DATE_OF_BIRTH) : existing.DATE_OF_BIRTH;
    const nextDod = data.DATE_OF_DEATH !== undefined ? parseSafeDate(data.DATE_OF_DEATH) : existing.DATE_OF_DEATH;
    const nextBurial = data.burialDate !== undefined ? parseSafeDate(data.burialDate) : existing.burialDate;

    if (nextDob && nextDod && nextDod.getTime() < nextDob.getTime()) {
      throw new Error('Date of Death cannot precede Date of Birth.');
    }
    if (nextDod && nextBurial && nextBurial.getTime() < nextDod.getTime()) {
      throw new Error('Burial Date cannot precede Date of Death.');
    }

    const rawDue = data.TOTAL_DUE !== undefined ? parseFloat(data.TOTAL_DUE as any) : existing.TOTAL_DUE;
    const rawPaid = data.PAID !== undefined ? parseFloat(data.PAID as any) : existing.PAID;
    if (rawDue < 0 || rawPaid < 0) {
      throw new Error('Fee and payment amounts cannot be negative.');
    }

    const { totalDue, totalPaid: paid, balance, status } = calculateFinancialStatus(rawDue, rawPaid);

    // Grave parsing & syncing
    const grave = parseAndNormalizeGrave({
      graveLocation: data.graveLocation !== undefined ? data.graveLocation : existing.graveLocation,
      sectionBlock: data.sectionBlock !== undefined ? data.sectionBlock : existing.sectionBlock,
      lotNumber: data.lotNumber !== undefined ? data.lotNumber : existing.lotNumber,
    });

    const nextGraveStatus =
      data.graveStatus !== undefined
        ? data.graveStatus.trim()
        : grave.isVerifiedFormat
          ? existing.graveStatus === 'Needs Verification' || !existing.graveStatus
            ? 'Occupied'
            : existing.graveStatus
          : 'Needs Verification';

    const nextAge =
      data.ageAtDeath !== undefined
        ? data.ageAtDeath === null
          ? calculateAgeAtDeath(nextDob, nextDod)
          : Number(data.ageAtDeath)
        : calculateAgeAtDeath(nextDob, nextDod);

    // Resolve Payor association cleanly
    let nextPayorId: string | null = existing.payorId;
    let nextPayorName: string = existing.PAYORS_NAME;
    let nextContact: string = data.CONTACT_NO !== undefined ? data.CONTACT_NO.trim() : existing.CONTACT_NO;
    let nextAddress: string = data.ADDRESS !== undefined ? data.ADDRESS.trim() : existing.ADDRESS;

    if (data.payorId !== undefined && data.payorId !== null && data.payorId.trim() !== '' && data.payorId !== 'unassigned') {
      const payor = await prisma.payor.findUnique({ where: { id: data.payorId.trim() } });
      if (payor) {
        nextPayorId = payor.id;
        nextPayorName = payor.name;
        if (payor.contactNo && !data.CONTACT_NO) nextContact = payor.contactNo;
        if (payor.address && !data.ADDRESS) nextAddress = payor.address;
      }
    } else if (data.PAYORS_NAME !== undefined) {
      const resolved = await resolvePayorInput({
        PAYORS_NAME: data.PAYORS_NAME,
        CONTACT_NO: nextContact,
        ADDRESS: nextAddress,
      });
      nextPayorId = resolved.resolvedPayorId;
      nextPayorName = resolved.resolvedPayorName;
    } else if (data.payorId === null || data.payorId === '' || data.payorId === 'unassigned') {
      nextPayorId = null;
      nextPayorName = 'Unassigned';
    }

    const nextGender = data.gender !== undefined ? data.gender.trim() : existing.gender;
    const nextCivilStatus = data.civilStatus !== undefined ? data.civilStatus.trim() || null : existing.civilStatus;
    const nextNationality = data.nationality !== undefined ? data.nationality.trim() || 'Filipino' : existing.nationality;
    const nextAdditionalInfo = data.additionalInfo !== undefined ? data.additionalInfo.trim() || null : existing.additionalInfo;
    const nextRemarks = data.REMARKS !== undefined ? data.REMARKS.trim() : existing.REMARKS;
    const nextRel = data.relationship !== undefined ? data.relationship.trim() : existing.relationship;

    const quality = evaluateDeceasedDataQuality({
      REF_NO: nextRefNo,
      NAME_OF_DECEASED: nextName,
      DATE_OF_BIRTH: nextDob,
      DATE_OF_DEATH: nextDod,
      burialDate: nextBurial,
      gender: nextGender,
      sectionBlock: grave.sectionBlock,
      lotNumber: grave.lotNumber,
      graveLocation: grave.graveLocation,
      graveStatus: nextGraveStatus,
      payorId: nextPayorId,
      PAYORS_NAME: nextPayorName,
      CONTACT_NO: nextContact,
      TOTAL_DUE: totalDue,
      PAID: paid,
      BALANCE: balance,
      STATUS: status,
    });

    const isVerified = data.dataVerified !== undefined ? data.dataVerified : !quality.needsReview;

    const record = await prisma.$transaction(async (tx) => {
      const updated = await tx.deceasedRecord.update({
        where: { id },
        data: {
          REF_NO: nextRefNo,
          PAYORS_NAME: nextPayorName,
          CONTACT_NO: nextContact || 'N/A',
          NAME_OF_DECEASED: nextName,
          ADDRESS: nextAddress || 'Jasaan, Misamis Oriental',
          DATE_OF_BIRTH: nextDob,
          DATE_OF_DEATH: nextDod,
          YEAR: data.YEAR !== undefined ? parseInt(data.YEAR as any) : existing.YEAR,
          TOTAL_DUE: totalDue,
          PAID: paid,
          BALANCE: balance,
          STATUS: status,
          REMARKS: nextRemarks,
          gender: nextGender,
          ageAtDeath: nextAge,
          burialDate: nextBurial,
          sectionBlock: grave.sectionBlock,
          lotNumber: grave.lotNumber,
          graveLocation: grave.graveLocation,
          graveStatus: nextGraveStatus,
          civilStatus: nextCivilStatus,
          nationality: nextNationality,
          additionalInfo: nextAdditionalInfo,
          needsReview: data.dataVerified === true ? false : quality.needsReview,
          reviewFlags: data.dataVerified === true ? [] : quality.reviewFlags,
          dataVerified: isVerified,
          payorId: nextPayorId,
          relationship: nextRel,
          annualRentalRate: data.annualRentalRate !== undefined ? parseFloat(data.annualRentalRate as any) : existing.annualRentalRate,
          lastPaymentYear: data.lastPaymentYear !== undefined ? parseInt(data.lastPaymentYear as any) : existing.lastPaymentYear,
        },
        include: {
          payor: true,
          payments: { where: { NOT: { isArchived: true } }, orderBy: { createdAt: 'desc' } },
        },
      });

      // Synchronize ALL connected payment records so changes reflect immediately in Payment Records
      await tx.paymentRecord.updateMany({
        where: { deceasedRecordId: id },
        data: {
          payorId: nextPayorId,
          PAYORS_NAME: nextPayorName,
          NAME_OF_DECEASED: nextName,
          CONTACT_NO: nextContact && nextContact !== 'N/A' ? nextContact : null,
          ADDRESS: nextAddress && nextAddress !== 'N/A' ? nextAddress : null,
          DATE_OF_BIRTH: nextDob,
          DATE_OF_DEATH: nextDod,
          graveLocation: grave.graveLocation,
          sectionBlock: grave.sectionBlock,
          lotNumber: grave.lotNumber,
          relationship: nextRel,
        },
      });

      // Update any placeholder assessment ledger amounts to mirror edited fee
      await tx.paymentRecord.updateMany({
        where: { deceasedRecordId: id, isPlaceholder: true },
        data: {
          TOTAL_DUE: totalDue,
          PAID: paid,
          BALANCE: balance,
          STATUS: status,
        },
      });

      if (data.causeOfDeath !== undefined) {
        const cleanCause = normalizeCauseOfDeath(data.causeOfDeath);
        await tx.$executeRaw`UPDATE deceased_records SET "causeOfDeath" = ${cleanCause} WHERE id = ${id}`;
        return { ...updated, causeOfDeath: cleanCause };
      }

      return updated;
    });

    invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/payors');
    revalidatePath('/admin/cemetery-overview');
    revalidatePath('/admin/sms');
    revalidatePath('/admin/analytics');
    return { success: true, record };
  } catch (error: any) {
    console.error('Error updating deceased record:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Allows the admin to manually verify a flagged record after reviewing it.
 */
export async function markDeceasedRecordVerified(id: string) {
  try {
    await requireAdmin();
    const record = await prisma.deceasedRecord.update({
      where: { id },
      data: {
        needsReview: false,
        dataVerified: true,
        reviewFlags: [],
      },
    });
    invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/sms');
    return { success: true, record };
  } catch (error: any) {
    console.error('Error marking deceased verified:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Runs a comprehensive non-destructive Data Validation & Integrity Audit across Deceased & Payment Records.
 */
export async function runDataIntegrityAudit() {
  try {
    await requireAdmin();

    const records = await prisma.deceasedRecord.findMany({
      include: { payor: true, payments: { where: { NOT: { isArchived: true } } } },
    });

    const nameSeen = new Map<string, number>();
    const plotOccupied = new Map<string, number>();
    for (const r of records) {
      if (r.isArchived) continue;
      const nk = r.NAME_OF_DECEASED.trim().toLowerCase();
      nameSeen.set(nk, (nameSeen.get(nk) || 0) + 1);
      if (r.graveLocation && r.graveLocation !== 'Unassigned Plot') {
        const gk = r.graveLocation.trim().toLowerCase();
        plotOccupied.set(gk, (plotOccupied.get(gk) || 0) + 1);
      }
    }

    let flaggedCount = 0;
    let verifiedCount = 0;
    let syncedLinks = 0;

    for (const r of records) {
      const grave = parseAndNormalizeGrave({
        graveLocation: r.graveLocation,
        sectionBlock: r.sectionBlock,
        lotNumber: r.lotNumber,
      });
      const quality = evaluateDeceasedDataQuality({
        REF_NO: r.REF_NO,
        NAME_OF_DECEASED: r.NAME_OF_DECEASED,
        DATE_OF_BIRTH: r.DATE_OF_BIRTH,
        DATE_OF_DEATH: r.DATE_OF_DEATH,
        burialDate: r.burialDate,
        gender: r.gender,
        sectionBlock: grave.sectionBlock,
        lotNumber: grave.lotNumber,
        graveLocation: grave.graveLocation,
        graveStatus: r.graveStatus,
        payorId: r.payorId,
        PAYORS_NAME: r.PAYORS_NAME,
        CONTACT_NO: r.CONTACT_NO,
        TOTAL_DUE: r.TOTAL_DUE,
        PAID: r.PAID,
        BALANCE: r.BALANCE,
        STATUS: r.STATUS,
        existingFlags: r.reviewFlags,
      });

      if (!r.isArchived && (nameSeen.get(r.NAME_OF_DECEASED.trim().toLowerCase()) || 0) > 1) {
        if (!quality.reviewFlags.includes('Possible Duplicate Deceased Name')) {
          quality.reviewFlags.push('Possible Duplicate Deceased Name');
        }
      }
      if (
        !r.isArchived &&
        grave.isVerifiedFormat &&
        (plotOccupied.get(grave.graveLocation.toLowerCase()) || 0) > 1
      ) {
        if (!quality.reviewFlags.includes('Multiple Deceased Assigned to Same Plot')) {
          quality.reviewFlags.push('Multiple Deceased Assigned to Same Plot');
        }
      }

      const needsReview = quality.reviewFlags.length > 0;
      if (needsReview) flaggedCount++;
      else verifiedCount++;

      await prisma.deceasedRecord.update({
        where: { id: r.id },
        data: {
          sectionBlock: grave.sectionBlock,
          lotNumber: grave.lotNumber,
          graveLocation: grave.graveLocation,
          ageAtDeath: calculateAgeAtDeath(r.DATE_OF_BIRTH, r.DATE_OF_DEATH),
          needsReview,
          reviewFlags: quality.reviewFlags,
          dataVerified: !needsReview,
        },
      });

      // Ensure connected payment records always reflect latest Deceased metadata
      const syncRes = await prisma.paymentRecord.updateMany({
        where: { deceasedRecordId: r.id },
        data: {
          NAME_OF_DECEASED: r.NAME_OF_DECEASED,
          PAYORS_NAME: r.payor?.name || r.PAYORS_NAME,
          payorId: r.payorId,
          DATE_OF_BIRTH: r.DATE_OF_BIRTH,
          DATE_OF_DEATH: r.DATE_OF_DEATH,
          graveLocation: grave.graveLocation,
          sectionBlock: grave.sectionBlock,
          lotNumber: grave.lotNumber,
        },
      });
      syncedLinks += syncRes.count;
    }

    invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/cemetery-overview');
    revalidatePath('/admin/sms');

    return {
      success: true,
      summary: {
        totalScanned: records.length,
        flaggedCount,
        verifiedCount,
        syncedLinks,
      },
    };
  } catch (error: any) {
    console.error('Error running data integrity audit:', error);
    return { success: false, error: error.message || 'Audit failed.' };
  }
}

/**
 * Safe Structured Excel/CSV Bulk Import that detects column headers flexibly and prevents field shifting.
 */
export async function bulkImportDeceasedRecords(rows: Array<Record<string, any>>) {
  try {
    await requireAdmin();
    if (!Array.isArray(rows) || rows.length === 0) {
      return { success: false, error: 'No rows provided for import.' };
    }

    let imported = 0;
    let skippedDuplicates = 0;
    const errors: string[] = [];

    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      if (!row) continue;

      const rawName = String(row.NAME_OF_DECEASED || row.deceased || '').trim();
      if (!rawName) continue;

      const res = await addDeceasedRecord({
        REF_NO: row.REF_NO || undefined,
        PAYORS_NAME: row.PAYORS_NAME || 'Unassigned',
        CONTACT_NO: row.CONTACT_NO || 'N/A',
        NAME_OF_DECEASED: rawName,
        ADDRESS: row.ADDRESS || 'Jasaan, Misamis Oriental',
        DATE_OF_BIRTH: row.DATE_OF_BIRTH || null,
        DATE_OF_DEATH: row.DATE_OF_DEATH || null,
        burialDate: row.burialDate || null,
        gender: row.gender || 'Unknown',
        sectionBlock: row.sectionBlock || undefined,
        lotNumber: row.lotNumber || undefined,
        graveLocation: row.graveLocation || undefined,
        graveStatus: row.graveStatus || undefined,
        civilStatus: row.civilStatus || undefined,
        nationality: row.nationality || 'Filipino',
        causeOfDeath: row.causeOfDeath || undefined,
        TOTAL_DUE: Number(row.TOTAL_DUE) || 0,
        PAID: Number(row.PAID) || 0,
        additionalInfo: row.additionalInfo || undefined,
        REMARKS: row.REMARKS || undefined,
      });

      if (res.success) {
        imported++;
      } else if (res.error?.includes('Duplicate prevented')) {
        skippedDuplicates++;
      } else {
        errors.push(`Row ${idx + 2} (${rawName}): ${res.error}`);
      }
    }

    return { success: true, imported, skippedDuplicates, errors };
  } catch (error: any) {
    console.error('Error during bulk import:', error);
    return { success: false, error: error.message || 'Import failed.' };
  }
}

/**
 * Fetch list of registered Payors for dropdowns and selection in Deceased Information
 */
export async function getExistingPayorsForSelect() {
  try {
    const payors = await getOrSetServerCache(
      'payors:options:select',
      30_000,
      ['payors', 'deceased'],
      () =>
        prisma.payor.findMany({
          select: {
            id: true,
            name: true,
            contactNo: true,
            address: true,
            _count: {
              select: { deceasedRecords: { where: { NOT: { isArchived: true } } } },
            },
          },
          orderBy: { name: 'asc' },
        })
    );

    return {
      success: true,
      payors: payors.map((p) => ({
        id: p.id,
        name: p.name,
        contactNo: p.contactNo || '',
        address: p.address || '',
        deceasedCount: p._count?.deceasedRecords || 0,
      })),
    };
  } catch (err: any) {
    console.error('Error fetching payors for select:', err);
    return { success: false, payors: [] };
  }
}

export async function archiveDeceasedRecord(id: string, reason?: string) {
  try {
    await requireAdmin();

    await prisma.deceasedRecord.update({
      where: { id },
      data: {
        isArchived: true,
        archivedAt: new Date(),
        archiveReason: reason ? reason.trim() : null,
      },
    });

    invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/cemetery-overview');
    revalidatePath('/admin/sms');
    revalidatePath('/admin/analytics');
    return { success: true };
  } catch (error: any) {
    console.error('Error archiving deceased record:', error);
    return { success: false, error: error.message };
  }
}

export async function unarchiveDeceasedRecord(id: string) {
  try {
    await requireAdmin();

    await prisma.deceasedRecord.update({
      where: { id },
      data: {
        isArchived: false,
        archivedAt: null,
        archiveReason: null,
      },
    });

    invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/cemetery-overview');
    revalidatePath('/admin/sms');
    revalidatePath('/admin/analytics');
    return { success: true };
  } catch (error: any) {
    console.error('Error unarchiving deceased record:', error);
    return { success: false, error: error.message };
  }
}

export async function deleteDeceasedRecord(id: string) {
  try {
    await requireRole(['Super Administrator', 'Cemetery Staff']);

    await prisma.deceasedRecord.delete({
      where: { id },
    });

    invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    return { success: true };
  } catch (error: any) {
    console.error('Error deleting deceased record:', error);
    return { success: false, error: error.message };
  }
}

export async function deleteMultipleDeceasedRecords(ids: string[]) {
  try {
    await requireRole(['Super Administrator']);

    await prisma.deceasedRecord.deleteMany({
      where: { id: { in: ids } },
    });

    invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    return { success: true };
  } catch (error: any) {
    console.error('Error deleting multiple deceased records:', error);
    return { success: false, error: error.message };
  }
}
