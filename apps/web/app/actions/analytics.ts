'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '../../lib/auth';
import {
  computeMortalityAnalytics,
  normalizeCauseOfDeath,
  type AnalyticsDeceasedInput,
  type MortalityAnalyticsResult,
} from '../../lib/mortality-analytics';
import {
  isCemeteryMaps,
  normalizeLegacyCemeteryLandmarks,
} from '../../lib/cemetery-map';
import { buildDeceasedRentalTimeline } from '../../lib/rental-timeline';
import { getOrSetServerCache, invalidateServerCache } from '../../lib/server-cache';
import {
  getActiveDueDateNotifications,
  type PersistedDueNotificationItem,
} from '../../lib/due-date-notifications';

const CEMETERY_MAP_KEY = 'grave-mapping';

interface RawAnalyticsDeceasedRow {
  id: string;
  REF_NO: string;
  NAME_OF_DECEASED: string;
  DATE_OF_BIRTH: Date | null;
  DATE_OF_DEATH: Date | null;
  burialDate: Date | null;
  YEAR: number | null;
  ageAtDeath: number | null;
  gender: string | null;
  sectionBlock: string | null;
  graveLocation: string | null;
  causeOfDeath: string | null;
  isArchived: boolean;
}

export interface MapOccupancyBreakdown {
  id: string;
  name: string;
  total: number;
  occupied: number;
  available: number;
  reserved: number;
  maintenance: number;
  occupancyPct: number;
}

export interface CemeteryOccupancyAnalytics {
  source: 'map' | 'records';
  hasTotalCapacity: boolean;
  totalCapacity: number;
  occupiedLots: number;
  availableLots: number;
  reservedLots: number;
  maintenanceLots: number;
  occupancyPct: number;
  mapUpdatedAt: string | null;
  breakdown: MapOccupancyBreakdown[];
}

export interface PaymentRentalOverview {
  totalPaymentsRecorded: number;
  totalAmountCollected: number;
  totalOutstandingBalance: number;
  totalPayors: number;
  payorsWithUnpaidCount: number;
  overdueRecordsCount: number;
  unpaidRentalRecordsCount: number;
  totalUnpaidYears: number;
  paidRecordsCount: number;
  partialRecordsCount: number;
  unpaidRecordsCount: number;
  assignedDeceasedCount: number;
  unassignedDeceasedCount: number;
}

export interface RecentOverviewRecord {
  id: string;
  REF_NO: string;
  NAME_OF_DECEASED: string;
  PAYORS_NAME: string;
  DATE_OF_DEATH: string | null;
  graveLocation: string | null;
  sectionBlock: string | null;
  STATUS: string;
  PAID: number;
  createdAt: string;
}

export interface RecentActivityItem {
  id: string;
  title: string;
  detail: string;
  category: 'record' | 'payment' | 'inquiry' | 'admin';
  timestamp: string;
  href: string;
}

export interface CemeteryOverviewAnalyticsResult {
  summaryCards: {
    totalDeceasedRecords: number;
    occupiedLots: number;
    availableLots: number;
    reservedLots: number;
    totalCapacity: number;
    hasTotalCapacity: boolean;
    totalPayors: number;
    pendingInquiriesCount: number;
    unpaidRentalRecordsCount: number;
  };
  mortality: MortalityAnalyticsResult;
  occupancy: CemeteryOccupancyAnalytics;
  payments: PaymentRentalOverview;
  recentRecords: RecentOverviewRecord[];
  recentActivities: RecentActivityItem[];
  upcomingDueNotifications: PersistedDueNotificationItem[];
  unreadUpcomingDueCount: number;
  overdueDueCount: number;
}

function round1(n: number): number {
  return Math.round((n + Number.EPSILON) * 10) / 10;
}

/**
 * Fetches deceased records (including causeOfDeath directly from PostgreSQL)
 * and computes comprehensive mortality & yearly trend analytics.
 */
