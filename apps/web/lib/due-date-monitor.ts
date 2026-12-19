import { buildDeceasedRentalTimeline, calculateProgressiveAnnualFee } from './rental-timeline';

export const APPLICATION_TIMEZONE = 'Asia/Manila';
export const ADVANCE_NOTIFICATION_WINDOW_DAYS = 7;

export type DueDateStatus =
  | 'Due in 7 Days'
  | 'Due Soon'
  | 'Due Today'
  | 'Overdue'
  | 'Partially Paid'
  | 'Unpaid'
  | 'Paid'
  | 'No Due Date';

export interface ManilaCalendarDate {
  iso: string; // YYYY-MM-DD in Asia/Manila
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  utcDate: Date; // UTC midnight representing that Manila calendar date
  localNoonDate: Date; // Local-timezone noon with matching Y/M/D for timeline calls
}

export interface DueObligationCandidate {
  obligationKey: string;
  notificationType: 'UPCOMING_7_DAY' | 'OVERDUE';
  deceasedRecordId: string;
  deceasedRef: string;
  deceasedName: string;
  graveLocation: string | null;
  payorId: string | null;
  payorName: string;
  rentalYear: number;
  dueDate: string; // YYYY-MM-DD
  dueDateDisplay: string;
  daysRemaining: number; // 0..7 for UPCOMING_7_DAY, < 0 for OVERDUE
  amountDue: number;
  outstandingBalance: number;
  paymentStatus: 'Due in 7 Days' | 'Due Soon' | 'Due Today' | 'Overdue';
}

export interface DeceasedDueStatusInfo {
  status: DueDateStatus;
  dueDate: string | null; // YYYY-MM-DD
  dueDateDisplay: string;
  daysRemaining: number | null;
  daysRemainingLabel: string;
  rentalYear: number | null;
  amountDue: number;
  outstandingBalance: number;
  unpaidYearsCount: number;
  unpaidYearsRange: string;
  isUpcomingWithin7Days: boolean;
  isOverdue: boolean;
  startDateMissing: boolean;
  upcomingCandidate: DueObligationCandidate | null;
  overdueCandidate: DueObligationCandidate | null;
}

export interface DueMonitorDeceasedInput {
  id: string;
  REF_NO?: string | null;
  NAME_OF_DECEASED?: string | null;
  PAYORS_NAME?: string | null;
  payorId?: string | null;
  payor?: { id: string; name: string } | null;
  graveLocation?: string | null;
  sectionBlock?: string | null;
  lotNumber?: string | null;
  burialDate?: Date | string | null;
  DATE_OF_DEATH?: Date | string | null;
  YEAR?: number | null;
  annualRentalRate?: number | null;
  lastPaymentYear?: number | null;
  TOTAL_DUE?: number | null;
  PAID?: number | null;
  BALANCE?: number | null;
  isArchived?: boolean | null;
  payments?: DueMonitorPaymentInput[] | null;
}

export interface DueMonitorPaymentInput {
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
  DUE_DATE?: string | null;
  METHOD?: string | null;
  REMARKS?: string | null;
  reviewNotes?: string | null;
  paymentType?: string | null;
  isPlaceholder?: boolean | null;
  isArchived?: boolean | null;
  createdAt?: Date | string | null;
}

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function buildClampedIsoDate(year: number, monthZero: number, day: number): string {
  const daysInMonth = new Date(Date.UTC(year, monthZero + 1, 0)).getUTCDate();
  const clampedDay = Math.min(Math.max(1, day), daysInMonth);
  const mm = String(monthZero + 1).padStart(2, '0');
  const dd = String(clampedDay).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

export function formatDueDateDisplay(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return iso;
  return `${MONTH_NAMES[mo - 1]} ${d}, ${y}`;
}

/**
 * Resolves the exact calendar date in Asia/Manila (UTC+8).
 * Accepts either a Date instant or an explicit 'YYYY-MM-DD' calendar date string (for deterministic tests).
 */
export function getManilaToday(referenceDate: Date | string = new Date()): ManilaCalendarDate {
  if (typeof referenceDate === 'string') {
    const m = referenceDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) {
      const year = Number(m[1]);
      const month = Number(m[2]);
      const day = Number(m[3]);
      return {
        iso: `${m[1]}-${m[2]}-${m[3]}`,
        year,
        month,
        day,
        utcDate: new Date(Date.UTC(year, month - 1, day)),
        localNoonDate: new Date(year, month - 1, day, 12, 0, 0),
      };
    }
  }

  const instant = referenceDate instanceof Date ? referenceDate : new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APPLICATION_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);

  const year = Number(parts.find((p) => p.type === 'year')?.value ?? instant.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? instant.getUTCMonth() + 1);
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? instant.getUTCDate());
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  return {
    iso,
    year,
    month,
    day,
    utcDate: new Date(Date.UTC(year, month - 1, day)),
    localNoonDate: new Date(year, month - 1, day, 12, 0, 0),
  };
}

