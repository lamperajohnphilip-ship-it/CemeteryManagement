'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import styles from './page.module.css';
import {
  getCemeteryOverviewAnalytics,
  type CemeteryOverviewAnalyticsResult,
  type RecentActivityItem,
} from '../../../actions/analytics';
import {
  markDueNotificationRead,
  markAllDueNotificationsRead,
} from '../../../actions/due-notifications';
import type { PersistedDueNotificationItem } from '../../../../lib/due-date-notifications';
import type { YearlyDeathItem } from '../../../../lib/mortality-analytics';
import {
  getAdminClientCache,
  invalidateAdminClientCache,
  setAdminClientCache,
} from '../../../../lib/admin-client-cache';
import {
  DeceasedIcon,
  PlotOccupiedIcon,
  PlotAvailableIcon,
  InquiriesIcon,
  CoinStackIcon,
  ReceiptIcon,
  HistoryClockIcon,
} from '../../../../components/AdminIcons';

type YearPreset = 'all' | '5y' | '10y';

interface OccupancySlice {
  key: string;
  label: string;
  count: number;
  pct: number;
  color: string;
}

function formatPhp(amount: number): string {
  return `₱${(Number(amount) || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function formatActivityTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60_000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const ACTIVITY_META: Record<
  RecentActivityItem['category'],
  { label: string; tone: 'emerald' | 'brass' | 'info' | 'neutral' }
> = {
  record: { label: 'Record', tone: 'emerald' },
  payment: { label: 'Payment', tone: 'brass' },
  inquiry: { label: 'Inquiry', tone: 'info' },
  admin: { label: 'Admin', tone: 'neutral' },
};

export default function AdminDashboardPage() {
  const initialCacheKey = 'overview:all:ALL';
  const initialCached = getAdminClientCache<CemeteryOverviewAnalyticsResult>(initialCacheKey, 120_000);
  const [data, setData] = useState<CemeteryOverviewAnalyticsResult | null>(
    initialCached?.data ?? null
  );
  const [loading, setLoading] = useState(!initialCached);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Deceased Records by Year filters
  const [yearPreset, setYearPreset] = useState<YearPreset>('all');
  const [yearStart, setYearStart] = useState<number | null>(null);
  const [yearEnd, setYearEnd] = useState<number | null>(null);
  const [sectionFilter, setSectionFilter] = useState<string>('ALL');

  // Interactive chart hover states
  const [hoveredYear, setHoveredYear] = useState<YearlyDeathItem | null>(null);
  const [hoveredOccupancy, setHoveredOccupancy] = useState<OccupancySlice | null>(null);

  const todayDisplay = useMemo(
    () =>
      new Date().toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }),
    []
  );

  const loadData = async (opts?: {
    yStart?: number | null;
    yEnd?: number | null;
    sec?: string;
    preset?: YearPreset;
    force?: boolean;
  }) => {
    const targetStart = opts?.yStart !== undefined ? opts.yStart : yearStart;
    const targetEnd = opts?.yEnd !== undefined ? opts.yEnd : yearEnd;
    const targetSec = opts?.sec ?? sectionFilter;
    const targetPreset = opts?.preset ?? yearPreset;
    const cacheKey = `overview:${targetPreset}:${targetSec}`;

    if (opts?.force) {
      invalidateAdminClientCache('overview:*');
    }

    const cached = !opts?.force
      ? getAdminClientCache<CemeteryOverviewAnalyticsResult>(cacheKey, 120_000)
      : null;

    if (cached) {
      setData(cached.data);
      setLoading(false);
      if (!cached.isStale) return;
    } else {
      setLoading(true);
    }

    setErrorMsg(null);
    try {
      const res = await getCemeteryOverviewAnalytics({
        includeArchived: false,
        yearStart: targetStart,
        yearEnd: targetEnd,
        sectionBlock: targetSec === 'ALL' ? null : targetSec,
        bypassCache: Boolean(opts?.force),
      });
      if (res.success && res.data) {
        setData(res.data);
        setAdminClientCache(cacheKey, res.data);
      } else {
        setErrorMsg(res.error || 'Unable to load dashboard data.');
      }
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  const loadDataRef = useRef(loadData);
  loadDataRef.current = loadData;

  useEffect(() => {
    loadDataRef.current();
    const handleDeceasedUpdated = () => {
      loadDataRef.current({ force: true });
    };
    window.addEventListener('eternalrest:deceased-updated', handleDeceasedUpdated);
    return () => {
      window.removeEventListener('eternalrest:deceased-updated', handleDeceasedUpdated);
    };
  }, []);

  const applyYearPreset = (preset: YearPreset) => {
    setYearPreset(preset);
    const currY = new Date().getFullYear();
    let nextStart: number | null = null;
    let nextEnd: number | null = null;

    if (preset === '5y') {
      nextStart = currY - 4;
      nextEnd = currY;
    } else if (preset === '10y') {
      nextStart = currY - 9;
      nextEnd = currY;
    }

    setYearStart(nextStart);
    setYearEnd(nextEnd);
    loadData({ yStart: nextStart, yEnd: nextEnd, preset });
  };

  const handleSectionChange = (sec: string) => {
    setSectionFilter(sec);
    loadData({ sec });
  };

  const mortality = data?.mortality ?? null;
  const occupancy = data?.occupancy ?? null;
  const payments = data?.payments ?? null;
  const summaryCards = data?.summaryCards ?? null;
  const recentActivities = data?.recentActivities ?? [];

  const [dueNotifs, setDueNotifs] = useState<PersistedDueNotificationItem[]>(
    data?.upcomingDueNotifications ?? []
  );
  const [markingReadId, setMarkingReadId] = useState<string | null>(null);
  const [markingAllRead, setMarkingAllRead] = useState(false);

  useEffect(() => {
    if (data?.upcomingDueNotifications) {
      setDueNotifs(data.upcomingDueNotifications);
    }
  }, [data?.upcomingDueNotifications]);

  const unreadUpcomingCount = useMemo(
    () => dueNotifs.filter((n) => !n.isRead).length,
    [dueNotifs]
  );
  const overdueDueCount = data?.overdueDueCount ?? 0;

  const handleMarkDueRead = async (id: string) => {
    setMarkingReadId(id);
    setDueNotifs((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    try {
      await markDueNotificationRead(id);
      invalidateAdminClientCache('overview:*');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('eternalrest:notifications-refresh'));
      }
    } finally {
      setMarkingReadId(null);
    }
  };

  const handleMarkAllDueRead = async () => {
    if (unreadUpcomingCount === 0 || markingAllRead) return;
    setMarkingAllRead(true);
    setDueNotifs((prev) => prev.map((n) => ({ ...n, isRead: true })));
    try {
      await markAllDueNotificationsRead();
      invalidateAdminClientCache('overview:*');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('eternalrest:notifications-refresh'));
      }
    } finally {
      setMarkingAllRead(false);
    }
  };

  // Rental Payment Standing
  const paymentStanding = useMemo(() => {
    const paid = payments?.paidRecordsCount ?? 0;
    const partial = payments?.partialRecordsCount ?? 0;
    const unpaid = payments?.unpaidRecordsCount ?? 0;
    const total = paid + partial + unpaid;
    const safeTotal = Math.max(1, total);
    return {
      total,
      paid,
      partial,
      unpaid,
      paidPct: total > 0 ? Math.round((paid / safeTotal) * 100) : 0,
      partialPct: total > 0 ? Math.round((partial / safeTotal) * 100) : 0,
      unpaidPct: total > 0 ? Math.round((unpaid / safeTotal) * 100) : 0,
    };
  }, [payments]);

  // Occupancy Donut Chart Geometry
  const occupancySlices = useMemo<OccupancySlice[]>(() => {
    if (!occupancy || occupancy.totalCapacity <= 0) return [];
    const total = occupancy.totalCapacity;
    const raw: OccupancySlice[] = [
      {
        key: 'occupied',
        label: 'Occupied',
        count: occupancy.occupiedLots,
        pct: Math.round((occupancy.occupiedLots / total) * 1000) / 10,
        color: 'var(--primary)',
      },
      {
        key: 'available',
        label: 'Available',
        count: occupancy.availableLots,
        pct: Math.round((occupancy.availableLots / total) * 1000) / 10,
        color: 'var(--primary-secondary)',
      },
    ];

    if (occupancy.reservedLots > 0) {
      raw.push({
        key: 'reserved',
        label: 'Reserved',
        count: occupancy.reservedLots,
        pct: Math.round((occupancy.reservedLots / total) * 1000) / 10,
        color: 'var(--brass)',
      });
    }

    if (occupancy.maintenanceLots > 0) {
      raw.push({
        key: 'maintenance',
        label: 'Maintenance',
        count: occupancy.maintenanceLots,
        pct: Math.round((occupancy.maintenanceLots / total) * 1000) / 10,
        color: 'var(--text-tertiary)',
      });
    }

    return raw;
  }, [occupancy]);

  const donutRadius = 68;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const occupancyDonutSegments = useMemo(() => {
    const total = occupancy?.totalCapacity ?? 0;
    if (total <= 0) return [];
    let cumulative = 0;
    return occupancySlices
      .filter((s) => s.count > 0)
      .map((slice) => {
        const frac = slice.count / total;
        const dash = frac * donutCircumference;
        const offset = -cumulative * donutCircumference;
        cumulative += frac;
        return { slice, dash, offset };
      });
  }, [occupancy, occupancySlices, donutCircumference]);

  // Deceased Records by Year Bar Chart SVG Geometry
  const yearlyTrends = mortality?.yearlyTrends ?? [];
  const maxYearlyCount = Math.max(1, ...yearlyTrends.map((y) => y.count));
  const niceMaxY = (() => {
    if (maxYearlyCount <= 5) return 5;
    if (maxYearlyCount <= 10) return 10;
    const step = maxYearlyCount <= 25 ? 5 : maxYearlyCount <= 60 ? 10 : 20;
    return Math.ceil(maxYearlyCount / step) * step;
  })();
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(niceMaxY * f));

  const svgWidth = Math.max(480, yearlyTrends.length * 52 + 64);
  const svgHeight = 256;
  const padLeft = 38;
  const padRight = 18;
  const padTop = 30;
  const padBottom = 34;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const yearPoints = yearlyTrends.map((item, idx) => {
    const slotW = plotW / Math.max(1, yearlyTrends.length);
    const cx = padLeft + slotW * idx + slotW / 2;
    const barW = Math.min(34, Math.max(16, slotW * 0.54));
    const barH = (item.count / niceMaxY) * plotH;
    const y = padTop + plotH - barH;
    return { item, cx, barW, barH, y };
  });

  // Prevent crowded X-axis labels when there are many years
  const xLabelStride = yearlyTrends.length > 16 ? 2 : 1;

  return (
    <div className={styles.dashboardWrap}>
      {/* ================================================================
          1. DASHBOARD HEADER
         ================================================================ */}
      <header className={styles.pageHeader}>
        <div className={styles.headerText}>
          <h2>Dashboard</h2>
        </div>
        <div className={styles.headerActions}>
          <span className={styles.datePill}>{todayDisplay}</span>
          <button
            type="button"
            className={styles.refreshBtn}
            disabled={loading}
            onClick={() => loadData({ force: true })}
          >
            {loading ? 'Refreshing…' : '↻ Refresh'}
          </button>
        </div>
      </header>

      {errorMsg && (
        <div className={styles.alertBanner} role="alert">
          <span>{errorMsg}</span>
          <button type="button" className={styles.alertRetryBtn} onClick={() => loadData({ force: true })}>
            Retry
          </button>
        </div>
      )}

      {/* ================================================================
          2. SUMMARY CARDS (Balanced 6-Card Grid — Exclusive to Dashboard)
         ================================================================ */}
      <section aria-label="Cemetery Summary Statistics">
        <div className={styles.kpiGrid}>
          <Link href="/admin/deceased-information" className={styles.kpiCard}>
            <div className={styles.kpiTop}>
              <span className={styles.kpiLabel}>Total Deceased</span>
              <span className={`${styles.kpiIcon} ${styles.iconEmerald}`}>
                <DeceasedIcon size={18} />
              </span>
            </div>
            <div className={styles.kpiValue}>
              {loading && !summaryCards ? '…' : (summaryCards?.totalDeceasedRecords ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiMeta}>
              {payments
                ? `${payments.totalPayors.toLocaleString()} registered payors`
                : 'Active burial records'}
            </div>
          </Link>

          <Link href="/admin/grave-mapping" className={styles.kpiCard}>
            <div className={styles.kpiTop}>
              <span className={styles.kpiLabel}>Occupied Graves</span>
              <span className={`${styles.kpiIcon} ${styles.iconEmerald}`}>
                <PlotOccupiedIcon size={18} />
              </span>
            </div>
            <div className={styles.kpiValue}>
              {loading && !summaryCards ? '…' : (summaryCards?.occupiedLots ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiMeta}>
              {occupancy
                ? occupancy.hasTotalCapacity
                  ? `${occupancy.occupancyPct}% of mapped capacity`
                  : 'Active occupied lots'
                : 'Occupied cemetery plots'}
            </div>
          </Link>

          <Link href="/admin/grave-mapping" className={styles.kpiCard}>
            <div className={styles.kpiTop}>
              <span className={styles.kpiLabel}>Available Graves</span>
              <span className={`${styles.kpiIcon} ${styles.iconSoft}`}>
                <PlotAvailableIcon size={18} />
              </span>
            </div>
            <div className={styles.kpiValue}>
              {loading && !summaryCards
                ? '…'
                : occupancy?.hasTotalCapacity || (summaryCards?.availableLots ?? 0) > 0
                  ? (summaryCards?.availableLots ?? 0).toLocaleString()
                  : '0'}
            </div>
            <div className={styles.kpiMeta}>
              {summaryCards && summaryCards.reservedLots > 0
                ? `${summaryCards.reservedLots.toLocaleString()} reserved plots`
                : 'Ready for allocation'}
            </div>
          </Link>

          <Link href="/admin/inquiries" className={styles.kpiCard}>
            <div className={styles.kpiTop}>
              <span className={styles.kpiLabel}>Pending Inquiries</span>
              <span
                className={`${styles.kpiIcon} ${
                  (summaryCards?.pendingInquiriesCount ?? 0) > 0 ? styles.iconAmber : styles.iconSoft
                }`}
              >
                <InquiriesIcon size={18} />
              </span>
            </div>
            <div className={styles.kpiValue}>
              {loading && !summaryCards ? '…' : (summaryCards?.pendingInquiriesCount ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiMeta}>
              {(summaryCards?.pendingInquiriesCount ?? 0) > 0 ? 'Awaiting admin review' : 'All inquiries reviewed'}
            </div>
          </Link>

          <Link href="/admin/payment-records" className={styles.kpiCard}>
            <div className={styles.kpiTop}>
              <span className={styles.kpiLabel}>Unpaid Rentals</span>
              <span
                className={`${styles.kpiIcon} ${
                  (summaryCards?.unpaidRentalRecordsCount ?? 0) > 0 ? styles.iconRose : styles.iconSoft
                }`}
              >
                <CoinStackIcon size={18} />
              </span>
            </div>
            <div
              className={`${styles.kpiValue} ${
                (summaryCards?.unpaidRentalRecordsCount ?? 0) > 0 ? styles.valueRose : ''
              }`}
            >
              {loading && !summaryCards
                ? '…'
                : (summaryCards?.unpaidRentalRecordsCount ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiMeta}>
              {payments
                ? `${formatPhp(payments.totalOutstandingBalance)} outstanding`
                : 'Unpaid & partial accounts'}
            </div>
          </Link>

          <Link href="/admin/payment-records" className={styles.kpiCard}>
            <div className={styles.kpiTop}>
              <span className={styles.kpiLabel}>Recorded Payments</span>
              <span className={`${styles.kpiIcon} ${styles.iconBrass}`}>
                <ReceiptIcon size={18} />
              </span>
            </div>
            <div className={styles.kpiValue}>
              {loading && !payments ? '…' : (payments?.totalPaymentsRecorded ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiMeta}>
              {payments ? `${formatPhp(payments.totalAmountCollected)} collected` : 'Verified payment receipts'}
            </div>
          </Link>
        </div>
      </section>

      {/* ================================================================
          2b. UPCOMING RENTAL PAYMENT NOTIFICATIONS (NEXT 7 DAYS)
         ================================================================ */}
      <section className={styles.dueNotifSection} aria-label="Upcoming Rental Payment Notifications">
        <div className={styles.card}>
          <div className={styles.cardHead}>
            <div className={styles.dueHeadTitleWrap}>
              <h3>Upcoming Rental Payments (Next 7 Days)</h3>
              {unreadUpcomingCount > 0 && (
                <span className={styles.unreadPill}>
                  {unreadUpcomingCount} unread
                </span>
              )}
              {overdueDueCount > 0 && (
                <Link href="/admin/deceased-information?sort=dueDate" className={styles.overdueChipLink}>
                  {overdueDueCount} overdue →
                </Link>
              )}
            </div>
            <div className={styles.dueHeadActions}>
              {unreadUpcomingCount > 0 && (
                <button
                  type="button"
                  className={styles.markAllBtn}
                  disabled={markingAllRead}
                  onClick={handleMarkAllDueRead}
                >
                  {markingAllRead ? 'Marking…' : 'Mark all read'}
                </button>
              )}
              <Link href="/admin/deceased-information?sort=dueDate" className={styles.cardLink}>
                All Due Dates →
              </Link>
            </div>
          </div>

          <div className={styles.cardBody}>
            {loading && !data ? (
              <div className={styles.dueEmptyRow}>Checking upcoming rental due dates…</div>
            ) : dueNotifs.length === 0 ? (
              <div className={styles.dueEmptyRow}>
                <span>No rental payments are due within the next 7 days.</span>
              </div>
            ) : (
              <ul className={styles.dueNotifList}>
                {dueNotifs.map((item) => {
                  const statusTone =
                    item.paymentStatus === 'Due Today'
                      ? styles.dueTagToday
                      : item.paymentStatus === 'Due Soon'
                        ? styles.dueTagSoon
                        : styles.dueTag7Days;
                  return (
                    <li
                      key={item.id}
                      className={`${styles.dueNotifRow} ${!item.isRead ? styles.dueNotifUnread : ''}`}
                    >
                      <div className={styles.dueNotifInfo}>
                        <div className={styles.dueNotifTop}>
                          {!item.isRead && <span className={styles.dueUnreadDot} aria-label="Unread" />}
                          <span className={styles.duePayorName}>{item.payorName}</span>
                          <span className={`${styles.dueTag} ${statusTone}`}>
                            {item.paymentStatus}
                          </span>
                          <span className={styles.dueDaysBadge}>{item.daysRemainingLabel}</span>
                        </div>
                        <div className={styles.dueNotifMeta}>
                          <span>
                            Deceased: <strong>{item.deceasedName}</strong>
                            {item.graveLocation ? ` · ${item.graveLocation}` : ''}
                          </span>
                          <span className={styles.dueMetaSep}>·</span>
                          <span>
                            Due <strong>{item.dueDateDisplay}</strong>
                          </span>
                          <span className={styles.dueMetaSep}>·</span>
                          <span>
                            Amount: <strong>{formatPhp(item.amountDue)}</strong>
                          </span>
                        </div>
                      </div>

                      <div className={styles.dueNotifActions}>
                        {item.payorId && (
                          <Link
                            href={`/admin/sms?payor=${encodeURIComponent(item.payorId)}`}
                            className={styles.dueActionLink}
                            onClick={() => {
                              if (!item.isRead) void handleMarkDueRead(item.id);
                            }}
                          >
                            Payor Details
                          </Link>
                        )}
                        <Link
                          href={`/admin/payment-records?search=${encodeURIComponent(item.deceasedName)}`}
                          className={styles.dueActionLinkPrimary}
                          onClick={() => {
                            if (!item.isRead) void handleMarkDueRead(item.id);
                          }}
                        >
                          Payment Record
                        </Link>
                        {!item.isRead && (
                          <button
                            type="button"
                            className={styles.dueMarkReadBtn}
                            disabled={markingReadId === item.id}
                            onClick={() => handleMarkDueRead(item.id)}
                          >
                            Mark read
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* ================================================================
          3. MAIN ANALYTICS SECTION: Cemetery Occupancy + Deceased by Year
         ================================================================ */}
      <section className={styles.analyticsGrid} aria-label="Cemetery Analytics">
        {/* Chart A: Cemetery Occupancy (Donut Chart) */}
        <div className={styles.card}>
          <div className={styles.cardHead}>
            <div>
              <h3>Cemetery Occupancy</h3>
            </div>
            <Link href="/admin/grave-mapping" className={styles.cardLink}>
              Grave Map →
            </Link>
          </div>

          <div className={styles.cardBody}>
            {loading && !occupancy ? (
              <div className={styles.emptyChart}>Loading occupancy overview…</div>
            ) : !occupancy || occupancy.totalCapacity === 0 ? (
              <div className={styles.emptyChart}>
                <p>No grave plots or occupancy records available yet.</p>
                <Link href="/admin/grave-mapping" className={styles.cardLink}>
                  Configure plots in Grave Mapping →
                </Link>
              </div>
            ) : (
              <div className={styles.occupancyContent}>
                <div className={styles.donutRow}>
                  <div className={styles.donutWrap}>
                    <svg
                      className={styles.donutSvg}
                      viewBox="0 0 180 180"
                      role="img"
                      aria-label="Cemetery occupancy doughnut chart"
                    >
                      <circle
                        cx="90"
                        cy="90"
                        r={donutRadius}
                        fill="none"
                        stroke="var(--border-color)"
                        strokeWidth="20"
                      />
                      {occupancyDonutSegments.map(({ slice, dash, offset }) => {
                        const isHovered = hoveredOccupancy?.key === slice.key;
                        return (
                          <circle
                            key={slice.key}
                            cx="90"
                            cy="90"
                            r={donutRadius}
                            fill="none"
                            stroke={slice.color}
                            strokeWidth={isHovered ? 24 : 20}
                            strokeDasharray={`${Math.max(0, dash - 1.5)} ${donutCircumference}`}
                            strokeDashoffset={offset}
                            className={styles.donutSlice}
                            onMouseEnter={() => setHoveredOccupancy(slice)}
                            onMouseLeave={() => setHoveredOccupancy(null)}
                          />
                        );
                      })}
                    </svg>
                    <div className={styles.donutCenter}>
                      <span className={styles.donutCenterNum}>
                        {hoveredOccupancy ? `${hoveredOccupancy.pct}%` : `${occupancy.occupancyPct}%`}
                      </span>
                      <span className={styles.donutCenterLabel}>
                        {hoveredOccupancy ? hoveredOccupancy.label : 'Occupied'}
                      </span>
                    </div>
                  </div>

                  <div className={styles.donutLegend}>
                    {occupancySlices.map((slice) => (
                      <div
                        key={slice.key}
                        className={`${styles.legendItem} ${
                          hoveredOccupancy?.key === slice.key ? styles.legendItemActive : ''
                        }`}
                        onMouseEnter={() => setHoveredOccupancy(slice)}
                        onMouseLeave={() => setHoveredOccupancy(null)}
                      >
                        <div className={styles.legendLabelWrap}>
                          <span
                            className={styles.legendDot}
                            style={{ background: slice.color }}
                            aria-hidden="true"
                          />
                          <span>{slice.label}</span>
                        </div>
                        <div className={styles.legendValueWrap}>
                          <strong>{slice.count.toLocaleString()}</strong>
                          <span>{slice.pct}%</span>
                        </div>
                      </div>
                    ))}
                    <div className={styles.legendTotal}>
                      <span>{occupancy.hasTotalCapacity ? 'Total Capacity' : 'Tracked Lots'}</span>
                      <strong>{occupancy.totalCapacity.toLocaleString()}</strong>
                    </div>
                  </div>
                </div>

                {occupancy.breakdown.length > 0 && (
                  <div className={styles.sectionList}>
                    {occupancy.breakdown.slice(0, 4).map((area) => (
                      <div key={area.id} className={styles.sectionRow}>
                        <div className={styles.sectionRowMeta}>
                          <span className={styles.sectionRowName}>{area.name}</span>
                          <span className={styles.sectionRowNums}>
                            <strong>{area.occupied.toLocaleString()}</strong> /{' '}
                            {area.total.toLocaleString()} ({area.occupancyPct}%)
                          </span>
                        </div>
                        <div className={styles.progressTrack}>
                          <div
                            className={styles.progressFill}
                            style={{
                              width: `${Math.max(area.occupancyPct > 0 ? 3 : 0, area.occupancyPct)}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Chart B: Deceased Records by Year (Bar Chart) */}
        <div className={styles.card}>
          <div className={styles.cardHead}>
            <div>
              <h3>Deceased Records by Year</h3>
            </div>
            <div className={styles.chartControls}>
              <div className={styles.presetGroup} role="group" aria-label="Year range">
                {(
                  [
                    { key: 'all', label: 'All' },
                    { key: '10y', label: '10Y' },
                    { key: '5y', label: '5Y' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.key}
                    type="button"
                    className={`${styles.presetBtn} ${
                      yearPreset === preset.key ? styles.presetBtnActive : ''
                    }`}
                    onClick={() => applyYearPreset(preset.key)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              {(mortality?.availableSections.length ?? 0) > 0 && (
                <select
                  aria-label="Filter by cemetery section"
                  className={styles.compactSelect}
                  value={sectionFilter}
                  onChange={(e) => handleSectionChange(e.target.value)}
                >
                  <option value="ALL">All Sections</option>
                  {(mortality?.availableSections ?? []).map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className={styles.cardBody}>
            {loading && !mortality ? (
              <div className={styles.emptyChart}>Loading yearly records…</div>
            ) : yearlyTrends.length === 0 ? (
              <div className={styles.emptyChart}>
                <p>No dated deceased records match the selected timeframe.</p>
                {yearPreset !== 'all' || sectionFilter !== 'ALL' ? (
                  <button
                    type="button"
                    className={styles.cardLinkBtn}
                    onClick={() => {
                      setSectionFilter('ALL');
                      setYearPreset('all');
                      setYearStart(null);
                      setYearEnd(null);
                      loadData({ yStart: null, yEnd: null, preset: 'all', sec: 'ALL' });
                    }}
                  >
                    Reset filters
                  </button>
                ) : null}
              </div>
            ) : (
              <>
                <div className={styles.chartScroll}>
                  <svg
                    className={styles.barSvg}
                    viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                    role="img"
                    aria-label="Deceased records registered per year bar chart"
                  >
                    <defs>
                      <linearGradient id="dashBarStd" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--primary-secondary)" />
                        <stop offset="100%" stopColor="var(--primary)" />
                      </linearGradient>
                      <linearGradient id="dashBarPeak" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--brass)" />
                        <stop offset="100%" stopColor="var(--brass-dark)" />
                      </linearGradient>
                    </defs>

                    {yTicks.map((tick) => {
                      const yPos = padTop + plotH - (tick / niceMaxY) * plotH;
                      return (
                        <g key={tick}>
                          <line
                            x1={padLeft}
                            x2={svgWidth - padRight}
                            y1={yPos}
                            y2={yPos}
                            className={styles.gridLine}
                          />
                          <text
                            x={padLeft - 8}
                            y={yPos + 4}
                            textAnchor="end"
                            className={styles.axisLabel}
                          >
                            {tick}
                          </text>
                        </g>
                      );
                    })}

                    {yearPoints.map(({ item, cx, barW, barH, y }, idx) => {
                      const isHovered = hoveredYear?.year === item.year;
                      const showXLabel =
                        idx % xLabelStride === 0 ||
                        idx === yearPoints.length - 1 ||
                        item.isPeakYear ||
                        isHovered;
                      return (
                        <g
                          key={item.year}
                          className={styles.barGroup}
                          onMouseEnter={() => setHoveredYear(item)}
                          onMouseLeave={() => setHoveredYear(null)}
                        >
                          <rect
                            x={cx - barW / 2}
                            y={y}
                            width={barW}
                            height={Math.max(3, barH)}
                            rx={5}
                            fill={item.isPeakYear ? 'url(#dashBarPeak)' : 'url(#dashBarStd)'}
                            opacity={hoveredYear && !isHovered ? 0.55 : 1}
                            className={styles.barRect}
                          />
                          <text
                            x={cx}
                            y={y - 7}
                            textAnchor="middle"
                            className={item.isPeakYear ? styles.barValPeak : styles.barVal}
                          >
                            {item.count}
                          </text>
                          {showXLabel && (
                            <text
                              x={cx}
                              y={svgHeight - 11}
                              textAnchor="middle"
                              className={item.isPeakYear || isHovered ? styles.axisLabelStrong : styles.axisLabel}
                            >
                              {item.year}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                </div>

                <div className={styles.chartFooterStrip}>
                  {hoveredYear ? (
                    <>
                      <span className={styles.footerPrimary}>
                        {hoveredYear.year}
                        {hoveredYear.isPeakYear ? ' · Peak Year' : ''}
                      </span>
                      <div className={styles.footerStats}>
                        <span>
                          Records: <strong>{hoveredYear.count.toLocaleString()}</strong> (
                          {hoveredYear.shareOfTotalPct}%)
                        </span>
                        {hoveredYear.yoyChangePct !== null && (
                          <span>
                            YoY:{' '}
                            <strong
                              className={
                                hoveredYear.yoyChangePct > 0
                                  ? styles.yoyUp
                                  : hoveredYear.yoyChangePct < 0
                                    ? styles.yoyDown
                                    : ''
                              }
                            >
                              {hoveredYear.yoyChangePct >= 0 ? '+' : ''}
                              {hoveredYear.yoyChangePct}% vs {hoveredYear.prevYear}
                            </strong>
                          </span>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <span className={styles.footerPrimary}>
                        {mortality?.summary.yearSpan
                          ? `${mortality.summary.yearSpan.minYear}–${mortality.summary.yearSpan.maxYear} · Avg ${mortality.summary.averageDeathsPerYear}/year`
                          : 'Annual Registration Trend'}
                      </span>
                      <span className={styles.footerHint}>
                        {mortality?.summary.peakYear
                          ? `Peak: ${mortality.summary.peakYear.year} (${mortality.summary.peakYear.count})`
                          : 'Hover any bar for yearly details'}
                      </span>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* ================================================================
          4 & 5. RENTAL PAYMENT OVERVIEW + RECENT ACTIVITIES
         ================================================================ */}
      <section className={styles.bottomGrid} aria-label="Payments and Recent Activities">
        {/* Rental Payment Overview */}
        <div className={styles.card}>
          <div className={styles.cardHead}>
            <div>
              <h3>Rental Payment Overview</h3>
            </div>
            <Link href="/admin/payment-records" className={styles.cardLink}>
              Manage Payments →
            </Link>
          </div>

          <div className={styles.cardBody}>
            {loading && !payments ? (
              <div className={styles.emptyChart}>Loading payment overview…</div>
            ) : paymentStanding.total === 0 ? (
              <div className={styles.emptyChart}>
                <p>No active rental accounts recorded yet.</p>
              </div>
            ) : (
              <div className={styles.paymentWrap}>
                <div className={styles.standingHeader}>
                  <span className={styles.standingTitle}>Account Standing</span>
                  <strong className={styles.standingPct}>{paymentStanding.paidPct}% Paid</strong>
                </div>

                <div className={styles.stackedBar} role="img" aria-label="Paid, partial, and unpaid rental distribution">
                  {paymentStanding.paidPct > 0 && (
                    <div
                      className={styles.segPaid}
                      style={{ width: `${paymentStanding.paidPct}%` }}
                      title={`Paid: ${paymentStanding.paid}`}
                    />
                  )}
                  {paymentStanding.partialPct > 0 && (
                    <div
                      className={styles.segPartial}
                      style={{ width: `${paymentStanding.partialPct}%` }}
                      title={`Partially Paid: ${paymentStanding.partial}`}
                    />
                  )}
                  {paymentStanding.unpaidPct > 0 && (
                    <div
                      className={styles.segUnpaid}
                      style={{ width: `${paymentStanding.unpaidPct}%` }}
                      title={`Unpaid: ${paymentStanding.unpaid}`}
                    />
                  )}
                </div>

                <div className={styles.paymentBreakdownGrid}>
                  <div className={styles.paymentStatBox}>
                    <div className={styles.paymentStatLabel}>
                      <i className={`${styles.dot} ${styles.dotPaid}`} /> Paid
                    </div>
                    <strong className={styles.paymentStatNum}>
                      {paymentStanding.paid.toLocaleString()}
                    </strong>
                    <span className={styles.paymentStatSub}>{paymentStanding.paidPct}% of accounts</span>
                  </div>

                  <div className={styles.paymentStatBox}>
                    <div className={styles.paymentStatLabel}>
                      <i className={`${styles.dot} ${styles.dotPartial}`} /> Partial
                    </div>
                    <strong className={styles.paymentStatNum}>
                      {paymentStanding.partial.toLocaleString()}
                    </strong>
                    <span className={styles.paymentStatSub}>{paymentStanding.partialPct}% of accounts</span>
                  </div>

                  <div className={styles.paymentStatBox}>
                    <div className={styles.paymentStatLabel}>
                      <i className={`${styles.dot} ${styles.dotUnpaid}`} /> Unpaid
                    </div>
                    <strong className={styles.paymentStatNum}>
                      {paymentStanding.unpaid.toLocaleString()}
                    </strong>
                    <span className={styles.paymentStatSub}>{paymentStanding.unpaidPct}% of accounts</span>
                  </div>
                </div>

                <div className={styles.financialFoot}>
                  <div className={styles.financialItem}>
                    <span>Total Collected</span>
                    <strong className={styles.amountGreen}>
                      {formatPhp(payments?.totalAmountCollected ?? 0)}
                    </strong>
                  </div>
                  <div className={styles.financialDivider} />
                  <div className={styles.financialItem}>
                    <span>Outstanding Balance</span>
                    <strong
                      className={
                        (payments?.totalOutstandingBalance ?? 0) > 0 ? styles.amountRose : styles.amountGreen
                      }
                    >
                      {formatPhp(payments?.totalOutstandingBalance ?? 0)}
                    </strong>
                  </div>
                  <div className={styles.financialDivider} />
                  <div className={styles.financialItem}>
                    <span>Payors with Balance</span>
                    <strong>
                      {(payments?.payorsWithUnpaidCount ?? 0).toLocaleString()} /{' '}
                      {(payments?.totalPayors ?? 0).toLocaleString()}
                    </strong>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Recent Activities */}
        <div className={styles.card}>
          <div className={styles.cardHead}>
            <div>
              <h3>Recent Activities</h3>
            </div>
            <span className={styles.headIconMuted}>
              <HistoryClockIcon size={17} />
            </span>
          </div>

          <div className={styles.cardBody}>
            {loading && recentActivities.length === 0 ? (
              <div className={styles.emptyChart}>Loading recent activity…</div>
            ) : recentActivities.length === 0 ? (
              <div className={styles.emptyChart}>
                <p>No recent administrative activities recorded yet.</p>
              </div>
            ) : (
              <ul className={styles.activityList}>
                {recentActivities.map((item) => {
                  const meta = ACTIVITY_META[item.category];
                  return (
                    <li key={item.id}>
                      <Link href={item.href} className={styles.activityRow}>
                        <span
                          className={`${styles.activityBadge} ${
                            meta.tone === 'emerald'
                              ? styles.badgeEmerald
                              : meta.tone === 'brass'
                                ? styles.badgeBrass
                                : meta.tone === 'info'
                                  ? styles.badgeInfo
                                  : styles.badgeNeutral
                          }`}
                        >
                          {meta.label}
                        </span>
                        <div className={styles.activityMain}>
                          <span className={styles.activityTitle}>{item.title}</span>
                          <span className={styles.activityDetail}>{item.detail}</span>
                        </div>
                        <span className={styles.activityTime}>{formatActivityTime(item.timestamp)}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