export async function getMortalityAnalytics(params?: {
  includeArchived?: boolean;
  yearStart?: number | null;
  yearEnd?: number | null;
  sectionBlock?: string | null;
}): Promise<{ success: boolean; data?: MortalityAnalyticsResult; error?: string }> {
  try {
    await requireAdmin();

    const includeArchived = Boolean(params?.includeArchived);
    const rows: RawAnalyticsDeceasedRow[] = includeArchived
      ? await prisma.$queryRaw<RawAnalyticsDeceasedRow[]>`
          SELECT
            id,
            "REF_NO",
            "NAME_OF_DECEASED",
            "DATE_OF_BIRTH",
            "DATE_OF_DEATH",
            "burialDate",
            "YEAR",
            "ageAtDeath",
            "gender",
            "sectionBlock",
            "graveLocation",
            "causeOfDeath",
            "isArchived"
          FROM deceased_records
          ORDER BY "DATE_OF_DEATH" DESC NULLS LAST, "YEAR" DESC NULLS LAST, "NAME_OF_DECEASED" ASC
        `
      : await prisma.$queryRaw<RawAnalyticsDeceasedRow[]>`
          SELECT
            id,
            "REF_NO",
            "NAME_OF_DECEASED",
            "DATE_OF_BIRTH",
            "DATE_OF_DEATH",
            "burialDate",
            "YEAR",
            "ageAtDeath",
            "gender",
            "sectionBlock",
            "graveLocation",
            "causeOfDeath",
            "isArchived"
          FROM deceased_records
          WHERE "isArchived" IS NOT TRUE
          ORDER BY "DATE_OF_DEATH" DESC NULLS LAST, "YEAR" DESC NULLS LAST, "NAME_OF_DECEASED" ASC
        `;

    const inputs: AnalyticsDeceasedInput[] = rows.map((r) => ({
      id: r.id,
      REF_NO: r.REF_NO,
      NAME_OF_DECEASED: r.NAME_OF_DECEASED,
      DATE_OF_BIRTH: r.DATE_OF_BIRTH ? new Date(r.DATE_OF_BIRTH).toISOString() : null,
      DATE_OF_DEATH: r.DATE_OF_DEATH ? new Date(r.DATE_OF_DEATH).toISOString() : null,
      burialDate: r.burialDate ? new Date(r.burialDate).toISOString() : null,
      YEAR: r.YEAR,
      ageAtDeath: r.ageAtDeath,
      gender: r.gender,
      sectionBlock: r.sectionBlock,
      graveLocation: r.graveLocation,
      causeOfDeath: r.causeOfDeath,
      isArchived: Boolean(r.isArchived),
    }));

    const data = computeMortalityAnalytics(inputs, {
      yearStart: params?.yearStart ?? null,
      yearEnd: params?.yearEnd ?? null,
      sectionBlock: params?.sectionBlock ?? null,
    });

    return { success: true, data };
  } catch (error: any) {
    console.error('Error computing mortality analytics:', error);
    return { success: false, error: error?.message || 'Failed to compute analytics.' };
  }
}

/**
 * Centralized server action powering the unified Admin Dashboard.
 * Queries live PostgreSQL records once without double-counting any deceased person,
 * grave plot, payor, or payment transaction.
 */
