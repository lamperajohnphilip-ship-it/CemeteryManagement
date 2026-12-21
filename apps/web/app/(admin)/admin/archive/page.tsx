'use client';

import { useState, useEffect, useMemo } from 'react';
import styles from './page.module.css';
import {
  getAdminClientCache,
  setAdminClientCache,
  invalidateAdminClientCache,
} from '../../../../lib/admin-client-cache';
import { useDebouncedValue } from '../../../../lib/use-debounced-value';
import {
  getArchivedRecords,
  unarchiveDeceasedRecord,
  deleteDeceasedRecord,
  deleteMultipleDeceasedRecords,
} from '../../../actions/deceased';

interface ArchivedRecord {
  id: string;
  ref: string;
  payor: string;
  deceased: string;
  address: string;
  contact: string;
  birthDate: string;
  deathDate: string;
  graveLocation: string;
  totalAmount: number;
  amountPaid: number;
  balance: number;
  paymentStatus: string;
  remarks: string;
  archivedAt: string | null;
  archiveReason: string | null;
}

interface ArchivedPaymentItem {
  id: string;
  ref: string;
  orNo: string;
  payor: string;
  deceased: string;
  yearLabel: string;
  amountPaid: number;
  datePaid: string;
  method: string;
  archivedAt: string | null;
  archiveReason: string | null;
}

type ArchiveTab = 'deceased' | 'payments';

