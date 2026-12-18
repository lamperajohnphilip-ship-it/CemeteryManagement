'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { requireAdmin, requireRole } from '../../lib/auth';
import {
  calculateAgeAtDeath,
  calculateFinancialStatus,
  evaluateDeceasedDataQuality,
  normalizeAllowedGraveStatus,
  normalizeCemeterySection,
  normalizePersonName,
  parseAndNormalizeGrave,
  parseSafeDate,
} from '../../lib/records-normalizer';
import { normalizeCauseOfDeath } from '../../lib/mortality-analytics';
import { getOrSetServerCache, invalidateServerCache } from '../../lib/server-cache';
import { evaluateDeceasedDueStatus } from '../../lib/due-date-monitor';
import { buildDeceasedRentalTimeline } from '../../lib/rental-timeline';
import { syncDueDateNotifications } from '../../lib/due-date-notifications';
import {
  buildImportRowFingerprint,
  cleanCellString,
  isPlaceholderEmpty,
  parseStrictImportDate,
  parseStrictImportNumber,
  type NormalizedImportPayloadRow,
} from '../../lib/deceased-import';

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
  isBulkImport?: boolean;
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

    if (
      !data.isBulkImport &&
      grave.graveLocation === 'Unassigned Plot' &&
      !data.graveLocation &&
      !data.sectionBlock &&
      !data.lotNumber
    ) {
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

    // 3. Financial calculation (Total Assessment strictly excludes Initial Payment)
    const rawDue = parseFloat(data.TOTAL_DUE as any) || 0;
    const rawPaid = parseFloat(data.PAID as any) || 0;
    if (rawDue < 0 || rawPaid < 0) {
      throw new Error('Fee and payment amounts cannot be negative.');
    }
    if (!data.isBulkImport && rawPaid > rawDue) {
      throw new Error(
        `Initial payment (₱${rawPaid.toLocaleString('en-PH', { minimumFractionDigits: 2 })}) cannot exceed Total Assessment (₱${rawDue.toLocaleString('en-PH', { minimumFractionDigits: 2 })}). Enter cemetery fees only in Total Assessment.`
      );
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

    // Validate Cemetery Section (Lower Cemetery / Upper Cemetery only for new manual registrations)
    if (!data.isBulkImport && grave.sectionBlock) {
      const normalizedSec = normalizeCemeterySection(grave.sectionBlock);
      if (!normalizedSec) {
        throw new Error('Please select a valid cemetery section: Lower Cemetery or Upper Cemetery.');
      }
      grave.sectionBlock = normalizedSec;
      grave.graveLocation = grave.lotNumber ? `${normalizedSec} - ${grave.lotNumber}` : normalizedSec;
    }

    const rawStatusInput = data.graveStatus?.trim() || '';
    if (rawStatusInput.toLowerCase() === 'reserved') {
      throw new Error('Reserved grave status is no longer supported. Choose Occupied or Available.');
    }
    const graveStatus = normalizeAllowedGraveStatus(rawStatusInput) || 'Occupied';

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

      let createdPayment: any = null;
      if (paid > 0) {
        const paymentRef = `PAY-${refNo!.replace(/^(REF|DEC)-/, '')}`;
        createdPayment = await tx.paymentRecord.create({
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

      return {
        ...decRecord,
        causeOfDeath: cleanCause,
        payments: createdPayment ? [createdPayment, ...(decRecord.payments || [])] : decRecord.payments || [],
        _count: { smsNotifications: 0 },
      };
    });

    // Optional SMS notification if a real payor mobile number was provided (skip for bulk CSV imports)
    if (!data.isBulkImport && resolvedContact && resolvedContact !== 'N/A' && resolvedPayorId) {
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

    if (!data.isBulkImport) {
      invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
      revalidatePath('/admin/deceased-information');
      revalidatePath('/admin/payment-records');
      revalidatePath('/admin/payors');
      revalidatePath('/admin/dashboard');
      revalidatePath('/admin/sms');
      revalidatePath('/admin/analytics');
    }

    const totalDeceased = data.isBulkImport
      ? undefined
      : await prisma.deceasedRecord.count({ where: { NOT: { isArchived: true } } });

    return { success: true, record, totalDeceased };
  } catch (error: any) {
    console.error('Error adding deceased record:', error);
    return { success: false, error: error.message || 'Failed to create deceased record.' };
  }
}

export async function getDeceasedRecords(options?: { bypassCache?: boolean }) {
  try {
    await requireAdmin();
    if (options?.bypassCache) {
      invalidateServerCache('deceased');
    }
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
                DUE_DATE: true,
                PAID: true,
                TOTAL_DUE: true,
                BALANCE: true,
                YEAR: true,
                yearCoveredStart: true,
                yearCoveredEnd: true,
                OR_NO: true,
                METHOD: true,
                REMARKS: true,
                reviewNotes: true,
                paymentType: true,
                isPlaceholder: true,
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
    const enrichedRecords = records.map((rec) => {
      const due = evaluateDeceasedDueStatus(rec, rec.payments);
      return {
        ...rec,
        dueInfo: {
          status: due.status,
          dueDate: due.dueDate,
          dueDateDisplay: due.dueDateDisplay,
          daysRemaining: due.daysRemaining,
          daysRemainingLabel: due.daysRemainingLabel,
          rentalYear: due.rentalYear,
          amountDue: due.amountDue,
          outstandingBalance: due.outstandingBalance,
          unpaidYearsCount: due.unpaidYearsCount,
          unpaidYearsRange: due.unpaidYearsRange,
          isUpcomingWithin7Days: due.isUpcomingWithin7Days,
          isOverdue: due.isOverdue,
          startDateMissing: due.startDateMissing,
        },
      };
    });
    return { success: true, records: enrichedRecords, totalDeceased: enrichedRecords.length };
  } catch (error: any) {
    console.error('Error fetching deceased records:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Public non-PII directory of active deceased records for the citizen grave locator.
 * Excludes payor identities, contact numbers, addresses, and financial balances.
 */
export async function getPublicDeceasedDirectory() {
  try {
    const records = await getOrSetServerCache(
      'deceased:public:directory',
      30_000,
      ['deceased'],
      () =>
        prisma.deceasedRecord.findMany({
          where: { NOT: { isArchived: true } },
          select: {
            id: true,
            REF_NO: true,
            NAME_OF_DECEASED: true,
            DATE_OF_BIRTH: true,
            DATE_OF_DEATH: true,
            graveLocation: true,
            sectionBlock: true,
            lotNumber: true,
            ageAtDeath: true,
            gender: true,
            civilStatus: true,
            nationality: true,
          },
          orderBy: { NAME_OF_DECEASED: 'asc' },
        })
    );
    return { success: true, records };
  } catch (error: any) {
    console.error('Error fetching public deceased directory:', error);
    return { success: false, records: [], error: 'Failed to load directory.' };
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

    // Name validation & duplicate check (allow editing other fields on an existing incomplete record whose name is still missing)
    const nextName =
      data.NAME_OF_DECEASED !== undefined ? normalizePersonName(data.NAME_OF_DECEASED) : existing.NAME_OF_DECEASED;
    if (nextName && nextName.length < 2) {
      throw new Error('Deceased full name must be at least 2 characters.');
    }
    if (!nextName && existing.NAME_OF_DECEASED.trim().length > 0) {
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

    // Validate Cemetery Section if actively changed to a new value (preserve untouched legacy sections safely)
    if (
      data.sectionBlock !== undefined &&
      grave.sectionBlock &&
      grave.sectionBlock.toLowerCase() !== (existing.sectionBlock || '').trim().toLowerCase()
    ) {
      const normalizedSec = normalizeCemeterySection(grave.sectionBlock);
      if (!normalizedSec) {
        throw new Error('Please select a valid cemetery section: Lower Cemetery or Upper Cemetery.');
      }
      grave.sectionBlock = normalizedSec;
      grave.graveLocation = grave.lotNumber ? `${normalizedSec} - ${grave.lotNumber}` : normalizedSec;
    }

    const rawNextStatus = data.graveStatus !== undefined ? data.graveStatus.trim() : undefined;
    if (rawNextStatus && rawNextStatus.toLowerCase() === 'reserved') {
      throw new Error('Reserved grave status is no longer supported. Choose Occupied or Available.');
    }
    const nextGraveStatus =
      rawNextStatus !== undefined
        ? normalizeAllowedGraveStatus(rawNextStatus) ||
          (existing.graveStatus && existing.graveStatus.toLowerCase() !== 'reserved'
            ? existing.graveStatus
            : 'Occupied')
        : existing.graveStatus && existing.graveStatus.toLowerCase() !== 'reserved'
          ? existing.graveStatus
          : 'Occupied';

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

    const nextGender = data.gender !== undefined ? data.gender.trim() || null : existing.gender;
    const nextCivilStatus = data.civilStatus !== undefined ? data.civilStatus.trim() || null : existing.civilStatus;
    const nextNationality = data.nationality !== undefined ? data.nationality.trim() || null : existing.nationality;
    const nextAdditionalInfo = data.additionalInfo !== undefined ? data.additionalInfo.trim() || null : existing.additionalInfo;
    const nextRemarks = data.REMARKS !== undefined ? data.REMARKS.trim() || null : existing.REMARKS;
    const nextRel = data.relationship !== undefined ? data.relationship.trim() || null : existing.relationship;
    const normalizedGraveLocation =
      grave.sectionBlock || grave.lotNumber || (grave.graveLocation && grave.graveLocation !== 'Unassigned Plot')
        ? grave.graveLocation
        : null;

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
          PAYORS_NAME: nextPayorName === 'Unassigned' ? '' : nextPayorName,
          CONTACT_NO: nextContact,
          NAME_OF_DECEASED: nextName,
          ADDRESS: nextAddress,
          DATE_OF_BIRTH: nextDob,
          DATE_OF_DEATH: nextDod,
          YEAR:
            data.YEAR !== undefined
              ? parseInt(data.YEAR as any)
              : nextDod
                ? nextDod.getUTCFullYear()
                : nextBurial
                  ? nextBurial.getUTCFullYear()
                  : existing.YEAR,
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
          graveLocation: normalizedGraveLocation,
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
          _count: { select: { smsNotifications: true } },
        },
      });

      // If rental-affecting fields (burialDate, DATE_OF_DEATH, YEAR, annualRentalRate) changed,
      // recompute canonical financial totals directly from the rental timeline so stored columns stay synced.
      const rentalFieldChanged =
        data.burialDate !== undefined ||
        data.DATE_OF_DEATH !== undefined ||
        data.YEAR !== undefined ||
        data.annualRentalRate !== undefined;

      if (rentalFieldChanged && !data.TOTAL_DUE) {
        const tl = buildDeceasedRentalTimeline(updated, updated.payments || []);
        const s = tl.summary;
        const dbStatus =
          s.overallStatus === 'Paid'
            ? 'PAID'
            : s.overallStatus === 'Partially Paid'
              ? 'PARTIAL'
              : 'UNPAID';
        await tx.deceasedRecord.update({
          where: { id },
          data: {
            TOTAL_DUE: s.totalFeesDueToDate,
            PAID: s.totalAmountPaid,
            BALANCE: s.totalOutstandingBalance,
            STATUS: dbStatus,
            lastPaymentYear: s.lastFullyPaidYear ?? updated.lastPaymentYear,
          },
        });
        updated.TOTAL_DUE = s.totalFeesDueToDate;
        updated.PAID = s.totalAmountPaid;
        updated.BALANCE = s.totalOutstandingBalance;
        updated.STATUS = dbStatus;
      }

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
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/payors');
    revalidatePath('/admin/dashboard');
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
    void syncDueDateNotifications({ force: true }).catch(() => {});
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
      if (nk) {
        nameSeen.set(nk, (nameSeen.get(nk) || 0) + 1);
      }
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

      const auditNameKey = r.NAME_OF_DECEASED.trim().toLowerCase();
      if (!r.isArchived && auditNameKey && (nameSeen.get(auditNameKey) || 0) > 1) {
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
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/dashboard');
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

export interface BulkImportSummary {
  totalRowsDetected: number;
  imported: number;
  updatedExisting: number;
  completeImported: number;
  incompleteImported: number;
  missingNameImported: number;
  emptyRowsSkipped: number;
  skippedDuplicates: number;
  failedCount: number;
  failedRows: Array<{ rowNumber: number; label: string; reason: string }>;
}

export interface BulkImportRequest {
  rows: Array<Partial<NormalizedImportPayloadRow> & Record<string, any>>;
  allowIncomplete?: boolean;
  reconcileExisting?: boolean;
  emptyRowsSkipped?: number;
  unimportableRows?: Array<{ rowNumber: number; label?: string; reason: string }>;
}

function isoDateOnly(d: Date | null | undefined): string {
  if (!d) return '';
  return d.toISOString().slice(0, 10);
}

/**
 * Dynamic, safe bulk import for Deceased Information (CSV, XLS, XLSX).
 * - Never invents fake names, dates, addresses, payors, or payment records.
 * - Allows incomplete records (including missing deceased full name) when allowIncomplete is true,
 *   saving them cleanly with needsReview=true and explicit reviewFlags for later completion.
 * - Uses isolated per-row transactions so one failing row never cancels valid rows.
 * - Uses reliable duplicate matching (REF_NO, name + corroborating fields, or row fingerprint)
 *   to block re-importing the same file without rejecting distinct people with similar names.
 */
export async function bulkImportDeceasedRecords(
  input: BulkImportRequest | Array<Record<string, any>>
) {
  try {
    const admin = await requireAdmin();

    const rows = Array.isArray(input) ? input : input?.rows;
    const allowIncomplete = Array.isArray(input) ? true : input?.allowIncomplete !== false;
    const reconcileExisting = Array.isArray(input) ? false : Boolean(input?.reconcileExisting);
    const preSkippedEmpty = Array.isArray(input) ? 0 : Math.max(0, input?.emptyRowsSkipped ?? 0);
    const preUnimportable = Array.isArray(input) ? [] : input?.unimportableRows ?? [];

    if (!Array.isArray(rows)) {
      return { success: false, error: 'No rows provided for import.' };
    }
    if (rows.length === 0 && preUnimportable.length === 0) {
      return { success: false, error: 'No importable rows found in the uploaded file.' };
    }

    // Pre-fetch existing records & payors once for fast, reliable duplicate & relation checks
    const [allExistingRefs, activeExisting, existingPayors] = await Promise.all([
      prisma.deceasedRecord.findMany({
        select: { REF_NO: true },
      }),
      prisma.deceasedRecord.findMany({
        where: { NOT: { isArchived: true } },
        select: {
          id: true,
          REF_NO: true,
          NAME_OF_DECEASED: true,
          PAYORS_NAME: true,
          CONTACT_NO: true,
          ADDRESS: true,
          DATE_OF_BIRTH: true,
          DATE_OF_DEATH: true,
          burialDate: true,
          YEAR: true,
          ageAtDeath: true,
          sectionBlock: true,
          lotNumber: true,
          graveLocation: true,
          REMARKS: true,
          TOTAL_DUE: true,
          PAID: true,
        },
      }),
      prisma.payor.findMany({
        select: { id: true, name: true, contactNo: true, address: true },
      }),
    ]);

    const usedRefNos = new Set<string>(allExistingRefs.map((r) => r.REF_NO.toLowerCase()));
    const existingFingerprints = new Set<string>();
    const existingByName = new Map<string, typeof activeExisting>();
    const existingByRef = new Map<string, (typeof activeExisting)[number]>();

    for (const rec of activeExisting) {
      existingByRef.set(rec.REF_NO.toLowerCase(), rec);
      const fp = buildImportRowFingerprint({
        REF_NO: '',
        NAME_OF_DECEASED: rec.NAME_OF_DECEASED,
        PAYORS_NAME: rec.PAYORS_NAME,
        DATE_OF_BIRTH: isoDateOnly(rec.DATE_OF_BIRTH),
        DATE_OF_DEATH: isoDateOnly(rec.DATE_OF_DEATH),
        burialDate: isoDateOnly(rec.burialDate),
        sectionBlock: rec.sectionBlock,
        lotNumber: rec.lotNumber,
        graveLocation: rec.graveLocation,
        CONTACT_NO: rec.CONTACT_NO,
        ADDRESS: rec.ADDRESS,
        REMARKS: rec.REMARKS,
        TOTAL_DUE: rec.TOTAL_DUE,
        PAID: rec.PAID,
      });
      existingFingerprints.add(fp);

      const nk = rec.NAME_OF_DECEASED.trim().toLowerCase();
      if (nk) {
        const list = existingByName.get(nk) ?? [];
        list.push(rec);
        existingByName.set(nk, list);
      }
    }

    const payorByName = new Map<string, { id: string; name: string; contactNo: string | null; address: string | null }>();
    for (const p of existingPayors) {
      payorByName.set(p.name.trim().toLowerCase(), p);
    }

    let imported = 0;
    let updatedExisting = 0;
    let completeImported = 0;
    let incompleteImported = 0;
    let missingNameImported = 0;
    let emptyRowsSkipped = preSkippedEmpty;
    let skippedDuplicates = 0;
    const failedRows: Array<{ rowNumber: number; label: string; reason: string }> = preUnimportable.map((u) => ({
      rowNumber: u.rowNumber,
      label: u.label || `Row ${u.rowNumber}`,
      reason: u.reason,
    }));
    const importedRecords: any[] = [];

    const todayIso = new Date().toISOString().slice(0, 10);
    const dateStamp = (() => {
      const d = new Date();
      return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    })();

    const allocateUniqueRefNo = (): string => {
      for (let attempt = 0; attempt < 30; attempt++) {
        const rand = Math.floor(1000 + Math.random() * 9000);
        const candidate = `DEC-${dateStamp}-${rand}`;
        if (!usedRefNos.has(candidate.toLowerCase())) {
          usedRefNos.add(candidate.toLowerCase());
          return candidate;
        }
      }
      const fallback = `DEC-${dateStamp}-${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 90 + 10)}`;
      usedRefNos.add(fallback.toLowerCase());
      return fallback;
    };

    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      const rowNum = Number(row?.sourceRowNumber) || idx + 2;

      if (!row || typeof row !== 'object') {
        emptyRowsSkipped++;
        continue;
      }

      // Clean raw values without inventing fake defaults
      const rawNameStr = cleanCellString(row.NAME_OF_DECEASED ?? row.deceased ?? '');
      const cleanName = rawNameStr && !isPlaceholderEmpty(rawNameStr) ? normalizePersonName(rawNameStr) : '';
      const rowLabel = cleanName || `Row ${rowNum} (Missing Full Name)`;

      const rawRefStr = cleanCellString(row.REF_NO ?? '');
      const providedRef = rawRefStr && !isPlaceholderEmpty(rawRefStr) ? rawRefStr : undefined;

      const rawPayorStr = cleanCellString(row.PAYORS_NAME ?? '');
      const payorLower = rawPayorStr.toLowerCase();
      const hasRealPayorName =
        Boolean(rawPayorStr) &&
        !isPlaceholderEmpty(rawPayorStr) &&
        !['unassigned', 'unknown', 'no payor', 'to be assigned'].includes(payorLower);
      const cleanPayorName = hasRealPayorName ? normalizePersonName(rawPayorStr) : '';

      const rawContactStr = cleanCellString(row.CONTACT_NO ?? '');
      const cleanContact = rawContactStr && !isPlaceholderEmpty(rawContactStr) ? rawContactStr : '';

      const rawAddressStr = cleanCellString(row.ADDRESS ?? '');
      const cleanAddress = rawAddressStr && !isPlaceholderEmpty(rawAddressStr) ? rawAddressStr : '';

      const rawGender = cleanCellString(row.gender ?? '');
      let cleanGender: string | null = null;
      if (rawGender && !isPlaceholderEmpty(rawGender)) {
        const gl = rawGender.toLowerCase();
        if (gl === 'm' || gl === 'male') cleanGender = 'Male';
        else if (gl === 'f' || gl === 'female') cleanGender = 'Female';
        else if (gl !== 'unknown') cleanGender = rawGender;
      }

      const cleanCivilStatus = (() => {
        const s = cleanCellString(row.civilStatus ?? '');
        return s && !isPlaceholderEmpty(s) ? s : null;
      })();
      const cleanNationality = (() => {
        const s = cleanCellString(row.nationality ?? '');
        return s && !isPlaceholderEmpty(s) ? s : null;
      })();
      const cleanCause = (() => {
        const s = cleanCellString(row.causeOfDeath ?? '');
        return s && !isPlaceholderEmpty(s) ? normalizeCauseOfDeath(s) : null;
      })();
      const cleanRelationship = (() => {
        const s = cleanCellString(row.relationship ?? '');
        return s && !isPlaceholderEmpty(s) ? s : null;
      })();
      const cleanRemarks = (() => {
        const s = cleanCellString(row.REMARKS ?? '');
        return s && !isPlaceholderEmpty(s) ? s : null;
      })();
      const cleanAdditionalInfo = (() => {
        const s = cleanCellString(row.additionalInfo ?? '');
        return s && !isPlaceholderEmpty(s) ? s : null;
      })();

      // Strict backend date validation (never silently changes invalid dates)
      const importWarnings: string[] = Array.isArray(row.validationWarnings)
        ? [...row.validationWarnings]
        : [];

      const dobCheck = parseStrictImportDate(row.DATE_OF_BIRTH, 'Date of Birth');
      const dodCheck = parseStrictImportDate(row.DATE_OF_DEATH, 'Date of Death');
      const burialCheck = parseStrictImportDate(row.burialDate, 'Burial Date');

      if (dobCheck.warning && !importWarnings.includes(dobCheck.warning)) importWarnings.push(dobCheck.warning);
      if (dodCheck.warning && !importWarnings.includes(dodCheck.warning)) importWarnings.push(dodCheck.warning);
      if (burialCheck.warning && !importWarnings.includes(burialCheck.warning)) importWarnings.push(burialCheck.warning);

      let dobIso = dobCheck.isoDate;
      let dodIso = dodCheck.isoDate;
      const burialIso = burialCheck.isoDate;

      if (dobIso && dobIso > todayIso) {
        importWarnings.push(`Date of Birth "${dobIso}" is in the future (left blank)`);
        dobIso = null;
      }
      if (dodIso && dodIso > todayIso) {
        importWarnings.push(`Date of Death "${dodIso}" is in the future (left blank)`);
        dodIso = null;
      }

      const dobDate = dobIso ? new Date(`${dobIso}T00:00:00.000Z`) : null;
      const dodDate = dodIso ? new Date(`${dodIso}T00:00:00.000Z`) : null;
      const burialDate = burialIso ? new Date(`${burialIso}T00:00:00.000Z`) : null;

      // Strict numeric validation
      const yearCheck = parseStrictImportNumber(row.YEAR, 'Year', {
        integer: true,
        min: 1800,
        max: new Date().getFullYear() + 1,
      });
      const ageCheck = parseStrictImportNumber(row.ageAtDeath, 'Age at Death', {
        integer: true,
        min: 0,
        max: 130,
      });
      const rentalCheck = parseStrictImportNumber(row.annualRentalRate, 'Annual Rental Rate', { min: 0 });
      const dueCheck = parseStrictImportNumber(row.TOTAL_DUE, 'Total Fee Due', { min: 0 });
      const paidCheck = parseStrictImportNumber(row.PAID, 'Amount Paid', { min: 0 });

      for (const w of [yearCheck.warning, ageCheck.warning, rentalCheck.warning, dueCheck.warning, paidCheck.warning]) {
        if (w && !importWarnings.includes(w)) importWarnings.push(w);
      }

      const totalDueRaw = dueCheck.value ?? 0;
      const totalPaidRaw = paidCheck.value ?? 0;
      const effectiveDue = totalPaidRaw > totalDueRaw && totalDueRaw > 0 ? totalPaidRaw : totalDueRaw;
      const fin =
        effectiveDue === 0 && totalPaidRaw === 0
          ? { totalDue: 0, totalPaid: 0, balance: 0, status: 'UNPAID' as const }
          : calculateFinancialStatus(effectiveDue, totalPaidRaw);

      // Grave location normalization (store null if none provided — never invent fake plot)
      const rawSec = cleanCellString(row.sectionBlock ?? '');
      const rawLot = cleanCellString(row.lotNumber ?? '');
      const rawLoc = cleanCellString(row.graveLocation ?? '');
      const hasAnyGraveInput = Boolean(
        (rawSec && !isPlaceholderEmpty(rawSec)) ||
          (rawLot && !isPlaceholderEmpty(rawLot)) ||
          (rawLoc && !isPlaceholderEmpty(rawLoc))
      );
      const grave = hasAnyGraveInput
        ? parseAndNormalizeGrave({
            sectionBlock: rawSec && !isPlaceholderEmpty(rawSec) ? rawSec : undefined,
            lotNumber: rawLot && !isPlaceholderEmpty(rawLot) ? rawLot : undefined,
            graveLocation: rawLoc && !isPlaceholderEmpty(rawLoc) ? rawLoc : undefined,
          })
        : { sectionBlock: null, lotNumber: null, graveLocation: 'Unassigned Plot', isVerifiedFormat: false };

      const storedGraveLocation = hasAnyGraveInput && grave.graveLocation !== 'Unassigned Plot' ? grave.graveLocation : null;
      const rawGraveStatus = cleanCellString(row.graveStatus ?? '');
      const storedGraveStatus =
        normalizeAllowedGraveStatus(rawGraveStatus) || 'Occupied';

      const computedAge =
        ageCheck.value !== null ? ageCheck.value : calculateAgeAtDeath(dobDate, dodDate);
      const computedYear =
        yearCheck.value !== null
          ? yearCheck.value
          : dodDate
            ? dodDate.getUTCFullYear()
            : burialDate
              ? burialDate.getUTCFullYear()
              : null;

      // Skip rows that have absolutely no usable data
      const hasAnyUsableValue = Boolean(
        cleanName ||
          providedRef ||
          cleanPayorName ||
          cleanContact ||
          cleanAddress ||
          dobDate ||
          dodDate ||
          burialDate ||
          computedYear !== null ||
          computedAge !== null ||
          cleanGender ||
          cleanCivilStatus ||
          cleanNationality ||
          cleanCause ||
          storedGraveLocation ||
          cleanRemarks ||
          cleanAdditionalInfo ||
          fin.totalDue > 0 ||
          fin.totalPaid > 0
      );

      if (!hasAnyUsableValue) {
        emptyRowsSkipped++;
        continue;
      }

      // Check incomplete status before saving
      const missingName = cleanName.length === 0;
      const quality = evaluateDeceasedDataQuality({
        REF_NO: providedRef || 'AUTO',
        NAME_OF_DECEASED: cleanName,
        DATE_OF_BIRTH: dobDate,
        DATE_OF_DEATH: dodDate,
        burialDate,
        gender: cleanGender,
        sectionBlock: grave.sectionBlock,
        lotNumber: grave.lotNumber,
        graveLocation: storedGraveLocation,
        graveStatus: storedGraveStatus,
        payorId: cleanPayorName ? 'pending' : null,
        PAYORS_NAME: cleanPayorName,
        CONTACT_NO: cleanContact,
        TOTAL_DUE: fin.totalDue,
        PAID: fin.totalPaid,
        BALANCE: fin.balance,
        STATUS: fin.status,
        existingFlags: importWarnings.map((w) => (w.startsWith('Import:') ? w : `Import: ${w}`)),
      });

      const isRecordIncomplete = missingName || quality.needsReview || importWarnings.length > 0;
      if (!allowIncomplete && isRecordIncomplete) {
        failedRows.push({
          rowNumber: rowNum,
          label: rowLabel,
          reason: `Incomplete record skipped (${quality.reviewFlags.slice(0, 3).join('; ')})`,
        });
        continue;
      }

      // Optional Excel Reconciliation: fill missing DOB/DOD/burialDate & fix mismatched YEAR on matching existing records
      if (reconcileExisting) {
        let matchTarget: (typeof activeExisting)[number] | null = null;
        if (providedRef) {
          matchTarget = existingByRef.get(providedRef.toLowerCase()) ?? null;
        }
        if (!matchTarget && cleanName) {
          const candidates = existingByName.get(cleanName.toLowerCase()) ?? [];
          if (candidates.length === 1) {
            const candidate = candidates[0]!;
            const exDod = isoDateOnly(candidate.DATE_OF_DEATH);
            const exDob = isoDateOnly(candidate.DATE_OF_BIRTH);
            const conflictDod = Boolean(dodIso && exDod && dodIso !== exDod);
            const conflictDob = Boolean(dobIso && exDob && dobIso !== exDob);
            if (!conflictDod && !conflictDob) {
              matchTarget = candidate;
            }
          } else if (candidates.length > 1 && (dodIso || dobIso)) {
            const narrow = candidates.filter((c) => {
              const exDod = isoDateOnly(c.DATE_OF_DEATH);
              const exDob = isoDateOnly(c.DATE_OF_BIRTH);
              return (dodIso && exDod === dodIso) || (dobIso && exDob === dobIso);
            });
            if (narrow.length === 1) matchTarget = narrow[0]!;
          }
        }

        if (matchTarget) {
          const patch: Record<string, any> = {};
          const nextDob = !matchTarget.DATE_OF_BIRTH && dobDate ? dobDate : matchTarget.DATE_OF_BIRTH;
          const nextDod = !matchTarget.DATE_OF_DEATH && dodDate ? dodDate : matchTarget.DATE_OF_DEATH;
          const nextBurial = !matchTarget.burialDate && burialDate ? burialDate : matchTarget.burialDate;

          if (!matchTarget.DATE_OF_BIRTH && dobDate) patch.DATE_OF_BIRTH = dobDate;
          if (!matchTarget.DATE_OF_DEATH && dodDate) patch.DATE_OF_DEATH = dodDate;
          if (!matchTarget.burialDate && burialDate) patch.burialDate = burialDate;

          const targetYear =
            yearCheck.value !== null
              ? yearCheck.value
              : nextDod
                ? nextDod.getUTCFullYear()
                : nextBurial
                  ? nextBurial.getUTCFullYear()
                  : null;
          if (targetYear !== null && matchTarget.YEAR !== targetYear) {
            patch.YEAR = targetYear;
          }

          const nextAge =
            matchTarget.ageAtDeath !== null && matchTarget.ageAtDeath !== undefined
              ? matchTarget.ageAtDeath
              : ageCheck.value !== null
                ? ageCheck.value
                : calculateAgeAtDeath(nextDob, nextDod);
          if (matchTarget.ageAtDeath === null && nextAge !== null) {
            patch.ageAtDeath = nextAge;
          }

          if (Object.keys(patch).length > 0) {
            try {
              const updatedRec = await prisma.deceasedRecord.update({
                where: { id: matchTarget.id },
                data: patch,
                include: {
                  payor: true,
                  payments: { where: { NOT: { isArchived: true } }, orderBy: { createdAt: 'desc' } },
                  _count: { select: { smsNotifications: true } },
                },
              });
              matchTarget.DATE_OF_BIRTH = updatedRec.DATE_OF_BIRTH;
              matchTarget.DATE_OF_DEATH = updatedRec.DATE_OF_DEATH;
              matchTarget.burialDate = updatedRec.burialDate;
              matchTarget.YEAR = updatedRec.YEAR;
              matchTarget.ageAtDeath = updatedRec.ageAtDeath;
              updatedExisting++;
              importedRecords.push(updatedRec);
            } catch (recErr: any) {
              failedRows.push({
                rowNumber: rowNum,
                label: rowLabel,
                reason: recErr?.message || 'Failed to reconcile existing record.',
              });
            }
          } else {
            skippedDuplicates++;
          }
          continue;
        }
      }

      // Duplicate detection (safe against re-uploading the same file AND avoids rejecting distinct people with similar names)
      if (providedRef && usedRefNos.has(providedRef.toLowerCase())) {
        skippedDuplicates++;
        continue;
      }

      const rowFp = buildImportRowFingerprint({
        REF_NO: '',
        NAME_OF_DECEASED: cleanName,
        PAYORS_NAME: cleanPayorName,
        DATE_OF_BIRTH: dobIso,
        DATE_OF_DEATH: dodIso,
        burialDate: burialIso,
        sectionBlock: grave.sectionBlock,
        lotNumber: grave.lotNumber,
        graveLocation: storedGraveLocation,
        CONTACT_NO: cleanContact,
        ADDRESS: cleanAddress,
        REMARKS: cleanRemarks,
        TOTAL_DUE: fin.totalDue,
        PAID: fin.totalPaid,
      });

      if (existingFingerprints.has(rowFp)) {
        skippedDuplicates++;
        continue;
      }

      if (cleanName) {
        const candidates = existingByName.get(cleanName.toLowerCase()) ?? [];
        const isReliableDuplicate = candidates.some((existing) => {
          const exDod = isoDateOnly(existing.DATE_OF_DEATH);
          const exDob = isoDateOnly(existing.DATE_OF_BIRTH);
          const exLoc = (existing.graveLocation || '').trim().toLowerCase();
          const newLoc = (storedGraveLocation || '').trim().toLowerCase();

          // If both have Date of Death and they differ -> definitely different people
          if (dodIso && exDod && dodIso !== exDod) return false;
          // If both have Date of Birth and they differ -> definitely different people
          if (dobIso && exDob && dobIso !== exDob) return false;
          // If both have verified plot locations and they differ -> different graves/people
          if (newLoc && exLoc && newLoc !== exLoc) return false;

          // Match if at least one strong corroborating field matches
          if (dodIso && exDod && dodIso === exDod) return true;
          if (dobIso && exDob && dobIso === exDob) return true;
          if (newLoc && exLoc && newLoc === exLoc) return true;

          // If neither record has dates or plot, only treat as duplicate if payor matches too
          const exPayor = (existing.PAYORS_NAME || '').trim().toLowerCase();
          const newPayor = cleanPayorName.toLowerCase();
          if (!dodIso && !exDod && !dobIso && !exDob && !newLoc && !exLoc) {
            return exPayor === newPayor;
          }
          return false;
        });

        if (isReliableDuplicate) {
          skippedDuplicates++;
          continue;
        }
      }

      // Isolated per-row transaction so one DB error never cancels valid rows
      try {
        const refNo = providedRef || allocateUniqueRefNo();
        if (providedRef) {
          usedRefNos.add(providedRef.toLowerCase());
        }

        const created = await prisma.$transaction(async (tx) => {
          // Only link/create a Payor if a genuine payor name was provided (never create fake payors)
          let resolvedPayorId: string | null = null;
          let resolvedPayorName = cleanPayorName;

          if (cleanPayorName) {
            const pk = cleanPayorName.toLowerCase();
            let payor = payorByName.get(pk) ?? null;
            if (!payor) {
              const found = await tx.payor.findFirst({
                where: { name: { equals: cleanPayorName, mode: 'insensitive' } },
                select: { id: true, name: true, contactNo: true, address: true },
              });
              if (found) {
                payor = found;
              } else {
                payor = await tx.payor.create({
                  data: {
                    name: cleanPayorName,
                    contactNo: cleanContact || null,
                    address: cleanAddress || null,
                  },
                  select: { id: true, name: true, contactNo: true, address: true },
                });
              }
              payorByName.set(pk, payor);
            } else {
              // Fill in missing payor contact/address non-destructively without overwriting existing values
              const patch: { contactNo?: string; address?: string } = {};
              if (!payor.contactNo && cleanContact) patch.contactNo = cleanContact;
              if (!payor.address && cleanAddress) patch.address = cleanAddress;
              if (Object.keys(patch).length > 0) {
                payor = await tx.payor.update({
                  where: { id: payor.id },
                  data: patch,
                  select: { id: true, name: true, contactNo: true, address: true },
                });
                payorByName.set(pk, payor);
              }
            }
            resolvedPayorId = payor.id;
            resolvedPayorName = payor.name;
          }

          const finalQuality = evaluateDeceasedDataQuality({
            REF_NO: refNo,
            NAME_OF_DECEASED: cleanName,
            DATE_OF_BIRTH: dobDate,
            DATE_OF_DEATH: dodDate,
            burialDate,
            gender: cleanGender,
            sectionBlock: grave.sectionBlock,
            lotNumber: grave.lotNumber,
            graveLocation: storedGraveLocation,
            graveStatus: storedGraveStatus,
            payorId: resolvedPayorId,
            PAYORS_NAME: resolvedPayorName,
            CONTACT_NO: cleanContact,
            TOTAL_DUE: fin.totalDue,
            PAID: fin.totalPaid,
            BALANCE: fin.balance,
            STATUS: fin.status,
            existingFlags: importWarnings.map((w) => (w.startsWith('Import:') ? w : `Import: ${w}`)),
          });

          const decRecord = await tx.deceasedRecord.create({
            data: {
              REF_NO: refNo,
              PAYORS_NAME: resolvedPayorName,
              CONTACT_NO: cleanContact,
              NAME_OF_DECEASED: cleanName,
              ADDRESS: cleanAddress,
              DATE_OF_BIRTH: dobDate,
              DATE_OF_DEATH: dodDate,
              YEAR: computedYear,
              TOTAL_DUE: fin.totalDue,
              PAID: fin.totalPaid,
              BALANCE: fin.balance,
              STATUS: fin.status,
              REMARKS: cleanRemarks,
              gender: cleanGender,
              ageAtDeath: computedAge,
              burialDate,
              sectionBlock: grave.sectionBlock,
              lotNumber: grave.lotNumber,
              graveLocation: storedGraveLocation,
              graveStatus: storedGraveStatus,
              civilStatus: cleanCivilStatus,
              nationality: cleanNationality,
              causeOfDeath: cleanCause,
              additionalInfo: cleanAdditionalInfo,
              needsReview: finalQuality.needsReview,
              reviewFlags: finalQuality.reviewFlags,
              dataVerified: !finalQuality.needsReview,
              payorId: resolvedPayorId,
              annualRentalRate: rentalCheck.value,
              lastPaymentYear: fin.totalPaid > 0 ? computedYear : null,
              lastPaymentDate: fin.totalPaid > 0 ? new Date() : null,
              relationship: cleanRelationship,
            },
            include: {
              payor: true,
              payments: true,
            },
          });

          // ONLY create a PaymentRecord if genuine payment amount (> 0) was provided
          let createdPayment: any = null;
          if (fin.totalPaid > 0) {
            const paymentRef = `PAY-${refNo.replace(/^(REF|DEC)-/, '')}`;
            createdPayment = await tx.paymentRecord.create({
              data: {
                REF_NO: paymentRef,
                PAYORS_NAME: resolvedPayorName,
                CONTACT_NO: cleanContact || null,
                NAME_OF_DECEASED: cleanName,
                ADDRESS: cleanAddress || null,
                DATE_OF_BIRTH: dobDate,
                DATE_OF_DEATH: dodDate,
                YEAR: computedYear,
                yearCoveredStart: computedYear,
                yearCoveredEnd: computedYear,
                TOTAL_DUE: fin.totalDue,
                PAID: fin.totalPaid,
                BALANCE: fin.balance,
                STATUS: fin.status,
                REMARKS: cleanRemarks || 'Imported burial payment record',
                reviewNotes: `Imported by: ${admin.name || admin.email || 'Administrator'}`,
                METHOD: 'Cash',
                DATE_PAID: null,
                deceasedRecordId: decRecord.id,
                payorId: resolvedPayorId,
                graveLocation: storedGraveLocation,
                sectionBlock: grave.sectionBlock,
                lotNumber: grave.lotNumber,
                relationship: cleanRelationship,
                paymentType: 'INITIAL_FEE',
                isPlaceholder: false,
                needsReview: finalQuality.needsReview,
              },
            });
          }

          return {
            ...decRecord,
            payments: createdPayment ? [createdPayment] : [],
            _count: { smsNotifications: 0 },
          };
        });

        // Update in-memory duplicate tracking sets so subsequent rows in the same batch see this record
        existingFingerprints.add(rowFp);
        if (cleanName) {
          const nk = cleanName.toLowerCase();
          const list = existingByName.get(nk) ?? [];
          list.push({
            id: created.id,
            REF_NO: created.REF_NO,
            NAME_OF_DECEASED: created.NAME_OF_DECEASED,
            PAYORS_NAME: created.PAYORS_NAME,
            CONTACT_NO: created.CONTACT_NO,
            ADDRESS: created.ADDRESS,
            DATE_OF_BIRTH: created.DATE_OF_BIRTH,
            DATE_OF_DEATH: created.DATE_OF_DEATH,
            burialDate: created.burialDate,
            YEAR: created.YEAR,
            ageAtDeath: created.ageAtDeath,
            sectionBlock: created.sectionBlock,
            lotNumber: created.lotNumber,
            graveLocation: created.graveLocation,
            REMARKS: created.REMARKS,
            TOTAL_DUE: created.TOTAL_DUE,
            PAID: created.PAID,
          });
          existingByName.set(nk, list);
        }

        imported++;
        if (created.needsReview || missingName) {
          incompleteImported++;
        } else {
          completeImported++;
        }
        if (missingName) missingNameImported++;
        importedRecords.push(created);
      } catch (rowErr: any) {
        failedRows.push({
          rowNumber: rowNum,
          label: rowLabel,
          reason: rowErr?.message || 'Database write failed for this row.',
        });
      }
    }

    invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/payors');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    revalidatePath('/admin/analytics');

    const totalDeceased = await prisma.deceasedRecord.count({
      where: { NOT: { isArchived: true } },
    });

    const summary: BulkImportSummary = {
      totalRowsDetected: rows.length + preSkippedEmpty + preUnimportable.length,
      imported,
      updatedExisting,
      completeImported,
      incompleteImported,
      missingNameImported,
      emptyRowsSkipped,
      skippedDuplicates,
      failedCount: failedRows.length,
      failedRows,
    };

    return {
      success: true,
      summary,
      imported,
      skippedDuplicates,
      errors: failedRows.map((f) => `Row ${f.rowNumber} (${f.label}): ${f.reason}`),
      records: importedRecords,
      totalDeceased,
    };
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
    await requireAdmin();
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
  return archiveMultipleDeceasedRecords([id], reason);
}

export async function archiveMultipleDeceasedRecords(ids: string[], reason?: string) {
  try {
    await requireAdmin();

    const cleanIds = Array.from(
      new Set((ids || []).map((v) => String(v || '').trim()).filter(Boolean))
    );
    if (cleanIds.length === 0) {
      return { success: false, count: 0, archivedIds: [] as string[], error: 'No deceased records selected.' };
    }

    const result = await prisma.deceasedRecord.updateMany({
      where: { id: { in: cleanIds } },
      data: {
        isArchived: true,
        archivedAt: new Date(),
        archiveReason: reason ? reason.trim() : null,
      },
    });

    invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    revalidatePath('/admin/analytics');
    return { success: true, count: result.count, archivedIds: cleanIds };
  } catch (error: any) {
    console.error('Error archiving deceased record(s):', error);
    return {
      success: false,
      count: 0,
      archivedIds: [] as string[],
      error: error?.message || 'Failed to archive deceased record(s).',
    };
  }
}

export async function unarchiveDeceasedRecord(id: string) {
  return unarchiveMultipleDeceasedRecords([id]);
}

export async function unarchiveMultipleDeceasedRecords(ids: string[]) {
  try {
    await requireAdmin();

    const cleanIds = Array.from(
      new Set((ids || []).map((v) => String(v || '').trim()).filter(Boolean))
    );
    if (cleanIds.length === 0) {
      return { success: false, count: 0, restoredIds: [] as string[], error: 'No archived records selected.' };
    }

    const result = await prisma.deceasedRecord.updateMany({
      where: { id: { in: cleanIds } },
      data: {
        isArchived: false,
        archivedAt: null,
        archiveReason: null,
      },
    });

    invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    revalidatePath('/admin/analytics');
    return { success: true, count: result.count, restoredIds: cleanIds };
  } catch (error: any) {
    console.error('Error unarchiving deceased record(s):', error);
    return {
      success: false,
      count: 0,
      restoredIds: [] as string[],
      error: error?.message || 'Failed to restore deceased record(s).',
    };
  }
}

export async function deleteDeceasedRecord(id: string) {
  try {
    await requireRole(['Super Administrator', 'Staff Administrator', 'Cemetery Staff']);

    await prisma.deceasedRecord.delete({
      where: { id },
    });

    invalidateServerCache('deceased', 'overview', 'payments', 'payors', 'sms', 'notifications');
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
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
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    return { success: true };
  } catch (error: any) {
    console.error('Error deleting multiple deceased records:', error);
    return { success: false, error: error.message };
  }
}
