'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import styles from './page.module.css';
import {
  getPaymentRecords,
  addPaymentRecord,
  updatePaymentRecord,
  archivePaymentRecord,
} from '../../../actions/payments';
import { getDeceasedOptionsForSelect, getExistingPayorsForSelect } from '../../../actions/deceased';
import {
  getAdminClientCache,
  setAdminClientCache,
  invalidateAdminClientCache,
} from '../../../../lib/admin-client-cache';
import { useDebouncedValue } from '../../../../lib/use-debounced-value';
import {
  ReceiptIcon,
  CoinStackIcon,
  CalendarCheckIcon,
  CheckCircleIcon,
} from '../../../../components/AdminIcons';

interface ActualPaymentTransaction {
  id: string;
  refNo: string;
  orNo: string;
  payorId: string | null;
  payorName: string;
  contactNo: string;
  address: string;
  deceasedRecordId: string | null;
  deceasedRef: string;
  deceasedName: string;
  graveLocation: string;
  deceasedArchived: boolean;
  amountPaid: number;
  datePaid: string;
  method: string;
  yearCoveredStart: number | null;
  yearCoveredEnd: number | null;
  coveredPeriodLabel: string;
  recordedBy: string;
  remarks: string;
  createdAt: string;
}

interface ConnectedDeceasedRecord {
  id: string;
  refNo: string;
  name: string;
  birthDate: string;
  deathDate: string;
  burialDate: string;
  sectionBlock: string;
  lotNumber: string;
  graveLocation: string;
  graveStatus: string;
  payorId: string | null;
  payorName: string;
  contactNo: string;
  address: string;
  annualRentalRate: number;
}

interface SelectablePayor {
  id: string;
  name: string;
  contactNo: string;
  address: string;
  deceasedCount: number;
}

type SortOption = 'dateDesc' | 'dateAsc' | 'amountDesc' | 'payorAsc' | 'deceasedAsc';

