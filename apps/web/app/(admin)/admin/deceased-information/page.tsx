'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import styles from './page.module.css';
import {
  getAdminClientCache,
  setAdminClientCache,
  invalidateAdminClientCache,
} from '../../../../lib/admin-client-cache';
import { useDebouncedValue } from '../../../../lib/use-debounced-value';
import {
  addDeceasedRecord,
  getDeceasedRecords,
  updateDeceasedRecord,
  getExistingPayorsForSelect,
  type BulkImportSummary,
} from '../../../actions/deceased';
import {
  parseSpreadsheetBuffer,
  type ParsedSpreadsheetFile,
} from '../../../../lib/deceased-import';
import DeceasedImportModal from './DeceasedImportModal';
import {
  calculateAgeAtDeath,
  formatDateDisplay,
  formatDateISO,
  GRAVE_STATUSES,
  isValidCemeterySection,
  KNOWN_SECTIONS,
} from '../../../../lib/records-normalizer';
import {
  evaluateDeceasedDueStatus,
  type DueDateStatus,
} from '../../../../lib/due-date-monitor';

interface PaymentHistoryItem {
  id: string;
  ref: string;
  date: string;
  amount: number;
  or: string;
  method: string;
  remarks: string;
}

interface DeceasedInventoryItem {
  id: string;
  ref: string;
  payor: string;
  payorId: string | null;
  deceased: string;
  gender: string;
  ageAtDeath: number | null;
  address: string;
  contact: string;
  birthDate: string;
  deathDate: string;
  burialDate: string;
  civilStatus: string;
  nationality: string;
  causeOfDeath: string;
  sectionBlock: string;
  lotNumber: string;
  graveLocation: string;
  graveStatus: string;
  additionalInfo: string;
  remarks: string;
  relationship: string;
  totalAmount: number;
  amountPaid: number;
  balance: number;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  annualRentalRate: number;
  needsReview: boolean;
  reviewFlags: string[];
  dataVerified: boolean;
  createdAt: string;
  payments: PaymentHistoryItem[];
  smsCount: number;
  dueDate: string | null;
  dueDateDisplay: string;
  dueStatus: DueDateStatus;
  daysRemaining: number | null;
  daysRemainingLabel: string;
  dueAmount: number;
  isUpcomingWithin7Days: boolean;
  isOverdue: boolean;
}

type QuickFilter = 'all' | 'incompleteDates' | 'unassignedPayor';
type SortField = 'newest' | 'name' | 'burialDate' | 'deathDate' | 'dueDate' | 'lotNumber' | 'ref';
type SortDir = 'asc' | 'desc';

