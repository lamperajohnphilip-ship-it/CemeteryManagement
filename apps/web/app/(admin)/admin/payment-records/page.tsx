'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styles from './page.module.css';
import {
  getStandalonePaymentRecords,
  addStandalonePaymentRecord,
  updatePaymentRecord,
  bulkImportPaymentRecords,
  type StandalonePaymentItem,
  type PaymentImportRowInput,
} from '../../../actions/payments';
import {
  getAdminClientCache,
  setAdminClientCache,
  invalidateAdminClientCache,
} from '../../../../lib/admin-client-cache';
import {
  buildDeceasedRentalTimeline,
  calculateProgressiveAnnualFee,
  formatCompactYearRanges,
  type RentalYearRow,
} from '../../../../lib/rental-timeline';

const PAYMENT_METHODS = ['Cash', 'GCash', 'Bank Transfer', 'Check', 'Online'] as const;
const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;

type StatusFilter = 'All' | 'Paid' | 'Partially Paid' | 'Unpaid' | 'Overdue';
type SortOption =
  | 'date_desc'
  | 'date_asc'
  | 'amount_desc'
  | 'amount_asc'
  | 'payor_asc'
  | 'deceased_asc';

type ParsedImportRow = PaymentImportRowInput & {
  rowNumber: number;
  previewStatus: 'Ready' | 'Missing Required';
  previewError?: string;
};

type ImportSummary = {
  totalDetected: number;
  imported: number;
  skippedEmpty: number;
  skippedDuplicates: number;
  failedCount: number;
  failedRows: Array<{ rowNumber: number; label: string; reason: string }>;
};

