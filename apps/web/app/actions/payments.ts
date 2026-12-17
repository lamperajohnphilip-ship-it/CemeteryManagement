'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { requireAdmin, requireRole } from '../../lib/auth';
import { calculateFinancialStatus, normalizePersonName } from '../../lib/records-normalizer';
import { buildDeceasedRentalTimeline } from '../../lib/rental-timeline';
import { getOrSetServerCache, invalidateServerCache } from '../../lib/server-cache';
import { syncDueDateNotifications } from '../../lib/due-date-notifications';

function resolveLatestGenuinePaymentDate(paymentHistory: Array<{ datePaid?: string | null; paymentType?: string | null; amountPaid?: number }>): Date | null {
  let maxIso = '';
  for (const item of paymentHistory) {
    if (item.paymentType === 'BALANCE_RESET') continue;
    if ((item.amountPaid ?? 0) <= 0) continue;
    const raw = (item.datePaid || '').trim();
    if (!raw) continue;
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      const iso = parsed.toISOString();
      if (!maxIso || iso > maxIso) maxIso = iso;
    }
  }
  return maxIso ? new Date(maxIso) : null;
}

async function generatePaymentRefNo(txClient: any = prisma) {
  const date = new Date();
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');

  for (let i = 0; i < 20; i++) {
    const randomStr = Math.floor(1000 + Math.random() * 9000).toString();
    const refNo = `PAY-${yyyy}${mm}${dd}-${randomStr}`;
    const exists = await txClient.paymentRecord.findUnique({ where: { REF_NO: refNo } });
    if (!exists) return refNo;
  }
  return `PAY-${yyyy}${mm}${dd}-${Date.now().toString().slice(-5)}`;
}

/**
 * Fetch PaymentRecords joined with canonical DeceasedRecord & Payor.
 * Always projects live Deceased Information (name, REF_NO, grave/lot, section, vital dates)
 * directly from the linked DeceasedRecord so Payment Records never display stale copies.
 */
