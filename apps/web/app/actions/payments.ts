'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { requireAdmin, requireRole } from '../../lib/auth';
import {
  calculateFinancialStatus,
  normalizePersonName,
  parseSafeDate,
} from '../../lib/records-normalizer';
import {
  buildDeceasedRentalTimeline,
  calculateProgressiveAnnualFee,
  formatCompactYearRanges,
  getManilaCalendarParts,
  parseAllocatedYearsNote,
  type RentalYearRow,
  type EnrichedPaymentHistoryItem,
} from '../../lib/rental-timeline';
import {
  evaluateDeceasedDueStatus,
  type DueDateStatus,
} from '../../lib/due-date-monitor';
import { getOrSetServerCache, invalidateServerCache } from '../../lib/server-cache';
import { syncDueDateNotifications } from '../../lib/due-date-notifications';

export interface DeceasedPaymentBreakdownItem {
  id: string;
  refNo: string;
  name: string;
  birthDate: string;
  deathDate: string;
  deathYear: number | null;
  burialDate: string;
  sectionBlock: string;
  lotNumber: string;
  graveLocation: string;
  graveStatus: string;
  payorId: string | null;
  payorName: string;
  contactNo: string;
  address: string;
  currentYearFee: number | null;
  annualRentalRate: number;
  totalFeesDueToDate: number;
  totalPaid: number;
  outstandingBalance: number;
  unpaidYearsCount: number;
  unpaidYearsRange: string;
  overallStatus: 'Paid' | 'Partially Paid' | 'Unpaid';
  nextDueDate: string | null;
  nextDueDateDisplay: string;
  dueStatus: DueDateStatus;
  daysRemainingLabel: string;
  startDateMissing: boolean;
  timeline: RentalYearRow[];
  paymentHistory: EnrichedPaymentHistoryItem[];
}

export interface PayorPaymentSummaryItem {
  id: string;
  name: string;
  contactNo: string;
  address: string;
  email: string;
  deceasedCount: number;
  associatedDeceased: DeceasedPaymentBreakdownItem[];
  combinedCurrentAnnualFee: number;
  totalHistoricalPaid: number;
  totalOutstandingBalance: number;
  totalUnpaidYears: number;
  nextDueDate: string | null;
  nextDueDateDisplay: string;
  overallStatus: 'Paid' | 'Partially Paid' | 'Unpaid' | 'Overdue';
  paymentHistory: Array<{
    id: string;
    refNo: string;
    orNo: string;
    deceasedId: string;
    deceasedName: string;
    deceasedRef: string;
    coveredPeriodLabel: string;
    amountPaid: number;
    datePaid: string;
    method: string;
    remarks: string;
    status: 'Paid' | 'Partially Paid';
  }>;
}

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
 * Unified backend loader for Payment Records:
 * Returns live actual payment transactions, per-deceased progressive annual breakdowns,
 * and combined payor account summaries strictly computed in Asia/Manila timezone.
 */