/**
 * Exact integer calendar day difference: targetIso - fromIso.
 * Positive = days until due; 0 = due today; Negative = days overdue.
 */
export function diffCalendarDays(targetIso: string, fromIso: string): number | null {
  const tm = targetIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const fm = fromIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!tm || !fm) return null;
  const targetMs = Date.UTC(Number(tm[1]), Number(tm[2]) - 1, Number(tm[3]));
  const fromMs = Date.UTC(Number(fm[1]), Number(fm[2]) - 1, Number(fm[3]));
  return Math.round((targetMs - fromMs) / 86_400_000);
}

/**
 * Classifies an unsettled rental due date's remaining calendar days into the canonical status label.
 */
export function classifyUnsettledDaysRemaining(
  daysRemaining: number
): 'Due in 7 Days' | 'Due Soon' | 'Due Today' | 'Overdue' | 'Paid' {
  if (daysRemaining < 0) return 'Overdue';
  if (daysRemaining === 0) return 'Due Today';
  if (daysRemaining <= 3) return 'Due Soon';
  if (daysRemaining <= ADVANCE_NOTIFICATION_WINDOW_DAYS) return 'Due in 7 Days';
  return 'Paid';
}

export function formatDaysRemainingLabel(
  status: DueDateStatus,
  daysRemaining: number | null
): string {
  if (status === 'No Due Date' || daysRemaining === null) return '';
  if (status === 'Due Today' || daysRemaining === 0) return 'Due today';
  if (daysRemaining < 0) {
    const overdueDays = Math.abs(daysRemaining);
    return `${overdueDays} ${overdueDays === 1 ? 'day' : 'days'} overdue`;
  }
  return `in ${daysRemaining} ${daysRemaining === 1 ? 'day' : 'days'}`;
}