export async function getCemeteryOverviewAnalytics(params?: {
  includeArchived?: boolean;
  yearStart?: number | null;
  yearEnd?: number | null;
  sectionBlock?: string | null;
  bypassCache?: boolean;
}): Promise<{ success: boolean; data?: CemeteryOverviewAnalyticsResult; error?: string }> {
  try {
    await requireAdmin();

    const includeArchived = Boolean(params?.includeArchived);
    if (params?.bypassCache) {
      invalidateServerCache('overview');
    }

    // Cache the heavy 5.4MB grave-map occupancy summary separately for 5 minutes (invalidated only when grave-map is edited)
    const mapOccupancy = await getOrSetServerCache<CemeteryOccupancyAnalytics | null>(
      'overview:map-occupancy',
      300_000,
      ['grave-map'],
      async () => {
        const mapState = await prisma.cemeteryMapState.findUnique({
          where: { cemetery: CEMETERY_MAP_KEY },
          select: { draftData: true, updatedAt: true },
        });
        const normalizedMaps = mapState ? normalizeLegacyCemeteryLandmarks(mapState.draftData) : null;
        if (!normalizedMaps || !isCemeteryMaps(normalizedMaps) || normalizedMaps.length === 0) {
          return null;
        }
        let totalPlots = 0;
        let occupied = 0;
        let available = 0;
        let reserved = 0;
        let maintenance = 0;
        const seenPlotKeys = new Set<string>();
        const breakdown: MapOccupancyBreakdown[] = [];

        for (const map of normalizedMaps) {
          let mapTotal = 0;
          let mapOcc = 0;
          let mapAvail = 0;
          let mapRes = 0;
          let mapMaint = 0;

          for (const plot of map.plots || []) {
            const uniqueKey = `${map.id}::${plot.id}`;
            if (seenPlotKeys.has(uniqueKey)) continue;
            seenPlotKeys.add(uniqueKey);

            mapTotal++;
            totalPlots++;

            const hasPeople = (plot.people?.length ?? 0) > 0;
            if (hasPeople || plot.status === 'occupied') {
              mapOcc++;
              occupied++;
            } else if (plot.status === 'reserved') {
              mapRes++;
              reserved++;
            } else if (plot.status === 'maintenance') {
              mapMaint++;
              maintenance++;
            } else {
              mapAvail++;
              available++;
            }
          }

          if (mapTotal > 0) {
            breakdown.push({
              id: map.id,
              name: map.name || 'Unnamed Cemetery Map',
              total: mapTotal,
              occupied: mapOcc,
              available: mapAvail,
              reserved: mapRes,
              maintenance: mapMaint,
              occupancyPct: round1((mapOcc / mapTotal) * 100),
            });
          }
        }

        if (totalPlots <= 0) return null;
        return {
          source: 'map',
          hasTotalCapacity: true,
          totalCapacity: totalPlots,
          occupiedLots: occupied,
          availableLots: available,
          reservedLots: reserved,
          maintenanceLots: maintenance,
          occupancyPct: round1((occupied / totalPlots) * 100),
          mapUpdatedAt: mapState?.updatedAt ? mapState.updatedAt.toISOString() : null,
          breakdown: breakdown.sort((a, b) => b.total - a.total),
        };
      }
    );

    // Cache the PostgreSQL base snapshot so year/section filter switches & repeat visits are instant
    const baseSnapshot = await getOrSetServerCache(
      `overview:base:${includeArchived ? 'with-arch' : 'active'}`,
      60_000,
      ['overview', 'deceased', 'payments', 'payors', 'inquiries', 'grave-map'],
      async () => {
        const [
          activeDeceased,
          archivedDeceasedForAnalytics,
          countsRow,
          recentAuditLogs,
          recentInquiries,
        ] = await Promise.all([
          prisma.deceasedRecord.findMany({
            where: { NOT: { isArchived: true } },
            select: {
              id: true,
              REF_NO: true,
              NAME_OF_DECEASED: true,
              PAYORS_NAME: true,
              DATE_OF_BIRTH: true,
              DATE_OF_DEATH: true,
              burialDate: true,
              YEAR: true,
              ageAtDeath: true,
              gender: true,
              sectionBlock: true,
              lotNumber: true,
              graveLocation: true,
              graveStatus: true,
              causeOfDeath: true,
              payorId: true,
              annualRentalRate: true,
              lastPaymentYear: true,
              TOTAL_DUE: true,
              PAID: true,
              BALANCE: true,
              createdAt: true,
              payments: {
                where: { NOT: { isArchived: true } },
                select: {
                  id: true,
                  REF_NO: true,
                  OR_NO: true,
                  PAID: true,
                  DATE_PAID: true,
                  METHOD: true,
                  REMARKS: true,
                  YEAR: true,
                  yearCoveredStart: true,
                  yearCoveredEnd: true,
                  paymentType: true,
                  isPlaceholder: true,
                  createdAt: true,
                },
                orderBy: { createdAt: 'desc' },
              },
            },
          }),
          includeArchived
            ? prisma.deceasedRecord.findMany({
                where: { isArchived: true },
                select: {
                  id: true,
                  REF_NO: true,
                  NAME_OF_DECEASED: true,
                  DATE_OF_BIRTH: true,
                  DATE_OF_DEATH: true,
                  burialDate: true,
                  YEAR: true,
                  ageAtDeath: true,
                  gender: true,
                  sectionBlock: true,
                  graveLocation: true,
                  causeOfDeath: true,
                  isArchived: true,
                },
              })
            : Promise.resolve([]),
          // Single SQL round-trip for all 3 scalar counts instead of 3 separate queries
          prisma.$queryRaw<
            Array<{
              totalPayors: bigint;
              recordedPaymentsCount: bigint;
              pendingInquiriesCount: bigint;
            }>
          >`
            SELECT
              (SELECT COUNT(*) FROM "payors") AS "totalPayors",
              (
                SELECT COUNT(*)
                FROM "payment_records" p
                LEFT JOIN "deceased_records" d ON d."id" = p."deceasedRecordId"
                WHERE p."isArchived" IS NOT TRUE
                  AND p."isPlaceholder" = false
                  AND p."PAID" > 0
                  AND (p."paymentType" IS NULL OR p."paymentType" <> 'BALANCE_RESET')
                  AND (d."id" IS NULL OR d."isArchived" IS NOT TRUE)
              ) AS "recordedPaymentsCount",
              (SELECT COUNT(*) FROM "inquiries" WHERE "STATUS" IN ('Pending', 'PENDING', 'pending')) AS "pendingInquiriesCount"
          `,
          prisma.adminAuditLog
            .findMany({
              take: 6,
              orderBy: { createdAt: 'desc' },
              select: {
                id: true,
                activity: true,
                category: true,
                admin: true,
                createdAt: true,
              },
            })
            .catch(() => []),
          prisma.inquiries
            .findMany({
              take: 4,
              orderBy: { createdAt: 'desc' },
              select: {
                id: true,
                APP_ID: true,
                FAMILY_NAME: true,
                DECEASED: true,
                STATUS: true,
                createdAt: true,
              },
            })
            .catch(() => []),
        ]);

        const totalPayors = Number(countsRow[0]?.totalPayors ?? 0);
        const recordedPaymentsCount = Number(countsRow[0]?.recordedPaymentsCount ?? 0);
        const pendingInquiriesCount = Number(countsRow[0]?.pendingInquiriesCount ?? 0);

        // 1. Base mortality inputs (deduplicated by deceased record ID)
        const mortalityInputsMap = new Map<string, AnalyticsDeceasedInput>();
        for (const r of activeDeceased) {
          mortalityInputsMap.set(r.id, {
            id: r.id,
            REF_NO: r.REF_NO,
            NAME_OF_DECEASED: r.NAME_OF_DECEASED,
            DATE_OF_BIRTH: r.DATE_OF_BIRTH ? r.DATE_OF_BIRTH.toISOString() : null,
            DATE_OF_DEATH: r.DATE_OF_DEATH ? r.DATE_OF_DEATH.toISOString() : null,
            burialDate: r.burialDate ? r.burialDate.toISOString() : null,
            YEAR: r.YEAR,
            ageAtDeath: r.ageAtDeath,
            gender: r.gender,
            sectionBlock: r.sectionBlock,
            graveLocation: r.graveLocation,
            causeOfDeath: r.causeOfDeath,
            isArchived: false,
          });
        }
        if (includeArchived) {
          for (const r of archivedDeceasedForAnalytics) {
            if (!mortalityInputsMap.has(r.id)) {
              mortalityInputsMap.set(r.id, {
                id: r.id,
                REF_NO: r.REF_NO,
                NAME_OF_DECEASED: r.NAME_OF_DECEASED,
                DATE_OF_BIRTH: r.DATE_OF_BIRTH ? r.DATE_OF_BIRTH.toISOString() : null,
                DATE_OF_DEATH: r.DATE_OF_DEATH ? r.DATE_OF_DEATH.toISOString() : null,
                burialDate: r.burialDate ? r.burialDate.toISOString() : null,
                YEAR: r.YEAR,
                ageAtDeath: r.ageAtDeath,
                gender: r.gender,
                sectionBlock: r.sectionBlock,
                graveLocation: r.graveLocation,
                causeOfDeath: r.causeOfDeath,
                isArchived: true,
              });
            }
          }
        }
        const mortalityInputs = Array.from(mortalityInputsMap.values());

        // 2. Payment & Rental Overview (deduplicated per active deceased record & per payor ID)
        let assignedDeceasedCount = 0;
        let unassignedDeceasedCount = 0;
        let totalAmountCollected = 0;
        let totalOutstandingBalance = 0;
        let paidRecordsCount = 0;
        let partialRecordsCount = 0;
        let unpaidRecordsCount = 0;
        let totalUnpaidYears = 0;
        const unpaidPayorIds = new Set<string>();

        for (const d of activeDeceased) {
          if (d.payorId) assignedDeceasedCount++;
          else unassignedDeceasedCount++;

          const timeline = buildDeceasedRentalTimeline(d, d.payments || []);
          const s = timeline.summary;

          totalAmountCollected += s.totalAmountPaid;
          totalOutstandingBalance += s.totalOutstandingBalance;
          totalUnpaidYears += s.unsettledYearsCount;

          if (s.overallStatus === 'Paid') {
            paidRecordsCount++;
          } else if (s.overallStatus === 'Partially Paid') {
            partialRecordsCount++;
          } else {
            unpaidRecordsCount++;
          }

          const hasUnpaidBalance =
            s.totalOutstandingBalance > 0.005 || s.overallStatus !== 'Paid';

          if (hasUnpaidBalance && d.payorId) {
            unpaidPayorIds.add(d.payorId);
          }
        }

        totalAmountCollected = Math.round(totalAmountCollected * 100) / 100;
        totalOutstandingBalance = Math.round(totalOutstandingBalance * 100) / 100;
        const overdueRecordsCount = partialRecordsCount + unpaidRecordsCount;

        // 3. Cemetery Occupancy Analytics (prefer cached CemeteryMapState summary; fallback to unique active grave records)
        let occupancy: CemeteryOccupancyAnalytics = mapOccupancy ?? {
          source: 'records',
          hasTotalCapacity: false,
          totalCapacity: 0,
          occupiedLots: 0,
          availableLots: 0,
          reservedLots: 0,
          maintenanceLots: 0,
          occupancyPct: 0,
          mapUpdatedAt: null,
          breakdown: [],
        };

        // Fallback if no map plots exist yet: derive deduplicated lot occupancy from active deceased records
        if (!occupancy.hasTotalCapacity) {
          const lotStatusByKey = new Map<string, { section: string; status: 'occupied' | 'reserved' | 'available' }>();
          for (const d of activeDeceased) {
            const key = (d.graveLocation || d.lotNumber || d.id).trim().toLowerCase();
            const section = d.sectionBlock?.trim() || 'Unassigned Section';
            const rawStatus = (d.graveStatus || 'Occupied').trim().toLowerCase();
            const status: 'occupied' | 'reserved' | 'available' =
              rawStatus === 'reserved' ? 'reserved' : rawStatus === 'available' ? 'available' : 'occupied';

            const prev = lotStatusByKey.get(key);
            if (!prev || status === 'occupied') {
              lotStatusByKey.set(key, { section, status });
            }
          }

          let occupied = 0;
          let reserved = 0;
          let available = 0;
          const bySection = new Map<string, { total: number; occupied: number; available: number; reserved: number }>();

          for (const entry of lotStatusByKey.values()) {
            if (!bySection.has(entry.section)) {
              bySection.set(entry.section, { total: 0, occupied: 0, available: 0, reserved: 0 });
            }
            const sec = bySection.get(entry.section)!;
            sec.total++;
            if (entry.status === 'occupied') {
              occupied++;
              sec.occupied++;
            } else if (entry.status === 'reserved') {
              reserved++;
              sec.reserved++;
            } else {
              available++;
              sec.available++;
            }
          }

          const totalTracked = occupied + reserved + available;
          occupancy = {
            source: 'records',
            hasTotalCapacity: false,
            totalCapacity: totalTracked,
            occupiedLots: occupied,
            availableLots: available,
            reservedLots: reserved,
            maintenanceLots: 0,
            occupancyPct: totalTracked > 0 ? round1((occupied / totalTracked) * 100) : 0,
            mapUpdatedAt: null,
            breakdown: Array.from(bySection.entries())
              .map(([name, info]) => ({
                id: name,
                name,
                total: info.total,
                occupied: info.occupied,
                available: info.available,
                reserved: info.reserved,
                maintenance: 0,
                occupancyPct: info.total > 0 ? round1((info.occupied / info.total) * 100) : 0,
              }))
              .sort((a, b) => b.total - a.total),
          };
        }

        // Build unified chronological recent activities from live database records
        const activityPool: Array<RecentActivityItem & { _ts: number }> = [];

        for (const rec of activeDeceased
          .slice()
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
          .slice(0, 4)) {
          const ts = new Date(rec.createdAt).getTime();
          activityPool.push({
            id: `dec-${rec.id}`,
            title: rec.NAME_OF_DECEASED?.trim() || 'Incomplete Deceased Record',
            detail: rec.graveLocation
              ? `Deceased record · ${rec.graveLocation}`
              : `Deceased record · ${rec.REF_NO}`,
            category: 'record',
            timestamp: new Date(rec.createdAt).toISOString(),
            href: '/admin/deceased-information',
            _ts: ts,
          });
        }

        const recentRealPayments = activeDeceased
          .flatMap((rec) =>
            (rec.payments || [])
              .filter(
                (p) =>
                  !p.isPlaceholder &&
                  p.paymentType !== 'BALANCE_RESET' &&
                  (Number(p.PAID) || 0) > 0
              )
              .map((p) => ({
                id: p.id,
                amount: Number(p.PAID) || 0,
                deceased: rec.NAME_OF_DECEASED?.trim() || rec.REF_NO,
                payor: rec.PAYORS_NAME?.trim() || '',
                orNo: p.OR_NO || p.REF_NO,
                createdAt: p.createdAt,
              }))
          )
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
          .slice(0, 4);

        for (const pay of recentRealPayments) {
          const ts = new Date(pay.createdAt).getTime();
          activityPool.push({
            id: `pay-${pay.id}`,
            title: `₱${pay.amount.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} payment recorded`,
            detail: `${pay.payor ? `${pay.payor} · ` : ''}${pay.deceased}${pay.orNo ? ` (${pay.orNo})` : ''}`,
            category: 'payment',
            timestamp: new Date(pay.createdAt).toISOString(),
            href: '/admin/payment-records',
            _ts: ts,
          });
        }

        for (const inq of recentInquiries) {
          const ts = new Date(inq.createdAt).getTime();
          activityPool.push({
            id: `inq-${inq.id}`,
            title: `Inquiry ${inq.APP_ID} · ${inq.STATUS}`,
            detail: `${inq.FAMILY_NAME}${inq.DECEASED ? ` — ${inq.DECEASED}` : ''}`,
            category: 'inquiry',
            timestamp: new Date(inq.createdAt).toISOString(),
            href: '/admin/inquiries',
            _ts: ts,
          });
        }

        for (const log of recentAuditLogs) {
          const ts = new Date(log.createdAt).getTime();
          activityPool.push({
            id: `log-${log.id}`,
            title: log.activity,
            detail: `${log.admin} · ${log.category.replace(/_/g, ' ').toLowerCase()}`,
            category: 'admin',
            timestamp: new Date(log.createdAt).toISOString(),
            href: '/admin/settings',
            _ts: ts,
          });
        }

        const recentActivities: RecentActivityItem[] = activityPool
          .sort((a, b) => b._ts - a._ts)
          .slice(0, 6)
          .map((item) => ({
            id: item.id,
            title: item.title,
            detail: item.detail,
            category: item.category,
            timestamp: item.timestamp,
            href: item.href,
          }));

        return {
          mortalityInputs,
          summaryCards: {
            totalDeceasedRecords: activeDeceased.length,
            occupiedLots: occupancy.occupiedLots,
            availableLots: occupancy.availableLots,
            reservedLots: occupancy.reservedLots,
            totalCapacity: occupancy.totalCapacity,
            hasTotalCapacity: occupancy.hasTotalCapacity,
            totalPayors,
            pendingInquiriesCount,
            unpaidRentalRecordsCount: overdueRecordsCount,
          },
          occupancy,
          payments: {
            totalPaymentsRecorded: recordedPaymentsCount,
            totalAmountCollected,
            totalOutstandingBalance,
            totalPayors,
            payorsWithUnpaidCount: unpaidPayorIds.size,
            overdueRecordsCount,
            unpaidRentalRecordsCount: overdueRecordsCount,
            totalUnpaidYears,
            paidRecordsCount,
            partialRecordsCount,
            unpaidRecordsCount,
            assignedDeceasedCount,
            unassignedDeceasedCount,
          },
          recentActivities,
        };
      }
    );

    const [mortality, dueNotifications] = await Promise.all([
      Promise.resolve(
        computeMortalityAnalytics(baseSnapshot.mortalityInputs, {
          yearStart: params?.yearStart ?? null,
          yearEnd: params?.yearEnd ?? null,
          sectionBlock: params?.sectionBlock ?? null,
        })
      ),
      getActiveDueDateNotifications({ forceSync: Boolean(params?.bypassCache) }).catch(() => ({
        manilaDate: '',
        upcoming: [] as PersistedDueNotificationItem[],
        overdue: [] as PersistedDueNotificationItem[],
        unreadUpcomingCount: 0,
        unreadOverdueCount: 0,
      })),
    ]);

    return {
      success: true,
      data: {
        summaryCards: baseSnapshot.summaryCards,
        mortality: {
          ...mortality,
          records: [], // Omit raw record list from dashboard payload to minimize serialization overhead
        },
        occupancy: baseSnapshot.occupancy,
        payments: baseSnapshot.payments,
        recentRecords: [],
        recentActivities: baseSnapshot.recentActivities,
        upcomingDueNotifications: dueNotifications.upcoming,
        unreadUpcomingDueCount: dueNotifications.unreadUpcomingCount,
        overdueDueCount: dueNotifications.overdue.length,
      },
    };
  } catch (error: any) {
    console.error('Error computing unified cemetery overview analytics:', error);
    return {
      success: false,
      error: error?.message || 'Failed to load dashboard analytics.',
    };
  }
}