function formatPeso(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `₱${safe.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDateDisplay(raw?: string | null): string {
  if (!raw) return '—';
  const trimmed = raw.trim();
  if (!trimmed) return '—';
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    const dt = new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])));
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString('en-US', {
        month: 'short',
        day: '2-digit',
        year: 'numeric',
        timeZone: 'UTC',
      });
    }
  }
  const dt = new Date(trimmed);
  if (!Number.isNaN(dt.getTime())) {
    return dt.toLocaleDateString('en-US', {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
    });
  }
  return trimmed;
}

function getMethodClass(method: string): string {
  const m = (method || '').toLowerCase();
  if (m.includes('cash')) return styles.methodCash || '';
  if (m.includes('gcash')) return styles.methodGcash || '';
  if (m.includes('bank')) return styles.methodBank || '';
  if (m.includes('check')) return styles.methodCheck || '';
  return '';
}

function getStatusPillClass(status: string): string {
  if (status === 'Paid') return styles.statusPaid || '';
  if (status === 'Partially Paid') return styles.statusPartial || '';
  if (status === 'Overdue') return styles.statusOverdue || '';
  return styles.statusUnpaid || '';
}

function csvEscape(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function normalizeHeaderKey(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function extractYearFromDateString(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (iso) {
    const yr = Number(iso[1]);
    return yr >= 1900 && yr <= 2100 ? yr : null;
  }
  const dt = new Date(trimmed);
  if (!Number.isNaN(dt.getTime())) {
    const yr = dt.getUTCFullYear();
    return yr >= 1900 && yr <= 2100 ? yr : null;
  }
  return null;
}

function formatImportedDateCell(raw: unknown, XLSXModule: any): string {
  if (raw === null || raw === undefined || raw === '') return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw >= 1900 && raw <= 2100 && Number.isInteger(raw)) {
      return `${raw}-01-01`;
    }
    if (raw > 1000 && XLSXModule?.SSF?.parse_date_code) {
      const parsed = XLSXModule.SSF.parse_date_code(raw);
      if (parsed && parsed.y >= 1900 && parsed.y <= 2100) {
        const m = String(parsed.m || 1).padStart(2, '0');
        const d = String(parsed.d || 1).padStart(2, '0');
        return `${parsed.y}-${m}-${d}`;
      }
    }
    return String(raw);
  }
  const str = String(raw).trim();
  if (!str) return '';
  if (/^\d{4}$/.test(str)) return `${str}-01-01`;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(str);
  if (iso) {
    return `${iso[1]}-${iso[2]!.padStart(2, '0')}-${iso[3]!.padStart(2, '0')}`;
  }
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    if (y >= 1900 && y <= 2100) return `${y}-${m}-${d}`;
  }
  return str;
}

function parseYearField(raw: unknown): { start?: number; end?: number } {
  if (raw === null || raw === undefined || raw === '') return {};
  const str = String(raw).trim();
  if (!str) return {};
  const rangeMatch = /(\d{4})\s*[-–—to]+\s*(\d{4})/i.exec(str);
  if (rangeMatch) {
    const s = Number(rangeMatch[1]);
    const e = Number(rangeMatch[2]);
    if (s >= 1900 && e >= s) return { start: s, end: e };
  }
  const singleMatch = /(\d{4})/.exec(str);
  if (singleMatch) {
    const y = Number(singleMatch[1]);
    if (y >= 1900 && y <= 2100) return { start: y, end: y };
  }
  return {};
}

function parseNumericCell(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const cleaned = String(raw).replace(/[^0-9.-]/g, '');
  if (!cleaned) return undefined;
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : undefined;
}

type CachedStandalonePayments = {
  records: StandalonePaymentItem[];
  currentCalendarYear: number;
  todayIso: string;
};

export default function PaymentRecordsPage() {
  const initialCachedPayments = getAdminClientCache<CachedStandalonePayments>(
    'payments:standalone',
    120_000
  );
  const [records, setRecords] = useState<StandalonePaymentItem[]>(
    initialCachedPayments?.data.records ?? []
  );
  const [currentCalendarYear, setCurrentCalendarYear] = useState<number>(
    initialCachedPayments?.data.currentCalendarYear ?? new Date().getFullYear()
  );
  const [todayIso, setTodayIso] = useState<string>(
    initialCachedPayments?.data.todayIso ?? (new Date().toISOString().split('T')[0] || '')
  );
  const [loading, setLoading] = useState(!initialCachedPayments);
  const [refreshing, setRefreshing] = useState(false);

  // Filters & Pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [yearFilter, setYearFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [dateFilter, setDateFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState('All');
  const [sortBy, setSortBy] = useState<SortOption>('date_desc');
  const [pageSize, setPageSize] = useState<number>(10);
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Toast & Saving Loader
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null);
  const [savingOverlay, setSavingOverlay] = useState<string | null>(null);

  // Add Payment Floating Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [addPayorName, setAddPayorName] = useState('');
  const [addContactNo, setAddContactNo] = useState('');
  const [addDeceasedName, setAddDeceasedName] = useState('');
  const [addDateOfDeath, setAddDateOfDeath] = useState('');
  const [addSelectedYears, setAddSelectedYears] = useState<number[]>([]);
  const [addYearStart, setAddYearStart] = useState(String(new Date().getFullYear()));
  const [addYearEnd, setAddYearEnd] = useState(String(new Date().getFullYear()));
  const [addAmountPaid, setAddAmountPaid] = useState('500');
  const [addDatePaid, setAddDatePaid] = useState(new Date().toISOString().split('T')[0] || '');
  const [addMethod, setAddMethod] = useState<string>('Cash');
  const [addOrNo, setAddOrNo] = useState('');
  const [addRemarks, setAddRemarks] = useState('');
  const [addError, setAddError] = useState('');

  // View Floating Modal
  const [viewingRecord, setViewingRecord] = useState<StandalonePaymentItem | null>(null);
  const [viewReceiptMode, setViewReceiptMode] = useState(false);
  const [viewBreakdownFilter, setViewBreakdownFilter] = useState<StatusFilter>('All');

  // Edit Floating Modal
  const [editingRecord, setEditingRecord] = useState<StandalonePaymentItem | null>(null);
  const [editPayorName, setEditPayorName] = useState('');
  const [editContactNo, setEditContactNo] = useState('');
  const [editDeceasedName, setEditDeceasedName] = useState('');
  const [editDateOfDeath, setEditDateOfDeath] = useState('');
  const [editYearStart, setEditYearStart] = useState('');
  const [editYearEnd, setEditYearEnd] = useState('');
  const [editFeeDue, setEditFeeDue] = useState('');
  const [editAmountPaid, setEditAmountPaid] = useState('');
  const [editDatePaid, setEditDatePaid] = useState('');
  const [editMethod, setEditMethod] = useState('Cash');
  const [editOrNo, setEditOrNo] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [editError, setEditError] = useState('');

  // Edit Modal — Add Payment for Next Year Balance (up to current year)
  const [showEditNextYearForm, setShowEditNextYearForm] = useState(false);
  const [nextYearSelected, setNextYearSelected] = useState<number[]>([]);
  const [nextYearAmountPaid, setNextYearAmountPaid] = useState('');
  const [nextYearDatePaid, setNextYearDatePaid] = useState('');
  const [nextYearMethod, setNextYearMethod] = useState('Cash');
  const [nextYearOrNo, setNextYearOrNo] = useState('');
  const [nextYearRemarks, setNextYearRemarks] = useState('');
  const [nextYearError, setNextYearError] = useState('');

  // Archive Floating Modal
  const [archivingRecord, setArchivingRecord] = useState<StandalonePaymentItem | null>(null);
  const [archiveReason, setArchiveReason] = useState('');

  // Import CSV/Excel Floating Modal
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importRows, setImportRows] = useState<ParsedImportRow[]>([]);
  const [importError, setImportError] = useState('');
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);

  const showToast = useCallback((msg: string, err = false) => {
    setToast({ msg, err });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadRecords = useCallback(
    async (bypassCache = false) => {
      if (bypassCache) {
        invalidateAdminClientCache('payments:standalone');
        setRefreshing(true);
      } else {
        const cached = getAdminClientCache<CachedStandalonePayments>(
          'payments:standalone',
          120_000
        );
        if (cached) {
          setRecords(cached.data.records);
          setCurrentCalendarYear(cached.data.currentCalendarYear);
          setTodayIso(cached.data.todayIso);
          setLoading(false);
          if (!cached.isStale) return;
        } else {
          setLoading(true);
        }
      }
      try {
        const res = await getStandalonePaymentRecords({ bypassCache });
        if (res.success && 'records' in res) {
          const nextRecords = res.records || [];
          const nextYear = res.currentCalendarYear || new Date().getFullYear();
          const nextToday = res.todayIso || new Date().toISOString().split('T')[0] || '';
          setRecords(nextRecords);
          setCurrentCalendarYear(nextYear);
          setTodayIso(nextToday);
          setAdminClientCache<CachedStandalonePayments>('payments:standalone', {
            records: nextRecords,
            currentCalendarYear: nextYear,
            todayIso: nextToday,
          });
        } else {
          showToast(('error' in res && res.error) || 'Failed to load payment records.', true);
        }
      } catch (err: any) {
        showToast(err?.message || 'Failed to load payment records.', true);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    void loadRecords(false);
  }, [loadRecords]);

  // Reset pagination whenever filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, yearFilter, statusFilter, dateFilter, methodFilter, sortBy, pageSize]);

  // KPI metrics derived strictly from Payment Records
  const kpi = useMemo(() => {
    let totalCollected = 0;
    let collectedThisYear = 0;
    let totalOutstanding = 0;

    for (const r of records) {
      totalCollected += r.amountPaid || 0;
      totalOutstanding += r.balance || 0;
      const paidYr = r.datePaid ? Number(r.datePaid.slice(0, 4)) : 0;
      if (paidYr === currentCalendarYear) {
        collectedThisYear += r.amountPaid || 0;
      }
    }

    return {
      totalRecords: records.length,
      totalCollected: Math.round(totalCollected * 100) / 100,
      collectedThisYear: Math.round(collectedThisYear * 100) / 100,
      totalOutstanding: Math.round(totalOutstanding * 100) / 100,
    };
  }, [records, currentCalendarYear]);

  // Dynamic Year Filter Options
  const availableYears = useMemo(() => {
    const yrs = new Set<number>();
    for (const r of records) {
      for (const y of r.coveredYears) yrs.add(y);
      if (r.deathYear) yrs.add(r.deathYear);
    }
    return Array.from(yrs).sort((a, b) => b - a);
  }, [records]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      yearFilter !== 'All' ||
      statusFilter !== 'All' ||
      dateFilter ||
      methodFilter !== 'All' ||
      sortBy !== 'date_desc'
  );

  const resetFilters = () => {
    setSearchQuery('');
    setYearFilter('All');
    setStatusFilter('All');
    setDateFilter('');
    setMethodFilter('All');
    setSortBy('date_desc');
  };

  // Filtered & Sorted Records
  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const yrNum = yearFilter !== 'All' ? Number(yearFilter) : null;

    const list = records.filter((r) => {
      if (q) {
        const hay = [
          r.refNo,
          r.orNo,
          r.payorName,
          r.contactNo,
          r.deceasedName,
          r.dateOfDeath,
          formatDateDisplay(r.dateOfDeath),
          r.coveredPeriodLabel,
          r.method,
          r.status,
          r.remarks,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (yrNum !== null) {
        const matchesYear =
          r.coveredYears.includes(yrNum) ||
          r.deathYear === yrNum ||
          (r.datePaid && r.datePaid.startsWith(String(yrNum)));
        if (!matchesYear) return false;
      }
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (dateFilter && !r.datePaid.startsWith(dateFilter)) return false;
      if (methodFilter !== 'All' && r.method.toLowerCase() !== methodFilter.toLowerCase()) {
        return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (sortBy) {
        case 'date_asc':
          return (a.datePaid || '').localeCompare(b.datePaid || '');
        case 'amount_desc':
          return b.amountPaid - a.amountPaid;
        case 'amount_asc':
          return a.amountPaid - b.amountPaid;
        case 'payor_asc':
          return a.payorName.localeCompare(b.payorName);
        case 'deceased_asc':
          return a.deceasedName.localeCompare(b.deceasedName);
        case 'date_desc':
        default:
          return (b.datePaid || b.createdAt).localeCompare(a.datePaid || a.createdAt);
      }
    });

    return list;
  }, [records, searchQuery, yearFilter, statusFilter, dateFilter, methodFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRecords = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRecords.slice(start, start + pageSize);
  }, [filteredRecords, safePage, pageSize]);

  // ================================================================
  // ADD PAYMENT LOGIC (STANDALONE, FREE-TEXT, STARTING FEE ₱500 + ₱50/YR)
  // ================================================================
  const addDeathYear = useMemo(() => extractYearFromDateString(addDateOfDeath), [addDateOfDeath]);

  const addProgressiveYearOptions = useMemo(() => {
    if (addDeathYear === null) return [];
    const endYr = Math.max(currentCalendarYear, addDeathYear);
    const list: Array<{ year: number; fee: number }> = [];
    for (let y = addDeathYear; y <= endYr && list.length < 50; y++) {
      list.push({ year: y, fee: calculateProgressiveAnnualFee(y, addDeathYear) });
    }
    return list;
  }, [addDeathYear, currentCalendarYear]);

  // When Date of Death changes inside Add modal, auto-select starting year (₱500)
  useEffect(() => {
    if (!showAddModal) return;
    if (addDeathYear !== null) {
      setAddSelectedYears([addDeathYear]);
      setAddYearStart(String(addDeathYear));
      setAddYearEnd(String(addDeathYear));
      setAddAmountPaid('500');
    } else {
      setAddSelectedYears([]);
    }
  }, [addDeathYear, showAddModal]);

  const addComputedFeeDue = useMemo(() => {
    if (addDeathYear !== null) {
      const yrs = addSelectedYears.length > 0 ? addSelectedYears : [addDeathYear];
      return Math.round(
        yrs.reduce((sum, y) => sum + calculateProgressiveAnnualFee(y, addDeathYear), 0) * 100
      ) / 100;
    }
    const yStart = parseInt(addYearStart, 10);
    const yEnd = parseInt(addYearEnd, 10);
    if (Number.isInteger(yStart) && Number.isInteger(yEnd) && yEnd >= yStart) {
      return Math.min(50, yEnd - yStart + 1) * 500;
    }
    return 500;
  }, [addDeathYear, addSelectedYears, addYearStart, addYearEnd]);

  const addParsedPaid = useMemo(() => {
    const n = parseFloat(addAmountPaid);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
  }, [addAmountPaid]);

  const addComputedBalance = Math.max(0, Math.round((addComputedFeeDue - addParsedPaid) * 100) / 100);

  const openAddModal = () => {
    setAddPayorName('');
    setAddContactNo('');
    setAddDeceasedName('');
    setAddDateOfDeath('');
    setAddSelectedYears([]);
    setAddYearStart(String(currentCalendarYear));
    setAddYearEnd(String(currentCalendarYear));
    setAddAmountPaid('500');
    setAddDatePaid(todayIso || new Date().toISOString().split('T')[0] || '');
    setAddMethod('Cash');
    setAddOrNo('');
    setAddRemarks('');
    setAddError('');
    setShowAddModal(true);
  };

  const toggleAddYear = (yr: number) => {
    setAddSelectedYears((prev) => {
      const exists = prev.includes(yr);
      const next = exists ? prev.filter((y) => y !== yr) : [...prev, yr].sort((a, b) => a - b);
      if (addDeathYear !== null && next.length > 0) {
        const nextDue = next.reduce(
          (sum, y) => sum + calculateProgressiveAnnualFee(y, addDeathYear),
          0
        );
        setAddAmountPaid(String(nextDue));
      } else if (next.length === 0) {
        setAddAmountPaid('0');
      }
      return next;
    });
  };

  const selectAllAddYears = () => {
    if (addDeathYear === null) return;
    const all = addProgressiveYearOptions.map((o) => o.year);
    const total = addProgressiveYearOptions.reduce((sum, o) => sum + o.fee, 0);
    setAddSelectedYears(all);
    setAddAmountPaid(String(total));
  };

  const selectStartingAddYear = () => {
    if (addDeathYear === null) return;
    setAddSelectedYears([addDeathYear]);
    setAddAmountPaid('500');
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError('');

    if (addPayorName.trim().length < 2) {
      setAddError('Payor name is required.');
      return;
    }
    if (addDeceasedName.trim().length < 2) {
      setAddError('Deceased person name is required.');
      return;
    }
    if (addDeathYear !== null && addSelectedYears.length === 0) {
      setAddError('Select at least one payment year.');
      return;
    }
    const paid = parseFloat(addAmountPaid);
    if (!Number.isFinite(paid) || paid < 0) {
      setAddError('Enter a valid payment amount.');
      return;
    }
    if (paid > addComputedFeeDue + 0.005) {
      setAddError(`Amount paid cannot exceed ${formatPeso(addComputedFeeDue)}.`);
      return;
    }

    const yStart = parseInt(addYearStart, 10) || currentCalendarYear;
    const yEnd = Math.max(yStart, parseInt(addYearEnd, 10) || yStart);

    setSavingOverlay('Saving payment record...');
    try {
      const res = await addStandalonePaymentRecord({
        payorName: addPayorName.trim(),
        contactNo: addContactNo.trim(),
        deceasedName: addDeceasedName.trim(),
        dateOfDeath: addDateOfDeath.trim() || undefined,
        selectedYears: addDeathYear !== null ? addSelectedYears : undefined,
        yearCoveredStart: addDeathYear === null ? yStart : undefined,
        yearCoveredEnd: addDeathYear === null ? yEnd : undefined,
        amountPaid: paid,
        datePaid: addDatePaid || todayIso,
        method: addMethod,
        orNo: addOrNo.trim() || undefined,
        remarks: addRemarks.trim() || undefined,
      });

      if (!res.success) {
        setAddError(res.error || 'Failed to save payment record.');
        return;
      }

      setShowAddModal(false);
      showToast('Payment record saved.');
      await loadRecords(true);
    } catch (err: any) {
      setAddError(err?.message || 'Failed to save payment record.');
    } finally {
      setSavingOverlay(null);
    }
  };

  // ================================================================
  // VIEW FLOATING MODAL + PROGRESSIVE YEARLY BREAKDOWN
  // ================================================================
  const openViewModal = (record: StandalonePaymentItem) => {
    setViewingRecord(record);
    setViewReceiptMode(false);
    setViewBreakdownFilter('All');
  };

  const viewingTimeline = useMemo<RentalYearRow[]>(() => {
    if (!viewingRecord || !viewingRecord.dateOfDeath) return [];
    const targetName = viewingRecord.deceasedName.trim().toLowerCase();
    const targetDod = viewingRecord.dateOfDeath;

    const matchingPayments = records
      .filter((r) => {
        if (r.deceasedName.trim().toLowerCase() !== targetName) return false;
        if (r.dateOfDeath && targetDod && r.dateOfDeath !== targetDod) return false;
        return true;
      })
      .map((r) => ({
        id: r.id,
        REF_NO: r.refNo,
        OR_NO: r.orNo || null,
        YEAR: r.yearCoveredStart,
        yearCoveredStart: r.yearCoveredStart,
        yearCoveredEnd: r.yearCoveredEnd,
        TOTAL_DUE: r.amountDue,
        PAID: r.amountPaid,
        BALANCE: r.balance,
        STATUS: r.status,
        DATE_PAID: r.datePaid,
        METHOD: r.method,
        REMARKS: r.remarks,
        reviewNotes:
          r.coveredYears.length > 0 ? `AllocatedYears:${r.coveredYears.join(',')}` : null,
        paymentType: 'RENTAL',
        isArchived: false,
        isPlaceholder: false,
        createdAt: r.createdAt,
      }));

    const tl = buildDeceasedRentalTimeline(
      { DATE_OF_DEATH: targetDod },
      matchingPayments,
      todayIso
    );
    return tl.timeline;
  }, [viewingRecord, records, todayIso]);

  const filteredViewingTimeline = useMemo(() => {
    if (viewBreakdownFilter === 'All') return viewingTimeline;
    return viewingTimeline.filter((r) => r.status === viewBreakdownFilter);
  }, [viewingTimeline, viewBreakdownFilter]);

  const viewingUnpaidSummary = useMemo(() => {
    const unpaidRows = viewingTimeline.filter(
      (row) => row.year <= currentCalendarYear && row.balance > 0.005
    );
    const totalUnpaidAmount =
      Math.round(unpaidRows.reduce((sum, row) => sum + row.balance, 0) * 100) / 100;
    const unpaidYearsList = unpaidRows.map((row) => row.year);
    return {
      count: unpaidRows.length,
      yearsLabel: unpaidYearsList.length > 0 ? formatCompactYearRanges(unpaidYearsList) : '',
      totalUnpaidAmount,
    };
  }, [viewingTimeline, currentCalendarYear]);

  // ================================================================
  // EDIT FLOATING MODAL (EVERY FIELD EDITABLE)
  // ================================================================
  const openEditModal = (record: StandalonePaymentItem) => {
    setEditingRecord(record);
    setEditPayorName(record.payorName === '—' ? '' : record.payorName);
    setEditContactNo(record.contactNo || '');
    setEditDeceasedName(record.deceasedName === '—' ? '' : record.deceasedName);
    setEditDateOfDeath(record.dateOfDeath || '');
    setEditYearStart(String(record.yearCoveredStart ?? record.deathYear ?? currentCalendarYear));
    setEditYearEnd(
      String(
        record.yearCoveredEnd ??
          record.yearCoveredStart ??
          record.deathYear ??
          currentCalendarYear
      )
    );
    setEditFeeDue(String(record.amountDue));
    setEditAmountPaid(String(record.amountPaid));
    setEditDatePaid(record.datePaid || todayIso);
    setEditMethod(record.method || 'Cash');
    setEditOrNo(record.orNo || '');
    setEditRemarks(record.remarks || '');
    setEditError('');
    setShowEditNextYearForm(false);
    setNextYearSelected([]);
    setNextYearAmountPaid('');
    setNextYearDatePaid(todayIso || new Date().toISOString().split('T')[0] || '');
    setNextYearMethod(record.method || 'Cash');
    setNextYearOrNo('');
    setNextYearRemarks('');
    setNextYearError('');
  };

  const editDeathYear = useMemo(() => extractYearFromDateString(editDateOfDeath), [editDateOfDeath]);

  // Remaining unpaid / partially paid years up to currentCalendarYear for the edited deceased person
  const editUnpaidNextYears = useMemo<
    Array<{ year: number; annualFee: number; balance: number; isStarting: boolean }>
  >(() => {
    if (!editingRecord) return [];

    const effectiveDod = editDateOfDeath.trim() || editingRecord.dateOfDeath;
    const effectiveDeathYr = extractYearFromDateString(effectiveDod);

    if (effectiveDeathYr !== null) {
      const targetName = (editDeceasedName.trim() || editingRecord.deceasedName).toLowerCase();
      const matchingPayments = records
        .filter((r) => {
          if (r.deceasedName.trim().toLowerCase() !== targetName) return false;
          if (r.dateOfDeath && effectiveDod && r.dateOfDeath !== effectiveDod) return false;
          return true;
        })
        .map((r) => ({
          id: r.id,
          REF_NO: r.refNo,
          OR_NO: r.orNo || null,
          YEAR: r.yearCoveredStart,
          yearCoveredStart: r.yearCoveredStart,
          yearCoveredEnd: r.yearCoveredEnd,
          TOTAL_DUE: r.amountDue,
          PAID: r.amountPaid,
          BALANCE: r.balance,
          STATUS: r.status,
          DATE_PAID: r.datePaid,
          METHOD: r.method,
          REMARKS: r.remarks,
          reviewNotes:
            r.coveredYears.length > 0 ? `AllocatedYears:${r.coveredYears.join(',')}` : null,
          paymentType: 'RENTAL',
          isArchived: false,
          isPlaceholder: false,
          createdAt: r.createdAt,
        }));

      const tl = buildDeceasedRentalTimeline(
        { DATE_OF_DEATH: effectiveDod },
        matchingPayments,
        todayIso
      );

      const unpaidUpToCurrent = tl.timeline
        .filter((row) => row.year <= currentCalendarYear && row.balance > 0.005)
        .map((row) => ({
          year: row.year,
          annualFee: row.amountDue,
          balance: row.balance,
          isStarting: row.year === effectiveDeathYr,
        }));

      if (unpaidUpToCurrent.length > 0) {
        return unpaidUpToCurrent;
      }

      // All years up to current year are paid — continue with the next year after the last paid year
      const lastCoveredYear = Math.max(
        currentCalendarYear,
        ...(editingRecord.coveredYears || []),
        ...tl.timeline.map((r) => r.year)
      );
      const nextYear = lastCoveredYear + 1;
      const nextFee = calculateProgressiveAnnualFee(nextYear, effectiveDeathYr);
      return [
        {
          year: nextYear,
          annualFee: nextFee,
          balance: nextFee,
          isStarting: false,
        },
      ];
    }

    // Fallback when Date of Death is blank: offer years after last covered year up to current year, or continue to next year
    const parsedEnd =
      Math.max(
        parseInt(editYearEnd, 10) || 0,
        editingRecord.yearCoveredEnd || 0,
        ...(editingRecord.coveredYears || [])
      ) || currentCalendarYear;

    if (parsedEnd < currentCalendarYear) {
      const list: Array<{ year: number; annualFee: number; balance: number; isStarting: boolean }> =
        [];
      for (let y = parsedEnd + 1; y <= currentCalendarYear && list.length < 50; y++) {
        list.push({ year: y, annualFee: 500, balance: 500, isStarting: false });
      }
      return list;
    }

    const nextYear = parsedEnd + 1;
    return [{ year: nextYear, annualFee: 500, balance: 500, isStarting: false }];
  }, [
    editingRecord,
    editDateOfDeath,
    editDeceasedName,
    editYearEnd,
    records,
    todayIso,
    currentCalendarYear,
  ]);

  const nextYearSelectedDue = useMemo(() => {
    return (
      Math.round(
        editUnpaidNextYears
          .filter((item) => nextYearSelected.includes(item.year))
          .reduce((sum, item) => sum + item.balance, 0) * 100
      ) / 100
    );
  }, [editUnpaidNextYears, nextYearSelected]);

  const openEditNextYearSection = () => {
    if (editUnpaidNextYears.length === 0) return;
    const first = editUnpaidNextYears[0]!;
    setNextYearSelected([first.year]);
    setNextYearAmountPaid(String(first.balance));
    setNextYearDatePaid(todayIso || new Date().toISOString().split('T')[0] || '');
    setNextYearMethod(editMethod || 'Cash');
    setNextYearOrNo('');
    setNextYearRemarks('');
    setNextYearError('');
    setShowEditNextYearForm(true);
  };

  const toggleEditNextYear = (yr: number) => {
    setNextYearSelected((prev) => {
      const exists = prev.includes(yr);
      const next = exists ? prev.filter((y) => y !== yr) : [...prev, yr].sort((a, b) => a - b);
      const total =
        Math.round(
          editUnpaidNextYears
            .filter((item) => next.includes(item.year))
            .reduce((sum, item) => sum + item.balance, 0) * 100
        ) / 100;
      setNextYearAmountPaid(String(total));
      return next;
    });
  };

  const handleRecordNextYearPayment = async () => {
    if (!editingRecord) return;
    setNextYearError('');

    const payor = editPayorName.trim() || editingRecord.payorName;
    const deceased = editDeceasedName.trim() || editingRecord.deceasedName;
    if (payor.length < 2 || deceased.length < 2) {
      setNextYearError('Payor name and deceased person name are required.');
      return;
    }
    if (nextYearSelected.length === 0) {
      setNextYearError('Select at least one year to pay.');
      return;
    }

    const paid = parseFloat(nextYearAmountPaid);
    if (!Number.isFinite(paid) || paid <= 0) {
      setNextYearError('Enter a valid payment amount greater than 0.');
      return;
    }
    if (paid > nextYearSelectedDue + 0.005) {
      setNextYearError(`Amount paid cannot exceed ${formatPeso(nextYearSelectedDue)}.`);
      return;
    }

    const combinedYears = Array.from(
      new Set([...(editingRecord.coveredYears || []), ...nextYearSelected])
    ).sort((a, b) => a - b);
    const nextStart = combinedYears[0]!;
    const nextEnd = combinedYears[combinedYears.length - 1]!;
    const effectiveDod = editDateOfDeath.trim() || editingRecord.dateOfDeath || '';
    const effectiveDeathYr = extractYearFromDateString(effectiveDod);

    const nextTotalDue =
      effectiveDeathYr !== null
        ? Math.round(
            combinedYears.reduce(
              (sum, y) => sum + calculateProgressiveAnnualFee(y, effectiveDeathYr),
              0
            ) * 100
          ) / 100
        : Math.round(combinedYears.length * 500 * 100) / 100;

    const nextTotalPaid = Math.round((editingRecord.amountPaid + paid) * 100) / 100;
    const nextBalance = Math.max(0, Math.round((nextTotalDue - nextTotalPaid) * 100) / 100);
    const nextStatus: StandalonePaymentItem['status'] =
      nextBalance <= 0.005 && (nextTotalDue > 0 || nextTotalPaid > 0)
        ? 'Paid'
        : nextTotalPaid > 0.005
          ? 'Partially Paid'
          : 'Unpaid';
    const nextPeriodLabel = formatCompactYearRanges(combinedYears);
    const nextOrNo = nextYearOrNo.trim() || editingRecord.orNo || '';
    const nextRemarks = nextYearRemarks.trim() || `Rental ${nextPeriodLabel}`;
    const nextDate = nextYearDatePaid || todayIso;

    setSavingOverlay('Updating payment record...');
    try {
      const res = await updatePaymentRecord(editingRecord.id, {
        PAYORS_NAME: payor,
        CONTACT_NO: editContactNo.trim(),
        NAME_OF_DECEASED: deceased,
        DATE_OF_DEATH: effectiveDod || null,
        YEAR: nextStart,
        yearCoveredStart: nextStart,
        yearCoveredEnd: nextEnd,
        selectedYears: combinedYears,
        TOTAL_DUE: nextTotalDue,
        PAID: nextTotalPaid,
        DATE_PAID: nextDate,
        METHOD: nextYearMethod,
        OR_NO: nextOrNo,
        REMARKS: nextRemarks,
      });

      if (!res.success) {
        setNextYearError(res.error || 'Failed to update payment record.');
        return;
      }

      const updatedLocal: StandalonePaymentItem = {
        ...editingRecord,
        payorName: payor,
        contactNo: editContactNo.trim(),
        deceasedName: deceased,
        dateOfDeath: effectiveDod,
        deathYear: effectiveDeathYr,
        yearCoveredStart: nextStart,
        yearCoveredEnd: nextEnd,
        coveredYears: combinedYears,
        coveredPeriodLabel: nextPeriodLabel,
        amountDue: nextTotalDue,
        amountPaid: nextTotalPaid,
        balance: nextBalance,
        status: nextStatus,
        datePaid: nextDate,
        method: nextYearMethod,
        orNo: nextOrNo,
        remarks: nextRemarks,
      };

      setEditingRecord(updatedLocal);
      setEditYearStart(String(nextStart));
      setEditYearEnd(String(nextEnd));
      setEditFeeDue(String(nextTotalDue));
      setEditAmountPaid(String(nextTotalPaid));
      setEditDatePaid(nextDate);
      setEditMethod(nextYearMethod);
      setEditOrNo(nextOrNo);
      setEditRemarks(nextRemarks);
      setShowEditNextYearForm(false);
      setNextYearSelected([]);
      setNextYearOrNo('');
      setNextYearRemarks('');
      showToast(`Updated payment for ${nextPeriodLabel} (${formatPeso(nextTotalPaid)}).`);
      await loadRecords(true);
    } catch (err: any) {
      setNextYearError(err?.message || 'Failed to update payment record.');
    } finally {
      setSavingOverlay(null);
    }
  };

  const editComputedFeeDue = useMemo(() => {
    const yStart = parseInt(editYearStart, 10);
    const yEnd = parseInt(editYearEnd, 10);
    if (
      editDeathYear !== null &&
      Number.isInteger(yStart) &&
      Number.isInteger(yEnd) &&
      yEnd >= yStart &&
      yEnd - yStart < 50
    ) {
      let total = 0;
      for (let y = yStart; y <= yEnd; y++) {
        total += calculateProgressiveAnnualFee(y, editDeathYear);
      }
      return Math.round(total * 100) / 100;
    }
    const manual = parseFloat(editFeeDue);
    return Number.isFinite(manual) && manual >= 0 ? Math.round(manual * 100) / 100 : 500;
  }, [editDeathYear, editYearStart, editYearEnd, editFeeDue]);

  const editParsedPaid = useMemo(() => {
    const n = parseFloat(editAmountPaid);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
  }, [editAmountPaid]);

  const editComputedBalance = Math.max(
    0,
    Math.round((editComputedFeeDue - editParsedPaid) * 100) / 100
  );

  const editComputedStatus =
    editComputedBalance <= 0.005 && (editComputedFeeDue > 0 || editParsedPaid > 0)
      ? 'Paid'
      : editParsedPaid > 0.005
        ? 'Partially Paid'
        : 'Unpaid';

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;
    setEditError('');

    if (editPayorName.trim().length < 2) {
      setEditError('Payor name is required.');
      return;
    }
    if (editDeceasedName.trim().length < 2) {
      setEditError('Deceased person name is required.');
      return;
    }

    const yStart = parseInt(editYearStart, 10);
    const yEnd = parseInt(editYearEnd, 10);
    if (!Number.isInteger(yStart) || yStart < 1900) {
      setEditError('Enter a valid start year.');
      return;
    }
    if (!Number.isInteger(yEnd) || yEnd < yStart) {
      setEditError('End year must be greater than or equal to start year.');
      return;
    }
    if (editDeathYear !== null && yStart < editDeathYear) {
      setEditError(`Start year cannot be earlier than Year of Death (${editDeathYear}).`);
      return;
    }

    const paid = parseFloat(editAmountPaid);
    if (!Number.isFinite(paid) || paid < 0) {
      setEditError('Enter a valid amount paid.');
      return;
    }
    if (editComputedFeeDue > 0 && paid > editComputedFeeDue + 0.005) {
      setEditError(`Amount paid cannot exceed ${formatPeso(editComputedFeeDue)}.`);
      return;
    }

    const coveredYears = Array.from(
      { length: Math.min(50, Math.max(1, yEnd - yStart + 1)) },
      (_, idx) => yStart + idx
    );

    setSavingOverlay('Updating payment record...');
    try {
      const res = await updatePaymentRecord(editingRecord.id, {
        PAYORS_NAME: editPayorName.trim(),
        CONTACT_NO: editContactNo.trim(),
        NAME_OF_DECEASED: editDeceasedName.trim(),
        DATE_OF_DEATH: editDateOfDeath.trim() || null,
        YEAR: yStart,
        yearCoveredStart: yStart,
        yearCoveredEnd: yEnd,
        selectedYears: coveredYears,
        TOTAL_DUE: editComputedFeeDue,
        PAID: paid,
        DATE_PAID: editDatePaid || todayIso,
        METHOD: editMethod,
        OR_NO: editOrNo.trim(),
        REMARKS: editRemarks.trim(),
      });

      if (!res.success) {
        setEditError(res.error || 'Failed to update payment record.');
        return;
      }

      setEditingRecord(null);
      showToast('Payment record updated.');
      await loadRecords(true);
    } catch (err: any) {
      setEditError(err?.message || 'Failed to update payment record.');
    } finally {
      setSavingOverlay(null);
    }
  };

  // ================================================================
  // ARCHIVE FLOATING MODAL
  // ================================================================
  const handleConfirmArchive = async () => {
    if (!archivingRecord) return;
    setSavingOverlay('Archiving payment record...');
    try {
      const response = await fetch('/api/admin/payments/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'archive',
          id: archivingRecord.id,
          reason: archiveReason.trim() || undefined,
        }),
      });
      const res = await response.json().catch(() => null);

      if (response.status === 401) {
        showToast(res?.error || 'Your admin session has expired. Please sign in again.', true);
        if (typeof window !== 'undefined') {
          window.location.href = '/admin-log?reason=expired&redirect=/admin/payment-records';
        }
        return;
      }

      if (!response.ok || !res?.success) {
        showToast(res?.error || 'Failed to archive payment record.', true);
        return;
      }

      invalidateAdminClientCache('archive:list', 'payments:*');
      setArchivingRecord(null);
      setArchiveReason('');
      showToast('Payment record moved to Archive.');
      await loadRecords(true);
    } catch (err: any) {
      showToast(err?.message || 'Failed to archive payment record.', true);
    } finally {
      setSavingOverlay(null);
    }
  };

  // ================================================================
  // IMPORT CSV / EXCEL (STANDALONE)
  // ================================================================
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportError('');
    setImportSummary(null);
    setImportFileName(file.name);

    try {
      const XLSX = await import('xlsx');
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        showToast('The selected file has no readable sheet.', true);
        return;
      }
      const sheet = workbook.Sheets[firstSheetName]!;
      const rawJson = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        defval: '',
        raw: true,
      });

      if (rawJson.length === 0) {
        showToast('No rows found in the uploaded file.', true);
        return;
      }

      const pickField = (row: Record<string, unknown>, aliases: string[]): unknown => {
        for (const [k, v] of Object.entries(row)) {
          const nk = normalizeHeaderKey(k);
          if (aliases.includes(nk) && v !== '' && v !== null && v !== undefined) {
            return v;
          }
        }
        return '';
      };

      const parsed: ParsedImportRow[] = [];
      rawJson.forEach((rawRow, idx) => {
        const payorRaw = pickField(rawRow, [
          'payorsname',
          'payorname',
          'payor',
          'payer',
          'payername',
          'client',
          'clientname',
        ]);
        const contactRaw = pickField(rawRow, [
          'contactno',
          'contactnumber',
          'contact',
          'phone',
          'phonenumber',
          'mobile',
          'mobilenumber',
        ]);
        const deceasedRaw = pickField(rawRow, [
          'deceasedperson',
          'nameofdeceased',
          'deceasedname',
          'deceasedfullname',
          'deceased',
          'fullname',
          'name',
        ]);
        const dodRaw = pickField(rawRow, [
          'dateofdeath',
          'dod',
          'deathdate',
          'died',
          'dieddate',
        ]);
        const yearRaw = pickField(rawRow, [
          'year',
          'years',
          'paymentyear',
          'startyear',
          'yearstart',
          'yearcovered',
          'yearcoveredstart',
          'coveredyear',
          'coveredyears',
        ]);
        const endYearRaw = pickField(rawRow, [
          'endyear',
          'yearend',
          'yearcoveredend',
          'toyear',
        ]);
        const feeDueRaw = pickField(rawRow, [
          'feedue',
          'totaldue',
          'annualfee',
          'amountdue',
          'due',
        ]);
        const paidRaw = pickField(rawRow, [
          'amountpaid',
          'paid',
          'payment',
          'amount',
          'totalpaid',
        ]);
        const datePaidRaw = pickField(rawRow, [
          'datepaid',
          'paymentdate',
          'paiddate',
          'date',
        ]);
        const methodRaw = pickField(rawRow, [
          'method',
          'paymentmethod',
          'mode',
          'modeofpayment',
        ]);
        const orRaw = pickField(rawRow, [
          'orno',
          'ornumber',
          'receiptno',
          'receipt',
          'orref',
          'orrefno',
          'reference',
          'referenceno',
        ]);
        const remarksRaw = pickField(rawRow, ['remarks', 'notes', 'note', 'description']);

        const payorName = String(payorRaw || '').trim();
        const deceasedName = String(deceasedRaw || '').trim();
        const hasAnyValue = Boolean(
          payorName || deceasedName || paidRaw !== '' || orRaw !== '' || dodRaw !== ''
        );
        if (!hasAnyValue) return;

        const yearParsed = parseYearField(yearRaw);
        const endYearParsed = parseYearField(endYearRaw);
        const startYr = yearParsed.start;
        const endYr = endYearParsed.start ?? yearParsed.end ?? startYr;

        const missingRequired = !payorName || !deceasedName;
        parsed.push({
          rowNumber: idx + 2,
          payorName,
          contactNo: String(contactRaw || '').trim(),
          deceasedName,
          dateOfDeath: formatImportedDateCell(dodRaw, XLSX),
          paymentYear: startYr ?? null,
          yearCoveredEnd: endYr ?? null,
          amountDue: parseNumericCell(feeDueRaw) ?? null,
          amountPaid: parseNumericCell(paidRaw) ?? 500,
          datePaid: formatImportedDateCell(datePaidRaw, XLSX) || todayIso,
          method: String(methodRaw || '').trim() || 'Cash',
          orNo: String(orRaw || '').trim(),
          remarks: String(remarksRaw || '').trim(),
          previewStatus: missingRequired ? 'Missing Required' : 'Ready',
          previewError: missingRequired ? 'Payor Name & Deceased Person required' : undefined,
        });
      });

      if (parsed.length === 0) {
        showToast('No non-empty rows were detected in the file.', true);
        return;
      }

      setImportRows(parsed);
      setShowImportModal(true);
    } catch (err: any) {
      showToast(err?.message || 'Failed to read uploaded file.', true);
    }
  };

  const handleConfirmImport = async () => {
    if (importRows.length === 0) return;
    setImportError('');
    setSavingOverlay(`Importing ${importRows.length} payment record(s)...`);
    try {
      const payload: PaymentImportRowInput[] = importRows.map((r) => ({
        rowNumber: r.rowNumber,
        payorName: r.payorName,
        contactNo: r.contactNo,
        deceasedName: r.deceasedName,
        dateOfDeath: r.dateOfDeath,
        paymentYear: r.paymentYear,
        yearCoveredEnd: r.yearCoveredEnd,
        amountDue: r.amountDue,
        amountPaid: r.amountPaid,
        datePaid: r.datePaid,
        method: r.method,
        orNo: r.orNo,
        remarks: r.remarks,
      }));

      const res = await bulkImportPaymentRecords(payload);
      if (!res.success || !('summary' in res) || !res.summary) {
        setImportError(('error' in res && res.error) || 'Import failed.');
        return;
      }

      setImportSummary(res.summary);
      if (res.summary.imported > 0) {
        showToast(`Imported ${res.summary.imported} payment record(s).`);
        await loadRecords(true);
      }
    } catch (err: any) {
      setImportError(err?.message || 'Import failed.');
    } finally {
      setSavingOverlay(null);
    }
  };

  // ================================================================
  // EXPORT CSV
  // ================================================================
  const handleExportCsv = () => {
    if (filteredRecords.length === 0) {
      showToast('No payment records to export.', true);
      return;
    }

    const headers = [
      'Ref No',
      'OR No',
      'Payor Name',
      'Contact No',
      'Deceased Person',
      'Date of Death',
      'Start Year',
      'End Year',
      'Fee Due',
      'Amount Paid',
      'Balance',
      'Status',
      'Payment Date',
      'Method',
      'Remarks',
    ];

    const lines = [
      headers.map(csvEscape).join(','),
      ...filteredRecords.map((r) =>
        [
          r.refNo,
          r.orNo,
          r.payorName,
          r.contactNo,
          r.deceasedName,
          r.dateOfDeath,
          r.yearCoveredStart ?? '',
          r.yearCoveredEnd ?? '',
          r.amountDue.toFixed(2),
          r.amountPaid.toFixed(2),
          r.balance.toFixed(2),
          r.status,
          r.datePaid,
          r.method,
          r.remarks,
        ]
          .map(csvEscape)
          .join(',')
      ),
    ];

    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `payment-records-${todayIso || 'export'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${filteredRecords.length} payment record(s).`);
  };

  const readyImportCount = importRows.filter((r) => r.previewStatus === 'Ready').length;

  return (
    <div className={styles.page}>
      {/* Hidden File Input for Import */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.xlsx,.xls"
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />

      {/* Page Header */}
      <div className={styles.headerBar}>
        <div className={styles.headerTitle}>
          <h2>Payment Records</h2>
        </div>

        <div className={styles.headerActions}>
          <button type="button" className={styles.btnGold} onClick={openAddModal}>
            + Add Payment
          </button>
          <button
            type="button"
            className={styles.btnOutline}
            onClick={() => fileInputRef.current?.click()}
          >
            Import CSV/Excel
          </button>
          <button
            type="button"
            className={styles.btnOutline}
            onClick={handleExportCsv}
            disabled={filteredRecords.length === 0}
          >
            Export CSV
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={() => void loadRecords(true)}
            disabled={refreshing}
          >
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* 4-Card Summary Strip (Preserved, Clean & Minimal) */}
      <div className={styles.kpiGrid}>
        <div className={styles.kpiCard}>
          <div className={styles.kpiTop}>
            <span className={styles.kpiLabel}>Total Records</span>
          </div>
          <div className={styles.kpiVal}>{kpi.totalRecords.toLocaleString()}</div>
        </div>

        <div className={`${styles.kpiCard} ${styles.kpiCardGold}`}>
          <div className={styles.kpiTop}>
            <span className={styles.kpiLabel}>Total Collected</span>
          </div>
          <div className={`${styles.kpiVal} ${styles.kpiValGreen}`}>
            {formatPeso(kpi.totalCollected)}
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiTop}>
            <span className={styles.kpiLabel}>Collected ({currentCalendarYear})</span>
          </div>
          <div className={styles.kpiVal}>{formatPeso(kpi.collectedThisYear)}</div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiTop}>
            <span className={styles.kpiLabel}>Outstanding Balance</span>
          </div>
          <div className={styles.kpiVal}>{formatPeso(kpi.totalOutstanding)}</div>
        </div>
      </div>

      {/* Main Records Panel */}
      <div className={styles.panel}>
        <div className={styles.toolbar}>
          <div className={styles.toolbarRow}>
            <div className={styles.searchWrap}>
              <span className={styles.searchIcon} aria-hidden="true">
                <svg
                  width="17"
                  height="17"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="11" cy="11" r="7.5" />
                  <path d="m20 20-3.8-3.8" />
                </svg>
              </span>
              <input
                type="text"
                className={styles.searchInput}
                placeholder="Search payor, deceased, OR/Ref, Date of Death..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className={styles.searchClear}
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  ×
                </button>
              )}
            </div>

            <div className={styles.filterControls}>
              <div className={styles.filterField}>
                <span className={styles.filterLabel}>Year</span>
                <select
                  className={styles.selectInput}
                  value={yearFilter}
                  onChange={(e) => setYearFilter(e.target.value)}
                >
                  <option value="All">All</option>
                  {availableYears.map((y) => (
                    <option key={y} value={String(y)}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.filterField}>
                <span className={styles.filterLabel}>Status</span>
                <select
                  className={styles.selectInput}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                >
                  <option value="All">All</option>
                  <option value="Paid">Paid</option>
                  <option value="Partially Paid">Partially Paid</option>
                  <option value="Unpaid">Unpaid</option>
                  <option value="Overdue">Overdue</option>
                </select>
              </div>

              <div className={styles.filterField}>
                <span className={styles.filterLabel}>Date</span>
                <input
                  type="date"
                  className={styles.selectInput}
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                />
              </div>

              <div className={styles.filterField}>
                <span className={styles.filterLabel}>Method</span>
                <select
                  className={styles.selectInput}
                  value={methodFilter}
                  onChange={(e) => setMethodFilter(e.target.value)}
                >
                  <option value="All">All</option>
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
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
                  <option value="date_desc">Latest First</option>
                  <option value="date_asc">Oldest First</option>
                  <option value="amount_desc">Highest Paid</option>
                  <option value="amount_asc">Lowest Paid</option>
                  <option value="payor_asc">Payor A–Z</option>
                  <option value="deceased_asc">Deceased A–Z</option>
                </select>
              </div>

              {hasActiveFilters && (
                <button type="button" className={styles.btnGhost} onClick={resetFilters}>
                  Reset
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Records Table */}
        <div className={styles.tableWrap}>
          {loading ? (
            <div className={styles.emptyState}>
              <div className={styles.saveLoaderSpinner} />
              <h4>Loading Payment Records...</h4>
            </div>
          ) : paginatedRecords.length === 0 ? (
            <div className={styles.emptyState}>
              <h4>No Payment Records Found</h4>
              <button type="button" className={styles.btnGold} onClick={openAddModal}>
                + Add Payment
              </button>
            </div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Ref / OR No.</th>
                  <th>Payor Name</th>
                  <th>Deceased Person</th>
                  <th>Date of Death</th>
                  <th>Year(s)</th>
                  <th>Fee Due</th>
                  <th>Amount Paid</th>
                  <th>Balance</th>
                  <th>Payment Date</th>
                  <th>Method</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'center' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginatedRecords.map((rec) => (
                  <tr key={rec.id}>
                    <td>
                      <span className={styles.refBadge}>{rec.orNo || rec.refNo}</span>
                      {rec.orNo && <div className={styles.cellSub}>{rec.refNo}</div>}
                    </td>
                    <td>
                      <div className={styles.cellPrimary}>{rec.payorName}</div>
                      {rec.contactNo && <div className={styles.cellSub}>{rec.contactNo}</div>}
                    </td>
                    <td>
                      <div className={styles.cellPrimaryGold}>{rec.deceasedName}</div>
                    </td>
                    <td className={styles.tdNumeric}>
                      {rec.dateOfDeath ? formatDateDisplay(rec.dateOfDeath) : '—'}
                    </td>
                    <td>
                      <span className={styles.yearTag}>{rec.coveredPeriodLabel}</span>
                    </td>
                    <td className={styles.tdNumeric}>{formatPeso(rec.amountDue)}</td>
                    <td className={styles.amtPaid}>{formatPeso(rec.amountPaid)}</td>
                    <td className={styles.tdNumeric}>{formatPeso(rec.balance)}</td>
                    <td className={styles.tdNumeric}>{formatDateDisplay(rec.datePaid)}</td>
                    <td>
                      <span className={`${styles.methodPill} ${getMethodClass(rec.method)}`}>
                        {rec.method}
                      </span>
                    </td>
                    <td>
                      <span className={`${styles.statusPill} ${getStatusPillClass(rec.status)}`}>
                        {rec.status}
                      </span>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <div className={styles.rowActions}>
                        <button
                          type="button"
                          className={styles.rowBtn}
                          onClick={() => openViewModal(rec)}
                        >
                          View
                        </button>
                        <button
                          type="button"
                          className={styles.rowBtn}
                          onClick={() => openEditModal(rec)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className={`${styles.rowBtn} ${styles.rowBtnDanger}`}
                          onClick={() => {
                            setArchivingRecord(rec);
                            setArchiveReason('');
                          }}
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

        {/* Pagination Footer */}
        {filteredRecords.length > 0 && (
          <div className={styles.panelFooter}>
            <div className={styles.paginationInfo}>
              <strong>
                {(safePage - 1) * pageSize + 1}–
                {Math.min(safePage * pageSize, filteredRecords.length)}
              </strong>{' '}
              of <strong>{filteredRecords.length}</strong>
            </div>

            <div className={styles.paginationControls}>
              <select
                className={styles.selectInput}
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                aria-label="Rows per page"
              >
                {PAGE_SIZE_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n} / page
                  </option>
                ))}
              </select>

              <div className={styles.pageButtons}>
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                >
                  ‹
                </button>
                <span className={styles.paginationInfo} style={{ padding: '0 6px' }}>
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={safePage >= totalPages}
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
          FLOATING MODAL 1: ADD PAYMENT (STANDALONE FREE-TEXT, STARTS AT ₱500)
          ================================================================ */}
      {showAddModal && (
        <div
          className={styles.modalOverlay}
          onClick={() => !savingOverlay && setShowAddModal(false)}
        >
          <div
            className={`${styles.modalContent} ${styles.modalWide}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Add Payment</h3>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setShowAddModal(false)}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleAddSubmit} style={{ display: 'contents' }}>
              <div className={styles.modalBody}>
                {addError && <div className={styles.modalErrorBanner}>{addError}</div>}

                <div className={styles.formGrid2}>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>
                      Payor&apos;s Name <span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      type="text"
                      className={styles.formControl}
                      placeholder="Enter payor's full name"
                      value={addPayorName}
                      onChange={(e) => setAddPayorName(e.target.value)}
                      required
                    />
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>Contact No.</label>
                    <input
                      type="text"
                      className={styles.formControl}
                      placeholder="09XXXXXXXXX"
                      value={addContactNo}
                      onChange={(e) => setAddContactNo(e.target.value)}
                    />
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>
                      Deceased Person <span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      type="text"
                      className={styles.formControl}
                      placeholder="Enter deceased full name"
                      value={addDeceasedName}
                      onChange={(e) => setAddDeceasedName(e.target.value)}
                      required
                    />
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>Date of Death</label>
                    <input
                      type="date"
                      className={styles.formControl}
                      value={addDateOfDeath}
                      onChange={(e) => setAddDateOfDeath(e.target.value)}
                    />
                  </div>
                </div>

                {/* Year Selection */}
                {addDeathYear !== null ? (
                  <div className={styles.sectionCard}>
                    <div className={styles.yearCheckActions}>
                      <span className={styles.fieldLabel}>
                        Payment Year(s) ({addDeathYear}–{Math.max(currentCalendarYear, addDeathYear)})
                      </span>
                      <div className={styles.filterPillRow}>
                        <button
                          type="button"
                          className={styles.filterPillBtn}
                          onClick={selectStartingAddYear}
                        >
                          Starting Year (₱500)
                        </button>
                        <button
                          type="button"
                          className={styles.filterPillBtn}
                          onClick={selectAllAddYears}
                        >
                          Select All ({addProgressiveYearOptions.length})
                        </button>
                      </div>
                    </div>

                    <div className={styles.yearChecklist}>
                      {addProgressiveYearOptions.map((opt) => {
                        const checked = addSelectedYears.includes(opt.year);
                        return (
                          <label
                            key={opt.year}
                            className={`${styles.yearSimpleRow} ${
                              checked ? styles.yearSimpleRowSelected : ''
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleAddYear(opt.year)}
                            />
                            <strong>{opt.year}</strong>
                            <span style={{ color: 'var(--text-secondary)', fontSize: '0.74rem' }}>
                              {opt.year === addDeathYear ? 'Starting Fee' : '+₱50'}
                            </span>
                            <strong className={styles.amtPaid}>{formatPeso(opt.fee)}</strong>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className={styles.formGrid2}>
                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel}>Start Year</label>
                      <input
                        type="number"
                        min={1900}
                        max={currentCalendarYear + 20}
                        className={styles.formControl}
                        value={addYearStart}
                        onChange={(e) => {
                          const v = e.target.value;
                          setAddYearStart(v);
                          const n = parseInt(v, 10);
                          const endN = parseInt(addYearEnd, 10);
                          if (Number.isInteger(n) && (!Number.isInteger(endN) || endN < n)) {
                            setAddYearEnd(v);
                            setAddAmountPaid('500');
                          } else if (Number.isInteger(n) && Number.isInteger(endN)) {
                            setAddAmountPaid(String((endN - n + 1) * 500));
                          }
                        }}
                      />
                    </div>
                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel}>End Year</label>
                      <input
                        type="number"
                        min={parseInt(addYearStart, 10) || 1900}
                        max={currentCalendarYear + 20}
                        className={styles.formControl}
                        value={addYearEnd}
                        onChange={(e) => {
                          const v = e.target.value;
                          setAddYearEnd(v);
                          const startN = parseInt(addYearStart, 10);
                          const endN = parseInt(v, 10);
                          if (Number.isInteger(startN) && Number.isInteger(endN) && endN >= startN) {
                            setAddAmountPaid(String((endN - startN + 1) * 500));
                          }
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Live Fee Summary Strip */}
                <div className={styles.yearSummaryStrip}>
                  <div className={styles.yearSummaryCell}>
                    <span className={styles.yearSummaryLabel}>Fee Due</span>
                    <span className={styles.yearSummaryVal}>{formatPeso(addComputedFeeDue)}</span>
                  </div>
                  <div className={styles.yearSummaryCell}>
                    <span className={styles.yearSummaryLabel}>Amount Paid</span>
                    <span className={styles.yearSummaryVal}>{formatPeso(addParsedPaid)}</span>
                  </div>
                  <div className={styles.yearSummaryCell}>
                    <span className={styles.yearSummaryLabel}>Balance</span>
                    <span className={styles.yearSummaryVal}>{formatPeso(addComputedBalance)}</span>
                  </div>
                </div>

                {/* Payment Details */}
                <div className={styles.formGrid2}>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>
                      Amount Paid (₱) <span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className={styles.formControl}
                      value={addAmountPaid}
                      onChange={(e) => setAddAmountPaid(e.target.value)}
                      required
                    />
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>
                      Payment Date <span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      type="date"
                      className={styles.formControl}
                      value={addDatePaid}
                      onChange={(e) => setAddDatePaid(e.target.value)}
                      required
                    />
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>Payment Method</label>
                    <select
                      className={styles.formControl}
                      value={addMethod}
                      onChange={(e) => setAddMethod(e.target.value)}
                    >
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>OR / Reference No.</label>
                    <input
                      type="text"
                      className={styles.formControl}
                      placeholder="Optional"
                      value={addOrNo}
                      onChange={(e) => setAddOrNo(e.target.value)}
                    />
                  </div>

                  <div className={styles.formGroup} style={{ gridColumn: '1 / -1' }}>
                    <label className={styles.fieldLabel}>Remarks</label>
                    <input
                      type="text"
                      className={styles.formControl}
                      placeholder="Optional remarks"
                      value={addRemarks}
                      onChange={(e) => setAddRemarks(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className={styles.modalFooter}>
                <div />
                <div className={styles.modalFooterGroup}>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    onClick={() => setShowAddModal(false)}
                    disabled={Boolean(savingOverlay)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={styles.btnGold}
                    disabled={Boolean(savingOverlay)}
                  >
                    Save Payment
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================
          FLOATING MODAL 2: VIEW PAYMENT DETAILS + YEARLY BREAKDOWN + RECEIPT
          ================================================================ */}
      {viewingRecord && (
        <div
          className={styles.modalOverlay}
          onClick={() => setViewingRecord(null)}
        >
          <div
            className={`${styles.modalContent} ${styles.modalWide}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>{viewReceiptMode ? 'Payment Receipt' : 'Payment Details'}</h3>
                <div className={styles.modalHeaderSub}>
                  <span className={styles.refBadge}>
                    {viewingRecord.orNo || viewingRecord.refNo}
                  </span>
                  <span
                    className={`${styles.statusPill} ${getStatusPillClass(viewingRecord.status)}`}
                  >
                    {viewingRecord.status}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setViewingRecord(null)}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <div className={styles.modalBody}>
              {viewReceiptMode ? (
                <div className={styles.receiptPaper}>
                  <div className={styles.receiptTitle}>ETERNAL REST</div>
                  <div className={styles.receiptSub}>
                    Municipality of Jasaan · Cemetery Office
                  </div>
                  <div className={styles.receiptDivider} />
                  <div className={styles.receiptRow}>
                    <span>REF NO:</span>
                    <strong>{viewingRecord.refNo}</strong>
                  </div>
                  {viewingRecord.orNo && (
                    <div className={styles.receiptRow}>
                      <span>OR NO:</span>
                      <strong>{viewingRecord.orNo}</strong>
                    </div>
                  )}
                  <div className={styles.receiptRow}>
                    <span>DATE:</span>
                    <span>{formatDateDisplay(viewingRecord.datePaid)}</span>
                  </div>
                  <div className={styles.receiptDivider} />
                  <div className={styles.receiptRow}>
                    <span>PAYOR:</span>
                    <strong>{viewingRecord.payorName}</strong>
                  </div>
                  <div className={styles.receiptRow}>
                    <span>DECEASED:</span>
                    <strong>{viewingRecord.deceasedName}</strong>
                  </div>
                  {viewingRecord.dateOfDeath && (
                    <div className={styles.receiptRow}>
                      <span>DATE OF DEATH:</span>
                      <span>{formatDateDisplay(viewingRecord.dateOfDeath)}</span>
                    </div>
                  )}
                  <div className={styles.receiptRow}>
                    <span>YEAR(S):</span>
                    <span>{viewingRecord.coveredPeriodLabel}</span>
                  </div>
                  <div className={styles.receiptRow}>
                    <span>METHOD:</span>
                    <span>{viewingRecord.method}</span>
                  </div>
                  <div className={styles.receiptDivider} />
                  <div className={styles.receiptRow}>
                    <span>FEE DUE:</span>
                    <span>{formatPeso(viewingRecord.amountDue)}</span>
                  </div>
                  <div className={styles.receiptRow}>
                    <span>AMOUNT PAID:</span>
                    <strong>{formatPeso(viewingRecord.amountPaid)}</strong>
                  </div>
                  <div className={styles.receiptRow}>
                    <span>BALANCE:</span>
                    <span>{formatPeso(viewingRecord.balance)}</span>
                  </div>
                  <div className={styles.receiptRow}>
                    <span>STATUS:</span>
                    <strong>{viewingRecord.status}</strong>
                  </div>
                </div>
              ) : (
                <>
                  <div className={styles.sectionCard}>
                    <div className={styles.kvGrid}>
                      <div className={styles.kvCell}>
                        <span className={styles.kvLabel}>Payor Name</span>
                        <span className={styles.kvVal}>{viewingRecord.payorName}</span>
                      </div>
                      <div className={styles.kvCell}>
                        <span className={styles.kvLabel}>Contact No.</span>
                        <span className={styles.kvVal}>{viewingRecord.contactNo || '—'}</span>
                      </div>
                      <div className={styles.kvCell}>
                        <span className={styles.kvLabel}>Deceased Person</span>
                        <span className={`${styles.kvVal} ${styles.kvValGold}`}>
                          {viewingRecord.deceasedName}
                        </span>
                      </div>
                      <div className={styles.kvCell}>
                        <span className={styles.kvLabel}>Date of Death</span>
                        <span className={styles.kvVal}>
                          {viewingRecord.dateOfDeath
                            ? formatDateDisplay(viewingRecord.dateOfDeath)
                            : '—'}
                        </span>
                      </div>
                      <div className={styles.kvCell}>
                        <span className={styles.kvLabel}>Year(s) Covered</span>
                        <span className={styles.kvVal}>{viewingRecord.coveredPeriodLabel}</span>
                      </div>
                      <div className={styles.kvCell}>
                        <span className={styles.kvLabel}>Payment Date</span>
                        <span className={styles.kvVal}>
                          {formatDateDisplay(viewingRecord.datePaid)}
                        </span>
                      </div>
                      <div className={styles.kvCell}>
                        <span className={styles.kvLabel}>Fee Due</span>
                        <span className={styles.kvVal}>{formatPeso(viewingRecord.amountDue)}</span>
                      </div>
                      <div className={styles.kvCell}>
                        <span className={styles.kvLabel}>Amount Paid</span>
                        <span className={`${styles.kvVal} ${styles.kvValGreen}`}>
                          {formatPeso(viewingRecord.amountPaid)}
                        </span>
                      </div>
                      <div className={styles.kvCell}>
                        <span className={styles.kvLabel}>Balance</span>
                        <span className={styles.kvVal}>{formatPeso(viewingRecord.balance)}</span>
                      </div>
                      <div className={styles.kvCell}>
                        <span className={styles.kvLabel}>Method</span>
                        <span className={styles.kvVal}>{viewingRecord.method}</span>
                      </div>
                      <div className={styles.kvCell}>
                        <span className={styles.kvLabel}>Reference No.</span>
                        <span className={styles.kvVal}>{viewingRecord.refNo}</span>
                      </div>
                      <div className={styles.kvCell}>
                        <span className={styles.kvLabel}>OR No.</span>
                        <span className={styles.kvVal}>{viewingRecord.orNo || '—'}</span>
                      </div>
                      {viewingRecord.remarks && (
                        <div className={`${styles.kvCell} ${styles.kvFull}`}>
                          <span className={styles.kvLabel}>Remarks</span>
                          <span className={styles.kvVal}>{viewingRecord.remarks}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Yearly Payment Breakdown (when Date of Death is set) */}
                  {viewingTimeline.length > 0 && (
                    <div className={styles.breakdownBox}>
                      <div className={styles.breakdownHeader}>
                        <span className={styles.breakdownTitle}>
                          Yearly Payment Breakdown ({viewingRecord.deathYear}–
                          {Math.max(
                            currentCalendarYear,
                            viewingTimeline[viewingTimeline.length - 1]?.year ?? currentCalendarYear
                          )}
                          )
                        </span>
                        <div className={styles.filterPillRow}>
                          {(
                            ['All', 'Paid', 'Partially Paid', 'Unpaid', 'Overdue'] as StatusFilter[]
                          ).map((st) => (
                              <button
                                key={st}
                                type="button"
                                className={`${styles.filterPillBtn} ${
                                  viewBreakdownFilter === st ? styles.filterPillBtnActive : ''
                                }`}
                                onClick={() => setViewBreakdownFilter(st)}
                              >
                                {st}
                              </button>
                            )
                          )}
                        </div>
                      </div>

                      <div style={{ overflowX: 'auto' }}>
                        <table className={styles.breakdownSubTable}>
                          <thead>
                            <tr>
                              <th>Payment Year</th>
                              <th>Annual Fee</th>
                              <th>Amount Paid</th>
                              <th>Balance</th>
                              <th>Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredViewingTimeline.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={5}
                                  style={{ textAlign: 'center', color: 'var(--text-secondary)' }}
                                >
                                  No matching years.
                                </td>
                              </tr>
                            ) : (
                              filteredViewingTimeline.map((row) => (
                                <tr key={row.year}>
                                  <td>
                                    <strong>{row.year}</strong>
                                  </td>
                                  <td className={styles.tdNumeric}>{formatPeso(row.amountDue)}</td>
                                  <td className={styles.amtPaid}>{formatPeso(row.amountPaid)}</td>
                                  <td className={styles.tdNumeric}>{formatPeso(row.balance)}</td>
                                  <td>
                                    <span
                                      className={`${styles.statusPill} ${getStatusPillClass(
                                        row.status
                                      )}`}
                                    >
                                      {row.status}
                                    </span>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>

                      <div
                        className={styles.yearSummaryStrip}
                        style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
                      >
                        <div className={styles.yearSummaryCell}>
                          <span className={styles.yearSummaryLabel}>Unpaid Years</span>
                          <span className={styles.yearSummaryVal}>
                            {viewingUnpaidSummary.count}{' '}
                            {viewingUnpaidSummary.count === 1 ? 'year' : 'years'}
                            {viewingUnpaidSummary.yearsLabel
                              ? ` (${viewingUnpaidSummary.yearsLabel})`
                              : ''}
                          </span>
                        </div>
                        <div className={styles.yearSummaryCell}>
                          <span className={styles.yearSummaryLabel}>
                            Total Unpaid Yearly Payments
                          </span>
                          <span className={styles.yearSummaryVal}>
                            {formatPeso(viewingUnpaidSummary.totalUnpaidAmount)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className={styles.modalFooter}>
              <div className={styles.modalFooterGroup}>
                <button
                  type="button"
                  className={styles.btnOutline}
                  onClick={() => setViewReceiptMode((v) => !v)}
                >
                  {viewReceiptMode ? 'Back to Details' : 'Print Receipt'}
                </button>
                {viewReceiptMode && (
                  <button
                    type="button"
                    className={styles.btnGold}
                    onClick={() => window.print()}
                  >
                    Print
                  </button>
                )}
              </div>

              <div className={styles.modalFooterGroup}>
                <button
                  type="button"
                  className={styles.btnOutline}
                  onClick={() => {
                    const target = viewingRecord;
                    setViewingRecord(null);
                    openEditModal(target);
                  }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={() => setViewingRecord(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          FLOATING MODAL 3: EDIT PAYMENT (ALL FIELDS EDITABLE)
          ================================================================ */}
      {editingRecord && (
        <div
          className={styles.modalOverlay}
          onClick={() => !savingOverlay && setEditingRecord(null)}
        >
          <div
            className={`${styles.modalContent} ${styles.modalWide}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Edit Payment</h3>
                <div className={styles.modalHeaderSub}>
                  <span className={styles.refBadge}>{editingRecord.refNo}</span>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setEditingRecord(null)}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleEditSubmit} style={{ display: 'contents' }}>
              <div className={styles.modalBody}>
                {editError && <div className={styles.modalErrorBanner}>{editError}</div>}

                <div className={styles.formGrid2}>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>
                      Payor&apos;s Name <span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      type="text"
                      className={styles.formControl}
                      value={editPayorName}
                      onChange={(e) => setEditPayorName(e.target.value)}
                      required
                    />
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>Contact No.</label>
                    <input
                      type="text"
                      className={styles.formControl}
                      value={editContactNo}
                      onChange={(e) => setEditContactNo(e.target.value)}
                    />
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>
                      Deceased Person <span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      type="text"
                      className={styles.formControl}
                      value={editDeceasedName}
                      onChange={(e) => setEditDeceasedName(e.target.value)}
                      required
                    />
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>Date of Death</label>
                    <input
                      type="date"
                      className={styles.formControl}
                      value={editDateOfDeath}
                      onChange={(e) => setEditDateOfDeath(e.target.value)}
                    />
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>
                      Start Year <span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      type="number"
                      min={1900}
                      max={currentCalendarYear + 25}
                      className={styles.formControl}
                      value={editYearStart}
                      onChange={(e) => {
                        const v = e.target.value;
                        setEditYearStart(v);
                        const n = parseInt(v, 10);
                        const endN = parseInt(editYearEnd, 10);
                        if (Number.isInteger(n) && (!Number.isInteger(endN) || endN < n)) {
                          setEditYearEnd(v);
                        }
                      }}
                      required
                    />
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>
                      End Year <span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      type="number"
                      min={parseInt(editYearStart, 10) || 1900}
                      max={currentCalendarYear + 25}
                      className={styles.formControl}
                      value={editYearEnd}
                      onChange={(e) => setEditYearEnd(e.target.value)}
                      required
                    />
                  </div>

                  {editDeathYear === null && (
                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel}>Fee Due (₱)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        className={styles.formControl}
                        value={editFeeDue}
                        onChange={(e) => setEditFeeDue(e.target.value)}
                      />
                    </div>
                  )}

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>
                      Amount Paid (₱) <span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className={styles.formControl}
                      value={editAmountPaid}
                      onChange={(e) => setEditAmountPaid(e.target.value)}
                      required
                    />
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>
                      Payment Date <span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      type="date"
                      className={styles.formControl}
                      value={editDatePaid}
                      onChange={(e) => setEditDatePaid(e.target.value)}
                      required
                    />
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>Payment Method</label>
                    <select
                      className={styles.formControl}
                      value={editMethod}
                      onChange={(e) => setEditMethod(e.target.value)}
                    >
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel}>OR / Reference No.</label>
                    <input
                      type="text"
                      className={styles.formControl}
                      value={editOrNo}
                      onChange={(e) => setEditOrNo(e.target.value)}
                    />
                  </div>

                  <div className={styles.formGroup} style={{ gridColumn: '1 / -1' }}>
                    <label className={styles.fieldLabel}>Remarks</label>
                    <input
                      type="text"
                      className={styles.formControl}
                      value={editRemarks}
                      onChange={(e) => setEditRemarks(e.target.value)}
                    />
                  </div>
                </div>

                {/* Live Summary Strip */}
                <div className={styles.yearSummaryStrip}>
                  <div className={styles.yearSummaryCell}>
                    <span className={styles.yearSummaryLabel}>Fee Due</span>
                    <span className={styles.yearSummaryVal}>{formatPeso(editComputedFeeDue)}</span>
                  </div>
                  <div className={styles.yearSummaryCell}>
                    <span className={styles.yearSummaryLabel}>Balance</span>
                    <span className={styles.yearSummaryVal}>{formatPeso(editComputedBalance)}</span>
                  </div>
                  <div className={styles.yearSummaryCell}>
                    <span className={styles.yearSummaryLabel}>Status</span>
                    <div>
                      <span
                        className={`${styles.statusPill} ${getStatusPillClass(editComputedStatus)}`}
                      >
                        {editComputedStatus}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Add Payment for Next Year Balance */}
                {editUnpaidNextYears.length > 0 && (
                  <div className={styles.sectionCard}>
                    <div className={styles.yearCheckActions}>
                      <span className={styles.fieldLabel}>
                        Next Year Balance (
                        {editUnpaidNextYears.length === 1
                          ? editUnpaidNextYears[0]!.year
                          : `${editUnpaidNextYears[0]!.year}–${
                              editUnpaidNextYears[editUnpaidNextYears.length - 1]!.year
                            }`}
                        )
                      </span>
                      {!showEditNextYearForm ? (
                        <button
                          type="button"
                          className={styles.btnOutline}
                          onClick={openEditNextYearSection}
                        >
                          + Add Next Year Payment
                        </button>
                      ) : (
                        <div className={styles.filterPillRow}>
                          {editUnpaidNextYears.length > 1 && (
                            <>
                              <button
                                type="button"
                                className={styles.filterPillBtn}
                                onClick={() => {
                                  const first = editUnpaidNextYears[0]!;
                                  setNextYearSelected([first.year]);
                                  setNextYearAmountPaid(String(first.balance));
                                }}
                              >
                                Next Year ({editUnpaidNextYears[0]!.year})
                              </button>
                              <button
                                type="button"
                                className={styles.filterPillBtn}
                                onClick={() => {
                                  const all = editUnpaidNextYears.map((y) => y.year);
                                  const total =
                                    Math.round(
                                      editUnpaidNextYears.reduce((sum, y) => sum + y.balance, 0) *
                                        100
                                    ) / 100;
                                  setNextYearSelected(all);
                                  setNextYearAmountPaid(String(total));
                                }}
                              >
                                Select All ({editUnpaidNextYears.length})
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className={styles.filterPillBtn}
                            onClick={() => {
                              setShowEditNextYearForm(false);
                              setNextYearError('');
                            }}
                          >
                            Close
                          </button>
                        </div>
                      )}
                    </div>

                    {showEditNextYearForm && (
                      <>
                        {nextYearError && (
                          <div className={styles.modalErrorBanner}>{nextYearError}</div>
                        )}

                        <div className={styles.yearChecklist}>
                          {editUnpaidNextYears.map((item) => {
                            const checked = nextYearSelected.includes(item.year);
                            return (
                              <label
                                key={item.year}
                                className={`${styles.yearSimpleRow} ${
                                  checked ? styles.yearSimpleRowSelected : ''
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleEditNextYear(item.year)}
                                />
                                <strong>{item.year}</strong>
                                <span
                                  style={{ color: 'var(--text-secondary)', fontSize: '0.74rem' }}
                                >
                                  {item.isStarting ? 'Starting Fee' : '+₱50'}
                                </span>
                                <strong className={styles.amtPaid}>
                                  {formatPeso(item.balance)}
                                </strong>
                              </label>
                            );
                          })}
                        </div>

                        <div className={styles.formGrid2}>
                          <div className={styles.formGroup}>
                            <label className={styles.fieldLabel}>Amount to Pay (₱)</label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              className={styles.formControl}
                              value={nextYearAmountPaid}
                              onChange={(e) => setNextYearAmountPaid(e.target.value)}
                            />
                          </div>

                          <div className={styles.formGroup}>
                            <label className={styles.fieldLabel}>Payment Date</label>
                            <input
                              type="date"
                              className={styles.formControl}
                              value={nextYearDatePaid}
                              onChange={(e) => setNextYearDatePaid(e.target.value)}
                            />
                          </div>

                          <div className={styles.formGroup}>
                            <label className={styles.fieldLabel}>Payment Method</label>
                            <select
                              className={styles.formControl}
                              value={nextYearMethod}
                              onChange={(e) => setNextYearMethod(e.target.value)}
                            >
                              {PAYMENT_METHODS.map((m) => (
                                <option key={m} value={m}>
                                  {m}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className={styles.formGroup}>
                            <label className={styles.fieldLabel}>OR / Reference No.</label>
                            <input
                              type="text"
                              className={styles.formControl}
                              placeholder="Optional"
                              value={nextYearOrNo}
                              onChange={(e) => setNextYearOrNo(e.target.value)}
                            />
                          </div>

                          <div className={styles.formGroup} style={{ gridColumn: '1 / -1' }}>
                            <label className={styles.fieldLabel}>Remarks</label>
                            <input
                              type="text"
                              className={styles.formControl}
                              placeholder="Optional remarks"
                              value={nextYearRemarks}
                              onChange={(e) => setNextYearRemarks(e.target.value)}
                            />
                          </div>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className={styles.btnGold}
                            onClick={handleRecordNextYearPayment}
                            disabled={Boolean(savingOverlay) || nextYearSelected.length === 0}
                          >
                            Record Next Year Payment ({formatPeso(parseFloat(nextYearAmountPaid) || 0)})
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className={styles.modalFooter}>
                <div />
                <div className={styles.modalFooterGroup}>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    onClick={() => setEditingRecord(null)}
                    disabled={Boolean(savingOverlay)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={styles.btnGold}
                    disabled={Boolean(savingOverlay)}
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================
          FLOATING MODAL 4: ARCHIVE CONFIRMATION
          ================================================================ */}
      {archivingRecord && (
        <div
          className={styles.modalOverlay}
          onClick={() => !savingOverlay && setArchivingRecord(null)}
        >
          <div
            className={`${styles.modalContent} ${styles.modalCompact}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Archive Payment</h3>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setArchivingRecord(null)}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.kvGrid}>
                <div className={styles.kvCell}>
                  <span className={styles.kvLabel}>Ref / OR</span>
                  <span className={styles.kvVal}>
                    {archivingRecord.orNo || archivingRecord.refNo}
                  </span>
                </div>
                <div className={styles.kvCell}>
                  <span className={styles.kvLabel}>Amount Paid</span>
                  <span className={styles.kvVal}>{formatPeso(archivingRecord.amountPaid)}</span>
                </div>
                <div className={styles.kvCell}>
                  <span className={styles.kvLabel}>Payor</span>
                  <span className={styles.kvVal}>{archivingRecord.payorName}</span>
                </div>
                <div className={styles.kvCell}>
                  <span className={styles.kvLabel}>Deceased</span>
                  <span className={styles.kvVal}>{archivingRecord.deceasedName}</span>
                </div>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.fieldLabel}>Reason (Optional)</label>
                <input
                  type="text"
                  className={styles.formControl}
                  placeholder="Enter reason"
                  value={archiveReason}
                  onChange={(e) => setArchiveReason(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.modalFooter}>
              <div />
              <div className={styles.modalFooterGroup}>
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={() => setArchivingRecord(null)}
                  disabled={Boolean(savingOverlay)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.btnDanger}
                  onClick={handleConfirmArchive}
                  disabled={Boolean(savingOverlay)}
                >
                  Archive
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          FLOATING MODAL 5: IMPORT CSV / EXCEL PREVIEW & RESULTS
          ================================================================ */}
      {showImportModal && (
        <div
          className={styles.modalOverlay}
          onClick={() => !savingOverlay && setShowImportModal(false)}
        >
          <div
            className={`${styles.modalContent} ${styles.modalWide}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Import Payment Records</h3>
                <div className={styles.modalHeaderSub}>
                  <span className={styles.refBadge}>{importFileName}</span>
                  <span>{importRows.length} row(s)</span>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setShowImportModal(false)}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <div className={styles.modalBody}>
              {importError && <div className={styles.modalErrorBanner}>{importError}</div>}

              {importSummary ? (
                <>
                  <div className={styles.importStatsRow}>
                    <div className={styles.payorKpiMini}>
                      <div className={styles.payorKpiMiniLabel}>Detected</div>
                      <div className={styles.payorKpiMiniVal}>{importSummary.totalDetected}</div>
                    </div>
                    <div className={styles.payorKpiMini}>
                      <div className={styles.payorKpiMiniLabel}>Imported</div>
                      <div
                        className={styles.payorKpiMiniVal}
                        style={{ color: 'var(--primary-secondary)' }}
                      >
                        {importSummary.imported}
                      </div>
                    </div>
                    <div className={styles.payorKpiMini}>
                      <div className={styles.payorKpiMiniLabel}>Duplicates</div>
                      <div className={styles.payorKpiMiniVal}>
                        {importSummary.skippedDuplicates}
                      </div>
                    </div>
                    <div className={styles.payorKpiMini}>
                      <div className={styles.payorKpiMiniLabel}>Failed</div>
                      <div className={styles.payorKpiMiniVal}>{importSummary.failedCount}</div>
                    </div>
                  </div>

                  {importSummary.failedRows.length > 0 && (
                    <div className={styles.importPreviewWrap}>
                      <table className={styles.breakdownSubTable}>
                        <thead>
                          <tr>
                            <th>Row</th>
                            <th>Record</th>
                            <th>Reason</th>
                          </tr>
                        </thead>
                        <tbody>
                          {importSummary.failedRows.map((fr) => (
                            <tr key={`${fr.rowNumber}-${fr.label}`}>
                              <td>{fr.rowNumber}</td>
                              <td>{fr.label}</td>
                              <td>{fr.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className={styles.importStatsRow}>
                    <div className={styles.payorKpiMini}>
                      <div className={styles.payorKpiMiniLabel}>Detected Rows</div>
                      <div className={styles.payorKpiMiniVal}>{importRows.length}</div>
                    </div>
                    <div className={styles.payorKpiMini}>
                      <div className={styles.payorKpiMiniLabel}>Ready</div>
                      <div
                        className={styles.payorKpiMiniVal}
                        style={{ color: 'var(--primary-secondary)' }}
                      >
                        {readyImportCount}
                      </div>
                    </div>
                    <div className={styles.payorKpiMini}>
                      <div className={styles.payorKpiMiniLabel}>Missing Fields</div>
                      <div className={styles.payorKpiMiniVal}>
                        {importRows.length - readyImportCount}
                      </div>
                    </div>
                    <div className={styles.payorKpiMini}>
                      <div className={styles.payorKpiMiniLabel}>Starting Fee</div>
                      <div className={styles.payorKpiMiniVal}>₱500 + ₱50/yr</div>
                    </div>
                  </div>

                  <div className={styles.importPreviewWrap}>
                    <table className={styles.breakdownSubTable}>
                      <thead>
                        <tr>
                          <th>Row</th>
                          <th>Payor Name</th>
                          <th>Deceased Person</th>
                          <th>Date of Death</th>
                          <th>Year(s)</th>
                          <th>Amount Paid</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {importRows.slice(0, 50).map((row) => {
                          const yrLabel =
                            row.paymentYear && row.yearCoveredEnd && row.yearCoveredEnd !== row.paymentYear
                              ? `${row.paymentYear}–${row.yearCoveredEnd}`
                              : row.paymentYear
                                ? String(row.paymentYear)
                                : formatCompactYearRanges(
                                    extractYearFromDateString(row.dateOfDeath || '')
                                      ? [extractYearFromDateString(row.dateOfDeath || '')!]
                                      : [currentCalendarYear]
                                  );
                          return (
                            <tr key={row.rowNumber}>
                              <td>{row.rowNumber}</td>
                              <td>{row.payorName || '—'}</td>
                              <td>{row.deceasedName || '—'}</td>
                              <td>{row.dateOfDeath ? formatDateDisplay(row.dateOfDeath) : '—'}</td>
                              <td>{yrLabel}</td>
                              <td className={styles.amtPaid}>
                                {formatPeso(Number(row.amountPaid) || 0)}
                              </td>
                              <td>
                                <span
                                  className={`${styles.statusPill} ${
                                    row.previewStatus === 'Ready'
                                      ? styles.statusPaid
                                      : styles.statusOverdue
                                  }`}
                                >
                                  {row.previewStatus}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            <div className={styles.modalFooter}>
              <div />
              <div className={styles.modalFooterGroup}>
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={() => setShowImportModal(false)}
                  disabled={Boolean(savingOverlay)}
                >
                  Close
                </button>
                {!importSummary && (
                  <button
                    type="button"
                    className={styles.btnGold}
                    onClick={handleConfirmImport}
                    disabled={Boolean(savingOverlay) || readyImportCount === 0}
                  >
                    Import {readyImportCount} Record(s)
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Saving Loading Overlay */}
      {savingOverlay && (
        <div className={styles.saveLoaderOverlay}>
          <div className={styles.saveLoaderCard}>
            <div className={styles.saveLoaderSpinner} />
            <div>
              <strong>{savingOverlay}</strong>
              <span>Please wait</span>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className={`${styles.toast} ${toast.err ? styles.toastErr : ''}`}>{toast.msg}</div>
      )}
    </div>
  );
}
