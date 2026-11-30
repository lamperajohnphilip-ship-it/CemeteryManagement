'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import styles from './page.module.css';
import { getDeceasedRecords } from '../../../actions/deceased';
import { getPendingInquiriesCount } from '../../../actions/inquiry';
import { getPayorSummaryStats } from '../../../actions/payors';
import { getMortalityAnalytics } from '../../../actions/analytics';

interface DeceasedRecord {
  id: string;
  REF_NO: string;
  NAME_OF_DECEASED: string;
  PAYORS_NAME: string;
  DATE_OF_DEATH?: string | Date | null;
  graveLocation?: string | null;
  sectionBlock?: string | null;
  STATUS: string;
  PAID: number;
  createdAt: string | Date;
}

interface PayorStats {
  totalPayors: number;
  totalDeceasedPersons: number;
  totalDeceasedUnderPayors: number;
  assignedDeceasedCount: number;
  unassignedDeceasedCount: number;
  overduePayorsCount: number;
  totalOutstandingRentalBalances: number;
  totalRentalCollected: number;
  paidRecordsCount: number;
  partialRecordsCount: number;
  unpaidRecordsCount: number;
}

interface AnalyticsMiniSummary {
  peakYear: { year: number; count: number; shareOfTotalPct: number } | null;
  leadingCause: { cause: string; count: number } | null;
  causeCompletenessPct: number;
  recordedCauseCount: number;
  totalDeaths: number;
}

