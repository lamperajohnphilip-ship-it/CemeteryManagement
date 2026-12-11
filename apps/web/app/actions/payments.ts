'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '../../lib/auth';
import { calculateFinancialStatus, normalizePersonName } from '../../lib/records-normalizer';
import { buildDeceasedRentalTimeline } from '../../lib/rental-timeline';
import { getOrSetServerCache, invalidateServerCache } from '../../lib/server-cache';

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

  return await txClient.deceasedRecord.update({
    where: { id: deceasedRecordId },
    data: {
      TOTAL_DUE: s.totalRentalFees,
      PAID: s.totalAmountPaid,
      BALANCE: s.totalOutstandingBalance,
      STATUS: dbStatus,
      lastPaymentYear: s.lastFullyPaidYear ?? deceased.lastPaymentYear,
      lastPaymentDate: tl.paymentHistory.length > 0 ? new Date() : deceased.lastPaymentDate,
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

    const totalDue = parseFloat(data.TOTAL_DUE as any) || deceased.TOTAL_DUE || 0;
    const paid = parseFloat(data.PAID as any) || 0;
    const yearStart =
      data.yearCoveredStart && Number.isInteger(data.yearCoveredStart)
        ? data.yearCoveredStart
        : parseInt(data.YEAR as any) || new Date().getFullYear();
    const yearEnd =
      data.yearCoveredEnd && Number.isInteger(data.yearCoveredEnd) && data.yearCoveredEnd >= yearStart
        ? data.yearCoveredEnd
        : yearStart;

    if (totalDue < 0 || paid <= 0) {
      throw new Error('Payment amount must be greater than zero and total due cannot be negative.');
    }

    const cleanOR = data.OR_NO?.trim();
    if (cleanOR) {
      const existingOR = await prisma.paymentRecord.findFirst({
        where: { OR_NO: cleanOR, NOT: { isArchived: true } },
      });
      if (existingOR) {
        throw new Error(`Official Receipt (OR) No. "${cleanOR}" has already been recorded.`);
      }
    }

    // Prevent duplicate payment for an already fully paid rental period
    const preTl = buildDeceasedRentalTimeline(deceased, deceased.payments || []);
    const selectedRangeDue = Array.from(
      { length: yearEnd - yearStart + 1 },
      (_, idx) => yearStart + idx
    ).reduce((sum, yr) => {
      const row = preTl.timeline.find((r) => r.year === yr);
      return sum + (row ? row.balance : preTl.annualRentalRate);
    }, 0);
    if (selectedRangeDue <= 0.005) {
      const periodText = yearStart === yearEnd ? `Rental Year ${yearStart}` : `Rental Years ${yearStart}–${yearEnd}`;
      throw new Error(`Duplicate payment prevented: ${periodText} is already fully paid.`);
    }

    const { balance, status } = calculateFinancialStatus(Math.max(selectedRangeDue, totalDue), paid);
    const refNo = await generatePaymentRefNo();
    const recordedByName = admin.name || admin.email || 'Administrator';

    const record = await prisma.$transaction(async (tx) => {
      // Resolve Payor cleanly
      let resolvedPayorId = data.payorId || deceased.payorId || null;
      let resolvedPayorName = deceased.payor?.name || deceased.PAYORS_NAME || 'Unassigned';

      if (data.payorId && data.payorId !== deceased.payorId) {
        const p = await tx.payor.findUnique({ where: { id: data.payorId } });
        if (p) {
          resolvedPayorId = p.id;
          resolvedPayorName = p.name;
        }
      } else if (!resolvedPayorId && data.PAYORS_NAME?.trim()) {
        const cleanPayor = normalizePersonName(data.PAYORS_NAME);
        if (cleanPayor && cleanPayor.toLowerCase() !== 'unassigned' && cleanPayor.toLowerCase() !== 'unknown') {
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
        }
      }

      // If Deceased didn't have a payor yet, link it cleanly
      if (resolvedPayorId && !deceased.payorId) {
        await tx.deceasedRecord.update({
          where: { id: deceased.id },
          data: {
            payorId: resolvedPayorId,
            PAYORS_NAME: resolvedPayorName,
          },
        });
      }

      const periodLabel = yearStart === yearEnd ? `${yearStart}` : `${yearStart}–${yearEnd}`;
      const createdPayment = await tx.paymentRecord.create({
        data: {
          REF_NO: refNo,
          PAYORS_NAME: resolvedPayorName,
          CONTACT_NO: deceased.payor?.contactNo || (deceased.CONTACT_NO !== 'N/A' ? deceased.CONTACT_NO : null),
          NAME_OF_DECEASED: deceased.NAME_OF_DECEASED,
          ADDRESS: deceased.payor?.address || (deceased.ADDRESS !== 'N/A' ? deceased.ADDRESS : null),
          DATE_OF_BIRTH: deceased.DATE_OF_BIRTH,
          DATE_OF_DEATH: deceased.DATE_OF_DEATH,
          YEAR: yearStart,
          yearCoveredStart: yearStart,
          yearCoveredEnd: yearEnd,
          TOTAL_DUE: selectedRangeDue,
          PAID: paid,
          BALANCE: Math.max(0, selectedRangeDue - paid),
          STATUS: Math.max(0, selectedRangeDue - paid) <= 0.005 ? 'PAID' : status,
          REMARKS: data.REMARKS?.trim() || `Rental ${periodLabel} · OR #${cleanOR || refNo}`,
          reviewNotes: `Recorded by: ${recordedByName}`,
          OR_NO: cleanOR || null,
          DATE_PAID: data.DATE_PAID || new Date().toISOString().split('T')[0],
          METHOD: data.METHOD || 'Cash',
          DUE_DATE: data.DUE_DATE || null,
          deceasedRecordId: deceased.id,
          payorId: resolvedPayorId,
          graveLocation: deceased.graveLocation,
          sectionBlock: deceased.sectionBlock,
          lotNumber: deceased.lotNumber,
          relationship: deceased.relationship,
          paymentType: 'RENTAL',
          isPlaceholder: false,
        },
      });

      await recomputeDeceasedPaymentTotals(tx, deceased.id);
      return createdPayment;
    });

    const smsRecipient = deceased.payor?.contactNo || deceased.CONTACT_NO;
    if (smsRecipient && smsRecipient.trim() && smsRecipient !== 'N/A') {
      try {
        const { sendSmsNotification } = await import('./sms');
        const { buildPaymentConfirmationSms } = await import('../../lib/sms-utils');
        const smsText = buildPaymentConfirmationSms({
          payorName: record.PAYORS_NAME || deceased.payor?.name || deceased.PAYORS_NAME,
          deceasedName: deceased.NAME_OF_DECEASED,
          amountPaid: paid,
          paymentDate: record.DATE_PAID || undefined,
          remainingBalance: balance,
          orNo: cleanOR || undefined,
        });
        await sendSmsNotification({
          recipient: smsRecipient.trim(),
          recipientName: record.PAYORS_NAME || deceased.payor?.name || deceased.PAYORS_NAME,
          message: smsText,
          type: 'PAYMENT_RECEIVED',
          sentBy: admin.name || 'System Administrator',
          deceasedRecordId: deceased.id,
          payorId: record.payorId || undefined,
          paymentRecordId: record.id,
        });
      } catch (smsErr) {
        console.warn('Could not send payment receipt SMS:', smsErr);
      }
    }

    invalidateServerCache('payments', 'deceased', 'overview', 'payors', 'sms', 'notifications');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/cemetery-overview');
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

    const totalDue = data.TOTAL_DUE !== undefined ? parseFloat(data.TOTAL_DUE as any) : existing.TOTAL_DUE;
    const paid = data.PAID !== undefined ? parseFloat(data.PAID as any) : existing.PAID;

    if (totalDue < 0 || paid < 0) {
      throw new Error('Amounts cannot be negative.');
    }

    if (data.OR_NO && data.OR_NO.trim() !== existing.OR_NO) {
      const existingOR = await prisma.paymentRecord.findFirst({
        where: { OR_NO: data.OR_NO.trim(), NOT: { isArchived: true } },
      });
      if (existingOR && existingOR.id !== id) {
        throw new Error(`Official Receipt (OR) No. "${data.OR_NO.trim()}" is already assigned to another record.`);
      }
    }

    const { balance, status } = calculateFinancialStatus(totalDue, paid);

    const record = await prisma.$transaction(async (tx) => {
      const updated = await tx.paymentRecord.update({
        where: { id },
        data: {
          TOTAL_DUE: totalDue,
          PAID: paid,
          BALANCE: balance,
          STATUS: status,
          isPlaceholder: paid > 0 || Boolean(data.OR_NO?.trim() || existing.OR_NO) ? false : existing.isPlaceholder,
          ...(data.YEAR !== undefined ? { YEAR: parseInt(data.YEAR as any) } : {}),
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
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/cemetery-overview');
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
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/cemetery-overview');
    revalidatePath('/admin/sms');
    return { success: true };
  } catch (error: any) {
    console.error('Error archiving payment record:', error);
    return { success: false, error: error.message };
  }
}

export async function deletePaymentRecord(id: string) {
  try {
    await requireAdmin();

    const existing = await prisma.paymentRecord.findUnique({ where: { id } });
    if (!existing) throw new Error('Payment record not found');

    await prisma.$transaction(async (tx) => {
      await tx.paymentRecord.delete({ where: { id } });
      if (existing.deceasedRecordId) {
        await recomputeDeceasedPaymentTotals(tx, existing.deceasedRecordId);
      }
    });

    invalidateServerCache('payments', 'deceased', 'overview', 'payors', 'sms', 'notifications');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    return { success: true };
  } catch (error: any) {
    console.error('Error deleting payment record:', error);
    return { success: false, error: error.message };
  }
}
