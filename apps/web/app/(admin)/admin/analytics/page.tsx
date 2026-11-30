'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import styles from './page.module.css';
import {
  getMortalityAnalytics,
  bulkUpdateCausesOfDeath,
} from '../../../actions/analytics';
import {
  STANDARD_CAUSES_OF_DEATH,
  UNSPECIFIED_CAUSE_LABEL,
  type CauseDistributionItem,
  type MortalityAnalyticsResult,
  type YearlyDeathItem,
} from '../../../../lib/mortality-analytics';

type YearPreset = 'all' | '5y' | '10y' | 'custom';
type YearlyChartMode = 'bar' | 'line';
type YearTableSort = 'yearDesc' | 'yearAsc' | 'countDesc';

function formatDateDisplay(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function csvEscape(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export default function AdminAnalyticsPage() {
  const [data, setData] = useState<MortalityAnalyticsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filters
  const [yearPreset, setYearPreset] = useState<YearPreset>('all');
  const [yearStart, setYearStart] = useState<string>('');
  const [yearEnd, setYearEnd] = useState<string>('');
  const [sectionFilter, setSectionFilter] = useState<string>('ALL');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [showUnspecifiedInCauseChart, setShowUnspecifiedInCauseChart] = useState(true);

  // Interactive Chart States
  const [yearlyChartMode, setYearlyChartMode] = useState<YearlyChartMode>('bar');
  const [hoveredYear, setHoveredYear] = useState<YearlyDeathItem | null>(null);
  const [hoveredCause, setHoveredCause] = useState<CauseDistributionItem | null>(null);
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [selectedCause, setSelectedCause] = useState<string | null>(null);
  const [yearTableSort, setYearTableSort] = useState<YearTableSort>('yearDesc');
  const [drillSearch, setDrillSearch] = useState('');

  // Quick Cause of Death Assigner Modal
  const [showCauseModal, setShowCauseModal] = useState(false);
  const [causeModalFilter, setCauseModalFilter] = useState<'missing' | 'all'>('missing');
  const [causeModalSearch, setCauseModalSearch] = useState('');
  const [draftCauses, setDraftCauses] = useState<Record<string, string>>({});
  const [savingCauses, setSavingCauses] = useState(false);

  // Toast
  const [toast, setToast] = useState<{ msg: string; isErr?: boolean } | null>(null);
  const showToast = (msg: string, isErr = false) => {
    setToast({ msg, isErr });
    setTimeout(() => setToast(null), 3500);
  };

  const loadAnalytics = async (opts?: {
    yStart?: number | null;
    yEnd?: number | null;
    sec?: string;
    archived?: boolean;
  }) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await getMortalityAnalytics({
        includeArchived: opts?.archived ?? includeArchived,
        yearStart: opts?.yStart !== undefined ? opts.yStart : yearStart ? Number(yearStart) : null,
        yearEnd: opts?.yEnd !== undefined ? opts.yEnd : yearEnd ? Number(yearEnd) : null,
        sectionBlock: (opts?.sec ?? sectionFilter) === 'ALL' ? null : (opts?.sec ?? sectionFilter),
      });
      if (res.success && res.data) {
        setData(res.data);
      } else {
        setErrorMsg(res.error || 'Unable to load analytics data.');
      }
    } catch (e: any) {
      setErrorMsg(e?.message || 'Failed to load analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics();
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
    setYearStart(nextStart ? String(nextStart) : '');
    setYearEnd(nextEnd ? String(nextEnd) : '');
    setSelectedYear(null);
    loadAnalytics({ yStart: nextStart, yEnd: nextEnd });
  };

  const handleCustomYearChange = (nextS: string, nextE: string) => {
    setYearPreset('custom');
    setYearStart(nextS);
    setYearEnd(nextE);
    setSelectedYear(null);
    loadAnalytics({
      yStart: nextS ? Number(nextS) : null,
      yEnd: nextE ? Number(nextE) : null,
    });
  };

  const handleSectionChange = (sec: string) => {
    setSectionFilter(sec);
    loadAnalytics({ sec });
  };

  const handleArchivedToggle = (checked: boolean) => {
    setIncludeArchived(checked);
    loadAnalytics({ archived: checked });
  };

  const clearCrossFilters = () => {
    setSelectedYear(null);
    setSelectedCause(null);
    setDrillSearch('');
  };

  // Recompute Cause Distribution dynamically when a specific Year is clicked
  const activeCauseDistribution = useMemo<CauseDistributionItem[]>(() => {
    if (!data) return [];
    let list = data.causeDistribution;
    if (selectedYear !== null) {
      const yearRecs = data.records.filter((r) => r.deathYear === selectedYear);
      const totalY = yearRecs.length;
      const recordedY = yearRecs.filter((r) => r.causeOfDeath !== null).length;
      const counts = new Map<string, number>();
      for (const r of yearRecs) {
        counts.set(r.normalizedCause, (counts.get(r.normalizedCause) || 0) + 1);
      }
      const colorMap = new Map(data.causeDistribution.map((c) => [c.cause, c.color]));
      list = Array.from(counts.entries())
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
    }
    if (!showUnspecifiedInCauseChart) {
      return list.filter((c) => !c.isUnspecified);
    }
    return list;
  }, [data, selectedYear, showUnspecifiedInCauseChart]);

  const causeChartTotal = useMemo(
    () => activeCauseDistribution.reduce((s, c) => s + c.count, 0),
    [activeCauseDistribution]
  );

  // Sorted Yearly Comparison Table
  const sortedYearlyTable = useMemo(() => {
    if (!data) return [];
    const copy = [...data.yearlyTrends];
    if (yearTableSort === 'yearDesc') return copy.sort((a, b) => b.year - a.year);
    if (yearTableSort === 'yearAsc') return copy.sort((a, b) => a.year - b.year);
    return copy.sort((a, b) => b.count - a.count || b.year - a.year);
  }, [data, yearTableSort]);

  // Filtered Drill-down Records
  const drillRecords = useMemo(() => {
    if (!data) return [];
    const q = drillSearch.trim().toLowerCase();
    return data.records.filter((r) => {
      if (selectedYear !== null && r.deathYear !== selectedYear) return false;
      if (selectedCause !== null && r.normalizedCause !== selectedCause) return false;
      if (q) {
        return (
          r.name.toLowerCase().includes(q) ||
          r.refNo.toLowerCase().includes(q) ||
          r.normalizedCause.toLowerCase().includes(q) ||
          r.graveLocation.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data, selectedYear, selectedCause, drillSearch]);

  // Quick Cause Modal Helpers
  const openCauseManager = (initialFilter: 'missing' | 'all' = 'missing', prefillSearch = '') => {
    setCauseModalFilter(initialFilter);
    setCauseModalSearch(prefillSearch);
    setDraftCauses({});
    setShowCauseModal(true);
  };

  const causeModalRows = useMemo(() => {
    if (!data) return [];
    const q = causeModalSearch.trim().toLowerCase();
    return data.records.filter((r) => {
      if (causeModalFilter === 'missing' && r.causeOfDeath !== null) return false;
      if (q) {
        return (
          r.name.toLowerCase().includes(q) ||
          r.refNo.toLowerCase().includes(q) ||
          String(r.deathYear || '').includes(q)
        );
      }
      return true;
    });
  }, [data, causeModalFilter, causeModalSearch]);

  const dirtyCauseEntries = useMemo(() => {
    if (!data) return [];
    const byId = new Map(data.records.map((r) => [r.id, r]));
    return Object.entries(draftCauses)
      .filter(([id, val]) => {
        const orig = byId.get(id)?.causeOfDeath || '';
        return val.trim() !== orig.trim();
      })
      .map(([id, val]) => ({ id, causeOfDeath: val.trim() || null }));
  }, [draftCauses, data]);

  const handleSaveCauses = async () => {
    if (dirtyCauseEntries.length === 0) {
      setShowCauseModal(false);
      return;
    }
    setSavingCauses(true);
    try {
      const res = await bulkUpdateCausesOfDeath(dirtyCauseEntries);
      if (res.success) {
        showToast(
          `Saved Cause of Death for ${res.updatedCount} ${res.updatedCount === 1 ? 'record' : 'records'}.`
        );
        setShowCauseModal(false);
        setDraftCauses({});
        await loadAnalytics();
      } else {
        showToast(res.error || 'Failed to update causes of death.', true);
      }
    } catch (e: any) {
      showToast(e?.message || 'Error saving updates.', true);
    } finally {
      setSavingCauses(false);
    }
  };

  const exportAnalyticsCsv = () => {
    if (!data) return;
    const lines: string[] = [];
    lines.push('MORTALITY & CEMETERY ANALYTICS REPORT');
    lines.push(`Generated,${csvEscape(new Date().toISOString())}`);
    lines.push(`Total Deaths Analyzed,${data.summary.totalDeaths}`);
    lines.push(
      `Peak Mortality Year,${data.summary.peakYear ? `${data.summary.peakYear.year} (${data.summary.peakYear.count} deaths)` : 'N/A'}`
    );
    lines.push(
      `Leading Cause of Death,${data.summary.leadingCause ? `${data.summary.leadingCause.cause} (${data.summary.leadingCause.count})` : 'Not Recorded'}`
    );
    lines.push(`Average Deaths Per Active Year,${data.summary.averageDeathsPerYear}`);
    lines.push('');

    lines.push('CAUSE OF DEATH DISTRIBUTION');
    lines.push('Rank,Cause of Death,Deaths,% of Total,% of Recorded Causes,Peak Year');
    data.causeDistribution.forEach((c, idx) => {
      lines.push(
        [
          idx + 1,
          csvEscape(c.cause),
          c.count,
          `${c.shareOfTotalPct}%`,
          c.isUnspecified ? '—' : `${c.shareOfRecordedPct}%`,
          c.peakYearForCause ?? '—',
        ].join(',')
      );
    });

    lines.push('');
    lines.push('YEARLY DEATH RECORDS COMPARISON');
    lines.push('Year,Total Deaths,% of Total,YoY Change,Leading Cause');
    data.yearlyTrends.forEach((y) => {
      const yoy = y.yoyChangePct === null ? '—' : `${y.yoyChangePct >= 0 ? '+' : ''}${y.yoyChangePct}%`;
      lines.push(
        [
          y.year,
          y.count,
          `${y.shareOfTotalPct}%`,
          yoy,
          csvEscape(y.topCause || 'Not Recorded'),
        ].join(',')
      );
    });

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cemetery-mortality-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Analytics CSV report downloaded.');
  };

  // ---- SVG Yearly Chart Geometry ----
  const yearlyTrends = data?.yearlyTrends || [];
  const maxYearlyCount = Math.max(1, ...yearlyTrends.map((y) => y.count));
  const niceMaxY = (() => {
    if (maxYearlyCount <= 5) return 5;
    if (maxYearlyCount <= 10) return 10;
    const step = maxYearlyCount <= 25 ? 5 : maxYearlyCount <= 60 ? 10 : 20;
    return Math.ceil(maxYearlyCount / step) * step;
  })();
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(niceMaxY * f));

  const svgWidth = Math.max(540, yearlyTrends.length * 56 + 70);
  const svgHeight = 270;
  const padLeft = 42;
  const padRight = 22;
  const padTop = 32;
  const padBottom = 38;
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

  const linePathD = yearPoints
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.cx.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const areaPathD =
    yearPoints.length > 0
      ? `${linePathD} L ${yearPoints[yearPoints.length - 1]!.cx.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${yearPoints[0]!.cx.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : '';

  // ---- SVG Donut Geometry ----
  const donutRadius = 72;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const donutSegments = useMemo(() => {
    if (causeChartTotal <= 0) return [];
    let cumulative = 0;
    return activeCauseDistribution.map((item) => {
      const frac = item.count / causeChartTotal;
      const dash = frac * donutCircumference;
      const offset = -cumulative * donutCircumference;
      cumulative += frac;
      return { item, dash, offset };
    });
  }, [activeCauseDistribution, causeChartTotal, donutCircumference]);

  const maxMonthCount = Math.max(1, ...(data?.monthlyDistribution.map((m) => m.count) || [0]));

  return (
    <div className={styles.page}>
      {toast && (
        <div className={`${styles.toast} ${toast.isErr ? styles.toastErr : ''}`}>{toast.msg}</div>
      )}

      {/* Header */}
      <div className={styles.headerBar}>
        <div className={styles.headerTitle}>
          <h2>Mortality &amp; Records Analytics</h2>
          <p>
            Analyze leading causes of death, identify peak mortality years, and compare yearly
            cemetery trends
          </p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.btnGold}
            onClick={() => openCauseManager('missing')}
          >
            ✎ Assign Causes of Death
            {data && data.summary.unspecifiedCauseCount > 0
              ? ` (${data.summary.unspecifiedCauseCount})`
              : ''}
          </button>
          <button
            type="button"
            className={styles.btnOutline}
            disabled={!data || loading}
            onClick={exportAnalyticsCsv}
          >
            ⤓ Export CSV
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            disabled={!data || loading}
            onClick={() => window.print()}
          >
            🖨 Print
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            disabled={loading}
            onClick={() => loadAnalytics()}
          >
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* Filter Bar */}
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
            <span className={styles.filterLabel}>From</span>
            <select
              className={styles.selectInput}
              value={yearStart}
              onChange={(e) => handleCustomYearChange(e.target.value, yearEnd)}
            >
              <option value="">Earliest</option>
              {(data?.availableYears || []).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <div className={styles.filterField}>
            <span className={styles.filterLabel}>To</span>
            <select
              className={styles.selectInput}
              value={yearEnd}
              onChange={(e) => handleCustomYearChange(yearStart, e.target.value)}
            >
              <option value="">Latest</option>
              {(data?.availableYears || []).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <div className={styles.filterField}>
            <span className={styles.filterLabel}>Section</span>
            <select
              className={styles.selectInput}
              value={sectionFilter}
              onChange={(e) => handleSectionChange(e.target.value)}
            >
              <option value="ALL">All Sections</option>
              {(data?.availableSections || []).map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className={styles.filterGroup}>
          <label className={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={showUnspecifiedInCauseChart}
              onChange={(e) => setShowUnspecifiedInCauseChart(e.target.checked)}
            />
            Show &quot;Not Recorded&quot; in Cause Chart
          </label>
          <label className={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => handleArchivedToggle(e.target.checked)}
            />
            Include Archived
          </label>
        </div>
      </div>

      {/* Active Cross-Filter Strip */}
      {(selectedYear !== null || selectedCause !== null) && (
        <div className={styles.activeFilterStrip}>
          <span>Interactive Drill-Down Active:</span>
          {selectedYear !== null && (
            <span className={styles.filterChip}>
              Year: {selectedYear}
              <button type="button" onClick={() => setSelectedYear(null)} aria-label="Remove year">
                ×
              </button>
            </span>
          )}
          {selectedCause !== null && (
            <span className={styles.filterChip}>
              Cause: {selectedCause}
              <button
                type="button"
                onClick={() => setSelectedCause(null)}
                aria-label="Remove cause"
              >
                ×
              </button>
            </span>
          )}
          <button
            type="button"
            className={`${styles.btnGhost} ${styles.btnCompact}`}
            style={{ marginLeft: 'auto' }}
            onClick={clearCrossFilters}
          >
            Clear Drill-Down
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className={styles.loadingBox}>Analyzing cemetery mortality records…</div>
      ) : errorMsg ? (
        <div className={styles.causeEmptyBox}>
          <h4>Unable to Load Analytics</h4>
          <p>{errorMsg}</p>
          <button type="button" className={styles.btnGold} onClick={() => loadAnalytics()}>
            Retry
          </button>
        </div>
      ) : data ? (
        <>
          {/* 5-Card Executive KPI Summary Strip */}
          <div className={styles.kpiGrid}>
            <div className={styles.kpiCard}>
              <div className={styles.kpiTop}>
                <span className={styles.kpiLabel}>Total Recorded Deaths</span>
                <span className={styles.kpiIcon}>📊</span>
              </div>
              <div className={styles.kpiValue}>{data.summary.totalDeaths.toLocaleString()}</div>
              <div className={styles.kpiSub}>
                {data.summary.yearSpan
                  ? `${data.summary.yearSpan.minYear}–${data.summary.yearSpan.maxYear} · ${data.summary.distinctYearsCount} active ${data.summary.distinctYearsCount === 1 ? 'year' : 'years'}`
                  : 'No dated records'}
              </div>
            </div>

            <div className={`${styles.kpiCard} ${styles.kpiCardHighlight}`}>
              <div className={styles.kpiTop}>
                <span className={styles.kpiLabel}>Highest Death Year</span>
                <span className={styles.kpiIcon}>★</span>
              </div>
              <div className={styles.kpiValue}>
                {data.summary.peakYear ? data.summary.peakYear.year : '—'}
              </div>
              <div className={styles.kpiSub}>
                {data.summary.peakYear
                  ? `${data.summary.peakYear.count} deaths (${data.summary.peakYear.shareOfTotalPct}% of total)`
                  : 'No yearly data yet'}
              </div>
            </div>

            <div className={`${styles.kpiCard} ${styles.kpiCardHighlight}`}>
              <div className={styles.kpiTop}>
                <span className={styles.kpiLabel}>Leading Cause of Death</span>
                <span className={styles.kpiIcon}>🩺</span>
              </div>
              {data.summary.leadingCause ? (
                <>
                  <div className={styles.kpiValueSmall} title={data.summary.leadingCause.cause}>
                    {data.summary.leadingCause.cause}
                  </div>
                  <div className={styles.kpiSub}>
                    {data.summary.leadingCause.count} cases (
                    {data.summary.leadingCause.shareOfRecordedPct}% of recorded causes)
                  </div>
                </>
              ) : (
                <>
                  <div className={styles.kpiValueSmall} style={{ color: 'var(--brass-text)' }}>
                    Not Yet Recorded
                  </div>
                  <div className={styles.kpiSub}>
                    Click &quot;Assign Causes of Death&quot; to classify records
                  </div>
                </>
              )}
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiTop}>
                <span className={styles.kpiLabel}>Yearly Average</span>
                <span className={styles.kpiIcon}>📈</span>
              </div>
              <div className={styles.kpiValue}>{data.summary.averageDeathsPerYear}</div>
              <div className={styles.kpiSub}>
                {data.summary.lowestYear
                  ? `Lowest year: ${data.summary.lowestYear.year} (${data.summary.lowestYear.count})`
                  : 'Average per active year'}
              </div>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiTop}>
                <span className={styles.kpiLabel}>Cause Data Coverage</span>
                <span className={styles.kpiIcon}>✓</span>
              </div>
              <div className={styles.kpiValue}>{data.summary.causeCompletenessPct}%</div>
              <div className={styles.progressTrack}>
                <div
                  className={styles.progressFill}
                  style={{ width: `${Math.min(100, data.summary.causeCompletenessPct)}%` }}
                />
              </div>
              <div className={styles.kpiSub}>
                {data.summary.recordedCauseCount} of {data.summary.totalDeaths} records classified
              </div>
            </div>
          </div>

          {/* Dynamic Analytical Insights Strip */}
          {data.insights.length > 0 && (
            <div className={styles.insightsGrid}>
              {data.insights.map((ins) => (
                <div
                  key={ins.id}
                  className={`${styles.insightCard} ${
                    ins.tone === 'gold'
                      ? styles.insightGold
                      : ins.tone === 'emerald'
                        ? styles.insightEmerald
                        : ins.tone === 'amber'
                          ? styles.insightAmber
                          : styles.insightSky
                  }`}
                >
                  <div className={styles.insightTitle}>{ins.title}</div>
                  <div className={styles.insightDetail}>{ins.detail}</div>
                </div>
              ))}
            </div>
          )}

          {/* Primary Charts Row: Deaths by Year + Causes of Death */}
          <div className={styles.chartsGrid2}>
            {/* Chart 1: Deaths per Year */}
            <div className={styles.panel}>
              <div className={styles.panelHead}>
                <div className={styles.panelHeadTitle}>
                  <h3>Total Deaths per Year</h3>
                  <p>
                    Click any year to filter causes &amp; records · Peak year highlighted in gold
                  </p>
                </div>
                <div className={styles.quickPills}>
                  <button
                    type="button"
                    className={`${styles.quickPill} ${yearlyChartMode === 'bar' ? styles.quickPillActive : ''}`}
                    onClick={() => setYearlyChartMode('bar')}
                  >
                    Bar Chart
                  </button>
                  <button
                    type="button"
                    className={`${styles.quickPill} ${yearlyChartMode === 'line' ? styles.quickPillActive : ''}`}
                    onClick={() => setYearlyChartMode('line')}
                  >
                    Trend Line
                  </button>
                </div>
              </div>
              <div className={styles.panelBody}>
                {yearlyTrends.length === 0 ? (
                  <div className={styles.loadingBox}>No yearly death records match this filter.</div>
                ) : (
                  <>
                    <div className={styles.chartWrap}>
                      <svg
                        className={styles.yearlySvg}
                        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                        role="img"
                        aria-label="Total deaths per year chart"
                      >
                        <defs>
                          <linearGradient id="goldPeakGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="var(--brass)" />
                            <stop offset="100%" stopColor="var(--brass-dark)" />
                          </linearGradient>
                          <linearGradient id="stdBarGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="var(--primary-secondary)" stopOpacity="0.95" />
                            <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.82" />
                          </linearGradient>
                          <linearGradient id="areaFillGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="var(--primary-secondary)" stopOpacity="0.26" />
                            <stop offset="100%" stopColor="var(--primary-secondary)" stopOpacity="0.02" />
                          </linearGradient>
                        </defs>

                        {/* Horizontal Gridlines & Y Ticks */}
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

                        {yearlyChartMode === 'bar' ? (
                          yearPoints.map(({ item, cx, barW, barH, y }) => {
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
                                  fill={item.isPeakYear ? 'url(#goldPeakGrad)' : 'url(#stdBarGrad)'}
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
                                    y={Math.max(11, y - 20)}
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
                                  y={svgHeight - 14}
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
                          })
                        ) : (
                          <>
                            <path d={areaPathD} fill="url(#areaFillGrad)" />
                            <path
                              d={linePathD}
                              fill="none"
                              stroke="var(--primary-text)"
                              strokeWidth="2.6"
                              strokeLinejoin="round"
                              strokeLinecap="round"
                            />
                            {yearPoints.map(({ item, cx, y }) => {
                              const isSelected = selectedYear === item.year;
                              return (
                                <g
                                  key={item.year}
                                  className={styles.yearBarGroup}
                                  onMouseEnter={() => setHoveredYear(item)}
                                  onMouseLeave={() => setHoveredYear(null)}
                                  onClick={() =>
                                    setSelectedYear((prev) =>
                                      prev === item.year ? null : item.year
                                    )
                                  }
                                >
                                  <circle
                                    cx={cx}
                                    cy={y}
                                    r={item.isPeakYear || isSelected ? 6.5 : 4.5}
                                    fill={item.isPeakYear ? 'var(--brass)' : 'var(--primary-secondary)'}
                                    stroke="var(--bg-surface)"
                                    strokeWidth="2"
                                  />
                                  <text
                                    x={cx}
                                    y={y - 10}
                                    textAnchor="middle"
                                    className={
                                      item.isPeakYear ? styles.barCountPeak : styles.barCountText
                                    }
                                  >
                                    {item.count}
                                  </text>
                                  <text
                                    x={cx}
                                    y={svgHeight - 14}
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
                          </>
                        )}
                      </svg>
                    </div>

                    {/* Interactive Tooltip Strip */}
                    <div className={styles.chartTooltip}>
                      {hoveredYear ? (
                        <>
                          <span className={styles.tooltipStrong}>
                            Year {hoveredYear.year}
                            {hoveredYear.isPeakYear ? ' ★ Peak Year' : ''}
                          </span>
                          <div className={styles.tooltipMetrics}>
                            <span className={styles.tooltipMetricItem}>
                              Deaths: <strong>{hoveredYear.count}</strong> (
                              {hoveredYear.shareOfTotalPct}%)
                            </span>
                            {hoveredYear.yoyChangePct !== null && (
                              <span className={styles.tooltipMetricItem}>
                                YoY:{' '}
                                <strong
                                  className={
                                    hoveredYear.yoyChangePct > 0
                                      ? styles.yoyUp
                                      : hoveredYear.yoyChangePct < 0
                                        ? styles.yoyDown
                                        : styles.yoyFlat
                                  }
                                >
                                  {hoveredYear.yoyChangePct >= 0 ? '+' : ''}
                                  {hoveredYear.yoyChangePct}% vs {hoveredYear.prevYear}
                                </strong>
                              </span>
                            )}
                            <span className={styles.tooltipMetricItem}>
                              Top Cause:{' '}
                              <strong>{hoveredYear.topCause || 'Not Recorded'}</strong>
                            </span>
                          </div>
                        </>
                      ) : (
                        <>
                          <span className={styles.tooltipStrong}>
                            {data.summary.peakYear
                              ? `Peak: ${data.summary.peakYear.year} (${data.summary.peakYear.count} deaths)`
                              : 'Yearly Trend Summary'}
                          </span>
                          <span style={{ color: 'var(--text-secondary)' }}>
                            Hover any bar or point for YoY metrics · Click to drill down by year
                          </span>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Chart 2: Leading Causes of Death (Donut + Ranked Bars) */}
            <div className={styles.panel}>
              <div className={styles.panelHead}>
                <div className={styles.panelHeadTitle}>
                  <h3>
                    Distribution by Cause of Death
                    {selectedYear ? ` (${selectedYear})` : ''}
                  </h3>
                  <p>
                    Click any cause to inspect matching deceased records
                  </p>
                </div>
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.btnCompact}`}
                  onClick={() => openCauseManager('all')}
                >
                  Edit Causes
                </button>
              </div>
              <div className={styles.panelBody}>
                {activeCauseDistribution.length === 0 ? (
                  <div className={styles.causeEmptyBox}>
                    <h4>No Recorded Causes of Death Yet</h4>
                    <p>
                      All {selectedYear ? `${selectedYear} ` : ''}records currently have no Cause
                      of Death assigned. Assign causes now to visualize the leading causes of death
                      across the cemetery.
                    </p>
                    <button
                      type="button"
                      className={styles.btnGold}
                      onClick={() => openCauseManager('missing')}
                    >
                      ✎ Assign Causes of Death Now
                    </button>
                  </div>
                ) : (
                  <div className={styles.causeLayout}>
                    {/* Interactive SVG Donut */}
                    <div className={styles.donutWrap}>
                      <svg
                        className={styles.donutSvg}
                        viewBox="0 0 180 180"
                        role="img"
                        aria-label="Causes of death donut distribution"
                      >
                        <circle
                          cx="90"
                          cy="90"
                          r={donutRadius}
                          fill="none"
                          stroke="var(--border-color)"
                          strokeWidth="22"
                        />
                        {donutSegments.map(({ item, dash, offset }) => {
                          const isHovered = hoveredCause?.cause === item.cause;
                          const isSelected = selectedCause === item.cause;
                          return (
                            <circle
                              key={item.cause}
                              cx="90"
                              cy="90"
                              r={donutRadius}
                              fill="none"
                              stroke={item.color}
                              strokeWidth={isHovered || isSelected ? 26 : 21}
                              strokeDasharray={`${Math.max(0, dash - 1.5)} ${donutCircumference}`}
                              strokeDashoffset={offset}
                              opacity={
                                selectedCause && !isSelected && !isHovered ? 0.35 : 1
                              }
                              className={styles.donutSlice}
                              onMouseEnter={() => setHoveredCause(item)}
                              onMouseLeave={() => setHoveredCause(null)}
                              onClick={() =>
                                setSelectedCause((prev) =>
                                  prev === item.cause ? null : item.cause
                                )
                              }
                            />
                          );
                        })}
                      </svg>
                      <div className={styles.donutCenter}>
                        <div className={styles.donutCenterNum}>
                          {hoveredCause
                            ? `${hoveredCause.shareOfTotalPct}%`
                            : causeChartTotal}
                        </div>
                        <div className={styles.donutCenterLabel}>
                          {hoveredCause
                            ? `${hoveredCause.cause} (${hoveredCause.count})`
                            : selectedYear
                              ? `${selectedYear} Deaths`
                              : 'Total Cases'}
                        </div>
                      </div>
                    </div>

                    {/* Ranked Cause List with Progress Bars */}
                    <div className={styles.causeRankList}>
                      {activeCauseDistribution.map((c) => {
                        const pct =
                          causeChartTotal > 0
                            ? Math.round((c.count / causeChartTotal) * 1000) / 10
                            : 0;
                        const isSelected = selectedCause === c.cause;
                        return (
                          <button
                            key={c.cause}
                            type="button"
                            className={`${styles.causeRankRow} ${
                              isSelected ? styles.causeRankRowActive : ''
                            }`}
                            onMouseEnter={() => setHoveredCause(c)}
                            onMouseLeave={() => setHoveredCause(null)}
                            onClick={() =>
                              setSelectedCause((prev) => (prev === c.cause ? null : c.cause))
                            }
                          >
                            <div className={styles.causeRankHead}>
                              <div className={styles.causeRankLeft}>
                                <span
                                  className={styles.causeDot}
                                  style={{ background: c.color }}
                                />
                                <span className={styles.causeName} title={c.cause}>
                                  {c.cause}
                                </span>
                              </div>
                              <div className={styles.causeRankRight}>
                                <span className={styles.causeCount}>{c.count}</span>
                                <span className={styles.causePct}>{pct}%</span>
                              </div>
                            </div>
                            <div className={styles.causeBarTrack}>
                              <div
                                className={styles.causeBarFill}
                                style={{
                                  width: `${Math.max(3, pct)}%`,
                                  background: c.color,
                                }}
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {data.summary.unspecifiedCauseCount > 0 &&
                  data.summary.recordedCauseCount === 0 &&
                  showUnspecifiedInCauseChart && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                        padding: '10px 13px',
                        borderRadius: '9px',
                        background: 'var(--status-warn-bg)',
                        border: '1px solid var(--status-warn-border)',
                        fontSize: '0.76rem',
                        color: 'var(--brass-text)',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span>
                        No specific causes have been entered yet ({data.summary.unspecifiedCauseCount}{' '}
                        records marked Not Recorded).
                      </span>
                      <button
                        type="button"
                        className={`${styles.btnGold} ${styles.btnCompact}`}
                        onClick={() => openCauseManager('missing')}
                      >
                        Assign Causes →
                      </button>
                    </div>
                  )}
              </div>
            </div>
          </div>

          {/* Secondary Row: Monthly Seasonality + Yearly Comparison Table */}
          <div className={styles.secondaryGrid2}>
            {/* Monthly Seasonality + Section Breakdown */}
            <div className={styles.panel}>
              <div className={styles.panelHead}>
                <div className={styles.panelHeadTitle}>
                  <h3>Monthly Death Distribution</h3>
                  <p>
                    Based on {data.summary.recordsWithExactDeathDate} records with exact Date of
                    Death
                  </p>
                </div>
              </div>
              <div className={styles.panelBody}>
                <div className={styles.monthBarsGrid}>
                  {data.monthlyDistribution.map((m) => {
                    const heightPct = m.count > 0 ? Math.max(8, (m.count / maxMonthCount) * 100) : 0;
                    const isPeakMonth = m.count > 0 && m.count === maxMonthCount;
                    return (
                      <div
                        key={m.monthIndex}
                        className={styles.monthCol}
                        title={`${m.monthFull}: ${m.count} deaths (${m.sharePct}%)`}
                      >
                        <span className={styles.monthVal}>{m.count > 0 ? m.count : ''}</span>
                        <div className={styles.monthBarTrack}>
                          <div
                            className={`${styles.monthBarFill} ${
                              isPeakMonth ? styles.monthBarPeak : ''
                            }`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span className={styles.monthLabel}>{m.monthShort}</span>
                      </div>
                    );
                  })}
                </div>

                {/* Cemetery Section Distribution */}
                {data.sectionDistribution.length > 0 && (
                  <div style={{ marginTop: '6px', paddingTop: '12px', borderTop: '1px solid var(--admin-border)' }}>
                    <div
                      style={{
                        fontSize: '0.7rem',
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        letterSpacing: '0.07em',
                        color: 'var(--text-secondary)',
                        marginBottom: '10px',
                      }}
                    >
                      Records by Cemetery Section
                    </div>
                    <div className={styles.sectionList}>
                      {data.sectionDistribution.slice(0, 5).map((s) => (
                        <div key={s.section} className={styles.sectionRow}>
                          <div className={styles.sectionRowHead}>
                            <span>{s.section}</span>
                            <span className={styles.tdNumeric} style={{ color: 'var(--primary-text)' }}>
                              {s.count} ({s.sharePct}%)
                            </span>
                          </div>
                          <div className={styles.causeBarTrack}>
                            <div
                              className={styles.causeBarFill}
                              style={{
                                width: `${Math.max(4, s.sharePct)}%`,
                                background: 'var(--primary-secondary)',
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Yearly Comparison Table */}
            <div className={styles.panel}>
              <div className={styles.panelHead}>
                <div className={styles.panelHeadTitle}>
                  <h3>Yearly Death Comparison</h3>
                  <p>Compare annual volumes, year-over-year trends, and leading causes</p>
                </div>
                <select
                  className={styles.selectInput}
                  value={yearTableSort}
                  onChange={(e) => setYearTableSort(e.target.value as YearTableSort)}
                >
                  <option value="yearDesc">Newest Year First</option>
                  <option value="yearAsc">Oldest Year First</option>
                  <option value="countDesc">Highest Deaths First</option>
                </select>
              </div>
              <div className={styles.panelBody}>
                <div className={styles.tableWrap}>
                  <table className={styles.dataTable}>
                    <thead>
                      <tr>
                        <th>Year</th>
                        <th>Total Deaths</th>
                        <th style={{ textAlign: 'right' }}>% Share</th>
                        <th style={{ textAlign: 'right' }}>YoY Change</th>
                        <th>Leading Cause</th>
                        <th style={{ textAlign: 'center' }}>Drill-Down</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedYearlyTable.map((y) => (
                        <tr
                          key={y.year}
                          className={y.isPeakYear ? styles.peakRow : undefined}
                        >
                          <td className={styles.tdNumeric}>
                            <strong>{y.year}</strong>
                            {y.isPeakYear && <span className={styles.peakPill}>Peak</span>}
                          </td>
                          <td className={styles.tdNumeric}>
                            <div className={styles.miniBarRow}>
                              <strong>{y.count}</strong>
                              <div className={styles.miniBarTrack}>
                                <div
                                  className={styles.miniBarFill}
                                  style={{
                                    width: `${Math.max(6, (y.count / maxYearlyCount) * 100)}%`,
                                  }}
                                />
                              </div>
                            </div>
                          </td>
                          <td style={{ textAlign: 'right' }} className={styles.tdNumeric}>
                            {y.shareOfTotalPct}%
                          </td>
                          <td style={{ textAlign: 'right' }} className={styles.tdNumeric}>
                            {y.yoyChangePct === null ? (
                              <span className={styles.yoyFlat}>—</span>
                            ) : y.yoyChangePct > 0 ? (
                              <span className={styles.yoyUp}>+{y.yoyChangePct}%</span>
                            ) : y.yoyChangePct < 0 ? (
                              <span className={styles.yoyDown}>{y.yoyChangePct}%</span>
                            ) : (
                              <span className={styles.yoyFlat}>0%</span>
                            )}
                          </td>
                          <td>
                            {y.topCause ? (
                              <span className={styles.causePill}>
                                {y.topCause} ({y.topCauseCount})
                              </span>
                            ) : (
                              <span className={`${styles.causePill} ${styles.causePillMuted}`}>
                                Not Recorded
                              </span>
                            )}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              className={`${styles.btnGhost} ${styles.btnCompact}`}
                              onClick={() =>
                                setSelectedYear((prev) => (prev === y.year ? null : y.year))
                              }
                            >
                              {selectedYear === y.year ? 'Selected ✓' : 'Filter'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>

          {/* Drill-Down Records Table */}
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div className={styles.panelHeadTitle}>
                <h3>
                  Analyzed Deceased Records ({drillRecords.length})
                  {selectedYear ? ` · Year ${selectedYear}` : ''}
                  {selectedCause ? ` · ${selectedCause}` : ''}
                </h3>
                <p>
                  Underlying cemetery records powering these visualizations — click any record to
                  assign or edit Cause of Death
                </p>
              </div>
              <input
                type="text"
                className={styles.searchInput}
                placeholder="Search name, ID, cause, or plot…"
                value={drillSearch}
                onChange={(e) => setDrillSearch(e.target.value)}
              />
            </div>
            <div className={styles.panelBody}>
              <div className={styles.tableWrap}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th>Deceased ID</th>
                      <th>Full Name</th>
                      <th>Date of Death / Year</th>
                      <th>Age</th>
                      <th>Grave / Section</th>
                      <th>Cause of Death</th>
                      <th style={{ textAlign: 'center' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drillRecords.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          style={{ textAlign: 'center', padding: '24px', color: 'var(--text-secondary)' }}
                        >
                          No deceased records match the current drill-down filters.
                        </td>
                      </tr>
                    ) : (
                      drillRecords.slice(0, 100).map((r) => (
                        <tr key={r.id}>
                          <td>
                            <span className={styles.refCode}>{r.refNo}</span>
                          </td>
                          <td>
                            <strong>{r.name}</strong>
                          </td>
                          <td className={styles.tdNumeric}>
                            {r.deathDate
                              ? formatDateDisplay(r.deathDate)
                              : r.deathYear
                                ? `Year ${r.deathYear}`
                                : '—'}
                          </td>
                          <td className={styles.tdNumeric}>
                            {r.ageAtDeath !== null ? `${r.ageAtDeath} yrs` : '—'}
                          </td>
                          <td>{r.graveLocation}</td>
                          <td>
                            <span
                              className={`${styles.causePill} ${
                                !r.causeOfDeath ? styles.causePillMuted : ''
                              }`}
                            >
                              {r.normalizedCause}
                            </span>
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <div style={{ display: 'inline-flex', gap: '6px' }}>
                              <button
                                type="button"
                                className={`${styles.btnGhost} ${styles.btnCompact}`}
                                onClick={() => openCauseManager('all', r.refNo)}
                              >
                                {r.causeOfDeath ? 'Edit Cause' : 'Set Cause'}
                              </button>
                              <Link
                                href={`/admin/deceased-information?search=${encodeURIComponent(r.name)}`}
                                className={`${styles.btnOutline} ${styles.btnCompact}`}
                              >
                                Record →
                              </Link>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      ) : null}

      {/* Quick Cause of Death Manager Modal */}
      {showCauseModal && data && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingCauses) setShowCauseModal(false);
          }}
        >
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <div>
                <h3>Assign &amp; Update Causes of Death</h3>
                <p>
                  Select a standardized category or enter a custom cause — analytics update
                  immediately upon saving
                </p>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                disabled={savingCauses}
                onClick={() => setShowCauseModal(false)}
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                  flexWrap: 'wrap',
                }}
              >
                <div className={styles.quickPills}>
                  <button
                    type="button"
                    className={`${styles.quickPill} ${
                      causeModalFilter === 'missing' ? styles.quickPillActive : ''
                    }`}
                    onClick={() => setCauseModalFilter('missing')}
                  >
                    Missing Cause ({data.summary.unspecifiedCauseCount})
                  </button>
                  <button
                    type="button"
                    className={`${styles.quickPill} ${
                      causeModalFilter === 'all' ? styles.quickPillActive : ''
                    }`}
                    onClick={() => setCauseModalFilter('all')}
                  >
                    All Records ({data.records.length})
                  </button>
                </div>
                <input
                  type="text"
                  className={styles.searchInput}
                  placeholder="Filter by name, ID, or year…"
                  value={causeModalSearch}
                  onChange={(e) => setCauseModalSearch(e.target.value)}
                />
              </div>

              <datalist id="analytics-standard-causes">
                {STANDARD_CAUSES_OF_DEATH.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>

              <div className={styles.tableWrap} style={{ maxHeight: '52vh' }}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th>Deceased Name</th>
                      <th>Year</th>
                      <th>Current Status</th>
                      <th>Cause of Death</th>
                    </tr>
                  </thead>
                  <tbody>
                    {causeModalRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          style={{ textAlign: 'center', padding: '24px', color: 'var(--text-secondary)' }}
                        >
                          {causeModalFilter === 'missing'
                            ? 'All records already have a recorded Cause of Death!'
                            : 'No matching records found.'}
                        </td>
                      </tr>
                    ) : (
                      causeModalRows.map((r) => {
                        const currentVal =
                          draftCauses[r.id] !== undefined
                            ? draftCauses[r.id]!
                            : r.causeOfDeath || '';
                        return (
                          <tr key={r.id}>
                            <td>
                              <strong>{r.name}</strong>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>{r.refNo}</div>
                            </td>
                            <td className={styles.tdNumeric}>{r.deathYear || '—'}</td>
                            <td>
                              <span
                                className={`${styles.causePill} ${
                                  !r.causeOfDeath ? styles.causePillMuted : ''
                                }`}
                              >
                                {r.causeOfDeath || 'Not Recorded'}
                              </span>
                            </td>
                            <td>
                              <input
                                type="text"
                                list="analytics-standard-causes"
                                className={styles.causeInput}
                                value={currentVal}
                                placeholder="Choose or type cause of death…"
                                onChange={(e) =>
                                  setDraftCauses((prev) => ({
                                    ...prev,
                                    [r.id]: e.target.value,
                                  }))
                                }
                              />
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            <div className={styles.modalFooter}>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                {dirtyCauseEntries.length > 0
                  ? `${dirtyCauseEntries.length} pending ${dirtyCauseEntries.length === 1 ? 'change' : 'changes'}`
                  : 'No unsaved changes'}
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className={styles.btnGhost}
                  disabled={savingCauses}
                  onClick={() => setShowCauseModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.btnGold}
                  disabled={savingCauses || dirtyCauseEntries.length === 0}
                  onClick={handleSaveCauses}
                >
                  {savingCauses
                    ? 'Saving…'
                    : `Save ${dirtyCauseEntries.length || ''} ${dirtyCauseEntries.length === 1 ? 'Change' : 'Changes'}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