export default function AdminDashboardPage() {
  const [records, setRecords] = useState<DeceasedRecord[]>([]);
  const [pendingInquiriesCount, setPendingInquiriesCount] = useState(0);
  const [payorStats, setPayorStats] = useState<PayorStats | null>(null);
  const [analyticsSummary, setAnalyticsSummary] = useState<AnalyticsMiniSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const [recordsRes, inquiriesRes, payorRes, analyticsRes] = await Promise.allSettled([
        getDeceasedRecords(),
        getPendingInquiriesCount(),
        getPayorSummaryStats(),
        getMortalityAnalytics(),
      ]);

      if (
        recordsRes.status === 'fulfilled' &&
        recordsRes.value?.success &&
        Array.isArray(recordsRes.value.records)
      ) {
        setRecords(recordsRes.value.records as any);
      }

      if (
        inquiriesRes.status === 'fulfilled' &&
        inquiriesRes.value?.success &&
        typeof inquiriesRes.value.count === 'number'
      ) {
        setPendingInquiriesCount(inquiriesRes.value.count);
      }

      if (payorRes.status === 'fulfilled' && payorRes.value?.success) {
        setPayorStats(payorRes.value.stats as PayorStats);
      }

      if (analyticsRes.status === 'fulfilled' && analyticsRes.value?.success && analyticsRes.value.data) {
        const s = analyticsRes.value.data.summary;
        setAnalyticsSummary({
          peakYear: s.peakYear
            ? {
                year: s.peakYear.year,
                count: s.peakYear.count,
                shareOfTotalPct: s.peakYear.shareOfTotalPct,
              }
            : null,
          leadingCause: s.leadingCause
            ? { cause: s.leadingCause.cause, count: s.leadingCause.count }
            : null,
          causeCompletenessPct: s.causeCompletenessPct,
          recordedCauseCount: s.recordedCauseCount,
          totalDeaths: s.totalDeaths,
        });
      }
    } catch (e) {
      console.error('Failed to load dashboard data:', e);
    } finally {
      setLoading(false);
    }
  };

  // Derived metrics
  const totalBurials = records.length;
  const totalCollected = useMemo(() => {
    if (payorStats && typeof payorStats.totalRentalCollected === 'number') {
      return payorStats.totalRentalCollected;
    }
    return records.reduce((sum, r) => sum + (r.PAID || 0), 0);
  }, [records, payorStats]);

  const recentRecords = useMemo(
    () =>
      [...records]
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 6),
    [records]
  );

  const accountHealth = useMemo(() => {
    const paid = payorStats?.paidRecordsCount ?? records.filter((r) => (r.STATUS || '').toUpperCase() === 'PAID').length;
    const partial = payorStats?.partialRecordsCount ?? records.filter((r) => (r.STATUS || '').toUpperCase() === 'PARTIAL').length;
    const unpaid = payorStats?.unpaidRecordsCount ?? Math.max(0, totalBurials - paid - partial);
    const total = Math.max(1, paid + partial + unpaid);
    return {
      paid,
      partial,
      unpaid,
      paidPct: Math.round((paid / total) * 100),
      partialPct: Math.round((partial / total) * 100),
      unpaidPct: Math.round((unpaid / total) * 100),
    };
  }, [payorStats, records, totalBurials]);

  const getStatusBadge = (status: string) => {
    const s = (status || '').toUpperCase();
    if (s === 'PAID') return { text: 'Paid', cls: styles.badgePaid };
    if (s === 'PARTIAL') return { text: 'Partial', cls: styles.badgePartial };
    return { text: 'Unpaid', cls: styles.badgePending };
  };

  const formatDate = (dateStr?: string | Date | null) => {
    if (!dateStr) return '—';
    try {
      return new Date(dateStr).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        timeZone: 'UTC',
      });
    } catch {
      return String(dateStr);
    }
  };

  const outstandingBal = payorStats?.totalOutstandingRentalBalances ?? 0;
  const overduePayors = payorStats?.overduePayorsCount ?? 0;

  return (
    <div className={styles.dashboardWrap}>
      {/* Unified Executive Page Header */}
      <div className={styles.secHeader}>
        <div className={styles.secHeaderText}>
          <h3>Cemetery Overview</h3>
          <p>
            Executive summary of burial records, payor accounts, inquiries, and mortality analytics
          </p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.btnGhost}
            disabled={loading}
            onClick={loadData}
          >
            {loading ? 'Refreshing…' : '↻ Refresh'}
          </button>
          <Link href="/admin/analytics" className={styles.btnOutline}>
            Analytics →
          </Link>
          <Link href="/admin/deceased-information" className={styles.btnGold}>
            Manage Deceased
          </Link>
        </div>
      </div>

      {/* Symmetrical 4-Card Primary KPI Grid */}
      <div className={styles.kpiGrid4}>
        <Link href="/admin/deceased-information" className={`${styles.kpiCard} ${styles.kpiGold}`}>
          <div className={styles.kpiHead}>
            <span className={styles.kpiLabel}>Total Burials</span>
            <span className={styles.kpiTag}>Active</span>
          </div>
          <div className={styles.kpiNum}>{loading ? '…' : totalBurials.toLocaleString()}</div>
          <div className={styles.kpiSub}>
            {payorStats
              ? `${payorStats.assignedDeceasedCount} linked to payors · ${payorStats.unassignedDeceasedCount} unassigned`
              : 'Registered deceased records'}
          </div>
        </Link>

        <Link
          href="/admin/inquiries"
          className={`${styles.kpiCard} ${pendingInquiriesCount > 0 ? styles.kpiAmber : styles.kpiNeutral}`}
        >
          <div className={styles.kpiHead}>
            <span className={styles.kpiLabel}>Pending Inquiries</span>
            <span className={pendingInquiriesCount > 0 ? styles.kpiTagAmber : styles.kpiTag}>
              {pendingInquiriesCount > 0 ? 'Action Needed' : 'Clear'}
            </span>
          </div>
          <div className={styles.kpiNum}>{loading ? '…' : pendingInquiriesCount}</div>
          <div className={styles.kpiSub}>
            {pendingInquiriesCount > 0
              ? 'Awaiting admin review & verification'
              : 'All burial inquiries reviewed'}
          </div>
        </Link>

        <Link href="/admin/payment-records" className={`${styles.kpiCard} ${styles.kpiGreen}`}>
          <div className={styles.kpiHead}>
            <span className={styles.kpiLabel}>Total Collected</span>
            <span className={styles.kpiTagGreen}>Verified</span>
          </div>
          <div className={styles.kpiNum}>
            {loading ? '…' : `₱${totalCollected.toLocaleString()}`}
          </div>
          <div className={styles.kpiSub}>
            {payorStats
              ? `${payorStats.totalPayors} registered payor accounts`
              : 'Recorded cemetery payments'}
          </div>
        </Link>

        <Link
          href="/admin/payment-records"
          className={`${styles.kpiCard} ${outstandingBal > 0 ? styles.kpiRose : styles.kpiGreen}`}
        >
          <div className={styles.kpiHead}>
            <span className={styles.kpiLabel}>Outstanding Balances</span>
            <span className={outstandingBal > 0 ? styles.kpiTagRose : styles.kpiTagGreen}>
              {outstandingBal > 0 ? `${overduePayors} Overdue` : 'Cleared'}
            </span>
          </div>
          <div
            className={`${styles.kpiNum} ${
              outstandingBal > 0 ? styles.kpiNumRose : styles.kpiNumGreen
            }`}
          >
            {loading ? '…' : outstandingBal === 0 ? '₱0' : `₱${outstandingBal.toLocaleString()}`}
          </div>
          <div className={styles.kpiSub}>
            {outstandingBal === 0
              ? 'All rental accounts currently up to date'
              : `Across ${overduePayors} overdue payor ${overduePayors === 1 ? 'account' : 'accounts'}`}
          </div>
        </Link>
      </div>

      {/* Symmetrical 4-Tile Secondary Metrics Strip */}
      <div className={styles.metricStrip}>
        <Link href="/admin/sms" className={styles.metricTile}>
          <span className={styles.metricTileLabel}>Registered Payors</span>
          <strong className={styles.metricTileVal}>
            {loading ? '…' : (payorStats?.totalPayors ?? 0)}
          </strong>
          <span className={styles.metricTileSub}>Open SMS directory →</span>
        </Link>

        <Link href="/admin/payment-records" className={styles.metricTile}>
          <span className={styles.metricTileLabel}>Overdue Payors</span>
          <strong
            className={`${styles.metricTileVal} ${
              overduePayors > 0 ? styles.metricValDanger : styles.metricValOk
            }`}
          >
            {loading ? '…' : overduePayors}
          </strong>
          <span className={styles.metricTileSub}>
            {overduePayors === 0 ? 'No overdue accounts' : 'Review balances →'}
          </span>
        </Link>

        <Link href="/admin/analytics" className={styles.metricTile}>
          <span className={styles.metricTileLabel}>Peak Mortality Year</span>
          <strong className={styles.metricTileVal}>
            {loading ? '…' : analyticsSummary?.peakYear ? analyticsSummary.peakYear.year : '—'}
          </strong>
          <span className={styles.metricTileSub}>
            {analyticsSummary?.peakYear
              ? `${analyticsSummary.peakYear.count} deaths (${analyticsSummary.peakYear.shareOfTotalPct}%)`
              : 'View trend analytics →'}
          </span>
        </Link>

        <Link href="/admin/analytics" className={styles.metricTile}>
          <span className={styles.metricTileLabel}>Leading Cause of Death</span>
          <strong className={styles.metricTileValSm}>
            {loading
              ? '…'
              : analyticsSummary?.leadingCause
                ? analyticsSummary.leadingCause.cause
                : 'Not Recorded'}
          </strong>
          <span className={styles.metricTileSub}>
            {analyticsSummary?.leadingCause
              ? `${analyticsSummary.leadingCause.count} recorded cases`
              : 'Assign causes in Analytics →'}
          </span>
        </Link>
      </div>

      {/* Conditional Overdue Alert Banner */}
      {!loading && payorStats && payorStats.overduePayorsCount > 0 && (
        <div className={styles.alertBanner}>
          <span>
            <strong>{payorStats.overduePayorsCount} payors</strong> have unpaid rental balances
            totaling{' '}
            <strong>₱{payorStats.totalOutstandingRentalBalances.toLocaleString()}</strong>.
          </span>
          <Link href="/admin/payment-records" className={styles.alertLink}>
            Review Payment Records →
          </Link>
        </div>
      )}

      {/* Main Balanced Two-Column Content Grid */}
      <div className={styles.dashboardGrid}>
        {/* Left: Recent Burial Records Table */}
        <div className={styles.panel}>
          <div className={styles.panelHead}>
            <div>
              <h4>Recent Burial Records</h4>
              <p>Latest deceased entries registered in the cemetery database</p>
            </div>
            <Link href="/admin/deceased-information" className={styles.panelActionLink}>
              View All ({totalBurials}) →
            </Link>
          </div>
          <div className={styles.tblWrap}>
            <table className={styles.overviewTable}>
              <thead>
                <tr>
                  <th>Deceased Person</th>
                  <th>Grave / Lot</th>
                  <th>Date of Death</th>
                  <th>Responsible Payor</th>
                  <th style={{ textAlign: 'right' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={5} className={styles.emptyCell}>
                      Loading recent burial records…
                    </td>
                  </tr>
                ) : recentRecords.length === 0 ? (
                  <tr>
                    <td colSpan={5} className={styles.emptyCell}>
                      No burial records found yet. Add a record in Deceased Information.
                    </td>
                  </tr>
                ) : (
                  recentRecords.map((record) => {
                    const badge = getStatusBadge(record.STATUS);
                    return (
                      <tr key={record.id} className={styles.tr}>
                        <td>
                          <div className={styles.cellMain}>{record.NAME_OF_DECEASED || '—'}</div>
                          <div className={styles.cellRef}>{record.REF_NO}</div>
                        </td>
                        <td>
                          <span className={styles.plotPill}>
                            {record.graveLocation || record.sectionBlock || 'Unassigned'}
                          </span>
                        </td>
                        <td className={styles.tdNumeric}>{formatDate(record.DATE_OF_DEATH)}</td>
                        <td className={styles.cellPayor}>{record.PAYORS_NAME || 'Unassigned'}</td>
                        <td style={{ textAlign: 'right' }}>
                          <span className={badge.cls}>{badge.text}</span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Account Health & Quick Shortcuts */}
        <div className={styles.rightStack}>
          {/* Account & Data Health Panel */}
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h4>Account &amp; Data Health</h4>
                <p>Live status breakdown across active records</p>
              </div>
            </div>
            <div className={styles.healthBody}>
              <div className={styles.healthBlock}>
                <div className={styles.healthRowHead}>
                  <span>Rental Payment Standing</span>
                  <strong className={styles.healthPct}>{accountHealth.paidPct}% Paid</strong>
                </div>
                <div className={styles.stackedBar}>
                  {accountHealth.paidPct > 0 && (
                    <div
                      className={styles.barPaid}
                      style={{ width: `${accountHealth.paidPct}%` }}
                      title={`Paid: ${accountHealth.paid}`}
                    />
                  )}
                  {accountHealth.partialPct > 0 && (
                    <div
                      className={styles.barPartial}
                      style={{ width: `${accountHealth.partialPct}%` }}
                      title={`Partial: ${accountHealth.partial}`}
                    />
                  )}
                  {accountHealth.unpaidPct > 0 && (
                    <div
                      className={styles.barUnpaid}
                      style={{ width: `${accountHealth.unpaidPct}%` }}
                      title={`Unpaid: ${accountHealth.unpaid}`}
                    />
                  )}
                </div>
                <div className={styles.healthLegend}>
                  <span>
                    <i className={`${styles.dot} ${styles.dotPaid}`} /> Paid ({accountHealth.paid})
                  </span>
                  <span>
                    <i className={`${styles.dot} ${styles.dotPartial}`} /> Partial (
                    {accountHealth.partial})
                  </span>
                  <span>
                    <i className={`${styles.dot} ${styles.dotUnpaid}`} /> Unpaid (
                    {accountHealth.unpaid})
                  </span>
                </div>
              </div>

              <div className={styles.healthDivider} />

              <div className={styles.healthBlock}>
                <div className={styles.healthRowHead}>
                  <span>Cause of Death Coverage</span>
                  <strong className={styles.healthPct}>
                    {analyticsSummary ? `${analyticsSummary.causeCompletenessPct}%` : '—'}
                  </strong>
                </div>
                <div className={styles.stackedBar}>
                  <div
                    className={styles.barGold}
                    style={{
                      width: `${Math.min(100, analyticsSummary?.causeCompletenessPct ?? 0)}%`,
                    }}
                  />
                </div>
                <div className={styles.healthFoot}>
                  <span>
                    {analyticsSummary
                      ? `${analyticsSummary.recordedCauseCount} of ${analyticsSummary.totalDeaths} records classified`
                      : 'Analytics status'}
                  </span>
                  <Link href="/admin/analytics" className={styles.inlineLink}>
                    Update →
                  </Link>
                </div>
              </div>
            </div>
          </div>

          {/* Quick Actions Panel */}
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h4>Quick Actions</h4>
                <p>Jump directly to common administrative tasks</p>
              </div>
            </div>
            <div className={styles.quickGrid}>
              <Link href="/admin/payment-records" className={styles.quickTile}>
                <span className={styles.quickTitle}>Payment Records</span>
                <span className={styles.quickDesc}>Log manual payment &amp; receipts</span>
              </Link>
              <Link href="/admin/sms" className={styles.quickTile}>
                <span className={styles.quickTitle}>SMS Notifications</span>
                <span className={styles.quickDesc}>Message payors &amp; view details</span>
              </Link>
              <Link href="/admin/inquiries" className={styles.quickTile}>
                <span className={styles.quickTitle}>Burial Inquiries</span>
                <span className={styles.quickDesc}>
                  {pendingInquiriesCount > 0
                    ? `${pendingInquiriesCount} pending review`
                    : 'View & approve requests'}
                </span>
              </Link>
              <Link href="/admin/grave-mapping" className={styles.quickTile}>
                <span className={styles.quickTitle}>Grave Map</span>
                <span className={styles.quickDesc}>Inspect sections &amp; plot locations</span>
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