function fmtNum(n: number) {
  return (parseFloat(n as any) || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getGraveStatusBadgeClass(status: string) {
  const s = (status || '').toLowerCase();
  if (s === 'occupied') return styles.statusOccupied;
  if (s === 'available') return styles.statusAvailable;
  return styles.statusVerify;
}

function getGenderTagClass(gender: string) {
  const g = (gender || '').toLowerCase();
  if (g === 'male') return `${styles.genderTag} ${styles.genderMale}`;
  if (g === 'female') return `${styles.genderTag} ${styles.genderFemale}`;
  return styles.genderTag;
}

function getDueStatusBadgeClass(status: DueDateStatus): string {
  switch (status) {
    case 'Overdue':
      return `${styles.dueBadge} ${styles.dueBadgeOverdue}`;
    case 'Due Today':
      return `${styles.dueBadge} ${styles.dueBadgeToday}`;
    case 'Due Soon':
      return `${styles.dueBadge} ${styles.dueBadgeSoon}`;
    case 'Due in 7 Days':
      return `${styles.dueBadge} ${styles.dueBadge7Days}`;
    case 'Partially Paid':
      return `${styles.dueBadge} ${styles.dueBadgeSoon}`;
    case 'Unpaid':
      return `${styles.dueBadge} ${styles.dueBadge7Days}`;
    case 'Paid':
      return `${styles.dueBadge} ${styles.dueBadgePaid}`;
    case 'No Due Date':
    default:
      return `${styles.dueBadge} ${styles.dueBadgeNone}`;
  }
}

function extractYear(isoDate: string): string | null {
  if (!isoDate || isoDate.length < 4) return null;
  const yr = isoDate.slice(0, 4);
  return /^\d{4}$/.test(yr) ? yr : null;
}

function mapRawDeceasedRecord(r: any): DeceasedInventoryItem {
  const realPayments: PaymentHistoryItem[] = Array.isArray(r.payments)
    ? r.payments
        .filter(
          (p: any) =>
            !p.isPlaceholder &&
            p.paymentType !== 'BALANCE_RESET' &&
            ((parseFloat(p.PAID as any) || 0) > 0 || Boolean(p.OR_NO))
        )
        .map((p: any) => ({
          id: p.id,
          ref: p.REF_NO,
          date: p.DATE_PAID || formatDateISO(p.createdAt),
          amount: parseFloat(p.PAID as any) || 0,
          or: p.OR_NO || '',
          method: p.METHOD || 'Cash',
          remarks: p.REMARKS || '',
        }))
    : [];

  const birthDate = formatDateISO(r.DATE_OF_BIRTH);
  const deathDate = formatDateISO(r.DATE_OF_DEATH);
  const burialDate = formatDateISO(r.burialDate);
  const computedAge =
    r.ageAtDeath !== null && r.ageAtDeath !== undefined
      ? r.ageAtDeath
      : calculateAgeAtDeath(birthDate, deathDate);

  const dueInfo =
    r.dueInfo && typeof r.dueInfo.status === 'string'
      ? r.dueInfo
      : evaluateDeceasedDueStatus(r, Array.isArray(r.payments) ? r.payments : []);

  const totalPaid = realPayments.reduce((sum, p) => sum + p.amount, 0) || (parseFloat(r.PAID as any) || 0);
  // Total Assessment strictly reflects cemetery fees/charges ONLY — never adds Initial Payment on top
  const totalDue = Math.max(0, parseFloat(r.TOTAL_DUE as any) || 0);
  const balance =
    dueInfo.isOverdue && typeof dueInfo.outstandingBalance === 'number'
      ? Math.max(0, dueInfo.outstandingBalance)
      : typeof r.BALANCE === 'number'
        ? Math.max(0, r.BALANCE)
        : Math.max(0, totalDue - totalPaid);

  let paymentStatus: 'paid' | 'partial' | 'unpaid' = 'paid';
  if (balance <= 0.005) {
    paymentStatus = 'paid';
  } else if (totalPaid > 0.005) {
    paymentStatus = 'partial';
  } else {
    paymentStatus = 'unpaid';
  }

  return {
    id: r.id,
    ref: r.REF_NO,
    payorId: r.payorId || null,
    payor: r.payor?.name || (r.PAYORS_NAME || '').trim() || 'Unassigned',
    contact: r.payor?.contactNo || (r.CONTACT_NO || '').trim() || 'N/A',
    address: r.payor?.address || (r.ADDRESS || '').trim() || '—',
    deceased: (r.NAME_OF_DECEASED || '').trim(),
    gender: r.gender || '',
    ageAtDeath: computedAge,
    birthDate,
    deathDate,
    burialDate,
    civilStatus: r.civilStatus || '',
    nationality: r.nationality || '',
    causeOfDeath: r.causeOfDeath || '',
    sectionBlock: r.sectionBlock || '',
    lotNumber: r.lotNumber || '',
    graveLocation: r.graveLocation || '',
    graveStatus:
      r.graveStatus && r.graveStatus.toLowerCase() !== 'reserved'
        ? r.graveStatus
        : 'Occupied',
    additionalInfo: r.additionalInfo || '',
    remarks: r.REMARKS || '',
    relationship: r.relationship || '',
    totalAmount: totalDue,
    amountPaid: totalPaid,
    balance,
    paymentStatus,
    annualRentalRate:
      typeof dueInfo.amountDue === 'number' && dueInfo.amountDue > 0 && !dueInfo.isOverdue
        ? dueInfo.amountDue
        : r.annualRentalRate || 500,
    needsReview: Boolean(r.needsReview),
    reviewFlags: Array.isArray(r.reviewFlags) ? r.reviewFlags : [],
    dataVerified: Boolean(r.dataVerified),
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : '',
    payments: realPayments,
    smsCount: r._count?.smsNotifications ?? 0,
    dueDate: dueInfo.dueDate ?? null,
    dueDateDisplay: dueInfo.dueDateDisplay || '—',
    dueStatus: (dueInfo.status as DueDateStatus) || 'No Due Date',
    daysRemaining: typeof dueInfo.daysRemaining === 'number' ? dueInfo.daysRemaining : null,
    daysRemainingLabel: dueInfo.daysRemainingLabel || '',
    dueAmount: Number(dueInfo.amountDue) || 0,
    isUpcomingWithin7Days: Boolean(dueInfo.isUpcomingWithin7Days),
    isOverdue: Boolean(dueInfo.isOverdue),
  };
}

export default function DeceasedInformationPage() {
  const cachedDeceased = getAdminClientCache<DeceasedInventoryItem[]>('deceased:list', 120_000);
  const [inventory, setInventory] = useState<DeceasedInventoryItem[]>(cachedDeceased?.data ?? []);
  const [loading, setLoading] = useState(!cachedDeceased);

  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  // Search, Filters & Sorting
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebouncedValue(searchQuery, 180);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [filterSection, setFilterSection] = useState('all');
  const [filterGraveStatus, setFilterGraveStatus] = useState('all');
  const [filterYear, setFilterYear] = useState('all');
  const [sortField, setSortField] = useState<SortField>('newest');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Modals
  const [showRecordModal, setShowRecordModal] = useState(false);
  const [editingOriginal, setEditingOriginal] = useState<DeceasedInventoryItem | null>(null);
  const [unlockRefId, setUnlockRefId] = useState(false);

  const [showDetailModal, setShowDetailModal] = useState(false);
  const [detailRecord, setDetailRecord] = useState<DeceasedInventoryItem | null>(null);

  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [archiveTargetIds, setArchiveTargetIds] = useState<string[]>([]);
  const [archiveTargetLabel, setArchiveTargetLabel] = useState('');
  const [archiveReason, setArchiveReason] = useState('');
  const [archiveLoading, setArchiveLoading] = useState(false);

  // Import & Toast feedback
  const [isImporting, setIsImporting] = useState(false);
  const [importParsedFile, setImportParsedFile] = useState<ParsedSpreadsheetFile | null>(null);
  const [toast, setToast] = useState<{ message: string; isError?: boolean } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Registered payors list for dropdown selection
  const [existingPayors, setExistingPayors] = useState<
    Array<{ id: string; name: string; contactNo: string; address: string; deceasedCount: number }>
  >([]);
  const [payorSelectMode, setPayorSelectMode] = useState<'existing' | 'new' | 'unassigned'>('existing');

  // Add / Edit Form state
  const [formState, setFormState] = useState({
    id: '',
    ref: '',
    deceased: '',
    gender: 'Unknown',
    birthDate: '',
    deathDate: '',
    ageAtDeath: '',
    ageManuallyEdited: false,
    civilStatus: '',
    nationality: 'Filipino',
    causeOfDeath: '',
    burialDate: '',
    sectionBlock: '',
    lotNumber: '',
    graveStatus: 'Occupied',
    payor: '',
    payorId: '',
    relationship: 'Relative',
    contact: '',
    address: '',
    annualRentalRate: '500',
    totalAmount: '500',
    totalAmountManuallyEdited: false,
    amountPaid: '0',
    additionalInfo: '',
  });

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [modalError, setModalError] = useState('');
  const [formStep, setFormStep] = useState<1 | 2 | 3>(1);
  const [isSaving, setIsSaving] = useState(false);

  const showToast = (message: string, isError = false) => {
    setToast({ message, isError });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const handleFieldChange = (field: string, value: string) => {
    setFormState((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'birthDate' || field === 'deathDate') {
        const computed = calculateAgeAtDeath(
          field === 'birthDate' ? value : prev.birthDate,
          field === 'deathDate' ? value : prev.deathDate
        );
        if (computed !== null) {
          next.ageAtDeath = String(computed);
          next.ageManuallyEdited = false;
        } else if (!prev.ageManuallyEdited) {
          next.ageAtDeath = '';
        }
      }
      if (field === 'ageAtDeath') {
        next.ageManuallyEdited = value.trim() !== '';
      }
      if (field === 'annualRentalRate' && !prev.id && !prev.totalAmountManuallyEdited) {
        // Keep Total Assessment aligned with cemetery fee ONLY (never add Initial Payment)
        next.totalAmount = value;
      }
      if (field === 'totalAmount') {
        next.totalAmountManuallyEdited = true;
      }
      return next;
    });

    if (errors[field]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
    if (modalError) setModalError('');
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const q = sp.get('search');
      if (q) setSearchQuery(q);
      if (sp.get('sort') === 'dueDate') {
        setSortField('dueDate');
        setSortDir('asc');
      }
    }
    loadInventory();
  }, []);

  const loadPayorsIfNeeded = async (force = false) => {
    if (!force && existingPayors.length > 0) return;
    try {
      const pRes = await getExistingPayorsForSelect();
      if (pRes.success && pRes.payors) {
        setExistingPayors(pRes.payors);
      }
    } catch {
      // Non-fatal
    }
  };

  const syncCrossModuleCaches = (nextInventory?: DeceasedInventoryItem[]) => {
    invalidateAdminClientCache('overview:*', 'payments:*', 'sms:*', 'archive:list');
    if (nextInventory) {
      setAdminClientCache('deceased:list', nextInventory);
    } else {
      invalidateAdminClientCache('deceased:list');
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('eternalrest:deceased-updated'));
    }
  };

  const loadInventory = async (force = false) => {
    const cached = !force ? getAdminClientCache<DeceasedInventoryItem[]>('deceased:list', 120_000) : null;
    if (cached) {
      setInventory(cached.data);
      setLoading(false);
      if (!cached.isStale) return;
    } else if (inventory.length === 0) {
      setLoading(true);
    }

    if (force) {
      invalidateAdminClientCache('deceased:list', 'overview:*', 'payments:*', 'sms:*', 'archive:list');
    }

    try {
      const res = await getDeceasedRecords({ bypassCache: force });

      if (res.success && res.records) {
        const mapped: DeceasedInventoryItem[] = res.records.map(mapRawDeceasedRecord);

        setInventory(mapped);
        setAdminClientCache('deceased:list', mapped);
        setDetailRecord((prev) => (prev ? mapped.find((m) => m.id === prev.id) || null : null));
      } else if (!res.success) {
        console.error('Failed to load deceased records:', res.error);
        showToast(res.error || 'Failed to load deceased records. Please refresh.', true);
      }
    } catch (e) {
      console.error('Failed to load deceased records:', e);
      showToast('Failed to load deceased records. Please refresh.', true);
    } finally {
      setLoading(false);
    }
  };

  // Section options restricted strictly to Lower Cemetery and Upper Cemetery
  const sectionOptions = useMemo(() => [...KNOWN_SECTIONS], []);

  const yearOptions = useMemo(() => {
    const years = new Set<string>();
    for (const r of inventory) {
      const bYr = extractYear(r.burialDate);
      const dYr = extractYear(r.deathDate);
      if (bYr) years.add(bYr);
      if (dYr) years.add(dYr);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [inventory]);

  // Filtered & sorted rows
  const displayData = useMemo(() => {
    const q = debouncedSearchQuery.toLowerCase().trim();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const dirMultiplier = sortDir === 'asc' ? 1 : -1;

    return inventory
      .filter((r) => {
        if (tokens.length > 0) {
          const searchable = [
            r.deceased,
            r.ref,
            r.birthDate,
            r.birthDate ? formatDateDisplay(r.birthDate) : '',
            r.deathDate,
            r.deathDate ? formatDateDisplay(r.deathDate) : '',
            r.burialDate,
            r.burialDate ? formatDateDisplay(r.burialDate) : '',
            r.lotNumber,
            r.sectionBlock,
            r.graveLocation,
            r.graveStatus,
            r.payor,
            r.contact,
            r.address,
            r.causeOfDeath,
            r.gender,
            r.civilStatus,
            r.nationality,
            r.additionalInfo,
            r.remarks,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();

          const allTokensMatch = tokens.every((tok) => searchable.includes(tok));
          if (!allTokensMatch) return false;
        }

        if (quickFilter === 'incompleteDates' && r.birthDate && r.deathDate) return false;
        if (
          quickFilter === 'unassignedPayor' &&
          r.payorId &&
          r.payor.toLowerCase() !== 'unassigned'
        ) {
          return false;
        }

        if (filterSection !== 'all' && r.sectionBlock.toLowerCase() !== filterSection.toLowerCase()) {
          return false;
        }
        if (filterGraveStatus !== 'all' && r.graveStatus.toLowerCase() !== filterGraveStatus.toLowerCase()) {
          return false;
        }
        if (filterYear !== 'all') {
          const bYr = extractYear(r.burialDate);
          const dYr = extractYear(r.deathDate);
          if (bYr !== filterYear && dYr !== filterYear) return false;
        }

        return true;
      })
      .sort((a, b) => {
        let cmp = 0;
        if (sortField === 'name') {
          cmp = a.deceased.localeCompare(b.deceased);
        } else if (sortField === 'ref') {
          cmp = a.ref.localeCompare(b.ref);
        } else if (sortField === 'burialDate') {
          cmp = (a.burialDate || '').localeCompare(b.burialDate || '');
        } else if (sortField === 'deathDate') {
          cmp = (a.deathDate || '').localeCompare(b.deathDate || '');
        } else if (sortField === 'dueDate') {
          const da = a.dueDate || '9999-12-31';
          const db = b.dueDate || '9999-12-31';
          cmp = da.localeCompare(db);
        } else if (sortField === 'lotNumber') {
          const lotA = a.lotNumber || a.graveLocation || '';
          const lotB = b.lotNumber || b.graveLocation || '';
          cmp = lotA.localeCompare(lotB, undefined, { numeric: true, sensitivity: 'base' });
        } else {
          cmp = (a.createdAt || '').localeCompare(b.createdAt || '');
        }
        return cmp * dirMultiplier;
      });
  }, [
    inventory,
    debouncedSearchQuery,
    quickFilter,
    filterSection,
    filterGraveStatus,
    filterYear,
    sortField,
    sortDir,
  ]);

  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearchQuery, quickFilter, filterSection, filterGraveStatus, filterYear, sortField, sortDir]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    quickFilter !== 'all' ||
    filterSection !== 'all' ||
    filterGraveStatus !== 'all' ||
    filterYear !== 'all';

  const resetAllFilters = () => {
    setSearchQuery('');
    setQuickFilter('all');
    setFilterSection('all');
    setFilterGraveStatus('all');
    setFilterYear('all');
    setSortField('newest');
    setSortDir('desc');
  };

  const handleHeaderSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(
        field === 'name' || field === 'ref' || field === 'lotNumber' || field === 'dueDate'
          ? 'asc'
          : 'desc'
      );
    }
  };

  // Dynamic counts for filter pills
  const { totalRecs, incompleteDateRecs, unassignedPayorRecs } = useMemo(() => {
    let incompleteDates = 0;
    let unassignedPayor = 0;

    for (const r of inventory) {
      if (!r.birthDate || !r.deathDate) incompleteDates++;

      if (!r.payorId || r.payor.toLowerCase() === 'unassigned') {
        unassignedPayor++;
      }
    }

    return {
      totalRecs: inventory.length,
      incompleteDateRecs: incompleteDates,
      unassignedPayorRecs: unassignedPayor,
    };
  }, [inventory]);

  // Pagination
  const totalPages = Math.max(1, Math.ceil(displayData.length / rowsPerPage));
  const safePage = Math.min(currentPage, totalPages);
  const indexOfLastRecord = safePage * rowsPerPage;
  const indexOfFirstRecord = indexOfLastRecord - rowsPerPage;
  const currentRecords = displayData.slice(indexOfFirstRecord, indexOfLastRecord);
  const showingStart = displayData.length === 0 ? 0 : indexOfFirstRecord + 1;
  const showingEnd = Math.min(indexOfLastRecord, displayData.length);

  const getPageNumbers = () => {
    const pages: (number | '...')[] = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else if (safePage <= 4) {
      pages.push(1, 2, 3, 4, 5, '...', totalPages);
    } else if (safePage >= totalPages - 3) {
      pages.push(
        1,
        '...',
        totalPages - 4,
        totalPages - 3,
        totalPages - 2,
        totalPages - 1,
        totalPages
      );
    } else {
      pages.push(1, '...', safePage - 1, safePage, safePage + 1, '...', totalPages);
    }
    return pages;
  };

  // Actions
  const openArchiveDialog = (ids: string[], label: string) => {
    if (ids.length === 0) return;
    setArchiveTargetIds(ids);
    setArchiveTargetLabel(label);
    setArchiveReason('');
    setShowArchiveModal(true);
  };

  const executeArchive = async () => {
    if (archiveTargetIds.length === 0) return;
    setArchiveLoading(true);
    try {
      const response = await fetch('/api/admin/deceased/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'archive',
          ids: archiveTargetIds,
          reason: archiveReason,
        }),
      });
      const res = await response.json().catch(() => null);

      if (response.status === 401) {
        showToast(
          res?.error || 'Your admin session has expired. Please sign in again.',
          true
        );
        if (typeof window !== 'undefined') {
          window.location.href = '/admin-log?reason=expired&redirect=/admin/deceased-information';
        }
        return;
      }

      if (!response.ok || !res?.success) {
        showToast(res?.error || 'Failed to archive selected record(s).', true);
        return;
      }

      const archivedIds: string[] = Array.isArray(res.archivedIds)
        ? res.archivedIds
        : archiveTargetIds;
      const archivedCount = typeof res.count === 'number' ? res.count : archivedIds.length;

      if (archivedIds.length > 0) {
        const archivedSet = new Set(archivedIds);
        setInventory((prev) => {
          const next = prev.filter((item) => !archivedSet.has(item.id));
          syncCrossModuleCaches(next);
          return next;
        });
      }
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of archivedIds) next.delete(id);
        return next;
      });
      setShowArchiveModal(false);
      setShowDetailModal(false);
      await loadInventory(true);
      showToast(
        archivedCount === 1
          ? 'Deceased record archived. Payment and SMS history preserved.'
          : `${archivedCount} deceased records archived.`
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to archive record(s). Please try again.', true);
    } finally {
      setArchiveLoading(false);
    }
  };

  const openNewRecord = () => {
    setErrors({});
    setModalError('');
    setFormStep(1);
    setEditingOriginal(null);
    setUnlockRefId(false);
    setPayorSelectMode('new');
    setFormState({
      id: '',
      ref: '',
      deceased: '',
      gender: 'Unknown',
      birthDate: '',
      deathDate: '',
      ageAtDeath: '',
      ageManuallyEdited: false,
      civilStatus: '',
      nationality: 'Filipino',
      causeOfDeath: '',
      burialDate: '',
      sectionBlock: 'Lower Cemetery',
      lotNumber: '',
      graveStatus: 'Occupied',
      payor: '',
      payorId: '',
      relationship: 'Relative',
      contact: '',
      address: 'Jasaan, Misamis Oriental',
      annualRentalRate: '500',
      totalAmount: '500',
      totalAmountManuallyEdited: false,
      amountPaid: '0',
      additionalInfo: '',
    });
    setShowRecordModal(true);
    loadPayorsIfNeeded();
  };

  const openEditModal = (r: DeceasedInventoryItem) => {
    loadPayorsIfNeeded();
    setErrors({});
    setModalError('');
    setFormStep(1);
    setEditingOriginal(r);
    setUnlockRefId(false);

    const isUnassigned = !r.payorId && (!r.payor || r.payor.toLowerCase() === 'unassigned');
    const matchPayor = existingPayors.find(
      (p) => p.id === r.payorId || p.name.toLowerCase() === (r.payor || '').toLowerCase()
    );

    if (isUnassigned) {
      setPayorSelectMode('unassigned');
    } else if (matchPayor || r.payorId) {
      setPayorSelectMode('existing');
    } else {
      setPayorSelectMode('new');
    }

    const computedFromDates = calculateAgeAtDeath(r.birthDate, r.deathDate);
    const cleanInitialStatus =
      r.graveStatus === 'Occupied' || r.graveStatus === 'Available' ? r.graveStatus : 'Occupied';

    setFormState({
      id: r.id,
      ref: r.ref,
      deceased: r.deceased,
      gender: r.gender || 'Unknown',
      birthDate: r.birthDate || '',
      deathDate: r.deathDate || '',
      ageAtDeath: r.ageAtDeath !== null && r.ageAtDeath !== undefined ? String(r.ageAtDeath) : '',
      ageManuallyEdited: r.ageAtDeath !== null && computedFromDates === null,
      civilStatus: r.civilStatus || '',
      nationality: r.nationality || '',
      causeOfDeath: r.causeOfDeath || '',
      burialDate: r.burialDate || '',
      sectionBlock: r.sectionBlock || '',
      lotNumber: r.lotNumber || '',
      graveStatus: cleanInitialStatus,
      payor: isUnassigned ? '' : r.payor || '',
      payorId: r.payorId || matchPayor?.id || '',
      relationship: r.relationship || '',
      contact: r.contact && r.contact !== 'N/A' ? r.contact : '',
      address: r.address && r.address !== '—' ? r.address : '',
      annualRentalRate: (r.annualRentalRate ?? 500).toString(),
      totalAmount: r.totalAmount?.toString() || '0',
      totalAmountManuallyEdited: true,
      amountPaid: r.amountPaid?.toString() || '0',
      additionalInfo: r.additionalInfo || '',
    });
    setShowRecordModal(true);
  };

  const validateStep = (step: 1 | 2 | 3): Record<string, string> => {
    const stepErrors: Record<string, string> = {};
    const todayIso = new Date().toISOString().split('T')[0] || '';

    if (step === 1) {
      const trimmedName = formState.deceased?.trim() || '';
      const editingMissingName = Boolean(formState.id && !editingOriginal?.deceased);
      if (!editingMissingName && trimmedName.length < 2) {
        stepErrors.deceased = 'Full name of the deceased is required (at least 2 characters).';
      } else if (trimmedName.length > 0 && trimmedName.length < 2) {
        stepErrors.deceased = 'Full name must be at least 2 characters.';
      }
      if (formState.birthDate && formState.birthDate > todayIso) {
        stepErrors.birthDate = 'Date of Birth cannot be in the future.';
      }
      if (!formState.id && !formState.deathDate) {
        stepErrors.deathDate = 'Date of Death is required for new deceased registration.';
      } else if (formState.deathDate && formState.deathDate > todayIso) {
        stepErrors.deathDate = 'Date of Death cannot be in the future.';
      } else if (formState.birthDate && formState.deathDate && formState.deathDate < formState.birthDate) {
        stepErrors.deathDate = 'Date of Death cannot be earlier than Date of Birth.';
      }
      if (formState.ageAtDeath.trim() !== '') {
        const ageNum = Number(formState.ageAtDeath);
        if (!Number.isInteger(ageNum) || ageNum < 0 || ageNum > 130) {
          stepErrors.ageAtDeath = 'Enter a valid whole age between 0 and 130.';
        }
      }
    }

    if (step === 2) {
      if (formState.deathDate && formState.burialDate && formState.burialDate < formState.deathDate) {
        stepErrors.burialDate = 'Burial Date cannot be earlier than Date of Death.';
      }
      if (!formState.id && !formState.sectionBlock?.trim()) {
        stepErrors.sectionBlock = 'Please select Lower Cemetery or Upper Cemetery.';
      } else if (
        formState.sectionBlock?.trim() &&
        (!formState.id ||
          formState.sectionBlock.trim() !== (editingOriginal?.sectionBlock || '').trim()) &&
        !isValidCemeterySection(formState.sectionBlock)
      ) {
        stepErrors.sectionBlock = 'Section must be Lower Cemetery or Upper Cemetery.';
      }
      if (!formState.id && !formState.lotNumber?.trim()) {
        stepErrors.lotNumber = 'Grave / Lot Number is required.';
      }
    }

    if (step === 3) {
      if (payorSelectMode === 'existing' && !formState.payorId) {
        stepErrors.payor = 'Select a registered payor or switch to New Payor / Unassigned.';
      } else if (payorSelectMode === 'new' && !formState.payor?.trim()) {
        stepErrors.payor = 'Enter the full name of the new responsible payor.';
      }
      if (payorSelectMode === 'new' && formState.contact?.trim()) {
        const digits = formState.contact.replace(/[^0-9]/g, '');
        if (digits.length < 7 || digits.length > 15) {
          stepErrors.contact = 'Enter a valid contact number (e.g. 09XX XXX XXXX).';
        }
      }
      const rentalRateNum = parseFloat(formState.annualRentalRate);
      if (Number.isNaN(rentalRateNum) || rentalRateNum < 0) {
        stepErrors.annualRentalRate = 'Annual rental rate must be 0 or greater.';
      }
      const dueNum = parseFloat(formState.totalAmount) || 0;
      const paidNum = parseFloat(formState.amountPaid) || 0;
      if (dueNum < 0) stepErrors.totalAmount = 'Total Assessment cannot be negative.';
      if (paidNum < 0) stepErrors.amountPaid = 'Initial payment cannot be negative.';
      if (!formState.id && paidNum > dueNum) {
        stepErrors.amountPaid =
          'Initial payment cannot exceed Total Assessment (cemetery fees only).';
      }
    }

    return stepErrors;
  };

  const handleGoToStep = (target: 1 | 2 | 3) => {
    if (target <= formStep) {
      setModalError('');
      setFormStep(target);
      return;
    }
    // Validate intermediate steps before moving forward
    for (let s = formStep; s < target; s++) {
      const stepErrs = validateStep(s as 1 | 2 | 3);
      if (Object.keys(stepErrs).length > 0) {
        setErrors((prev) => ({ ...prev, ...stepErrs }));
        setFormStep(s as 1 | 2 | 3);
        setModalError('Please complete the required fields in this step before proceeding.');
        return;
      }
    }
    setModalError('');
    setFormStep(target);
  };

  const handleNextStep = () => {
    const stepErrs = validateStep(formStep);
    if (Object.keys(stepErrs).length > 0) {
      setErrors((prev) => ({ ...prev, ...stepErrs }));
      setModalError('Please complete the highlighted fields before continuing to the next step.');
      return;
    }
    setModalError('');
    setFormStep((prev) => (prev === 1 ? 2 : 3));
  };

  const saveRecord = async () => {
    if (isSaving) return;
    const err1 = validateStep(1);
    const err2 = validateStep(2);
    const err3 = validateStep(3);
    const newErrors: Record<string, string> = { ...err1, ...err2, ...err3 };

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      if (Object.keys(err1).length > 0) setFormStep(1);
      else if (Object.keys(err2).length > 0) setFormStep(2);
      else setFormStep(3);
      setModalError('Please review the highlighted fields before saving.');
      return;
    }

    setErrors({});
    setModalError('');
    setIsSaving(true);

    try {
      const resolvedPayorName =
        payorSelectMode === 'unassigned' ? 'Unassigned' : formState.payor?.trim() || 'Unassigned';
      const resolvedPayorId =
        payorSelectMode === 'existing' ? formState.payorId || null : null;

      const parsedAge =
        formState.ageAtDeath.trim() !== '' && Number.isFinite(Number(formState.ageAtDeath))
          ? Math.round(Number(formState.ageAtDeath))
          : null;

      const secClean = formState.sectionBlock.trim();
      const lotClean = formState.lotNumber.trim();
      const combinedLocation =
        secClean && lotClean ? `${secClean} - ${lotClean}` : lotClean || secClean || undefined;

      const rentalRateNum = parseFloat(formState.annualRentalRate);
      const dueNum = parseFloat(formState.totalAmount) || 0;
      const paidNum = parseFloat(formState.amountPaid) || 0;

      const payload: any = {
        REF_NO: formState.id
          ? unlockRefId
            ? formState.ref?.trim() || undefined
            : editingOriginal?.ref
          : formState.ref?.trim() || undefined,
        PAYORS_NAME: resolvedPayorName,
        payorId: payorSelectMode === 'new' ? undefined : resolvedPayorId,
        CONTACT_NO:
          payorSelectMode === 'unassigned'
            ? formState.id
              ? ''
              : 'N/A'
            : formState.contact?.trim() || (formState.id ? '' : 'N/A'),
        ADDRESS:
          payorSelectMode === 'unassigned'
            ? formState.id
              ? ''
              : 'Jasaan, Misamis Oriental'
            : formState.address?.trim() || (formState.id ? '' : 'Jasaan, Misamis Oriental'),
        NAME_OF_DECEASED: formState.deceased.trim(),
        DATE_OF_BIRTH: formState.birthDate || null,
        DATE_OF_DEATH: formState.deathDate || null,
        ageAtDeath: parsedAge,
        burialDate: formState.burialDate || null,
        gender: formState.gender && formState.gender !== 'Unknown' ? formState.gender : formState.id ? '' : 'Unknown',
        civilStatus: formState.civilStatus || '',
        nationality: formState.nationality?.trim() || (formState.id ? '' : 'Filipino'),
        causeOfDeath: formState.causeOfDeath?.trim() || null,
        sectionBlock: secClean,
        lotNumber: lotClean,
        graveLocation: combinedLocation ?? '',
        graveStatus: formState.graveStatus === 'Available' ? 'Available' : 'Occupied',
        relationship: formState.relationship?.trim() || (formState.id ? '' : 'Relative'),
        additionalInfo: formState.additionalInfo?.trim() || '',
        annualRentalRate: Number.isFinite(rentalRateNum) && rentalRateNum >= 0 ? rentalRateNum : 500,
        TOTAL_DUE: dueNum,
      };

      // Only pass PAID on new record creation so edits never overwrite existing payment history
      if (!formState.id) {
        payload.PAID = paidNum;
      }

      const res = formState.id
        ? await updateDeceasedRecord(formState.id, payload)
        : await addDeceasedRecord(payload);

      if (!res.success) {
        setModalError(res.error || 'Failed to save deceased record.');
        return;
      }

      const wasEdit = Boolean(formState.id);
      const savedRaw = (res as any).record;
      const savedRef = savedRaw?.REF_NO || '';
      const savedPayor = savedRaw?.PAYORS_NAME || resolvedPayorName;

      // Immediately reflect the added/updated record in local state so Total Deceased & KPIs update right away
      if (savedRaw) {
        const mappedSaved = mapRawDeceasedRecord(savedRaw);
        setInventory((prev) => {
          const next = wasEdit
            ? prev.map((item) => (item.id === mappedSaved.id ? mappedSaved : item))
            : [mappedSaved, ...prev.filter((item) => item.id !== mappedSaved.id)];
          syncCrossModuleCaches(next);
          return next;
        });
        setDetailRecord((prev) => (prev && prev.id === mappedSaved.id ? mappedSaved : prev));
      } else {
        syncCrossModuleCaches();
      }

      setShowRecordModal(false);
      setEditingOriginal(null);
      if (!wasEdit) {
        resetAllFilters();
        setCurrentPage(1);
      }
      await loadInventory(true);
      loadPayorsIfNeeded(true);
      showToast(
        wasEdit
          ? `Updated "${formState.deceased.trim()}" and synced linked Payment Records & SMS.`
          : `Registered "${formState.deceased.trim()}"${savedRef ? ` (${savedRef})` : ''} and linked to Payor: ${savedPayor}.`
      );
    } catch (err: any) {
      setModalError(err?.message || 'Unexpected error saving record.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExport = () => {
    if (displayData.length === 0) {
      showToast('No records to export.', true);
      return;
    }
    const headers = [
      'DECEASED ID',
      'FULL NAME',
      'DATE OF BIRTH',
      'DATE OF DEATH',
      'AGE AT DEATH',
      'GENDER',
      'BURIAL DATE',
      'GRAVE / LOT NUMBER',
      'SECTION / BLOCK',
      'GRAVE STATUS',
      'CIVIL STATUS',
      'NATIONALITY',
      'CAUSE OF DEATH',
      'RESPONSIBLE PAYOR',
      'CONTACT NO.',
      'TOTAL ASSESSMENT',
      'PAID',
      'BALANCE',
      'PAYMENT STATUS',
      'VITAL DATES STATUS',
      'ADDITIONAL INFORMATION',
    ];
    const rows = displayData.map((r) =>
      [
        r.ref,
        r.deceased,
        r.birthDate || 'Not Provided',
        r.deathDate || 'Not Provided',
        r.ageAtDeath ?? '—',
        r.gender,
        r.burialDate || 'Not Provided',
        r.lotNumber || r.graveLocation,
        r.sectionBlock || '—',
        r.graveStatus,
        r.civilStatus || '—',
        r.nationality || 'Filipino',
        r.causeOfDeath || 'Not Recorded',
        r.payor,
        r.contact,
        r.totalAmount,
        r.amountPaid,
        r.balance,
        r.paymentStatus.toUpperCase(),
        !r.birthDate && !r.deathDate
          ? 'Missing Birth & Death Date'
          : !r.birthDate
            ? 'Missing Birth Date'
            : !r.deathDate
              ? 'Missing Date of Death'
              : 'Complete',
        r.additionalInfo || r.remarks,
      ]
        .map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`)
        .join(',')
    );
    const csv = [headers.map((h) => `"${h}"`).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `deceased_information_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      setIsImporting(true);
      try {
        const rawResult = ev.target?.result;
        if (!(rawResult instanceof ArrayBuffer)) {
          showToast('Unable to read the selected file.', true);
          return;
        }
        const XLSX = await import('xlsx');
        const parsed = parseSpreadsheetBuffer(rawResult, file.name, XLSX);

        if (parsed.sheets.length === 0) {
          showToast('Invalid Excel/CSV file: No readable worksheets found.', true);
          return;
        }

        const totalNonEmptyAcrossSheets = parsed.sheets.reduce(
          (sum, s) => sum + s.nonEmptyRowCount,
          0
        );
        if (totalNonEmptyAcrossSheets === 0) {
          showToast('The uploaded file contains only blank rows.', true);
          return;
        }

        setImportParsedFile(parsed);
      } catch (err: any) {
        showToast('Failed to parse file: ' + (err?.message || 'Invalid format'), true);
      } finally {
        setIsImporting(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleImportComplete = async (payload: {
    importedRecords: unknown[];
    summary: BulkImportSummary;
    totalDeceased?: number;
  }) => {
    const importedList: DeceasedInventoryItem[] = payload.importedRecords.map(mapRawDeceasedRecord);

    if (importedList.length > 0) {
      setInventory((prev) => {
        const byId = new Map(importedList.map((item) => [item.id, item]));
        const updatedPrev = prev.map((item) => byId.get(item.id) ?? item);
        const existingIds = new Set(prev.map((item) => item.id));
        const freshItems = importedList.filter((item) => !existingIds.has(item.id));
        const next = [...freshItems, ...updatedPrev];
        syncCrossModuleCaches(next);
        return next;
      });
      resetAllFilters();
      setCurrentPage(1);
      loadPayorsIfNeeded(true);
    } else {
      syncCrossModuleCaches();
    }

    await loadInventory(true);

    const s = payload.summary;
    const totalAfter =
      typeof payload.totalDeceased === 'number'
        ? ` Total Deceased: ${payload.totalDeceased.toLocaleString()}.`
        : '';
    const updatedPart = s.updatedExisting > 0 ? `, ${s.updatedExisting} existing reconciled` : '';
    showToast(
      `Import complete: ${s.imported} imported${updatedPart} (${s.incompleteImported} incomplete flagged), ` +
        `${s.emptyRowsSkipped} empty skipped, ${s.skippedDuplicates} duplicates skipped` +
        (s.failedCount > 0 ? `, ${s.failedCount} failed.` : '.') +
        totalAfter,
      s.imported === 0 && s.updatedExisting === 0 && s.failedCount > 0
    );
  };

  const toggleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedIds(new Set(currentRecords.map((d) => d.id)));
    } else {
      setSelectedIds(new Set());
    }
  };

  const autoAgeFromDates = calculateAgeAtDeath(formState.birthDate, formState.deathDate);

  const renderSortArrow = (field: SortField) => {
    if (sortField !== field) return null;
    return <span className={styles.sortIndicator}>{sortDir === 'asc' ? '↑' : '↓'}</span>;
  };

  return (
    <div className={styles.pageWrap}>
      {/* Page Header */}
      <div className={styles.headerRow}>
        <div className={styles.titleBlock}>
          <h3>Deceased Information</h3>
        </div>
        <div className={styles.headerActions}>
          <button type="button" className={styles.btnGold} onClick={openNewRecord}>
            + Add Deceased Record
          </button>
        </div>
      </div>

      {/* Feedback Toast */}
      {toast && (
        <div className={`${styles.toastBanner} ${toast.isError ? styles.toastBannerError : ''}`}>
          <span>{toast.message}</span>
          <button
            type="button"
            className={`${styles.btnGhost} ${styles.btnCompact}`}
            onClick={() => setToast(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Unified Search, Filters, Sorting & Utility Toolbar */}
      <div className={styles.toolbarCard}>
        <div className={styles.toolbarTop}>
          <div className={styles.filterField}>
            <label htmlFor="deceased-search">Search Deceased Registry</label>
            <div className={styles.searchWrap}>
              <span className={styles.searchIcon} aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
              </span>
              <input
                id="deceased-search"
                type="text"
                className={styles.searchInput}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by full name, Deceased ID, birth/death date, lot, section, payor..."
              />
              {searchQuery && (
                <button
                  type="button"
                  className={styles.searchClear}
                  onClick={() => setSearchQuery('')}
                  title="Clear search"
                  aria-label="Clear search"
                >
                  ×
                </button>
              )}
            </div>
          </div>

          <div className={styles.filterField}>
            <label htmlFor="filter-grave-status">Grave Status</label>
            <select
              id="filter-grave-status"
              className={styles.filterSelect}
              value={filterGraveStatus}
              onChange={(e) => setFilterGraveStatus(e.target.value)}
            >
              <option value="all">All Grave Statuses</option>
              {GRAVE_STATUSES.map((gs) => (
                <option key={gs} value={gs}>
                  {gs}
                </option>
              ))}
            </select>
          </div>

          <div className={styles.filterField}>
            <label htmlFor="filter-section">Section / Block</label>
            <select
              id="filter-section"
              className={styles.filterSelect}
              value={filterSection}
              onChange={(e) => setFilterSection(e.target.value)}
            >
              <option value="all">All Sections</option>
              {sectionOptions.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          </div>

          <div className={styles.filterField}>
            <label htmlFor="filter-year">Burial / Death Year</label>
            <select
              id="filter-year"
              className={styles.filterSelect}
              value={filterYear}
              onChange={(e) => setFilterYear(e.target.value)}
            >
              <option value="all">All Years</option>
              {yearOptions.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>

          <div className={styles.filterField}>
            <label htmlFor="sort-select">Sort By</label>
            <select
              id="sort-select"
              className={styles.filterSelect}
              value={`${sortField}:${sortDir}`}
              onChange={(e) => {
                const [f, d] = e.target.value.split(':') as [SortField, SortDir];
                setSortField(f);
                setSortDir(d);
              }}
            >
              <option value="newest:desc">Newest Added</option>
              <option value="dueDate:asc">Due Date (Soonest First)</option>
              <option value="dueDate:desc">Due Date (Latest First)</option>
              <option value="name:asc">Full Name (A–Z)</option>
              <option value="name:desc">Full Name (Z–A)</option>
              <option value="burialDate:desc">Burial Date (Latest)</option>
              <option value="deathDate:desc">Date of Death (Latest)</option>
              <option value="lotNumber:asc">Grave / Lot Number</option>
              <option value="ref:asc">Deceased ID</option>
            </select>
          </div>

          {hasActiveFilters && (
            <button type="button" className={styles.btnGhost} onClick={resetAllFilters}>
              Reset
            </button>
          )}
        </div>

        <div className={styles.toolbarBottom}>
          <div className={styles.pillGroup}>
            <button
              type="button"
              className={`${styles.filterPill} ${quickFilter === 'all' ? styles.filterPillActive : ''}`}
              onClick={() => setQuickFilter('all')}
            >
              All <span className={styles.pillCount}>({totalRecs.toLocaleString()})</span>
            </button>
            {incompleteDateRecs > 0 && (
              <button
                type="button"
                className={`${styles.filterPill} ${quickFilter === 'incompleteDates' ? styles.filterPillActive : ''}`}
                onClick={() => setQuickFilter('incompleteDates')}
              >
                Incomplete Dates{' '}
                <span className={styles.pillCount}>({incompleteDateRecs.toLocaleString()})</span>
              </button>
            )}
            {unassignedPayorRecs > 0 && (
              <button
                type="button"
                className={`${styles.filterPill} ${quickFilter === 'unassignedPayor' ? styles.filterPillActive : ''}`}
                onClick={() => setQuickFilter('unassignedPayor')}
              >
                Unassigned Payor{' '}
                <span className={styles.pillCount}>({unassignedPayorRecs.toLocaleString()})</span>
              </button>
            )}
          </div>

          <div className={styles.utilityActions}>
            <button
              type="button"
              className={`${styles.btnGhost} ${styles.btnCompact}`}
              onClick={() => fileInputRef.current?.click()}
              disabled={isImporting}
            >
              {isImporting ? 'Importing…' : 'Import CSV/Excel'}
            </button>
            <button
              type="button"
              className={`${styles.btnGhost} ${styles.btnCompact}`}
              onClick={handleExport}
            >
              Export CSV
            </button>
            {selectedIds.size > 0 && (
              <button
                type="button"
                className={`${styles.btnDanger} ${styles.btnCompact}`}
                onClick={() =>
                  openArchiveDialog(
                    Array.from(selectedIds),
                    `${selectedIds.size} selected deceased record(s)`
                  )
                }
              >
                Archive Selected ({selectedIds.size})
              </button>
            )}
          </div>
        </div>
      </div>

      <input
        type="file"
        ref={fileInputRef}
        onChange={handleImport}
        accept=".csv,.xlsx,.xls"
        style={{ display: 'none' }}
      />

      {/* Main Deceased Information Table */}
      <div className={styles.panel}>
        <div className={styles.panelHead}>
          <div className={styles.panelHeadTitle}>
            <h4>Registered Deceased Persons</h4>
          </div>
        </div>

        <div className={styles.tableWrapper}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th className={`${styles.th} ${styles.colCheck}`}>
                  <input
                    type="checkbox"
                    aria-label="Select all visible rows"
                    checked={
                      currentRecords.length > 0 &&
                      currentRecords.every((r) => selectedIds.has(r.id))
                    }
                    onChange={(e) => toggleSelectAll(e.target.checked)}
                  />
                </th>
                <th
                  className={`${styles.th} ${styles.colPerson} ${styles.thSortable}`}
                  onClick={() => handleHeaderSort('name')}
                >
                  Deceased Person{renderSortArrow('name')}
                </th>
                <th className={`${styles.th} ${styles.colPayor}`}>Payor&apos;s Name</th>
                <th
                  className={`${styles.th} ${styles.colDates} ${styles.thSortable}`}
                  onClick={() => handleHeaderSort('deathDate')}
                >
                  Date of Death{renderSortArrow('deathDate')}
                </th>
                <th
                  className={`${styles.th} ${styles.colLocation} ${styles.thSortable}`}
                  onClick={() => handleHeaderSort('lotNumber')}
                >
                  Grave Location{renderSortArrow('lotNumber')}
                </th>
                <th className={`${styles.th} ${styles.colContact}`}>Contact No.</th>
                <th className={`${styles.th} ${styles.colAddress}`}>Address</th>
                <th className={`${styles.th} ${styles.colStatus}`}>Status</th>
                <th className={`${styles.th} ${styles.colActions} ${styles.thCenter}`}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={9} className={styles.loadingCell}>
                    Loading deceased records…
                  </td>
                </tr>
              ) : (
                currentRecords.map((r) => {
                  const isSelected = selectedIds.has(r.id);
                  const lotLabel =
                    r.lotNumber ||
                    (r.graveLocation && r.graveLocation !== 'Unassigned Plot'
                      ? r.graveLocation
                      : '');
                  const cleanSection =
                    r.sectionBlock &&
                    (!lotLabel || !lotLabel.toLowerCase().includes(r.sectionBlock.toLowerCase()))
                      ? r.sectionBlock
                      : '';
                  const hasPayor = Boolean(r.payor && r.payor.toLowerCase() !== 'unassigned');
                  const hasContact = Boolean(r.contact && r.contact !== 'N/A' && r.contact !== '—');
                  const hasAddress = Boolean(r.address && r.address !== 'N/A' && r.address !== '—');
                  const bioParts = [
                    r.gender && r.gender !== 'Unknown' ? r.gender : '',
                    r.ageAtDeath !== null ? `${r.ageAtDeath} yrs` : '',
                  ].filter(Boolean);

                  return (
                    <tr
                      key={r.id}
                      className={`${styles.tr} ${isSelected ? styles.trSelected : ''}`}
                      onClick={() => {
                        setDetailRecord(r);
                        setShowDetailModal(true);
                      }}
                    >
                      <td
                        className={`${styles.td} ${styles.colCheck}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Select ${r.deceased || r.ref}`}
                          checked={isSelected}
                          onChange={(e) => {
                            const next = new Set(selectedIds);
                            if (e.target.checked) next.add(r.id);
                            else next.delete(r.id);
                            setSelectedIds(next);
                          }}
                        />
                      </td>

                      <td
                        className={`${styles.td} ${styles.colPerson}`}
                        title={`${r.deceased || 'Missing Full Name'} (${r.ref})`}
                      >
                        <div className={styles.nameCell}>
                          {r.deceased ? (
                            <span className={styles.namePrimary}>{r.deceased}</span>
                          ) : (
                            <span className={styles.importMissingName}>
                              Missing Full Name (Incomplete)
                            </span>
                          )}
                          <div className={styles.personSubRow}>
                            <span className={styles.refInline}>{r.ref}</span>
                            {bioParts.length > 0 && (
                              <span className={styles.bioMeta}>· {bioParts.join(' · ')}</span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td
                        className={`${styles.td} ${styles.colPayor}`}
                        title={hasPayor ? r.payor : 'Unassigned Payor'}
                      >
                        {hasPayor ? (
                          <span className={styles.payorPrimary}>{r.payor}</span>
                        ) : (
                          <span className={styles.mutedText}>Unassigned</span>
                        )}
                      </td>

                      <td
                        className={`${styles.td} ${styles.colDates} ${styles.tdNumeric}`}
                        title={r.deathDate ? formatDateDisplay(r.deathDate) : '—'}
                      >
                        <span className={styles.datePrimaryVal}>
                          {r.deathDate ? formatDateDisplay(r.deathDate) : '—'}
                        </span>
                      </td>

                      <td
                        className={`${styles.td} ${styles.colLocation}`}
                        title={
                          lotLabel || r.sectionBlock
                            ? [lotLabel, cleanSection].filter(Boolean).join(' · ')
                            : 'Unassigned Plot'
                        }
                      >
                        <div className={styles.stackCell}>
                          {lotLabel ? (
                            <span className={styles.lotBadge}>{lotLabel}</span>
                          ) : (
                            <span className={`${styles.lotBadge} ${styles.lotUnassigned}`}>
                              Unassigned
                            </span>
                          )}
                          {cleanSection && (
                            <span className={styles.subMeta}>{cleanSection}</span>
                          )}
                        </div>
                      </td>

                      <td
                        className={`${styles.td} ${styles.colContact} ${styles.tdNumeric}`}
                        title={hasContact ? r.contact : '—'}
                      >
                        {hasContact ? (
                          <span className={styles.contactVal}>{r.contact}</span>
                        ) : (
                          <span className={styles.mutedText}>—</span>
                        )}
                      </td>

                      <td
                        className={`${styles.td} ${styles.colAddress}`}
                        title={hasAddress ? r.address : '—'}
                      >
                        {hasAddress ? (
                          <span className={styles.addressVal}>{r.address}</span>
                        ) : (
                          <span className={styles.mutedText}>—</span>
                        )}
                      </td>

                      <td className={`${styles.td} ${styles.colStatus}`}>
                        <div className={styles.statusCell}>
                          <span
                            className={`${styles.statusBadge} ${getGraveStatusBadgeClass(r.graveStatus)}`}
                          >
                            <span className={styles.statusDot} />
                            {r.graveStatus}
                          </span>
                          {(!r.birthDate || !r.deathDate) && (
                            <span
                              className={styles.reviewTag}
                              title={
                                !r.birthDate && !r.deathDate
                                  ? 'Missing Birth Date and Date of Death — Edit to complete'
                                  : !r.birthDate
                                    ? 'Missing Birth Date — Edit to complete'
                                    : 'Missing Date of Death — Edit to complete'
                              }
                            >
                              {!r.birthDate && !r.deathDate
                                ? 'Missing Dates'
                                : !r.birthDate
                                  ? 'Missing Birth Date'
                                  : 'Missing Death Date'}
                            </span>
                          )}
                        </div>
                      </td>

                      <td
                        className={`${styles.td} ${styles.colActions} ${styles.tdCenter}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className={styles.actionBtnGroup}>
                          <button
                            type="button"
                            className={styles.rowBtn}
                            onClick={() => openEditModal(r)}
                            title="Edit deceased record"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className={`${styles.rowBtn} ${styles.rowBtnDanger}`}
                            onClick={() =>
                              openArchiveDialog(
                                [r.id],
                                `${r.deceased || 'Incomplete Record'} (${r.ref})`
                              )
                            }
                            title="Archive deceased record"
                          >
                            Archive
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>

          {!loading && displayData.length === 0 && (
            <div className={styles.emptyState}>
              <div className={styles.emptyIcon}>📋</div>
              <h5>No Deceased Records Found</h5>
              <p>
                {hasActiveFilters
                  ? 'No records match your current search or filter settings. Try clearing filters to view all active records.'
                  : 'There are no registered deceased records yet. Add the first deceased record to get started.'}
              </p>
              <div className={styles.emptyActions}>
                {hasActiveFilters && (
                  <button type="button" className={styles.btnOutline} onClick={resetAllFilters}>
                    Reset Search &amp; Filters
                  </button>
                )}
                <button type="button" className={styles.btnGold} onClick={openNewRecord}>
                  + Add Deceased Record
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Pagination Footer */}
        {displayData.length > 0 && (
          <div className={styles.panelFooter}>
            <div className={styles.paginationInfo}>
              <span>
                Showing <strong>{showingStart.toLocaleString()}</strong>–
                <strong>{showingEnd.toLocaleString()}</strong> of{' '}
                <strong>{displayData.length.toLocaleString()}</strong> records
              </span>
              <span className={styles.pageIndicatorBadge}>
                Page {safePage} of {totalPages}
              </span>
            </div>
            <div className={styles.paginationControls}>
              <div className={styles.rowsPerPage}>
                <label htmlFor="deceased-rows-select">Rows:</label>
                <select
                  id="deceased-rows-select"
                  value={rowsPerPage}
                  onChange={(e) => {
                    setRowsPerPage(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className={styles.rowsSelect}
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>
              <div className={styles.pageButtons} role="navigation" aria-label="Pagination">
                <button
                  type="button"
                  className={`${styles.pageBtn} ${styles.pageBtnNav}`}
                  onClick={() => setCurrentPage(1)}
                  disabled={safePage === 1}
                  title="First Page"
                  aria-label="First Page"
                >
                  «
                </button>
                <button
                  type="button"
                  className={`${styles.pageBtn} ${styles.pageBtnNav}`}
                  onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                  disabled={safePage === 1}
                  title="Previous Page"
                  aria-label="Previous Page"
                >
                  ‹
                </button>
                {getPageNumbers().map((pg, idx) =>
                  pg === '...' ? (
                    <span key={`ellipsis-${idx}`} className={styles.pageEllipsis}>
                      …
                    </span>
                  ) : (
                    <button
                      key={`page-${pg}`}
                      type="button"
                      className={`${styles.pageBtn} ${safePage === pg ? styles.pageBtnActive : ''}`}
                      onClick={() => setCurrentPage(pg as number)}
                      aria-current={safePage === pg ? 'page' : undefined}
                    >
                      {pg}
                    </button>
                  )
                )}
                <button
                  type="button"
                  className={`${styles.pageBtn} ${styles.pageBtnNav}`}
                  onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
                  disabled={safePage === totalPages}
                  title="Next Page"
                  aria-label="Next Page"
                >
                  ›
                </button>
                <button
                  type="button"
                  className={`${styles.pageBtn} ${styles.pageBtnNav}`}
                  onClick={() => setCurrentPage(totalPages)}
                  disabled={safePage === totalPages}
                  title="Last Page"
                  aria-label="Last Page"
                >
                  »
                </button>
              </div>
              {totalPages > 5 && (
                <div className={styles.pageJumpWrap}>
                  <label htmlFor="deceased-page-jump">Go to:</label>
                  <select
                    id="deceased-page-jump"
                    className={styles.rowsSelect}
                    value={safePage}
                    onChange={(e) => setCurrentPage(Number(e.target.value))}
                    aria-label="Jump to page"
                  >
                    {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((pageNum) => (
                      <option key={pageNum} value={pageNum}>
                        Page {pageNum}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ================================================================
          RECORD DETAILS MODAL (Opens on Table Row Click)
         ================================================================ */}
      {showDetailModal && detailRecord && (
        <div
          className={styles.modal}
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowDetailModal(false);
          }}
        >
          <div className={`${styles.modalContent} ${styles.modalDetail}`}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>
                  {detailRecord.deceased || 'Missing Deceased Full Name (Incomplete)'}
                </h3>
                <div className={styles.modalHeaderMeta}>
                  <span className={styles.refBadge}>{detailRecord.ref}</span>
                  <span
                    className={`${styles.statusBadge} ${getGraveStatusBadgeClass(detailRecord.graveStatus)}`}
                  >
                    <span className={styles.statusDot} />
                    {detailRecord.graveStatus}
                  </span>
                  {(!detailRecord.birthDate || !detailRecord.deathDate) && (
                    <span className={styles.reviewTag}>
                      {!detailRecord.birthDate && !detailRecord.deathDate
                        ? 'Missing Birth & Death Dates'
                        : !detailRecord.birthDate
                          ? 'Missing Birth Date'
                          : 'Missing Date of Death'}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setShowDetailModal(false)}
                aria-label="Close details modal"
              >
                ×
              </button>
            </div>

            <div className={styles.modalBody}>
              {/* 1. Personal Information */}
              <div className={styles.detailSectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>1</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Personal Information</h4>
                      <p className={styles.sectionDesc}>
                        Identity and vital statistics of the deceased person
                      </p>
                    </div>
                  </div>
                </div>
                <div className={styles.detailGrid}>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Deceased ID</div>
                    <div className={`${styles.detailValue} ${styles.detailValueGold}`}>
                      {detailRecord.ref}
                    </div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Full Name</div>
                    <div className={styles.detailValue}>
                      {detailRecord.deceased ? (
                        detailRecord.deceased
                      ) : (
                        <span className={styles.importMissingName}>
                          Missing Full Name — Edit to complete
                        </span>
                      )}
                    </div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Gender</div>
                    <div className={styles.detailValue}>
                      {detailRecord.gender || 'Not Provided'}
                    </div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Age at Death</div>
                    <div className={styles.detailValue}>
                      {detailRecord.ageAtDeath !== null
                        ? `${detailRecord.ageAtDeath} years`
                        : 'Not Provided'}
                    </div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Date of Birth</div>
                    <div className={styles.detailValue}>
                      {formatDateDisplay(detailRecord.birthDate)}
                    </div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Date of Death</div>
                    <div className={styles.detailValue}>
                      {formatDateDisplay(detailRecord.deathDate)}
                    </div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Civil Status</div>
                    <div className={styles.detailValue}>
                      {detailRecord.civilStatus || 'Not Provided'}
                    </div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Nationality</div>
                    <div className={styles.detailValue}>
                      {detailRecord.nationality || 'Filipino'}
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. Burial Information */}
              <div className={styles.detailSectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>2</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Burial Information</h4>
                      <p className={styles.sectionDesc}>
                        Interment schedule, plot status, and annual rental rate
                      </p>
                    </div>
                  </div>
                </div>
                <div className={styles.detailGrid3}>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Burial Date</div>
                    <div className={styles.detailValue}>
                      {formatDateDisplay(detailRecord.burialDate)}
                    </div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Grave Status</div>
                    <div className={styles.detailValue}>{detailRecord.graveStatus}</div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Annual Rental Rate</div>
                    <div className={styles.detailValue}>
                      ₱{fmtNum(detailRecord.annualRentalRate)} / yr
                    </div>
                  </div>
                </div>
              </div>

              {/* 3. Grave / Lot Location */}
              <div className={styles.detailSectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>3</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Grave / Lot Location</h4>
                      <p className={styles.sectionDesc}>
                        Assigned cemetery section, lot number, and canonical reference
                      </p>
                    </div>
                  </div>
                </div>
                <div className={styles.detailGrid3}>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Cemetery Section</div>
                    <div className={styles.detailValue}>
                      {detailRecord.sectionBlock || 'Unassigned'}
                    </div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Grave / Lot Number</div>
                    <div className={styles.detailValue}>
                      {detailRecord.lotNumber || 'Unassigned'}
                    </div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Full Plot Reference</div>
                    <div className={`${styles.detailValue} ${styles.detailValueGold}`}>
                      {detailRecord.graveLocation}
                    </div>
                  </div>
                </div>
              </div>

              {/* 4. Related Payor */}
              <div className={styles.detailSectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>4</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Related Payor</h4>
                      <p className={styles.sectionDesc}>
                        Connected family contact responsible for rental fees and SMS notifications
                      </p>
                    </div>
                  </div>
                  <span className={styles.mutedText}>
                    {detailRecord.smsCount} SMS log{detailRecord.smsCount === 1 ? '' : 's'}
                  </span>
                </div>
                <div className={styles.detailGrid}>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Payor Name</div>
                    <div className={styles.detailValue}>
                      {detailRecord.payor && detailRecord.payor.toLowerCase() !== 'unassigned' ? (
                        <Link
                          href={`/admin/payment-records?search=${encodeURIComponent(detailRecord.payor)}`}
                          className={styles.detailLink}
                        >
                          {detailRecord.payor}
                        </Link>
                      ) : (
                        <span className={styles.reviewTag}>Unassigned</span>
                      )}
                    </div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Relationship</div>
                    <div className={styles.detailValue}>{detailRecord.relationship}</div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Contact Number</div>
                    <div className={styles.detailValue}>{detailRecord.contact || 'N/A'}</div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Address</div>
                    <div className={styles.detailValue}>{detailRecord.address || '—'}</div>
                  </div>
                </div>
              </div>

              {/* 5. Payment Summary */}
              <div className={styles.detailSectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>5</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Payment Summary</h4>
                      <p className={styles.sectionDesc}>
                        Live financial status synchronized with Payment Records
                      </p>
                    </div>
                  </div>
                  <span
                    className={`${styles.payStatusBadge} ${detailRecord.paymentStatus === 'paid'
                      ? styles.payBadgePaid
                      : detailRecord.paymentStatus === 'partial'
                        ? styles.payBadgePartial
                        : styles.payBadgeUnpaid
                      }`}
                  >
                    {detailRecord.paymentStatus === 'paid'
                      ? 'Paid / Cleared'
                      : detailRecord.paymentStatus === 'partial'
                        ? 'Partially Paid'
                        : 'Unpaid'}
                  </span>
                </div>

                <div className={styles.paymentKpiRow}>
                  <div className={styles.paymentKpiBox}>
                    <div className={styles.detailLabel}>Rental Due Date</div>
                    <div className={styles.paymentKpiVal}>
                      {detailRecord.dueDate ? detailRecord.dueDateDisplay : 'No Due Date'}
                    </div>
                    <div className={styles.dueDetailMeta}>
                      <span className={getDueStatusBadgeClass(detailRecord.dueStatus)}>
                        {detailRecord.dueStatus}
                      </span>
                      {detailRecord.daysRemainingLabel && detailRecord.dueStatus !== 'No Due Date' && (
                        <span className={styles.dueDaysHint}>
                          {detailRecord.daysRemainingLabel}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className={styles.paymentKpiBox}>
                    <div className={styles.detailLabel}>Total Assessment</div>
                    <div className={styles.paymentKpiVal}>
                      ₱{fmtNum(detailRecord.totalAmount)}
                    </div>
                  </div>
                  <div className={styles.paymentKpiBox}>
                    <div className={styles.detailLabel}>Total Paid</div>
                    <div className={`${styles.paymentKpiVal} ${styles.valGreen}`}>
                      ₱{fmtNum(detailRecord.amountPaid)}
                    </div>
                  </div>
                  <div className={styles.paymentKpiBox}>
                    <div className={styles.detailLabel}>Remaining Balance</div>
                    <div
                      className={`${styles.paymentKpiVal} ${detailRecord.balance === 0 ? styles.valGreen : styles.valAmber
                        }`}
                    >
                      {detailRecord.balance === 0 ? 'CLEARED' : `₱${fmtNum(detailRecord.balance)}`}
                    </div>
                  </div>
                </div>

                <div className={styles.progressTrack}>
                  <div
                    className={`${styles.progressFill} ${detailRecord.paymentStatus === 'paid'
                      ? styles.fillPaid
                      : detailRecord.paymentStatus === 'partial'
                        ? styles.fillPartial
                        : styles.fillUnpaid
                      }`}
                    style={{
                      width: `${detailRecord.totalAmount > 0
                        ? Math.min(
                          100,
                          (detailRecord.amountPaid / detailRecord.totalAmount) * 100
                        )
                        : detailRecord.paymentStatus === 'paid'
                          ? 100
                          : 0
                        }%`,
                    }}
                  />
                </div>

                {detailRecord.payments.length > 0 ? (
                  <div className={styles.txList}>
                    {detailRecord.payments.map((p) => (
                      <div key={p.id} className={styles.txItem}>
                        <div className={styles.txLeft}>
                          <span className={styles.txAmount}>
                            ₱{fmtNum(p.amount)} · {p.method}
                          </span>
                          <span className={styles.txMeta}>
                            {p.date ? formatDateDisplay(p.date) : 'Date N/A'}
                            {p.remarks ? ` · ${p.remarks}` : ''}
                          </span>
                        </div>
                        <span className={styles.refBadge}>
                          {p.or ? `OR #${p.or}` : p.ref}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className={styles.mutedText}>
                    No payment transactions recorded yet for this deceased person.
                  </div>
                )}
              </div>
            </div>

            <div className={styles.modalFooter}>
              <div className={styles.footerLinks}>
                <Link
                  href={`/admin/payment-records?search=${encodeURIComponent(detailRecord.deceased)}`}
                  className={styles.btnOutline}
                >
                  Open Payment Records →
                </Link>
                <Link
                  href={`/admin/sms?deceasedId=${encodeURIComponent(detailRecord.id)}`}
                  className={styles.btnOutline}
                >
                  Send SMS Notification →
                </Link>
              </div>
              <div className={styles.modalFooterRight}>
                <button
                  type="button"
                  className={styles.btnDanger}
                  onClick={() =>
                    openArchiveDialog(
                      [detailRecord.id],
                      `${detailRecord.deceased} (${detailRecord.ref})`
                    )
                  }
                >
                  Archive
                </button>
                <button
                  type="button"
                  className={styles.btnOutline}
                  onClick={() => {
                    setShowDetailModal(false);
                    openEditModal(detailRecord);
                  }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className={styles.btnGold}
                  onClick={() => setShowDetailModal(false)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          ADD / EDIT DECEASED FORM MODAL (3 Clean Sections)
         ================================================================ */}
      {showRecordModal && (
        <div
          className={styles.modal}
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSaving) {
              setShowRecordModal(false);
              setErrors({});
              setModalError('');
            }
          }}
        >
          <div className={`${styles.modalContent} ${styles.modalForm}`}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>
                  {formState.id ? 'Edit Deceased Record' : 'Add New Deceased Record'}
                </h3>
                <div className={styles.modalHeaderMeta}>
                  {formState.id && editingOriginal ? (
                    <>
                      <span>Editing:</span>
                      <strong style={{ color: 'var(--admin-text-main)' }}>
                        {editingOriginal.deceased}
                      </strong>
                      <span className={styles.refBadge}>{editingOriginal.ref}</span>
                    </>
                  ) : (
                    <span>
                      Register directly without an inquiry · Automatically links to Payor &amp;
                      Payment Records · <span className={styles.reqStar}>*</span> Required
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                disabled={isSaving}
                onClick={() => {
                  setShowRecordModal(false);
                  setErrors({});
                  setModalError('');
                }}
                aria-label="Close form modal"
              >
                ×
              </button>
            </div>

            {/* 3-Step Guided Wizard Stepper */}
            <div className={styles.wizardStepper} role="tablist" aria-label="Registration Steps">
              {[
                { step: 1 as const, label: 'Personal Info', sub: 'Name, dates & demographics' },
                { step: 2 as const, label: 'Burial Location', sub: 'Section, lot & plot status' },
                { step: 3 as const, label: 'Payor & Fees', sub: 'Responsible payor & rate' },
              ].map((item) => {
                const isActive = formStep === item.step;
                const isDone = formStep > item.step;
                return (
                  <button
                    key={item.step}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`${styles.wizardStepBtn} ${isActive ? styles.wizardStepActive : isDone ? styles.wizardStepDone : ''
                      }`}
                    onClick={() => handleGoToStep(item.step)}
                    disabled={isSaving}
                  >
                    <span className={styles.wizardStepCircle}>{isDone ? '✓' : item.step}</span>
                    <span className={styles.wizardStepMeta}>
                      <span className={styles.wizardStepLabel}>{item.label}</span>
                      <span className={styles.wizardStepSub}>{item.sub}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className={styles.wizardProgressTrack}>
              <div
                className={styles.wizardProgressFill}
                style={{ width: `${(formStep / 3) * 100}%` }}
              />
            </div>

            <div className={styles.modalBody}>
              {modalError && <div className={styles.modalErrorBanner}>{modalError}</div>}

              {formState.id && editingOriginal && (
                <div className={styles.editContextBanner}>
                  <div className={styles.editContextInfo}>
                    <span className={styles.editContextTitle}>
                      Connected Record Sync Active ({editingOriginal.ref})
                    </span>
                    <span className={styles.editContextSub}>
                      Updates to name, grave/lot, burial date, or payor will automatically sync to
                      Payment Records and SMS Notifications without altering past payment history.
                    </span>
                  </div>
                  <span
                    className={`${styles.payStatusBadge} ${editingOriginal.paymentStatus === 'paid'
                      ? styles.payBadgePaid
                      : editingOriginal.paymentStatus === 'partial'
                        ? styles.payBadgePartial
                        : styles.payBadgeUnpaid
                      }`}
                  >
                    {editingOriginal.payments.length} payment
                    {editingOriginal.payments.length === 1 ? '' : 's'} logged
                  </span>
                </div>
              )}

              {/* Step 1: Personal Information */}
              {formStep === 1 && (
                <div className={styles.formSectionCard}>
                  <div className={styles.sectionHeader}>
                    <div className={styles.sectionHeaderLeft}>
                      <span className={styles.sectionNum}>1</span>
                      <div>
                        <h4 className={styles.sectionTitle}>Personal Information</h4>
                        <p className={styles.sectionDesc}>
                          Deceased person&apos;s legal name, vital dates, age, and demographics
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className={styles.formGrid2}>
                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="field-deceased-name">
                        <span>
                          Full Name<span className={styles.reqStar}>*</span>
                        </span>
                      </label>
                      <input
                        id="field-deceased-name"
                        type="text"
                        className={`${styles.formControl} ${errors.deceased ? styles.inputInvalid : ''}`}
                        value={formState.deceased}
                        onChange={(e) => handleFieldChange('deceased', e.target.value)}
                        placeholder="e.g. Dela Cruz, Juan Santos"
                      />
                      {errors.deceased && <span className={styles.fieldError}>{errors.deceased}</span>}
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="field-gender">
                        <span>Gender</span>
                      </label>
                      <select
                        id="field-gender"
                        className={styles.formControl}
                        value={formState.gender}
                        onChange={(e) => handleFieldChange('gender', e.target.value)}
                      >
                        <option value="Male">Male</option>
                        <option value="Female">Female</option>
                        <option value="Unknown">Unknown</option>
                      </select>
                    </div>
                  </div>

                  <div className={styles.formGrid3}>
                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="field-dob">
                        <span>Date of Birth</span>
                      </label>
                      <input
                        id="field-dob"
                        type="date"
                        className={`${styles.formControl} ${errors.birthDate ? styles.inputInvalid : ''}`}
                        value={formState.birthDate}
                        onChange={(e) => handleFieldChange('birthDate', e.target.value)}
                      />
                      {errors.birthDate && (
                        <span className={styles.fieldError}>{errors.birthDate}</span>
                      )}
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="field-dod">
                        <span>
                          Date of Death
                          {!formState.id && <span className={styles.reqStar}>*</span>}
                        </span>
                      </label>
                      <input
                        id="field-dod"
                        type="date"
                        className={`${styles.formControl} ${errors.deathDate ? styles.inputInvalid : ''}`}
                        value={formState.deathDate}
                        onChange={(e) => handleFieldChange('deathDate', e.target.value)}
                      />
                      {errors.deathDate && (
                        <span className={styles.fieldError}>{errors.deathDate}</span>
                      )}
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="field-age">
                        <span>Age at Death</span>
                        {autoAgeFromDates !== null && (
                          <span className={styles.fieldHint}>Auto</span>
                        )}
                      </label>
                      <input
                        id="field-age"
                        type="number"
                        min={0}
                        max={130}
                        className={`${styles.formControl} ${errors.ageAtDeath ? styles.inputInvalid : ''}`}
                        value={formState.ageAtDeath}
                        onChange={(e) => handleFieldChange('ageAtDeath', e.target.value)}
                        placeholder="Auto from DOB & DOD"
                      />
                      {errors.ageAtDeath && (
                        <span className={styles.fieldError}>{errors.ageAtDeath}</span>
                      )}
                    </div>
                  </div>

                  <div className={styles.formGrid2}>
                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="field-civil-status">
                        <span>Civil Status</span>
                      </label>
                      <select
                        id="field-civil-status"
                        className={styles.formControl}
                        value={formState.civilStatus}
                        onChange={(e) => handleFieldChange('civilStatus', e.target.value)}
                      >
                        <option value="">Not Specified</option>
                        <option value="Single">Single</option>
                        <option value="Married">Married</option>
                        <option value="Widowed">Widowed</option>
                        <option value="Separated">Separated</option>
                      </select>
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="field-nationality">
                        <span>Nationality</span>
                      </label>
                      <input
                        id="field-nationality"
                        type="text"
                        className={styles.formControl}
                        value={formState.nationality}
                        onChange={(e) => handleFieldChange('nationality', e.target.value)}
                        placeholder="Filipino"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Step 2: Burial Information */}
              {formStep === 2 && (
                <div className={styles.formSectionCard}>
                  <div className={styles.sectionHeader}>
                    <div className={styles.sectionHeaderLeft}>
                      <span className={styles.sectionNum}>2</span>
                      <div>
                        <h4 className={styles.sectionTitle}>Burial Information</h4>
                        <p className={styles.sectionDesc}>
                          Interment date, cemetery section, grave/lot assignment, and plot status
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className={styles.formGrid2}>
                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="field-burial-date">
                        <span>Burial Date</span>
                      </label>
                      <input
                        id="field-burial-date"
                        type="date"
                        className={`${styles.formControl} ${errors.burialDate ? styles.inputInvalid : ''}`}
                        value={formState.burialDate}
                        onChange={(e) => handleFieldChange('burialDate', e.target.value)}
                      />
                      {errors.burialDate && (
                        <span className={styles.fieldError}>{errors.burialDate}</span>
                      )}
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="field-grave-status">
                        <span>Grave Status</span>
                      </label>
                      <select
                        id="field-grave-status"
                        className={styles.formControl}
                        value={formState.graveStatus}
                        onChange={(e) => handleFieldChange('graveStatus', e.target.value)}
                      >
                        {GRAVE_STATUSES.map((gs) => (
                          <option key={gs} value={gs}>
                            {gs}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className={styles.formGrid2}>
                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="field-section-block">
                        <span>
                          Cemetery Section<span className={styles.reqStar}>*</span>
                        </span>
                      </label>
                      <select
                        id="field-section-block"
                        className={`${styles.formControl} ${errors.sectionBlock ? styles.inputInvalid : ''}`}
                        value={formState.sectionBlock}
                        onChange={(e) => handleFieldChange('sectionBlock', e.target.value)}
                      >
                        <option value="">Select Cemetery Section</option>
                        {KNOWN_SECTIONS.map((sec) => (
                          <option key={sec} value={sec}>
                            {sec}
                          </option>
                        ))}
                        {formState.id &&
                          formState.sectionBlock &&
                          !isValidCemeterySection(formState.sectionBlock) && (
                            <option value={formState.sectionBlock}>
                              {formState.sectionBlock} (Current Legacy Section)
                            </option>
                          )}
                      </select>
                      {errors.sectionBlock && (
                        <span className={styles.fieldError}>{errors.sectionBlock}</span>
                      )}
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="field-lot-number">
                        <span>
                          Grave / Lot Number<span className={styles.reqStar}>*</span>
                        </span>
                      </label>
                      <input
                        id="field-lot-number"
                        type="text"
                        className={`${styles.formControl} ${errors.lotNumber ? styles.inputInvalid : ''}`}
                        value={formState.lotNumber}
                        onChange={(e) => handleFieldChange('lotNumber', e.target.value)}
                        placeholder="e.g. Plot 15, Lot 4"
                      />
                      {errors.lotNumber && (
                        <span className={styles.fieldError}>{errors.lotNumber}</span>
                      )}
                    </div>
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="field-ref-id">
                      <span>
                        Deceased ID{' '}
                        <span className={styles.fieldHint}>
                          ({formState.id ? 'Unique identifier' : 'Auto-generated if left blank'})
                        </span>
                      </span>
                      {formState.id && (
                        <button
                          type="button"
                          className={styles.fieldInlineAction}
                          onClick={() => setUnlockRefId((prev) => !prev)}
                        >
                          {unlockRefId ? 'Lock ID' : 'Unlock to edit ID'}
                        </button>
                      )}
                    </label>
                    <input
                      id="field-ref-id"
                      type="text"
                      className={`${styles.formControl} ${errors.ref ? styles.inputInvalid : ''}`}
                      value={formState.ref}
                      onChange={(e) => handleFieldChange('ref', e.target.value)}
                      disabled={Boolean(formState.id) && !unlockRefId}
                      placeholder="e.g. DEC-20261127-1042"
                    />
                    {errors.ref && <span className={styles.fieldError}>{errors.ref}</span>}
                  </div>
                </div>
              )}

              {/* Step 3: Additional Information & Connected Records */}
              {formStep === 3 && (
                <div className={styles.formSectionCard}>
                  <div className={styles.sectionHeader}>
                    <div className={styles.sectionHeaderLeft}>
                      <span className={styles.sectionNum}>3</span>
                      <div>
                        <h4 className={styles.sectionTitle}>Additional Information</h4>
                        <p className={styles.sectionDesc}>
                          Responsible payor link, assessment fee setup, and burial remarks
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Responsible Payor Assignment */}
                  <div className={styles.formGroup}>
                    <span className={styles.subBlockTitle}>Responsible Payor</span>
                    <div className={styles.modeSegment}>
                      <button
                        type="button"
                        className={`${styles.modeBtn} ${payorSelectMode === 'existing' ? styles.modeBtnActive : ''
                          }`}
                        onClick={() => {
                          setPayorSelectMode('existing');
                          if (errors.payor) {
                            setErrors((prev) => {
                              const next = { ...prev };
                              delete next.payor;
                              return next;
                            });
                          }
                        }}
                      >
                        Select Existing Payor
                      </button>
                      <button
                        type="button"
                        className={`${styles.modeBtn} ${payorSelectMode === 'new' ? styles.modeBtnActive : ''
                          }`}
                        onClick={() => {
                          setPayorSelectMode('new');
                          setFormState((p) => ({
                            ...p,
                            payor: '',
                            payorId: '',
                            contact: '',
                            address: 'Jasaan, Misamis Oriental',
                          }));
                        }}
                      >
                        New Payor Account
                      </button>
                      <button
                        type="button"
                        className={`${styles.modeBtn} ${payorSelectMode === 'unassigned' ? styles.modeBtnWarnActive : ''
                          }`}
                        onClick={() => {
                          setPayorSelectMode('unassigned');
                          setFormState((p) => ({
                            ...p,
                            payor: 'Unassigned',
                            payorId: '',
                            contact: 'N/A',
                            address: 'Jasaan, Misamis Oriental',
                          }));
                        }}
                      >
                        Unassigned
                      </button>
                    </div>
                  </div>

                  {payorSelectMode === 'existing' && (
                    <div className={styles.formGrid2}>
                      <div className={styles.formGroup}>
                        <label className={styles.fieldLabel} htmlFor="field-existing-payor">
                          <span>
                            Registered Payor<span className={styles.reqStar}>*</span>
                          </span>
                        </label>
                        <select
                          id="field-existing-payor"
                          className={`${styles.formControl} ${errors.payor ? styles.inputInvalid : ''}`}
                          value={formState.payorId}
                          onChange={(e) => {
                            const selId = e.target.value;
                            const found = existingPayors.find((p) => p.id === selId);
                            if (found) {
                              setFormState((prev) => ({
                                ...prev,
                                payorId: found.id,
                                payor: found.name,
                                contact: found.contactNo || prev.contact,
                                address: found.address || prev.address,
                              }));
                              if (errors.payor) {
                                setErrors((prev) => {
                                  const next = { ...prev };
                                  delete next.payor;
                                  return next;
                                });
                              }
                            } else {
                              setFormState((prev) => ({ ...prev, payorId: '', payor: '' }));
                            }
                          }}
                        >
                          <option value="">
                            -- Select from {existingPayors.length} registered payors --
                          </option>
                          {existingPayors.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({p.deceasedCount} linked · {p.contactNo || 'No contact'})
                            </option>
                          ))}
                        </select>
                        {errors.payor && <span className={styles.fieldError}>{errors.payor}</span>}
                      </div>

                      <div className={styles.formGroup}>
                        <label className={styles.fieldLabel} htmlFor="field-relationship-existing">
                          <span>Relationship to Deceased</span>
                        </label>
                        <input
                          id="field-relationship-existing"
                          type="text"
                          className={styles.formControl}
                          value={formState.relationship}
                          onChange={(e) => handleFieldChange('relationship', e.target.value)}
                          placeholder="e.g. Spouse, Child, Parent, Sibling"
                        />
                      </div>
                    </div>
                  )}

                  {payorSelectMode === 'new' && (
                    <>
                      <div className={styles.formGrid2}>
                        <div className={styles.formGroup}>
                          <label className={styles.fieldLabel} htmlFor="field-new-payor-name">
                            <span>
                              New Payor Full Name<span className={styles.reqStar}>*</span>
                            </span>
                          </label>
                          <input
                            id="field-new-payor-name"
                            type="text"
                            className={`${styles.formControl} ${errors.payor ? styles.inputInvalid : ''}`}
                            value={formState.payor}
                            onChange={(e) => handleFieldChange('payor', e.target.value)}
                            placeholder="e.g. Dela Cruz, Maria"
                          />
                          {errors.payor && <span className={styles.fieldError}>{errors.payor}</span>}
                        </div>

                        <div className={styles.formGroup}>
                          <label className={styles.fieldLabel} htmlFor="field-relationship-new">
                            <span>Relationship to Deceased</span>
                          </label>
                          <input
                            id="field-relationship-new"
                            type="text"
                            className={styles.formControl}
                            value={formState.relationship}
                            onChange={(e) => handleFieldChange('relationship', e.target.value)}
                            placeholder="e.g. Spouse, Child, Relative"
                          />
                        </div>
                      </div>

                      <div className={styles.formGrid2}>
                        <div className={styles.formGroup}>
                          <label className={styles.fieldLabel} htmlFor="field-payor-contact">
                            <span>Contact Number</span>
                          </label>
                          <input
                            id="field-payor-contact"
                            type="tel"
                            className={`${styles.formControl} ${errors.contact ? styles.inputInvalid : ''}`}
                            value={formState.contact}
                            onChange={(e) => handleFieldChange('contact', e.target.value)}
                            placeholder="09XX XXX XXXX"
                          />
                          {errors.contact && (
                            <span className={styles.fieldError}>{errors.contact}</span>
                          )}
                        </div>

                        <div className={styles.formGroup}>
                          <label className={styles.fieldLabel} htmlFor="field-payor-address">
                            <span>Address</span>
                          </label>
                          <input
                            id="field-payor-address"
                            type="text"
                            className={styles.formControl}
                            value={formState.address}
                            onChange={(e) => handleFieldChange('address', e.target.value)}
                            placeholder="Barangay, Jasaan, Misamis Oriental"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  {/* Assessment & Payment Setup */}
                  <div className={styles.subBlock}>
                    <span className={styles.subBlockTitle}>Assessment &amp; Rental Fee Setup</span>
                    <div className={styles.formGrid3}>
                      <div className={styles.formGroup}>
                        <label className={styles.fieldLabel} htmlFor="field-annual-rate">
                          <span>Annual Rental Rate (₱/yr)</span>
                        </label>
                        <input
                          id="field-annual-rate"
                          type="number"
                          min={0}
                          step="1"
                          className={`${styles.formControl} ${errors.annualRentalRate ? styles.inputInvalid : ''}`}
                          value={formState.annualRentalRate}
                          onChange={(e) => handleFieldChange('annualRentalRate', e.target.value)}
                          placeholder="500"
                        />
                        {errors.annualRentalRate && (
                          <span className={styles.fieldError}>{errors.annualRentalRate}</span>
                        )}
                      </div>

                      <div className={styles.formGroup}>
                        <label className={styles.fieldLabel} htmlFor="field-total-due">
                          <span>Total Assessment (₱)</span>
                        </label>
                        <input
                          id="field-total-due"
                          type="number"
                          min={0}
                          step="0.01"
                          className={`${styles.formControl} ${errors.totalAmount ? styles.inputInvalid : ''}`}
                          value={formState.totalAmount}
                          onChange={(e) => handleFieldChange('totalAmount', e.target.value)}
                          placeholder="500"
                        />
                        {errors.totalAmount && (
                          <span className={styles.fieldError}>{errors.totalAmount}</span>
                        )}
                      </div>

                      <div className={styles.formGroup}>
                        <label className={styles.fieldLabel} htmlFor="field-initial-paid">
                          <span>{formState.id ? 'Recorded Paid Amount (₱)' : 'Initial Payment (₱)'}</span>
                        </label>
                        <input
                          id="field-initial-paid"
                          type="number"
                          min={0}
                          step="0.01"
                          className={`${styles.formControl} ${errors.amountPaid ? styles.inputInvalid : ''}`}
                          value={formState.amountPaid}
                          onChange={(e) => handleFieldChange('amountPaid', e.target.value)}
                          disabled={Boolean(formState.id)}
                        />
                        {errors.amountPaid && (
                          <span className={styles.fieldError}>{errors.amountPaid}</span>
                        )}
                      </div>
                    </div>

                    {(() => {
                      const assessmentOnly = Math.max(0, parseFloat(formState.totalAmount) || 0);
                      const initialPay = Math.max(0, parseFloat(formState.amountPaid) || 0);
                      const remainingBal = Math.max(0, assessmentOnly - initialPay);
                      return (
                        <div className={styles.assessmentSummaryBox}>
                          <div className={styles.assessmentMetric}>
                            <span className={styles.assessmentMetricLabel}>Total Assessment</span>
                            <span className={styles.assessmentMetricValue}>
                              ₱{fmtNum(assessmentOnly)}
                            </span>
                            <span className={styles.assessmentMetricHint}>
                              Cemetery fees only (excludes payment)
                            </span>
                          </div>
                          <div className={styles.assessmentMetric}>
                            <span className={styles.assessmentMetricLabel}>
                              {formState.id ? 'Total Paid' : 'Initial Payment'}
                            </span>
                            <span
                              className={`${styles.assessmentMetricValue} ${styles.assessmentMetricGreen}`}
                            >
                              ₱{fmtNum(initialPay)}
                            </span>
                            <span className={styles.assessmentMetricHint}>
                              Recorded separately
                            </span>
                          </div>
                          <div className={styles.assessmentMetric}>
                            <span className={styles.assessmentMetricLabel}>Remaining Balance</span>
                            <span
                              className={`${styles.assessmentMetricValue} ${
                                remainingBal === 0
                                  ? styles.assessmentMetricGreen
                                  : styles.assessmentMetricAmber
                              }`}
                            >
                              {remainingBal === 0 ? '₱0.00 (Paid)' : `₱${fmtNum(remainingBal)}`}
                            </span>
                            <span className={styles.assessmentMetricHint}>
                              Assessment minus payment
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                    {formState.id && (
                      <div className={styles.infoNotice}>
                        Paid amounts are locked here to protect transaction integrity. Record new
                        payments or adjustments in the <strong>Payment Records</strong> module.
                      </div>
                    )}
                  </div>

                  {/* Notes / Remarks */}
                  <div className={styles.subBlock}>
                    <div className={styles.formGroup}>
                      <label className={styles.fieldLabel} htmlFor="field-additional-info">
                        <span>Burial Notes / Additional Information</span>
                      </label>
                      <textarea
                        id="field-additional-info"
                        rows={2}
                        className={styles.formControl}
                        value={formState.additionalInfo}
                        onChange={(e) => handleFieldChange('additionalInfo', e.target.value)}
                        placeholder="Optional plot landmarks, permit numbers, transfer notes, or burial remarks..."
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className={styles.modalFooter}>
              <div className={styles.wizardFooterLeft}>
                <span className={styles.wizardStepCounter}>Step {formStep} of 3</span>
                {formState.id && editingOriginal && (
                  <button
                    type="button"
                    className={styles.btnDanger}
                    disabled={isSaving}
                    onClick={() => {
                      setShowRecordModal(false);
                      openArchiveDialog(
                        [editingOriginal.id],
                        `${editingOriginal.deceased} (${editingOriginal.ref})`
                      );
                    }}
                  >
                    Archive Record
                  </button>
                )}
              </div>

              <div className={styles.modalFooterRight}>
                {formStep === 1 ? (
                  <button
                    type="button"
                    className={styles.btnOutline}
                    disabled={isSaving}
                    onClick={() => {
                      setShowRecordModal(false);
                      setErrors({});
                      setModalError('');
                    }}
                  >
                    Cancel
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.btnOutline}
                    disabled={isSaving}
                    onClick={() => {
                      setModalError('');
                      setFormStep((prev) => (prev === 3 ? 2 : 1));
                    }}
                  >
                    ← Back
                  </button>
                )}

                {formStep < 3 ? (
                  <button
                    type="button"
                    className={styles.btnGold}
                    disabled={isSaving}
                    onClick={handleNextStep}
                  >
                    {formStep === 1 ? 'Next: Burial Location →' : 'Next: Payor & Fees →'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.btnGold}
                    disabled={isSaving}
                    onClick={saveRecord}
                  >
                    {isSaving
                      ? 'Saving…'
                      : formState.id
                        ? 'Save Changes'
                        : 'Add Deceased Record'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          ARCHIVE CONFIRMATION MODAL
         ================================================================ */}
      {showArchiveModal && (
        <div
          className={styles.modal}
          onClick={(e) => {
            if (e.target === e.currentTarget && !archiveLoading) setShowArchiveModal(false);
          }}
        >
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Archive Deceased Record</h3>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                disabled={archiveLoading}
                onClick={() => setShowArchiveModal(false)}
                aria-label="Close archive confirmation"
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              <p className={styles.archiveLead}>
                You are about to archive <strong>{archiveTargetLabel}</strong>. Archived records can
                be restored anytime from the <strong>Archive</strong> module without losing
                connected payment or SMS history.
              </p>
              <div className={styles.formGroup}>
                <label className={styles.fieldLabel} htmlFor="archive-reason-input">
                  <span>Reason for Archiving (Optional)</span>
                </label>
                <input
                  id="archive-reason-input"
                  type="text"
                  className={styles.formControl}
                  value={archiveReason}
                  onChange={(e) => setArchiveReason(e.target.value)}
                  placeholder="e.g. Exhumed, transferred to another cemetery, duplicate..."
                  autoFocus
                />
              </div>
            </div>
            <div className={styles.modalFooter}>
              <div className={styles.modalFooterRight}>
                <button
                  type="button"
                  className={styles.btnOutline}
                  onClick={() => setShowArchiveModal(false)}
                  disabled={archiveLoading}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.btnDanger}
                  onClick={executeArchive}
                  disabled={archiveLoading}
                >
                  {archiveLoading ? 'Archiving…' : 'Confirm Archive'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Dynamic Import Preview & Column Mapping Modal */}
      {importParsedFile && (
        <DeceasedImportModal
          parsedFile={importParsedFile}
          onClose={() => setImportParsedFile(null)}
          onImportComplete={handleImportComplete}
          onReviewIncomplete={() => {
            setImportParsedFile(null);
            resetAllFilters();
            setQuickFilter('incompleteDates');
            setCurrentPage(1);
          }}
        />
      )}

      {/* Grave Mapping-Style Loading Screen When Saving / Creating Record */}
      {isSaving && (
        <div
          className={styles.saveLoaderOverlay}
          role="status"
          aria-live="polite"
          aria-label={formState.id ? 'Saving deceased record changes' : 'Creating new deceased record'}
        >
          <div className={styles.saveLoaderCard}>
            <span className={styles.saveLoaderSpinner} aria-hidden="true" />
            <div>
              <strong>
                {formState.id ? 'Saving deceased record' : 'Adding deceased record'}
              </strong>
              <span>
                {formState.id
                  ? 'Updating registry and connected modules…'
                  : 'Saving record to database and syncing payor details…'}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