export async function getPaymentRecords() {
  try {
    await requireAdmin();

    const projected = await getOrSetServerCache(
      'payments:active:list',
      30_000,
      ['payments', 'deceased', 'payors'],
      async () => {
        const records = await prisma.paymentRecord.findMany({
          where: {
            NOT: { isArchived: true },
            isPlaceholder: false,
            PAID: { gt: 0 },
          },
          select: {
            id: true,
            REF_NO: true,
            OR_NO: true,
            PAYORS_NAME: true,
            CONTACT_NO: true,
            NAME_OF_DECEASED: true,
            ADDRESS: true,
            DATE_OF_BIRTH: true,
            DATE_OF_DEATH: true,
            YEAR: true,
            yearCoveredStart: true,
            yearCoveredEnd: true,
            TOTAL_DUE: true,
            PAID: true,
            BALANCE: true,
            STATUS: true,
            REMARKS: true,
            DATE_PAID: true,
            METHOD: true,
            DUE_DATE: true,
            deceasedRecordId: true,
            payorId: true,
            graveLocation: true,
            sectionBlock: true,
            lotNumber: true,
            relationship: true,
            paymentType: true,
            isPlaceholder: true,
            reviewNotes: true,
            createdAt: true,
            deceasedRecord: {
              select: {
                REF_NO: true,
                NAME_OF_DECEASED: true,
                PAYORS_NAME: true,
                CONTACT_NO: true,
                ADDRESS: true,
                DATE_OF_BIRTH: true,
                DATE_OF_DEATH: true,
                graveLocation: true,
                sectionBlock: true,
                lotNumber: true,
                graveStatus: true,
                burialDate: true,
                ageAtDeath: true,
                gender: true,
                relationship: true,
                isArchived: true,
                payor: {
                  select: { id: true, name: true, contactNo: true, address: true },
                },
              },
            },
            payor: {
              select: { id: true, name: true, contactNo: true, address: true },
            },
          },
          orderBy: { createdAt: 'desc' },
        });

        // Project canonical fields from linked DeceasedRecord / Payor so any edit reflects immediately
        return records.map((r) => {
          const dec = r.deceasedRecord;
          const resolvedPayor = r.payor || dec?.payor || null;
          return {
            ...r,
            deceasedRef: dec?.REF_NO || null,
            NAME_OF_DECEASED: dec?.NAME_OF_DECEASED || r.NAME_OF_DECEASED,
            PAYORS_NAME: resolvedPayor?.name || dec?.PAYORS_NAME || r.PAYORS_NAME,
            CONTACT_NO: resolvedPayor?.contactNo || dec?.CONTACT_NO || r.CONTACT_NO,
            ADDRESS: resolvedPayor?.address || dec?.ADDRESS || r.ADDRESS,
            DATE_OF_BIRTH: dec?.DATE_OF_BIRTH || r.DATE_OF_BIRTH,
            DATE_OF_DEATH: dec?.DATE_OF_DEATH || r.DATE_OF_DEATH,
            graveLocation: dec?.graveLocation || r.graveLocation,
            sectionBlock: dec?.sectionBlock || r.sectionBlock,
            lotNumber: dec?.lotNumber || r.lotNumber,
            graveStatus: dec?.graveStatus || 'Occupied',
            burialDate: dec?.burialDate || null,
            ageAtDeath: dec?.ageAtDeath || null,
            gender: dec?.gender || null,
            relationship: dec?.relationship || r.relationship,
            deceasedArchived: dec?.isArchived || false,
          };
        });
      }
    );

    return { success: true, records: projected };
  } catch (error: any) {
    console.error('Error fetching payment records:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Recompute DeceasedRecord PAID / BALANCE / STATUS strictly from chronological rental timeline
 */
async function recomputeDeceasedPaymentTotals(txClient: any, deceasedRecordId: string) {
  const deceased = await txClient.deceasedRecord.findUnique({ where: { id: deceasedRecordId } });
  if (!deceased) return null;

  const activeTxs = await txClient.paymentRecord.findMany({
    where: {
      deceasedRecordId,
      NOT: { isArchived: true },
    },
    orderBy: { createdAt: 'asc' },
  });

  const tl = buildDeceasedRentalTimeline(deceased, activeTxs);
  const s = tl.summary;
  const dbStatus =
    s.overallStatus === 'Paid' ? 'PAID' : s.overallStatus === 'Partially Paid' ? 'PARTIAL' : 'UNPAID';
  const latestPaymentDate = resolveLatestGenuinePaymentDate(tl.paymentHistory);

  return await txClient.deceasedRecord.update({
    where: { id: deceasedRecordId },
    data: {
      TOTAL_DUE: s.totalFeesDueToDate,
      PAID: s.totalAmountPaid,
      BALANCE: s.totalOutstandingBalance,
      STATUS: dbStatus,
      lastPaymentYear: s.lastFullyPaidYear ?? null,
      lastPaymentDate: latestPaymentDate,
    },
  });
}

export async function addPaymentRecord(data: {
  deceasedRecordId: string;
  payorId?: string | null;
  PAYORS_NAME?: string;
  CONTACT_NO?: string;
  NAME_OF_DECEASED?: string;
  ADDRESS?: string;
  DATE_OF_BIRTH?: string;
  DATE_OF_DEATH?: string;
  YEAR: number;
  yearCoveredStart?: number;
  yearCoveredEnd?: number;
  TOTAL_DUE: number;
  PAID: number;
  REMARKS?: string;
  OR_NO?: string;
  DATE_PAID?: string;
  METHOD?: string;
  DUE_DATE?: string;
}) {
  try {
    const admin = await requireAdmin();

    // Enforce relational integrity: must reference an existing DeceasedRecord
    if (!data.deceasedRecordId || !data.deceasedRecordId.trim()) {
      throw new Error('Please select an existing deceased record from Deceased Information. Payment Records must reference a registered Deceased ID.');
    }

    const deceased = await prisma.deceasedRecord.findUnique({
      where: { id: data.deceasedRecordId.trim() },
      include: {
        payor: true,
        payments: { where: { NOT: { isArchived: true } }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!deceased) {
      throw new Error('Referenced Deceased record was not found in the database.');
    }

    const totalDue = Number(data.TOTAL_DUE ?? deceased.TOTAL_DUE ?? 0);
    const paid = Number(data.PAID);
    const yearStart =
      data.yearCoveredStart && Number.isInteger(data.yearCoveredStart)
        ? data.yearCoveredStart
        : parseInt(String(data.YEAR), 10) || new Date().getFullYear();
    const yearEnd =
      data.yearCoveredEnd && Number.isInteger(data.yearCoveredEnd) && data.yearCoveredEnd >= yearStart
        ? data.yearCoveredEnd
        : yearStart;

    if (!Number.isFinite(totalDue) || totalDue < 0 || !Number.isFinite(paid) || paid <= 0) {
      throw new Error('Payment amount must be a valid number greater than zero and total due cannot be negative.');
    }

    if (yearEnd - yearStart + 1 > 50) {
      throw new Error('Payment coverage period cannot exceed 50 years in a single transaction.');
    }

    const cleanOR = data.OR_NO?.trim();
    const recordedByName = admin.name || admin.email || 'Administrator';

    const txResult = await prisma.$transaction(async (tx) => {
      if (cleanOR) {
        const existingOR = await tx.paymentRecord.findFirst({
          where: { OR_NO: cleanOR, NOT: { isArchived: true } },
        });
        if (existingOR) {
          throw new Error(`Official Receipt (OR) No. "${cleanOR}" has already been recorded.`);
        }
      }

      const freshDeceased = await tx.deceasedRecord.findUnique({
        where: { id: deceased.id },
        include: {
          payor: true,
          payments: { where: { NOT: { isArchived: true } }, orderBy: { createdAt: 'asc' } },
        },
      });
      if (!freshDeceased) {
        throw new Error('Referenced Deceased record was not found in the database.');
      }

      // Prevent duplicate payment for any already fully paid year within the selected range
      const preTl = buildDeceasedRentalTimeline(freshDeceased, freshDeceased.payments || []);
      const coveredYears = Array.from({ length: yearEnd - yearStart + 1 }, (_, idx) => yearStart + idx);
      const alreadyPaidYears = coveredYears.filter((yr) => {
        const row = preTl.timeline.find((r) => r.year === yr);
        return Boolean(row && row.balance <= 0.005);
      });
      if (alreadyPaidYears.length > 0) {
        const periodText =
          alreadyPaidYears.length === 1
            ? `Rental Year ${alreadyPaidYears[0]}`
            : `Rental Years ${alreadyPaidYears.join(', ')}`;
        throw new Error(`Duplicate payment prevented: ${periodText} is already fully paid.`);
      }

      const selectedRangeDue = coveredYears.reduce((sum, yr) => {
        const row = preTl.timeline.find((r) => r.year === yr);
        return sum + (row ? row.balance : preTl.annualRentalRate);
      }, 0);
      if (selectedRangeDue <= 0.005) {
        const periodText = yearStart === yearEnd ? `Rental Year ${yearStart}` : `Rental Years ${yearStart}–${yearEnd}`;
        throw new Error(`Duplicate payment prevented: ${periodText} is already fully paid.`);
      }

      const { status } = calculateFinancialStatus(Math.max(selectedRangeDue, totalDue), paid);
      const refNo = await generatePaymentRefNo(tx);

      // Resolve Payor cleanly, honoring explicit walk-in/custom payor details when supplied
      let resolvedPayorId = data.payorId || freshDeceased.payorId || null;
      let resolvedPayorName = freshDeceased.payor?.name || freshDeceased.PAYORS_NAME || 'Unassigned';
      let resolvedContact =
        freshDeceased.payor?.contactNo || (freshDeceased.CONTACT_NO !== 'N/A' ? freshDeceased.CONTACT_NO : null);
      let resolvedAddress =
        freshDeceased.payor?.address || (freshDeceased.ADDRESS !== 'N/A' ? freshDeceased.ADDRESS : null);

      if (data.payorId && data.payorId !== freshDeceased.payorId) {
        const p = await tx.payor.findUnique({ where: { id: data.payorId } });
        if (p) {
          resolvedPayorId = p.id;
          resolvedPayorName = p.name;
          resolvedContact = p.contactNo || resolvedContact;
          resolvedAddress = p.address || resolvedAddress;
        }
      } else if (data.PAYORS_NAME?.trim()) {
        const cleanPayor = normalizePersonName(data.PAYORS_NAME);
        const isValidCustom =
          cleanPayor &&
          cleanPayor.toLowerCase() !== 'unassigned' &&
          cleanPayor.toLowerCase() !== 'unknown';

        if (isValidCustom && cleanPayor.toLowerCase() !== resolvedPayorName.toLowerCase()) {
          let p = await tx.payor.findFirst({ where: { name: { equals: cleanPayor, mode: 'insensitive' } } });
          if (!p) {
            p = await tx.payor.create({
              data: {
                name: cleanPayor,
                contactNo: data.CONTACT_NO?.trim() || null,
                address: data.ADDRESS?.trim() || null,
              },
            });
          }
          resolvedPayorId = p.id;
          resolvedPayorName = p.name;
          resolvedContact = data.CONTACT_NO?.trim() || p.contactNo || resolvedContact;
          resolvedAddress = data.ADDRESS?.trim() || p.address || resolvedAddress;
        } else {
          if (data.CONTACT_NO?.trim()) resolvedContact = data.CONTACT_NO.trim();
          if (data.ADDRESS?.trim()) resolvedAddress = data.ADDRESS.trim();
        }
      } else {
        if (data.CONTACT_NO?.trim()) resolvedContact = data.CONTACT_NO.trim();
        if (data.ADDRESS?.trim()) resolvedAddress = data.ADDRESS.trim();
      }

      // If Deceased didn't have a payor yet, link it cleanly
      if (resolvedPayorId && !freshDeceased.payorId) {
        await tx.deceasedRecord.update({
          where: { id: freshDeceased.id },
          data: {
            payorId: resolvedPayorId,
            PAYORS_NAME: resolvedPayorName,
          },
        });
      }

      const periodLabel = yearStart === yearEnd ? `${yearStart}` : `${yearStart}–${yearEnd}`;
      const periodBalanceAfter = Math.max(0, Math.round((selectedRangeDue - paid) * 100) / 100);
      const createdPayment = await tx.paymentRecord.create({
        data: {
          REF_NO: refNo,
          PAYORS_NAME: resolvedPayorName,
          CONTACT_NO: resolvedContact,
          NAME_OF_DECEASED: freshDeceased.NAME_OF_DECEASED,
          ADDRESS: resolvedAddress,
          DATE_OF_BIRTH: freshDeceased.DATE_OF_BIRTH,
          DATE_OF_DEATH: freshDeceased.DATE_OF_DEATH,
          YEAR: yearStart,
          yearCoveredStart: yearStart,
          yearCoveredEnd: yearEnd,
          TOTAL_DUE: selectedRangeDue,
          PAID: paid,
          BALANCE: periodBalanceAfter,
          STATUS: periodBalanceAfter <= 0.005 ? 'PAID' : status,
          REMARKS: data.REMARKS?.trim() || `Rental ${periodLabel} · OR #${cleanOR || refNo}`,
          reviewNotes: `Recorded by: ${recordedByName}`,
          OR_NO: cleanOR || null,
          DATE_PAID: data.DATE_PAID || new Date().toISOString().split('T')[0],
          METHOD: data.METHOD || 'Cash',
          DUE_DATE: data.DUE_DATE || null,
          deceasedRecordId: freshDeceased.id,
          payorId: resolvedPayorId,
          graveLocation: freshDeceased.graveLocation,
          sectionBlock: freshDeceased.sectionBlock,
          lotNumber: freshDeceased.lotNumber,
          relationship: freshDeceased.relationship,
          paymentType: 'RENTAL',
          isPlaceholder: false,
        },
      });

      const updatedDeceased = await recomputeDeceasedPaymentTotals(tx, freshDeceased.id);
      return {
        record: createdPayment,
        remainingBalance: updatedDeceased?.BALANCE ?? periodBalanceAfter,
        smsRecipient: resolvedContact,
      };
    });

    const record = txResult.record;
    const smsRecipient = txResult.smsRecipient || deceased.payor?.contactNo || deceased.CONTACT_NO;
    if (smsRecipient && smsRecipient.trim() && smsRecipient !== 'N/A') {
      try {
        const { sendSmsNotification } = await import('./sms');
        const { buildPaymentConfirmationSms } = await import('../../lib/sms-utils');
        const smsText = buildPaymentConfirmationSms({
          payorName: record.PAYORS_NAME || deceased.payor?.name || deceased.PAYORS_NAME,
          deceasedName: deceased.NAME_OF_DECEASED,
          amountPaid: paid,
          paymentDate: record.DATE_PAID || undefined,
          remainingBalance: txResult.remainingBalance,
          orNo: cleanOR || undefined,
        });
        await sendSmsNotification({
          recipient: smsRecipient.trim(),
          recipientName: record.PAYORS_NAME || deceased.payor?.name || deceased.PAYORS_NAME,
          message: smsText,
          type: 'PAYMENT_RECEIVED',
          sentBy: recordedByName,
          deceasedRecordId: deceased.id,
          payorId: record.payorId || undefined,
          paymentRecordId: record.id,
        });
      } catch (smsErr) {
        console.warn('Could not send payment receipt SMS:', smsErr);
      }
    }

    invalidateServerCache('payments', 'deceased', 'overview', 'payors', 'sms', 'notifications');
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    return { success: true, record };
  } catch (error: any) {
    console.error('Error adding payment record:', error);
    return { success: false, error: error.message || 'Failed to record payment.' };
  }
}

export async function updatePaymentRecord(
  id: string,
  data: Partial<{
    YEAR: number;
    yearCoveredStart: number | null;
    yearCoveredEnd: number | null;
    TOTAL_DUE: number;
    PAID: number;
    REMARKS: string;
    OR_NO: string;
    DATE_PAID: string;
    METHOD: string;
    DUE_DATE: string;
  }>
) {
  try {
    await requireAdmin();

    const existing = await prisma.paymentRecord.findUnique({ where: { id } });
    if (!existing) throw new Error('Payment record not found');

    const totalDue = data.TOTAL_DUE !== undefined ? Number(data.TOTAL_DUE) : existing.TOTAL_DUE;
    const paid = data.PAID !== undefined ? Number(data.PAID) : existing.PAID;

    if (!Number.isFinite(totalDue) || totalDue < 0 || !Number.isFinite(paid) || paid <= 0) {
      throw new Error('Payment amount must be a valid number greater than zero and total due cannot be negative.');
    }

    const nextYearStart =
      data.yearCoveredStart !== undefined
        ? data.yearCoveredStart
        : data.YEAR !== undefined
          ? parseInt(String(data.YEAR), 10)
          : existing.yearCoveredStart;
    const nextYearEnd =
      data.yearCoveredEnd !== undefined
        ? data.yearCoveredEnd
        : nextYearStart !== null && nextYearStart !== undefined
          ? (existing.yearCoveredEnd && existing.yearCoveredEnd >= nextYearStart ? existing.yearCoveredEnd : nextYearStart)
          : existing.yearCoveredEnd;

    if (nextYearStart !== null && nextYearStart !== undefined) {
      if (!Number.isInteger(nextYearStart) || nextYearStart < 1900 || nextYearStart > new Date().getFullYear() + 30) {
        throw new Error('Starting rental year must be a valid 4-digit year.');
      }
      if (nextYearEnd !== null && nextYearEnd !== undefined) {
        if (!Number.isInteger(nextYearEnd) || nextYearEnd < nextYearStart) {
          throw new Error('Ending rental year cannot be earlier than starting rental year.');
        }
        if (nextYearEnd - nextYearStart + 1 > 50) {
          throw new Error('Payment coverage period cannot exceed 50 years.');
        }
      }
    }

    const { balance, status } = calculateFinancialStatus(totalDue, paid);

    const record = await prisma.$transaction(async (tx) => {
      if (data.OR_NO && data.OR_NO.trim() !== existing.OR_NO) {
        const existingOR = await tx.paymentRecord.findFirst({
          where: { OR_NO: data.OR_NO.trim(), NOT: { isArchived: true } },
        });
        if (existingOR && existingOR.id !== id) {
          throw new Error(`Official Receipt (OR) No. "${data.OR_NO.trim()}" is already assigned to another record.`);
        }
      }

      // Duplicate covered-year prevention when editing rental period on a linked deceased record
      if (
        existing.deceasedRecordId &&
        nextYearStart !== null &&
        nextYearStart !== undefined &&
        (data.yearCoveredStart !== undefined || data.yearCoveredEnd !== undefined || data.YEAR !== undefined)
      ) {
        const linkedDeceased = await tx.deceasedRecord.findUnique({
          where: { id: existing.deceasedRecordId },
          include: {
            payments: {
              where: { NOT: { isArchived: true }, id: { not: id } },
              orderBy: { createdAt: 'asc' },
            },
          },
        });
        if (linkedDeceased) {
          const tl = buildDeceasedRentalTimeline(linkedDeceased, linkedDeceased.payments);
          const endCheck = nextYearEnd ?? nextYearStart;
          const alreadyPaidYears: number[] = [];
          for (let yr = nextYearStart; yr <= endCheck; yr++) {
            const row = tl.timeline.find((r) => r.year === yr);
            if (row && row.status === 'Paid' && row.balance <= 0.005) {
              alreadyPaidYears.push(yr);
            }
          }
          if (alreadyPaidYears.length > 0) {
            throw new Error(
              `Duplicate payment prevented: Rental year(s) ${alreadyPaidYears.join(', ')} are already paid by another transaction.`
            );
          }
        }
      }

      const updated = await tx.paymentRecord.update({
        where: { id },
        data: {
          TOTAL_DUE: totalDue,
          PAID: paid,
          BALANCE: balance,
          STATUS: status,
          isPlaceholder: paid > 0 || Boolean(data.OR_NO?.trim() || existing.OR_NO) ? false : existing.isPlaceholder,
          ...(data.YEAR !== undefined || data.yearCoveredStart !== undefined
            ? { YEAR: nextYearStart ?? existing.YEAR }
            : {}),
          ...(data.yearCoveredStart !== undefined ? { yearCoveredStart: nextYearStart } : {}),
          ...(data.yearCoveredEnd !== undefined ? { yearCoveredEnd: nextYearEnd } : {}),
          ...(data.REMARKS !== undefined ? { REMARKS: data.REMARKS.trim() } : {}),
          ...(data.OR_NO !== undefined ? { OR_NO: data.OR_NO.trim() || null } : {}),
          ...(data.DATE_PAID !== undefined ? { DATE_PAID: data.DATE_PAID } : {}),
          ...(data.METHOD !== undefined ? { METHOD: data.METHOD } : {}),
          ...(data.DUE_DATE !== undefined ? { DUE_DATE: data.DUE_DATE } : {}),
        },
      });

      if (existing.deceasedRecordId) {
        await recomputeDeceasedPaymentTotals(tx, existing.deceasedRecordId);
      }

      return updated;
    });

    invalidateServerCache('payments', 'deceased', 'overview', 'payors', 'sms', 'notifications');
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    return { success: true, record };
  } catch (error: any) {
    console.error('Error updating payment record:', error);
    return { success: false, error: error.message };
  }
}

export async function archivePaymentRecord(id: string, reason?: string) {
  try {
    await requireAdmin();

    const existing = await prisma.paymentRecord.findUnique({ where: { id } });
    if (!existing) throw new Error('Payment record not found');

    await prisma.$transaction(async (tx) => {
      await tx.paymentRecord.update({
        where: { id },
        data: {
          isArchived: true,
          archivedAt: new Date(),
          archiveReason: reason ? reason.trim() : null,
        },
      });

      if (existing.deceasedRecordId) {
        await recomputeDeceasedPaymentTotals(tx, existing.deceasedRecordId);
      }
    });

    invalidateServerCache('payments', 'deceased', 'overview', 'payors', 'sms', 'notifications');
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    revalidatePath('/admin/archive');
    return { success: true };
  } catch (error: any) {
    console.error('Error archiving payment record:', error);
    return { success: false, error: error.message };
  }
}

export async function getArchivedPaymentRecords() {
  try {
    await requireAdmin();
    const records = await prisma.paymentRecord.findMany({
      where: {
        isArchived: true,
        isPlaceholder: false,
        NOT: { paymentType: 'BALANCE_RESET' },
      },
      select: {
        id: true,
        REF_NO: true,
        OR_NO: true,
        PAYORS_NAME: true,
        NAME_OF_DECEASED: true,
        YEAR: true,
        yearCoveredStart: true,
        yearCoveredEnd: true,
        PAID: true,
        DATE_PAID: true,
        METHOD: true,
        REMARKS: true,
        archivedAt: true,
        archiveReason: true,
        deceasedRecordId: true,
      },
      orderBy: { archivedAt: 'desc' },
    });
    return { success: true, records };
  } catch (error: any) {
    console.error('Error fetching archived payment records:', error);
    return { success: false, records: [], error: error.message };
  }
}

export async function unarchivePaymentRecord(id: string) {
  try {
    await requireAdmin();
    const existing = await prisma.paymentRecord.findUnique({ where: { id } });
    if (!existing) throw new Error('Archived payment record not found.');

    await prisma.$transaction(async (tx) => {
      await tx.paymentRecord.update({
        where: { id },
        data: {
          isArchived: false,
          archivedAt: null,
          archiveReason: null,
        },
      });
      if (existing.deceasedRecordId) {
        await recomputeDeceasedPaymentTotals(tx, existing.deceasedRecordId);
      }
    });

    invalidateServerCache('payments', 'deceased', 'overview', 'payors', 'sms', 'notifications');
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    return { success: true };
  } catch (error: any) {
    console.error('Error restoring payment record:', error);
    return { success: false, error: error.message || 'Failed to restore payment record.' };
  }
}

export async function deletePaymentRecord(id: string) {
  try {
    await requireRole(['Super Administrator']);

    const existing = await prisma.paymentRecord.findUnique({ where: { id } });
    if (!existing) throw new Error('Payment record not found');

    await prisma.$transaction(async (tx) => {
      await tx.paymentRecord.delete({ where: { id } });
      if (existing.deceasedRecordId) {
        await recomputeDeceasedPaymentTotals(tx, existing.deceasedRecordId);
      }
    });

    invalidateServerCache('payments', 'deceased', 'overview', 'payors', 'sms', 'notifications');
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    return { success: true };
  } catch (error: any) {
    console.error('Error deleting payment record:', error);
    return { success: false, error: error.message };
  }
}