function fmtNum(n: number) {
  return (parseFloat(String(n)) || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtDate(d: string | null) {
  if (!d) return '—';
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return d;
  return date.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function ArchivePage() {
  const cachedArchive = getAdminClientCache<ArchivedRecord[]>('archive:list', 120_000);
  const cachedArchivePayments = getAdminClientCache<ArchivedPaymentItem[]>('archive:payments', 120_000);
  const [activeTab, setActiveTab] = useState<ArchiveTab>('deceased');
  const [records, setRecords] = useState<ArchivedRecord[]>(cachedArchive?.data ?? []);
  const [paymentRecords, setPaymentRecords] = useState<ArchivedPaymentItem[]>(cachedArchivePayments?.data ?? []);
  const [loading, setLoading] = useState(!cachedArchive && !cachedArchivePayments);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 180);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Restore states
  const [restoring, setRestoring] = useState(false);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [showRestoreModal, setShowRestoreModal] = useState(false);

  // Delete states
  const [deleting, setDeleting] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [singleDeleteRecord, setSingleDeleteRecord] = useState<ArchivedRecord | null>(null);
  const [singleDeletePayment, setSingleDeletePayment] = useState<ArchivedPaymentItem | null>(null);

  const [toastMsg, setToastMsg] = useState('');

  useEffect(() => {
    loadArchived();
  }, []);

  const filtered = useMemo(() => {
    const q = debouncedSearch.toLowerCase();
    if (!q) return records;
    return records.filter(
      (r) =>
        (r.deceased || '').toLowerCase().includes(q) ||
        (r.payor || '').toLowerCase().includes(q) ||
        (r.ref || '').toLowerCase().includes(q) ||
        (r.archiveReason || '').toLowerCase().includes(q)
    );
  }, [debouncedSearch, records]);

  const filteredPayments = useMemo(() => {
    const q = debouncedSearch.toLowerCase();
    if (!q) return paymentRecords;
    return paymentRecords.filter(
      (p) =>
        (p.deceased || '').toLowerCase().includes(q) ||
        (p.payor || '').toLowerCase().includes(q) ||
        (p.ref || '').toLowerCase().includes(q) ||
        (p.orNo || '').toLowerCase().includes(q) ||
        (p.archiveReason || '').toLowerCase().includes(q)
    );
  }, [debouncedSearch, paymentRecords]);

  const loadArchived = async (force = false) => {
    const cached = !force ? getAdminClientCache<ArchivedRecord[]>('archive:list', 120_000) : null;
    const cachedPay = !force ? getAdminClientCache<ArchivedPaymentItem[]>('archive:payments', 120_000) : null;
    if (cached) {
      setRecords(cached.data);
      setLoading(false);
    }
    if (cachedPay) {
      setPaymentRecords(cachedPay.data);
      setLoading(false);
    }
    if (cached && cachedPay && !cached.isStale && !cachedPay.isStale) {
      return;
    }
    if (!cached && !cachedPay && records.length === 0) {
      setLoading(true);
    }
    if (force) {
      invalidateAdminClientCache('archive:list', 'archive:payments', 'deceased:list', 'overview:*', 'payments:*', 'sms:*');
    }
    try {
      const [decRes, payHttpRes] = await Promise.all([
        getArchivedRecords(),
        fetch('/api/admin/payments/archive', { cache: 'no-store' }),
      ]);
      const payRes = await payHttpRes.json().catch(() => null);
      if (decRes.success && decRes.records) {
        const mapped: ArchivedRecord[] = decRes.records.map((r: any) => ({
          id: r.id,
          ref: r.REF_NO,
          payor: r.PAYORS_NAME,
          contact: r.CONTACT_NO,
          deceased: r.NAME_OF_DECEASED,
          address: r.ADDRESS,
          birthDate: r.DATE_OF_BIRTH ? new Date(r.DATE_OF_BIRTH).toISOString().substring(0, 10) : '',
          deathDate: r.DATE_OF_DEATH ? new Date(r.DATE_OF_DEATH).toISOString().substring(0, 10) : '',
          graveLocation: r.graveLocation || r.REMARKS || '—',
          totalAmount: r.TOTAL_DUE,
          amountPaid: r.PAID,
          balance: r.BALANCE,
          paymentStatus: (r.STATUS || 'pending').toLowerCase(),
          remarks: r.REMARKS || '',
          archivedAt: r.archivedAt || null,
          archiveReason: r.archiveReason || null,
        }));
        setRecords(mapped);
        setAdminClientCache('archive:list', mapped);
      }
      if (payRes?.success && Array.isArray(payRes.records)) {
        const mappedPay: ArchivedPaymentItem[] = payRes.records.map((p: any) => {
          const ys = p.yearCoveredStart ?? p.YEAR;
          const ye = p.yearCoveredEnd ?? ys;
          const yearLabel = ys ? (ye && ye > ys ? `${ys}–${ye}` : String(ys)) : '—';
          return {
            id: p.id,
            ref: p.REF_NO,
            orNo: p.OR_NO || '',
            payor: p.PAYORS_NAME || 'Unassigned',
            deceased: p.NAME_OF_DECEASED || '—',
            yearLabel,
            amountPaid: Number(p.PAID) || 0,
            datePaid: p.DATE_PAID || '',
            method: p.METHOD || 'Cash',
            archivedAt: p.archivedAt ? new Date(p.archivedAt).toISOString() : null,
            archiveReason: p.archiveReason || null,
          };
        });
        setPaymentRecords(mappedPay);
        setAdminClientCache('archive:payments', mappedPay);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3500);
  };

  const handleRestoreSelected = () => {
    if (selectedIds.size === 0) return alert('Select at least one record to restore.');
    setShowRestoreModal(true);
  };

  const executeRestore = async () => {
    const idsToRestore = Array.from(selectedIds);
    if (idsToRestore.length === 0) return;
    setRestoring(true);
    try {
      const response = await fetch('/api/admin/deceased/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'unarchive',
          ids: idsToRestore,
        }),
      });
      const res = await response.json().catch(() => null);

      if (response.status === 401) {
        alert(res?.error || 'Your admin session has expired. Please sign in again.');
        if (typeof window !== 'undefined') {
          window.location.href = '/admin-log?reason=expired&redirect=/admin/archive';
        }
        return;
      }

      if (!response.ok || !res?.success) {
        alert(res?.error || 'Failed to restore selected record(s).');
        return;
      }

      const restoredCount = typeof res.count === 'number' ? res.count : idsToRestore.length;
      await loadArchived(true);
      setSelectedIds(new Set());
      setShowRestoreModal(false);
      showToast(`✅ ${restoredCount} record(s) restored to Deceased Information.`);
    } catch (err: any) {
      alert(err?.message || 'Failed to restore selected record(s).');
    } finally {
      setRestoring(false);
    }
  };

  const handleRestoreSingleDeceased = async (r: ArchivedRecord) => {
    if (busyRowId) return;
    setBusyRowId(r.id);
    try {
      const res = await unarchiveDeceasedRecord(r.id);
      if (!res?.success) {
        alert(res?.error || 'Failed to restore deceased record.');
        return;
      }
      await loadArchived(true);
      showToast(`✅ "${r.deceased}" restored to Deceased Information.`);
    } finally {
      setBusyRowId(null);
    }
  };

  const handleRestoreSinglePayment = async (p: ArchivedPaymentItem) => {
    if (busyRowId) return;
    setBusyRowId(p.id);
    try {
      const response = await fetch('/api/admin/payments/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unarchive', id: p.id }),
      });
      const res = await response.json().catch(() => null);
      if (response.status === 401) {
        alert(res?.error || 'Your admin session has expired. Please sign in again.');
        if (typeof window !== 'undefined') {
          window.location.href = '/admin-log?reason=expired&redirect=/admin/archive';
        }
        return;
      }
      if (!response.ok || !res?.success) {
        alert(res?.error || 'Failed to restore payment record.');
        return;
      }
      await loadArchived(true);
      showToast(`✅ Payment ${p.ref} restored to Payment Records.`);
    } finally {
      setBusyRowId(null);
    }
  };

  const handleDeleteSingle = (record: ArchivedRecord) => {
    setSingleDeletePayment(null);
    setSingleDeleteRecord(record);
    setShowDeleteModal(true);
  };

  const handleDeleteSinglePayment = (payment: ArchivedPaymentItem) => {
    setSingleDeleteRecord(null);
    setSingleDeletePayment(payment);
    setShowDeleteModal(true);
  };

  const handleDeleteSelected = () => {
    if (selectedIds.size === 0) return alert('Select at least one record to delete.');
    setSingleDeleteRecord(null);
    setSingleDeletePayment(null);
    setShowDeleteModal(true);
  };

  const executeDelete = async () => {
    setDeleting(true);

    try {
      if (singleDeletePayment) {
        const response = await fetch('/api/admin/payments/archive', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete', id: singleDeletePayment.id }),
        });
        const res = await response.json().catch(() => null);
        if (!response.ok || !res?.success) {
          alert(res?.error || 'Failed to permanently delete payment record.');
          return;
        }
        showToast(`🗑️ Payment "${singleDeletePayment.ref}" permanently deleted.`);
      } else if (singleDeleteRecord) {
        const res = await deleteDeceasedRecord(singleDeleteRecord.id);
        if (!res?.success) {
          alert(res?.error || 'Failed to permanently delete record.');
          return;
        }
        showToast(`🗑️ Record for "${singleDeleteRecord.deceased}" permanently deleted.`);
      } else {
        const idsArray = Array.from(selectedIds);
        const count = idsArray.length;
        const res = await deleteMultipleDeceasedRecords(idsArray);
        if (!res?.success) {
          alert(res?.error || 'Failed to permanently delete selected records.');
          return;
        }
        setSelectedIds(new Set());
        showToast(`🗑️ ${count} record(s) permanently deleted.`);
      }

      await loadArchived(true);
    } catch (e: any) {
      console.error('Error during deletion:', e);
      alert(e?.message || 'Failed to delete records. Please try again.');
    } finally {
      setDeleting(false);
      setShowDeleteModal(false);
      setSingleDeleteRecord(null);
      setSingleDeletePayment(null);
    }
  };

  const toggleSelect = (id: string, checked: boolean) => {
    const s = new Set(selectedIds);
    if (checked) s.add(id);
    else s.delete(id);
    setSelectedIds(s);
  };

  const toggleAll = (checked: boolean) => {
    if (checked) setSelectedIds(new Set(filtered.map((r) => r.id)));
    else setSelectedIds(new Set());
  };

  const allFilteredSelected = filtered.length > 0 && filtered.every((r) => selectedIds.has(r.id));

  return (
    <div className={styles.page}>
      {toastMsg && <div className={styles.toast}>{toastMsg}</div>}

      {/* Header */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <div className={styles.headerIcon}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="21 8 21 21 3 21 3 8" />
              <rect x="1" y="3" width="22" height="5" />
              <line x1="10" y1="12" x2="14" y2="12" />
            </svg>
          </div>
          <div>
            <h2 className={styles.title}>Archive</h2>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            onClick={() => {
              setActiveTab('deceased');
              setSelectedIds(new Set());
            }}
            style={{
              padding: '7px 14px',
              borderRadius: '8px',
              border: '1px solid var(--admin-border)',
              background: activeTab === 'deceased' ? 'var(--primary)' : 'var(--admin-panel-bg)',
              color: activeTab === 'deceased' ? '#fff' : 'var(--text-primary)',
              fontSize: '0.8rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Deceased Records ({records.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('payments');
              setSelectedIds(new Set());
            }}
            style={{
              padding: '7px 14px',
              borderRadius: '8px',
              border: '1px solid var(--admin-border)',
              background: activeTab === 'payments' ? 'var(--primary)' : 'var(--admin-panel-bg)',
              color: activeTab === 'payments' ? '#fff' : 'var(--text-primary)',
              fontSize: '0.8rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Payment Records ({paymentRecords.length})
          </button>
        </div>
      </div>

      {/* Toolbar */}
      <div className={styles.toolbar}>
        <div className={styles.searchWrap}>
          <svg className={styles.searchIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            className={styles.searchInput}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              activeTab === 'deceased'
                ? 'Search by name, payor, ref, or reason…'
                : 'Search by OR no., ref, payor, deceased, or reason…'
            }
          />
        </div>
        {activeTab === 'deceased' && (
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button
              className={`${styles.restoreBtn} ${selectedIds.size === 0 ? styles.restoreBtnDisabled : ''}`}
              onClick={handleRestoreSelected}
              disabled={selectedIds.size === 0}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '8px' }}>
                <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
              </svg>
              Restore Selected ({selectedIds.size})
            </button>
            <button
              className={`${styles.deleteBtn} ${selectedIds.size === 0 ? styles.deleteBtnDisabled : ''}`}
              onClick={handleDeleteSelected}
              disabled={selectedIds.size === 0}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '8px' }}>
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                <path d="M10 11v6" />
                <path d="M14 11v6" />
                <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
              </svg>
              Delete Selected ({selectedIds.size})
            </button>
          </div>
        )}
      </div>

      {/* Table */}
      <div className={styles.panel}>
        <div className={styles.panelHead}>
          <h4>{activeTab === 'deceased' ? 'Archived Deceased Records' : 'Archived Payment Records'}</h4>
        </div>
        <div className={styles.tableWrap}>
          {loading ? (
            <div className={styles.emptyState}>
              <div className={styles.spinner} />
              <p>Loading archived records…</p>
            </div>
          ) : activeTab === 'deceased' ? (
            filtered.length === 0 ? (
              <div className={styles.emptyState}>
                <div className={styles.emptyIcon}>📭</div>
                <h5>No Archived Deceased Records</h5>
                <p>{search ? 'No records match your search.' : 'Archive records from Deceased Information to see them here.'}</p>
              </div>
            ) : (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th className={styles.th}>
                      <input type="checkbox" onChange={(e) => toggleAll(e.target.checked)} checked={allFilteredSelected} />
                    </th>
                    <th className={styles.th}>REF. NO.</th>
                    <th className={styles.th}>PAYOR&apos;S NAME</th>
                    <th className={styles.th}>NAME OF DECEASED</th>
                    <th className={styles.th}>ADDRESS</th>
                    <th className={styles.th}>DATE OF DEATH</th>
                    <th className={styles.th}>GRAVE / LOT</th>
                    <th className={styles.th}>TOTAL DUE</th>
                    <th className={styles.th}>STATUS</th>
                    <th className={styles.th}>ARCHIVED ON</th>
                    <th className={styles.th}>REASON</th>
                    <th className={styles.th}>ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => (
                    <tr key={r.id} className={`${styles.tr} ${selectedIds.has(r.id) ? styles.trSelected : ''}`}>
                      <td className={styles.td}>
                        <input type="checkbox" checked={selectedIds.has(r.id)} onChange={(e) => toggleSelect(r.id, e.target.checked)} />
                      </td>
                      <td className={styles.td}><span className={styles.refBadge}>{r.ref}</span></td>
                      <td className={styles.td}>{r.payor}</td>
                      <td className={styles.td}><strong>{r.deceased}</strong></td>
                      <td className={styles.td}>{r.address}</td>
                      <td className={styles.td}>{fmtDate(r.deathDate)}</td>
                      <td className={styles.td}>{r.graveLocation}</td>
                      <td className={styles.td}>₱{fmtNum(r.totalAmount)}</td>
                      <td className={styles.td}>
                        <span className={`${styles.badge} ${r.paymentStatus === 'paid' ? styles.badgePaid : r.paymentStatus === 'partial' ? styles.badgePartial : styles.badgePending}`}>
                          {r.paymentStatus.toUpperCase()}
                        </span>
                      </td>
                      <td className={styles.td}>{fmtDate(r.archivedAt)}</td>
                      <td className={styles.td}><span className={styles.reason}>{r.archiveReason || <em style={{ color: '#4B6356' }}>—</em>}</span></td>
                      <td className={styles.td}>
                        <div className={styles.actionBtns}>
                          <button
                            className={styles.restoreRowBtn}
                            disabled={busyRowId === r.id}
                            onClick={() => handleRestoreSingleDeceased(r)}
                          >
                            {busyRowId === r.id ? 'Restoring…' : '↩ Restore'}
                          </button>
                          <button className={styles.deleteRowBtn} onClick={() => handleDeleteSingle(r)}>
                            🗑 Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : filteredPayments.length === 0 ? (
            <div className={styles.emptyState}>
              <div className={styles.emptyIcon}>📭</div>
              <h5>No Archived Payment Records</h5>
              <p>{search ? 'No archived payments match your search.' : 'Archived payment transactions from Payment Records will appear here.'}</p>
            </div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.th}>REF. NO.</th>
                  <th className={styles.th}>OR NO.</th>
                  <th className={styles.th}>PAYOR</th>
                  <th className={styles.th}>DECEASED</th>
                  <th className={styles.th}>YEAR COVERED</th>
                  <th className={styles.th}>AMOUNT PAID</th>
                  <th className={styles.th}>DATE PAID</th>
                  <th className={styles.th}>METHOD</th>
                  <th className={styles.th}>ARCHIVED ON</th>
                  <th className={styles.th}>REASON</th>
                  <th className={styles.th}>ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {filteredPayments.map((p) => (
                  <tr key={p.id} className={styles.tr}>
                    <td className={styles.td}><span className={styles.refBadge}>{p.ref}</span></td>
                    <td className={styles.td}>{p.orNo || '—'}</td>
                    <td className={styles.td}>{p.payor}</td>
                    <td className={styles.td}><strong>{p.deceased}</strong></td>
                    <td className={styles.td}>{p.yearLabel}</td>
                    <td className={styles.td}>₱{fmtNum(p.amountPaid)}</td>
                    <td className={styles.td}>{fmtDate(p.datePaid)}</td>
                    <td className={styles.td}>{p.method}</td>
                    <td className={styles.td}>{fmtDate(p.archivedAt)}</td>
                    <td className={styles.td}><span className={styles.reason}>{p.archiveReason || <em style={{ color: '#4B6356' }}>—</em>}</span></td>
                    <td className={styles.td}>
                      <div className={styles.actionBtns}>
                        <button
                          className={styles.restoreRowBtn}
                          disabled={busyRowId === p.id}
                          onClick={() => handleRestoreSinglePayment(p)}
                        >
                          {busyRowId === p.id ? 'Restoring…' : '↩ Restore'}
                        </button>
                        <button className={styles.deleteRowBtn} onClick={() => handleDeleteSinglePayment(p)}>
                          🗑 Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Restore Modal */}
      {showRestoreModal && (
        <div className={styles.modal}>
          <div className={styles.modalBox}>
            <div className={styles.modalHeader}>
              <h3>↩ Restore Records</h3>
              <span className={styles.modalClose} onClick={() => { if (!restoring) setShowRestoreModal(false); }}>×</span>
            </div>
            <div className={styles.modalBody}>
              <p>
                You are about to restore <strong>{selectedIds.size}</strong> record(s) back to the{' '}
                <strong>Deceased Information</strong> inventory. They will no longer appear in the Archive.
              </p>
            </div>
            <div className={styles.modalFooter}>
              <button className={styles.cancelBtn} onClick={() => setShowRestoreModal(false)} disabled={restoring}>Cancel</button>
              <button className={styles.confirmRestoreBtn} onClick={executeRestore} disabled={restoring}>
                {restoring ? 'Restoring…' : `Restore ${selectedIds.size} Record(s)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permanent Delete Confirmation Modal */}
      {showDeleteModal && (
        <div className={styles.modal}>
          <div className={styles.modalBox}>
            <div className={styles.modalHeader}>
              <h3>🗑 Permanently Delete Record</h3>
              <span
                className={styles.modalClose}
                onClick={() => {
                  if (!deleting) {
                    setShowDeleteModal(false);
                    setSingleDeleteRecord(null);
                    setSingleDeletePayment(null);
                  }
                }}
              >
                ×
              </span>
            </div>
            <div className={styles.modalBody}>
              {singleDeletePayment ? (
                <p>
                  Permanently delete archived payment <strong>{singleDeletePayment.ref}</strong> (₱{fmtNum(singleDeletePayment.amountPaid)})?
                  This action cannot be undone.
                </p>
              ) : singleDeleteRecord ? (
                <p>
                  Permanently delete <strong>{singleDeleteRecord.deceased}</strong> ({singleDeleteRecord.ref})?
                  This action cannot be undone.
                </p>
              ) : (
                <p>
                  Permanently delete <strong>{selectedIds.size}</strong> selected archived record(s)?
                  This action cannot be undone.
                </p>
              )}
            </div>
            <div className={styles.modalFooter}>
              <button
                className={styles.cancelBtn}
                onClick={() => {
                  setShowDeleteModal(false);
                  setSingleDeleteRecord(null);
                  setSingleDeletePayment(null);
                }}
                disabled={deleting}
              >
                Cancel
              </button>
              <button className={styles.confirmDeleteBtn} onClick={executeDelete} disabled={deleting}>
                {deleting ? 'Deleting…' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
