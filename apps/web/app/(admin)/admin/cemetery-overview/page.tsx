'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import styles from './page.module.css';
import {
  getCemeteryOverviewAnalytics,
  type CemeteryOverviewAnalyticsResult,
} from '../../../actions/analytics';
import {
  UNSPECIFIED_CAUSE_LABEL,
  type CauseDistributionItem,
  type YearlyDeathItem,
} from '../../../../lib/mortality-analytics';
import {
  getAdminClientCache,
  setAdminClientCache,
} from '../../../../lib/admin-client-cache';

type YearPreset = 'all' | '5y' | '10y';

interface OccupancySlice {
  key: string;
  label: string;
  count: number;
  pct: number;
  color: string;
}

export default function AdminCemeteryOverviewPage() {
  const initialCacheKey = 'overview:all:ALL';
  const initialCached = getAdminClientCache<CemeteryOverviewAnalyticsResult>(initialCacheKey, 45_000);
  const [data, setData] = useState<CemeteryOverviewAnalyticsResult | null>(
    initialCached?.data ?? null
  );
  const [loading, setLoading] = useState(!initialCached);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Death Records Analytics Filters
  const [yearPreset, setYearPreset] = useState<YearPreset>('all');
  const [yearStart, setYearStart] = useState<number | null>(null);
  const [yearEnd, setYearEnd] = useState<number | null>(null);
  const [sectionFilter, setSectionFilter] = useState<string>('ALL');

  // Interactive Chart States
  const [hoveredYear, setHoveredYear] = useState<YearlyDeathItem | null>(null);
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [hoveredOccupancy, setHoveredOccupancy] = useState<OccupancySlice | null>(null);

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

    const cached = !opts?.force
      ? getAdminClientCache<CemeteryOverviewAnalyticsResult>(cacheKey, 45_000)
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
      });
      if (res.success && res.data) {
        setData(res.data);
        setAdminClientCache(cacheKey, res.data);
      } else {
        setErrorMsg(res.error || 'Unable to load cemetery overview data.');
      }
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to load cemetery overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    setSelectedYear(null);
    loadData({ yStart: nextStart, yEnd: nextEnd, preset });
  };

  const handleSectionChange = (sec: string) => {
    setSectionFilter(sec);
    setSelectedYear(null);
    loadData({ sec });
  };

  const mortality = data?.mortality ?? null;
  const occupancy = data?.occupancy ?? null;
  const payments = data?.payments ?? null;
  const summaryCards = data?.summaryCards ?? null;

  // Recompute Cause of Death ranking dynamically when a specific year bar is clicked
  const activeCauses = useMemo<CauseDistributionItem[]>(() => {
    if (!mortality) return [];
    if (selectedYear === null) return mortality.causeDistribution;

    const yearRecs = mortality.records.filter((r) => r.deathYear === selectedYear);
    const totalY = yearRecs.length;
    const recordedY = yearRecs.filter((r) => r.causeOfDeath !== null).length;
    const counts = new Map<string, number>();

    for (const r of yearRecs) {
      counts.set(r.normalizedCause, (counts.get(r.normalizedCause) || 0) + 1);
    }

    const colorMap = new Map(mortality.causeDistribution.map((c) => [c.cause, c.color]));
    return Array.from(counts.entries())
      .map(([cause, count]) => {
        const isUnspec = cause === UNSPECIFIED_CAUSE_LABEL;
        return {
          cause,
          count,
          shareOfRecordedPct:
            !isUnspec && recordedY > 0 ? Math.round((count / recordedY) * 1000) / 10 : 0,
          shareOfTotalPct: totalY > 0 ? Math.round((count / totalY) * 1000) / 10 : 0,
          color: colorMap.get(cause) || '#14532D',
          isUnspecified: isUnspec,
          peakYearForCause: selectedYear,
          avgAgeAtDeath: null,
        };
      })
      .sort((a, b) => {
        if (a.isUnspecified !== b.isUnspecified) return a.isUnspecified ? 1 : -1;
        return b.count - a.count || a.cause.localeCompare(b.cause);
      });
  }, [mortality, selectedYear]);

  const activeCauseTotal = useMemo(
    () => activeCauses.reduce((sum, c) => sum + c.count, 0),
    [activeCauses]
  );

  const maxCauseCount = useMemo(
    () => Math.max(1, ...activeCauses.map((c) => c.count)),
    [activeCauses]
  );

  // Payment Standing percentages
  const paymentStanding = useMemo(() => {
    const paid = payments?.paidRecordsCount ?? 0;
    const partial = payments?.partialRecordsCount ?? 0;
    const unpaid = payments?.unpaidRecordsCount ?? 0;
    const total = Math.max(1, paid + partial + unpaid);
    return {
      paid,
      partial,
      unpaid,
      paidPct: Math.round((paid / total) * 100),
      partialPct: Math.round((partial / total) * 100),
      unpaidPct: Math.round((unpaid / total) * 100),
    };
  }, [payments]);

  // Occupancy Donut Chart Slices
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
      {
        key: 'reserved',
        label: 'Reserved',
        count: occupancy.reservedLots,
        pct: Math.round((occupancy.reservedLots / total) * 1000) / 10,
        color: 'var(--brass)',
      },
    ];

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

  // Yearly Deaths Bar Chart SVG Geometry
  const yearlyTrends = mortality?.yearlyTrends ?? [];
  const maxYearlyCount = Math.max(1, ...yearlyTrends.map((y) => y.count));
  const niceMaxY = (() => {
    if (maxYearlyCount <= 5) return 5;
    if (maxYearlyCount <= 10) return 10;
    const step = maxYearlyCount <= 25 ? 5 : maxYearlyCount <= 60 ? 10 : 20;
    return Math.ceil(maxYearlyCount / step) * step;
  })();
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(niceMaxY * f));

  const svgWidth = Math.max(520, yearlyTrends.length * 56 + 70);
  const svgHeight = 264;
  const padLeft = 40;
  const padRight = 20;
  const padTop = 34;
  const padBottom = 36;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const yearPoints = yearlyTrends.map((item, idx) => {
    const slotW = plotW / Math.max(1, yearlyTrends.length);
    const cx = padLeft + slotW * idx + slotW / 2;
    const barW = Math.min(36, Math.max(16, slotW * 0.56));
    const barH = (item.count / niceMaxY) * plotH;
    const y = padTop + plotH - barH;
    return { item, cx, barW, barH, y };
  });

  return (
    <div className={styles.dashboardWrap}>
      {/* Page Header */}
      <div className={styles.secHeader}>
        <div className={styles.secHeaderText}>
          <h3>Cemetery Overview</h3>
          <p>
            Centralized monitoring of deceased records, mortality trends, cemetery occupancy, and
            rental payments
          </p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.btnGhost}
            disabled={loading}
            onClick={() => loadData({ force: true })}
          >
            {loading ? 'Refreshing…' : '↻ Refresh'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className={styles.alertBanner}>
          <span>{errorMsg}</span>
          <button type="button" className={styles.alertLinkBtn} onClick={() => loadData()}>
            Retry
          </button>
        </div>
      )}

      {/* ================================================================
          SECTION A: SUMMARY CARDS (6 Key Cemetery Metrics)
         ================================================================ */}
      <section className={styles.sectionBlock} aria-labelledby="sec-summary-title">
        <div className={styles.sectionHeadingRow}>
          <div>
            <h4 id="sec-summary-title" className={styles.sectionTitle}>
              Key Cemetery Statistics
            </h4>
            <p className={styles.sectionSub}>Live snapshot across active cemetery records and operations</p>
          </div>
        </div>

        <div className={styles.kpiGrid6}>
          <Link href="/admin/deceased-information" className={`${styles.kpiCard} ${styles.kpiGold}`}>
            <div className={styles.kpiHead}>
              <span className={styles.kpiLabel}>Total Deceased Records</span>
              <span className={styles.kpiTag}>Active</span>
            </div>
            <div className={styles.kpiNum}>
              {loading && !summaryCards ? '…' : (summaryCards?.totalDeceasedRecords ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiSub}>
              {payments
                ? `${payments.assignedDeceasedCount} linked to payors · ${payments.unassignedDeceasedCount} unassigned`
                : 'Registered burial records'}
            </div>
          </Link>

          <Link href="/admin/grave-mapping" className={`${styles.kpiCard} ${styles.kpiGreen}`}>
            <div className={styles.kpiHead}>
              <span className={styles.kpiLabel}>Occupied Graves / Lots</span>
              <span className={styles.kpiTagGreen}>
                {occupancy ? `${occupancy.occupancyPct}%` : '—'}
              </span>
            </div>
            <div className={styles.kpiNum}>
              {loading && !summaryCards ? '…' : (summaryCards?.occupiedLots ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiSub}>
              {occupancy?.hasTotalCapacity
                ? `Out of ${occupancy.totalCapacity.toLocaleString()} mapped cemetery plots`
                : 'Unique occupied grave locations'}
            </div>
          </Link>

          <Link href="/admin/grave-mapping" className={`${styles.kpiCard} ${styles.kpiEmeraldSoft}`}>
            <div className={styles.kpiHead}>
              <span className={styles.kpiLabel}>Available Graves / Lots</span>
              <span className={styles.kpiTag}>
                {summaryCards && summaryCards.reservedLots > 0
                  ? `${summaryCards.reservedLots} Reserved`
                  : 'Open'}
              </span>
            </div>
            <div className={styles.kpiNum}>
              {loading && !summaryCards
                ? '…'
                : occupancy?.hasTotalCapacity
                  ? (summaryCards?.availableLots ?? 0).toLocaleString()
                  : summaryCards?.availableLots
                    ? summaryCards.availableLots.toLocaleString()
                    : '—'}
            </div>
            <div className={styles.kpiSub}>
              {occupancy?.hasTotalCapacity
                ? 'Ready for burial allocation on map'
                : 'Add plots in Grave Map to track capacity'}
            </div>
          </Link>

          <Link href="/admin/payment-records" className={`${styles.kpiCard} ${styles.kpiNeutral}`}>
            <div className={styles.kpiHead}>
              <span className={styles.kpiLabel}>Total Payors</span>
              <span className={styles.kpiTag}>Directory</span>
            </div>
            <div className={styles.kpiNum}>
              {loading && !summaryCards ? '…' : (summaryCards?.totalPayors ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiSub}>
              {payments
                ? `${payments.payorsWithUnpaidCount} with unpaid rental balance`
                : 'Registered family payor accounts'}
            </div>
          </Link>

          <Link
            href="/admin/inquiries"
            className={`${styles.kpiCard} ${
              (summaryCards?.pendingInquiriesCount ?? 0) > 0 ? styles.kpiAmber : styles.kpiNeutral
            }`}
          >
            <div className={styles.kpiHead}>
              <span className={styles.kpiLabel}>Pending Inquiries</span>
              <span
                className={
                  (summaryCards?.pendingInquiriesCount ?? 0) > 0
                    ? styles.kpiTagAmber
                    : styles.kpiTagGreen
                }
              >
                {(summaryCards?.pendingInquiriesCount ?? 0) > 0 ? 'Action Needed' : 'Clear'}
              </span>
            </div>
            <div className={styles.kpiNum}>
              {loading && !summaryCards ? '…' : (summaryCards?.pendingInquiriesCount ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiSub}>
              {(summaryCards?.pendingInquiriesCount ?? 0) > 0
                ? 'Awaiting admin review & SMS approval'
                : 'All citizen inquiries reviewed'}
            </div>
          </Link>

          <Link
            href="/admin/payment-records"
            className={`${styles.kpiCard} ${
              (summaryCards?.unpaidRentalRecordsCount ?? 0) > 0 ? styles.kpiRose : styles.kpiGreen
            }`}
          >
            <div className={styles.kpiHead}>
              <span className={styles.kpiLabel}>Unpaid Rental Records</span>
              <span
                className={
                  (summaryCards?.unpaidRentalRecordsCount ?? 0) > 0
                    ? styles.kpiTagRose
                    : styles.kpiTagGreen
                }
              >
                {(summaryCards?.unpaidRentalRecordsCount ?? 0) > 0 ? 'Attention' : 'Up to Date'}
              </span>
            </div>
            <div
              className={`${styles.kpiNum} ${
                (summaryCards?.unpaidRentalRecordsCount ?? 0) > 0
                  ? styles.kpiNumRose
                  : styles.kpiNumGreen
              }`}
            >
              {loading && !summaryCards
                ? '…'
                : (summaryCards?.unpaidRentalRecordsCount ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiSub}>
              {payments
                ? `${payments.totalUnpaidYears.toLocaleString()} total unpaid rental ${
                    payments.totalUnpaidYears === 1 ? 'year' : 'years'
                  }`
                : 'Unpaid & partially paid records'}
            </div>
          </Link>
        </div>
      </section>

      {/* ================================================================
          SECTION B: DEATH RECORDS ANALYTICS
         ================================================================ */}
      <section className={styles.sectionBlock} aria-labelledby="sec-death-analytics-title">
        <div className={styles.sectionHeadingRow}>
          <div>
            <h4 id="sec-death-analytics-title" className={styles.sectionTitle}>
              Death Records Analytics
            </h4>
            <p className={styles.sectionSub}>
              Yearly mortality trends with automatic peak-year detection and ranked causes of death
            </p>
          </div>
          {mortality && (
            <span className={styles.sectionCountBadge}>
              {mortality.summary.totalDeaths.toLocaleString()} Deceased{' '}
              {mortality.summary.totalDeaths === 1 ? 'Record' : 'Records'} Analyzed
            </span>
          )}
        </div>

        {/* Streamlined Filter Bar */}
        <div className={styles.filterBar}>
          <div className={styles.filterGroup}>
            <div className={styles.quickPills}>
              <button
                type="button"
                className={`${styles.quickPill} ${yearPreset === 'all' ? styles.quickPillActive : ''}`}
                onClick={() => applyYearPreset('all')}
              >
                All Years
              </button>
              <button
                type="button"
                className={`${styles.quickPill} ${yearPreset === '10y' ? styles.quickPillActive : ''}`}
                onClick={() => applyYearPreset('10y')}
              >
                Last 10 Years
              </button>
              <button
                type="button"
                className={`${styles.quickPill} ${yearPreset === '5y' ? styles.quickPillActive : ''}`}
                onClick={() => applyYearPreset('5y')}
              >
                Last 5 Years
              </button>
            </div>

            <div className={styles.filterField}>
              <span className={styles.filterLabel}>Section</span>
              <select
                className={styles.selectInput}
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
            </div>
          </div>

          {selectedYear !== null && (
            <div className={styles.filterGroup}>
              <span className={styles.filterChip}>
                Year: {selectedYear}
                <button type="button" onClick={() => setSelectedYear(null)} aria-label="Clear year filter">
                  ×
                </button>
              </span>
            </div>
          )}
        </div>

        {/* 2-Column Charts Row: Deaths per Year Bar Chart + Ranked Horizontal Cause of Death Chart */}
        <div className={styles.chartsGrid2}>
          {/* Chart 1: Deaths per Year */}
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h4>Deaths per Year</h4>
                <p>Peak year highlighted automatically · Click any bar to filter causes by year</p>
              </div>
              {mortality?.summary.peakYear && (
                <span className={styles.kpiTag}>
                  ★ Peak: {mortality.summary.peakYear.year} ({mortality.summary.peakYear.count})
                </span>
              )}
            </div>

            <div className={styles.panelBody}>
              {loading && !mortality ? (
                <div className={styles.chartPlaceholder}>Loading yearly death chart…</div>
              ) : yearlyTrends.length === 0 ? (
                <div className={styles.chartPlaceholder}>
                  No dated deceased records match the selected filters.
                </div>
              ) : (
                <>
                  <div className={styles.chartWrap}>
                    <svg
                      className={styles.yearlySvg}
                      viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                      role="img"
                      aria-label="Deaths per year bar chart"
                    >
                      <defs>
                        <linearGradient id="overviewPeakGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--brass)" />
                          <stop offset="100%" stopColor="var(--brass-dark)" />
                        </linearGradient>
                        <linearGradient id="overviewStdBarGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--primary-secondary)" stopOpacity="0.95" />
                          <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.85" />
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
                              className={styles.axisText}
                            >
                              {tick}
                            </text>
                          </g>
                        );
                      })}

                      {yearPoints.map(({ item, cx, barW, barH, y }) => {
                        const isSelected = selectedYear === item.year;
                        const isDimmed = selectedYear !== null && !isSelected;
                        return (
                          <g
                            key={item.year}
                            className={styles.yearBarGroup}
                            opacity={isDimmed ? 0.35 : 1}
                            onMouseEnter={() => setHoveredYear(item)}
                            onMouseLeave={() => setHoveredYear(null)}
                            onClick={() =>
                              setSelectedYear((prev) => (prev === item.year ? null : item.year))
                            }
                          >
                            <rect
                              x={cx - barW / 2}
                              y={y}
                              width={barW}
                              height={Math.max(3, barH)}
                              rx={6}
                              fill={
                                item.isPeakYear
                                  ? 'url(#overviewPeakGrad)'
                                  : 'url(#overviewStdBarGrad)'
                              }
                              stroke={isSelected ? 'var(--text-primary)' : 'none'}
                              strokeWidth={isSelected ? 1.8 : 0}
                              className={styles.yearBarRect}
                            />
                            <text
                              x={cx}
                              y={y - 7}
                              textAnchor="middle"
                              className={
                                item.isPeakYear ? styles.barCountPeak : styles.barCountText
                              }
                            >
                              {item.count}
                            </text>
                            {item.isPeakYear && (
                              <text
                                x={cx}
                                y={Math.max(12, y - 20)}
                                textAnchor="middle"
                                fill="var(--brass-text)"
                                fontSize="9"
                                fontWeight="800"
                              >
                                ★ PEAK
                              </text>
                            )}
                            <text
                              x={cx}
                              y={svgHeight - 13}
                              textAnchor="middle"
                              className={
                                item.isPeakYear || isSelected
                                  ? styles.axisTextPeak
                                  : styles.axisText
                              }
                            >
                              {item.year}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>

                  {/* Interactive Hover Tooltip Strip */}
                  <div className={styles.chartTooltip}>
                    {hoveredYear ? (
                      <>
                        <span className={styles.tooltipStrong}>
                          Year {hoveredYear.year}
                          {hoveredYear.isPeakYear ? ' ★ Peak Year' : ''}
                        </span>
                        <div className={styles.tooltipMetrics}>
                          <span>
                            Deaths: <strong>{hoveredYear.count}</strong> ({hoveredYear.shareOfTotalPct}%)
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
                          <span>
                            Top Cause: <strong>{hoveredYear.topCause || 'Not Recorded'}</strong>
                          </span>
                        </div>
                      </>
                    ) : (
                      <>
                        <span className={styles.tooltipStrong}>
                          {mortality?.summary.yearSpan
                            ? `${mortality.summary.yearSpan.minYear}–${mortality.summary.yearSpan.maxYear} · Avg ${mortality.summary.averageDeathsPerYear}/year`
                            : 'Yearly Trend'}
                        </span>
                        <span className={styles.tooltipHint}>
                          Hover any bar for YoY details · Click a year to filter causes
                        </span>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Chart 2: Most Common Causes of Death (Ranked Horizontal Bar Chart) */}
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h4>
                  Most Common Causes of Death
                  {selectedYear ? ` (${selectedYear})` : ''}
                </h4>
                <p>Ranked from most frequent to least frequent</p>
              </div>
              {selectedYear !== null && (
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.btnCompact}`}
                  onClick={() => setSelectedYear(null)}
                >
                  All Years
                </button>
              )}
            </div>

            <div className={styles.panelBody}>
              {loading && !mortality ? (
                <div className={styles.chartPlaceholder}>Loading causes of death…</div>
              ) : activeCauses.length === 0 ? (
                <div className={styles.emptyCauseBox}>
                  <p>
                    No recorded causes of death found
                    {selectedYear ? ` for ${selectedYear}` : ''}.
                  </p>
                  <Link href="/admin/deceased-information" className={styles.panelActionLink}>
                    Update in Deceased Information →
                  </Link>
                </div>
              ) : (
                <div className={styles.causeBarList}>
                  {activeCauses.map((c, index) => {
                    const sharePct =
                      activeCauseTotal > 0
                        ? Math.round((c.count / activeCauseTotal) * 1000) / 10
                        : 0;
                    const barWidthPct = Math.max(4, Math.round((c.count / maxCauseCount) * 100));
                    return (
                      <div key={c.cause} className={styles.causeRowBtn} style={{ cursor: 'default' }}>
                        <div className={styles.causeRowTop}>
                          <div className={styles.causeRowLeft}>
                            <span className={styles.causeRankNum}>
                              {c.isUnspecified ? '—' : `#${index + 1}`}
                            </span>
                            <span
                              className={styles.causeSwatch}
                              style={{ background: c.color }}
                              aria-hidden="true"
                            />
                            <span className={styles.causeName} title={c.cause}>
                              {c.cause}
                            </span>
                          </div>
                          <div className={styles.causeRowRight}>
                            <strong>{c.count}</strong>
                            <span>({sharePct}%)</span>
                          </div>
                        </div>
                        <div className={styles.causeTrack}>
                          <div
                            className={styles.causeFill}
                            style={{ width: `${barWidthPct}%`, background: c.color }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {mortality && mortality.summary.unspecifiedCauseCount > 0 && (
                <div className={styles.causeCoverageFoot}>
                  <span>
                    Cause coverage: <strong>{mortality.summary.causeCompletenessPct}%</strong> (
                    {mortality.summary.recordedCauseCount} of {mortality.summary.totalDeaths}{' '}
                    classified · {mortality.summary.unspecifiedCauseCount} not recorded)
                  </span>
                  <Link href="/admin/deceased-information" className={styles.inlineLinkBtn}>
                    Edit in Deceased Records →
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================
          SECTION C: CEMETERY OCCUPANCY ANALYTICS
         ================================================================ */}
      <section className={styles.sectionBlock} aria-labelledby="sec-occupancy-title">
        <div className={styles.sectionHeadingRow}>
          <div>
            <h4 id="sec-occupancy-title" className={styles.sectionTitle}>
              Cemetery Occupancy Analytics
            </h4>
            <p className={styles.sectionSub}>
              {occupancy?.hasTotalCapacity
                ? 'Live lot capacity and occupancy status from Cemetery Grave Map'
                : 'Lot occupancy summary derived from active cemetery records'}
            </p>
          </div>
          <Link href="/admin/grave-mapping" className={styles.panelActionLink}>
            Open Grave Map →
          </Link>
        </div>

        <div className={styles.occupancyGrid}>
          {/* Left: Donut Chart */}
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h4>Lot Status Distribution</h4>
                <p>Occupied, available, and reserved graves across the cemetery</p>
              </div>
              {occupancy && (
                <span className={styles.kpiTagGreen}>{occupancy.occupancyPct}% Occupied</span>
              )}
            </div>

            <div className={styles.panelBody}>
              {!occupancy || occupancy.totalCapacity === 0 ? (
                <div className={styles.chartPlaceholder}>
                  No cemetery plots or grave locations recorded yet.
                </div>
              ) : (
                <div className={styles.donutSection}>
                  <div className={styles.donutWrap}>
                    <svg
                      className={styles.donutSvg}
                      viewBox="0 0 180 180"
                      role="img"
                      aria-label="Cemetery occupancy donut chart"
                    >
                      <circle
                        cx="90"
                        cy="90"
                        r={donutRadius}
                        fill="none"
                        stroke="var(--border-color)"
                        strokeWidth="22"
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
                            strokeWidth={isHovered ? 26 : 22}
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
                      <div className={styles.donutCenterNum}>
                        {hoveredOccupancy
                          ? `${hoveredOccupancy.pct}%`
                          : `${occupancy.occupancyPct}%`}
                      </div>
                      <div className={styles.donutCenterLabel}>
                        {hoveredOccupancy
                          ? `${hoveredOccupancy.label} (${hoveredOccupancy.count})`
                          : 'Occupied'}
                      </div>
                    </div>
                  </div>

                  <div className={styles.donutLegend}>
                    {occupancySlices.map((slice) => (
                      <div
                        key={slice.key}
                        className={`${styles.legendRow} ${
                          hoveredOccupancy?.key === slice.key ? styles.legendRowHover : ''
                        }`}
                        onMouseEnter={() => setHoveredOccupancy(slice)}
                        onMouseLeave={() => setHoveredOccupancy(null)}
                      >
                        <div className={styles.legendLeft}>
                          <span
                            className={styles.legendDot}
                            style={{ background: slice.color }}
                            aria-hidden="true"
                          />
                          <span>{slice.label}</span>
                        </div>
                        <div className={styles.legendRight}>
                          <strong>{slice.count.toLocaleString()}</strong>
                          <span>{slice.pct}%</span>
                        </div>
                      </div>
                    ))}
                    <div className={styles.legendTotalRow}>
                      <span>{occupancy.hasTotalCapacity ? 'Total Capacity' : 'Tracked Lots'}</span>
                      <strong>{occupancy.totalCapacity.toLocaleString()} lots</strong>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Section / Map Area Breakdown */}
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h4>
                  {occupancy?.hasTotalCapacity
                    ? 'Cemetery Capacity by Map Area'
                    : 'Occupancy by Cemetery Section'}
                </h4>
                <p>
                  {occupancy?.hasTotalCapacity
                    ? 'Capacity utilization across configured cemetery maps'
                    : 'Registered lot distribution by section'}
                </p>
              </div>
            </div>

            <div className={styles.panelBody}>
              {occupancy && occupancy.breakdown.length > 0 ? (
                <div className={styles.areaBreakdownList}>
                  {occupancy.breakdown.slice(0, 6).map((area) => (
                    <div key={area.id} className={styles.areaRow}>
                      <div className={styles.areaRowHead}>
                        <span className={styles.areaName}>{area.name}</span>
                        <span className={styles.areaStats}>
                          <strong>{area.occupied}</strong> occupied ·{' '}
                          <span>{area.available} available</span>
                          {area.reserved > 0 ? ` · ${area.reserved} reserved` : ''} ({area.occupancyPct}%)
                        </span>
                      </div>
                      <div className={styles.causeTrack}>
                        <div
                          className={styles.causeFill}
                          style={{
                            width: `${Math.max(area.occupancyPct > 0 ? 4 : 0, area.occupancyPct)}%`,
                            background: 'var(--primary)',
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.chartPlaceholder}>
                  Configure cemetery plots in Grave Mapping to view section capacity metrics.
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================
          SECTION D: PAYMENT & RENTAL OVERVIEW
         ================================================================ */}
      <section className={styles.sectionBlock} aria-labelledby="sec-payment-title">
        <div className={styles.sectionHeadingRow}>
          <div>
            <h4 id="sec-payment-title" className={styles.sectionTitle}>
              Payment &amp; Rental Overview
            </h4>
            <p className={styles.sectionSub}>
              Verified payment collections, outstanding balances, and overdue rental monitoring
            </p>
          </div>
          <Link href="/admin/payment-records" className={styles.panelActionLink}>
            Manage Payments →
          </Link>
        </div>

        <div className={styles.kpiGrid4}>
          <Link href="/admin/payment-records" className={`${styles.kpiCard} ${styles.kpiGreen}`}>
            <div className={styles.kpiHead}>
              <span className={styles.kpiLabel}>Total Payments Recorded</span>
              <span className={styles.kpiTagGreen}>Verified</span>
            </div>
            <div className={styles.kpiNum}>
              {loading && !payments ? '…' : (payments?.totalPaymentsRecorded ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiSub}>
              ₱{(payments?.totalAmountCollected ?? 0).toLocaleString()} total rental collected
            </div>
          </Link>

          <Link
            href="/admin/payment-records"
            className={`${styles.kpiCard} ${
              (payments?.totalOutstandingBalance ?? 0) > 0 ? styles.kpiRose : styles.kpiGreen
            }`}
          >
            <div className={styles.kpiHead}>
              <span className={styles.kpiLabel}>Total Outstanding Balances</span>
              <span
                className={
                  (payments?.totalOutstandingBalance ?? 0) > 0
                    ? styles.kpiTagRose
                    : styles.kpiTagGreen
                }
              >
                {(payments?.totalOutstandingBalance ?? 0) > 0 ? 'Unsettled' : 'Cleared'}
              </span>
            </div>
            <div
              className={`${styles.kpiNum} ${
                (payments?.totalOutstandingBalance ?? 0) > 0
                  ? styles.kpiNumRose
                  : styles.kpiNumGreen
              }`}
            >
              {loading && !payments
                ? '…'
                : `₱${(payments?.totalOutstandingBalance ?? 0).toLocaleString()}`}
            </div>
            <div className={styles.kpiSub}>
              {(payments?.totalOutstandingBalance ?? 0) === 0
                ? 'All active rental accounts are paid'
                : 'Based on chronological rental timelines'}
            </div>
          </Link>

          <Link href="/admin/payment-records" className={`${styles.kpiCard} ${styles.kpiAmber}`}>
            <div className={styles.kpiHead}>
              <span className={styles.kpiLabel}>Payors with Unpaid Rentals</span>
              <span className={styles.kpiTagAmber}>
                {payments && payments.totalPayors > 0
                  ? `${Math.round((payments.payorsWithUnpaidCount / payments.totalPayors) * 100)}%`
                  : '0%'}
              </span>
            </div>
            <div className={styles.kpiNum}>
              {loading && !payments ? '…' : (payments?.payorsWithUnpaidCount ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiSub}>
              Out of {(payments?.totalPayors ?? 0).toLocaleString()} registered payor accounts
            </div>
          </Link>

          <Link href="/admin/payment-records" className={`${styles.kpiCard} ${styles.kpiGold}`}>
            <div className={styles.kpiHead}>
              <span className={styles.kpiLabel}>Overdue Records &amp; Unpaid Years</span>
              <span className={styles.kpiTag}>Rental Status</span>
            </div>
            <div className={styles.kpiNum}>
              {loading && !payments ? '…' : (payments?.overdueRecordsCount ?? 0).toLocaleString()}
            </div>
            <div className={styles.kpiSub}>
              {(payments?.totalUnpaidYears ?? 0).toLocaleString()} unpaid rental{' '}
              {(payments?.totalUnpaidYears ?? 0) === 1 ? 'year' : 'years'} across active records
            </div>
          </Link>
        </div>

        {/* Rental Payment Standing Bar */}
        <div className={styles.panel}>
          <div className={styles.healthBody}>
            <div className={styles.healthBlock}>
              <div className={styles.healthRowHead}>
                <span>Rental Payment Standing Across Active Records</span>
                <strong className={styles.healthPct}>{paymentStanding.paidPct}% Paid</strong>
              </div>
              <div className={styles.stackedBar}>
                {paymentStanding.paidPct > 0 && (
                  <div
                    className={styles.barPaid}
                    style={{ width: `${paymentStanding.paidPct}%` }}
                    title={`Paid: ${paymentStanding.paid}`}
                  />
                )}
                {paymentStanding.partialPct > 0 && (
                  <div
                    className={styles.barPartial}
                    style={{ width: `${paymentStanding.partialPct}%` }}
                    title={`Partially Paid: ${paymentStanding.partial}`}
                  />
                )}
                {paymentStanding.unpaidPct > 0 && (
                  <div
                    className={styles.barUnpaid}
                    style={{ width: `${paymentStanding.unpaidPct}%` }}
                    title={`Unpaid: ${paymentStanding.unpaid}`}
                  />
                )}
              </div>
              <div className={styles.healthLegend}>
                <span>
                  <i className={`${styles.dot} ${styles.dotPaid}`} /> Paid ({paymentStanding.paid})
                </span>
                <span>
                  <i className={`${styles.dot} ${styles.dotPartial}`} /> Partial (
                  {paymentStanding.partial})
                </span>
                <span>
                  <i className={`${styles.dot} ${styles.dotUnpaid}`} /> Unpaid (
                  {paymentStanding.unpaid})
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
