'use client';

import { useState, useEffect } from 'react';
import styles from './page.module.css';
import {
  getPayors,
  getPayorSummaryStats,
  recordPayorRentalPayment,
  updatePayor,
  updateDeceasedGraveAndRelationship,
  type PayorRecordItem,
  type DeceasedRelativeItem,
} from '../../../actions/payors';
import { sendSmsNotification } from '../../../actions/sms';

export default function PayorsPage() {
  const [payors, setPayors] = useState<PayorRecordItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('name');

  const [stats, setStats] = useState({
    totalPayors: 0,
    totalDeceasedUnderPayors: 0,
    overduePayorsCount: 0,
    totalOutstandingRentalBalances: 0,
    totalRentalCollected: 0,
  });

  // Modal 1: Deceased Relatives Breakdown Modal
  const [selectedPayor, setSelectedPayor] = useState<PayorRecordItem | null>(null);
  const [showRelativesModal, setShowRelativesModal] = useState(false);
  const [activeModalTab, setActiveModalTab] = useState<'relatives' | 'history'>('relatives');

  // Modal 2: Record Payment Modal
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentTargetPayor, setPaymentTargetPayor] = useState<PayorRecordItem | null>(null);
  const [paymentTargetDeceased, setPaymentTargetDeceased] = useState<DeceasedRelativeItem | null>(null);
  const [payFormOR, setPayFormOR] = useState('');
  const [payFormAmount, setPayFormAmount] = useState('');
  const [payFormYear, setPayFormYear] = useState(new Date().getFullYear());
  const [payFormYearsCovered, setPayFormYearsCovered] = useState(1);
  const [payFormDate, setPayFormDate] = useState(new Date().toISOString().split('T')[0]);
  const [payFormMethod, setPayFormMethod] = useState('Cash');
  const [payFormRemarks, setPayFormRemarks] = useState('');
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);

  // Modal 3: SMS Reminder Modal
  const [showSmsModal, setShowSmsModal] = useState(false);
  const [smsPayor, setSmsPayor] = useState<PayorRecordItem | null>(null);
  const [smsMessage, setSmsMessage] = useState('');
  const [isSendingSms, setIsSendingSms] = useState(false);

  // Modal 4: Edit Grave / Relationship Modal
  const [showEditGraveModal, setShowEditGraveModal] = useState(false);
  const [editDeceased, setEditDeceased] = useState<DeceasedRelativeItem | null>(null);
  const [editGraveLoc, setEditGraveLoc] = useState('');
  const [editRel, setEditRel] = useState('');
  const [editRate, setEditRate] = useState(500);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const [pRes, sRes] = await Promise.all([
        getPayors(),
        getPayorSummaryStats(),
      ]);

      if (pRes.success && pRes.payors) {
        setPayors(pRes.payors);
      }
      if (sRes.success && sRes.stats) {
        setStats(sRes.stats);
      }
    } catch (err) {
      console.error('Failed to load payor records:', err);
    } finally {
      setLoading(false);
    }
  };

  // ── Filter and sort payors ──
  const filteredPayors = payors
    .filter(p => {
      if (statusFilter !== 'all' && p.paymentStatus.toLowerCase() !== statusFilter.toLowerCase()) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = p.name.toLowerCase().includes(q);
        const matchContact = p.contactNo.toLowerCase().includes(q);
        const matchAddress = p.address.toLowerCase().includes(q);
        const matchDeceased = p.deceasedList.some(
          d => d.name.toLowerCase().includes(q) || d.graveLocation.toLowerCase().includes(q)
        );
        return matchName || matchContact || matchAddress || matchDeceased;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'deceasedCount') return b.deceasedCount - a.deceasedCount;
      if (sortBy === 'balance') return b.totalOutstandingBalance - a.totalOutstandingBalance;
      if (sortBy === 'unpaidYears') return b.totalUnpaidYears - a.totalUnpaidYears;
      return 0;
    });

  // ── Open Modals ──
  const openRelativesModal = (p: PayorRecordItem, tab: 'relatives' | 'history' = 'relatives') => {
    setSelectedPayor(p);
    setActiveModalTab(tab);
    setShowRelativesModal(true);
  };

  const openPaymentModal = (p: PayorRecordItem, d?: DeceasedRelativeItem) => {
    setPaymentTargetPayor(p);
    const target = d || p.deceasedList[0] || null;
    setPaymentTargetDeceased(target);

    const defaultAmount = target ? target.annualRentalRate : 500;
    setPayFormAmount(defaultAmount.toString());
    setPayFormYear(new Date().getFullYear());
    setPayFormYearsCovered(1);
    setPayFormOR('');
    setPayFormRemarks('');
    setPayFormDate(new Date().toISOString().split('T')[0]);
    setShowPaymentModal(true);
  };

  const handleDeceasedSelectInPayment = (deceasedId: string) => {
    if (!paymentTargetPayor) return;
    const found = paymentTargetPayor.deceasedList.find(d => d.id === deceasedId) || null;
    setPaymentTargetDeceased(found);
    if (found) {
      setPayFormAmount(found.annualRentalRate.toString());
    }
  };

  const handleYearsCoveredChange = (years: number) => {
    setPayFormYearsCovered(years);
    const rate = paymentTargetDeceased ? paymentTargetDeceased.annualRentalRate : 500;
    setPayFormAmount((years * rate).toString());
  };

  const handleSavePayment = async () => {
    if (!paymentTargetPayor || !paymentTargetDeceased) {
      alert('Please select a payor and deceased relative.');
      return;
    }
    if (!payFormOR.trim()) {
      alert('Please provide an Official Receipt (OR) Number.');
      return;
    }
    const amt = parseFloat(payFormAmount);
    if (isNaN(amt) || amt <= 0) {
      alert('Please enter a valid payment amount.');
      return;
    }

    setIsSubmittingPayment(true);
    try {
      const res = await recordPayorRentalPayment({
        payorId: paymentTargetPayor.id,
        deceasedRecordId: paymentTargetDeceased.id,
        orNo: payFormOR.trim(),
        amountPaid: amt,
        yearPaid: payFormYear,
        yearsCovered: payFormYearsCovered,
        paymentDate: payFormDate,
        method: payFormMethod,
        remarks: payFormRemarks.trim(),
      });

      if (res.success) {
        alert(`✅ Payment of ₱${amt.toLocaleString()} recorded successfully for ${paymentTargetDeceased.name}!`);
        setShowPaymentModal(false);
        setShowRelativesModal(false);
        await loadData();
      } else {
        alert(`Error: ${res.error || 'Failed to record payment.'}`);
      }
    } catch (err: any) {
      alert(`Error saving payment: ${err?.message || 'Server error'}`);
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  const openSmsModal = (p: PayorRecordItem) => {
    setSmsPayor(p);
    const deceasedNames = p.deceasedList.map(d => d.name).join(', ');
    const msg = `Good day, ${p.name}. Friendly reminder from Municipality of Jasaan Cemetery Office regarding cemetery rental payment for (${deceasedNames}). Outstanding balance: ₱${p.totalOutstandingBalance.toLocaleString()}. Please settle at your earliest convenience. Thank you.`;
    setSmsMessage(msg);
    setShowSmsModal(true);
  };

  const handleSendSms = async () => {
    if (!smsPayor) return;
    if (!smsPayor.contactNo || smsPayor.contactNo === '—' || smsPayor.contactNo === 'N/A') {
      alert('This payor does not have a registered contact number.');
      return;
    }

    setIsSendingSms(true);
    try {
      const res = await sendSmsNotification({
        recipient: smsPayor.contactNo,
        recipientName: smsPayor.name,
        message: smsMessage,
        type: 'PAYMENT_REMINDER',
        sentBy: 'Admin Superuser',
      });

      if (res.success) {
        alert(`✅ SMS reminder sent to ${smsPayor.name} (${smsPayor.contactNo}) via Semaphore!`);
        setShowSmsModal(false);
      } else {
        alert(`Warning: ${res.error || 'Failed to send SMS.'}`);
      }
    } catch (err: any) {
      alert(`Error sending SMS: ${err?.message || 'Server error'}`);
    } finally {
      setIsSendingSms(false);
    }
  };

  const openEditGrave = (d: DeceasedRelativeItem) => {
    setEditDeceased(d);
    setEditGraveLoc(d.graveLocation);
    setEditRel(d.relationship);
    setEditRate(d.annualRentalRate || 500);
    setShowEditGraveModal(true);
  };

  const handleSaveGraveEdit = async () => {
    if (!editDeceased) return;
    try {
      const res = await updateDeceasedGraveAndRelationship(editDeceased.id, {
        graveLocation: editGraveLoc,
        relationship: editRel,
        annualRentalRate: editRate,
      });

      if (res.success) {
        alert('✅ Grave and relationship updated successfully!');
        setShowEditGraveModal(false);
        await loadData();
        if (selectedPayor) {
          // Update selectedPayor view
          const updatedP = payors.find(p => p.id === selectedPayor.id);
          if (updatedP) setSelectedPayor(updatedP);
        }
      } else {
        alert(`Error: ${res.error || 'Failed to update.'}`);
      }
    } catch (err: any) {
      alert(`Error updating: ${err?.message}`);
    }
  };

  const exportCSV = () => {
    const headers = [
      'PAYOR NAME',
      'CONTACT NO',
      'ADDRESS',
      'DECEASED COUNT',
      'DECEASED NAMES',
      'GRAVE LOCATIONS',
      'LAST PAYMENT YEAR',
      'UNPAID YEARS',
      'OUTSTANDING BALANCE',
      'STATUS',
    ];

    const rows = filteredPayors.map(p => [
      `"${p.name.replace(/"/g, '""')}"`,
      `"${p.contactNo}"`,
      `"${p.address.replace(/"/g, '""')}"`,
      p.deceasedCount,
      `"${p.deceasedList.map(d => d.name).join('; ')}"`,
      `"${p.deceasedList.map(d => `${d.name}: ${d.graveLocation}`).join('; ')}"`,
      p.latestPaymentYear,
      `"${p.totalUnpaidYears > 0 ? `${p.totalUnpaidYears} yrs (${p.deceasedList.map(d => d.unpaidYearsRange).join(', ')})` : 'Fully Paid'}"`,
      p.totalOutstandingBalance,
      p.paymentStatus,
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Payor_Rental_Report_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className={styles.container}>
      {/* ── Page Header ── */}
      <div className={styles.header}>
        <div className={styles.titleArea}>
          <h2>Payor Management & Rental Monitoring</h2>
          <p>Monitor each payor&apos;s payment responsibilities, deceased relatives, and outstanding cemetery rental fees.</p>
        </div>
        <div className={styles.headerActions}>
          <button className={styles.btnSecondary} onClick={exportCSV} title="Export CSV Report">
            📥 Export Report (CSV)
          </button>
          <button className={styles.btnPrimary} onClick={loadData} title="Refresh records">
            🔄 Refresh
          </button>
        </div>
      </div>

      {/* ── Summary Stats Cards (Requirement 5) ── */}
      <div className={styles.statsGrid}>
        <div className={styles.statCard}>
          <div className={styles.statCardTop}>
            <span className={styles.statLabel}>Total Payors</span>
            <span className={styles.statIcon}>👥</span>
          </div>
          <div className={styles.statValue}>{loading ? '…' : stats.totalPayors}</div>
          <div className={styles.statSub}>Active registered payors</div>
        </div>

        <div className={styles.statCard}>
          <div className={styles.statCardTop}>
            <span className={styles.statLabel}>Deceased Under Payors</span>
            <span className={styles.statIcon}>⚰️</span>
          </div>
          <div className={styles.statValue}>{loading ? '…' : stats.totalDeceasedUnderPayors}</div>
          <div className={styles.statSub}>Total relatives managed across payors</div>
        </div>

        <div className={`${styles.statCard} ${styles.statCardOverdue}`}>
          <div className={styles.statCardTop}>
            <span className={styles.statLabel} style={{ color: '#fca5a5' }}>Overdue Payors</span>
            <span className={styles.statIcon}>⚠️</span>
          </div>
          <div className={styles.statValue}>{loading ? '…' : stats.overduePayorsCount}</div>
          <div className={styles.statSub} style={{ color: '#f87171' }}>Payors with unpaid rental years</div>
        </div>

        <div className={`${styles.statCard} ${styles.statCardBalance}`}>
          <div className={styles.statCardTop}>
            <span className={styles.statLabel} style={{ color: '#fde68a' }}>Outstanding Rental Balance</span>
            <span className={styles.statIcon}>💰</span>
          </div>
          <div className={styles.statValue}>
            {loading ? '…' : `₱${stats.totalOutstandingRentalBalances.toLocaleString()}`}
          </div>
          <div className={styles.statSub} style={{ color: '#fbbf24' }}>Total accumulated rental due</div>
        </div>
      </div>

      {/* ── Search & Filter Toolbar ── */}
      <div className={styles.toolbar}>
        <div className={styles.searchWrap}>
          <span className={styles.searchIcon}>🔍</span>
          <input
            type="text"
            className={styles.searchInput}
            placeholder="Search payor name, contact, deceased relative, plot..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </div>

        <div className={styles.filterGroup}>
          <select
            className={styles.selectInput}
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
          >
            <option value="all">All Payment Statuses</option>
            <option value="overdue">Overdue Only</option>
            <option value="paid">Paid / Up to Date</option>
          </select>

          <select
            className={styles.selectInput}
            value={sortBy}
            onChange={e => setSortBy(e.target.value)}
          >
            <option value="name">Sort by Payor Name (A–Z)</option>
            <option value="deceasedCount">Most Deceased Relatives</option>
            <option value="balance">Highest Outstanding Balance</option>
            <option value="unpaidYears">Most Unpaid Years</option>
          </select>
        </div>
      </div>

      {/* ── Payors Table ── */}
      <div className={styles.tableWrap}>
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Payor Information</th>
                <th>Deceased Persons Responsible</th>
                <th>Grave Locations</th>
                <th>Last Payment Covered</th>
                <th>Unpaid Years Tracking</th>
                <th>Total Balance Due</th>
                <th>Status</th>
                <th style={{ textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '50px', color: '#9ca3af' }}>
                    ⏳ Loading payors and rental calculations…
                  </td>
                </tr>
              ) : filteredPayors.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '50px', color: '#9ca3af' }}>
                    No payors found matching your search.
                  </td>
                </tr>
              ) : (
                filteredPayors.map(p => (
                  <tr key={p.id}>
                    {/* Payor Name & Contact */}
                    <td>
                      <div className={styles.payorNameCell}>
                        <span className={styles.payorName}>{p.name}</span>
                        <span className={styles.payorContact}>
                          📞 {p.contactNo} · 📍 {p.address}
                        </span>
                      </div>
                    </td>

                    {/* Number of Deceased Persons per Payor (CLICKABLE) */}
                    <td>
                      <div>
                        <button
                          type="button"
                          className={styles.deceasedCountBadge}
                          onClick={() => openRelativesModal(p)}
                          title="Click to view full list of deceased persons"
                        >
                          <span>⚰️</span>
                          <span>{p.deceasedCount} {p.deceasedCount === 1 ? 'Deceased' : 'Deceased Persons'}</span>
                          <span style={{ fontSize: '0.65rem', opacity: 0.8 }}>↗</span>
                        </button>
                        <div className={styles.deceasedPreviewList} title={p.deceasedList.map(d => d.name).join(', ')}>
                          {p.deceasedList.map(d => d.name).join(', ') || 'No deceased linked'}
                        </div>
                      </div>
                    </td>

                    {/* Grave / Lot Locations */}
                    <td>
                      <div style={{ maxWidth: '170px' }}>
                        {p.deceasedList.slice(0, 2).map(d => (
                          <span key={d.id} className={styles.gravePill} title={`${d.name}: ${d.graveLocation}`}>
                            {d.graveLocation}
                          </span>
                        ))}
                        {p.deceasedList.length > 2 && (
                          <span
                            className={styles.gravePill}
                            style={{ background: '#252932', cursor: 'pointer' }}
                            onClick={() => openRelativesModal(p)}
                          >
                            +{p.deceasedList.length - 2} more
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Last Payment Date & Year Covered */}
                    <td>
                      <div style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                        {p.latestPaymentYear ? `Year ${p.latestPaymentYear}` : '—'}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: '#9ca3af' }}>
                        {p.lastPaymentDate ? `Paid on ${p.lastPaymentDate}` : 'No date recorded'}
                      </div>
                    </td>

                    {/* Unpaid Rental Years Tracking */}
                    <td>
                      {p.totalUnpaidYears > 0 ? (
                        <div>
                          <span className={styles.unpaidYearsHighlight}>
                            {p.totalUnpaidYears} {p.totalUnpaidYears === 1 ? 'Year' : 'Years'} Unpaid
                          </span>
                          <div className={styles.unpaidYearsRange}>
                            {p.deceasedList[0]?.unpaidYearsRange || 'Overdue'}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <span style={{ color: '#4ade80', fontWeight: 700, fontSize: '0.82rem' }}>
                            ✓ Up to Date
                          </span>
                          <div style={{ fontSize: '0.68rem', color: '#9ca3af' }}>No unpaid years</div>
                        </div>
                      )}
                    </td>

                    {/* Total Outstanding Balance */}
                    <td>
                      <div className={styles.outstandingAmount}>
                        ₱{p.totalOutstandingBalance.toLocaleString()}
                      </div>
                      <div style={{ fontSize: '0.68rem', color: '#9ca3af' }}>
                        {p.deceasedCount} {p.deceasedCount === 1 ? 'grave' : 'graves'} (₱500/yr)
                      </div>
                    </td>

                    {/* Payment Status */}
                    <td>
                      {p.paymentStatus === 'Overdue' ? (
                        <span className={styles.badgeOverdue}>⚠️ OVERDUE</span>
                      ) : (
                        <span className={styles.badgePaid}>✓ PAID</span>
                      )}
                    </td>

                    {/* Actions */}
                    <td>
                      <div className={styles.rowActions}>
                        <button
                          type="button"
                          className={styles.btnActionSm}
                          onClick={() => openRelativesModal(p)}
                          title="View complete deceased relatives and breakdown"
                        >
                          📋 Deceased
                        </button>
                        <button
                          type="button"
                          className={`${styles.btnActionSm} ${styles.btnActionPay}`}
                          onClick={() => openPaymentModal(p)}
                          title="Record rental payment"
                        >
                          💳 Pay
                        </button>
                        <button
                          type="button"
                          className={styles.btnActionSm}
                          onClick={() => openSmsModal(p)}
                          title="Send SMS Payment Reminder"
                        >
                          💬 SMS
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════
           MODAL 1: DECEASED RELATIVES & PAYMENT MONITORING MODAL
          ══════════════════════════════════════════════════════════ */}
      {showRelativesModal && selectedPayor && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowRelativesModal(false); }}>
          <div className={`${styles.modal} ${styles.modalXl}`}>
            <div className={styles.modalHeader}>
              <h3>
                <span>👥</span> Payor Details: {selectedPayor.name}
              </h3>
              <button className={styles.modalClose} onClick={() => setShowRelativesModal(false)}>✕</button>
            </div>

            <div className={styles.modalBody}>
              {/* Payor Info Card */}
              <div className={styles.payorBanner}>
                <div>
                  <div className={styles.bannerName}>{selectedPayor.name}</div>
                  <div className={styles.bannerMeta}>
                    <span>📞 Contact: <strong>{selectedPayor.contactNo}</strong></span>
                    <span>📍 Address: <strong>{selectedPayor.address}</strong></span>
                    <span>⚰️ Responsible for: <strong>{selectedPayor.deceasedCount} Deceased Person(s)</strong></span>
                  </div>
                </div>

                <div className={styles.bannerStats}>
                  <div className={styles.bannerStatBox}>
                    <div className={styles.bannerStatLabel}>Total Unpaid Years</div>
                    <div className={styles.bannerStatValue} style={{ color: selectedPayor.totalUnpaidYears > 0 ? '#f87171' : '#4ade80' }}>
                      {selectedPayor.totalUnpaidYears} Yrs
                    </div>
                  </div>
                  <div className={styles.bannerStatBox}>
                    <div className={styles.bannerStatLabel}>Combined Outstanding</div>
                    <div className={styles.bannerStatValue}>
                      ₱{selectedPayor.totalOutstandingBalance.toLocaleString()}
                    </div>
                  </div>
                  <div className={styles.bannerStatBox}>
                    <div className={styles.bannerStatLabel}>Overall Status</div>
                    <div>
                      {selectedPayor.paymentStatus === 'Overdue' ? (
                        <span className={styles.badgeOverdue}>OVERDUE</span>
                      ) : (
                        <span className={styles.badgePaid}>PAID</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Navigation Tabs inside modal */}
              <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid #282b33', paddingBottom: '10px', marginBottom: '14px' }}>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  style={{
                    background: activeModalTab === 'relatives' ? '#2563eb' : '#1e222b',
                    color: '#ffffff',
                    border: 'none',
                  }}
                  onClick={() => setActiveModalTab('relatives')}
                >
                  ⚰️ Deceased Relatives & Graves ({selectedPayor.deceasedList.length})
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  style={{
                    background: activeModalTab === 'history' ? '#2563eb' : '#1e222b',
                    color: '#ffffff',
                    border: 'none',
                  }}
                  onClick={() => setActiveModalTab('history')}
                >
                  📜 Rental Payment History ({selectedPayor.paymentHistory.length})
                </button>
              </div>

              {/* Tab 1: Deceased Relatives Breakdown */}
              {activeModalTab === 'relatives' && (
                <div className={styles.relativesList}>
                  {selectedPayor.deceasedList.map(d => (
                    <div key={d.id} className={styles.relativeCard}>
                      <div className={styles.relativeCardHeader}>
                        <div className={styles.relativeName}>
                          <span>⚰️ {d.name}</span>
                          <span className={styles.relTag}>{d.relationship}</span>
                          {d.paymentStatus === 'Overdue' ? (
                            <span className={styles.badgeOverdue}>⚠️ Overdue: {d.unpaidYearsCount} Yrs ({d.unpaidYearsRange})</span>
                          ) : (
                            <span className={styles.badgePaid}>✓ Fully Paid</span>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button
                            type="button"
                            className={styles.btnActionSm}
                            onClick={() => openEditGrave(d)}
                            title="Edit grave location or relationship"
                          >
                            ✏️ Edit Grave/Plot
                          </button>
                          <button
                            type="button"
                            className={`${styles.btnActionSm} ${styles.btnActionPay}`}
                            onClick={() => openPaymentModal(selectedPayor, d)}
                            title="Record payment specifically for this relative"
                          >
                            💳 Record Payment
                          </button>
                        </div>
                      </div>

                      <div className={styles.relativeDetailsGrid}>
                        <div>
                          <div className={styles.detailItemLabel}>Grave / Lot Location</div>
                          <div className={styles.detailItemValue}>🪦 {d.graveLocation}</div>
                        </div>
                        <div>
                          <div className={styles.detailItemLabel}>Date of Death / Burial</div>
                          <div className={styles.detailItemValue}>{d.deathDate || `Year ${d.burialYear}`}</div>
                        </div>
                        <div>
                          <div className={styles.detailItemLabel}>Annual Rental Rate</div>
                          <div className={styles.detailItemValue}>₱{d.annualRentalRate.toLocaleString()} / year</div>
                        </div>
                        <div>
                          <div className={styles.detailItemLabel}>Last Covered Year</div>
                          <div className={styles.detailItemValue}>Year {d.lastPaymentYear}</div>
                        </div>
                        <div>
                          <div className={styles.detailItemLabel}>Unpaid Years Range</div>
                          <div className={styles.detailItemValue} style={{ color: d.unpaidYearsCount > 0 ? '#f87171' : '#4ade80' }}>
                            {d.unpaidYearsRange} ({d.unpaidYearsCount} yrs)
                          </div>
                        </div>
                        <div>
                          <div className={styles.detailItemLabel}>Outstanding Balance</div>
                          <div className={styles.detailItemValue} style={{ color: '#fbbf24' }}>
                            ₱{d.outstandingBalance.toLocaleString()}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Tab 2: Payment History */}
              {activeModalTab === 'history' && (
                <div>
                  {selectedPayor.paymentHistory.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '30px', color: '#9ca3af' }}>
                      No payment history recorded yet for this payor. Click &quot;Record Payment&quot; to add.
                    </div>
                  ) : (
                    <table className={styles.table} style={{ minWidth: '100%' }}>
                      <thead>
                        <tr>
                          <th>OR Number</th>
                          <th>Deceased Person</th>
                          <th>Amount Paid</th>
                          <th>Date Paid</th>
                          <th>Method</th>
                          <th>Remarks</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedPayor.paymentHistory.map(pay => (
                          <tr key={pay.id}>
                            <td style={{ fontWeight: 700, color: '#fbbf24' }}>{pay.orNo || pay.ref}</td>
                            <td>{pay.deceasedName}</td>
                            <td style={{ fontWeight: 700, color: '#4ade80' }}>₱{pay.amountPaid.toLocaleString()}</td>
                            <td>{pay.datePaid || '—'}</td>
                            <td>{pay.method || 'Cash'}</td>
                            <td style={{ color: '#9ca3af', fontSize: '0.74rem' }}>{pay.remarks || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>

            <div className={styles.modalFooter}>
              <button className={styles.btnSecondary} onClick={() => openSmsModal(selectedPayor)}>
                💬 Send SMS Reminder
              </button>
              <button
                className={styles.btnPrimary}
                onClick={() => openPaymentModal(selectedPayor)}
              >
                💳 Record Rental Payment
              </button>
              <button className={styles.btnSecondary} onClick={() => setShowRelativesModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
           MODAL 2: RECORD CEMETERY RENTAL PAYMENT MODAL
          ══════════════════════════════════════════════════════════ */}
      {showPaymentModal && paymentTargetPayor && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowPaymentModal(false); }}>
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <h3><span>💳</span> Record Cemetery Rental Payment</h3>
              <button className={styles.modalClose} onClick={() => setShowPaymentModal(false)}>✕</button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Payor</label>
                <input
                  type="text"
                  className={styles.formInput}
                  value={paymentTargetPayor.name}
                  disabled
                  style={{ opacity: 0.8 }}
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Select Deceased Relative</label>
                <select
                  className={styles.formInput}
                  value={paymentTargetDeceased?.id || ''}
                  onChange={e => handleDeceasedSelectInPayment(e.target.value)}
                >
                  {paymentTargetPayor.deceasedList.map(d => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.relationship}) — Grave: {d.graveLocation} (Unpaid: {d.unpaidYearsRange})
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.formRow}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Official Receipt (OR) No. *</label>
                  <input
                    type="text"
                    className={styles.formInput}
                    placeholder="e.g. OR-84920"
                    value={payFormOR}
                    onChange={e => setPayFormOR(e.target.value)}
                  />
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Payment Date *</label>
                  <input
                    type="date"
                    className={styles.formInput}
                    value={payFormDate}
                    onChange={e => setPayFormDate(e.target.value)}
                  />
                </div>
              </div>

              <div className={styles.formRow}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Years to Cover</label>
                  <select
                    className={styles.formInput}
                    value={payFormYearsCovered}
                    onChange={e => handleYearsCoveredChange(parseInt(e.target.value))}
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(y => (
                      <option key={y} value={y}>
                        {y} {y === 1 ? 'Year' : 'Years'} (₱{(y * (paymentTargetDeceased?.annualRentalRate || 500)).toLocaleString()})
                      </option>
                    ))}
                  </select>
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Target Covered Year</label>
                  <input
                    type="number"
                    className={styles.formInput}
                    value={payFormYear}
                    onChange={e => setPayFormYear(parseInt(e.target.value))}
                  />
                </div>
              </div>

              <div className={styles.formRow}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Amount Paid (₱) *</label>
                  <input
                    type="number"
                    className={styles.formInput}
                    value={payFormAmount}
                    onChange={e => setPayFormAmount(e.target.value)}
                  />
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Payment Method</label>
                  <select
                    className={styles.formInput}
                    value={payFormMethod}
                    onChange={e => setPayFormMethod(e.target.value)}
                  >
                    <option value="Cash">Cash</option>
                    <option value="GCash">GCash</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Check">Check</option>
                  </select>
                </div>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Remarks / Notes (Optional)</label>
                <input
                  type="text"
                  className={styles.formInput}
                  placeholder="e.g. Paid in full for cemetery lot rental"
                  value={payFormRemarks}
                  onChange={e => setPayFormRemarks(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.modalFooter}>
              <button
                className={styles.btnSecondary}
                onClick={() => setShowPaymentModal(false)}
                disabled={isSubmittingPayment}
              >
                Cancel
              </button>
              <button
                className={styles.btnPrimary}
                onClick={handleSavePayment}
                disabled={isSubmittingPayment}
              >
                {isSubmittingPayment ? 'Saving…' : 'Save & Issue Receipt'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
           MODAL 3: SMS PAYMENT REMINDER
          ══════════════════════════════════════════════════════════ */}
      {showSmsModal && smsPayor && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowSmsModal(false); }}>
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <h3><span>💬</span> Send Rental Reminder SMS</h3>
              <button className={styles.modalClose} onClick={() => setShowSmsModal(false)}>✕</button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Payor</label>
                <input
                  type="text"
                  className={styles.formInput}
                  value={smsPayor.name}
                  disabled
                  style={{ opacity: 0.8 }}
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Recipient Contact Number (Semaphore)</label>
                <input
                  type="text"
                  className={styles.formInput}
                  value={smsPayor.contactNo}
                  disabled
                  style={{ opacity: 0.8 }}
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Message Text</label>
                <textarea
                  className={styles.formInput}
                  rows={4}
                  value={smsMessage}
                  onChange={e => setSmsMessage(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.modalFooter}>
              <button
                className={styles.btnSecondary}
                onClick={() => setShowSmsModal(false)}
                disabled={isSendingSms}
              >
                Cancel
              </button>
              <button
                className={styles.btnPrimary}
                onClick={handleSendSms}
                disabled={isSendingSms}
              >
                {isSendingSms ? 'Sending…' : 'Send SMS via Semaphore'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
           MODAL 4: EDIT GRAVE LOCATION / RELATIONSHIP
          ══════════════════════════════════════════════════════════ */}
      {showEditGraveModal && editDeceased && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowEditGraveModal(false); }}>
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <h3><span>✏️</span> Edit Grave & Relationship: {editDeceased.name}</h3>
              <button className={styles.modalClose} onClick={() => setShowEditGraveModal(false)}>✕</button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Grave / Lot Location</label>
                <input
                  type="text"
                  className={styles.formInput}
                  value={editGraveLoc}
                  onChange={e => setEditGraveLoc(e.target.value)}
                  placeholder="e.g. Section B - Plot 14, Lower Cemetery Lot 02"
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Relationship to Payor</label>
                <select
                  className={styles.formInput}
                  value={editRel}
                  onChange={e => setEditRel(e.target.value)}
                >
                  <option value="Spouse">Spouse</option>
                  <option value="Father">Father</option>
                  <option value="Mother">Mother</option>
                  <option value="Child">Child</option>
                  <option value="Sibling">Sibling</option>
                  <option value="Grandparent">Grandparent</option>
                  <option value="Relative">Relative</option>
                </select>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Annual Rental Rate (₱ / year)</label>
                <input
                  type="number"
                  className={styles.formInput}
                  value={editRate}
                  onChange={e => setEditRate(parseFloat(e.target.value))}
                />
              </div>
            </div>

            <div className={styles.modalFooter}>
              <button className={styles.btnSecondary} onClick={() => setShowEditGraveModal(false)}>
                Cancel
              </button>
              <button className={styles.btnPrimary} onClick={handleSaveGraveEdit}>
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
