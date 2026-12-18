'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '../../lib/auth';
import { invalidateServerCache } from '../../lib/server-cache';
import { syncDueDateNotifications } from '../../lib/due-date-notifications';
import {
  calculateAgeAtDeath,
  evaluateDeceasedDataQuality,
  normalizePersonName,
  parseAndNormalizeGrave,
} from '../../lib/records-normalizer';
import {
  buildDeceasedRentalTimeline,
  calculateProgressiveAnnualFee,
  getManilaCalendarParts,
  type RentalYearRow,
  type RentalTimelineSummary,
  type EnrichedPaymentHistoryItem,
} from '../../lib/rental-timeline';

const getCurrentYear = () => getManilaCalendarParts().year;
const DEFAULT_ANNUAL_RENTAL_RATE = 500;

async function generateRentalRefNo(txClient: any = prisma): Promise<string> {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  for (let i = 0; i < 20; i++) {
    const rand = Math.floor(1000 + Math.random() * 9000);
    const refNo = `RENT-${dateStr}-${rand}`;
    const exists = await txClient.paymentRecord.findUnique({ where: { REF_NO: refNo } });
    if (!exists) return refNo;
  }
  return `RENT-${dateStr}-${Date.now().toString().slice(-5)}`;
}

function getLatestGenuinePaymentDate(
  paymentHistory: Array<{ datePaid?: string | null; paymentType?: string | null; amountPaid?: number }>
): Date | null {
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

export interface DeceasedRelativeItem {
  id: string;
  ref: string;
  name: string;
  payorId?: string | null;
  payorName?: string;
  payorContact?: string;
  payorAddress?: string;
  relationship: string;
  sectionBlock?: string | null;
  lotNumber?: string | null;
  graveLocation: string;
  graveStatus: string;
  birthDate?: string;
  deathDate?: string;
  burialDate?: string;
  ageAtDeath?: number | null;
  gender?: string;
  civilStatus?: string;
  additionalInfo?: string;
  needsReview: boolean;
  reviewFlags: string[];
  dataVerified: boolean;
  burialYear: number;
  annualRentalRate: number;
  currentYearFee?: number | null;
  lastPaymentYear: number;
  lastPaymentDate?: string;
  totalDue: number;
  recordedBalance: number;
  totalPaid: number;
  unpaidYearsCount: number;
  unpaidYearsRange: string;
  outstandingBalance: number;
  paymentStatus: 'Paid' | 'Partially Paid' | 'Unpaid' | 'Overdue';
  // Chronological Rental Timeline & Verification Metadata
  rentalStartYear: number | null;
  rentalStartDate: string | null;
  rentalStartSource: 'Burial Date' | 'Date of Death' | 'Recorded Year' | 'Missing';
  startDateMissing: boolean;
  rentalTimeline: RentalYearRow[];
  timelineSummary: RentalTimelineSummary;
  unallocatedPaymentsCount: number;
  legacyPaidDiscrepancy: number;
  payments: EnrichedPaymentHistoryItem[];
}

export interface PayorRecordItem {
  id: string;
  name: string;
  contactNo: string;
  address: string;
  email?: string;
  notes?: string;
  deceasedCount: number;
  deceasedList: DeceasedRelativeItem[];
  combinedCurrentAnnualFee?: number;
  totalOutstandingBalance: number;
  totalPaid: number;
  totalUnpaidYears: number;
  latestPaymentYear: number;
  lastPaymentDate?: string;
  paymentStatus: 'Paid' | 'Partially Paid' | 'Unpaid' | 'Overdue';
  paymentHistory: Array<{
    id: string;
    ref: string;
    orNo?: string;
    deceasedName: string;
    deceasedId?: string;
    amountPaid: number;
    datePaid?: string;
    method?: string;
    remarks?: string;
    isPlaceholder?: boolean;
  }>;
}

/**
 * Calculates canonical chronological rental timeline & totals for a deceased record.
 * Never invents missing start dates, never fabricates past payments, and never marks
 * earlier unpaid years as paid when a later payment is recorded.
 */
function computeDeceasedRentalStatus(d: any, payments: any[]): DeceasedRelativeItem {
  const tl = buildDeceasedRentalTimeline(d, payments || []);
  const { summary } = tl;

  const birthDateStr = d.DATE_OF_BIRTH ? new Date(d.DATE_OF_BIRTH).toISOString().split('T')[0] : undefined;
  const deathDateStr = d.DATE_OF_DEATH ? new Date(d.DATE_OF_DEATH).toISOString().split('T')[0] : undefined;
  const burialDateStr = d.burialDate ? new Date(d.burialDate).toISOString().split('T')[0] : undefined;
  const latestTxDate = tl.paymentHistory[0]?.datePaid || undefined;
  const lastDatePaidStr =
    latestTxDate ||
    (d.lastPaymentDate ? new Date(d.lastPaymentDate).toISOString().split('T')[0] : undefined);

  const grave = parseAndNormalizeGrave({
    graveLocation: d.graveLocation,
    sectionBlock: d.sectionBlock,
    lotNumber: d.lotNumber,
  });

  const payorDisplay =
    d.payor?.name || (d.PAYORS_NAME && d.PAYORS_NAME.toLowerCase() !== 'unknown' ? d.PAYORS_NAME : 'Unassigned');

  const reviewFlags = Array.isArray(d.reviewFlags) ? [...d.reviewFlags] : [];
  if (tl.startDateMissing && !reviewFlags.includes('Missing Rental Start / Burial Date')) {
    reviewFlags.push('Missing Rental Start / Burial Date');
  }
  if (tl.unallocatedPayments.length > 0 && !reviewFlags.includes('Payment Missing Assigned Rental Year')) {
    reviewFlags.push('Payment Missing Assigned Rental Year');
  }

  return {
    id: d.id,
    ref: d.REF_NO,
    name: d.NAME_OF_DECEASED,
    payorId: d.payorId || null,
    payorName: payorDisplay,
    payorContact: d.payor?.contactNo || (d.CONTACT_NO && d.CONTACT_NO !== 'N/A' ? d.CONTACT_NO : undefined),
    payorAddress: d.payor?.address || (d.ADDRESS && d.ADDRESS !== 'N/A' ? d.ADDRESS : undefined),
    relationship: d.relationship || 'Relative',
    sectionBlock: d.sectionBlock || grave.sectionBlock,
    lotNumber: d.lotNumber || grave.lotNumber,
    graveLocation: d.graveLocation || grave.graveLocation,
    graveStatus: d.graveStatus && d.graveStatus.toLowerCase() !== 'reserved' ? d.graveStatus : 'Occupied',
    birthDate: birthDateStr,
    deathDate: deathDateStr,
    burialDate: burialDateStr,
    ageAtDeath: d.ageAtDeath ?? calculateAgeAtDeath(d.DATE_OF_BIRTH, d.DATE_OF_DEATH),
    gender: d.gender || 'Unknown',
    civilStatus: d.civilStatus || undefined,
    additionalInfo: d.additionalInfo || undefined,
    needsReview: Boolean(d.needsReview) || tl.startDateMissing || tl.unallocatedPayments.length > 0,
    reviewFlags,
    dataVerified: Boolean(d.dataVerified) && !tl.startDateMissing && tl.unallocatedPayments.length === 0,
    burialYear: tl.rentalStartYear || d.YEAR || getCurrentYear(),
    annualRentalRate: tl.annualRentalRate,
    currentYearFee: tl.currentYearFee,
    lastPaymentYear: summary.lastFullyPaidYear || d.lastPaymentYear || tl.rentalStartYear || getCurrentYear(),
    lastPaymentDate: lastDatePaidStr,
    totalDue: summary.totalFeesDueToDate,
    recordedBalance: summary.totalOutstandingBalance,
    totalPaid: summary.totalAmountPaid,
    unpaidYearsCount: summary.unsettledYearsCount,
    unpaidYearsRange: summary.unpaidYearsRange,
    outstandingBalance: summary.totalOutstandingBalance,
    paymentStatus: summary.overallStatus,
    rentalStartYear: tl.rentalStartYear,
    rentalStartDate: tl.rentalStartDate,
    rentalStartSource: tl.rentalStartSource,
    startDateMissing: tl.startDateMissing,
    rentalTimeline: tl.timeline,
    timelineSummary: summary,
    unallocatedPaymentsCount: tl.unallocatedPayments.length,
    legacyPaidDiscrepancy: tl.legacyPaidDiscrepancy,
    payments: tl.paymentHistory,
  };
}

/**
 * Get Payor Summary Statistics for Dashboard & Module Header
 */
export async function getPayorSummaryStats() {
  try {
    await requireAdmin();

    const [totalPayors, allActiveDeceased] = await Promise.all([
      prisma.payor.count(),
      prisma.deceasedRecord.findMany({
        where: { NOT: { isArchived: true } },
        include: {
          payments: {
            where: { NOT: { isArchived: true } },
            orderBy: { createdAt: 'desc' },
          },
          payor: true,
        },
      }),
    ]);

    const totalDeceasedPersons = allActiveDeceased.length;
    let assignedDeceasedCount = 0;
    let unassignedDeceasedCount = 0;
    const overduePayorIds = new Set<string>();
    let flaggedForReviewCount = 0;
    let totalOutstandingRentalBalances = 0;
    let totalRentalCollected = 0;
    let paidRecordsCount = 0;
    let partialRecordsCount = 0;
    let unpaidRecordsCount = 0;

    for (const d of allActiveDeceased) {
      if (d.payorId) assignedDeceasedCount++;
      else unassignedDeceasedCount++;
      if (d.needsReview) flaggedForReviewCount++;

      const computed = computeDeceasedRentalStatus(d, d.payments || []);
      totalOutstandingRentalBalances += computed.outstandingBalance;
      totalRentalCollected += computed.totalPaid;
      if (computed.paymentStatus === 'Paid') {
        paidRecordsCount++;
      } else if (computed.paymentStatus === 'Partially Paid') {
        partialRecordsCount++;
        if (d.payorId) overduePayorIds.add(d.payorId);
      } else {
        unpaidRecordsCount++;
        if (d.payorId) overduePayorIds.add(d.payorId);
      }
    }

    const overduePayorsCount = overduePayorIds.size;

    return {
      success: true,
      stats: {
        totalPayors,
        totalDeceasedPersons,
        totalDeceasedUnderPayors: assignedDeceasedCount,
        assignedDeceasedCount,
        unassignedDeceasedCount,
        overduePayorsCount,
        flaggedForReviewCount,
        totalOutstandingRentalBalances,
        totalRentalCollected,
        paidRecordsCount,
        partialRecordsCount,
        unpaidRecordsCount,
      },
    };
  } catch (error: any) {
    console.error('Error getting payor summary stats:', error);
    return {
      success: false,
      error: error.message || 'Failed to fetch payor statistics.',
      stats: {
        totalPayors: 0,
        totalDeceasedPersons: 0,
        totalDeceasedUnderPayors: 0,
        assignedDeceasedCount: 0,
        unassignedDeceasedCount: 0,
        overduePayorsCount: 0,
        flaggedForReviewCount: 0,
        totalOutstandingRentalBalances: 0,
        totalRentalCollected: 0,
        paidRecordsCount: 0,
        partialRecordsCount: 0,
        unpaidRecordsCount: 0,
      },
    };
  }
}

/**
 * Get Full Payors List with Deceased Relatives, Unpaid Rental Years, and Payment Records
 */
export async function getPayors(options?: {
  search?: string;
  statusFilter?: string;
}) {
  try {
    await requireAdmin();

    const [payors, unassignedRaw] = await Promise.all([
      prisma.payor.findMany({
        include: {
          deceasedRecords: {
            where: { NOT: { isArchived: true } },
            include: {
              payments: {
                where: { NOT: { isArchived: true } },
                orderBy: { createdAt: 'desc' },
              },
              payor: true,
            },
            orderBy: { NAME_OF_DECEASED: 'asc' },
          },
          paymentRecords: {
            where: {
              NOT: { isArchived: true },
              isPlaceholder: false,
              PAID: { gt: 0 },
              paymentType: { not: 'BALANCE_RESET' },
            },
            include: { deceasedRecord: true },
            orderBy: { createdAt: 'desc' },
          },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.deceasedRecord.findMany({
        where: {
          NOT: { isArchived: true },
          payorId: null,
        },
        include: {
          payments: {
            where: { NOT: { isArchived: true } },
            orderBy: { createdAt: 'desc' },
          },
        },
        orderBy: { NAME_OF_DECEASED: 'asc' },
      }),
    ]);

    const unassignedDeceased: DeceasedRelativeItem[] = unassignedRaw.map((d) =>
      computeDeceasedRentalStatus(d, d.payments || [])
    );

    let result: PayorRecordItem[] = [];

    for (const p of payors) {
      const deceasedList: DeceasedRelativeItem[] = [];
      let totalOutstandingBalance = 0;
      let combinedCurrentAnnualFee = 0;
      let totalPaid = 0;
      let totalUnpaidYears = 0;
      let latestPaymentYear = 0;
      let latestPaymentDate: string | undefined = undefined;
      let hasUnpaid = false;
      let hasPartial = false;

      for (const d of p.deceasedRecords) {
        const computed = computeDeceasedRentalStatus(d, d.payments || []);
        deceasedList.push(computed);

        totalOutstandingBalance += computed.outstandingBalance;
        if (typeof computed.currentYearFee === 'number') {
          combinedCurrentAnnualFee += computed.currentYearFee;
        }
        totalPaid += computed.totalPaid;
        totalUnpaidYears += computed.unpaidYearsCount;

        if (computed.lastPaymentYear > latestPaymentYear) latestPaymentYear = computed.lastPaymentYear;
        if (computed.lastPaymentDate && (!latestPaymentDate || computed.lastPaymentDate > latestPaymentDate)) {
          latestPaymentDate = computed.lastPaymentDate;
        }
        if (computed.paymentStatus === 'Unpaid') hasUnpaid = true;
        if (computed.paymentStatus === 'Partially Paid') hasPartial = true;
      }

      const overallStatus: 'Paid' | 'Partially Paid' | 'Unpaid' =
        totalOutstandingBalance === 0
          ? 'Paid'
          : hasPartial || totalPaid > 0
            ? 'Partially Paid'
            : hasUnpaid
              ? 'Unpaid'
              : 'Paid';

      const paymentHistory = (p.paymentRecords || []).map((pay) => ({
        id: pay.id,
        ref: pay.REF_NO,
        orNo: pay.OR_NO || undefined,
        deceasedName: pay.deceasedRecord?.NAME_OF_DECEASED || pay.NAME_OF_DECEASED,
        deceasedId: pay.deceasedRecordId || undefined,
        amountPaid: parseFloat(pay.PAID as any) || 0,
        datePaid: pay.DATE_PAID || (pay.createdAt ? new Date(pay.createdAt).toISOString().split('T')[0] : undefined),
        method: pay.METHOD || 'Cash',
        remarks: pay.REMARKS || undefined,
        isPlaceholder: Boolean(pay.isPlaceholder),
      }));

      result.push({
        id: p.id,
        name: p.name,
        contactNo: p.contactNo || '—',
        address: p.address || '—',
        email: p.email || undefined,
        notes: p.notes || undefined,
        deceasedCount: p.deceasedRecords.length,
        deceasedList,
        combinedCurrentAnnualFee: Math.round(combinedCurrentAnnualFee * 100) / 100,
        totalOutstandingBalance: Math.round(totalOutstandingBalance * 100) / 100,
        totalPaid,
        totalUnpaidYears,
        latestPaymentYear: latestPaymentYear || getCurrentYear(),
        lastPaymentDate: latestPaymentDate,
        paymentStatus: overallStatus,
        paymentHistory,
      });
    }

    if (options?.search && options.search.trim()) {
      const q = options.search.toLowerCase().trim();
      result = result.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.contactNo.toLowerCase().includes(q) ||
          p.address.toLowerCase().includes(q) ||
          p.deceasedList.some(
            (d) =>
              d.name.toLowerCase().includes(q) ||
              d.ref.toLowerCase().includes(q) ||
              d.graveLocation.toLowerCase().includes(q)
          )
      );
    }

    if (options?.statusFilter && options.statusFilter !== 'all') {
      const sf = options.statusFilter.toLowerCase();
      result = result.filter((p) => {
        const ps = p.paymentStatus.toLowerCase();
        if (sf === 'unpaid' || sf === 'overdue') return ps === 'unpaid' || ps === 'overdue';
        if (sf === 'partially paid' || sf === 'partial') return ps === 'partially paid' || ps === 'partial';
        if (sf === 'paid') return ps === 'paid';
        return ps === sf;
      });
    }

    return { success: true, payors: result, unassignedDeceased };
  } catch (error: any) {
    console.error('Error fetching payors:', error);
    return {
      success: false,
      error: error.message || 'Failed to fetch payor records.',
      payors: [],
      unassignedDeceased: [],
    };
  }
}

/**
 * Record a Cemetery Rental Payment for a specific Deceased Relative under a Payor
 * Explicitly allocates payment to the selected rental year(s) without marking earlier unpaid years as paid.
 */
export async function recordPayorRentalPayment(data: {
  payorId: string;
  deceasedRecordId: string;
  orNo: string;
  amountPaid: number;
  yearPaid: number;
  yearsCovered?: number;
  yearCoveredStart?: number;
  yearCoveredEnd?: number;
  paymentDate?: string;
  method?: string;
  remarks?: string;
}) {
  try {
    const admin = await requireAdmin();

    if (!data.payorId || !data.deceasedRecordId) {
      throw new Error('Payor and Deceased Record are required.');
    }
    if (!data.orNo || !data.orNo.trim()) {
      throw new Error('Official Receipt (OR) number is required.');
    }
    const cleanOR = data.orNo.trim();
    const amount = Number(data.amountPaid);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('Payment amount must be a valid number greater than zero.');
    }

    const payor = await prisma.payor.findUnique({ where: { id: data.payorId } });
    if (!payor) throw new Error('Payor not found.');

    const deceasedInitial = await prisma.deceasedRecord.findUnique({
      where: { id: data.deceasedRecordId },
    });
    if (!deceasedInitial) throw new Error('Deceased record not found.');

    const annualRate = deceasedInitial.annualRentalRate || DEFAULT_ANNUAL_RENTAL_RATE;
    const yearStart =
      data.yearCoveredStart && Number.isInteger(data.yearCoveredStart)
        ? data.yearCoveredStart
        : Math.max(1900, Math.round(data.yearPaid || getCurrentYear()));
    const yearsCount =
      data.yearCoveredEnd && data.yearCoveredEnd >= yearStart
        ? data.yearCoveredEnd - yearStart + 1
        : data.yearsCovered && data.yearsCovered > 0
          ? Math.round(data.yearsCovered)
          : 1;
    if (yearsCount > 50) {
      throw new Error('Payment coverage period cannot exceed 50 years in a single transaction.');
    }
    const yearEnd =
      data.yearCoveredEnd && data.yearCoveredEnd >= yearStart
        ? data.yearCoveredEnd
        : yearStart + yearsCount - 1;

    const paymentDateStr = data.paymentDate || new Date().toISOString().split('T')[0] || '';
    const recordedByName = admin.name || admin.email || 'Administrator';
    const periodLabel = yearStart === yearEnd ? `${yearStart}` : `${yearStart}–${yearEnd}`;

    const result = await prisma.$transaction(async (tx) => {
      const existingOR = await tx.paymentRecord.findFirst({
        where: { OR_NO: cleanOR, NOT: { isArchived: true } },
      });
      if (existingOR) {
        throw new Error(`Official Receipt (OR) #${cleanOR} is already recorded in the system.`);
      }

      const deceased = await tx.deceasedRecord.findUnique({
        where: { id: data.deceasedRecordId },
        include: {
          payments: {
            where: { NOT: { isArchived: true } },
            orderBy: { createdAt: 'asc' },
          },
        },
      });
      if (!deceased) throw new Error('Deceased record not found.');

      // Duplicate protection: block if any year in the selected range is already fully paid
      const preTimeline = buildDeceasedRentalTimeline(deceased, deceased.payments || []);
      if (preTimeline.startDateMissing || preTimeline.deathYear === null) {
        throw new Error(
          `Cannot compute annual cemetery fee: Date of Death is missing for ${deceased.NAME_OF_DECEASED}. Please update Date of Death in Deceased Information first.`
        );
      }
      const coveredYears = Array.from({ length: yearsCount }, (_, idx) => yearStart + idx);
      const alreadyPaidYears = coveredYears.filter((yr) => {
        const existingRow = preTimeline.timeline.find((r) => r.year === yr);
        return Boolean(existingRow && existingRow.balance <= 0.005);
      });
      if (alreadyPaidYears.length > 0) {
        const periodText =
          alreadyPaidYears.length === 1
            ? `Rental Year ${alreadyPaidYears[0]}`
            : `Rental Years ${alreadyPaidYears.join(', ')}`;
        throw new Error(
          `Duplicate payment prevented: ${periodText} is already fully paid for ${deceased.NAME_OF_DECEASED}.`
        );
      }

      const selectedRangeDue =
        Math.round(
          coveredYears.reduce((sum, yr) => {
            const existingRow = preTimeline.timeline.find((r) => r.year === yr);
            return sum + (existingRow ? existingRow.balance : calculateProgressiveAnnualFee(yr, preTimeline.deathYear!));
          }, 0) * 100
        ) / 100;

      if (selectedRangeDue <= 0.005) {
        const periodText = yearStart === yearEnd ? `Rental Year ${yearStart}` : `Rental Years ${yearStart}–${yearEnd}`;
        throw new Error(
          `Duplicate payment prevented: ${periodText} is already fully paid for ${deceased.NAME_OF_DECEASED}.`
        );
      }
      if (amount > selectedRangeDue + 0.005) {
        throw new Error(
          `Payment amount (₱${amount.toLocaleString('en-PH', { minimumFractionDigits: 2 })}) exceeds the outstanding balance (₱${selectedRangeDue.toLocaleString('en-PH', { minimumFractionDigits: 2 })}) for ${periodLabel}.`
        );
      }

      const periodBalanceAfter = Math.max(0, Math.round((selectedRangeDue - amount) * 100) / 100);
      const txStatus = periodBalanceAfter <= 0.005 ? 'PAID' : 'PARTIAL';
      const refNo = await generateRentalRefNo(tx);

      const payment = await tx.paymentRecord.create({
        data: {
          REF_NO: refNo,
          PAYORS_NAME: payor.name,
          CONTACT_NO: payor.contactNo,
          NAME_OF_DECEASED: deceased.NAME_OF_DECEASED,
          ADDRESS: payor.address,
          DATE_OF_BIRTH: deceased.DATE_OF_BIRTH,
          DATE_OF_DEATH: deceased.DATE_OF_DEATH,
          YEAR: yearStart,
          TOTAL_DUE: selectedRangeDue,
          PAID: amount,
          BALANCE: periodBalanceAfter,
          STATUS: txStatus,
          REMARKS: data.remarks
            ? `Rental ${periodLabel} · OR #${cleanOR}: ${data.remarks}`
            : `Rental ${periodLabel} · OR #${cleanOR}`,
          reviewNotes: `Recorded by: ${recordedByName} | AllocatedYears:${coveredYears.join(',')}`,
          OR_NO: cleanOR,
          DATE_PAID: paymentDateStr,
          METHOD: data.method || 'Cash',
          deceasedRecordId: deceased.id,
          payorId: payor.id,
          graveLocation: deceased.graveLocation,
          sectionBlock: deceased.sectionBlock,
          lotNumber: deceased.lotNumber,
          relationship: deceased.relationship,
          yearCoveredStart: yearStart,
          yearCoveredEnd: yearEnd,
          paymentType: 'RENTAL',
          isPlaceholder: false,
        },
      });

      // Recompute canonical deceased totals strictly from chronological timeline
      const allActiveTxs = await tx.paymentRecord.findMany({
        where: { deceasedRecordId: deceased.id, NOT: { isArchived: true } },
        orderBy: { createdAt: 'asc' },
      });
      const postTimeline = buildDeceasedRentalTimeline(deceased, allActiveTxs);
      const s = postTimeline.summary;
      const dbStatus =
        s.overallStatus === 'Paid' ? 'PAID' : s.overallStatus === 'Partially Paid' ? 'PARTIAL' : 'UNPAID';
      const latestDate = getLatestGenuinePaymentDate(postTimeline.paymentHistory) ?? new Date(paymentDateStr);

      const updatedDeceased = await tx.deceasedRecord.update({
        where: { id: deceased.id },
        data: {
          TOTAL_DUE: s.totalFeesDueToDate,
          PAID: s.totalAmountPaid,
          BALANCE: s.totalOutstandingBalance,
          STATUS: dbStatus,
          lastPaymentYear: s.lastFullyPaidYear ?? null,
          lastPaymentDate: latestDate,
        },
      });

      return { payment, updatedDeceased, remainingBalance: s.totalOutstandingBalance };
    });

    if (payor.contactNo && payor.contactNo !== '—' && payor.contactNo !== 'N/A') {
      try {
        const { sendSmsNotification } = await import('./sms');
        const { buildPaymentConfirmationSms } = await import('../../lib/sms-utils');
        const smsMsg = buildPaymentConfirmationSms({
          payorName: payor.name,
          deceasedName: deceasedInitial.NAME_OF_DECEASED,
          amountPaid: amount,
          paymentDate: paymentDateStr,
          remainingBalance: result.remainingBalance,
          orNo: cleanOR,
        });
        await sendSmsNotification({
          recipient: payor.contactNo,
          recipientName: payor.name,
          message: smsMsg,
          type: 'PAYMENT_RECEIVED',
          sentBy: recordedByName,
          deceasedRecordId: deceasedInitial.id,
          payorId: payor.id,
          paymentRecordId: result.payment.id,
        });
      } catch (smsErr) {
        console.warn('Could not send payment receipt SMS:', smsErr);
      }
    }

    invalidateServerCache('payors', 'deceased', 'payments', 'overview', 'sms', 'notifications');
    void syncDueDateNotifications({ force: true }).catch(() => {});
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');

    return { success: true, record: result.payment };
  } catch (error: any) {
    console.error('Error recording payor rental payment:', error);
    return { success: false, error: error.message || 'Failed to record payment.' };
  }
}

/**
 * Assigns or updates the rental year/period covered by a historical payment transaction
 * and recalculates the deceased record's chronological totals immediately.
 */
export async function allocatePaymentToYears(
  paymentId: string,
  yearCoveredStart: number,
  yearCoveredEnd: number
) {
  try {
    await requireAdmin();

    if (!Number.isInteger(yearCoveredStart) || yearCoveredStart < 1900 || yearCoveredStart > getCurrentYear() + 15) {
      throw new Error('Please enter a valid starting rental year.');
    }
    const cleanEnd =
      Number.isInteger(yearCoveredEnd) && yearCoveredEnd >= yearCoveredStart
        ? yearCoveredEnd
        : yearCoveredStart;
    if (cleanEnd - yearCoveredStart + 1 > 50) {
      throw new Error('Payment coverage period cannot exceed 50 years.');
    }

    const existing = await prisma.paymentRecord.findUnique({ where: { id: paymentId } });
    if (!existing) throw new Error('Payment transaction not found.');

    await prisma.$transaction(async (tx) => {
      await tx.paymentRecord.update({
        where: { id: paymentId },
        data: {
          YEAR: yearCoveredStart,
          yearCoveredStart,
          yearCoveredEnd: cleanEnd,
          needsReview: false,
        },
      });

      if (existing.deceasedRecordId) {
        const deceased = await tx.deceasedRecord.findUnique({
          where: { id: existing.deceasedRecordId },
        });
        if (deceased) {
          const allActiveTxs = await tx.paymentRecord.findMany({
            where: { deceasedRecordId: deceased.id, NOT: { isArchived: true } },
            orderBy: { createdAt: 'asc' },
          });
          const tl = buildDeceasedRentalTimeline(deceased, allActiveTxs);
          const s = tl.summary;
          const dbStatus =
            s.overallStatus === 'Paid' ? 'PAID' : s.overallStatus === 'Partially Paid' ? 'PARTIAL' : 'UNPAID';
          await tx.deceasedRecord.update({
            where: { id: deceased.id },
            data: {
              TOTAL_DUE: s.totalFeesDueToDate,
              PAID: s.totalAmountPaid,
              BALANCE: s.totalOutstandingBalance,
              STATUS: dbStatus,
              lastPaymentYear: s.lastFullyPaidYear ?? null,
            },
          });
        }
      }
    });

    invalidateServerCache('payors', 'deceased', 'payments', 'overview', 'sms', 'notifications');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    return { success: true };
  } catch (error: any) {
    console.error('Error allocating payment to rental years:', error);
    return { success: false, error: error.message || 'Failed to assign rental year.' };
  }
}

/**
 * Sets a missing burial/rental start date on a flagged deceased record and recomputes its timeline.
 */
export async function setDeceasedRentalStartDate(deceasedRecordId: string, burialDateIso: string) {
  try {
    await requireAdmin();
    const parsed = new Date(burialDateIso);
    if (!burialDateIso || Number.isNaN(parsed.getTime())) {
      throw new Error('Please provide a valid rental start / burial date.');
    }

    const deceased = await prisma.deceasedRecord.findUnique({
      where: { id: deceasedRecordId },
      include: { payments: { where: { NOT: { isArchived: true } } } },
    });
    if (!deceased) throw new Error('Deceased record not found.');

    const updatedCandidate = {
      ...deceased,
      burialDate: parsed,
      YEAR: deceased.YEAR || parsed.getUTCFullYear(),
    };
    const tl = buildDeceasedRentalTimeline(updatedCandidate, deceased.payments || []);
    const s = tl.summary;
    const dbStatus =
      s.overallStatus === 'Paid' ? 'PAID' : s.overallStatus === 'Partially Paid' ? 'PARTIAL' : 'UNPAID';

    await prisma.deceasedRecord.update({
      where: { id: deceasedRecordId },
      data: {
        burialDate: parsed,
        YEAR: deceased.YEAR || parsed.getUTCFullYear(),
        TOTAL_DUE: s.totalFeesDueToDate,
        PAID: s.totalAmountPaid,
        BALANCE: s.totalOutstandingBalance,
        STATUS: dbStatus,
        lastPaymentYear: s.lastFullyPaidYear ?? null,
      },
    });

    invalidateServerCache('payors', 'deceased', 'payments', 'overview', 'sms', 'notifications');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    return { success: true };
  } catch (error: any) {
    console.error('Error setting rental start date:', error);
    return { success: false, error: error.message || 'Failed to save rental start date.' };
  }
}

/**
 * Update Payor Details (Contact Number, Address, Email, Notes) and synchronize to linked DeceasedRecords
 */
export async function updatePayor(
  id: string,
  data: {
    name?: string;
    contactNo?: string;
    address?: string;
    email?: string;
    notes?: string;
  }
) {
  try {
    await requireAdmin();

    const existing = await prisma.payor.findUnique({ where: { id } });
    if (!existing) throw new Error('Payor not found.');

    const cleanName = data.name?.trim() ? normalizePersonName(data.name) : existing.name;
    if (cleanName !== existing.name) {
      const collision = await prisma.payor.findFirst({
        where: { name: { equals: cleanName, mode: 'insensitive' }, NOT: { id } },
      });
      if (collision) {
        throw new Error(`Another payor named "${collision.name}" already exists.`);
      }
    }

    const nextContact = data.contactNo !== undefined ? data.contactNo.trim() || null : existing.contactNo;
    const nextAddress = data.address !== undefined ? data.address.trim() || null : existing.address;

    const updated = await prisma.$transaction(async (tx) => {
      const p = await tx.payor.update({
        where: { id },
        data: {
          name: cleanName,
          contactNo: nextContact,
          address: nextAddress,
          email: data.email !== undefined ? data.email.trim() || null : existing.email,
          notes: data.notes !== undefined ? data.notes.trim() || null : existing.notes,
        },
      });

      const linkedDeceased = await tx.deceasedRecord.findMany({ where: { payorId: id } });
      for (const d of linkedDeceased) {
        const quality = evaluateDeceasedDataQuality({
          REF_NO: d.REF_NO,
          NAME_OF_DECEASED: d.NAME_OF_DECEASED,
          DATE_OF_BIRTH: d.DATE_OF_BIRTH,
          DATE_OF_DEATH: d.DATE_OF_DEATH,
          burialDate: d.burialDate,
          gender: d.gender,
          sectionBlock: d.sectionBlock,
          lotNumber: d.lotNumber,
          graveLocation: d.graveLocation,
          graveStatus: d.graveStatus,
          payorId: id,
          PAYORS_NAME: cleanName,
          CONTACT_NO: nextContact || 'N/A',
          TOTAL_DUE: d.TOTAL_DUE,
          PAID: d.PAID,
          BALANCE: d.BALANCE,
          STATUS: d.STATUS,
          existingFlags: d.reviewFlags,
        });

        await tx.deceasedRecord.update({
          where: { id: d.id },
          data: {
            PAYORS_NAME: cleanName,
            CONTACT_NO: nextContact || 'N/A',
            ADDRESS: nextAddress || d.ADDRESS,
            needsReview: quality.needsReview,
            reviewFlags: quality.reviewFlags,
            dataVerified: !quality.needsReview,
          },
        });
      }

      await tx.paymentRecord.updateMany({
        where: { payorId: id },
        data: {
          PAYORS_NAME: cleanName,
          CONTACT_NO: nextContact,
          ADDRESS: nextAddress,
        },
      });

      return p;
    });

    invalidateServerCache('payors', 'deceased', 'payments', 'overview', 'sms', 'notifications');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    return { success: true, payor: updated };
  } catch (error: any) {
    console.error('Error updating payor:', error);
    return { success: false, error: error.message || 'Failed to update payor.' };
  }
}

/**
 * Update Deceased Person's Grave Location, Section/Block, Grave Status, Relationship, and Rental Rate
 */
export async function updateDeceasedGraveAndRelationship(
  deceasedRecordId: string,
  data: {
    relationship?: string;
    sectionBlock?: string;
    lotNumber?: string;
    graveLocation?: string;
    graveStatus?: string;
    annualRentalRate?: number;
    lastPaymentYear?: number;
  }
) {
  try {
    await requireAdmin();

    const existing = await prisma.deceasedRecord.findUnique({ where: { id: deceasedRecordId } });
    if (!existing) throw new Error('Deceased record not found.');

    const grave = parseAndNormalizeGrave({
      graveLocation: data.graveLocation !== undefined ? data.graveLocation : existing.graveLocation,
      sectionBlock: data.sectionBlock !== undefined ? data.sectionBlock : existing.sectionBlock,
      lotNumber: data.lotNumber !== undefined ? data.lotNumber : existing.lotNumber,
    });

    const rawStatus = data.graveStatus?.trim();
    if (rawStatus && rawStatus.toLowerCase() === 'reserved') {
      throw new Error('Reserved grave status is no longer supported. Choose Occupied or Available.');
    }
    const nextGraveStatus =
      rawStatus || (existing.graveStatus && existing.graveStatus.toLowerCase() !== 'reserved' ? existing.graveStatus : 'Occupied');

    const quality = evaluateDeceasedDataQuality({
      REF_NO: existing.REF_NO,
      NAME_OF_DECEASED: existing.NAME_OF_DECEASED,
      DATE_OF_BIRTH: existing.DATE_OF_BIRTH,
      DATE_OF_DEATH: existing.DATE_OF_DEATH,
      burialDate: existing.burialDate,
      gender: existing.gender,
      sectionBlock: grave.sectionBlock,
      lotNumber: grave.lotNumber,
      graveLocation: grave.graveLocation,
      graveStatus: nextGraveStatus,
      payorId: existing.payorId,
      PAYORS_NAME: existing.PAYORS_NAME,
      CONTACT_NO: existing.CONTACT_NO,
      TOTAL_DUE: existing.TOTAL_DUE,
      PAID: existing.PAID,
      BALANCE: existing.BALANCE,
      STATUS: existing.STATUS,
      existingFlags: existing.reviewFlags,
    });

    const updated = await prisma.$transaction(async (tx) => {
      const dec = await tx.deceasedRecord.update({
        where: { id: deceasedRecordId },
        data: {
          relationship: data.relationship?.trim() || existing.relationship,
          sectionBlock: grave.sectionBlock,
          lotNumber: grave.lotNumber,
          graveLocation: grave.graveLocation,
          graveStatus: nextGraveStatus,
          annualRentalRate: data.annualRentalRate ? parseFloat(data.annualRentalRate as any) : existing.annualRentalRate,
          lastPaymentYear: data.lastPaymentYear ? parseInt(data.lastPaymentYear as any) : existing.lastPaymentYear,
          needsReview: quality.needsReview,
          reviewFlags: quality.reviewFlags,
          dataVerified: !quality.needsReview,
        },
      });

      await tx.paymentRecord.updateMany({
        where: { deceasedRecordId },
        data: {
          graveLocation: grave.graveLocation,
          sectionBlock: grave.sectionBlock,
          lotNumber: grave.lotNumber,
          relationship: dec.relationship,
        },
      });

      return dec;
    });

    invalidateServerCache('payors', 'deceased', 'payments', 'overview', 'sms', 'notifications');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    return { success: true, record: updated };
  } catch (error: any) {
    console.error('Error updating grave and relationship:', error);
    return { success: false, error: error.message || 'Failed to update record.' };
  }
}

/**
 * Manually Create a New Payor
 */
export async function createPayor(data: {
  name: string;
  contactNo?: string;
  address?: string;
  email?: string;
  notes?: string;
}) {
  try {
    await requireAdmin();

    const cleanName = normalizePersonName(data.name);
    if (!cleanName) {
      return { success: false, error: 'Payor name is required.' };
    }

    const existing = await prisma.payor.findFirst({
      where: { name: { equals: cleanName, mode: 'insensitive' } },
    });
    if (existing) {
      return { success: false, error: `Payor "${existing.name}" already exists in the system.` };
    }

    const payor = await prisma.payor.create({
      data: {
        name: cleanName,
        contactNo: data.contactNo?.trim() || null,
        address: data.address?.trim() || null,
        email: data.email?.trim() || null,
        notes: data.notes?.trim() || null,
      },
    });

    invalidateServerCache('payors', 'deceased', 'payments', 'overview', 'sms', 'notifications');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/sms');
    return { success: true, payor };
  } catch (error: any) {
    console.error('Error creating payor:', error);
    return { success: false, error: error.message || 'Failed to create payor.' };
  }
}

/**
 * Delete a Payor (safely unlinks any deceased records first without deleting payment history)
 */
export async function deletePayor(payorId: string) {
  try {
    await requireAdmin();

    const payor = await prisma.payor.findUnique({ where: { id: payorId } });
    if (!payor) {
      return { success: false, error: 'Payor not found.' };
    }

    await prisma.$transaction(async (tx) => {
      await tx.deceasedRecord.updateMany({
        where: { payorId },
        data: { payorId: null, PAYORS_NAME: 'Unassigned', needsReview: true, dataVerified: false },
      });
      await tx.paymentRecord.updateMany({
        where: { payorId },
        data: { payorId: null },
      });
      await tx.payor.delete({ where: { id: payorId } });
    });

    invalidateServerCache('payors', 'deceased', 'payments', 'overview', 'sms', 'notifications');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/sms');
    return { success: true };
  } catch (error: any) {
    console.error('Error deleting payor:', error);
    return { success: false, error: error.message || 'Failed to delete payor.' };
  }
}

/**
 * Link an existing Deceased Record to a Payor
 */
export async function linkExistingDeceasedToPayor(data: {
  payorId: string;
  deceasedRecordId: string;
  relationship?: string;
  graveLocation?: string;
  annualRentalRate?: number;
  lastPaymentYear?: number;
}) {
  try {
    await requireAdmin();

    const payor = await prisma.payor.findUnique({ where: { id: data.payorId } });
    if (!payor) return { success: false, error: 'Payor not found.' };

    const deceased = await prisma.deceasedRecord.findUnique({ where: { id: data.deceasedRecordId } });
    if (!deceased) return { success: false, error: 'Deceased record not found.' };

    const grave = parseAndNormalizeGrave({
      graveLocation: data.graveLocation?.trim() || deceased.graveLocation,
      sectionBlock: deceased.sectionBlock,
      lotNumber: deceased.lotNumber,
    });

    const nextContact = payor.contactNo || deceased.CONTACT_NO;
    const nextAddress = payor.address || deceased.ADDRESS;

    const quality = evaluateDeceasedDataQuality({
      REF_NO: deceased.REF_NO,
      NAME_OF_DECEASED: deceased.NAME_OF_DECEASED,
      DATE_OF_BIRTH: deceased.DATE_OF_BIRTH,
      DATE_OF_DEATH: deceased.DATE_OF_DEATH,
      burialDate: deceased.burialDate,
      gender: deceased.gender,
      sectionBlock: grave.sectionBlock,
      lotNumber: grave.lotNumber,
      graveLocation: grave.graveLocation,
      graveStatus: deceased.graveStatus && deceased.graveStatus.toLowerCase() !== 'reserved' ? deceased.graveStatus : 'Occupied',
      payorId: payor.id,
      PAYORS_NAME: payor.name,
      CONTACT_NO: nextContact,
      TOTAL_DUE: deceased.TOTAL_DUE,
      PAID: deceased.PAID,
      BALANCE: deceased.BALANCE,
      STATUS: deceased.STATUS,
      existingFlags: deceased.reviewFlags,
    });

    await prisma.$transaction(async (tx) => {
      await tx.deceasedRecord.update({
        where: { id: data.deceasedRecordId },
        data: {
          payorId: payor.id,
          PAYORS_NAME: payor.name,
          CONTACT_NO: nextContact,
          ADDRESS: nextAddress,
          relationship: data.relationship?.trim() || deceased.relationship || 'Relative',
          sectionBlock: grave.sectionBlock,
          lotNumber: grave.lotNumber,
          graveLocation: grave.graveLocation,
          graveStatus: grave.isVerifiedFormat ? 'Occupied' : deceased.graveStatus,
          annualRentalRate: data.annualRentalRate ? parseFloat(data.annualRentalRate as any) : (deceased.annualRentalRate || 500),
          lastPaymentYear: data.lastPaymentYear ? parseInt(data.lastPaymentYear as any) : deceased.lastPaymentYear,
          needsReview: quality.needsReview,
          reviewFlags: quality.reviewFlags,
          dataVerified: !quality.needsReview,
        },
      });

      await tx.paymentRecord.updateMany({
        where: { deceasedRecordId: data.deceasedRecordId },
        data: {
          payorId: payor.id,
          PAYORS_NAME: payor.name,
          graveLocation: grave.graveLocation,
          sectionBlock: grave.sectionBlock,
          lotNumber: grave.lotNumber,
        },
      });
    });

    invalidateServerCache('payors', 'deceased', 'payments', 'overview', 'sms', 'notifications');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    return { success: true };
  } catch (error: any) {
    console.error('Error linking deceased to payor:', error);
    return { success: false, error: error.message || 'Failed to link deceased record.' };
  }
}

/**
 * Create a Brand New Deceased Relative directly under a Payor using canonical Deceased creation
 */
export async function createNewDeceasedUnderPayor(data: {
  payorId: string;
  name: string;
  relationship?: string;
  graveLocation?: string;
  sectionBlock?: string;
  lotNumber?: string;
  gender?: string;
  birthDate?: string;
  deathDate?: string;
  burialDate?: string;
  annualRentalRate?: number;
  lastPaymentYear?: number;
  remarks?: string;
}) {
  try {
    const { addDeceasedRecord } = await import('./deceased');
    return await addDeceasedRecord({
      payorId: data.payorId,
      NAME_OF_DECEASED: data.name,
      DATE_OF_BIRTH: data.birthDate || null,
      DATE_OF_DEATH: data.deathDate || null,
      burialDate: data.burialDate || null,
      gender: data.gender || 'Unknown',
      sectionBlock: data.sectionBlock,
      lotNumber: data.lotNumber,
      graveLocation: data.graveLocation || 'Unassigned Plot',
      relationship: data.relationship || 'Relative',
      annualRentalRate: data.annualRentalRate || DEFAULT_ANNUAL_RENTAL_RATE,
      lastPaymentYear: data.lastPaymentYear,
      additionalInfo: data.remarks?.trim(),
      REMARKS: data.graveLocation || data.remarks?.trim(),
    });
  } catch (error: any) {
    console.error('Error creating deceased under payor:', error);
    return { success: false, error: error.message || 'Failed to create deceased person.' };
  }
}

/**
 * Unlink a Deceased Person from a Payor (resets PAYORS_NAME to 'Unassigned' while keeping Payment History)
 */
export async function unlinkDeceasedFromPayor(deceasedRecordId: string) {
  try {
    await requireAdmin();

    const existing = await prisma.deceasedRecord.findUnique({ where: { id: deceasedRecordId } });
    if (!existing) return { success: false, error: 'Deceased record not found.' };

    const quality = evaluateDeceasedDataQuality({
      REF_NO: existing.REF_NO,
      NAME_OF_DECEASED: existing.NAME_OF_DECEASED,
      DATE_OF_BIRTH: existing.DATE_OF_BIRTH,
      DATE_OF_DEATH: existing.DATE_OF_DEATH,
      burialDate: existing.burialDate,
      gender: existing.gender,
      sectionBlock: existing.sectionBlock,
      lotNumber: existing.lotNumber,
      graveLocation: existing.graveLocation,
      graveStatus: existing.graveStatus,
      payorId: null,
      PAYORS_NAME: 'Unassigned',
      CONTACT_NO: existing.CONTACT_NO,
      TOTAL_DUE: existing.TOTAL_DUE,
      PAID: existing.PAID,
      BALANCE: existing.BALANCE,
      STATUS: existing.STATUS,
      existingFlags: existing.reviewFlags,
    });

    await prisma.deceasedRecord.update({
      where: { id: deceasedRecordId },
      data: {
        payorId: null,
        PAYORS_NAME: 'Unassigned',
        needsReview: quality.needsReview,
        reviewFlags: quality.reviewFlags,
        dataVerified: !quality.needsReview,
      },
    });

    invalidateServerCache('payors', 'deceased', 'payments', 'overview', 'sms', 'notifications');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    return { success: true };
  } catch (error: any) {
    console.error('Error unlinking deceased from payor:', error);
    return { success: false, error: error.message || 'Failed to unlink deceased person.' };
  }
}

/**
 * Fetch all Deceased Records for selection dropdown in Link Modal
 */
export async function getAllDeceasedForSelection() {
  try {
    await requireAdmin();

    const records = await prisma.deceasedRecord.findMany({
      where: { NOT: { isArchived: true } },
      select: {
        id: true,
        REF_NO: true,
        NAME_OF_DECEASED: true,
        PAYORS_NAME: true,
        payorId: true,
        payor: { select: { name: true } },
        sectionBlock: true,
        lotNumber: true,
        graveLocation: true,
        relationship: true,
        DATE_OF_DEATH: true,
      },
      orderBy: { NAME_OF_DECEASED: 'asc' },
    });

    return {
      success: true,
      records: records.map((r) => ({
        id: r.id,
        ref: r.REF_NO,
        REF_NO: r.REF_NO,
        name: r.NAME_OF_DECEASED,
        NAME_OF_DECEASED: r.NAME_OF_DECEASED,
        currentPayor: r.payor?.name || r.PAYORS_NAME,
        payor: r.payor,
        payorId: r.payorId,
        sectionBlock: r.sectionBlock,
        lotNumber: r.lotNumber,
        graveLocation: r.graveLocation || 'Unassigned Plot',
        relationship: r.relationship || 'Relative',
        deathDate: r.DATE_OF_DEATH ? new Date(r.DATE_OF_DEATH).toISOString().split('T')[0] : '',
        isAssigned: !!r.payorId,
      })),
    };
  } catch (error: any) {
    console.error('Error fetching deceased for selection:', error);
    return { success: false, records: [] };
  }
}

/**
 * Get all active deceased persons with rental calculation & payor assignment
 */
export async function getAllDeceasedPersonsMonitoring() {
  try {
    await requireAdmin();

    const records = await prisma.deceasedRecord.findMany({
      where: { NOT: { isArchived: true } },
      include: {
        payments: {
          where: { NOT: { isArchived: true } },
          orderBy: { createdAt: 'desc' },
        },
        payor: true,
      },
      orderBy: { NAME_OF_DECEASED: 'asc' },
    });

    const items: DeceasedRelativeItem[] = records.map((d) =>
      computeDeceasedRentalStatus(d, d.payments || [])
    );

    return { success: true, items };
  } catch (err: any) {
    console.error('Error in getAllDeceasedPersonsMonitoring:', err);
    return { success: false, items: [], error: err.message };
  }
}

export async function assignPayorToDeceased(data: {
  deceasedRecordId: string;
  payorId: string;
  relationship?: string;
  graveLocation?: string;
  annualRentalRate?: number;
  lastPaymentYear?: number;
}) {
  return linkExistingDeceasedToPayor(data);
}