function resolveGraveLabel(deceased: DueMonitorDeceasedInput): string | null {
  if (deceased.graveLocation && deceased.graveLocation !== 'Unassigned Plot') {
    return deceased.graveLocation;
  }
  const parts = [deceased.sectionBlock, deceased.lotNumber]
    .map((v) => (v || '').trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function resolvePayorName(deceased: DueMonitorDeceasedInput): string {
  const fromRel = (deceased.payor?.name || '').trim();
  if (fromRel) return fromRel;
  const fromField = (deceased.PAYORS_NAME || '').trim();
  if (fromField && fromField.toLowerCase() !== 'unassigned') return fromField;
  return 'Unassigned';
}

/**
 * Evaluates the exact rental payment due date, status, remaining days, and notification
 * eligibility for a single deceased record using the canonical rental timeline in Asia/Manila.
 *
 * Never invents due dates when the record lacks a valid rental start date.
 */
export function evaluateDeceasedDueStatus(
  deceased: DueMonitorDeceasedInput,
  rawPayments?: DueMonitorPaymentInput[] | null,
  referenceDate: Date | string = new Date()
): DeceasedDueStatusInfo {
  const manilaToday = getManilaToday(referenceDate);
  const activePayments = (rawPayments ?? deceased.payments ?? []).filter(
    (p) => !p.isArchived
  );

  const tl = buildDeceasedRentalTimeline(deceased, activePayments, manilaToday.iso);

  if (tl.startDateMissing || !tl.rentalStartDate) {
    return {
      status: 'No Due Date',
      dueDate: null,
      dueDateDisplay: '—',
      daysRemaining: null,
      daysRemainingLabel: '',
      rentalYear: null,
      amountDue: 0,
      outstandingBalance: tl.summary.totalOutstandingBalance,
      unpaidYearsCount: tl.summary.unsettledYearsCount,
      unpaidYearsRange: tl.summary.unpaidYearsRange,
      isUpcomingWithin7Days: false,
      isOverdue: false,
      startDateMissing: true,
      upcomingCandidate: null,
      overdueCandidate: null,
    };
  }

  // Annual rental due dates fall on New Year (January 1) of the following year
  const dueMonthZero = 0; // January
  const dueDay = 1; // 1st of the year

  // Separate unsettled rows by calendar position relative to Asia/Manila today
  const unsettledRows = tl.timeline.filter((row) => row.balance > 0.005);
  const overdueRows = unsettledRows.filter((row) => {
    const diff = diffCalendarDays(row.dueDate, manilaToday.iso);
    return diff !== null && diff < 0;
  });
  const upcomingWithin7Rows = unsettledRows.filter((row) => {
    const diff = diffCalendarDays(row.dueDate, manilaToday.iso);
    return diff !== null && diff >= 0 && diff <= ADVANCE_NOTIFICATION_WINDOW_DAYS;
  });
  const futureBeyond7Rows = unsettledRows.filter((row) => {
    const diff = diffCalendarDays(row.dueDate, manilaToday.iso);
    return diff !== null && diff > ADVANCE_NOTIFICATION_WINDOW_DAYS;
  });

  const payorId = deceased.payor?.id || deceased.payorId || null;
  const payorName = resolvePayorName(deceased);
  const deceasedName = (deceased.NAME_OF_DECEASED || '').trim() || 'Incomplete Record';
  const deceasedRef = (deceased.REF_NO || '').trim();
  const graveLocation = resolveGraveLabel(deceased);

  // Build upcoming 7-day notification candidate (if any unsettled row is 0..7 days away)
  let upcomingCandidate: DueObligationCandidate | null = null;
  if (upcomingWithin7Rows.length > 0) {
    const target = upcomingWithin7Rows[0]!;
    const days = diffCalendarDays(target.dueDate, manilaToday.iso) ?? 0;
    const notifStatus = classifyUnsettledDaysRemaining(days) as
      | 'Due in 7 Days'
      | 'Due Soon'
      | 'Due Today';
    upcomingCandidate = {
      obligationKey: `upcoming:${deceased.id}:${target.year}:${target.dueDate}`,
      notificationType: 'UPCOMING_7_DAY',
      deceasedRecordId: deceased.id,
      deceasedRef,
      deceasedName,
      graveLocation,
      payorId,
      payorName,
      rentalYear: target.year,
      dueDate: target.dueDate,
      dueDateDisplay: formatDueDateDisplay(target.dueDate),
      daysRemaining: days,
      amountDue: roundMoney(target.balance),
      outstandingBalance: roundMoney(
        Math.max(tl.summary.totalOutstandingBalance, target.balance)
      ),
      paymentStatus: notifStatus,
    };
  }

  // Build separate overdue candidate (if any unsettled row has already passed its due date).
  // Use the latest (most recent/current cycle) overdue row for display & due date while summing the full overdue balance.
  let overdueCandidate: DueObligationCandidate | null = null;
  if (overdueRows.length > 0) {
    const latestOverdue = overdueRows[overdueRows.length - 1]!;
    const days = diffCalendarDays(latestOverdue.dueDate, manilaToday.iso) ?? -1;
    const totalOverdueAmt = roundMoney(
      overdueRows.reduce((sum, r) => sum + r.balance, 0)
    );
    overdueCandidate = {
      obligationKey: `overdue:${deceased.id}:${latestOverdue.year}:${latestOverdue.dueDate}`,
      notificationType: 'OVERDUE',
      deceasedRecordId: deceased.id,
      deceasedRef,
      deceasedName,
      graveLocation,
      payorId,
      payorName,
      rentalYear: latestOverdue.year,
      dueDate: latestOverdue.dueDate,
      dueDateDisplay: formatDueDateDisplay(latestOverdue.dueDate),
      daysRemaining: days,
      amountDue: totalOverdueAmt,
      outstandingBalance: totalOverdueAmt,
      paymentStatus: 'Overdue',
    };
  }

  // Determine the primary display due date & status for the deceased record row.
  // Always surface the current/latest rental cycle due date (e.g. current year anniversary)
  // rather than the oldest historical past-due year, while preserving full overdue status & balances.
  let primaryStatus: DueDateStatus;
  let primaryDueDate: string;
  let primaryRentalYear: number;
  let primaryAmountDue: number;
  let primaryDaysRemaining: number;
  let customDaysLabel: string | null = null;

  const currentYearPrefix = `${manilaToday.year}-`;
  const currentYearUnsettledRow =
    unsettledRows.find((row) => row.dueDate.startsWith(currentYearPrefix)) ?? null;

  if (overdueCandidate) {
    primaryStatus = 'Overdue';
    if (upcomingCandidate) {
      // Past years are overdue AND the current-year anniversary is within 0-7 days
      primaryDueDate = upcomingCandidate.dueDate;
      primaryRentalYear = upcomingCandidate.rentalYear;
      primaryAmountDue = roundMoney(overdueCandidate.amountDue + upcomingCandidate.amountDue);
      primaryDaysRemaining = upcomingCandidate.daysRemaining;
      const yrsLabel = `${overdueRows.length} ${overdueRows.length === 1 ? 'yr' : 'yrs'} overdue`;
      const nextHint =
        upcomingCandidate.daysRemaining === 0
          ? 'next today'
          : `next in ${upcomingCandidate.daysRemaining}d`;
      customDaysLabel = `${yrsLabel} · ${nextHint}`;
    } else if (currentYearUnsettledRow && currentYearUnsettledRow.dueDate > overdueCandidate.dueDate) {
      // Past years are overdue, and this year's anniversary is still upcoming later in the current year
      primaryDueDate = currentYearUnsettledRow.dueDate;
      primaryRentalYear = currentYearUnsettledRow.year;
      primaryAmountDue = overdueCandidate.amountDue;
      primaryDaysRemaining = diffCalendarDays(currentYearUnsettledRow.dueDate, manilaToday.iso) ?? 0;
      customDaysLabel = `${overdueRows.length} ${overdueRows.length === 1 ? 'yr' : 'yrs'} overdue`;
    } else {
      // Latest overdue row is already in the current cycle (or most recent unpaid cycle)
      primaryDueDate = overdueCandidate.dueDate;
      primaryRentalYear = overdueCandidate.rentalYear;
      primaryAmountDue = overdueCandidate.amountDue;
      primaryDaysRemaining = overdueCandidate.daysRemaining;
      if (overdueRows.length > 1) {
        customDaysLabel = `${overdueRows.length} yrs overdue`;
      }
    }
  } else if (upcomingCandidate) {
    primaryStatus = upcomingCandidate.paymentStatus;
    primaryDueDate = upcomingCandidate.dueDate;
    primaryRentalYear = upcomingCandidate.rentalYear;
    primaryAmountDue = upcomingCandidate.amountDue;
    primaryDaysRemaining = upcomingCandidate.daysRemaining;
  } else if (futureBeyond7Rows.length > 0) {
    const nextRow = futureBeyond7Rows[0]!;
    primaryStatus = nextRow.amountPaid > 0.005 ? 'Partially Paid' : 'Unpaid';
    primaryDueDate = nextRow.dueDate;
    primaryRentalYear = nextRow.year;
    primaryAmountDue = roundMoney(nextRow.balance);
    primaryDaysRemaining = diffCalendarDays(nextRow.dueDate, manilaToday.iso) ?? 0;
  } else {
    // All timeline rows up through currentYear (and any advance paid years) are fully paid
    const maxTimelineYear =
      tl.timeline.length > 0
        ? tl.timeline[tl.timeline.length - 1]!.year
        : manilaToday.year;
    const nextYear = maxTimelineYear + 1;
    const nextDueIso = buildClampedIsoDate(nextYear + 1, dueMonthZero, dueDay);
    primaryStatus = 'Paid';
    primaryDueDate = nextDueIso;
    primaryRentalYear = nextYear;
    primaryAmountDue =
      tl.deathYear !== null
        ? calculateProgressiveAnnualFee(nextYear, tl.deathYear)
        : tl.annualRentalRate;
    primaryDaysRemaining = diffCalendarDays(nextDueIso, manilaToday.iso) ?? 0;
  }

  // Always reflect true unsettled years count across the timeline
  const effectiveUnpaidYearsCount = tl.summary.unsettledYearsCount;

  return {
    status: primaryStatus,
    dueDate: primaryDueDate,
    dueDateDisplay: formatDueDateDisplay(primaryDueDate),
    daysRemaining: primaryDaysRemaining,
    daysRemainingLabel:
      customDaysLabel ?? formatDaysRemainingLabel(primaryStatus, primaryDaysRemaining),
    rentalYear: primaryRentalYear,
    amountDue: primaryAmountDue,
    outstandingBalance: tl.summary.totalOutstandingBalance,
    unpaidYearsCount: effectiveUnpaidYearsCount,
    unpaidYearsRange: tl.summary.unpaidYearsRange,
    isUpcomingWithin7Days: Boolean(upcomingCandidate),
    isOverdue: Boolean(overdueCandidate),
    startDateMissing: false,
    upcomingCandidate,
    overdueCandidate,
  };
}

/**
 * Evaluates a batch of deceased records and returns deduplicated upcoming (0-7 days)
 * and overdue notification candidates separately.
 */
export function collectDueNotificationCandidates(
  records: DueMonitorDeceasedInput[],
  referenceDate: Date | string = new Date()
): {
  manilaDate: string;
  checkedCount: number;
  upcoming: DueObligationCandidate[];
  overdue: DueObligationCandidate[];
} {
  const manilaToday = getManilaToday(referenceDate);
  const upcomingMap = new Map<string, DueObligationCandidate>();
  const overdueMap = new Map<string, DueObligationCandidate>();
  let checkedCount = 0;

  for (const record of records) {
    if (record.isArchived) continue;
    checkedCount++;
    const evaluated = evaluateDeceasedDueStatus(record, record.payments, manilaToday.iso);

    if (evaluated.upcomingCandidate) {
      upcomingMap.set(evaluated.upcomingCandidate.obligationKey, evaluated.upcomingCandidate);
    }
    if (evaluated.overdueCandidate) {
      overdueMap.set(evaluated.overdueCandidate.obligationKey, evaluated.overdueCandidate);
    }
  }

  const upcoming = Array.from(upcomingMap.values()).sort((a, b) => {
    if (a.daysRemaining !== b.daysRemaining) return a.daysRemaining - b.daysRemaining;
    return a.payorName.localeCompare(b.payorName);
  });

  const overdue = Array.from(overdueMap.values()).sort((a, b) => {
    if (a.daysRemaining !== b.daysRemaining) return a.daysRemaining - b.daysRemaining;
    return a.payorName.localeCompare(b.payorName);
  });

  return {
    manilaDate: manilaToday.iso,
    checkedCount,
    upcoming,
    overdue,
  };
}

/**
 * In-memory deduplicated notification store helper (used by both persistence logic & automated tests).
 * Guarantees that checking the same due date multiple times never creates duplicate notifications,
 * updates dynamic status/days as dates approach, and resolves obligations once paid or no longer due.
 */
export interface StoredDueNotificationRecord {
  id: string;
  obligationKey: string;
  notificationType: 'UPCOMING_7_DAY' | 'OVERDUE';
  deceasedRecordId: string;
  deceasedRef: string;
  deceasedName: string;
  graveLocation: string | null;
  payorId: string | null;
  payorName: string;
  rentalYear: number;
  dueDate: string;
  amountDue: number;
  paymentStatus: 'Due in 7 Days' | 'Due Soon' | 'Due Today' | 'Overdue';
  isRead: boolean;
  readAt: string | null;
  isResolved: boolean;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function reconcileDueNotificationRecords(
  existing: StoredDueNotificationRecord[],
  candidates: DueObligationCandidate[],
  nowIso: string = new Date().toISOString()
): {
  nextRecords: StoredDueNotificationRecord[];
  createdCount: number;
  updatedCount: number;
  resolvedCount: number;
} {
  const byKey = new Map<string, StoredDueNotificationRecord>();
  for (const row of existing) {
    byKey.set(row.obligationKey, { ...row });
  }

  const activeKeys = new Set<string>();
  let createdCount = 0;
  let updatedCount = 0;
  let resolvedCount = 0;

  for (const c of candidates) {
    activeKeys.add(c.obligationKey);
    const prev = byKey.get(c.obligationKey);
    if (!prev) {
      byKey.set(c.obligationKey, {
        id: `dn_${c.obligationKey.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
        obligationKey: c.obligationKey,
        notificationType: c.notificationType,
        deceasedRecordId: c.deceasedRecordId,
        deceasedRef: c.deceasedRef,
        deceasedName: c.deceasedName,
        graveLocation: c.graveLocation,
        payorId: c.payorId,
        payorName: c.payorName,
        rentalYear: c.rentalYear,
        dueDate: c.dueDate,
        amountDue: c.amountDue,
        paymentStatus: c.paymentStatus,
        isRead: false,
        readAt: null,
        isResolved: false,
        resolvedAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      createdCount++;
    } else {
      const changed =
        prev.paymentStatus !== c.paymentStatus ||
        Math.abs(prev.amountDue - c.amountDue) > 0.005 ||
        prev.payorName !== c.payorName ||
        prev.deceasedName !== c.deceasedName ||
        prev.isResolved;
      if (changed) {
        prev.paymentStatus = c.paymentStatus;
        prev.amountDue = c.amountDue;
        prev.payorId = c.payorId;
        prev.payorName = c.payorName;
        prev.deceasedName = c.deceasedName;
        prev.deceasedRef = c.deceasedRef;
        prev.graveLocation = c.graveLocation;
        prev.isResolved = false;
        prev.resolvedAt = null;
        prev.updatedAt = nowIso;
        updatedCount++;
      }
    }
  }

  for (const row of byKey.values()) {
    if (!row.isResolved && !activeKeys.has(row.obligationKey)) {
      row.isResolved = true;
      row.resolvedAt = nowIso;
      row.updatedAt = nowIso;
      resolvedCount++;
    }
  }

  return {
    nextRecords: Array.from(byKey.values()),
    createdCount,
    updatedCount,
    resolvedCount,
  };
}