export async function getPaymentManagementOverview(options?: { bypassCache?: boolean }) {
  try {
    await requireAdmin();
    if (options?.bypassCache) {
      invalidateServerCache('payments');
    }

    const manila = getManilaCalendarParts();

    const overview = await getOrSetServerCache(
      `payments:management:overview:${manila.iso}`,
      20_000,
      ['payments', 'deceased', 'payors'],
      async () => {
        const [activeDeceased, registeredPayors, paymentRows] = await Promise.all([
          prisma.deceasedRecord.findMany({
            where: { NOT: { isArchived: true } },
            include: {
              payor: {
                select: { id: true, name: true, contactNo: true, address: true, email: true },
              },
              payments: {
                where: { NOT: { isArchived: true } },
                orderBy: { createdAt: 'asc' },
              },
            },
            orderBy: { NAME_OF_DECEASED: 'asc' },
          }),
          prisma.payor.findMany({
            select: { id: true, name: true, contactNo: true, address: true, email: true },
            orderBy: { name: 'asc' },
          }),
          prisma.paymentRecord.findMany({
            where: {
              NOT: [{ isArchived: true }, { paymentType: 'BALANCE_RESET' }],
              isPlaceholder: false,
              PAID: { gt: 0 },
            },
            include: {
              deceasedRecord: {
                select: {
                  REF_NO: true,
                  NAME_OF_DECEASED: true,
                  PAYORS_NAME: true,
                  CONTACT_NO: true,
                  ADDRESS: true,
                  DATE_OF_DEATH: true,
                  graveLocation: true,
                  isArchived: true,
                  payor: { select: { id: true, name: true, contactNo: true, address: true } },
                },
              },
              payor: { select: { id: true, name: true, contactNo: true, address: true } },
            },
            orderBy: { createdAt: 'desc' },
          }),
        ]);

        const deceasedBreakdowns: DeceasedPaymentBreakdownItem[] = activeDeceased.map((d) => {
          const tl = buildDeceasedRentalTimeline(d, d.payments || [], manila.iso);
          const dueInfo = evaluateDeceasedDueStatus(d, d.payments || [], manila.iso);
          const resolvedPayorName =
            d.payor?.name ||
            (d.PAYORS_NAME && d.PAYORS_NAME.toLowerCase() !== 'unknown'
              ? d.PAYORS_NAME
              : 'Unassigned');

          return {
            id: d.id,
            refNo: d.REF_NO,
            name: d.NAME_OF_DECEASED || 'Incomplete Record',
            birthDate: d.DATE_OF_BIRTH ? new Date(d.DATE_OF_BIRTH).toISOString().split('T')[0] || '' : '',
            deathDate: d.DATE_OF_DEATH ? new Date(d.DATE_OF_DEATH).toISOString().split('T')[0] || '' : '',
            deathYear: tl.deathYear,
            burialDate: d.burialDate ? new Date(d.burialDate).toISOString().split('T')[0] || '' : '',
            sectionBlock: d.sectionBlock || 'Unassigned',
            lotNumber: d.lotNumber || '',
            graveLocation: d.graveLocation || 'Unassigned Plot',
            graveStatus: d.graveStatus || 'Occupied',
            payorId: d.payorId || d.payor?.id || null,
            payorName: resolvedPayorName,
            contactNo:
              d.payor?.contactNo || (d.CONTACT_NO && d.CONTACT_NO !== 'N/A' ? d.CONTACT_NO : ''),
            address: d.payor?.address || (d.ADDRESS && d.ADDRESS !== 'N/A' ? d.ADDRESS : ''),
            currentYearFee: tl.currentYearFee,
            annualRentalRate: tl.annualRentalRate,
            totalFeesDueToDate: tl.summary.totalFeesDueToDate,
            totalPaid: tl.summary.totalAmountPaid,
            outstandingBalance: tl.summary.totalOutstandingBalance,
            unpaidYearsCount: tl.summary.unsettledYearsCount,
            unpaidYearsRange: tl.summary.unpaidYearsRange,
            overallStatus: tl.summary.overallStatus,
            nextDueDate: dueInfo.dueDate,
            nextDueDateDisplay: dueInfo.dueDateDisplay,
            dueStatus: dueInfo.status,
            daysRemainingLabel: dueInfo.daysRemainingLabel,
            startDateMissing: tl.startDateMissing,
            timeline: tl.timeline,
            paymentHistory: tl.paymentHistory,
          };
        });

        const payorMap = new Map<string, PayorPaymentSummaryItem>();
        for (const p of registeredPayors) {
          payorMap.set(p.id, {
            id: p.id,
            name: p.name,
            contactNo: p.contactNo || '',
            address: p.address || '',
            email: p.email || '',
            deceasedCount: 0,
            associatedDeceased: [],
            combinedCurrentAnnualFee: 0,
            totalHistoricalPaid: 0,
            totalOutstandingBalance: 0,
            totalUnpaidYears: 0,
            nextDueDate: null,
            nextDueDateDisplay: '—',
            overallStatus: 'Paid',
            paymentHistory: [],
          });
        }

        // Attach deceased persons independently to their payor
        for (const dec of deceasedBreakdowns) {
          const key = dec.payorId || `name:${dec.payorName.toLowerCase()}`;
          let group = payorMap.get(key);
          if (!group) {
            group = {
              id: dec.payorId || key,
              name: dec.payorName,
              contactNo: dec.contactNo,
              address: dec.address,
              email: '',
              deceasedCount: 0,
              associatedDeceased: [],
              combinedCurrentAnnualFee: 0,
              totalHistoricalPaid: 0,
              totalOutstandingBalance: 0,
              totalUnpaidYears: 0,
              nextDueDate: null,
              nextDueDateDisplay: '—',
              overallStatus: 'Paid',
              paymentHistory: [],
            };
            payorMap.set(key, group);
          }

          group.associatedDeceased.push(dec);
          group.deceasedCount = group.associatedDeceased.length;
          if (dec.currentYearFee !== null) {
            group.combinedCurrentAnnualFee =
              Math.round((group.combinedCurrentAnnualFee + dec.currentYearFee) * 100) / 100;
          }
          group.totalHistoricalPaid =
            Math.round((group.totalHistoricalPaid + dec.totalPaid) * 100) / 100;
          group.totalOutstandingBalance =
            Math.round((group.totalOutstandingBalance + dec.outstandingBalance) * 100) / 100;
          group.totalUnpaidYears += dec.unpaidYearsCount;

          if (dec.nextDueDate && (!group.nextDueDate || dec.nextDueDate < group.nextDueDate)) {
            group.nextDueDate = dec.nextDueDate;
            group.nextDueDateDisplay = dec.nextDueDateDisplay;
          }
        }

        const transactions = paymentRows.map((r) => {
          const dec = r.deceasedRecord;
          const resolvedPayor = r.payor || dec?.payor || null;
          const explicitYears = parseAllocatedYearsNote(r.reviewNotes);
          const yStart =
            explicitYears.length > 0
              ? explicitYears[0]!
              : typeof r.yearCoveredStart === 'number' && r.yearCoveredStart >= 1900
                ? r.yearCoveredStart
                : typeof r.YEAR === 'number' && r.YEAR >= 1900
                  ? r.YEAR
                  : null;
          const yEnd =
            explicitYears.length > 0
              ? explicitYears[explicitYears.length - 1]!
              : typeof r.yearCoveredEnd === 'number' && r.yearCoveredEnd >= 1900
                ? r.yearCoveredEnd
                : yStart;
          const coveredYears =
            explicitYears.length > 0
              ? explicitYears
              : yStart !== null && yEnd !== null
                ? Array.from({ length: Math.max(1, yEnd - yStart + 1) }, (_, idx) => yStart + idx)
                : [];
          const coveredPeriodLabel =
            coveredYears.length > 0 ? formatCompactYearRanges(coveredYears) : 'Unassigned';
          const paid = parseFloat(r.PAID as any) || 0;
          const due = parseFloat(r.TOTAL_DUE as any) || 0;
          const bal =
            typeof r.BALANCE === 'number' ? Math.max(0, r.BALANCE) : Math.max(0, due - paid);
          const txStatus: 'Paid' | 'Partially Paid' =
            r.STATUS?.toUpperCase() === 'PARTIAL' || bal > 0.005 ? 'Partially Paid' : 'Paid';
          const payorId = r.payorId || resolvedPayor?.id || null;
          const payorName =
            resolvedPayor?.name || dec?.PAYORS_NAME || r.PAYORS_NAME || 'Unassigned';

          const txObj = {
            id: r.id,
            refNo: r.REF_NO,
            orNo: r.OR_NO || '',
            payorId,
            payorName,
            contactNo:
              resolvedPayor?.contactNo ||
              (dec?.CONTACT_NO && dec.CONTACT_NO !== 'N/A' ? dec.CONTACT_NO : '') ||
              (r.CONTACT_NO && r.CONTACT_NO !== 'N/A' ? r.CONTACT_NO : ''),
            address:
              resolvedPayor?.address ||
              (dec?.ADDRESS && dec.ADDRESS !== 'N/A' ? dec.ADDRESS : '') ||
              (r.ADDRESS && r.ADDRESS !== 'N/A' ? r.ADDRESS : ''),
            deceasedRecordId: r.deceasedRecordId || null,
            deceasedRef: dec?.REF_NO || '',
            deceasedName: dec?.NAME_OF_DECEASED || r.NAME_OF_DECEASED || '—',
            deceasedDeathDate: dec?.DATE_OF_DEATH
              ? new Date(dec.DATE_OF_DEATH).toISOString().split('T')[0] || ''
              : '',
            graveLocation: dec?.graveLocation || r.graveLocation || 'Unassigned Plot',
            deceasedArchived: Boolean(dec?.isArchived),
            amountDue: due,
            amountPaid: paid,
            balanceAfter: bal,
            status: txStatus,
            datePaid: r.DATE_PAID || new Date(r.createdAt).toISOString().split('T')[0] || '',
            method: r.METHOD || 'Cash',
            yearCoveredStart: yStart,
            yearCoveredEnd: yEnd,
            coveredYears,
            coveredPeriodLabel,
            reviewNotes: r.reviewNotes || '',
            remarks: r.REMARKS || '',
            createdAt: new Date(r.createdAt).toISOString(),
          };

          const payorGroup =
            (payorId && payorMap.get(payorId)) ||
            payorMap.get(`name:${payorName.toLowerCase()}`);
          if (payorGroup) {
            payorGroup.paymentHistory.push({
              id: txObj.id,
              refNo: txObj.refNo,
              orNo: txObj.orNo,
              deceasedId: txObj.deceasedRecordId || '',
              deceasedName: txObj.deceasedName,
              deceasedRef: txObj.deceasedRef,
              coveredPeriodLabel: txObj.coveredPeriodLabel,
              amountPaid: txObj.amountPaid,
              datePaid: txObj.datePaid,
              method: txObj.method,
              remarks: txObj.remarks,
              status: txObj.status,
            });
          }

          return txObj;
        });

        const payorSummaries = Array.from(payorMap.values())
          .filter((p) => p.deceasedCount > 0 || p.paymentHistory.length > 0)
          .map((p) => {
            const hasOverdue = p.associatedDeceased.some((d) => d.dueStatus === 'Overdue');
            let overallStatus: PayorPaymentSummaryItem['overallStatus'] = 'Paid';
            if (p.totalOutstandingBalance <= 0.005) {
              overallStatus = 'Paid';
            } else if (hasOverdue) {
              overallStatus = 'Overdue';
            } else if (p.totalHistoricalPaid > 0.005) {
              overallStatus = 'Partially Paid';
            } else {
              overallStatus = 'Unpaid';
            }
            return { ...p, overallStatus };
          })
          .sort((a, b) => a.name.localeCompare(b.name));

        return {
          currentCalendarYear: manila.year,
          todayIso: manila.iso,
          transactions,
          deceasedBreakdowns,
          payorSummaries,
        };
      }
    );

    return { success: true, ...overview };
  } catch (error: any) {
    console.error('Error loading payment management overview:', error);
    return {
      success: false,
      error: error?.message || 'Failed to load payment records overview.',
    };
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
  selectedYears?: number[];
  TOTAL_DUE?: number;
  PAID: number;
  REMARKS?: string;
  OR_NO?: string;
  DATE_PAID?: string;
  METHOD?: string;
  DUE_DATE?: string;
}) {
  try {
    const admin = await requireAdmin();
    const manila = getManilaCalendarParts();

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

    const paid = Math.round((Number(data.PAID) + Number.EPSILON) * 100) / 100;
    if (!Number.isFinite(paid) || paid <= 0) {
      throw new Error('Payment amount must be a valid number greater than zero.');
    }

    const normalizedSelectedYears = Array.isArray(data.selectedYears)
      ? Array.from(
          new Set(
            data.selectedYears
              .map((y) => parseInt(String(y), 10))
              .filter((y) => Number.isInteger(y) && y >= 1900 && y <= manila.year + 25)
          )
        ).sort((a, b) => a - b)
      : [];

    const yearStart =
      normalizedSelectedYears.length > 0
        ? normalizedSelectedYears[0]!
        : data.yearCoveredStart && Number.isInteger(data.yearCoveredStart)
          ? data.yearCoveredStart
          : parseInt(String(data.YEAR), 10) || manila.year;
    const yearEnd =
      normalizedSelectedYears.length > 0
        ? normalizedSelectedYears[normalizedSelectedYears.length - 1]!
        : data.yearCoveredEnd && Number.isInteger(data.yearCoveredEnd) && data.yearCoveredEnd >= yearStart
          ? data.yearCoveredEnd
          : yearStart;

    const coveredYears =
      normalizedSelectedYears.length > 0
        ? normalizedSelectedYears
        : Array.from({ length: yearEnd - yearStart + 1 }, (_, idx) => yearStart + idx);

    if (coveredYears.length === 0) {
      throw new Error('Please select at least one unpaid payment year.');
    }
    if (coveredYears.length > 50 || yearEnd - yearStart + 1 > 50) {
      throw new Error('Payment coverage period cannot exceed 50 years in a single transaction.');
    }

    const cleanOR = data.OR_NO?.trim();
    const recordedByName = admin.name || admin.email || 'Administrator';
    const paymentDateIso = data.DATE_PAID?.trim() || manila.iso;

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

      // Compute official progressive annual fees strictly on the backend
      const preTl = buildDeceasedRentalTimeline(freshDeceased, freshDeceased.payments || [], manila.iso);
      if (preTl.startDateMissing || preTl.deathYear === null) {
        throw new Error(
          `Cannot compute annual cemetery fee: Date of Death is missing for "${freshDeceased.NAME_OF_DECEASED}". Please update Date of Death in Deceased Information first.`
        );
      }

      const invalidEarlyYears = coveredYears.filter((yr) => yr < preTl.deathYear!);
      if (invalidEarlyYears.length > 0) {
        throw new Error(
          `Selected year(s) ${invalidEarlyYears.join(', ')} precede the deceased's Year of Death (${preTl.deathYear}).`
        );
      }

      // Prevent duplicate payment for any already fully paid year within the selected years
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

      // Guard against rapid duplicate double-submit (same deceased, same years, same amount, same date within 60s)
      const recentDuplicate = (freshDeceased.payments || []).find((p) => {
        if (p.isPlaceholder || p.paymentType === 'BALANCE_RESET') return false;
        const createdMs = p.createdAt ? new Date(p.createdAt).getTime() : 0;
        if (Date.now() - createdMs > 60_000) return false;
        const pYears = parseAllocatedYearsNote(p.reviewNotes);
        const sameYears =
          pYears.length > 0
            ? pYears.join(',') === coveredYears.join(',')
            : p.yearCoveredStart === yearStart && (p.yearCoveredEnd ?? p.yearCoveredStart) === yearEnd;
        const sameAmount = Math.abs((parseFloat(p.PAID as any) || 0) - paid) < 0.005;
        const sameDate = (p.DATE_PAID || '') === paymentDateIso;
        return sameYears && sameAmount && sameDate && !cleanOR;
      });
      if (recentDuplicate) {
        throw new Error(
          `Duplicate payment prevented: An identical ₱${paid.toFixed(2)} payment for ${formatCompactYearRanges(coveredYears)} was just recorded (${recentDuplicate.REF_NO}).`
        );
      }

      const selectedRangeDue =
        Math.round(
          coveredYears.reduce((sum, yr) => {
            const row = preTl.timeline.find((r) => r.year === yr);
            return sum + (row ? row.balance : calculateProgressiveAnnualFee(yr, preTl.deathYear!));
          }, 0) * 100
        ) / 100;

      if (selectedRangeDue <= 0.005) {
        const periodText = formatCompactYearRanges(coveredYears);
        throw new Error(`Duplicate payment prevented: Rental Year(s) ${periodText} are already fully paid.`);
      }

      // Enforce overpayment prevention: amount paid cannot exceed selected outstanding balance
      if (paid > selectedRangeDue + 0.005) {
        throw new Error(
          `Payment amount (₱${paid.toLocaleString('en-PH', { minimumFractionDigits: 2 })}) exceeds the selected outstanding balance (₱${selectedRangeDue.toLocaleString('en-PH', { minimumFractionDigits: 2 })}) for ${formatCompactYearRanges(coveredYears)}.`
        );
      }

      const { status } = calculateFinancialStatus(selectedRangeDue, paid);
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

      const periodLabel = formatCompactYearRanges(coveredYears);
      const periodBalanceAfter = Math.max(0, Math.round((selectedRangeDue - paid) * 100) / 100);
      const encodedReviewNotes = `Recorded by: ${recordedByName} | AllocatedYears:${coveredYears.join(',')}`;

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
          reviewNotes: encodedReviewNotes,
          OR_NO: cleanOR || null,
          DATE_PAID: paymentDateIso,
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
    revalidatePath('/admin/payors');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/dashboard');
    revalidatePath('/admin/sms');
    return { success: true, record };
  } catch (error: any) {
    console.error('Error adding payment record:', error);
    return { success: false, error: error.message || 'Failed to record payment.' };
  }
}