function fmtCurrency(val: number): string {
  return (Number(val) || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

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

function extractRecordedBy(reviewNotes?: string | null, remarks?: string | null): string {
  const fromNotes = reviewNotes?.match(/Recorded by:\s*([^|;\n]+)/i)?.[1]?.trim();
  if (fromNotes) return fromNotes;
  const fromRemarks = remarks?.match(/Recorded by:\s*([^|;\n]+)/i)?.[1]?.trim();
  if (fromRemarks) return fromRemarks;
  return 'System Administrator';
}

function csvEscape(v: string | number | null | undefined): string {
  const raw = v === null || v === undefined ? '' : String(v);
  const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export default function AdminPaymentRecordsPage() {
  const currentYear = new Date().getFullYear();
  const todayIso = new Date().toISOString().split('T')[0] || '';

  const cachedTx = getAdminClientCache<ActualPaymentTransaction[]>('payments:list', 45_000);
  const [showManualModal, setShowManualModal] = useState(false);
  const [transactions, setTransactions] = useState<ActualPaymentTransaction[]>(cachedTx?.data ?? []);
  const [deceasedRecords, setDeceasedRecords] = useState<ConnectedDeceasedRecord[]>([]);
  const [payorOptions, setPayorOptions] = useState<SelectablePayor[]>([]);
  const [loading, setLoading] = useState(!cachedTx);

  // Payment History Search, Filters, Sorting, Pagination
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebouncedValue(searchQuery, 180);
  const [methodFilter, setMethodFilter] = useState<string>('ALL');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<SortOption>('dateDesc');
  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  // Manual Payment Connected Deceased Browser & Form State
  const [deceasedSearch, setDeceasedSearch] = useState('');
  const debouncedDeceasedSearch = useDebouncedValue(deceasedSearch, 150);
  const [deceasedSectionFilter, setDeceasedSectionFilter] = useState('ALL');
  const [selectedDeceasedId, setSelectedDeceasedId] = useState<string>('');
  const [manualPayorMode, setManualPayorMode] = useState<'linked' | 'select' | 'custom'>('linked');
  const [manualPayorId, setManualPayorId] = useState<string>('');
  const [manualPayorName, setManualPayorName] = useState<string>('');
  const [manualPayorContact, setManualPayorContact] = useState<string>('');
  const [manualCoverageMode, setManualCoverageMode] = useState<'single' | 'multi'>('single');
  const [manualYearStart, setManualYearStart] = useState<number>(currentYear);
  const [manualYearEnd, setManualYearEnd] = useState<number>(currentYear);
  const [manualAmount, setManualAmount] = useState<string>('500');
  const [manualDate, setManualDate] = useState<string>(todayIso);
  const [manualMethod, setManualMethod] = useState<string>('Cash');
  const [manualOrNo, setManualOrNo] = useState<string>('');
  const [manualRemarks, setManualRemarks] = useState<string>('');
  const [manualErrors, setManualErrors] = useState<Record<string, string>>({});
  const [manualBannerErr, setManualBannerErr] = useState<string>('');
  const [lastRecordedTxId, setLastRecordedTxId] = useState<string | null>(null);
  const [isSavingManual, setIsSavingManual] = useState(false);

  // Transaction Modals
  const [detailTx, setDetailTx] = useState<ActualPaymentTransaction | null>(null);
  const [receiptTx, setReceiptTx] = useState<ActualPaymentTransaction | null>(null);
  const [archiveTx, setArchiveTx] = useState<ActualPaymentTransaction | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);

  // Edit Payment Modal State
  const [editTx, setEditTx] = useState<ActualPaymentTransaction | null>(null);
  const [editAmount, setEditAmount] = useState<string>('');
  const [editDate, setEditDate] = useState<string>('');
  const [editMethod, setEditMethod] = useState<string>('Cash');
  const [editOrNo, setEditOrNo] = useState<string>('');
  const [editYearStart, setEditYearStart] = useState<string>('');
  const [editYearEnd, setEditYearEnd] = useState<string>('');
  const [editRemarks, setEditRemarks] = useState<string>('');
  const [editError, setEditError] = useState<string>('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Toast
  const [toast, setToast] = useState<{ msg: string; isErr?: boolean } | null>(null);
  const showToast = (msg: string, isErr = false) => {
    setToast({ msg, isErr });
    setTimeout(() => setToast(null), 3500);
  };

  // Lazy-load lightweight deceased & payor options ONLY when the Record Payment modal is opened
  const loadManualModalOptions = async (force = false) => {
    if (!force && deceasedRecords.length > 0 && payorOptions.length > 0) return;
    try {
      const [decRes, payorRes] = await Promise.all([
        getDeceasedOptionsForSelect(),
        getExistingPayorsForSelect(),
      ]);
      if (decRes.success && Array.isArray(decRes.records)) {
        const mappedDeceased: ConnectedDeceasedRecord[] = decRes.records.map((d: any) => ({
          id: d.id,
          refNo: d.REF_NO,
          name: d.NAME_OF_DECEASED,
          birthDate: d.DATE_OF_BIRTH ? new Date(d.DATE_OF_BIRTH).toISOString().split('T')[0] || '' : '',
          deathDate: d.DATE_OF_DEATH ? new Date(d.DATE_OF_DEATH).toISOString().split('T')[0] || '' : '',
          burialDate: d.burialDate ? new Date(d.burialDate).toISOString().split('T')[0] || '' : '',
          sectionBlock: d.sectionBlock || 'Unassigned',
          lotNumber: d.lotNumber || '',
          graveLocation: d.graveLocation || 'Unassigned Plot',
          graveStatus: d.graveStatus || 'Occupied',
          payorId: d.payorId || d.payor?.id || null,
          payorName:
            d.payor?.name ||
            (d.PAYORS_NAME && d.PAYORS_NAME.toLowerCase() !== 'unknown'
              ? d.PAYORS_NAME
              : 'Unassigned'),
          contactNo:
            d.payor?.contactNo || (d.CONTACT_NO && d.CONTACT_NO !== 'N/A' ? d.CONTACT_NO : ''),
          address:
            d.payor?.address || (d.ADDRESS && d.ADDRESS !== 'N/A' ? d.ADDRESS : ''),
          annualRentalRate: Number(d.annualRentalRate) > 0 ? Number(d.annualRentalRate) : 500,
        }));
        setDeceasedRecords(mappedDeceased);
      }
      if (payorRes.success && Array.isArray(payorRes.payors)) {
        setPayorOptions(payorRes.payors);
      }
    } catch {
      // Non-fatal
    }
  };

  const loadData = async (force = false) => {
    const cached = !force ? getAdminClientCache<ActualPaymentTransaction[]>('payments:list', 45_000) : null;
    if (cached) {
      setTransactions(cached.data);
      setLoading(false);
      if (!cached.isStale) return;
    } else if (transactions.length === 0) {
      setLoading(true);
    }

    if (force) {
      invalidateAdminClientCache('payments:list', 'overview:*', 'deceased:list', 'sms:*');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('eternalrest:deceased-updated'));
        window.dispatchEvent(new CustomEvent('eternalrest:notifications-refresh'));
      }
    }

    try {
      const payRes = await getPaymentRecords();

      if (payRes.success && Array.isArray(payRes.records)) {
        // Strictly display ONLY actual completed payments made & recorded (PAID > 0, no placeholders, no balance resets)
        const actualOnly = payRes.records.filter(
          (r: any) =>
            !r.isPlaceholder &&
            r.paymentType !== 'BALANCE_RESET' &&
            (parseFloat(r.PAID as any) || 0) > 0
        );

        const mapped: ActualPaymentTransaction[] = actualOnly.map((r: any) => {
          const paid = parseFloat(r.PAID as any) || 0;
          const yStart =
            typeof r.yearCoveredStart === 'number' && r.yearCoveredStart >= 1900
              ? r.yearCoveredStart
              : typeof r.YEAR === 'number' && r.YEAR >= 1900
                ? r.YEAR
                : null;
          const yEnd =
            typeof r.yearCoveredEnd === 'number' && r.yearCoveredEnd >= 1900
              ? r.yearCoveredEnd
              : yStart;
          const coveredPeriodLabel =
            yStart === null
              ? 'Not Specified'
              : yEnd !== null && yEnd > yStart
                ? `${yStart}–${yEnd}`
                : `${yStart}`;

          const datePaid =
            r.DATE_PAID ||
            (r.createdAt ? new Date(r.createdAt).toISOString().split('T')[0] : '') ||
            '';

          return {
            id: r.id,
            refNo: r.REF_NO || `PAY-${String(r.id).slice(0, 6)}`,
            orNo: r.OR_NO?.trim() || '',
            payorId: r.payorId || r.payor?.id || null,
            payorName: r.PAYORS_NAME || r.payor?.name || 'Unassigned',
            contactNo:
              r.CONTACT_NO && r.CONTACT_NO !== 'N/A'
                ? r.CONTACT_NO
                : r.payor?.contactNo || '',
            address:
              r.ADDRESS && r.ADDRESS !== 'N/A'
                ? r.ADDRESS
                : r.payor?.address || '',
            deceasedRecordId: r.deceasedRecordId || null,
            deceasedRef: r.deceasedRef || r.deceasedRecord?.REF_NO || '',
            deceasedName: r.NAME_OF_DECEASED || 'Unknown',
            graveLocation: r.graveLocation || 'Unassigned Plot',
            deceasedArchived: Boolean(r.deceasedArchived),
            amountPaid: paid,
            datePaid,
            method: r.METHOD?.trim() || 'Cash',
            yearCoveredStart: yStart,
            yearCoveredEnd: yEnd,
            coveredPeriodLabel,
            recordedBy: extractRecordedBy(r.reviewNotes, r.REMARKS),
            remarks: r.REMARKS?.trim() || '',
            createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : '',
          };
        });

        setTransactions(mapped);
        setAdminClientCache('payments:list', mapped);
      }
    } catch (e: any) {
      showToast(e?.message || 'Failed to load payment records.', true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('search');
      if (q && q.trim()) {
        setSearchQuery(q.trim());
      }
    }
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Available covered years from actual transactions
  const availableYears = useMemo(() => {
    const set = new Set<number>();
    for (const tx of transactions) {
      if (tx.yearCoveredStart !== null) {
        const end = tx.yearCoveredEnd ?? tx.yearCoveredStart;
        for (let y = tx.yearCoveredStart; y <= Math.min(end, tx.yearCoveredStart + 20); y++) {
          set.add(y);
        }
      }
      if (tx.datePaid) {
        const py = Number(tx.datePaid.slice(0, 4));
        if (py >= 1900 && py <= currentYear + 5) set.add(py);
      }
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [transactions, currentYear]);

  // Available sections from connected Deceased Information
  const availableSections = useMemo(() => {
    return Array.from(new Set(deceasedRecords.map((d) => d.sectionBlock).filter(Boolean))).sort(
      (a, b) => a.localeCompare(b)
    );
  }, [deceasedRecords]);

  // Dynamic KPI Summary strictly from actual recorded payment transactions
  const summaryStats = useMemo(() => {
    const totalCount = transactions.length;
    const totalCollected = transactions.reduce((sum, tx) => sum + tx.amountPaid, 0);
    const thisYearTxs = transactions.filter((tx) => {
      const dateYear = tx.datePaid ? Number(tx.datePaid.slice(0, 4)) : NaN;
      return dateYear === currentYear;
    });
    const collectedThisYear = thisYearTxs.reduce((sum, tx) => sum + tx.amountPaid, 0);
    const latestTx =
      transactions.length > 0
        ? transactions.reduce((latest, tx) => {
            const latestKey = `${latest.datePaid || ''}|${latest.createdAt || ''}`;
            const curKey = `${tx.datePaid || ''}|${tx.createdAt || ''}`;
            return curKey > latestKey ? tx : latest;
          })
        : null;
    return {
      totalCount,
      totalCollected,
      thisYearCount: thisYearTxs.length,
      collectedThisYear,
      latestTx,
    };
  }, [transactions, currentYear]);

  // Filtered & sorted Payment History transactions
  const filteredTransactions = useMemo(() => {
    const q = debouncedSearchQuery.trim().toLowerCase();
    const list = transactions.filter((tx) => {
      if (methodFilter !== 'ALL' && tx.method.toLowerCase() !== methodFilter.toLowerCase()) {
        return false;
      }
      if (yearFilter !== 'ALL') {
        const targetY = Number(yearFilter);
        const matchesCovered =
          tx.yearCoveredStart !== null &&
          targetY >= tx.yearCoveredStart &&
          targetY <= (tx.yearCoveredEnd ?? tx.yearCoveredStart);
        const matchesPayDate = tx.datePaid.startsWith(String(targetY));
        if (!matchesCovered && !matchesPayDate) return false;
      }
      if (q) {
        return (
          tx.payorName.toLowerCase().includes(q) ||
          tx.deceasedName.toLowerCase().includes(q) ||
          tx.deceasedRef.toLowerCase().includes(q) ||
          tx.orNo.toLowerCase().includes(q) ||
          tx.refNo.toLowerCase().includes(q) ||
          tx.graveLocation.toLowerCase().includes(q) ||
          tx.remarks.toLowerCase().includes(q)
        );
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'dateDesc') {
        const c = (b.datePaid || '').localeCompare(a.datePaid || '');
        return c !== 0 ? c : (b.createdAt || '').localeCompare(a.createdAt || '');
      }
      if (sortBy === 'dateAsc') {
        const c = (a.datePaid || '').localeCompare(b.datePaid || '');
        return c !== 0 ? c : (a.createdAt || '').localeCompare(b.createdAt || '');
      }
      if (sortBy === 'amountDesc') return b.amountPaid - a.amountPaid;
      if (sortBy === 'payorAsc') return a.payorName.localeCompare(b.payorName);
      return a.deceasedName.localeCompare(b.deceasedName);
    });
  }, [transactions, debouncedSearchQuery, methodFilter, yearFilter, sortBy]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    methodFilter !== 'ALL' ||
    yearFilter !== 'ALL';

  const resetFilters = () => {
    setSearchQuery('');
    setMethodFilter('ALL');
    setYearFilter('ALL');
    setCurrentPage(1);
  };

  // Pagination
  const totalPages = Math.max(1, Math.ceil(filteredTransactions.length / rowsPerPage));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = filteredTransactions.slice(
    (safePage - 1) * rowsPerPage,
    safePage * rowsPerPage
  );
  const showingStart = filteredTransactions.length === 0 ? 0 : (safePage - 1) * rowsPerPage + 1;
  const showingEnd = Math.min(safePage * rowsPerPage, filteredTransactions.length);

  // Manual Payment: Filtered connected Deceased Information records
  const filteredDeceasedForManual = useMemo(() => {
    const q = debouncedDeceasedSearch.trim().toLowerCase();
    return deceasedRecords.filter((d) => {
      if (deceasedSectionFilter !== 'ALL' && d.sectionBlock !== deceasedSectionFilter) {
        return false;
      }
      if (q) {
        return (
          d.name.toLowerCase().includes(q) ||
          d.refNo.toLowerCase().includes(q) ||
          d.payorName.toLowerCase().includes(q) ||
          d.contactNo.toLowerCase().includes(q) ||
          d.graveLocation.toLowerCase().includes(q) ||
          d.sectionBlock.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [deceasedRecords, debouncedDeceasedSearch, deceasedSectionFilter]);

  const selectedDeceased = useMemo(
    () => deceasedRecords.find((d) => d.id === selectedDeceasedId) || null,
    [deceasedRecords, selectedDeceasedId]
  );

  // Actual recorded payment transactions for the currently selected Deceased record
  const selectedDeceasedTransactions = useMemo(() => {
    if (!selectedDeceased) return [];
    return transactions
      .filter(
        (tx) =>
          tx.deceasedRecordId === selectedDeceased.id ||
          (tx.deceasedRef && tx.deceasedRef === selectedDeceased.refNo)
      )
      .sort((a, b) => (b.datePaid || '').localeCompare(a.datePaid || ''));
  }, [transactions, selectedDeceased]);

  const selectDeceasedForManualPayment = (d: ConnectedDeceasedRecord) => {
    setSelectedDeceasedId(d.id);
    setManualErrors({});
    setManualBannerErr('');
    setLastRecordedTxId(null);
    setManualPayorMode(d.payorId ? 'linked' : 'select');
    setManualPayorId(d.payorId || '');
    setManualPayorName(d.payorName !== 'Unassigned' ? d.payorName : '');
    setManualPayorContact(d.contactNo || '');
    const span = manualCoverageMode === 'multi' ? Math.max(1, manualYearEnd - manualYearStart + 1) : 1;
    setManualAmount(String(d.annualRentalRate * span));
  };

  const openManualPaymentModal = () => {
    setManualBannerErr('');
    setManualErrors({});
    setLastRecordedTxId(null);
    setShowManualModal(true);
    loadManualModalOptions(true);
  };

  const handleSaveManualPayment = async () => {
    const errs: Record<string, string> = {};
    if (!selectedDeceased) {
      errs.deceased = 'Select a deceased record from the connected Deceased Information list first.';
    }
    const amt = parseFloat(manualAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      errs.amount = 'Enter a valid payment amount greater than 0.';
    }
    if (!manualDate) errs.date = 'Payment date is required.';
    const yStart = Number(manualYearStart);
    const yEnd = manualCoverageMode === 'multi' ? Number(manualYearEnd) : yStart;
    if (!Number.isInteger(yStart) || yStart < 1900 || yStart > currentYear + 20) {
      errs.period = 'Enter a valid covered rental year.';
    } else if (yEnd < yStart) {
      errs.period = 'Ending year cannot be earlier than starting year.';
    }
    if (manualPayorMode === 'custom' && !manualPayorName.trim()) {
      errs.payor = 'Enter the payor name or switch to linked/existing payor.';
    }

    setManualErrors(errs);
    setManualBannerErr('');
    if (Object.keys(errs).length > 0 || !selectedDeceased) return;

    setIsSavingManual(true);
    try {
      const resolvedPayorId =
        manualPayorMode === 'linked'
          ? selectedDeceased.payorId || undefined
          : manualPayorMode === 'select'
            ? manualPayorId || undefined
            : undefined;

      const res = await addPaymentRecord({
        deceasedRecordId: selectedDeceased.id,
        payorId: resolvedPayorId,
        PAYORS_NAME:
          manualPayorMode === 'custom'
            ? manualPayorName.trim()
            : undefined,
        CONTACT_NO:
          manualPayorMode === 'custom' && manualPayorContact.trim()
            ? manualPayorContact.trim()
            : undefined,
        YEAR: yStart,
        yearCoveredStart: yStart,
        yearCoveredEnd: yEnd,
        TOTAL_DUE: amt,
        PAID: amt,
        OR_NO: manualOrNo.trim() || undefined,
        DATE_PAID: manualDate,
        METHOD: manualMethod,
        REMARKS: manualRemarks.trim() || undefined,
      });

      if (res.success) {
        showToast(
          `Payment of ₱${fmtCurrency(amt)} recorded for ${selectedDeceased.name}.`
        );
        setLastRecordedTxId(res.record?.id || null);
        setManualOrNo('');
        setManualRemarks('');
        await loadData(true);
      } else {
        setManualBannerErr(res.error || 'Could not record payment.');
      }
    } catch (e: any) {
      setManualBannerErr(e?.message || 'Error recording payment.');
    } finally {
      setIsSavingManual(false);
    }
  };

  // Edit Payment Modal helpers
  const openEditModal = (tx: ActualPaymentTransaction) => {
    setEditTx(tx);
    setEditAmount(String(tx.amountPaid));
    setEditDate(tx.datePaid || todayIso);
    setEditMethod(tx.method || 'Cash');
    setEditOrNo(tx.orNo || '');
    setEditYearStart(tx.yearCoveredStart ? String(tx.yearCoveredStart) : '');
    setEditYearEnd(tx.yearCoveredEnd ? String(tx.yearCoveredEnd) : '');
    setEditRemarks(tx.remarks || '');
    setEditError('');
  };

  const handleSaveEditPayment = async () => {
    if (!editTx) return;
    const amt = parseFloat(editAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setEditError('Amount paid must be greater than zero.');
      return;
    }
    const yStart = editYearStart.trim() ? Number(editYearStart) : null;
    const yEnd = editYearEnd.trim() ? Number(editYearEnd) : yStart;
    if (yStart !== null && (!Number.isInteger(yStart) || yStart < 1900 || yStart > currentYear + 20)) {
      setEditError('Start covered year must be a valid 4-digit year.');
      return;
    }
    if (yStart !== null && yEnd !== null && yEnd < yStart) {
      setEditError('Ending year cannot be earlier than starting year.');
      return;
    }

    setIsSavingEdit(true);
    setEditError('');
    try {
      const res = await updatePaymentRecord(editTx.id, {
        PAID: amt,
        DATE_PAID: editDate || editTx.datePaid,
        METHOD: editMethod,
        OR_NO: editOrNo.trim(),
        YEAR: yStart ?? undefined,
        yearCoveredStart: yStart,
        yearCoveredEnd: yEnd,
        REMARKS: editRemarks.trim(),
      });
      if (res.success) {
        showToast('Payment transaction updated.');
        setEditTx(null);
        setDetailTx(null);
        await loadData(true);
      } else {
        setEditError(res.error || 'Failed to update transaction.');
      }
    } catch (e: any) {
      setEditError(e?.message || 'Error updating transaction.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Archive Payment handler
  const handleConfirmArchive = async () => {
    if (!archiveTx) return;
    setIsArchiving(true);
    try {
      const res = await archivePaymentRecord(archiveTx.id, 'Archived from Payment Records');
      if (res.success) {
        showToast('Payment transaction archived.');
        setArchiveTx(null);
        setDetailTx(null);
        await loadData(true);
      } else {
        showToast(res.error || 'Failed to archive transaction.', true);
      }
    } catch (e: any) {
      showToast(e?.message || 'Error archiving transaction.', true);
    } finally {
      setIsArchiving(false);
    }
  };

  const exportCsv = () => {
    const header = [
      'RECEIPT / OR NO',
      'PAYMENT REF',
      'PAYOR NAME',
      'CONTACT NO',
      'DECEASED PERSON',
      'DECEASED ID',
      'GRAVE / LOT',
      'COVERED PERIOD',
      'AMOUNT PAID',
      'PAYMENT DATE',
      'PAYMENT METHOD',
      'RECORDED BY',
      'REMARKS',
    ];
    const rows = filteredTransactions.map((tx) =>
      [
        csvEscape(tx.orNo || '—'),
        csvEscape(tx.refNo),
        csvEscape(tx.payorName),
        csvEscape(tx.contactNo || '—'),
        csvEscape(tx.deceasedName),
        csvEscape(tx.deceasedRef || '—'),
        csvEscape(tx.graveLocation),
        csvEscape(tx.coveredPeriodLabel),
        tx.amountPaid.toFixed(2),
        csvEscape(tx.datePaid || '—'),
        csvEscape(tx.method),
        csvEscape(tx.recordedBy),
        csvEscape(tx.remarks),
      ].join(',')
    );
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `payment-transactions-${todayIso}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${filteredTransactions.length} payment transactions to CSV.`);
  };

  const renderMethodBadge = (method: string) => {
    const m = method.toLowerCase();
    const cls = m.includes('cash')
      ? styles.methodCash
      : m.includes('gcash')
        ? styles.methodGcash
        : m.includes('bank')
          ? styles.methodBank
          : m.includes('check')
            ? styles.methodCheck
            : '';
    return <span className={`${styles.methodPill} ${cls}`}>{method}</span>;
  };

  return (
    <div className={styles.page}>
      {toast && (
        <div className={`${styles.toast} ${toast.isErr ? styles.toastErr : ''}`}>{toast.msg}</div>
      )}

      {/* Header */}
      <div className={styles.headerBar}>
        <div className={styles.headerTitle}>
          <h2>Payment Records</h2>
        </div>
        <div className={styles.headerActions}>
          <button type="button" className={styles.btnGold} onClick={openManualPaymentModal}>
            + Record Manual Payment
          </button>
          <button
            type="button"
            className={styles.btnOutline}
            disabled={filteredTransactions.length === 0}
            onClick={exportCsv}
          >
            ⤓ Export CSV
          </button>
          <button type="button" className={styles.btnGhost} disabled={loading} onClick={() => loadData(true)}>
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* 4-Card Transaction Summary Strip */}
      <div className={styles.kpiGrid}>
        <div className={styles.kpiCard}>
          <div className={styles.kpiTop}>
            <span className={styles.kpiLabel}>Total Transactions</span>
            <span className={styles.kpiIcon}>
              <ReceiptIcon size={17} />
            </span>
          </div>
          <div className={styles.kpiVal}>
            {loading ? '…' : summaryStats.totalCount.toLocaleString()}
          </div>
          <div className={styles.kpiSub}>Actual recorded payments</div>
        </div>

        <div className={`${styles.kpiCard} ${styles.kpiCardGold}`}>
          <div className={styles.kpiTop}>
            <span className={styles.kpiLabel}>Total Amount Collected</span>
            <span className={styles.kpiIcon}>
              <CoinStackIcon size={17} />
            </span>
          </div>
          <div className={`${styles.kpiVal} ${styles.kpiValGreen}`}>
            {loading ? '…' : `₱${fmtCurrency(summaryStats.totalCollected)}`}
          </div>
          <div className={styles.kpiSub}>Cumulative recorded receipts</div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiTop}>
            <span className={styles.kpiLabel}>Collected in {currentYear}</span>
            <span className={styles.kpiIcon}>
              <CalendarCheckIcon size={17} />
            </span>
          </div>
          <div className={styles.kpiVal}>
            {loading ? '…' : `₱${fmtCurrency(summaryStats.collectedThisYear)}`}
          </div>
          <div className={styles.kpiSub}>
            {summaryStats.thisYearCount}{' '}
            {summaryStats.thisYearCount === 1 ? 'transaction' : 'transactions'} this year
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiTop}>
            <span className={styles.kpiLabel}>Latest Payment</span>
            <span className={styles.kpiIcon}>
              <CheckCircleIcon size={17} />
            </span>
          </div>
          <div className={styles.kpiVal}>
            {loading
              ? '…'
              : summaryStats.latestTx
                ? `₱${fmtCurrency(summaryStats.latestTx.amountPaid)}`
                : '—'}
          </div>
          <div className={styles.kpiSub}>
            {summaryStats.latestTx
              ? `${formatDateDisplay(summaryStats.latestTx.datePaid)} · ${summaryStats.latestTx.payorName}`
              : 'No payments recorded yet'}
          </div>
        </div>
      </div>

      {/* ================================================================
          ACTUAL PAYMENT TRANSACTION HISTORY
         ================================================================ */}
      <div className={styles.panel}>
        <div className={styles.toolbar}>
          <div className={styles.toolbarRow}>
            <div className={styles.searchWrap}>
              <span className={styles.searchIcon}>⌕</span>
              <input
                type="text"
                className={styles.searchInput}
                placeholder="Search payor, deceased, OR/Ref no., plot, or remarks…"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  className={styles.searchClear}
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchQuery('');
                    setCurrentPage(1);
                  }}
                >
                  ×
                </button>
              )}
            </div>

            <div className={styles.filterControls}>
              <div className={styles.filterField}>
                <span className={styles.filterLabel}>Method</span>
                <select
                  className={styles.selectInput}
                  value={methodFilter}
                  onChange={(e) => {
                    setMethodFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                >
                  <option value="ALL">All Methods</option>
                  <option value="Cash">Cash</option>
                  <option value="GCash">GCash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Check">Check</option>
                </select>
              </div>

              <div className={styles.filterField}>
                <span className={styles.filterLabel}>Year</span>
                <select
                  className={styles.selectInput}
                  value={yearFilter}
                  onChange={(e) => {
                    setYearFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                >
                  <option value="ALL">All Years</option>
                  {availableYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.filterField}>
                <span className={styles.filterLabel}>Sort</span>
                <select
                  className={styles.selectInput}
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                >
                  <option value="dateDesc">Newest First</option>
                  <option value="dateAsc">Oldest First</option>
                  <option value="amountDesc">Highest Amount</option>
                  <option value="payorAsc">Payor (A–Z)</option>
                  <option value="deceasedAsc">Deceased (A–Z)</option>
                </select>
              </div>

              {hasActiveFilters && (
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.btnCompact}`}
                  onClick={resetFilters}
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        </div>

        <div className={styles.tableWrap}>
          {loading ? (
            <div className={styles.emptyState}>
              <p>Loading payment transaction history…</p>
            </div>
          ) : paginatedRows.length === 0 ? (
            <div className={styles.emptyState}>
              <div className={styles.emptyIcon}>🧾</div>
              <h4>
                {hasActiveFilters
                  ? 'No Matching Payment Transactions'
                  : 'No Payment Transactions Recorded Yet'}
              </h4>
              <p>
                {hasActiveFilters
                  ? 'Try adjusting your search query, payment method, or year filters.'
                  : 'Only actual completed payments appear here. Use Manual Payment Entry to select a connected deceased record and log a payment.'}
              </p>
              {hasActiveFilters ? (
                <button type="button" className={styles.btnOutline} onClick={resetFilters}>
                  Reset Filters
                </button>
              ) : (
                <button type="button" className={styles.btnGold} onClick={openManualPaymentModal}>
                  + Record Manual Payment
                </button>
              )}
            </div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Receipt / Ref No.</th>
                  <th>Payor Name</th>
                  <th>Deceased Person</th>
                  <th>Covered Year / Period</th>
                  <th style={{ textAlign: 'right' }}>Amount Paid</th>
                  <th>Payment Date</th>
                  <th>Method</th>
                  <th style={{ textAlign: 'center' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginatedRows.map((tx) => (
                  <tr key={tx.id}>
                    <td>
                      <span className={styles.refBadge}>
                        {tx.orNo ? `OR #${tx.orNo}` : tx.refNo}
                      </span>
                      {tx.orNo && <div className={styles.cellSub}>{tx.refNo}</div>}
                    </td>
                    <td>
                      <div className={styles.cellPrimaryGold}>{tx.payorName}</div>
                      {tx.contactNo && <div className={styles.cellSub}>{tx.contactNo}</div>}
                    </td>
                    <td>
                      <div className={styles.cellPrimary}>{tx.deceasedName}</div>
                      <div className={styles.cellSub}>
                        {tx.deceasedRef ? `${tx.deceasedRef} · ` : ''}
                        {tx.graveLocation}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`${styles.yearTag} ${tx.yearCoveredStart === null ? styles.yearTagMuted : ''
                          }`}
                      >
                        {tx.coveredPeriodLabel}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <span className={styles.amtPaid}>₱{fmtCurrency(tx.amountPaid)}</span>
                    </td>
                    <td className={styles.tdNumeric}>{formatDateDisplay(tx.datePaid)}</td>
                    <td>{renderMethodBadge(tx.method)}</td>
                    <td style={{ textAlign: 'center' }}>
                      <div className={styles.rowActions}>
                        <button
                          type="button"
                          className={styles.rowBtn}
                          onClick={() => setDetailTx(tx)}
                        >
                          View
                        </button>
                        <button
                          type="button"
                          className={styles.rowBtn}
                          onClick={() => setReceiptTx(tx)}
                        >
                          Receipt
                        </button>
                        <button
                          type="button"
                          className={styles.rowBtn}
                          onClick={() => openEditModal(tx)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className={`${styles.rowBtn} ${styles.rowBtnDanger}`}
                          onClick={() => setArchiveTx(tx)}
                        >
                          Archive
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {filteredTransactions.length > 0 && (
          <div className={styles.panelFooter}>
            <div className={styles.paginationInfo}>
              Showing <strong>{showingStart}</strong>–<strong>{showingEnd}</strong> of{' '}
              <strong>{filteredTransactions.length}</strong> transactions
            </div>
            <div className={styles.paginationControls}>
              <select
                className={styles.selectInput}
                value={rowsPerPage}
                onChange={(e) => {
                  setRowsPerPage(Number(e.target.value));
                  setCurrentPage(1);
                }}
              >
                <option value={10}>10 / page</option>
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
              </select>
              <div className={styles.pageButtons}>
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={safePage === 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                >
                  ‹
                </button>
                {(() => {
                  const items: Array<number | 'ellipsis'> = [];
                  if (totalPages <= 7) {
                    for (let p = 1; p <= totalPages; p++) items.push(p);
                  } else {
                    items.push(1);
                    const start = Math.max(2, safePage - 1);
                    const end = Math.min(totalPages - 1, safePage + 1);
                    if (start > 2) items.push('ellipsis');
                    for (let p = start; p <= end; p++) items.push(p);
                    if (end < totalPages - 1) items.push('ellipsis');
                    items.push(totalPages);
                  }
                  return items.map((item, idx) =>
                    item === 'ellipsis' ? (
                      <span key={`el-${idx}`} className={styles.pageBtn} aria-hidden="true" style={{ pointerEvents: 'none', opacity: 0.6 }}>
                        …
                      </span>
                    ) : (
                      <button
                        key={item}
                        type="button"
                        className={`${styles.pageBtn} ${safePage === item ? styles.pageBtnActive : ''}`}
                        onClick={() => setCurrentPage(item)}
                      >
                        {item}
                      </button>
                    )
                  );
                })()}
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={safePage === totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                >
                  ›
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ================================================================
          MANUAL PAYMENT MODAL (CONNECTED TO DECEASED INFORMATION)
         ================================================================ */}
      {showManualModal && (() => {
        const hasSearchInput =
          deceasedSearch.trim().length > 0 || deceasedSectionFilter !== 'ALL';
        const visibleMatches = hasSearchInput ? filteredDeceasedForManual.slice(0, 8) : [];

        return (
          <div
            className={styles.modalOverlay}
            onClick={(e) => {
              if (e.target === e.currentTarget && !isSavingManual) setShowManualModal(false);
            }}
          >
            <div
              className={`${styles.modalContent} ${styles.modalManualClean}`}
              role="dialog"
              aria-modal="true"
              aria-labelledby="record-manual-payment-title"
            >
              {/* Fixed Modal Header */}
              <div className={styles.modalHeader}>
                <div className={styles.modalHeaderTitle}>
                  <h3 id="record-manual-payment-title">Record Manual Payment</h3>
                  <div className={styles.modalHeaderSub}>
                    <span>
                      Search for a deceased record to load its linked payor and plot details
                      automatically
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.modalClose}
                  aria-label="Close manual payment modal"
                  disabled={isSavingManual}
                  onClick={() => setShowManualModal(false)}
                >
                  ×
                </button>
              </div>

              {/* Single Clean Scrollable Body */}
              <div className={`${styles.modalBody} ${styles.manualCleanBody}`}>
                {manualBannerErr && (
                  <div className={styles.modalErrorBanner}>{manualBannerErr}</div>
                )}

                {lastRecordedTxId && (
                  <div className={styles.successBanner}>
                    <span>✓ Payment recorded and added to Payment Transaction History.</span>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        className={`${styles.btnOutline} ${styles.btnCompact}`}
                        onClick={() => {
                          const found = transactions.find((t) => t.id === lastRecordedTxId);
                          if (found) {
                            setShowManualModal(false);
                            setReceiptTx(found);
                          }
                        }}
                      >
                        View Receipt
                      </button>
                      <button
                        type="button"
                        className={`${styles.btnGold} ${styles.btnCompact}`}
                        onClick={() => setShowManualModal(false)}
                      >
                        Done
                      </button>
                    </div>
                  </div>
                )}

                {/* Section 1: Search-Only Deceased & Payor Selector */}
                <div className={styles.sectionCard}>
                  <div className={styles.sectionHeader}>
                    <div className={styles.sectionHeaderLeft}>
                      <span className={styles.sectionNum}>1</span>
                      <div>
                        <h4 className={styles.sectionTitle}>Deceased Person &amp; Linked Payor</h4>
                        <p className={styles.sectionDesc}>
                          Search by name, Deceased ID, payor, contact, or grave/lot — results load
                          on demand
                        </p>
                      </div>
                    </div>
                    <Link
                      href="/admin/deceased-information"
                      className={`${styles.btnOutline} ${styles.btnCompact}`}
                    >
                      Deceased Info →
                    </Link>
                  </div>

                  {!selectedDeceased ? (
                    <div className={styles.searchPickerWrap}>
                      <div className={styles.deceasedFilterRow}>
                        <div className={styles.searchWrap} style={{ maxWidth: 'none' }}>
                          <span className={styles.searchIcon}>⌕</span>
                          <input
                            type="text"
                            autoFocus
                            className={`${styles.searchInput} ${manualErrors.deceased ? styles.inputInvalid : ''}`}
                            placeholder="Type deceased name, ID, payor, contact, or plot…"
                            value={deceasedSearch}
                            onChange={(e) => {
                              setDeceasedSearch(e.target.value);
                              if (manualErrors.deceased) {
                                setManualErrors((prev) => ({ ...prev, deceased: '' }));
                              }
                            }}
                          />
                          {deceasedSearch && (
                            <button
                              type="button"
                              className={styles.searchClear}
                              aria-label="Clear deceased search"
                              onClick={() => setDeceasedSearch('')}
                            >
                              ×
                            </button>
                          )}
                        </div>
                        <select
                          className={styles.selectInput}
                          value={deceasedSectionFilter}
                          onChange={(e) => setDeceasedSectionFilter(e.target.value)}
                        >
                          <option value="ALL">All Sections</option>
                          {availableSections.map((sec) => (
                            <option key={sec} value={sec}>
                              {sec}
                            </option>
                          ))}
                        </select>
                      </div>

                      {manualErrors.deceased && (
                        <span className={styles.fieldError}>{manualErrors.deceased}</span>
                      )}

                      {!hasSearchInput ? (
                        <div className={styles.searchPromptBox}>
                          Start typing above to search{' '}
                          <strong>{deceasedRecords.length}</strong> connected deceased{' '}
                          {deceasedRecords.length === 1 ? 'record' : 'records'} (or choose a
                          section).
                        </div>
                      ) : loading ? (
                        <div className={styles.searchPromptBox}>
                          Loading connected Deceased Information…
                        </div>
                      ) : visibleMatches.length === 0 ? (
                        <div className={styles.searchPromptBox}>
                          No deceased records matched &quot;{deceasedSearch.trim()}&quot;. Try a
                          different name, ID, or plot number.
                        </div>
                      ) : (
                        <div className={styles.searchResultList}>
                          {visibleMatches.map((d) => (
                            <button
                              key={d.id}
                              type="button"
                              className={styles.searchResultItem}
                              onClick={() => selectDeceasedForManualPayment(d)}
                            >
                              <div className={styles.searchResultMain}>
                                <div className={styles.searchResultTop}>
                                  <span className={styles.searchResultName}>{d.name}</span>
                                  <span className={styles.refBadge}>{d.refNo}</span>
                                </div>
                                <div className={styles.searchResultSub}>
                                  <span>{d.graveLocation}</span>
                                  <span>·</span>
                                  <span className={styles.searchResultPayor}>
                                    Payor: {d.payorName}
                                  </span>
                                  {d.contactNo && (
                                    <>
                                      <span>·</span>
                                      <span>{d.contactNo}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                              <span className={styles.selectPillBtn}>Select</span>
                            </button>
                          ))}
                          {filteredDeceasedForManual.length > visibleMatches.length && (
                            <div className={styles.searchMoreHint}>
                              Showing top {visibleMatches.length} of{' '}
                              {filteredDeceasedForManual.length} matches — type more to narrow
                              results
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className={styles.selectedRecordCard}>
                        <div className={styles.selectedRecordTop}>
                          <div>
                            <h4 className={styles.selectedRecordName}>{selectedDeceased.name}</h4>
                            <div className={styles.selectedRecordMeta}>
                              <span className={styles.refBadge}>{selectedDeceased.refNo}</span>
                              <span>{selectedDeceased.graveLocation}</span>
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className={`${styles.btnGhost} ${styles.btnCompact}`}
                              onClick={() => {
                                setSelectedDeceasedId('');
                                setLastRecordedTxId(null);
                              }}
                            >
                              Change Record
                            </button>
                            <Link
                              href={`/admin/deceased-information?search=${encodeURIComponent(selectedDeceased.name)}`}
                              className={`${styles.btnOutline} ${styles.btnCompact}`}
                            >
                              View →
                            </Link>
                          </div>
                        </div>

                        <div className={styles.selectedKvGrid}>
                          <div className={styles.kvCell}>
                            <span className={styles.kvLabel}>Linked Payor</span>
                            <span className={`${styles.kvVal} ${styles.kvValGold}`}>
                              {selectedDeceased.payorName}
                            </span>
                          </div>
                          <div className={styles.kvCell}>
                            <span className={styles.kvLabel}>Contact No.</span>
                            <span className={styles.kvVal}>
                              {selectedDeceased.contactNo || '—'}
                            </span>
                          </div>
                          <div className={styles.kvCell}>
                            <span className={styles.kvLabel}>Annual Rate</span>
                            <span className={styles.kvVal}>
                              ₱{selectedDeceased.annualRentalRate.toLocaleString()} / yr
                            </span>
                          </div>
                          <div className={styles.kvCell}>
                            <span className={styles.kvLabel}>Date of Death</span>
                            <span className={styles.kvVal}>
                              {formatDateDisplay(selectedDeceased.deathDate)}
                            </span>
                          </div>
                          <div className={styles.kvCell}>
                            <span className={styles.kvLabel}>Burial Date</span>
                            <span className={styles.kvVal}>
                              {formatDateDisplay(selectedDeceased.burialDate)}
                            </span>
                          </div>
                          <div className={styles.kvCell}>
                            <span className={styles.kvLabel}>Recorded Payments</span>
                            <span className={styles.kvVal}>
                              {selectedDeceasedTransactions.length}{' '}
                              {selectedDeceasedTransactions.length === 1 ? 'tx' : 'txs'}
                            </span>
                          </div>
                        </div>

                        {selectedDeceasedTransactions.length > 0 && (
                          <div className={styles.recentTxMiniBox}>
                            <div className={styles.recentTxMiniTitle}>
                              Recent Recorded Payments ({selectedDeceasedTransactions.length})
                            </div>
                            <div className={styles.recentTxMiniList}>
                              {selectedDeceasedTransactions.slice(0, 4).map((tx) => (
                                <div key={tx.id} className={styles.recentTxMiniItem}>
                                  <span>
                                    <strong>{tx.coveredPeriodLabel}</strong> ·{' '}
                                    {tx.orNo ? `OR #${tx.orNo}` : tx.refNo} ·{' '}
                                    {formatDateDisplay(tx.datePaid)}
                                  </span>
                                  <span className={styles.amtPaid}>
                                    ₱{fmtCurrency(tx.amountPaid)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Payor Linkage Controls */}
                      <div className={styles.formGroup}>
                        <label className={styles.fieldLabel}>Payor for This Transaction</label>
                        <select
                          className={styles.formControl}
                          value={manualPayorMode}
                          onChange={(e) => {
                            const mode = e.target.value as 'linked' | 'select' | 'custom';
                            setManualPayorMode(mode);
                            setManualErrors((prev) => ({ ...prev, payor: '' }));
                          }}
                        >
                          {selectedDeceased.payorId && (
                            <option value="linked">
                              Use Linked Payor: {selectedDeceased.payorName}
                            </option>
                          )}
                          <option value="select">Choose Existing Registered Payor</option>
                          <option value="custom">Enter New / Walk-In Payor Name</option>
                        </select>
                      </div>

                      {manualPayorMode === 'select' && (
                        <div className={styles.formGroup}>
                          <label className={styles.fieldLabel}>Registered Payor</label>
                          <select
                            className={styles.formControl}
                            value={manualPayorId}
                            onChange={(e) => setManualPayorId(e.target.value)}
                          >
                            <option value="">-- Select Registered Payor --</option>
                            {payorOptions.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} {p.contactNo ? `(${p.contactNo})` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {manualPayorMode === 'custom' && (
                        <div className={styles.formGrid2}>
                          <div className={styles.formGroup}>
                            <label className={styles.fieldLabel}>
                              Payor Full Name<span className={styles.reqStar}>*</span>
                            </label>
                            <input
                              type="text"
                              className={`${styles.formControl} ${manualErrors.payor ? styles.inputInvalid : ''}`}
                              value={manualPayorName}
                              onChange={(e) => setManualPayorName(e.target.value)}
                              placeholder="e.g. Dela Cruz, Juan"
                            />
                            {manualErrors.payor && (
                              <span className={styles.fieldError}>{manualErrors.payor}</span>
                            )}
                          </div>
                          <div className={styles.formGroup}>
                            <label className={styles.fieldLabel}>Contact Number (Optional)</label>
                            <input
                              type="tel"
                              className={styles.formControl}
                              value={manualPayorContact}
                              onChange={(e) => setManualPayorContact(e.target.value)}
                              placeholder="09XX XXX XXXX"
                            />
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Section 2: Payment Transaction Details */}
                <div className={styles.sectionCard}>
                  <div className={styles.sectionHeader}>
                    <div className={styles.sectionHeaderLeft}>
                      <span className={styles.sectionNum}>2</span>
                      <div>
                        <h4 className={styles.sectionTitle}>Payment Details</h4>
                        <p className={styles.sectionDesc}>
                          Enter covered year/period, amount paid, date, method, and receipt number
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className={styles.modeSegment}>
                    <button
                      type="button"
                      className={`${styles.modeBtn} ${manualCoverageMode === 'single' ? styles.modeBtnActive : ''}`}
                      onClick={() => {
                        setManualCoverageMode('single');
                        setManualYearEnd(manualYearStart);
                        if (selectedDeceased) {
                          setManualAmount(String(selectedDeceased.annualRentalRate));
                        }
                      }}
                    >
                      Single Year
                    </button>
                    <button
                      type="button"
                      className={`${styles.modeBtn} ${manualCoverageMode === 'multi' ? styles.modeBtnActive : ''}`}
                      onClick={() => {
                        setManualCoverageMode('multi');
                        const nextEnd = Math.max(manualYearStart + 1, manualYearEnd);
                        setManualYearEnd(nextEnd);
                        if (selectedDeceased) {
                          setManualAmount(
                            String(
                              selectedDeceased.annualRentalRate * (nextEnd - manualYearStart + 1)
                            )
                          );
                        }
                      }}
                    >
                      Multiple Years
                    </button>
                  </div>

                  <div className={styles.formGrid2}>
                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="manual-year-start">
                        {manualCoverageMode === 'single' ? 'Covered Year' : 'Starting Year'}
                        <span className={styles.reqStar}>*</span>
                      </label>
                      <input
                        id="manual-year-start"
                        type="number"
                        min={1900}
                        max={currentYear + 20}
                        className={`${styles.formControl} ${manualErrors.period ? styles.inputInvalid : ''}`}
                        value={manualYearStart}
                        onChange={(e) => {
                          const y = Number(e.target.value) || currentYear;
                          setManualYearStart(y);
                          const nextEnd =
                            manualCoverageMode === 'single' || manualYearEnd < y ? y : manualYearEnd;
                          if (manualCoverageMode === 'single' || manualYearEnd < y) {
                            setManualYearEnd(nextEnd);
                          }
                          if (selectedDeceased && manualCoverageMode === 'multi' && nextEnd >= y) {
                            setManualAmount(
                              String(selectedDeceased.annualRentalRate * (nextEnd - y + 1))
                            );
                          }
                        }}
                      />
                    </div>

                    {manualCoverageMode === 'multi' && (
                      <div className={styles.formGroup}>
                        <label className={styles.fieldLabel} htmlFor="manual-year-end">
                          Ending Year<span className={styles.reqStar}>*</span>
                        </label>
                        <input
                          id="manual-year-end"
                          type="number"
                          min={manualYearStart}
                          max={currentYear + 20}
                          className={`${styles.formControl} ${manualErrors.period ? styles.inputInvalid : ''}`}
                          value={Math.max(manualYearStart, manualYearEnd)}
                          onChange={(e) => {
                            const endY = Number(e.target.value) || manualYearStart;
                            setManualYearEnd(endY);
                            if (selectedDeceased && endY >= manualYearStart) {
                              setManualAmount(
                                String(
                                  selectedDeceased.annualRentalRate * (endY - manualYearStart + 1)
                                )
                              );
                            }
                          }}
                        />
                      </div>
                    )}
                  </div>
                  {manualErrors.period && (
                    <span className={styles.fieldError}>{manualErrors.period}</span>
                  )}

                  <div className={styles.formGrid2}>
                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="manual-amount">
                        Amount Paid (₱)<span className={styles.reqStar}>*</span>
                      </label>
                      <input
                        id="manual-amount"
                        type="number"
                        min={0}
                        step="0.01"
                        className={`${styles.formControl} ${manualErrors.amount ? styles.inputInvalid : ''}`}
                        value={manualAmount}
                        onChange={(e) => {
                          setManualAmount(e.target.value);
                          setManualErrors((prev) => ({ ...prev, amount: '' }));
                        }}
                        placeholder="500.00"
                      />
                      {manualErrors.amount && (
                        <span className={styles.fieldError}>{manualErrors.amount}</span>
                      )}
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="manual-date">
                        Payment Date<span className={styles.reqStar}>*</span>
                      </label>
                      <input
                        id="manual-date"
                        type="date"
                        className={`${styles.formControl} ${manualErrors.date ? styles.inputInvalid : ''}`}
                        value={manualDate}
                        onChange={(e) => {
                          setManualDate(e.target.value);
                          setManualErrors((prev) => ({ ...prev, date: '' }));
                        }}
                      />
                      {manualErrors.date && (
                        <span className={styles.fieldError}>{manualErrors.date}</span>
                      )}
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="manual-method">
                        Payment Method
                      </label>
                      <select
                        id="manual-method"
                        className={styles.formControl}
                        value={manualMethod}
                        onChange={(e) => setManualMethod(e.target.value)}
                      >
                        <option value="Cash">Cash</option>
                        <option value="GCash">GCash</option>
                        <option value="Bank Transfer">Bank Transfer</option>
                        <option value="Check">Check</option>
                      </select>
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="manual-or">
                        Receipt / OR Number (Optional)
                      </label>
                      <input
                        id="manual-or"
                        type="text"
                        className={styles.formControl}
                        value={manualOrNo}
                        onChange={(e) => setManualOrNo(e.target.value)}
                        placeholder="e.g. OR-2026-0145"
                      />
                    </div>
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="manual-remarks">
                      Remarks (Optional)
                    </label>
                    <input
                      id="manual-remarks"
                      type="text"
                      className={styles.formControl}
                      value={manualRemarks}
                      onChange={(e) => setManualRemarks(e.target.value)}
                      placeholder="Optional notes for this payment transaction…"
                    />
                  </div>
                </div>
              </div>

              {/* Fixed Sticky Footer */}
              <div className={styles.modalFooter}>
                <span className={styles.manualFooterHint}>
                  {selectedDeceased
                    ? `Selected: ${selectedDeceased.name} (${selectedDeceased.refNo})`
                    : 'Search and select a deceased record above to enable recording'}
                </span>
                <div className={styles.modalFooterRight}>
                  <button
                    type="button"
                    className={styles.btnOutline}
                    disabled={isSavingManual}
                    onClick={() => setShowManualModal(false)}
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    className={styles.btnGold}
                    disabled={isSavingManual || !selectedDeceased}
                    onClick={handleSaveManualPayment}
                  >
                    {isSavingManual ? 'Recording Payment…' : 'Record Payment'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================================================================
          TRANSACTION DETAILS MODAL
         ================================================================ */}
      {detailTx && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetailTx(null);
          }}
        >
          <div className={`${styles.modalContent} ${styles.modalWide}`}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Payment Transaction Details</h3>
                <div className={styles.modalHeaderSub}>
                  <span className={styles.refBadge}>
                    {detailTx.orNo ? `OR #${detailTx.orNo}` : detailTx.refNo}
                  </span>
                  <span>{formatDateDisplay(detailTx.datePaid)}</span>
                  {renderMethodBadge(detailTx.method)}
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setDetailTx(null)}
              >
                ×
              </button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.formGrid2}>
                <div className={styles.sectionCard}>
                  <div className={styles.sectionHeader}>
                    <div className={styles.sectionHeaderLeft}>
                      <span className={styles.sectionNum}>1</span>
                      <h4 className={styles.sectionTitle}>Transaction Summary</h4>
                    </div>
                  </div>
                  <div className={styles.kvGrid}>
                    <div className={styles.kvCell}>
                      <span className={styles.kvLabel}>Amount Paid</span>
                      <span className={`${styles.kvVal} ${styles.kvValGreen}`}>
                        ₱{fmtCurrency(detailTx.amountPaid)}
                      </span>
                    </div>
                    <div className={styles.kvCell}>
                      <span className={styles.kvLabel}>Payment Date</span>
                      <span className={styles.kvVal}>{formatDateDisplay(detailTx.datePaid)}</span>
                    </div>
                    <div className={styles.kvCell}>
                      <span className={styles.kvLabel}>Covered Year / Period</span>
                      <span className={styles.kvVal}>{detailTx.coveredPeriodLabel}</span>
                    </div>
                    <div className={styles.kvCell}>
                      <span className={styles.kvLabel}>Payment Method</span>
                      <span className={styles.kvVal}>{detailTx.method}</span>
                    </div>
                    <div className={styles.kvCell}>
                      <span className={styles.kvLabel}>Receipt / OR No.</span>
                      <span className={styles.kvVal}>{detailTx.orNo || '—'}</span>
                    </div>
                    <div className={styles.kvCell}>
                      <span className={styles.kvLabel}>Reference No.</span>
                      <span className={styles.kvVal}>{detailTx.refNo}</span>
                    </div>
                    <div className={`${styles.kvCell} ${styles.kvFull}`}>
                      <span className={styles.kvLabel}>Recorded By</span>
                      <span className={styles.kvVal}>{detailTx.recordedBy}</span>
                    </div>
                    <div className={`${styles.kvCell} ${styles.kvFull}`}>
                      <span className={styles.kvLabel}>Remarks</span>
                      <span className={styles.kvVal}>{detailTx.remarks || '—'}</span>
                    </div>
                  </div>
                </div>

                <div className={styles.sectionCard}>
                  <div className={styles.sectionHeader}>
                    <div className={styles.sectionHeaderLeft}>
                      <span className={styles.sectionNum}>2</span>
                      <h4 className={styles.sectionTitle}>Linked Payor &amp; Deceased</h4>
                    </div>
                    <Link
                      href={`/admin/deceased-information?search=${encodeURIComponent(detailTx.deceasedName)}`}
                      className={`${styles.btnOutline} ${styles.btnCompact}`}
                    >
                      Deceased Info →
                    </Link>
                  </div>
                  <div className={styles.kvGrid}>
                    <div className={styles.kvCell}>
                      <span className={styles.kvLabel}>Payor Name</span>
                      <span className={`${styles.kvVal} ${styles.kvValGold}`}>
                        {detailTx.payorName}
                      </span>
                    </div>
                    <div className={styles.kvCell}>
                      <span className={styles.kvLabel}>Contact Number</span>
                      <span className={styles.kvVal}>{detailTx.contactNo || '—'}</span>
                    </div>
                    <div className={`${styles.kvCell} ${styles.kvFull}`}>
                      <span className={styles.kvLabel}>Address</span>
                      <span className={styles.kvVal}>{detailTx.address || '—'}</span>
                    </div>
                    <div className={`${styles.kvCell} ${styles.kvFull}`}>
                      <span className={styles.kvLabel}>Deceased Person</span>
                      <span className={styles.kvVal}>{detailTx.deceasedName}</span>
                    </div>
                    <div className={styles.kvCell}>
                      <span className={styles.kvLabel}>Deceased ID</span>
                      <span className={styles.kvVal}>{detailTx.deceasedRef || '—'}</span>
                    </div>
                    <div className={styles.kvCell}>
                      <span className={styles.kvLabel}>Grave / Lot</span>
                      <span className={styles.kvVal}>{detailTx.graveLocation}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className={styles.modalFooter}>
              <div className={styles.modalFooterGroup}>
                <button
                  type="button"
                  className={styles.btnOutline}
                  onClick={() => {
                    const target = detailTx;
                    setDetailTx(null);
                    setReceiptTx(target);
                  }}
                >
                  Print Receipt
                </button>
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={() => {
                    const target = detailTx;
                    setDetailTx(null);
                    openEditModal(target);
                  }}
                >
                  Edit Payment
                </button>
                <button
                  type="button"
                  className={styles.btnDanger}
                  onClick={() => {
                    const target = detailTx;
                    setDetailTx(null);
                    setArchiveTx(target);
                  }}
                >
                  Archive
                </button>
              </div>
              <button type="button" className={styles.btnGold} onClick={() => setDetailTx(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          OFFICIAL RECEIPT PREVIEW MODAL
         ================================================================ */}
      {receiptTx && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget) setReceiptTx(null);
          }}
        >
          <div className={`${styles.modalContent} ${styles.modalCompact}`}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Official Receipt Preview</h3>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setReceiptTx(null)}
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.receiptPaper}>
                <div className={styles.receiptTitle}>OFFICIAL RECEIPT</div>
                <div className={styles.receiptSub}>Municipality of Jasaan Public Cemetery</div>
                <div className={styles.receiptDivider} />
                <div className={styles.receiptRow}>
                  <span>Receipt / Ref:</span>
                  <strong>{receiptTx.orNo ? `OR #${receiptTx.orNo}` : receiptTx.refNo}</strong>
                </div>
                <div className={styles.receiptRow}>
                  <span>Payment Date:</span>
                  <span>{formatDateDisplay(receiptTx.datePaid)}</span>
                </div>
                <div className={styles.receiptRow}>
                  <span>Covered Period:</span>
                  <span>{receiptTx.coveredPeriodLabel}</span>
                </div>
                <div className={styles.receiptRow}>
                  <span>Payor:</span>
                  <span>{receiptTx.payorName}</span>
                </div>
                <div className={styles.receiptRow}>
                  <span>Deceased:</span>
                  <span>{receiptTx.deceasedName}</span>
                </div>
                <div className={styles.receiptRow}>
                  <span>Grave / Lot:</span>
                  <span>{receiptTx.graveLocation}</span>
                </div>
                <div className={styles.receiptRow}>
                  <span>Method:</span>
                  <span>{receiptTx.method}</span>
                </div>
                <div className={styles.receiptDivider} />
                <div className={styles.receiptRow}>
                  <strong>AMOUNT PAID</strong>
                  <strong>₱ {fmtCurrency(receiptTx.amountPaid)}</strong>
                </div>
                <div className={styles.receiptDivider} />
                <div style={{ textAlign: 'center', fontWeight: 700 }}>THANK YOU</div>
              </div>
            </div>
            <div className={styles.modalFooter}>
              <div />
              <div className={styles.modalFooterGroup}>
                <button
                  type="button"
                  className={styles.btnOutline}
                  onClick={() => setReceiptTx(null)}
                >
                  Close
                </button>
                <button type="button" className={styles.btnGold} onClick={() => window.print()}>
                  Print Receipt
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          EDIT PAYMENT TRANSACTION MODAL
         ================================================================ */}
      {editTx && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSavingEdit) setEditTx(null);
          }}
        >
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Edit Payment Transaction</h3>
                <div className={styles.modalHeaderSub}>
                  <span>{editTx.deceasedName}</span>
                  <span className={styles.refBadge}>
                    {editTx.orNo ? `OR #${editTx.orNo}` : editTx.refNo}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                disabled={isSavingEdit}
                onClick={() => setEditTx(null)}
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              {editError && <div className={styles.modalErrorBanner}>{editError}</div>}

              <div className={styles.formGrid2}>
                <div className={styles.formGroup}>
                  <label className={styles.fieldLabel}>Amount Paid (₱)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    className={styles.formControl}
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                  />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.fieldLabel}>Payment Date</label>
                  <input
                    type="date"
                    className={styles.formControl}
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                  />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.fieldLabel}>Payment Method</label>
                  <select
                    className={styles.formControl}
                    value={editMethod}
                    onChange={(e) => setEditMethod(e.target.value)}
                  >
                    <option value="Cash">Cash</option>
                    <option value="GCash">GCash</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Check">Check</option>
                  </select>
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.fieldLabel}>Receipt / OR No.</label>
                  <input
                    type="text"
                    className={styles.formControl}
                    value={editOrNo}
                    onChange={(e) => setEditOrNo(e.target.value)}
                    placeholder="e.g. OR-2026-0145"
                  />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.fieldLabel}>Covered Start Year</label>
                  <input
                    type="number"
                    min={1900}
                    max={currentYear + 20}
                    className={styles.formControl}
                    value={editYearStart}
                    onChange={(e) => setEditYearStart(e.target.value)}
                    placeholder="e.g. 2026"
                  />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.fieldLabel}>Covered End Year</label>
                  <input
                    type="number"
                    min={1900}
                    max={currentYear + 20}
                    className={styles.formControl}
                    value={editYearEnd}
                    onChange={(e) => setEditYearEnd(e.target.value)}
                    placeholder="e.g. 2026"
                  />
                </div>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.fieldLabel}>Remarks</label>
                <input
                  type="text"
                  className={styles.formControl}
                  value={editRemarks}
                  onChange={(e) => setEditRemarks(e.target.value)}
                />
              </div>
            </div>
            <div className={styles.modalFooter}>
              <div />
              <div className={styles.modalFooterGroup}>
                <button
                  type="button"
                  className={styles.btnOutline}
                  disabled={isSavingEdit}
                  onClick={() => setEditTx(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.btnGold}
                  disabled={isSavingEdit}
                  onClick={handleSaveEditPayment}
                >
                  {isSavingEdit ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          ARCHIVE TRANSACTION MODAL
         ================================================================ */}
      {archiveTx && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget && !isArchiving) setArchiveTx(null);
          }}
        >
          <div className={`${styles.modalContent} ${styles.modalCompact}`}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Archive Payment Transaction</h3>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                disabled={isArchiving}
                onClick={() => setArchiveTx(null)}
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              <p style={{ margin: 0, fontSize: '0.85rem', lineHeight: 1.55 }}>
                Archive payment record{' '}
                <strong>{archiveTx.orNo ? `OR #${archiveTx.orNo}` : archiveTx.refNo}</strong> (₱
                {fmtCurrency(archiveTx.amountPaid)}) paid by <strong>{archiveTx.payorName}</strong>{' '}
                for <strong>{archiveTx.deceasedName}</strong>? You can still review archived records
                in the Archive module.
              </p>
            </div>
            <div className={styles.modalFooter}>
              <div />
              <div className={styles.modalFooterGroup}>
                <button
                  type="button"
                  className={styles.btnOutline}
                  disabled={isArchiving}
                  onClick={() => setArchiveTx(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.btnDanger}
                  disabled={isArchiving}
                  onClick={handleConfirmArchive}
                >
                  {isArchiving ? 'Archiving…' : 'Confirm Archive'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
