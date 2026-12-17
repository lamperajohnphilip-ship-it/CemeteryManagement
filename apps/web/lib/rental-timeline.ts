/**
 * Canonical Chronological Rental Due & Payment Allocation Engine
 * Shared across Payment Records, Payor Monitoring, and SMS Notifications.
 *
 * Design principles:
 * - Never invent a rental start date if none exists in the database (flag for verification).
 * - Never fabricate past payment transactions.
 * - Allocate recorded payments strictly to their covered rental year(s); never mark
 *   earlier unpaid years as paid when a later year is paid.
 * - Flag historical payments without an assigned rental year for admin allocation.
 * - Derive all summary totals directly from the chronological breakdown so totals always reconcile.
 */

import { parseSafeDate } from './records-normalizer';

export const DEFAULT_ANNUAL_RENTAL_RATE = 500;

export type RentalYearStatus =
  | 'Paid'
  | 'Partially Paid'
  | 'Unpaid'
  | 'Overdue'
  | 'Not Yet Due';

export interface TimelinePaymentAllocation {
  paymentId: string;
  ref: string;
  orNo: string | null;
  datePaid: string | null;
  amountApplied: number;
  fullTransactionAmount: number;
  method: string;
  recordedBy: string | null;
  remarks: string | null;
}

export interface RentalYearRow {
  year: number;
  periodLabel: string;
  dueDate: string; // ISO YYYY-MM-DD
  dueDateDisplay: string; // e.g. "Jan 01, 2024"
  amountDue: number;
  amountPaid: number;
  balance: number;
  paymentDate: string | null; // latest payment date applied to this year
  receiptNo: string | null; // latest OR or Ref applied to this year
  status: RentalYearStatus;
  allocations: TimelinePaymentAllocation[];
}

export interface EnrichedPaymentHistoryItem {
  id: string;
  ref: string;
  orNo: string | null;
  amountPaid: number;
  amountDue: number;
  balance: number;
  datePaid: string | null;
  method: string;
  yearCoveredStart: number | null;
  yearCoveredEnd: number | null;
  yearCoveredLabel: string;
  recordedBy: string | null;
  remarks: string | null;
  paymentType?: string | null;
  needsYearAllocation: boolean;
  isPlaceholder: boolean;
}

export interface RentalTimelineSummary {
  totalRentalFees: number; // All periods from start through current/applicable period
  totalFeesDueToDate: number; // Periods whose due date has arrived
  totalAmountPaid: number; // Sum of all genuine recorded payments
  totalAllocatedPaid: number; // Sum applied to timeline years
  totalUnallocatedPaid: number; // Payments missing year assignment
  totalOutstandingBalance: number; // Sum of unpaid/partial/overdue balances due to date
  paidYearsCount: number;
  partialYearsCount: number;
  unpaidYearsCount: number; // Strictly "Unpaid"
  overdueYearsCount: number; // Strictly "Overdue"
  unpaidOrOverdueYearsCount: number; // Unpaid + Overdue
  notYetDueYearsCount: number;
  unsettledYearsCount: number; // Partial + Unpaid + Overdue
  unpaidYearsList: number[];
  unpaidYearsRange: string;
  lastFullyPaidYear: number | null;
  overallStatus: 'Paid' | 'Partially Paid' | 'Unpaid';
}

export interface RentalTimelineResult {
  annualRentalRate: number;
  rentalStartYear: number | null;
  rentalStartDate: string | null; // ISO YYYY-MM-DD
  rentalStartSource: 'Burial Date' | 'Date of Death' | 'Recorded Year' | 'Missing';
  startDateMissing: boolean;
  timeline: RentalYearRow[];
  summary: RentalTimelineSummary;
  paymentHistory: EnrichedPaymentHistoryItem[];
  unallocatedPayments: EnrichedPaymentHistoryItem[];
  legacyPaidDiscrepancy: number; // If d.PAID > sum(real transactions), surface transparently without fabricating
}

function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function buildIsoDate(year: number, monthZeroBased: number, day: number): string {
  // Clamp day for leap years (e.g. Feb 29 -> Feb 28 on non-leap years)
  const daysInMonth = new Date(Date.UTC(year, monthZeroBased + 1, 0)).getUTCDate();
  const safeDay = Math.min(Math.max(1, day), daysInMonth);
  return `${year}-${pad2(monthZeroBased + 1)}-${pad2(safeDay)}`;
}