export interface StandalonePaymentItem {
  id: string;
  refNo: string;
  orNo: string;
  payorName: string;
  contactNo: string;
  deceasedName: string;
  dateOfDeath: string; // ISO YYYY-MM-DD or ''
  deathYear: number | null;
  yearCoveredStart: number | null;
  yearCoveredEnd: number | null;
  coveredYears: number[];
  coveredPeriodLabel: string;
  annualFee: number;
  amountDue: number;
  amountPaid: number;
  balance: number;
  status: 'Paid' | 'Partially Paid' | 'Unpaid' | 'Overdue';
  datePaid: string;
  method: string;
  remarks: string;
  recordedBy: string;
  createdAt: string;
}

/**
 * Fetch standalone Payment Records strictly from payment_records table
 * without pulling or depending on Deceased Information records.
 */
export async function getStandalonePaymentRecords(options?: { bypassCache?: boolean }) {
  try {
    await requireAdmin();
    if (options?.bypassCache) {
      invalidateServerCache('payments');
    }

    const manila = getManilaCalendarParts();

    const data = await getOrSetServerCache(
      `payments:standalone:list:${manila.iso}`,
      20_000,
      ['payments'],
      async () => {
        const rows = await prisma.paymentRecord.findMany({
          where: {
            NOT: [{ isArchived: true }, { paymentType: 'BALANCE_RESET' }],
            isPlaceholder: false,
          },
          select: {
            id: true,
            REF_NO: true,
            OR_NO: true,
            PAYORS_NAME: true,
            CONTACT_NO: true,
            NAME_OF_DECEASED: true,
            DATE_OF_DEATH: true,
            YEAR: true,
            yearCoveredStart: true,
            yearCoveredEnd: true,
            TOTAL_DUE: true,
            PAID: true,
            BALANCE: true,
            STATUS: true,
            DATE_PAID: true,
            METHOD: true,
            REMARKS: true,
            reviewNotes: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        });

        const records: StandalonePaymentItem[] = rows.map((r) => {
          const dodIso = r.DATE_OF_DEATH
            ? new Date(r.DATE_OF_DEATH).toISOString().split('T')[0] || ''
            : '';
          const deathYear = dodIso ? Number(dodIso.slice(0, 4)) : null;

          const explicitYears = parseAllocatedYearsNote(r.reviewNotes);
          const yStart =
            explicitYears.length > 0
              ? explicitYears[0]!
              : typeof r.yearCoveredStart === 'number' && r.yearCoveredStart >= 1900
                ? r.yearCoveredStart
                : typeof r.YEAR === 'number' && r.YEAR >= 1900
                  ? r.YEAR
                  : deathYear;
          const yEnd =
            explicitYears.length > 0
              ? explicitYears[explicitYears.length - 1]!
              : typeof r.yearCoveredEnd === 'number' && r.yearCoveredEnd >= 1900
                ? r.yearCoveredEnd
                : yStart;
          const coveredYears =
            explicitYears.length > 0
              ? explicitYears
              : yStart !== null && yEnd !== null
                ? Array.from({ length: Math.max(1, yEnd - yStart + 1) }, (_, idx) => yStart + idx)
                : [];
          const coveredPeriodLabel =
            coveredYears.length > 0 ? formatCompactYearRanges(coveredYears) : '—';

          const progressiveAnnualFee =
            deathYear !== null
              ? calculateProgressiveAnnualFee(Math.max(manila.year, deathYear), deathYear)
              : 500;

          const computedDue =
            deathYear !== null && coveredYears.length > 0
              ? Math.round(
                  coveredYears.reduce(
                    (sum, yr) => sum + calculateProgressiveAnnualFee(yr, deathYear),
                    0
                  ) * 100
                ) / 100
              : Math.max(0, parseFloat(r.TOTAL_DUE as any) || 500);

          const amountDue =
            parseFloat(r.TOTAL_DUE as any) > 0 ? parseFloat(r.TOTAL_DUE as any) : computedDue;
          const amountPaid = Math.max(0, parseFloat(r.PAID as any) || 0);
          const balance = Math.max(0, Math.round((amountDue - amountPaid) * 100) / 100);

          const lastCovered = yEnd ?? yStart ?? deathYear;
          const hasPastYearBalance =
            balance > 0.005 && lastCovered !== null && lastCovered < manila.year;
          const hasMissedPriorYears =
            deathYear !== null &&
            lastCovered !== null &&
            lastCovered < manila.year - 1;

          let status: StandalonePaymentItem['status'] = 'Unpaid';
          if (hasPastYearBalance || hasMissedPriorYears) {
            status = 'Overdue';
          } else if (balance <= 0.005 && (amountDue > 0 || amountPaid > 0)) {
            status = 'Paid';
          } else if (amountPaid > 0.005) {
            status = 'Partially Paid';
          }

          const recordedBy =
            r.reviewNotes?.match(/Recorded by:\s*([^|;\n]+)/i)?.[1]?.trim() ||
            'System Administrator';

          return {
            id: r.id,
            refNo: r.REF_NO,
            orNo: r.OR_NO || '',
            payorName: (r.PAYORS_NAME || '').trim() || '—',
            contactNo: r.CONTACT_NO && r.CONTACT_NO !== 'N/A' ? r.CONTACT_NO : '',
            deceasedName: (r.NAME_OF_DECEASED || '').trim() || '—',
            dateOfDeath: dodIso,
            deathYear,
            yearCoveredStart: yStart ?? null,
            yearCoveredEnd: yEnd ?? null,
            coveredYears,
            coveredPeriodLabel,
            annualFee: progressiveAnnualFee,
            amountDue,
            amountPaid,
            balance,
            status,
            datePaid: r.DATE_PAID || new Date(r.createdAt).toISOString().split('T')[0] || '',
            method: r.METHOD || 'Cash',
            remarks: r.REMARKS || '',
            recordedBy,
            createdAt: new Date(r.createdAt).toISOString(),
          };
        });

        return {
          currentCalendarYear: manila.year,
          todayIso: manila.iso,
          records,
        };
      }
    );

    return { success: true, ...data };
  } catch (error: any) {
    console.error('Error loading standalone payment records:', error);
    return {
      success: false,
      error: error?.message || 'Failed to load payment records.',
    };
  }
}

/**
 * Create a standalone Payment Record directly by typing Payor Name, Deceased Person,
 * Date of Death, Payment Year(s), and Amount Paid (starting fee ₱500 + ₱50/yr).
 * Does NOT connect to or require a Deceased Information record.
 */
export async function addStandalonePaymentRecord(data: {
  payorName: string;
  contactNo?: string;
  deceasedName: string;
  dateOfDeath?: string;
  selectedYears?: number[];
  yearCoveredStart?: number;
  yearCoveredEnd?: number;
  amountPaid: number;
  datePaid?: string;
  method?: string;
  orNo?: string;
  remarks?: string;
}) {
  try {
    const admin = await requireAdmin();
    const manila = getManilaCalendarParts();

    const payorName = normalizePersonName(data.payorName);
    const deceasedName = normalizePersonName(data.deceasedName);
    if (!payorName || payorName.length < 2) {
      throw new Error('Payor name is required.');
    }
    if (!deceasedName || deceasedName.length < 2) {
      throw new Error('Deceased person name is required.');
    }

    const paid = Math.round((Number(data.amountPaid) + Number.EPSILON) * 100) / 100;
    if (!Number.isFinite(paid) || paid < 0) {
      throw new Error('Payment amount must be 0 or greater.');
    }

    const dodDate = data.dateOfDeath?.trim() ? parseSafeDate(data.dateOfDeath.trim()) : null;
    if (data.dateOfDeath?.trim() && !dodDate) {
      throw new Error('Invalid Date of Death format.');
    }
    const deathYear = dodDate ? dodDate.getUTCFullYear() : null;

    const normalizedYears = Array.isArray(data.selectedYears)
      ? Array.from(
          new Set(
            data.selectedYears
              .map((y) => parseInt(String(y), 10))
              .filter((y) => Number.isInteger(y) && y >= 1900 && y <= manila.year + 25)
          )
        ).sort((a, b) => a - b)
      : [];

    const yStart =
      normalizedYears.length > 0
        ? normalizedYears[0]!
        : data.yearCoveredStart && Number.isInteger(data.yearCoveredStart)
          ? data.yearCoveredStart
          : deathYear ?? manila.year;
    const yEnd =
      normalizedYears.length > 0
        ? normalizedYears[normalizedYears.length - 1]!
        : data.yearCoveredEnd && Number.isInteger(data.yearCoveredEnd) && data.yearCoveredEnd >= yStart
          ? data.yearCoveredEnd
          : yStart;

    const coveredYears =
      normalizedYears.length > 0
        ? normalizedYears
        : Array.from({ length: Math.max(1, yEnd - yStart + 1) }, (_, idx) => yStart + idx);

    if (deathYear !== null && coveredYears.some((y) => y < deathYear)) {
      throw new Error(`Payment year cannot be earlier than the Year of Death (${deathYear}).`);
    }

    const totalDue =
      deathYear !== null
        ? Math.round(
            coveredYears.reduce(
              (sum, yr) => sum + calculateProgressiveAnnualFee(yr, deathYear),
              0
            ) * 100
          ) / 100
        : Math.round(coveredYears.length * 500 * 100) / 100;

    if (paid > totalDue + 0.005) {
      throw new Error(
        `Amount paid (₱${paid.toLocaleString('en-PH', { minimumFractionDigits: 2 })}) cannot exceed the fee due (₱${totalDue.toLocaleString('en-PH', { minimumFractionDigits: 2 })}) for ${formatCompactYearRanges(coveredYears)}.`
      );
    }

    const cleanOR = data.orNo?.trim() || null;
    const paymentDateIso = data.datePaid?.trim() || manila.iso;
    const recordedByName = admin.name || admin.email || 'Administrator';
    const { balance, status } = calculateFinancialStatus(totalDue, paid);

    const record = await prisma.$transaction(async (tx) => {
      if (cleanOR) {
        const existingOR = await tx.paymentRecord.findFirst({
          where: { OR_NO: cleanOR, NOT: { isArchived: true } },
        });
        if (existingOR) {
          throw new Error(`OR / Reference No. "${cleanOR}" is already recorded.`);
        }
      }

      const refNo = await generatePaymentRefNo(tx);
      const periodLabel = formatCompactYearRanges(coveredYears);

      return await tx.paymentRecord.create({
        data: {
          REF_NO: refNo,
          PAYORS_NAME: payorName,
          CONTACT_NO: data.contactNo?.trim() || null,
          NAME_OF_DECEASED: deceasedName,
          DATE_OF_DEATH: dodDate,
          YEAR: yStart,
          yearCoveredStart: yStart,
          yearCoveredEnd: yEnd,
          TOTAL_DUE: totalDue,
          PAID: paid,
          BALANCE: balance,
          STATUS: status,
          OR_NO: cleanOR,
          DATE_PAID: paymentDateIso,
          METHOD: data.method?.trim() || 'Cash',
          REMARKS: data.remarks?.trim() || `Rental ${periodLabel}`,
          reviewNotes: `Recorded by: ${recordedByName} | AllocatedYears:${coveredYears.join(',')}`,
          deceasedRecordId: null,
          payorId: null,
          paymentType: 'RENTAL',
          isPlaceholder: false,
        },
      });
    });

    invalidateServerCache('payments', 'overview');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/dashboard');
    return { success: true, record };
  } catch (error: any) {
    console.error('Error adding standalone payment record:', error);
    return { success: false, error: error?.message || 'Failed to save payment record.' };
  }
}

export interface PaymentImportRowInput {
  rowNumber?: number;
  payorName?: string;
  contactNo?: string;
  deceasedName?: string;
  dateOfDeath?: string;
  paymentYear?: number | string | null;
  yearCoveredEnd?: number | string | null;
  amountDue?: number | string | null;
  amountPaid?: number | string | null;
  datePaid?: string;
  method?: string;
  orNo?: string;
  remarks?: string;
}

/**
 * Bulk import CSV / XLS / XLSX rows directly into Payment Records (standalone).
 */
export async function bulkImportPaymentRecords(rows: PaymentImportRowInput[]) {
  try {
    const admin = await requireAdmin();
    const manila = getManilaCalendarParts();
    const recordedByName = admin.name || admin.email || 'Administrator';

    if (!Array.isArray(rows) || rows.length === 0) {
      return { success: false, error: 'No rows found to import.' };
    }

    const existingRows = await prisma.paymentRecord.findMany({
      where: { NOT: { isArchived: true }, isPlaceholder: false },
      select: {
        OR_NO: true,
        PAYORS_NAME: true,
        NAME_OF_DECEASED: true,
        YEAR: true,
        yearCoveredStart: true,
        yearCoveredEnd: true,
        PAID: true,
        DATE_PAID: true,
      },
    });

    const usedORs = new Set<string>(
      existingRows.map((r) => (r.OR_NO || '').trim().toLowerCase()).filter(Boolean)
    );
    const usedFingerprints = new Set<string>(
      existingRows.map((r) =>
        [
          (r.PAYORS_NAME || '').trim().toLowerCase(),
          (r.NAME_OF_DECEASED || '').trim().toLowerCase(),
          r.yearCoveredStart ?? r.YEAR ?? '',
          r.yearCoveredEnd ?? r.yearCoveredStart ?? r.YEAR ?? '',
          (parseFloat(r.PAID as any) || 0).toFixed(2),
          (r.DATE_PAID || '').trim(),
        ].join('|')
      )
    );

    let imported = 0;
    let skippedEmpty = 0;
    let skippedDuplicates = 0;
    const failedRows: Array<{ rowNumber: number; label: string; reason: string }> = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      const rowNum = Number(row.rowNumber) || i + 2;
      const payorName = normalizePersonName(String(row.payorName || ''));
      const deceasedName = normalizePersonName(String(row.deceasedName || ''));

      if (!payorName && !deceasedName && !row.amountPaid && !row.orNo) {
        skippedEmpty++;
        continue;
      }

      const label = deceasedName || payorName || `Row ${rowNum}`;
      if (!payorName || !deceasedName) {
        failedRows.push({
          rowNumber: rowNum,
          label,
          reason: 'Both Payor Name and Deceased Person are required.',
        });
        continue;
      }

      const dodDate = row.dateOfDeath?.trim() ? parseSafeDate(row.dateOfDeath.trim()) : null;
      const deathYear = dodDate ? dodDate.getUTCFullYear() : null;

      const parsedStart = parseInt(String(row.paymentYear ?? ''), 10);
      const parsedEnd = parseInt(String(row.yearCoveredEnd ?? ''), 10);
      const yStart =
        Number.isInteger(parsedStart) && parsedStart >= 1900 && parsedStart <= manila.year + 25
          ? parsedStart
          : deathYear ?? manila.year;
      const yEnd =
        Number.isInteger(parsedEnd) && parsedEnd >= yStart && parsedEnd <= manila.year + 25
          ? parsedEnd
          : yStart;

      const coveredYears = Array.from(
        { length: Math.min(50, Math.max(1, yEnd - yStart + 1)) },
        (_, idx) => yStart + idx
      );

      const rawPaid = parseFloat(String(row.amountPaid ?? '').replace(/[^0-9.-]/g, ''));
      const paid = Number.isFinite(rawPaid) && rawPaid >= 0 ? Math.round(rawPaid * 100) / 100 : 0;

      const rawDue = parseFloat(String(row.amountDue ?? '').replace(/[^0-9.-]/g, ''));
      const computedProgressiveDue =
        deathYear !== null
          ? Math.round(
              coveredYears.reduce(
                (sum, yr) => sum + calculateProgressiveAnnualFee(yr, deathYear),
                0
              ) * 100
            ) / 100
          : Math.round(coveredYears.length * 500 * 100) / 100;
      const totalDue =
        Number.isFinite(rawDue) && rawDue > 0
          ? Math.round(rawDue * 100) / 100
          : computedProgressiveDue;

      const datePaidParsed = row.datePaid?.trim() ? parseSafeDate(row.datePaid.trim()) : null;
      const datePaidIso = datePaidParsed
        ? datePaidParsed.toISOString().split('T')[0]!
        : row.datePaid?.trim() || manila.iso;

      const cleanOR = (row.orNo || '').trim() || null;
      if (cleanOR && usedORs.has(cleanOR.toLowerCase())) {
        skippedDuplicates++;
        continue;
      }

      const fp = [
        payorName.toLowerCase(),
        deceasedName.toLowerCase(),
        yStart,
        yEnd,
        paid.toFixed(2),
        datePaidIso,
      ].join('|');
      if (usedFingerprints.has(fp)) {
        skippedDuplicates++;
        continue;
      }

      const { balance, status } = calculateFinancialStatus(totalDue, paid);

      try {
        const refNo = await generatePaymentRefNo(prisma);
        await prisma.paymentRecord.create({
          data: {
            REF_NO: refNo,
            PAYORS_NAME: payorName,
            CONTACT_NO: (row.contactNo || '').trim() || null,
            NAME_OF_DECEASED: deceasedName,
            DATE_OF_DEATH: dodDate,
            YEAR: yStart,
            yearCoveredStart: yStart,
            yearCoveredEnd: yEnd,
            TOTAL_DUE: totalDue,
            PAID: paid,
            BALANCE: balance,
            STATUS: status,
            OR_NO: cleanOR,
            DATE_PAID: datePaidIso,
            METHOD: (row.method || '').trim() || 'Cash',
            REMARKS: (row.remarks || '').trim() || `Rental ${formatCompactYearRanges(coveredYears)}`,
            reviewNotes: `Recorded by: ${recordedByName} | AllocatedYears:${coveredYears.join(',')}`,
            deceasedRecordId: null,
            payorId: null,
            paymentType: 'RENTAL',
            isPlaceholder: false,
          },
        });
        if (cleanOR) usedORs.add(cleanOR.toLowerCase());
        usedFingerprints.add(fp);
        imported++;
      } catch (rowErr: any) {
        failedRows.push({
          rowNumber: rowNum,
          label,
          reason: rowErr?.message || 'Failed to save row.',
        });
      }
    }

    invalidateServerCache('payments', 'overview');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/dashboard');

    return {
      success: true,
      summary: {
        totalDetected: rows.length,
        imported,
        skippedEmpty,
        skippedDuplicates,
        failedCount: failedRows.length,
        failedRows,
      },
    };
  } catch (error: any) {
    console.error('Error importing payment records:', error);
    return { success: false, error: error?.message || 'Failed to import payment records.' };
  }
}

