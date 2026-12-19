/**
 * Canonical Progressive Annual Cemetery Rental Fee & Payment Allocation Engine
 * Shared across Payment Records, Payor Management, Deceased Information, Dashboard, and SMS Notifications.
 *
 * Official Annual Cemetery Rental Fee Formula:
 *   Annual Fee(paymentYear) = 500 + (paymentYear - deathYear) * 50
 *   - Starting annual fee: ₱500 in the deceased person's Year of Death (DATE_OF_DEATH).
 *   - Annual increase: +₱50 for every succeeding calendar year.
 *   - Timezone: Asia/Manila (UTC+8).
 *
 * Design principles:
 * - Never invent a Date of Death if none exists in the database (flag startDateMissing = true).
 * - Never fabricate past payment transactions.
 * - Allocate recorded payments strictly to their selected/covered rental year(s); never clear
 *   unrelated unpaid years when a specific year is paid.
 * - Preserve historical annual fees and completed payment transactions when a new calendar year begins.
 * - Derive all summary totals directly from the chronological breakdown so totals always reconcile.
 */

import { parseSafeDate } from './records-normalizer';

export const BASE_ANNUAL_RENTAL_FEE = 500;
export const ANNUAL_RENTAL_INCREMENT = 50;
export const DEFAULT_ANNUAL_RENTAL_RATE = BASE_ANNUAL_RENTAL_FEE;
export const RENTAL_TIMEZONE = 'Asia/Manila';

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
  coveredYears: number[];
  yearCoveredLabel: string;
  recordedBy: string | null;
  remarks: string | null;
  paymentType?: string | null;
  needsYearAllocation: boolean;
  isPlaceholder: boolean;
}

export interface RentalTimelineSummary {
  totalRentalFees: number; // Sum of annual fees from deathYear through currentYear (plus any advance paid years)
  totalFeesDueToDate: number; // Sum of annual fees from deathYear through currentYear
  totalAmountPaid: number; // Sum of all genuine recorded payments
  totalAllocatedPaid: number; // Sum applied to timeline years
  totalUnallocatedPaid: number; // Payments missing year assignment
  totalOutstandingBalance: number; // Sum of unpaid/partial/overdue balances through currentYear
  paidYearsCount: number;
  partialYearsCount: number;
  unpaidYearsCount: number; // Strictly "Unpaid" (e.g. current year not yet past due date)
  overdueYearsCount: number; // Strictly "Overdue" (past due date)
  unpaidOrOverdueYearsCount: number; // Unpaid + Overdue
  notYetDueYearsCount: number; // Future years beyond currentYear
  unsettledYearsCount: number; // Partial + Unpaid + Overdue
  unpaidYearsList: number[];
  unpaidYearsRange: string;
  lastFullyPaidYear: number | null;
  overallStatus: 'Paid' | 'Partially Paid' | 'Unpaid';
}

export interface RentalTimelineResult {
  annualRentalRate: number; // Current calendar year's progressive annual fee (or base ₱500 if death date missing)
  currentYearFee: number | null; // Exact progressive annual fee for current Asia/Manila year, or null if death date missing
  currentCalendarYear: number;
  deathYear: number | null;
  rentalStartYear: number | null;
  rentalStartDate: string | null; // ISO YYYY-MM-DD
  rentalStartSource: 'Date of Death' | 'Missing';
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
 * Extracts explicit discrete allocated years encoded in reviewNotes as "AllocatedYears:2023,2025".
 */
export function parseAllocatedYearsNote(reviewNotes?: string | null): number[] {
  if (!reviewNotes) return [];
  const match = reviewNotes.match(/AllocatedYears:\s*([0-9,\s]+)/i);
  if (!match || !match[1]) return [];
  return Array.from(
    new Set(
      match[1]
        .split(',')
        .map((s) => parseInt(s.trim(), 10))
        .filter((y) => Number.isInteger(y) && y >= 1900 && y <= 2200)
    )
  ).sort((a, b) => a - b);
}

/**
 * Resolves the exact calendar year/month/day in Asia/Manila (UTC+8).
 * Accepts either a Date instant or an explicit 'YYYY-MM-DD' string for deterministic evaluation/testing.
 */
export function getManilaCalendarParts(referenceDate: Date | string = new Date()): {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  iso: string;
  utcDate: Date;
} {
  if (typeof referenceDate === 'string') {
    const m = referenceDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) {
      const year = Number(m[1]);
      const month = Number(m[2]);
      const day = Number(m[3]);
      return {
        year,
        month,
        day,
        iso: `${m[1]}-${m[2]}-${m[3]}`,
        utcDate: new Date(Date.UTC(year, month - 1, day)),
      };
    }
  }