function formatDueDisplay(iso: string): string {
  const d = parseSafeDate(iso);
  if (!d) return iso;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function extractRecordedBy(reviewNotes?: string | null, remarks?: string | null): string | null {
  const fromNotes = reviewNotes?.match(/Recorded by:\s*([^|;\n]+)/i)?.[1]?.trim();
  if (fromNotes) return fromNotes;
  const fromRemarks = remarks?.match(/Recorded by:\s*([^|;\n]+)/i)?.[1]?.trim();
  if (fromRemarks) return fromRemarks;
  return null;
}

/**
 * Formats an array of years like [2022, 2023, 2025, 2026] into "2022–2023, 2025–2026".
 */
export function formatCompactYearRanges(years: number[]): string {
  const unique = Array.from(new Set(years.filter((y) => Number.isInteger(y)))).sort((a, b) => a - b);
  if (unique.length === 0) return 'Up to date';

  const parts: string[] = [];
  let rangeStart = unique[0]!;
  let prev = unique[0]!;

  for (let i = 1; i < unique.length; i++) {
    const curr = unique[i]!;
    if (curr === prev + 1) {
      prev = curr;
    } else {
      parts.push(rangeStart === prev ? `${rangeStart}` : `${rangeStart}–${prev}`);
      rangeStart = curr;
      prev = curr;
    }
  }
  parts.push(rangeStart === prev ? `${rangeStart}` : `${rangeStart}–${prev}`);
  return parts.join(', ');
}

function isValidYear(y: unknown, maxYear: number): y is number {
  return typeof y === 'number' && Number.isInteger(y) && y >= 1900 && y <= maxYear + 20;
}

/**
 * Builds the complete chronological rental breakdown and payment history for a single deceased record.
 */
export function buildDeceasedRentalTimeline(
  deceased: {
    burialDate?: Date | string | null;
    DATE_OF_DEATH?: Date | string | null;
    YEAR?: number | null;
    annualRentalRate?: number | null;
    lastPaymentYear?: number | null;
    TOTAL_DUE?: number | null;
    PAID?: number | null;
    BALANCE?: number | null;
  },
  rawPayments: Array<{
    id: string;
    REF_NO: string;
    OR_NO?: string | null;
    PAID?: number | null;
    TOTAL_DUE?: number | null;
    BALANCE?: number | null;
    YEAR?: number | null;
    yearCoveredStart?: number | null;
    yearCoveredEnd?: number | null;
    DATE_PAID?: string | null;
    METHOD?: string | null;
    REMARKS?: string | null;
    reviewNotes?: string | null;
    paymentType?: string | null;
    isPlaceholder?: boolean | null;
    createdAt?: Date | string | null;
  }>,
  referenceDate: Date = new Date()
): RentalTimelineResult {
  const todayUtc = new Date(
    Date.UTC(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate())
  );
  const currentYear = todayUtc.getUTCFullYear();
  const annualRate =
    deceased.annualRentalRate && Number(deceased.annualRentalRate) > 0
      ? roundMoney(Number(deceased.annualRentalRate))
      : DEFAULT_ANNUAL_RENTAL_RATE;

  // 1. Determine actual starting point of the rental obligation without inventing dates
  const burial = parseSafeDate(deceased.burialDate);
  const dod = parseSafeDate(deceased.DATE_OF_DEATH);
  const rawYear =
    typeof deceased.YEAR === 'number' && Number.isInteger(deceased.YEAR) && deceased.YEAR >= 1900 && deceased.YEAR <= currentYear + 5
      ? deceased.YEAR
      : null;

  let rentalStartYear: number | null = null;
  let rentalStartDate: string | null = null;
  let rentalStartSource: RentalTimelineResult['rentalStartSource'] = 'Missing';
  // Annual cemetery rental fees are billed per calendar year, due every New Year (January 1)
  const dueMonthZero = 0; // January
  const dueDay = 1; // 1st of the year

  if (burial && burial.getUTCFullYear() >= 1900 && burial.getUTCFullYear() <= currentYear + 5) {
    rentalStartYear = burial.getUTCFullYear();
    rentalStartDate = buildIsoDate(rentalStartYear, burial.getUTCMonth(), burial.getUTCDate());
    rentalStartSource = 'Burial Date';
  } else if (dod && dod.getUTCFullYear() >= 1900 && dod.getUTCFullYear() <= currentYear + 5) {
    rentalStartYear = dod.getUTCFullYear();
    rentalStartDate = buildIsoDate(rentalStartYear, dod.getUTCMonth(), dod.getUTCDate());
    rentalStartSource = 'Date of Death';
  } else if (rawYear !== null) {
    rentalStartYear = rawYear;
    rentalStartDate = buildIsoDate(rawYear, 0, 1);
    rentalStartSource = 'Recorded Year';
  }

  const startDateMissing = rentalStartYear === null;

  // 2. Filter genuine payment transactions and balance-reset markers (oldest first for allocation)
  const mapRawTx = (p: (typeof rawPayments)[number]) => {
    const paidAmt = roundMoney(Math.max(0, parseFloat(p.PAID as any) || 0));
    const dueAmt = roundMoney(Math.max(0, parseFloat(p.TOTAL_DUE as any) || 0));
    const balAmt =
      typeof p.BALANCE === 'number'
        ? roundMoney(Math.max(0, p.BALANCE))
        : roundMoney(Math.max(0, dueAmt - paidAmt));
    const datePaidIso = p.DATE_PAID
      ? p.DATE_PAID.slice(0, 10)
      : p.createdAt
        ? new Date(p.createdAt).toISOString().split('T')[0] || null
        : null;

    let yStart: number | null = isValidYear(p.yearCoveredStart, currentYear)
      ? p.yearCoveredStart
      : null;
    let yEnd: number | null = isValidYear(p.yearCoveredEnd, currentYear)
      ? p.yearCoveredEnd
      : null;

    if (yStart === null && isValidYear(p.YEAR, currentYear)) {
      yStart = p.YEAR;
      if (yEnd === null) {
        // If a single payment covers multiple years (exact multiple or larger than 1 year), span forward cleanly
        const impliedYears = paidAmt > annualRate ? Math.ceil(paidAmt / annualRate) : 1;
        yEnd = yStart + Math.max(1, impliedYears) - 1;
      }
    }

    if (yStart !== null && yEnd === null) {
      yEnd = yStart;
    }
    if (yStart !== null && yEnd !== null && yEnd < yStart) {
      const tmp = yStart;
      yStart = yEnd;
      yEnd = tmp;
    }

    const needsYearAllocation = yStart === null;
    const yearCoveredLabel =
      yStart === null
        ? 'Unassigned — Needs Allocation'
        : yEnd !== null && yEnd > yStart
          ? `${yStart}–${yEnd}`
          : `${yStart}`;

    return {
      raw: p,
      isBalanceReset: p.paymentType === 'BALANCE_RESET',
      item: {
        id: p.id,
        ref: p.REF_NO,
        orNo: p.OR_NO || null,
        amountPaid: paidAmt,
        amountDue: dueAmt,
        balance: balAmt,
        datePaid: datePaidIso,
        method: p.METHOD || (p.paymentType === 'BALANCE_RESET' ? 'Balance Reset' : 'Cash'),
        yearCoveredStart: yStart,
        yearCoveredEnd: yEnd,
        yearCoveredLabel,
        recordedBy: extractRecordedBy(p.reviewNotes, p.REMARKS),
        remarks: p.REMARKS || null,
        paymentType: p.paymentType || null,
        needsYearAllocation,
        isPlaceholder: Boolean(p.isPlaceholder),
      } as EnrichedPaymentHistoryItem,
    };
  };

  const sortChronologically = (
    a: ReturnType<typeof mapRawTx>,
    b: ReturnType<typeof mapRawTx>
  ) => {
    const da = a.item.datePaid || '';
    const db = b.item.datePaid || '';
    if (da !== db) return da.localeCompare(db);
    return a.item.id.localeCompare(b.item.id);
  };

  const genuineTxs = (rawPayments || [])
    .filter(
      (p) =>
        !p.isPlaceholder &&
        p.paymentType !== 'BALANCE_RESET' &&
        ((parseFloat(p.PAID as any) || 0) > 0 || Boolean(p.OR_NO))
    )
    .map(mapRawTx)
    .sort(sortChronologically);

  const resetTxs = (rawPayments || [])
    .filter((p) => !p.isPlaceholder && p.paymentType === 'BALANCE_RESET')
    .map(mapRawTx)
    .sort(sortChronologically);

  // 3. Determine timeline year bounds
  let endYear = currentYear;
  for (const tx of genuineTxs) {
    if (tx.item.yearCoveredEnd && tx.item.yearCoveredEnd > endYear) {
      endYear = tx.item.yearCoveredEnd;
    }
  }

  const timelineMap = new Map<number, RentalYearRow>();

  if (rentalStartYear !== null) {
    // Mandatory rental timeline starts strictly at rentalStartYear so pre-burial typos never create phantom overdue gap years
    for (let yr = rentalStartYear; yr <= endYear; yr++) {
      // Rental year `yr` covers [yr -> yr + 1] and becomes due on its 1-year anniversary (yr + 1)
      const dueIso = buildIsoDate(yr + 1, dueMonthZero, dueDay);
      timelineMap.set(yr, {
        year: yr,
        periodLabel: `Rental Year ${yr}`,
        dueDate: dueIso,
        dueDateDisplay: formatDueDisplay(dueIso),
        amountDue: annualRate,
        amountPaid: 0,
        balance: annualRate,
        paymentDate: null,
        receiptNo: null,
        status: 'Unpaid',
        allocations: [],
      });
    }
  }

  // 4. Allocate genuine payments strictly to their covered year(s)
  const unallocatedPayments: EnrichedPaymentHistoryItem[] = [];
  let totalAllocatedPaid = 0;
  let totalUnallocatedPaid = 0;

  for (const { item } of genuineTxs) {
    if (item.needsYearAllocation || item.yearCoveredStart === null) {
      unallocatedPayments.push(item);
      totalUnallocatedPaid = roundMoney(totalUnallocatedPaid + item.amountPaid);
      continue;
    }

    if (rentalStartYear === null) {
      // Start date is missing, so we cannot build a verified full timeline yet
      unallocatedPayments.push({ ...item, needsYearAllocation: true });
      totalUnallocatedPaid = roundMoney(totalUnallocatedPaid + item.amountPaid);
      continue;
    }

    const startY = item.yearCoveredStart;
    const endY = item.yearCoveredEnd ?? startY;
    let remainingToApply = item.amountPaid;

    for (let yr = startY; yr <= endY && remainingToApply > 0.005; yr++) {
      let row = timelineMap.get(yr);
      if (!row) {
        const dueIso = buildIsoDate(yr + 1, dueMonthZero, dueDay);
        row = {
          year: yr,
          periodLabel: `Rental Year ${yr}`,
          dueDate: dueIso,
          dueDateDisplay: formatDueDisplay(dueIso),
          amountDue: annualRate,
          amountPaid: 0,
          balance: annualRate,
          paymentDate: null,
          receiptNo: null,
          status: 'Unpaid',
          allocations: [],
        };
        timelineMap.set(yr, row);
      }

      const yearNeed = roundMoney(Math.max(0, row.amountDue - row.amountPaid));
      // Skip already-paid intermediate years instead of double-allocating onto them
      if (yr < endY && yearNeed <= 0.005) {
        continue;
      }
      // On the final covered year apply any remaining amount (e.g. legacy fee > annualRate)
      const applied =
        yr === endY
          ? roundMoney(remainingToApply)
          : roundMoney(Math.min(remainingToApply, yearNeed));

      if (applied <= 0) continue;

      row.amountPaid = roundMoney(row.amountPaid + applied);
      row.balance = roundMoney(Math.max(0, row.amountDue - row.amountPaid));
      if (item.datePaid && (!row.paymentDate || item.datePaid >= row.paymentDate)) {
        row.paymentDate = item.datePaid;
      }
      row.receiptNo = item.orNo ? `OR #${item.orNo}` : item.ref;
      row.allocations.push({
        paymentId: item.id,
        ref: item.ref,
        orNo: item.orNo,
        datePaid: item.datePaid,
        amountApplied: applied,
        fullTransactionAmount: item.amountPaid,
        method: item.method,
        recordedBy: item.recordedBy,
        remarks: item.remarks,
      });

      remainingToApply = roundMoney(remainingToApply - applied);
      totalAllocatedPaid = roundMoney(totalAllocatedPaid + applied);
    }
  }

  // 4b. Apply admin balance-reset markers (clears covered years to ₱0 balance without inflating collected revenue)
  for (const { item } of resetTxs) {
    if (item.yearCoveredStart === null) continue;
    const startY = item.yearCoveredStart;
    const endY = item.yearCoveredEnd ?? startY;
    for (let yr = startY; yr <= endY; yr++) {
      const row = timelineMap.get(yr);
      if (!row) continue;
      if (row.balance > 0.005) {
        row.amountDue = row.amountPaid;
        row.balance = 0;
        if (!row.paymentDate && item.datePaid) {
          row.paymentDate = item.datePaid;
        }
        if (!row.receiptNo) {
          row.receiptNo = item.orNo ? `OR #${item.orNo}` : item.ref;
        }
        row.allocations.push({
          paymentId: item.id,
          ref: item.ref,
          orNo: item.orNo,
          datePaid: item.datePaid,
          amountApplied: 0,
          fullTransactionAmount: 0,
          method: item.method || 'Balance Reset',
          recordedBy: item.recordedBy,
          remarks: item.remarks || 'Admin balance reset',
        });
      }
    }
  }

  // 5. Finalize per-year status and aggregate summary directly from timeline rows
  const timeline = Array.from(timelineMap.values()).sort((a, b) => a.year - b.year);
  const graceMs = 30 * 24 * 60 * 60 * 1000;

  let totalRentalFees = 0;
  let totalFeesDueToDate = 0;
  let totalOutstandingBalance = 0;
  let paidYearsCount = 0;
  let partialYearsCount = 0;
  let unpaidYearsCount = 0;
  let overdueYearsCount = 0;
  let notYetDueYearsCount = 0;
  let lastFullyPaidYear: number | null = null;
  const unpaidYearsList: number[] = [];

  for (const row of timeline) {
    const dueObj = parseSafeDate(row.dueDate) || todayUtc;
    const isFutureDue = dueObj.getTime() > todayUtc.getTime();
    const isPastGrace = !isFutureDue && todayUtc.getTime() - dueObj.getTime() > graceMs;

    row.balance = roundMoney(Math.max(0, row.amountDue - row.amountPaid));

    if (row.balance <= 0.005) {
      row.balance = 0;
      row.status = 'Paid';
      paidYearsCount++;
      if (lastFullyPaidYear === null || row.year > lastFullyPaidYear) {
        lastFullyPaidYear = row.year;
      }
    } else if (isFutureDue) {
      // Not yet past 1-year anniversary: do not count toward unpaid years or due balance
      row.status = row.amountPaid > 0.005 ? 'Partially Paid' : 'Not Yet Due';
      notYetDueYearsCount++;
    } else if (row.amountPaid > 0.005) {
      row.status = 'Partially Paid';
      partialYearsCount++;
      unpaidYearsList.push(row.year);
    } else if (isPastGrace) {
      row.status = 'Overdue';
      overdueYearsCount++;
      unpaidYearsList.push(row.year);
    } else {
      row.status = 'Unpaid';
      unpaidYearsCount++;
      unpaidYearsList.push(row.year);
    }

    totalRentalFees = roundMoney(totalRentalFees + row.amountDue);
    if (!isFutureDue) {
      totalFeesDueToDate = roundMoney(totalFeesDueToDate + row.amountDue);
      totalOutstandingBalance = roundMoney(totalOutstandingBalance + row.balance);
    }
  }

  const totalAmountPaid = roundMoney(
    genuineTxs.reduce((sum, t) => sum + t.item.amountPaid, 0)
  );

  // If rentalStartYear is missing, recompute remaining balance dynamically without trusting stale DB BALANCE
  if (startDateMissing) {
    const fallbackDue = roundMoney(Math.max(0, parseFloat(deceased.TOTAL_DUE as any) || 0));
    const fallbackBal = roundMoney(Math.max(0, fallbackDue - totalAmountPaid));
    totalRentalFees = fallbackDue;
    totalFeesDueToDate = fallbackDue;
    totalOutstandingBalance = fallbackBal;
  }

  const legacyPaidRecorded = roundMoney(Math.max(0, parseFloat(deceased.PAID as any) || 0));
  const legacyPaidDiscrepancy =
    legacyPaidRecorded > totalAmountPaid + 0.01
      ? roundMoney(legacyPaidRecorded - totalAmountPaid)
      : 0;

  const unpaidOrOverdueYearsCount = unpaidYearsCount + overdueYearsCount;
  const unsettledYearsCount = partialYearsCount + unpaidOrOverdueYearsCount;

  let overallStatus: 'Paid' | 'Partially Paid' | 'Unpaid' = 'Paid';
  if (totalOutstandingBalance <= 0.005) {
    overallStatus = 'Paid';
  } else if (totalAmountPaid > 0.005) {
    overallStatus = 'Partially Paid';
  } else {
    overallStatus = 'Unpaid';
  }

  // Return paymentHistory sorted newest-first for UI display (includes genuine payments + audit reset entries)
  const paymentHistory = [...genuineTxs, ...resetTxs]
    .sort(sortChronologically)
    .map((t) => t.item)
    .reverse();

  return {
    annualRentalRate: annualRate,
    rentalStartYear,
    rentalStartDate,
    rentalStartSource,
    startDateMissing,
    timeline,
    summary: {
      totalRentalFees,
      totalFeesDueToDate,
      totalAmountPaid,
      totalAllocatedPaid,
      totalUnallocatedPaid,
      totalOutstandingBalance,
      paidYearsCount,
      partialYearsCount,
      unpaidYearsCount,
      overdueYearsCount,
      unpaidOrOverdueYearsCount,
      notYetDueYearsCount,
      unsettledYearsCount,
      unpaidYearsList,
      unpaidYearsRange: formatCompactYearRanges(unpaidYearsList),
      lastFullyPaidYear,
      overallStatus,
    },
    paymentHistory,
    unallocatedPayments,
    legacyPaidDiscrepancy,
  };
}