export async function updatePaymentRecord(
  id: string,
  data: Partial<{
    PAYORS_NAME: string;
    CONTACT_NO: string;
    NAME_OF_DECEASED: string;
    DATE_OF_DEATH: string | null;
    YEAR: number;
    yearCoveredStart: number | null;
    yearCoveredEnd: number | null;
    selectedYears: number[];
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
    const admin = await requireAdmin();

    const existing = await prisma.paymentRecord.findUnique({ where: { id } });
    if (!existing) throw new Error('Payment record not found');

    const nextPayorName =
      data.PAYORS_NAME !== undefined
        ? normalizePersonName(data.PAYORS_NAME)
        : existing.PAYORS_NAME;
    const nextDeceasedName =
      data.NAME_OF_DECEASED !== undefined
        ? normalizePersonName(data.NAME_OF_DECEASED)
        : existing.NAME_OF_DECEASED;

    if (!nextPayorName || nextPayorName.length < 2) {
      throw new Error('Payor name is required.');
    }
    if (!nextDeceasedName || nextDeceasedName.length < 2) {
      throw new Error('Deceased person name is required.');
    }

    const nextDod =
      data.DATE_OF_DEATH !== undefined
        ? data.DATE_OF_DEATH
          ? parseSafeDate(data.DATE_OF_DEATH)
          : null
        : existing.DATE_OF_DEATH;
    if (data.DATE_OF_DEATH && !nextDod) {
      throw new Error('Invalid Date of Death.');
    }
    const nextDeathYear = nextDod ? nextDod.getUTCFullYear() : null;

    const normalizedSelectedYears = Array.isArray(data.selectedYears)
      ? Array.from(
          new Set(
            data.selectedYears
              .map((y) => parseInt(String(y), 10))
              .filter((y) => Number.isInteger(y) && y >= 1900 && y <= new Date().getFullYear() + 30)
          )
        ).sort((a, b) => a - b)
      : [];

    const nextYearStart =
      normalizedSelectedYears.length > 0
        ? normalizedSelectedYears[0]!
        : data.yearCoveredStart !== undefined
          ? data.yearCoveredStart
          : data.YEAR !== undefined
            ? parseInt(String(data.YEAR), 10)
            : existing.yearCoveredStart;
    const nextYearEnd =
      normalizedSelectedYears.length > 0
        ? normalizedSelectedYears[normalizedSelectedYears.length - 1]!
        : data.yearCoveredEnd !== undefined
          ? data.yearCoveredEnd
          : nextYearStart !== null && nextYearStart !== undefined
            ? existing.yearCoveredEnd && existing.yearCoveredEnd >= nextYearStart
              ? existing.yearCoveredEnd
              : nextYearStart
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

    const coveredYears =
      normalizedSelectedYears.length > 0
        ? normalizedSelectedYears
        : nextYearStart !== null && nextYearStart !== undefined
          ? Array.from(
              { length: Math.max(1, (nextYearEnd ?? nextYearStart) - nextYearStart + 1) },
              (_, idx) => nextYearStart + idx
            )
          : [];

    const progressiveDue =
      nextDeathYear !== null && coveredYears.length > 0
        ? Math.round(
            coveredYears.reduce(
              (sum, yr) => sum + calculateProgressiveAnnualFee(yr, nextDeathYear),
              0
            ) * 100
          ) / 100
        : null;

    const totalDue =
      progressiveDue !== null
        ? progressiveDue
        : data.TOTAL_DUE !== undefined
          ? Number(data.TOTAL_DUE)
          : existing.TOTAL_DUE;
    const paid = data.PAID !== undefined ? Number(data.PAID) : existing.PAID;

    if (!Number.isFinite(totalDue) || totalDue < 0 || !Number.isFinite(paid) || paid < 0) {
      throw new Error('Payment amount and total due must be valid non-negative numbers.');
    }
    if (totalDue > 0 && paid > totalDue + 0.005) {
      throw new Error(
        `Amount paid (₱${paid.toLocaleString('en-PH', { minimumFractionDigits: 2 })}) cannot exceed fee due (₱${totalDue.toLocaleString('en-PH', { minimumFractionDigits: 2 })}).`
      );
    }

    const { balance, status } = calculateFinancialStatus(totalDue, paid);
    const recordedBy =
      existing.reviewNotes?.match(/Recorded by:\s*([^|;\n]+)/i)?.[1]?.trim() ||
      admin.name ||
      admin.email ||
      'Administrator';
    const nextReviewNotes =
      coveredYears.length > 0
        ? `Recorded by: ${recordedBy} | AllocatedYears:${coveredYears.join(',')}`
        : existing.reviewNotes;

    const record = await prisma.$transaction(async (tx) => {
      if (data.OR_NO !== undefined && data.OR_NO.trim() && data.OR_NO.trim() !== existing.OR_NO) {
        const existingOR = await tx.paymentRecord.findFirst({
          where: { OR_NO: data.OR_NO.trim(), NOT: { isArchived: true } },
        });
        if (existingOR && existingOR.id !== id) {
          throw new Error(`Official Receipt (OR) No. "${data.OR_NO.trim()}" is already assigned to another record.`);
        }
      }

      const updated = await tx.paymentRecord.update({
        where: { id },
        data: {
          PAYORS_NAME: nextPayorName,
          ...(data.CONTACT_NO !== undefined ? { CONTACT_NO: data.CONTACT_NO.trim() || null } : {}),
          NAME_OF_DECEASED: nextDeceasedName,
          DATE_OF_DEATH: nextDod,
          TOTAL_DUE: totalDue,
          PAID: paid,
          BALANCE: balance,
          STATUS: status,
          isPlaceholder: false,
          reviewNotes: nextReviewNotes,
          ...(data.YEAR !== undefined || data.yearCoveredStart !== undefined || normalizedSelectedYears.length > 0
            ? { YEAR: nextYearStart ?? existing.YEAR }
            : {}),
          ...(data.yearCoveredStart !== undefined || normalizedSelectedYears.length > 0
            ? { yearCoveredStart: nextYearStart }
            : {}),
          ...(data.yearCoveredEnd !== undefined || normalizedSelectedYears.length > 0
            ? { yearCoveredEnd: nextYearEnd }
            : {}),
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