  const instant = referenceDate instanceof Date ? referenceDate : new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: RENTAL_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);

  const year = Number(parts.find((p) => p.type === 'year')?.value ?? instant.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? instant.getUTCMonth() + 1);
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? instant.getUTCDate());
  return {
    year,
    month,
    day,
    iso: `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`,
    utcDate: new Date(Date.UTC(year, month - 1, day)),
  };
}

/**
 * Official Annual Cemetery Rental Fee Calculation:
 *   Annual Fee = 500 + (Payment Year - Death Year) * 50
 *
 * Examples:
 * - Death Year 2020: 2020=₱500, 2021=₱550, ..., 2026=₱800, 2027=₱850
 * - Death Year 2023: 2023=₱500, 2024=₱550, 2025=₱600, 2026=₱650, 2027=₱700
 */
export function calculateProgressiveAnnualFee(
  paymentYear: number,
  deathYear: number,
  baseFee: number = BASE_ANNUAL_RENTAL_FEE,
  annualIncrement: number = ANNUAL_RENTAL_INCREMENT
): number {
  const startFee =
    Number.isFinite(baseFee) && baseFee > 0 ? baseFee : BASE_ANNUAL_RENTAL_FEE;
  const step =
    Number.isFinite(annualIncrement) && annualIncrement >= 0
      ? annualIncrement
      : ANNUAL_RENTAL_INCREMENT;
  const elapsedYears = Math.max(0, Math.floor(paymentYear - deathYear));
  return roundMoney(startFee + elapsedYears * step);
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
 * Builds the complete chronological progressive annual rental breakdown and payment history
 * for a single deceased record strictly using their Date of Death in Asia/Manila timezone.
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
  referenceDate: Date | string = new Date()
): RentalTimelineResult {
  const manila = getManilaCalendarParts(referenceDate);
  const todayUtc = manila.utcDate;
  const currentYear = manila.year;

  // 1. Determine actual Death Year strictly from DATE_OF_DEATH without inventing missing dates
  const dod = parseSafeDate(deceased.DATE_OF_DEATH);
  let deathYear: number | null = null;
  let rentalStartDate: string | null = null;
  let rentalStartSource: RentalTimelineResult['rentalStartSource'] = 'Missing';

  // Annual cemetery rental fees are due every New Year (January 1 of the following calendar year)
  const dueMonthZero = 0; // January
  const dueDay = 1;

  if (dod && dod.getUTCFullYear() >= 1900 && dod.getUTCFullYear() <= currentYear + 5) {
    deathYear = dod.getUTCFullYear();
    rentalStartDate = buildIsoDate(deathYear, dod.getUTCMonth(), dod.getUTCDate());
    rentalStartSource = 'Date of Death';
  }

  const startDateMissing = deathYear === null;
  const currentYearFee =
    deathYear !== null
      ? calculateProgressiveAnnualFee(Math.max(currentYear, deathYear), deathYear)
      : null;

  const feeForYear = (yr: number): number => {
    if (deathYear === null) return BASE_ANNUAL_RENTAL_FEE;
    return calculateProgressiveAnnualFee(yr, deathYear);
  };

  // 2. Map genuine payment transactions and balance-reset markers (oldest first for deterministic allocation)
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

    const explicitYears = parseAllocatedYearsNote(p.reviewNotes);

    let yStart: number | null = isValidYear(p.yearCoveredStart, currentYear)
      ? p.yearCoveredStart
      : null;
    let yEnd: number | null = isValidYear(p.yearCoveredEnd, currentYear)
      ? p.yearCoveredEnd
      : null;

    if (explicitYears.length > 0) {
      yStart = explicitYears[0]!;
      yEnd = explicitYears[explicitYears.length - 1]!;
    } else if (yStart === null && isValidYear(p.YEAR, currentYear)) {
      yStart = p.YEAR;
      if (yEnd === null) {
        // Infer covered years for legacy rows using progressive yearly fees
        let remaining = paidAmt;
        let cursor = yStart;
        const firstFee = feeForYear(cursor);
        if (remaining > firstFee + 0.005) {
          remaining = roundMoney(remaining - firstFee);
          while (remaining > 0.005 && cursor < currentYear + 15) {
            cursor++;
            remaining = roundMoney(remaining - feeForYear(cursor));
          }
        }
        yEnd = cursor;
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

    const coveredYears: number[] =
      explicitYears.length > 0
        ? explicitYears
        : yStart !== null && yEnd !== null
          ? Array.from({ length: yEnd - yStart + 1 }, (_, i) => yStart! + i)
          : [];

    const needsYearAllocation = coveredYears.length === 0;
    const yearCoveredLabel =
      coveredYears.length === 0
        ? 'Unassigned — Needs Allocation'
        : formatCompactYearRanges(coveredYears);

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
        coveredYears,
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

  // 3. Generate progressive yearly assessment entries from deathYear up to currentYear (plus any advance paid years)
  let endYear = currentYear;
  for (const tx of genuineTxs) {
    const maxCovered =
      tx.item.coveredYears.length > 0
        ? tx.item.coveredYears[tx.item.coveredYears.length - 1]!
        : tx.item.yearCoveredEnd;
    if (maxCovered && maxCovered > endYear) {
      endYear = maxCovered;
    }
  }

  const timelineMap = new Map<number, RentalYearRow>();

  if (deathYear !== null) {
    const startY = deathYear;
    const finalY = Math.max(startY, endYear);
    for (let yr = startY; yr <= finalY; yr++) {
      const annualFee = calculateProgressiveAnnualFee(yr, deathYear);
      const dueIso = buildIsoDate(yr + 1, dueMonthZero, dueDay);
      timelineMap.set(yr, {
        year: yr,
        periodLabel: `Rental Year ${yr}`,
        dueDate: dueIso,
        dueDateDisplay: formatDueDisplay(dueIso),
        amountDue: annualFee,
        amountPaid: 0,
        balance: annualFee,
        paymentDate: null,
        receiptNo: null,
        status: 'Unpaid',
        allocations: [],
      });
    }
  }

  // 4. Allocate genuine payments strictly to their selected/covered year(s)
  const unallocatedPayments: EnrichedPaymentHistoryItem[] = [];
  let totalAllocatedPaid = 0;
  let totalUnallocatedPaid = 0;

  for (const { item } of genuineTxs) {
    if (item.needsYearAllocation || item.coveredYears.length === 0) {
      unallocatedPayments.push(item);
      totalUnallocatedPaid = roundMoney(totalUnallocatedPaid + item.amountPaid);
      continue;
    }

    if (deathYear === null) {
      // Date of Death is missing, so we cannot build verified progressive annual assessments yet
      unallocatedPayments.push({ ...item, needsYearAllocation: true });
      totalUnallocatedPaid = roundMoney(totalUnallocatedPaid + item.amountPaid);
      continue;
    }

    const yearsToApply = item.coveredYears.filter((yr) => yr >= deathYear);
    if (yearsToApply.length === 0) {
      unallocatedPayments.push({ ...item, needsYearAllocation: true });
      totalUnallocatedPaid = roundMoney(totalUnallocatedPaid + item.amountPaid);
      continue;
    }

    let remainingToApply = item.amountPaid;

    for (let idx = 0; idx < yearsToApply.length && remainingToApply > 0.005; idx++) {
      const yr = yearsToApply[idx]!;
      const isLastSelectedYear = idx === yearsToApply.length - 1;
      let row = timelineMap.get(yr);
      if (!row) {
        const annualFee = calculateProgressiveAnnualFee(yr, deathYear);
        const dueIso = buildIsoDate(yr + 1, dueMonthZero, dueDay);
        row = {
          year: yr,
          periodLabel: `Rental Year ${yr}`,
          dueDate: dueIso,
          dueDateDisplay: formatDueDisplay(dueIso),
          amountDue: annualFee,
          amountPaid: 0,
          balance: annualFee,
          paymentDate: null,
          receiptNo: null,
          status: 'Unpaid',
          allocations: [],
        };
        timelineMap.set(yr, row);
      }

      const yearNeed = roundMoney(Math.max(0, row.amountDue - row.amountPaid));
      if (!isLastSelectedYear && yearNeed <= 0.005) {
        continue;
      }

      const applied = isLastSelectedYear
        ? roundMoney(Math.min(remainingToApply, Math.max(yearNeed, remainingToApply)))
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

  // 4b. Apply admin balance-reset markers (preserves historical audit trail without inflating collected revenue)
  for (const { item } of resetTxs) {
    for (const yr of item.coveredYears) {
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
    const isPastDueDate = dueObj.getTime() < todayUtc.getTime();
    const isFutureCalendarYear = row.year > currentYear;

    row.balance = roundMoney(Math.max(0, row.amountDue - row.amountPaid));

    if (row.balance <= 0.005) {
      row.balance = 0;
      row.status = 'Paid';
      paidYearsCount++;
      if (lastFullyPaidYear === null || row.year > lastFullyPaidYear) {
        lastFullyPaidYear = row.year;
      }
    } else if (isFutureCalendarYear) {
      row.status = row.amountPaid > 0.005 ? 'Partially Paid' : 'Not Yet Due';
      notYetDueYearsCount++;
    } else if (row.amountPaid > 0.005) {
      row.status = 'Partially Paid';
      partialYearsCount++;
      unpaidYearsList.push(row.year);
    } else if (isPastDueDate) {
      row.status = 'Overdue';
      overdueYearsCount++;
      unpaidYearsList.push(row.year);
    } else {
      row.status = 'Unpaid';
      unpaidYearsCount++;
      unpaidYearsList.push(row.year);
    }

    totalRentalFees = roundMoney(totalRentalFees + row.amountDue);
    if (!isFutureCalendarYear) {
      totalFeesDueToDate = roundMoney(totalFeesDueToDate + row.amountDue);
      totalOutstandingBalance = roundMoney(totalOutstandingBalance + row.balance);
    }
  }

  const totalAmountPaid = roundMoney(
    genuineTxs.reduce((sum, t) => sum + t.item.amountPaid, 0)
  );

  // If Date of Death is missing, do not invent historical annual assessments; surface stored values transparently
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
  if (startDateMissing && totalFeesDueToDate <= 0.005 && totalAmountPaid <= 0.005) {
    overallStatus = 'Unpaid';
  } else if (totalOutstandingBalance <= 0.005) {
    overallStatus = 'Paid';
  } else if (totalAmountPaid > 0.005) {
    overallStatus = 'Partially Paid';
  } else {
    overallStatus = 'Unpaid';
  }

  const paymentHistory = [...genuineTxs, ...resetTxs]
    .sort(sortChronologically)
    .map((t) => t.item)
    .reverse();

  return {
    annualRentalRate: currentYearFee ?? BASE_ANNUAL_RENTAL_FEE,
    currentYearFee,
    currentCalendarYear: currentYear,
    deathYear,
    rentalStartYear: deathYear,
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