/**
 * Updates the Cause of Death for a single deceased record.
 */
export async function updateDeceasedCauseOfDeath(
  deceasedId: string,
  causeOfDeath: string | null
): Promise<{ success: boolean; normalizedCause?: string | null; error?: string }> {
  try {
    await requireAdmin();
    if (!deceasedId || !deceasedId.trim()) {
      throw new Error('Deceased record ID is required.');
    }

    const normalized = normalizeCauseOfDeath(causeOfDeath);
    await prisma.$executeRaw`
      UPDATE deceased_records
      SET "causeOfDeath" = ${normalized}, "updatedAt" = NOW()
      WHERE id = ${deceasedId.trim()}
    `;

    invalidateServerCache('overview', 'deceased');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/dashboard');
    return { success: true, normalizedCause: normalized };
  } catch (error: any) {
    console.error('Error updating cause of death:', error);
    return { success: false, error: error?.message || 'Failed to update cause of death.' };
  }
}

/**
 * Bulk-updates Cause of Death values for multiple deceased records in a single transaction.
 */
export async function bulkUpdateCausesOfDeath(
  updates: Array<{ id: string; causeOfDeath: string | null }>
): Promise<{ success: boolean; updatedCount?: number; error?: string }> {
  try {
    await requireAdmin();
    if (!Array.isArray(updates) || updates.length === 0) {
      return { success: true, updatedCount: 0 };
    }

    const validUpdates = updates.filter((u) => u && typeof u.id === 'string' && u.id.trim().length > 0);
    await prisma.$transaction(async (tx) => {
      for (const item of validUpdates) {
        const normalized = normalizeCauseOfDeath(item.causeOfDeath);
        await tx.$executeRaw`
          UPDATE deceased_records
          SET "causeOfDeath" = ${normalized}, "updatedAt" = NOW()
          WHERE id = ${item.id.trim()}
        `;
      }
    });

    invalidateServerCache('overview', 'deceased');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/dashboard');
    return { success: true, updatedCount: validUpdates.length };
  } catch (error: any) {
    console.error('Error bulk updating causes of death:', error);
    return { success: false, error: error?.message || 'Failed to save cause of death updates.' };
  }
}
