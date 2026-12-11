'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import styles from './page.module.css';
import {
  sendSmsNotification,
  getSmsPayorTableData,
  getSmsInquiryContextById,
  getSmsHistory,
  getSmsStats,
  deleteSmsLog,
  syncSmsDeliveryStatus,
  type SmsPayorTableRow,
  type SmsPayorDeceasedDetail,
  type SmsInquiryContext,
} from '../../../actions/sms';
import {
  normalizePhilippineNumber,
  isValidPhilippineNumber,
  calculateSmsSegments,
  classifySmsCreditBalance,
  getSmsDeliveryStatusInfo,
  buildRentalReminderSms,
  buildCombinedRentalReminderSms,
  buildPaymentConfirmationSms,
  buildInquiryStatusSms,
  buildGeneralApprovedSms,
  DEFAULT_SMS_LOW_CREDIT_THRESHOLD,
  SMS_STATUS_SKIPPED_DISABLED,
  SMS_STATUS_SKIPPED_INSUFFICIENT_CREDITS,
  type SmsCreditLevel,
} from '../../../../lib/sms-utils';
import {
  getAdminClientCache,
  setAdminClientCache,
  invalidateAdminClientCache,
} from '../../../../lib/admin-client-cache';
import { useDebouncedValue } from '../../../../lib/use-debounced-value';

type ActiveView = 'payors' | 'compose' | 'history';
type FilterMode = 'all' | 'paid' | 'partial' | 'unpaid' | 'sms_sent' | 'sms_not_sent';
type SortField = 'payorName' | 'balance' | 'unpaidYears' | 'deceasedCount' | 'smsDate';
type ComposeMode = 'payor' | 'inquiry' | 'manual';
type TemplateKey =
  | 'PAYMENT_REMINDER'
  | 'PAYMENT_RECEIVED'
  | 'INQUIRY_UPDATE'
  | 'GENERAL_APPROVED'
  | 'CUSTOM';

interface SmsLogItem {
  id: string;
  recipient: string;
  recipientName?: string | null;
  message: string;
  semaphoreId?: string | null;
  status: string;
  type?: string | null;
  senderName?: string | null;
  sentBy?: string | null;
  errorMessage?: string | null;
  createdAt: string | Date;
  deceasedRecord?: { id: string; REF_NO: string; NAME_OF_DECEASED: string; graveLocation?: string | null } | null;
  payor?: { id: string; name: string } | null;
  paymentRecord?: { id: string; REF_NO: string; OR_NO?: string | null; PAID: number } | null;
  inquiry?: { id: number; APP_ID: string; STATUS: string; DECEASED?: string | null } | null;
}

function fmtMoney(n: number) {
  return (parseFloat(n as any) || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtPhoneDisplay(raw: string) {
  const norm = normalizePhilippineNumber(raw);
  if (/^09\d{9}$/.test(norm)) {
    return `${norm.slice(0, 4)} ${norm.slice(4, 7)} ${norm.slice(7)}`;
  }
  return raw;
}

function fmtDateTime(iso: string | Date | null | undefined) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-PH', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '—';
  }
}

function fmtDateTimeWithSeconds(iso: string | Date | null | undefined) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-PH', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  } catch {
    return '—';
  }
}

function fmtSmsTypeLabel(type?: string | null) {
  if (!type) return 'Custom';
  switch (type.toUpperCase()) {
    case 'PAYMENT_REMINDER':
      return 'Rental Reminder';
    case 'PAYMENT_RECEIVED':
      return 'Payment Confirmation';
    case 'INQUIRY_APPROVED':
      return 'Inquiry Approved';
    case 'INQUIRY_REJECTED':
      return 'Inquiry Rejected';
    case 'INQUIRY_UPDATE':
      return 'Inquiry Update';
    case 'GENERAL_APPROVED':
      return 'General Approved';
    case 'BURIAL_RECORDED':
      return 'Burial Recorded';
    case 'BULK':
      return 'Bulk SMS';
    default:
      return type.replace(/_/g, ' ');
  }
}

export default function SMSNotificationsPage() {
  const [activeView, setActiveView] = useState<ActiveView>('payors');

  // Connected Database Records (with instant client SWR cache)
  const cachedSmsTable = getAdminClientCache<{
    payorRows: SmsPayorTableRow[];
    inquiryContexts: SmsInquiryContext[];
    unassignedDeceasedCount: number;
  }>('sms:payors', 45_000);
  const [payorRows, setPayorRows] = useState<SmsPayorTableRow[]>(cachedSmsTable?.data.payorRows ?? []);
  const [inquiryContexts, setInquiryContexts] = useState<SmsInquiryContext[]>(
    cachedSmsTable?.data.inquiryContexts ?? []
  );
  const [unassignedCount, setUnassignedCount] = useState(
    cachedSmsTable?.data.unassignedDeceasedCount ?? 0
  );
  const [loading, setLoading] = useState(!cachedSmsTable);

  // Stats & Global SMS Control + Semaphore Credit Balance
  const cachedStats = getAdminClientCache<{
    total: number;
    delivered: number;
    queued: number;
    failed: number;
    skippedDisabled: number;
    skippedInsufficient: number;
    skipped: number;
    todayCount: number;
  }>('sms:stats', 45_000);
  const [stats, setStats] = useState(
    cachedStats?.data ?? {
      total: 0,
      delivered: 0,
      queued: 0,
      failed: 0,
      skippedDisabled: 0,
      skippedInsufficient: 0,
      skipped: 0,
      todayCount: 0,
    }
  );

  const [smsConfig, setSmsConfig] = useState<{
    loading: boolean;
    saving: boolean;
    smsEnabled: boolean;
    lowCreditThreshold: number;
    updatedAt: string | null;
    error?: string | null;
  }>({
    loading: true,
    saving: false,
    smsEnabled: true,
    lowCreditThreshold: DEFAULT_SMS_LOW_CREDIT_THRESHOLD,
    updatedAt: null,
    error: null,
  });

  const [thresholdDraft, setThresholdDraft] = useState<string>(
    String(DEFAULT_SMS_LOW_CREDIT_THRESHOLD)
  );
  const [savingThreshold, setSavingThreshold] = useState(false);
  const [toggleConfirmTarget, setToggleConfirmTarget] = useState<boolean | null>(null);

  const [creditInfo, setCreditInfo] = useState<{
    loading: boolean;
    configured: boolean;
    creditBalance: number | null;
    creditLevel: SmsCreditLevel;
    creditLabel: string;
    creditDescription: string;
    accountName?: string | null;
    accountStatus?: string | null;
    senderName?: string;
    senderNameWarning?: string | null;
    retrievedAt: string | null;
    error?: string | null;
  }>({
    loading: true,
    configured: true,
    creditBalance: null,
    creditLevel: 'unavailable',
    creditLabel: 'Checking…',
    creditDescription: 'Retrieving live account balance from Semaphore…',
    retrievedAt: null,
    error: null,
  });

  // Payor Table Controls
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebouncedValue(searchQuery, 180);
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [sortField, setSortField] = useState<SortField>('payorName');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [expandedPayorIds, setExpandedPayorIds] = useState<Set<string>>(new Set());

  // Alert Feedback
  const [alertFeedback, setAlertFeedback] = useState<{
    type: 'success' | 'error' | 'warning';
    title: string;
    message: string;
    messageId?: string;
  } | null>(null);

  // ── Manual / Connected SMS Form State ──
  const [composeMode, setComposeMode] = useState<ComposeMode>('payor');
  const [payorPickerSearch, setPayorPickerSearch] = useState('');
  const debouncedPayorPickerSearch = useDebouncedValue(payorPickerSearch, 150);
  const [selectedPayorId, setSelectedPayorId] = useState<string>('');
  const [selectedTargetKey, setSelectedTargetKey] = useState<string>('combined');
  const [selectedInquiryId, setSelectedInquiryId] = useState<string>('');
  const [templateKey, setTemplateKey] = useState<TemplateKey>('PAYMENT_REMINDER');
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [messageText, setMessageText] = useState('');
  const [formErrors, setFormErrors] = useState<{
    recipientPhone?: string;
    messageText?: string;
  }>({});
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [isSending, setIsSending] = useState(false);

  // Payor Details Modal
  const [detailPayor, setDetailPayor] = useState<SmsPayorTableRow | null>(null);

  useEffect(() => {
    if (!detailPayor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailPayor(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [detailPayor]);

  // SMS History View State
  const [historyLogs, setHistoryLogs] = useState<SmsLogItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTotalPages, setHistoryTotalPages] = useState(1);
  const [historyTotalCount, setHistoryTotalCount] = useState(0);
  const [historySearch, setHistorySearch] = useState('');
  const [historyStatusFilter, setHistoryStatusFilter] = useState('all');
  const [historyTypeFilter, setHistoryTypeFilter] = useState('all');
  const [viewDetailsLog, setViewDetailsLog] = useState<SmsLogItem | null>(null);
  const [syncingLogId, setSyncingLogId] = useState<string | null>(null);

  const deepLinkAppliedRef = useRef(false);

  useEffect(() => {
    loadInitialData();
  }, []);

  useEffect(() => {
    if (activeView === 'history') {
      fetchHistory();
    }
  }, [activeView, historyPage, historyStatusFilter, historyTypeFilter]);

  const loadInitialData = async () => {
    await Promise.all([
      fetchSmsConfig(),
      fetchCreditBalance(),
      fetchPayorTable(),
      fetchStats(),
    ]);
  };

  const fetchStats = async (force = false) => {
    const cached = !force ? getAdminClientCache<typeof stats>('sms:stats', 45_000) : null;
    if (cached && !cached.isStale) {
      setStats(cached.data);
      return;
    }
    const res = await getSmsStats();
    if (res.success && res.stats) {
      const nextStats = {
        total: res.stats.total,
        delivered: res.stats.delivered,
        queued: res.stats.queued,
        failed: res.stats.failed,
        skippedDisabled: (res.stats as any).skippedDisabled ?? 0,
        skippedInsufficient: (res.stats as any).skippedInsufficient ?? 0,
        skipped: (res.stats as any).skipped ?? 0,
        todayCount: res.stats.todayCount,
      };
      setStats(nextStats);
      setAdminClientCache('sms:stats', nextStats);
    }
  };

  const fetchSmsConfig = async () => {
    setSmsConfig((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const res = await fetch('/api/admin/sms/config', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data.success && data.config) {
        setSmsConfig({
          loading: false,
          saving: false,
          smsEnabled: Boolean(data.config.smsEnabled),
          lowCreditThreshold: Number(data.config.lowCreditThreshold) || DEFAULT_SMS_LOW_CREDIT_THRESHOLD,
          updatedAt: data.config.updatedAt || null,
          error: null,
        });
        setThresholdDraft(
          String(Number(data.config.lowCreditThreshold) || DEFAULT_SMS_LOW_CREDIT_THRESHOLD)
        );
      } else {
        setSmsConfig((prev) => ({
          ...prev,
          loading: false,
          error: data.error || 'Could not load SMS configuration.',
        }));
      }
    } catch (e: any) {
      setSmsConfig((prev) => ({
        ...prev,
        loading: false,
        error: e?.message || 'Unable to load SMS configuration.',
      }));
    }
  };

  const fetchCreditBalance = async () => {
    setCreditInfo((prev) => ({ ...prev, loading: true }));
    try {
      const res = await fetch('/api/admin/sms/balance', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data.success && typeof data.creditBalance === 'number') {
        const threshold = Number(data.lowCreditThreshold) || smsConfig.lowCreditThreshold;
        const classified =
          data.creditStatus || classifySmsCreditBalance(data.creditBalance, threshold);
        setCreditInfo({
          loading: false,
          configured: true,
          creditBalance: data.creditBalance,
          creditLevel: classified.level,
          creditLabel: classified.label,
          creditDescription: classified.description,
          accountName: data.accountName || null,
          accountStatus: data.accountStatus || null,
          senderName: data.senderName || undefined,
          senderNameWarning: data.senderNameWarning || null,
          retrievedAt: data.retrievedAt || new Date().toISOString(),
          error: null,
        });
      } else {
        // Never keep an outdated balance displayed as if it were current
        setCreditInfo({
          loading: false,
          configured: data.configured ?? true,
          creditBalance: null,
          creditLevel: 'unavailable',
          creditLabel: data.configured === false ? 'Not Configured' : 'Unavailable',
          creditDescription:
            data.error || 'Could not retrieve live credit balance from Semaphore.',
          accountName: null,
          accountStatus: null,
          senderName: undefined,
          senderNameWarning: null,
          retrievedAt: null,
          error: data.error || 'Unable to retrieve Semaphore credit balance.',
        });
      }
    } catch (e: any) {
      setCreditInfo({
        loading: false,
        configured: true,
        creditBalance: null,
        creditLevel: 'unavailable',
        creditLabel: 'Unavailable',
        creditDescription: e?.message || 'Network error while checking Semaphore balance.',
        accountName: null,
        accountStatus: null,
        senderName: undefined,
        senderNameWarning: null,
        retrievedAt: null,
        error: e?.message || 'Network error reaching Semaphore API.',
      });
    }
  };

  const handleConfirmToggleSms = async () => {
    if (toggleConfirmTarget === null || smsConfig.saving) return;
    const nextEnabled = toggleConfirmTarget;
    setSmsConfig((prev) => ({ ...prev, saving: true, error: null }));

    try {
      const res = await fetch('/api/admin/sms/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ smsEnabled: nextEnabled }),
      });
      const data = await res.json();
      if (res.ok && data.success && data.config) {
        setSmsConfig({
          loading: false,
          saving: false,
          smsEnabled: Boolean(data.config.smsEnabled),
          lowCreditThreshold:
            Number(data.config.lowCreditThreshold) || smsConfig.lowCreditThreshold,
          updatedAt: data.config.updatedAt || new Date().toISOString(),
          error: null,
        });
        setToggleConfirmTarget(null);
        setAlertFeedback({
          type: nextEnabled ? 'success' : 'warning',
          title: nextEnabled ? 'SMS Service Enabled' : 'SMS Service Disabled',
          message:
            data.message ||
            (nextEnabled
              ? 'Outgoing SMS notifications are now active across the system.'
              : 'Outgoing SMS sending is temporarily stopped. Zero Semaphore credits will be consumed while disabled.'),
        });
      } else {
        setSmsConfig((prev) => ({
          ...prev,
          saving: false,
          error: data.error || 'Could not update SMS status.',
        }));
        setToggleConfirmTarget(null);
        setAlertFeedback({
          type: 'error',
          title: 'Could Not Update SMS Status',
          message: data.error || 'Failed to save SMS service toggle.',
        });
      }
    } catch (e: any) {
      setSmsConfig((prev) => ({ ...prev, saving: false }));
      setToggleConfirmTarget(null);
      setAlertFeedback({
        type: 'error',
        title: 'Network Error',
        message: e?.message || 'Could not save SMS toggle setting.',
      });
    }
  };

  const handleSaveThreshold = async () => {
    const parsed = Math.floor(Number(thresholdDraft));
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100000) {
      setAlertFeedback({
        type: 'warning',
        title: 'Invalid Threshold',
        message: 'Enter a whole number between 1 and 100,000 credits.',
      });
      return;
    }

    setSavingThreshold(true);
    try {
      const res = await fetch('/api/admin/sms/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lowCreditThreshold: parsed }),
      });
      const data = await res.json();
      if (res.ok && data.success && data.config) {
        const nextThreshold = Number(data.config.lowCreditThreshold) || parsed;
        setSmsConfig((prev) => ({
          ...prev,
          lowCreditThreshold: nextThreshold,
          updatedAt: data.config.updatedAt || prev.updatedAt,
        }));
        setThresholdDraft(String(nextThreshold));
        // Reclassify current live balance immediately against the new threshold
        setCreditInfo((prev) => {
          if (prev.creditBalance === null) return prev;
          const reclassified = classifySmsCreditBalance(prev.creditBalance, nextThreshold);
          return {
            ...prev,
            creditLevel: reclassified.level,
            creditLabel: reclassified.label,
            creditDescription: reclassified.description,
          };
        });
        setAlertFeedback({
          type: 'success',
          title: 'Warning Threshold Saved',
          message: `Low-credit warning will trigger when Semaphore balance reaches ${nextThreshold} credits or below.`,
        });
      } else {
        setAlertFeedback({
          type: 'error',
          title: 'Threshold Save Failed',
          message: data.error || 'Could not update low-credit threshold.',
        });
      }
    } catch (e: any) {
      setAlertFeedback({
        type: 'error',
        title: 'Network Error',
        message: e?.message || 'Could not save threshold.',
      });
    } finally {
      setSavingThreshold(false);
    }
  };

  const fetchPayorTable = async (force = false) => {
    const cached = !force
      ? getAdminClientCache<{
          payorRows: SmsPayorTableRow[];
          inquiryContexts: SmsInquiryContext[];
          unassignedDeceasedCount: number;
        }>('sms:payors', 45_000)
      : null;
    if (cached) {
      setPayorRows(cached.data.payorRows);
      setInquiryContexts(cached.data.inquiryContexts);
      setUnassignedCount(cached.data.unassignedDeceasedCount);
      setLoading(false);
      if (!cached.isStale) return;
    } else if (payorRows.length === 0) {
      setLoading(true);
    }

    if (force) {
      invalidateAdminClientCache('sms:*');
    }

    try {
      const res = await getSmsPayorTableData();
      if (res.success) {
        setPayorRows(res.payorRows);
        setInquiryContexts(res.inquiryContexts);
        setUnassignedCount(res.unassignedDeceasedCount);
        setAdminClientCache('sms:payors', {
          payorRows: res.payorRows,
          inquiryContexts: res.inquiryContexts,
          unassignedDeceasedCount: res.unassignedDeceasedCount,
        });

        if (detailPayor) {
          const updated = res.payorRows.find((r) => r.payorId === detailPayor.payorId) || null;
          setDetailPayor(updated);
        }

        if (!deepLinkAppliedRef.current && typeof window !== 'undefined') {
          deepLinkAppliedRef.current = true;
          const sp = new URLSearchParams(window.location.search);
          const decId = sp.get('deceasedId');
          const pId = sp.get('payorId');
          const inqId = sp.get('inquiryId');

          if (decId) {
            const match = res.payorRows.find((r) => r.deceasedList.some((d) => d.deceasedId === decId));
            if (match) loadPayorIntoComposer(match, decId);
          } else if (pId) {
            const match = res.payorRows.find((r) => r.payorId === pId);
            if (match) loadPayorIntoComposer(match);
          } else if (inqId) {
            const match = res.inquiryContexts.find((i) => String(i.inquiryId) === inqId);
            if (match) {
              loadInquiryIntoComposer(match);
            } else {
              const numericId = Number(inqId);
              if (Number.isFinite(numericId)) {
                const singleRes = await getSmsInquiryContextById(numericId);
                if (singleRes.success && singleRes.inquiry) {
                  setInquiryContexts((prev) =>
                    prev.some((i) => i.inquiryId === singleRes.inquiry!.inquiryId)
                      ? prev
                      : [singleRes.inquiry!, ...prev]
                  );
                  loadInquiryIntoComposer(singleRes.inquiry);
                }
              }
            }
          }
        }
      }
    } catch (e) {
      console.error('Failed to load SMS payor table:', e);
    } finally {
      setLoading(false);
    }
  };

  const fetchHistory = async () => {
    setHistoryLoading(true);
    try {
      const res = await getSmsHistory({
        page: historyPage,
        limit: 10,
        search: historySearch,
        status: historyStatusFilter,
        type: historyTypeFilter,
      });
      if (res.success && res.records) {
        setHistoryLogs(res.records as SmsLogItem[]);
        setHistoryTotalPages(res.pagination?.totalPages || 1);
        setHistoryTotalCount(res.pagination?.total || 0);
      }
    } finally {
      setHistoryLoading(false);
    }
  };

  const selectedPayorObj = useMemo(
    () => payorRows.find((r) => r.payorId === selectedPayorId) || null,
    [payorRows, selectedPayorId]
  );

  const selectedInquiryObj = useMemo(
    () => inquiryContexts.find((i) => String(i.inquiryId) === selectedInquiryId) || null,
    [inquiryContexts, selectedInquiryId]
  );

  const generateMessageForPayor = (
    payor: SmsPayorTableRow,
    targetKey: string,
    tpl: TemplateKey,
    inquiries: SmsInquiryContext[],
    inqIdStr?: string
  ): string => {
    const unpaidList = payor.deceasedList.filter((d) => d.outstandingBalance > 0);
    const singleDeceased: SmsPayorDeceasedDetail | undefined =
      targetKey !== 'combined'
        ? payor.deceasedList.find((d) => d.deceasedId === targetKey)
        : payor.deceasedList[0];

    if (tpl === 'PAYMENT_REMINDER') {
      if (targetKey === 'combined' && payor.deceasedList.length > 1) {
        return buildCombinedRentalReminderSms({
          payorName: payor.payorName,
          items: (unpaidList.length > 0 ? unpaidList : payor.deceasedList).map((d) => ({
            deceasedName: d.deceasedName,
            graveLocation: d.graveLocation,
            outstandingBalance: d.outstandingBalance,
            unpaidYearsCount: d.unpaidYearsCount,
            unpaidYearsRange: d.unpaidYearsRange,
          })),
        });
      }
      if (singleDeceased) {
        return buildRentalReminderSms({
          payorName: payor.payorName,
          deceasedName: singleDeceased.deceasedName,
          graveLocation: singleDeceased.graveLocation,
          outstandingBalance: singleDeceased.outstandingBalance,
          unpaidYearsCount: singleDeceased.unpaidYearsCount,
          unpaidYearsRange: singleDeceased.unpaidYearsRange,
        });
      }
      return `Good day, ${payor.payorName}. Friendly reminder from Jasaan Cemetery Office regarding your cemetery rental account. Please visit the Municipal Office for assistance. Thank you.`;
    }

    if (tpl === 'PAYMENT_RECEIVED') {
      const target = singleDeceased || payor.deceasedList[0];
      const latest = target?.latestPayment;
      return buildPaymentConfirmationSms({
        payorName: payor.payorName,
        deceasedName: target?.deceasedName || 'your cemetery account',
        amountPaid: latest?.amountPaid ?? payor.totalPaid,
        paymentDate: latest?.datePaid || new Date().toISOString().split('T')[0],
        remainingBalance: target ? target.outstandingBalance : payor.totalOutstandingBalance,
        orNo: latest?.orNo || undefined,
      });
    }

    if (tpl === 'INQUIRY_UPDATE') {
      const matchedInq =
        inquiries.find((i) => String(i.inquiryId) === inqIdStr) ||
        inquiries.find(
          (i) =>
            i.applicantName.toLowerCase() === payor.payorName.toLowerCase() ||
            (payor.hasValidPhone && i.normalizedPhone === payor.normalizedPhone)
        );
      if (matchedInq) {
        return buildInquiryStatusSms({
          applicantName: matchedInq.applicantName,
          appId: matchedInq.appId,
          status: matchedInq.status,
          deceasedName: matchedInq.deceasedName,
          scheduleDate: matchedInq.burialDate,
          scheduleTime: matchedInq.time,
          reasonOrNote: matchedInq.remarks,
        });
      }
      return `Good day, ${payor.payorName}. Update from Jasaan Cemetery Office regarding your cemetery inquiry${singleDeceased ? ` for ${singleDeceased.deceasedName}` : ''
        }. Please contact our office for the latest status. Thank you.`;
    }

    if (tpl === 'GENERAL_APPROVED') {
      const target = singleDeceased || payor.deceasedList[0];
      return buildGeneralApprovedSms({
        recipientName: payor.payorName,
        deceasedName: target?.deceasedName,
        graveLocation: target?.graveLocation,
        referenceNo: target?.deceasedRef,
      });
    }

    return '';
  };

  // Load Payor into the structured Manual SMS Form
  const loadPayorIntoComposer = (payor: SmsPayorTableRow, specificDeceasedId?: string) => {
    const unpaidCount = payor.deceasedList.filter((d) => d.outstandingBalance > 0).length;
    const defaultTarget = specificDeceasedId
      ? specificDeceasedId
      : payor.deceasedList.length > 1 && unpaidCount > 1
        ? 'combined'
        : payor.deceasedList[0]?.deceasedId || 'combined';

    const defaultTemplate: TemplateKey =
      payor.totalOutstandingBalance > 0
        ? 'PAYMENT_REMINDER'
        : payor.totalPaid > 0
          ? 'PAYMENT_RECEIVED'
          : 'GENERAL_APPROVED';

    setComposeMode('payor');
    setSelectedPayorId(payor.payorId);
    setSelectedTargetKey(defaultTarget);
    setSelectedInquiryId('');
    setTemplateKey(defaultTemplate);
    setRecipientName(payor.payorName);
    setRecipientPhone(payor.contactNo !== '—' ? payor.contactNo : '');
    setMessageText(generateMessageForPayor(payor, defaultTarget, defaultTemplate, inquiryContexts));
    setFormErrors({});
    setActiveView('compose');
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const loadInquiryIntoComposer = (inq: SmsInquiryContext) => {
    const statusLower = inq.status.toLowerCase();
    const tpl: TemplateKey =
      statusLower === 'accepted' || statusLower === 'confirmed'
        ? 'GENERAL_APPROVED'
        : 'INQUIRY_UPDATE';

    setComposeMode('inquiry');
    setSelectedPayorId('');
    setSelectedInquiryId(String(inq.inquiryId));
    setTemplateKey(tpl);
    setRecipientName(inq.applicantName);
    setRecipientPhone(inq.contactNo !== '—' ? inq.contactNo : '');
    setMessageText(
      buildInquiryStatusSms({
        applicantName: inq.applicantName,
        appId: inq.appId,
        status: statusLower === 'accepted' ? 'Approved' : inq.status,
        deceasedName: inq.deceasedName,
        scheduleDate: inq.burialDate,
        scheduleTime: inq.time,
        reasonOrNote: inq.remarks,
      })
    );
    setFormErrors({});
    setActiveView('compose');
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleComposeModeSwitch = (mode: ComposeMode) => {
    setComposeMode(mode);
    setFormErrors({});
    if (mode === 'manual') {
      setSelectedPayorId('');
      setSelectedInquiryId('');
      setTemplateKey('CUSTOM');
    } else if (mode === 'inquiry') {
      setSelectedPayorId('');
      if (inquiryContexts[0] && !selectedInquiryId) {
        loadInquiryIntoComposer(inquiryContexts[0]);
      }
    }
  };

  const handleTargetChange = (nextKey: string) => {
    setSelectedTargetKey(nextKey);
    if (selectedPayorObj && templateKey !== 'CUSTOM') {
      setMessageText(
        generateMessageForPayor(selectedPayorObj, nextKey, templateKey, inquiryContexts, selectedInquiryId)
      );
      setFormErrors((prev) => ({ ...prev, messageText: undefined }));
    }
  };

  const handleTemplateChange = (nextTpl: TemplateKey) => {
    setTemplateKey(nextTpl);
    if (nextTpl === 'CUSTOM') return;

    if (composeMode === 'payor' && selectedPayorObj) {
      setMessageText(
        generateMessageForPayor(selectedPayorObj, selectedTargetKey, nextTpl, inquiryContexts, selectedInquiryId)
      );
      setFormErrors((prev) => ({ ...prev, messageText: undefined }));
    } else if (composeMode === 'inquiry' && selectedInquiryObj) {
      if (nextTpl === 'GENERAL_APPROVED') {
        setMessageText(
          buildGeneralApprovedSms({
            recipientName: selectedInquiryObj.applicantName,
            deceasedName: selectedInquiryObj.deceasedName,
            graveLocation: selectedInquiryObj.requestedPlot,
            referenceNo: selectedInquiryObj.appId,
          })
        );
      } else {
        setMessageText(
          buildInquiryStatusSms({
            applicantName: selectedInquiryObj.applicantName,
            appId: selectedInquiryObj.appId,
            status:
              selectedInquiryObj.status.toLowerCase() === 'accepted'
                ? 'Approved'
                : selectedInquiryObj.status,
            deceasedName: selectedInquiryObj.deceasedName,
            scheduleDate: selectedInquiryObj.burialDate,
            scheduleTime: selectedInquiryObj.time,
            reasonOrNote: selectedInquiryObj.remarks,
          })
        );
      }
      setFormErrors((prev) => ({ ...prev, messageText: undefined }));
    } else if (composeMode === 'manual') {
      const name = recipientName.trim() || 'Citizen';
      if (nextTpl === 'PAYMENT_REMINDER') {
        setMessageText(
          `Good day, ${name}. Friendly reminder from Jasaan Cemetery Office regarding your cemetery rental balance. Please visit the Municipal Office at your convenience. Thank you.`
        );
      } else if (nextTpl === 'PAYMENT_RECEIVED') {
        setMessageText(
          `Dear ${name}, your cemetery payment has been received and recorded by Jasaan Cemetery Office. Thank you.`
        );
      } else if (nextTpl === 'INQUIRY_UPDATE') {
        setMessageText(
          `Good day, ${name}. Update from Jasaan Cemetery Office regarding your cemetery inquiry. Please contact our office for details. Thank you.`
        );
      } else if (nextTpl === 'GENERAL_APPROVED') {
        setMessageText(
          buildGeneralApprovedSms({ recipientName: name })
        );
      }
    }
  };

  const handleResetComposer = () => {
    setSelectedPayorId('');
    setSelectedInquiryId('');
    setSelectedTargetKey('combined');
    setRecipientName('');
    setRecipientPhone('');
    setMessageText('');
    setTemplateKey('CUSTOM');
    setFormErrors({});
    setAlertFeedback(null);
  };

  // Validate Manual SMS Form inline before confirmation
  const validateComposerForm = () => {
    const nextErrors: { recipientPhone?: string; messageText?: string } = {};
    if (!recipientPhone.trim()) {
      nextErrors.recipientPhone = 'Contact number is required (e.g. 0917 123 4567).';
    } else if (!isValidPhilippineNumber(recipientPhone)) {
      nextErrors.recipientPhone = 'Enter a valid 11-digit Philippine mobile number starting with 09.';
    }

    if (!messageText.trim()) {
      nextErrors.messageText = 'Message content is required before sending.';
    }

    setFormErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleReviewBeforeSend = () => {
    if (!smsConfig.smsEnabled) {
      setAlertFeedback({
        type: 'warning',
        title: 'SMS Sending Disabled',
        message:
          'Outgoing SMS is currently turned OFF. Enable the Global SMS Service toggle above before sending.',
      });
      return;
    }
    if (hasInsufficientCredits) {
      setAlertFeedback({
        type: 'error',
        title: 'Insufficient Semaphore Credits',
        message: `Your Semaphore balance (${creditInfo.creditBalance ?? 0} credits) is insufficient for this ${Math.max(1, segmentInfo.segments)}-segment SMS. Add credits and click Refresh Balance.`,
      });
      return;
    }
    if (!validateComposerForm()) return;
    setShowConfirmModal(true);
  };

  const handleDispatchSms = async () => {
    if (isSending) return;
    setIsSending(true);
    setAlertFeedback(null);

    try {
      const normalized = normalizePhilippineNumber(recipientPhone);
      const targetedDeceased =
        composeMode === 'payor' && selectedPayorObj && selectedTargetKey !== 'combined'
          ? selectedPayorObj.deceasedList.find((d) => d.deceasedId === selectedTargetKey)
          : composeMode === 'payor' && selectedPayorObj && selectedPayorObj.deceasedList.length === 1
            ? selectedPayorObj.deceasedList[0]
            : undefined;

      const res = await sendSmsNotification({
        recipient: normalized,
        recipientName: recipientName.trim() || selectedPayorObj?.payorName || undefined,
        message: messageText.trim(),
        type: templateKey,
        sentBy: 'Admin Superuser',
        payorId: composeMode === 'payor' && selectedPayorObj ? selectedPayorObj.payorId : undefined,
        deceasedRecordId: targetedDeceased?.deceasedId,
        paymentRecordId:
          templateKey === 'PAYMENT_RECEIVED' ? targetedDeceased?.latestPayment?.id : undefined,
        inquiryId: selectedInquiryId ? Number(selectedInquiryId) : undefined,
      });

      setShowConfirmModal(false);

      if (res.success) {
        const statusInfo = getSmsDeliveryStatusInfo(res.status);
        setAlertFeedback({
          type: 'success',
          title: `SMS ${statusInfo.label}`,
          message:
            res.status === 'Sent' || res.status === 'Delivered'
              ? `Sent to ${recipientName.trim() || normalized} (${fmtPhoneDisplay(normalized)}) via ${(res as any).senderName || creditInfo.senderName || 'EternalRest'}.`
              : `Accepted by Semaphore for ${recipientName.trim() || normalized} (${fmtPhoneDisplay(normalized)}) and queued for carrier delivery. Checking live carrier status…`,
          messageId: res.messageId || undefined,
        });

        const logId = (res as any).smsLogId as string | null | undefined;
        if (logId && (res.status === 'Pending' || res.status === 'Queued')) {
          setTimeout(async () => {
            try {
              const syncRes = await syncSmsDeliveryStatus(logId);
              if (syncRes.success && syncRes.status) {
                const syncedInfo = getSmsDeliveryStatusInfo(syncRes.status);
                setAlertFeedback((prev) =>
                  prev && prev.messageId === (res.messageId || undefined)
                    ? {
                      type: syncedInfo.tone === 'failed' ? 'error' : 'success',
                      title: `SMS ${syncedInfo.label}`,
                      message:
                        syncedInfo.tone === 'failed'
                          ? `Carrier delivery failed (${syncRes.status}) for ${fmtPhoneDisplay(normalized)}. Check SMS History for details.`
                          : `Confirmed ${syncedInfo.label} for ${recipientName.trim() || normalized} (${fmtPhoneDisplay(normalized)})${syncRes.network ? ` · Network: ${syncRes.network}` : ''}.`,
                      messageId: res.messageId || undefined,
                    }
                    : prev
                );
                await Promise.all([fetchPayorTable(true), fetchStats(true), fetchHistory(), fetchCreditBalance()]);
              }
            } catch (_) { }
          }, 3500);
        }
      } else {
        setAlertFeedback({
          type:
            (res as any).duplicatePrevented ||
            (res as any).unconfigured ||
            (res as any).disabled ||
            (res as any).insufficientCredits ||
            (res as any).skipped
              ? 'warning'
              : 'error',
          title: (res as any).duplicatePrevented
            ? 'Duplicate SMS Prevented'
            : (res as any).unconfigured
              ? 'Gateway Not Configured'
              : (res as any).disabled
                ? 'Skipped – SMS Disabled'
                : (res as any).insufficientCredits
                  ? 'Skipped – Insufficient Credits'
                  : 'SMS Delivery Failed',
          message: res.error || 'Could not dispatch SMS.',
        });
      }

      await Promise.all([fetchPayorTable(true), fetchStats(true), fetchHistory(), fetchCreditBalance()]);
    } catch (err: any) {
      setShowConfirmModal(false);
      setAlertFeedback({
        type: 'error',
        title: 'System Error',
        message: err?.message || 'Unexpected error sending SMS.',
      });
    } finally {
      setIsSending(false);
    }
  };

  // Toggle expandable row
  const toggleExpandRow = (payorId: string) => {
    setExpandedPayorIds((prev) => {
      const next = new Set(prev);
      if (next.has(payorId)) next.delete(payorId);
      else next.add(payorId);
      return next;
    });
  };

  const handleSortClick = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'payorName' ? 'asc' : 'desc');
    }
  };

  // Filtered & Sorted Payor Rows
  const filteredRows = useMemo(() => {
    const q = debouncedSearchQuery.toLowerCase().trim();
    return payorRows
      .filter((row) => {
        if (filterMode === 'paid' && row.paymentStatus !== 'Paid') return false;
        if (filterMode === 'partial' && row.paymentStatus !== 'Partially Paid') return false;
        if (filterMode === 'unpaid' && row.paymentStatus !== 'Unpaid') return false;
        if (filterMode === 'sms_sent' && row.smsStatus !== 'Sent' && row.smsStatus !== 'Pending') return false;
        if (filterMode === 'sms_not_sent' && (row.smsStatus === 'Sent' || row.smsStatus === 'Pending')) return false;

        if (q) {
          const matchPayor = row.payorName.toLowerCase().includes(q);
          const matchPhone =
            row.contactNo.toLowerCase().includes(q) || row.normalizedPhone.includes(q);
          const matchDeceased = row.deceasedList.some(
            (d) =>
              d.deceasedName.toLowerCase().includes(q) ||
              d.deceasedRef.toLowerCase().includes(q) ||
              d.graveLocation.toLowerCase().includes(q)
          );
          return matchPayor || matchPhone || matchDeceased;
        }
        return true;
      })
      .sort((a, b) => {
        const mult = sortDir === 'asc' ? 1 : -1;
        if (sortField === 'payorName') return mult * a.payorName.localeCompare(b.payorName);
        if (sortField === 'balance') return mult * (a.totalOutstandingBalance - b.totalOutstandingBalance);
        if (sortField === 'unpaidYears') return mult * (a.totalUnpaidYears - b.totalUnpaidYears);
        if (sortField === 'deceasedCount') return mult * (a.deceasedCount - b.deceasedCount);
        if (sortField === 'smsDate') return mult * (a.lastSmsSentAt || '').localeCompare(b.lastSmsSentAt || '');
        return 0;
      });
  }, [payorRows, debouncedSearchQuery, filterMode, sortField, sortDir]);

  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearchQuery, filterMode, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / rowsPerPage));
  const startIdx = (currentPage - 1) * rowsPerPage;
  const pageRows = filteredRows.slice(startIdx, startIdx + rowsPerPage);
  const showingStart = filteredRows.length === 0 ? 0 : startIdx + 1;
  const showingEnd = Math.min(startIdx + rowsPerPage, filteredRows.length);

  const getPageNumbers = () => {
    const pages: (number | '...')[] = [];
    if (totalPages <= 5) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else if (currentPage <= 3) {
      pages.push(1, 2, 3, 4, '...', totalPages);
    } else if (currentPage >= totalPages - 2) {
      pages.push(1, '...', totalPages - 3, totalPages - 2, totalPages - 1, totalPages);
    } else {
      pages.push(1, '...', currentPage - 1, currentPage, currentPage + 1, '...', totalPages);
    }
    return pages;
  };

  // Filtered Payor Picker Options inside Manual SMS Form
  const filteredPickerPayors = useMemo(() => {
    const q = debouncedPayorPickerSearch.toLowerCase().trim();
    if (!q) return payorRows;
    return payorRows.filter(
      (p) =>
        p.payorName.toLowerCase().includes(q) ||
        p.contactNo.toLowerCase().includes(q) ||
        p.deceasedList.some(
          (d) =>
            d.deceasedName.toLowerCase().includes(q) ||
            d.graveLocation.toLowerCase().includes(q)
        )
    );
  }, [payorRows, debouncedPayorPickerSearch]);

  const counts = useMemo(() => {
    const totalPayors = payorRows.length;
    const paid = payorRows.filter((r) => r.paymentStatus === 'Paid').length;
    const partial = payorRows.filter((r) => r.paymentStatus === 'Partially Paid').length;
    const unpaid = payorRows.filter((r) => r.paymentStatus === 'Unpaid').length;
    const smsSent = payorRows.filter((r) => r.smsStatus === 'Sent' || r.smsStatus === 'Pending').length;
    const smsNotSent = totalPayors - smsSent;
    return { totalPayors, paid, partial, unpaid, smsSent, smsNotSent };
  }, [payorRows]);

  const segmentInfo = useMemo(() => calculateSmsSegments(messageText), [messageText]);
  const isPhoneValid = isValidPhilippineNumber(recipientPhone);
  const isSmsDisabled = !smsConfig.smsEnabled;
  const requiredSegments = Math.max(1, segmentInfo.segments);
  const hasInsufficientCredits =
    creditInfo.creditBalance !== null &&
    (creditInfo.creditBalance <= 0 || creditInfo.creditBalance < requiredSegments);
  const canSubmitForm =
    !isSending && !isSmsDisabled && !hasInsufficientCredits && isPhoneValid && messageText.trim().length > 0;

  const renderPaymentBadge = (status: 'Paid' | 'Partially Paid' | 'Unpaid') => {
    if (status === 'Paid') return <span className={`${styles.badge} ${styles.badgePaid}`}>Paid</span>;
    if (status === 'Partially Paid')
      return <span className={`${styles.badge} ${styles.badgePartial}`}>Partially Paid</span>;
    return <span className={`${styles.badge} ${styles.badgeUnpaid}`}>Unpaid</span>;
  };

  const renderSmsBadge = (status: string) => {
    const info = getSmsDeliveryStatusInfo(status);
    if (info.tone === 'delivered' || info.tone === 'sent') {
      return (
        <span className={`${styles.badge} ${styles.badgePaid}`} title={info.description}>
          {info.label}
        </span>
      );
    }
    if (info.tone === 'pending') {
      return (
        <span className={`${styles.badge} ${styles.badgePartial}`} title={info.description}>
          {info.label}
        </span>
      );
    }
    if (info.tone === 'skipped') {
      return (
        <span className={`${styles.badge} ${styles.badgeSkipped}`} title={info.description}>
          {info.label}
        </span>
      );
    }
    if (info.tone === 'failed') {
      return (
        <span className={`${styles.badge} ${styles.badgeUnpaid}`} title={info.description}>
          {info.label}
        </span>
      );
    }
    return (
      <span className={`${styles.badge} ${styles.badgeNeutral}`} title={info.description}>
        {info.label}
      </span>
    );
  };

  const exportHistoryCsv = () => {
    if (historyLogs.length === 0) return alert('No SMS history logs to export.');
    let csv =
      'SMS_ID,Recipient,Recipient_Name,Linked_Deceased,Linked_Payor,Linked_Inquiry,Message,Semaphore_ID,Status,Type,Sent_By,Sent_At,Error\n';
    historyLogs.forEach((log) => {
      const safeMsg = (log.message || '').replace(/"/g, '""');
      const safeErr = (log.errorMessage || '').replace(/"/g, '""');
      csv += `"${log.id}","${log.recipient}","${log.recipientName || ''}","${log.deceasedRecord?.NAME_OF_DECEASED || ''}","${log.payor?.name || ''}","${log.inquiry?.APP_ID || ''}","${safeMsg}","${log.semaphoreId || ''}","${log.status}","${log.type || ''}","${log.sentBy || ''}","${fmtDateTime(log.createdAt)}","${safeErr}"\n`;
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `jasaan_sms_history_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className={styles.pageWrap}>
      {/* Page Header */}
      <div className={styles.pageHeader}>
        <div>
          <h3 className={styles.pageTitle}>SMS Management</h3>
          <p className={styles.pageSubtitle}>
            Control global SMS sending, monitor live Semaphore credits, and manage payor reminders, inquiry approvals, and SMS logs.
          </p>
        </div>

        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => loadInitialData()}
            disabled={loading || creditInfo.loading}
          >
            Refresh All
          </button>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => setActiveView('compose')}
            disabled={isSmsDisabled}
            title={
              isSmsDisabled
                ? 'Outgoing SMS is currently disabled. Turn ON the Global SMS switch to compose and send.'
                : 'Compose a manual or payor SMS notification'
            }
          >
            + Compose SMS
          </button>
        </div>
      </div>

      {/* =====================================================================
          SMS CONTROL & SEMAPHORE CREDIT BALANCE DECK
         ===================================================================== */}
      <div className={styles.controlDeckGrid}>
        {/* Card 1: Global SMS ON/OFF Control */}
        <section
          className={`${styles.controlCard} ${
            isSmsDisabled ? styles.controlCardOff : styles.controlCardOn
          }`}
          aria-label="Global SMS Service Control"
        >
          <div className={styles.controlCardTop}>
            <div>
              <span className={styles.controlEyebrow}>GLOBAL SMS CONTROL</span>
              <h4 className={styles.controlTitle}>Outgoing SMS Service</h4>
            </div>

            <div className={styles.switchCluster}>
              <span
                className={`${styles.switchStateLabel} ${
                  isSmsDisabled ? styles.switchStateOff : styles.switchStateOn
                }`}
              >
                {smsConfig.loading ? '…' : isSmsDisabled ? 'OFF' : 'ON'}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={smsConfig.smsEnabled}
                aria-label={
                  smsConfig.smsEnabled
                    ? 'Disable outgoing SMS notifications'
                    : 'Enable outgoing SMS notifications'
                }
                className={`${styles.toggleSwitch} ${
                  smsConfig.smsEnabled ? styles.toggleSwitchOn : styles.toggleSwitchOff
                }`}
                disabled={smsConfig.loading || smsConfig.saving}
                onClick={() => setToggleConfirmTarget(!smsConfig.smsEnabled)}
              >
                <span className={styles.toggleThumb} />
              </button>
            </div>
          </div>

          <div
            className={`${styles.statusIndicatorBox} ${
              isSmsDisabled ? styles.statusIndicatorOff : styles.statusIndicatorOn
            }`}
            role="status"
          >
            <span
              className={`${styles.statusDot} ${
                isSmsDisabled ? styles.dotError : styles.dotOnline
              }`}
            />
            <div>
              <div className={styles.statusIndicatorTitle}>
                {isSmsDisabled
                  ? 'Disabled – SMS sending is temporarily stopped.'
                  : 'Enabled – SMS notifications are active.'}
              </div>
              <div className={styles.statusIndicatorSub}>
                {isSmsDisabled
                  ? 'No SMS will be sent via Semaphore (inquiry approvals, reminders, and manual sends are blocked and logged as Skipped). Other cemetery operations work normally.'
                  : 'Automatic inquiry approval alerts, payment confirmations, rental reminders, and manual SMS sending are allowed.'}
              </div>
            </div>
          </div>

          <div className={styles.controlFootRow}>
            <span className={styles.controlMetaText}>
              {smsConfig.updatedAt
                ? `Setting updated: ${fmtDateTime(smsConfig.updatedAt)}`
                : 'Persisted globally across all modules'}
            </span>
            <button
              type="button"
              className={isSmsDisabled ? styles.btnPrimary : styles.btnDangerOutline}
              disabled={smsConfig.loading || smsConfig.saving}
              onClick={() => setToggleConfirmTarget(!smsConfig.smsEnabled)}
            >
              {smsConfig.saving
                ? 'Saving…'
                : isSmsDisabled
                  ? 'Enable SMS Service'
                  : 'Disable SMS Service'}
            </button>
          </div>
        </section>

        {/* Card 2: Live Semaphore Credit Balance Display */}
        <section
          className={`${styles.controlCard} ${
            creditInfo.creditLevel === 'insufficient'
              ? styles.creditCardCritical
              : creditInfo.creditLevel === 'low'
                ? styles.creditCardLow
                : creditInfo.creditLevel === 'unavailable' && !creditInfo.loading
                  ? styles.creditCardError
                  : styles.creditCardOk
          }`}
          aria-label="Semaphore SMS Credit Balance"
        >
          <div className={styles.controlCardTop}>
            <div>
              <span className={styles.controlEyebrow}>SEMAPHORE ACCOUNT BALANCE</span>
              <h4 className={styles.controlTitle}>Available SMS Credits</h4>
            </div>

            <div className={styles.creditHeaderRight}>
              <span
                className={`${styles.creditStatusPill} ${
                  creditInfo.loading
                    ? styles.creditPillNeutral
                    : creditInfo.creditLevel === 'sufficient'
                      ? styles.creditPillOk
                      : creditInfo.creditLevel === 'low'
                        ? styles.creditPillWarn
                        : styles.creditPillErr
                }`}
              >
                {creditInfo.loading ? 'Checking…' : creditInfo.creditLabel}
              </span>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => fetchCreditBalance()}
                disabled={creditInfo.loading}
              >
                {creditInfo.loading ? 'Refreshing…' : '↻ Refresh Balance'}
              </button>
            </div>
          </div>

          <div className={styles.creditMainRow}>
            <div>
              {creditInfo.loading ? (
                <div className={styles.creditNumberMuted}>Loading…</div>
              ) : creditInfo.creditBalance !== null ? (
                <div className={styles.creditNumberWrap}>
                  <span
                    className={`${styles.creditNumber} ${
                      creditInfo.creditLevel === 'insufficient'
                        ? styles.kpiRose
                        : creditInfo.creditLevel === 'low'
                          ? styles.kpiAmber
                          : styles.kpiGreen
                    }`}
                  >
                    {creditInfo.creditBalance.toLocaleString('en-PH')}
                  </span>
                  <span className={styles.creditUnit}>credits</span>
                </div>
              ) : (
                <div className={styles.creditNumberUnavailable}>Unavailable</div>
              )}

              <div className={styles.creditSubMeta}>
                {creditInfo.creditBalance !== null ? (
                  <>
                    <span>
                      Last Updated:{' '}
                      <strong>{fmtDateTimeWithSeconds(creditInfo.retrievedAt)}</strong>
                    </span>
                    {creditInfo.senderName && (
                      <span>
                        {' '}
                        · Sender: <strong>{creditInfo.senderName}</strong>
                      </span>
                    )}
                    {creditInfo.accountName && (
                      <span> · Account: {creditInfo.accountName}</span>
                    )}
                  </>
                ) : (
                  <span className={styles.creditErrorText}>
                    {creditInfo.error ||
                      'Live balance could not be retrieved from Semaphore. Click Refresh Balance to retry.'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {creditInfo.senderNameWarning && (
            <div className={styles.creditInlineNotice}>
              <strong>Sender Notice:</strong> {creditInfo.senderNameWarning}
            </div>
          )}

          {/* Configurable Low-Credit Threshold Row */}
          <div className={styles.thresholdRow}>
            <label htmlFor="sms-low-credit-threshold" className={styles.thresholdLabel}>
              Low-credit warning threshold:
            </label>
            <div className={styles.thresholdControls}>
              <input
                id="sms-low-credit-threshold"
                type="number"
                min={1}
                max={100000}
                className={styles.thresholdInput}
                value={thresholdDraft}
                onChange={(e) => setThresholdDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveThreshold();
                }}
              />
              <span className={styles.thresholdUnit}>credits</span>
              <button
                type="button"
                className={styles.btnDetailSm}
                disabled={
                  savingThreshold ||
                  Number(thresholdDraft) === smsConfig.lowCreditThreshold ||
                  !thresholdDraft.trim()
                }
                onClick={handleSaveThreshold}
              >
                {savingThreshold ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Prominent Low-Credit / Insufficient-Credit Warning Banner */}
      {!creditInfo.loading && creditInfo.creditLevel === 'insufficient' && (
        <div className={`${styles.alertBanner} ${styles.alertError}`} role="alert">
          <div>
            <strong>Insufficient Semaphore Credits ({creditInfo.creditBalance ?? 0} available):</strong>{' '}
            Outgoing SMS sending is automatically blocked to prevent failed requests. Top up credits in
            your Semaphore account, then click <strong>Refresh Balance</strong>.
          </div>
          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => fetchCreditBalance()}
            disabled={creditInfo.loading}
          >
            ↻ Refresh Balance
          </button>
        </div>
      )}

      {!creditInfo.loading && creditInfo.creditLevel === 'low' && (
        <div className={`${styles.alertBanner} ${styles.alertWarning}`} role="status">
          <div>
            <strong>Low Semaphore Credit Warning:</strong> Only{' '}
            <strong>{creditInfo.creditBalance}</strong> SMS credit
            {creditInfo.creditBalance === 1 ? '' : 's'} remaining (threshold:{' '}
            {smsConfig.lowCreditThreshold}). Consider topping up your Semaphore balance soon to avoid
            interrupted citizen notifications.
          </div>
          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => fetchCreditBalance()}
            disabled={creditInfo.loading}
          >
            ↻ Refresh Balance
          </button>
        </div>
      )}

      {/* 4 Clean Summary KPI Cards */}
      <div className={styles.kpiGrid}>
        <div className={styles.kpiCard}>
          <div className={styles.kpiLabel}>Registered Payors</div>
          <div className={styles.kpiValue}>{counts.totalPayors}</div>
          <div className={styles.kpiSub}>
            {unassignedCount > 0 ? `${unassignedCount} unassigned deceased` : 'All deceased assigned'}
          </div>
        </div>
        <div className={styles.kpiCard}>
          <div className={styles.kpiLabel}>Unpaid / Partial Accounts</div>
          <div className={`${styles.kpiValue} ${styles.kpiAmber}`}>{counts.unpaid + counts.partial}</div>
          <div className={styles.kpiSub}>
            {counts.unpaid} unpaid · {counts.partial} partially paid
          </div>
        </div>
        <div className={styles.kpiCard}>
          <div className={styles.kpiLabel}>Sent / Delivered</div>
          <div className={`${styles.kpiValue} ${styles.kpiGreen}`}>{stats.delivered}</div>
          <div className={styles.kpiSub}>
            {stats.queued > 0 ? `${stats.queued} queued · ` : ''}
            {stats.total} total logs ({stats.todayCount} today)
          </div>
        </div>
        <div className={styles.kpiCard}>
          <div className={styles.kpiLabel}>Skipped / Failed</div>
          <div className={`${styles.kpiValue} ${styles.kpiRose}`}>
            {stats.skipped + stats.failed}
          </div>
          <div className={styles.kpiSub}>
            {stats.skipped} skipped · {stats.failed} failed
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {alertFeedback && (
        <div
          className={`${styles.alertBanner} ${alertFeedback.type === 'success'
              ? styles.alertSuccess
              : alertFeedback.type === 'warning'
                ? styles.alertWarning
                : styles.alertError
            }`}
        >
          <div>
            <strong>{alertFeedback.title}:</strong> {alertFeedback.message}
            {alertFeedback.messageId && (
              <div style={{ marginTop: '4px', fontSize: '0.75rem', opacity: 0.9 }}>
                Message ID: <code>{alertFeedback.messageId}</code>
              </div>
            )}
          </div>
          <button
            type="button"
            className={styles.alertClose}
            onClick={() => setAlertFeedback(null)}
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      )}

      {/* Clean View Switcher */}
      <div className={styles.viewTabs}>
        <button
          type="button"
          className={`${styles.viewTab} ${activeView === 'payors' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveView('payors')}
        >
          Payor Messaging Table
          <span className={styles.tabCount}>{counts.totalPayors}</span>
        </button>
        <button
          type="button"
          className={`${styles.viewTab} ${activeView === 'compose' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveView('compose')}
        >
          Manual SMS Form
        </button>
        <button
          type="button"
          className={`${styles.viewTab} ${activeView === 'history' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveView('history')}
        >
          SMS History
          <span className={styles.tabCount}>{stats.total}</span>
        </button>
      </div>

      {/* =====================================================================
          VIEW 1: ORGANIZED SMS PAYOR TABLE (8 CLEAN COLUMNS)
         ===================================================================== */}
      {activeView === 'payors' && (
        <>
          {/* Search & Filter Toolbar */}
          <div className={styles.toolbarCard}>
            <div className={styles.toolbarTop}>
              <div className={styles.searchField}>
                <label className={styles.fieldLabel} htmlFor="sms-payor-search">
                  Search Payors &amp; Deceased Records
                </label>
                <div className={styles.searchInputWrap}>
                  <span className={styles.searchIcon}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="11" cy="11" r="8" />
                      <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                  </span>
                  <input
                    id="sms-payor-search"
                    type="text"
                    className={styles.searchInput}
                    placeholder="Search by payor name, deceased name, contact number, or grave/lot..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      className={styles.searchClearBtn}
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>

              <div className={styles.sortField}>
                <label className={styles.fieldLabel} htmlFor="sms-payor-sort">
                  Sort Order
                </label>
                <select
                  id="sms-payor-sort"
                  className={styles.selectInput}
                  value={`${sortField}:${sortDir}`}
                  onChange={(e) => {
                    const [f, d] = e.target.value.split(':') as [SortField, 'asc' | 'desc'];
                    setSortField(f);
                    setSortDir(d);
                  }}
                >
                  <option value="payorName:asc">Payor Name (A–Z)</option>
                  <option value="payorName:desc">Payor Name (Z–A)</option>
                  <option value="balance:desc">Highest Balance</option>
                  <option value="unpaidYears:desc">Most Unpaid Years</option>
                  <option value="deceasedCount:desc">Most Deceased</option>
                  <option value="smsDate:desc">Most Recently Messaged</option>
                </select>
              </div>
            </div>

            <div className={styles.filterRow}>
              <div className={styles.filterGroup}>
                <button
                  type="button"
                  className={`${styles.filterPill} ${filterMode === 'all' ? styles.filterPillActive : ''}`}
                  onClick={() => setFilterMode('all')}
                >
                  All Payors <span className={styles.filterCount}>({counts.totalPayors})</span>
                </button>
                <button
                  type="button"
                  className={`${styles.filterPill} ${filterMode === 'paid' ? styles.filterPillActive : ''}`}
                  onClick={() => setFilterMode('paid')}
                >
                  Paid <span className={styles.filterCount}>({counts.paid})</span>
                </button>
                <button
                  type="button"
                  className={`${styles.filterPill} ${filterMode === 'partial' ? styles.filterPillActive : ''}`}
                  onClick={() => setFilterMode('partial')}
                >
                  Partially Paid <span className={styles.filterCount}>({counts.partial})</span>
                </button>
                <button
                  type="button"
                  className={`${styles.filterPill} ${filterMode === 'unpaid' ? styles.filterPillActive : ''}`}
                  onClick={() => setFilterMode('unpaid')}
                >
                  Unpaid <span className={styles.filterCount}>({counts.unpaid})</span>
                </button>
                <button
                  type="button"
                  className={`${styles.filterPill} ${filterMode === 'sms_sent' ? styles.filterPillActive : ''}`}
                  onClick={() => setFilterMode('sms_sent')}
                >
                  SMS Sent <span className={styles.filterCount}>({counts.smsSent})</span>
                </button>
                <button
                  type="button"
                  className={`${styles.filterPill} ${filterMode === 'sms_not_sent' ? styles.filterPillActive : ''}`}
                  onClick={() => setFilterMode('sms_not_sent')}
                >
                  SMS Not Sent <span className={styles.filterCount}>({counts.smsNotSent})</span>
                </button>
              </div>

              {unassignedCount > 0 && (
                <Link
                  href="/admin/payment-records"
                  className={styles.btnSecondary}
                  style={{ textDecoration: 'none', padding: '5px 11px', fontSize: '0.74rem' }}
                >
                  {unassignedCount} unassigned deceased →
                </Link>
              )}
            </div>
          </div>

          {/* 8-Column Payor Table */}
          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h4>Payor Directory</h4>
                <p className={styles.panelHeadSub}>
                  Click any payor row to view complete payor details and associated graves, or click Send SMS to pre-fill the SMS form.
                </p>
              </div>
            </div>

            <div className={styles.tblWrapper}>
              <table className={styles.payorTable}>
                <thead>
                  <tr>
                    <th className={`${styles.colPayor} ${styles.sortableTh}`} onClick={() => handleSortClick('payorName')}>
                      Payor {sortField === 'payorName' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </th>
                    <th className={styles.colContact}>Contact Number</th>
                    <th className={`${styles.colDeceased} ${styles.sortableTh}`} onClick={() => handleSortClick('deceasedCount')}>
                      Deceased Person(s) {sortField === 'deceasedCount' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </th>
                    <th className={styles.colPayStatus}>Payment Status</th>
                    <th className={`${styles.colBalance} ${styles.sortableTh}`} onClick={() => handleSortClick('balance')}>
                      Outstanding Balance {sortField === 'balance' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </th>
                    <th className={`${styles.colYears} ${styles.sortableTh}`} onClick={() => handleSortClick('unpaidYears')}>
                      Unpaid Years {sortField === 'unpaidYears' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </th>
                    <th className={`${styles.colSmsStatus} ${styles.sortableTh}`} onClick={() => handleSortClick('smsDate')}>
                      SMS Status {sortField === 'smsDate' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </th>
                    <th className={styles.colActions}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '44px', color: 'var(--text-secondary)' }}>
                        Loading connected payor records…
                      </td>
                    </tr>
                  ) : pageRows.length === 0 ? (
                    <tr>
                      <td colSpan={8}>
                        <div className={styles.emptyState}>
                          <h5>No Matching Payors Found</h5>
                          <p>Try adjusting your search keywords or clearing the active filter.</p>
                          {(searchQuery || filterMode !== 'all') && (
                            <button
                              type="button"
                              className={styles.btnSecondary}
                              onClick={() => {
                                setSearchQuery('');
                                setFilterMode('all');
                              }}
                            >
                              Reset Filters
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    pageRows.map((row) => {
                      const unpaidPlots = row.deceasedList.filter((d) => d.outstandingBalance > 0);
                      const firstDeceased = row.deceasedList[0];

                      return (
                        <React.Fragment key={row.payorId}>
                          <tr
                            className={styles.tableRow}
                            onClick={() => setDetailPayor(row)}
                            title={`Click to view full details for ${row.payorName}`}
                          >
                            {/* 1. Payor */}
                            <td>
                              <div className={styles.payorCell}>
                                <div className={styles.payorNameBlock}>
                                  <button
                                    type="button"
                                    className={styles.payorNameBtn}
                                    title={`View complete details for ${row.payorName}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setDetailPayor(row);
                                    }}
                                  >
                                    {row.payorName}
                                  </button>
                                  {row.deceasedCount > 1 && (
                                    <span className={styles.multiTag}>{row.deceasedCount} deceased</span>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* 2. Contact Number */}
                            <td>
                              {row.hasValidPhone ? (
                                <span className={styles.phoneMono}>{fmtPhoneDisplay(row.normalizedPhone)}</span>
                              ) : (
                                <span className={styles.phoneMissing}>
                                  {row.contactNo === '—' ? 'No contact' : row.contactNo}
                                </span>
                              )}
                            </td>

                            {/* 3. Deceased Person(s) + Grave/Lot cleanly stacked */}
                            <td>
                              {row.deceasedCount === 0 ? (
                                <span className={styles.phoneMissing}>No deceased linked</span>
                              ) : row.deceasedCount === 1 && firstDeceased ? (
                                <div className={styles.deceasedBlock}>
                                  <span className={styles.deceasedPrimary} title={firstDeceased.deceasedName}>
                                    {firstDeceased.deceasedName}
                                  </span>
                                  <span className={styles.deceasedSub} title={firstDeceased.graveLocation}>
                                    {firstDeceased.graveLocation}
                                  </span>
                                </div>
                              ) : (
                                <div className={styles.deceasedBlock}>
                                  <span
                                    className={styles.deceasedPrimary}
                                    title={row.deceasedList.map((d) => d.deceasedName).join(', ')}
                                  >
                                    {firstDeceased?.deceasedName} +{row.deceasedCount - 1} more
                                  </span>
                                  <span className={styles.deceasedSub}>
                                    Click to view all {row.deceasedCount} graves
                                  </span>
                                </div>
                              )}
                            </td>

                            {/* 4. Payment Status */}
                            <td>{renderPaymentBadge(row.paymentStatus)}</td>

                            {/* 5. Outstanding Balance */}
                            <td className={styles.amountCell}>
                              {row.totalOutstandingBalance === 0 && row.paymentStatus === 'Paid' ? (
                                <span className={styles.amountCleared}>Cleared</span>
                              ) : (
                                <span className={styles.amountDue}>
                                  ₱{fmtMoney(row.totalOutstandingBalance)}
                                </span>
                              )}
                            </td>

                            {/* 6. Unpaid Years */}
                            <td>
                              {row.totalUnpaidYears > 0 ? (
                                <div>
                                  <div className={styles.yearsPrimary}>
                                    {row.totalUnpaidYears} {row.totalUnpaidYears === 1 ? 'yr' : 'yrs'}
                                  </div>
                                  <div className={styles.yearsSub}>
                                    {row.deceasedCount === 1 && firstDeceased
                                      ? firstDeceased.unpaidYearsRange
                                      : `${unpaidPlots.length} plot${unpaidPlots.length === 1 ? '' : 's'}`}
                                  </div>
                                </div>
                              ) : (
                                <span className={styles.yearsOk}>Up to date</span>
                              )}
                            </td>

                            {/* 7. SMS Status */}
                            <td
                              onClick={(e) => {
                                e.stopPropagation();
                                setDetailPayor(row);
                              }}
                              title="View payor SMS log"
                            >
                              <div>{renderSmsBadge(row.smsStatus)}</div>
                              {row.lastSmsSentAt && (
                                <div className={styles.smsTimeSub}>{fmtDateTime(row.lastSmsSentAt)}</div>
                              )}
                            </td>

                            {/* 8. Actions */}
                            <td onClick={(e) => e.stopPropagation()}>
                              <div className={styles.rowActions}>
                                <button
                                  type="button"
                                  className={styles.btnSendSm}
                                  disabled={isSmsDisabled}
                                  title={
                                    isSmsDisabled
                                      ? 'SMS sending is currently disabled'
                                      : `Compose SMS for ${row.payorName}`
                                  }
                                  onClick={() => loadPayorIntoComposer(row)}
                                >
                                  Send SMS
                                </button>
                                <button
                                  type="button"
                                  className={styles.btnDetailSm}
                                  onClick={() => setDetailPayor(row)}
                                >
                                  Details
                                </button>
                              </div>
                            </td>
                          </tr>

                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            {filteredRows.length > 0 && (
              <div className={styles.panelFooter}>
                <div className={styles.paginationInfo}>
                  Showing <strong>{showingStart}</strong>–<strong>{showingEnd}</strong> of{' '}
                  <strong>{filteredRows.length}</strong> payors
                </div>
                <div className={styles.paginationControls}>
                  <div className={styles.rowsWrap}>
                    <span>Per page:</span>
                    <select
                      className={styles.rowsSelect}
                      value={rowsPerPage}
                      onChange={(e) => {
                        setRowsPerPage(Number(e.target.value));
                        setCurrentPage(1);
                      }}
                    >
                      <option value={5}>5</option>
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                    </select>
                  </div>
                  <div className={styles.pageButtons}>
                    <button
                      type="button"
                      className={styles.pageBtn}
                      disabled={currentPage === 1}
                      onClick={() => setCurrentPage(1)}
                    >
                      «
                    </button>
                    <button
                      type="button"
                      className={styles.pageBtn}
                      disabled={currentPage === 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    >
                      ‹
                    </button>
                    {getPageNumbers().map((pg, idx) =>
                      pg === '...' ? (
                        <span key={`el-${idx}`} style={{ color: 'var(--text-secondary)', padding: '0 4px' }}>
                          …
                        </span>
                      ) : (
                        <button
                          key={pg}
                          type="button"
                          className={`${styles.pageBtn} ${currentPage === pg ? styles.pageBtnActive : ''}`}
                          onClick={() => setCurrentPage(pg)}
                        >
                          {pg}
                        </button>
                      )
                    )}
                    <button
                      type="button"
                      className={styles.pageBtn}
                      disabled={currentPage === totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    >
                      ›
                    </button>
                    <button
                      type="button"
                      className={styles.pageBtn}
                      disabled={currentPage === totalPages}
                      onClick={() => setCurrentPage(totalPages)}
                    >
                      »
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* =====================================================================
          VIEW 2: ORGANIZED MANUAL SMS FORM (3 CLEAR SECTIONS + LIVE PREVIEW)
         ===================================================================== */}
      {activeView === 'compose' && (
        <div className={styles.composerLayout}>
          {/* Left Column: Structured 3-Section Form */}
          <div className={styles.formColumn}>
            {/* SECTION 1: RECIPIENT INFORMATION */}
            <div className={styles.formSectionCard}>
              <div className={styles.formSectionHead}>
                <div className={styles.sectionStep}>
                  <span className={styles.stepNum}>1</span>
                  <h4 className={styles.sectionTitle}>Recipient Information</h4>
                </div>
                <button
                  type="button"
                  className={styles.btnDetailSm}
                  onClick={() => setActiveView('payors')}
                >
                  ← Back to Payor Table
                </button>
              </div>

              <div className={styles.formSectionBody}>
                {/* Mode selector */}
                <div className={styles.inputGroup}>
                  <span className={styles.inputLabel}>Recipient Source</span>
                  <div className={styles.modeSegmented}>
                    <button
                      type="button"
                      className={`${styles.modeBtn} ${composeMode === 'payor' ? styles.modeBtnActive : ''}`}
                      onClick={() => handleComposeModeSwitch('payor')}
                    >
                      Registered Payor ({payorRows.length})
                    </button>
                    <button
                      type="button"
                      className={`${styles.modeBtn} ${composeMode === 'inquiry' ? styles.modeBtnActive : ''}`}
                      onClick={() => handleComposeModeSwitch('inquiry')}
                    >
                      Cemetery Inquiry ({inquiryContexts.length})
                    </button>
                    <button
                      type="button"
                      className={`${styles.modeBtn} ${composeMode === 'manual' ? styles.modeBtnActive : ''}`}
                      onClick={() => handleComposeModeSwitch('manual')}
                    >
                      Manual Entry
                    </button>
                  </div>
                </div>

                {/* Existing Payor Picker */}
                {composeMode === 'payor' && (
                  <div className={styles.inputGroup}>
                    <label className={styles.inputLabel} htmlFor="compose-payor-select">
                      Select Registered Payor
                    </label>
                    <input
                      type="text"
                      className={styles.textInput}
                      placeholder="Quick filter payors by name, deceased, or grave/lot..."
                      value={payorPickerSearch}
                      onChange={(e) => setPayorPickerSearch(e.target.value)}
                    />
                    <select
                      id="compose-payor-select"
                      className={styles.selectInput}
                      value={selectedPayorId}
                      onChange={(e) => {
                        const found = payorRows.find((p) => p.payorId === e.target.value);
                        if (found) loadPayorIntoComposer(found);
                        else setSelectedPayorId('');
                      }}
                    >
                      <option value="">-- Choose a Payor ({filteredPickerPayors.length}) --</option>
                      {filteredPickerPayors.map((p) => (
                        <option key={p.payorId} value={p.payorId}>
                          {p.payorName} · {p.deceasedCount} deceased · Bal: ₱
                          {fmtMoney(p.totalOutstandingBalance)} ·{' '}
                          {p.hasValidPhone ? fmtPhoneDisplay(p.normalizedPhone) : 'No contact'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Existing Inquiry Picker */}
                {composeMode === 'inquiry' && (
                  <div className={styles.inputGroup}>
                    <label className={styles.inputLabel} htmlFor="compose-inquiry-select">
                      Select Inquiry Record
                    </label>
                    <select
                      id="compose-inquiry-select"
                      className={styles.selectInput}
                      value={selectedInquiryId}
                      onChange={(e) => {
                        const found = inquiryContexts.find((i) => String(i.inquiryId) === e.target.value);
                        if (found) loadInquiryIntoComposer(found);
                        else setSelectedInquiryId('');
                      }}
                    >
                      <option value="">-- Choose an Inquiry ({inquiryContexts.length}) --</option>
                      {inquiryContexts.map((inq) => (
                        <option key={inq.inquiryId} value={String(inq.inquiryId)}>
                          {inq.applicantName} ({inq.appId}) · {inq.status}
                          {inq.deceasedName ? ` · ${inq.deceasedName}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Multiple Deceased Selector when Payor has linked records */}
                {composeMode === 'payor' && selectedPayorObj && selectedPayorObj.deceasedList.length > 0 && (
                  <div className={styles.inputGroup}>
                    <span className={styles.inputLabel}>
                      Associated Deceased Record ({selectedPayorObj.deceasedCount})
                    </span>
                    <div className={styles.targetList}>
                      {selectedPayorObj.deceasedList.length > 1 && (
                        <div
                          className={`${styles.targetCard} ${selectedTargetKey === 'combined' ? styles.targetCardActive : ''
                            }`}
                          onClick={() => handleTargetChange('combined')}
                        >
                          <div>
                            <div className={styles.targetCardTitle}>
                              Combined Reminder — All Unpaid Records
                            </div>
                            <div className={styles.targetCardMeta}>
                              Itemized breakdown across unpaid plots · Total Balance: ₱
                              {fmtMoney(selectedPayorObj.totalOutstandingBalance)}
                            </div>
                          </div>
                          <input
                            type="radio"
                            checked={selectedTargetKey === 'combined'}
                            onChange={() => handleTargetChange('combined')}
                          />
                        </div>
                      )}
                      {selectedPayorObj.deceasedList.map((d) => (
                        <div
                          key={d.deceasedId}
                          className={`${styles.targetCard} ${selectedTargetKey === d.deceasedId ? styles.targetCardActive : ''
                            }`}
                          onClick={() => handleTargetChange(d.deceasedId)}
                        >
                          <div>
                            <div className={styles.targetCardTitle}>
                              {d.deceasedName} <span style={{ color: 'var(--text-secondary)', fontWeight: 400 }}>({d.deceasedRef})</span>
                            </div>
                            <div className={styles.targetCardMeta}>
                              {d.graveLocation} · Balance: ₱{fmtMoney(d.outstandingBalance)} ·{' '}
                              {d.unpaidYearsCount > 0
                                ? `${d.unpaidYearsCount} unpaid yrs (${d.unpaidYearsRange})`
                                : 'Up to date'}
                            </div>
                          </div>
                          <input
                            type="radio"
                            checked={selectedTargetKey === d.deceasedId}
                            onChange={() => handleTargetChange(d.deceasedId)}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Recipient Name & Contact Inputs */}
                <div className={styles.formGrid2}>
                  <div className={styles.inputGroup}>
                    <label className={styles.inputLabel} htmlFor="sms-recipient-name">
                      Recipient Name
                    </label>
                    <input
                      id="sms-recipient-name"
                      type="text"
                      className={styles.textInput}
                      placeholder="e.g. Juan Dela Cruz"
                      value={recipientName}
                      onChange={(e) => setRecipientName(e.target.value)}
                    />
                    <span className={styles.fieldHint}>Used for SMS logs and greeting personalization.</span>
                  </div>

                  <div className={styles.inputGroup}>
                    <label className={styles.inputLabel} htmlFor="sms-recipient-phone">
                      Contact Number <span className={styles.requiredMark}>*</span>
                    </label>
                    <input
                      id="sms-recipient-phone"
                      type="tel"
                      className={`${styles.textInput} ${formErrors.recipientPhone ? styles.inputInvalid : ''}`}
                      placeholder="e.g. 0917 123 4567"
                      value={recipientPhone}
                      onChange={(e) => {
                        setRecipientPhone(e.target.value);
                        if (formErrors.recipientPhone) {
                          setFormErrors((prev) => ({ ...prev, recipientPhone: undefined }));
                        }
                      }}
                    />
                    {formErrors.recipientPhone ? (
                      <span className={styles.fieldError}>{formErrors.recipientPhone}</span>
                    ) : (
                      <span className={styles.fieldHint}>
                        11-digit Philippine mobile number (09XX XXX XXXX).
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* SECTION 2: MESSAGE INFORMATION */}
            <div className={styles.formSectionCard}>
              <div className={styles.formSectionHead}>
                <div className={styles.sectionStep}>
                  <span className={styles.stepNum}>2</span>
                  <h4 className={styles.sectionTitle}>Message Information</h4>
                </div>
                <span className={styles.segmentPill}>
                  {segmentInfo.segments} {segmentInfo.segments === 1 ? 'Segment' : 'Segments'}
                </span>
              </div>

              <div className={styles.formSectionBody}>
                <div className={styles.inputGroup}>
                  <label className={styles.inputLabel} htmlFor="sms-template-select">
                    Message Template
                  </label>
                  <select
                    id="sms-template-select"
                    className={styles.selectInput}
                    value={templateKey}
                    onChange={(e) => handleTemplateChange(e.target.value as TemplateKey)}
                  >
                    <option value="PAYMENT_REMINDER">Rental Payment Reminder</option>
                    <option value="PAYMENT_RECEIVED">Payment Confirmation</option>
                    <option value="INQUIRY_UPDATE">Inquiry Update</option>
                    <option value="GENERAL_APPROVED">General Approved Notification</option>
                    <option value="CUSTOM">Custom Message</option>
                  </select>
                </div>

                <div className={styles.inputGroup}>
                  <div className={styles.inputLabelRow}>
                    <label className={styles.inputLabel} htmlFor="sms-message-body">
                      Message Content <span className={styles.requiredMark}>*</span>
                    </label>
                    <span className={styles.fieldHint}>
                      {segmentInfo.chars} / {segmentInfo.maxChars} chars
                    </span>
                  </div>
                  <textarea
                    id="sms-message-body"
                    rows={6}
                    className={`${styles.textareaInput} ${formErrors.messageText ? styles.inputInvalid : ''}`}
                    placeholder="Write your SMS message here, or select a payor and template above to auto-fill…"
                    value={messageText}
                    onChange={(e) => {
                      setMessageText(e.target.value);
                      if (formErrors.messageText) {
                        setFormErrors((prev) => ({ ...prev, messageText: undefined }));
                      }
                    }}
                  />
                  {formErrors.messageText && (
                    <span className={styles.fieldError}>{formErrors.messageText}</span>
                  )}
                  <div className={styles.counterBar}>
                    <span>
                      {segmentInfo.segments <= 1
                        ? `Single ${segmentInfo.encoding} SMS (${Math.max(0, segmentInfo.maxChars - segmentInfo.chars)} characters remaining)`
                        : `Multi-part ${segmentInfo.encoding} SMS across ${segmentInfo.segments} segments (${segmentInfo.encoding === 'UCS-2' ? 67 : 153} chars/segment)`}
                    </span>
                    <span>Sender ID: {creditInfo.senderName || 'EternalRest'}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* SECTION 3: SENDING OPTIONS */}
            <div className={styles.formSectionCard}>
              <div className={styles.formSectionHead}>
                <div className={styles.sectionStep}>
                  <span className={styles.stepNum}>3</span>
                  <h4 className={styles.sectionTitle}>Sending Options</h4>
                </div>
              </div>
              <div className={styles.formSectionBody}>
                {isSmsDisabled && (
                  <div className={styles.composeBlockBanner}>
                    <span>
                      <strong>SMS Sending Disabled:</strong> Turn ON the Global SMS Service toggle at the top of this page to send manual SMS messages.
                    </span>
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      onClick={() => setToggleConfirmTarget(true)}
                    >
                      Enable SMS
                    </button>
                  </div>
                )}
                {!isSmsDisabled && hasInsufficientCredits && (
                  <div className={styles.composeBlockBannerError}>
                    <span>
                      <strong>Insufficient Credits:</strong> This message requires{' '}
                      {requiredSegments} credit{requiredSegments === 1 ? '' : 's'}, but only{' '}
                      {creditInfo.creditBalance ?? 0} available. Top up Semaphore credits and refresh.
                    </span>
                    <button
                      type="button"
                      className={styles.btnSecondary}
                      onClick={() => fetchCreditBalance()}
                      disabled={creditInfo.loading}
                    >
                      ↻ Refresh Balance
                    </button>
                  </div>
                )}
                <div className={styles.sendFooterRow}>
                  <span className={styles.fieldHint}>
                    {isSmsDisabled
                      ? 'Manual SMS sending is blocked while SMS service is OFF.'
                      : hasInsufficientCredits
                        ? 'Sending is blocked until sufficient Semaphore credits are available.'
                        : 'You will review the recipient and final text before dispatch.'}
                  </span>
                  <div className={styles.sendFooterBtns}>
                    <button
                      type="button"
                      className={styles.btnSecondary}
                      onClick={handleResetComposer}
                      disabled={isSending}
                    >
                      Clear Form
                    </button>
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      disabled={!canSubmitForm}
                      onClick={handleReviewBeforeSend}
                    >
                      {isSending
                        ? 'Sending SMS…'
                        : isSmsDisabled
                          ? 'SMS Disabled'
                          : hasInsufficientCredits
                            ? 'Insufficient Credits'
                            : 'Review & Send SMS'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Live Recipient & Message Preview */}
          <div className={styles.previewSticky}>
            <div className={styles.previewCard}>
              <div className={styles.formSectionHead}>
                <h4 className={styles.sectionTitle}>Recipient &amp; Message Preview</h4>
                <span className={`${styles.badge} ${isPhoneValid ? styles.badgePaid : styles.badgeNeutral}`}>
                  {isPhoneValid ? 'Valid PH Number' : 'Needs Contact'}
                </span>
              </div>

              <div className={styles.previewMetaList}>
                <div className={styles.previewMetaRow}>
                  <span className={styles.previewMetaKey}>Recipient</span>
                  <span className={styles.previewMetaVal}>{recipientName.trim() || 'Not specified'}</span>
                </div>
                <div className={styles.previewMetaRow}>
                  <span className={styles.previewMetaKey}>Contact Number</span>
                  <span className={`${styles.previewMetaVal} ${styles.phoneMono}`}>
                    {recipientPhone.trim() ? fmtPhoneDisplay(recipientPhone) : '—'}
                  </span>
                </div>
                {composeMode === 'payor' && selectedPayorObj && (
                  <>
                    <div className={styles.previewMetaRow}>
                      <span className={styles.previewMetaKey}>Linked Deceased</span>
                      <span className={styles.previewMetaVal}>
                        {selectedTargetKey === 'combined' && selectedPayorObj.deceasedCount > 1
                          ? `${selectedPayorObj.deceasedCount} linked records (Combined)`
                          : selectedPayorObj.deceasedList.find((d) => d.deceasedId === selectedTargetKey)
                            ?.deceasedName ||
                          selectedPayorObj.deceasedList[0]?.deceasedName ||
                          '—'}
                      </span>
                    </div>
                    <div className={styles.previewMetaRow}>
                      <span className={styles.previewMetaKey}>Balance</span>
                      <span className={styles.previewMetaVal} style={{ color: 'var(--brass-text)' }}>
                        ₱{fmtMoney(selectedPayorObj.totalOutstandingBalance)}
                      </span>
                    </div>
                  </>
                )}
                {composeMode === 'inquiry' && selectedInquiryObj && (
                  <div className={styles.previewMetaRow}>
                    <span className={styles.previewMetaKey}>Inquiry Ref</span>
                    <span className={styles.previewMetaVal}>
                      {selectedInquiryObj.appId} ({selectedInquiryObj.status})
                    </span>
                  </div>
                )}
              </div>

              <div className={styles.previewPhoneArea}>
                <div className={styles.previewSenderLine}>
                  <span>From: {creditInfo.senderName || 'EternalRest'}</span>
                  <span>
                    {segmentInfo.chars} chars · {segmentInfo.segments} seg
                  </span>
                </div>
                <div className={styles.previewBubble}>
                  {messageText.trim() ? (
                    messageText
                  ) : (
                    <span className={styles.previewEmpty}>
                      Your message preview will appear here as you compose or select a template.
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          VIEW 3: SMS DELIVERY HISTORY
         ===================================================================== */}
      {activeView === 'history' && (
        <>
          <div className={styles.toolbarCard}>
            <div className={styles.toolbarTop}>
              <div className={styles.searchField}>
                <label className={styles.fieldLabel} htmlFor="sms-history-search">
                  Search SMS History
                </label>
                <div className={styles.searchInputWrap}>
                  <span className={styles.searchIcon}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="11" cy="11" r="8" />
                      <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                  </span>
                  <input
                    id="sms-history-search"
                    type="text"
                    className={styles.searchInput}
                    placeholder="Search recipient, deceased, payor, inquiry ref, or message…"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        setHistoryPage(1);
                        fetchHistory();
                      }
                    }}
                  />
                </div>
              </div>

              <div className={styles.sortField} style={{ minWidth: '150px' }}>
                <label className={styles.fieldLabel} htmlFor="sms-hist-status">
                  Status
                </label>
                <select
                  id="sms-hist-status"
                  className={styles.selectInput}
                  value={historyStatusFilter}
                  onChange={(e) => {
                    setHistoryStatusFilter(e.target.value);
                    setHistoryPage(1);
                  }}
                >
                  <option value="all">All Statuses</option>
                  <option value="Delivered">Delivered</option>
                  <option value="Sent">Sent (Carrier)</option>
                  <option value="Queued">Queued (Accepted)</option>
                  <option value="Pending">Pending (Accepted)</option>
                  <option value={SMS_STATUS_SKIPPED_DISABLED}>Skipped – SMS Disabled</option>
                  <option value={SMS_STATUS_SKIPPED_INSUFFICIENT_CREDITS}>
                    Skipped – Insufficient Credits
                  </option>
                  <option value="Failed">Failed</option>
                  <option value="Refunded">Failed (Refunded)</option>
                </select>
              </div>

              <div className={styles.sortField} style={{ minWidth: '170px' }}>
                <label className={styles.fieldLabel} htmlFor="sms-hist-type">
                  Notification Type
                </label>
                <select
                  id="sms-hist-type"
                  className={styles.selectInput}
                  value={historyTypeFilter}
                  onChange={(e) => {
                    setHistoryTypeFilter(e.target.value);
                    setHistoryPage(1);
                  }}
                >
                  <option value="all">All Types</option>
                  <option value="PAYMENT_REMINDER">Rental Payment Reminder</option>
                  <option value="PAYMENT_RECEIVED">Payment Confirmation</option>
                  <option value="INQUIRY_UPDATE">Inquiry Update</option>
                  <option value="INQUIRY_APPROVED">Inquiry Approved</option>
                  <option value="INQUIRY_REJECTED">Inquiry Rejected</option>
                  <option value="GENERAL_APPROVED">General Approved</option>
                  <option value="BURIAL_RECORDED">Burial Recorded</option>
                  <option value="CUSTOM">Custom</option>
                </select>
              </div>

              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => {
                  setHistoryPage(1);
                  fetchHistory();
                }}
              >
                Search
              </button>
              <button type="button" className={styles.btnSecondary} onClick={exportHistoryCsv}>
                Export CSV
              </button>
            </div>
          </div>

          <div className={styles.panel}>
            <div className={styles.panelHead}>
              <div>
                <h4>SMS Delivery Logs ({historyTotalCount})</h4>
                <p className={styles.panelHeadSub}>
                  All notifications sent through Semaphore and saved to Supabase.
                </p>
              </div>
            </div>

            <div className={styles.tblWrapper}>
              <table className={styles.historyTable}>
                <thead>
                  <tr>
                    <th>Date &amp; Time</th>
                    <th>Recipient</th>
                    <th>Contact</th>
                    <th>Type</th>
                    <th>Linked Record(s)</th>
                    <th>Message</th>
                    <th>Status &amp; Response</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {historyLoading ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-secondary)' }}>
                        Loading SMS history…
                      </td>
                    </tr>
                  ) : historyLogs.length === 0 ? (
                    <tr>
                      <td colSpan={8}>
                        <div className={styles.emptyState}>
                          <h5>No SMS History Yet</h5>
                          <p>Dispatched and skipped notifications will appear here automatically.</p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    historyLogs.map((log) => {
                      return (
                        <tr key={log.id}>
                          <td style={{ fontSize: '0.76rem', whiteSpace: 'nowrap' }}>
                            {fmtDateTime(log.createdAt)}
                          </td>
                          <td>
                            <strong>{log.recipientName || log.payor?.name || 'Recipient'}</strong>
                          </td>
                          <td>
                            <span className={styles.phoneMono}>{fmtPhoneDisplay(log.recipient)}</span>
                          </td>
                          <td>
                            <span className={styles.entityChip}>{fmtSmsTypeLabel(log.type)}</span>
                          </td>
                          <td>
                            {log.deceasedRecord && (
                              <span className={styles.entityChip}>{log.deceasedRecord.NAME_OF_DECEASED}</span>
                            )}
                            {log.paymentRecord && (
                              <span className={styles.entityChip}>
                                {log.paymentRecord.OR_NO ? `OR #${log.paymentRecord.OR_NO}` : log.paymentRecord.REF_NO}
                              </span>
                            )}
                            {log.inquiry && (
                              <span className={styles.entityChip}>{log.inquiry.APP_ID}</span>
                            )}
                            {!log.deceasedRecord && !log.paymentRecord && !log.inquiry && (
                              <span className={styles.phoneMissing}>—</span>
                            )}
                          </td>
                          <td>
                            <div className={styles.msgPreview} title={log.message}>
                              {log.message}
                            </div>
                          </td>
                          <td>
                            <div>{renderSmsBadge(log.status)}</div>
                            {log.errorMessage && (
                              <div className={styles.historyReasonSub} title={log.errorMessage}>
                                {log.errorMessage}
                              </div>
                            )}
                          </td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <div className={styles.rowActions}>
                              <button
                                type="button"
                                className={styles.btnDetailSm}
                                onClick={() => setViewDetailsLog(log)}
                              >
                                Details
                              </button>
                              <button
                                type="button"
                                className={styles.btnDangerGhost}
                                onClick={async () => {
                                  if (confirm('Delete this SMS log entry?')) {
                                    await deleteSmsLog(log.id);
                                    fetchHistory();
                                    fetchStats(true);
                                    fetchPayorTable(true);
                                  }
                                }}
                                title="Delete log entry"
                              >
                                ✕
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className={styles.panelFooter}>
              <div className={styles.paginationInfo}>
                Page <strong>{historyPage}</strong> of <strong>{historyTotalPages}</strong> ({historyTotalCount} logs)
              </div>
              <div className={styles.pageButtons}>
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={historyPage <= 1}
                  onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                >
                  ‹ Prev
                </button>
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={historyPage >= historyTotalPages}
                  onClick={() => setHistoryPage((p) => Math.min(historyTotalPages, p + 1))}
                >
                  Next ›
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* =====================================================================
          MODAL 1: CONFIRMATION BEFORE SENDING SMS
         ===================================================================== */}
      {showConfirmModal && (
        <div
          className={styles.modalOverlay}
          onClick={() => !isSending && setShowConfirmModal(false)}
        >
          <div className={styles.modalBox} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <h3>Confirm SMS Dispatch</h3>
                <div className={styles.modalSub}>
                  Verify recipient and message content before sending via Semaphore ({creditInfo.senderName || 'EternalRest'}).
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                disabled={isSending}
                onClick={() => setShowConfirmModal(false)}
              >
                ✕
              </button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.detailGrid}>
                <div className={styles.detailTile}>
                  <div className={styles.detailTileLabel}>Recipient</div>
                  <div className={styles.detailTileValue}>{recipientName.trim() || 'Recipient'}</div>
                </div>
                <div className={styles.detailTile}>
                  <div className={styles.detailTileLabel}>Contact Number</div>
                  <div className={`${styles.detailTileValue} ${styles.phoneMono}`}>
                    {fmtPhoneDisplay(recipientPhone)}
                  </div>
                </div>
                <div className={styles.detailTile}>
                  <div className={styles.detailTileLabel}>Segments</div>
                  <div className={styles.detailTileValue}>
                    {segmentInfo.segments} ({segmentInfo.chars} chars)
                  </div>
                </div>
              </div>

              <div className={styles.sectionLabel}>Final Message</div>
              <div className={styles.previewBubble}>{messageText}</div>
            </div>

            <div className={styles.modalFooter}>
              <button
                type="button"
                className={styles.btnSecondary}
                disabled={isSending}
                onClick={() => setShowConfirmModal(false)}
              >
                Edit Message
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={isSending || isSmsDisabled || hasInsufficientCredits}
                onClick={handleDispatchSms}
              >
                {isSending ? 'Sending…' : 'Confirm & Send SMS'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL 2: PAYOR DETAILS MODAL (MATCHING INQUIRY DETAILS REFERENCE)
         ===================================================================== */}
      {detailPayor && (() => {
        const relationshipsList = Array.from(
          new Set(
            detailPayor.deceasedList
              .map((d) => (d.relationship || '').trim())
              .filter((r) => Boolean(r))
          )
        );
        const relationshipSummary =
          relationshipsList.length > 0 ? relationshipsList.join(', ') : 'Not specified';
        const paymentHistoryList = detailPayor.paymentHistory || [];

        return (
          <div className={styles.modalOverlay} onClick={() => setDetailPayor(null)}>
            <div
              className={styles.payorModalBox}
              role="dialog"
              aria-modal="true"
              aria-labelledby="payor-details-modal-title"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Fixed Modal Header */}
              <div className={styles.payorModalHeader}>
                <div className={styles.payorModalHeaderTitle}>
                  <h3 id="payor-details-modal-title">
                    Payor Details — {detailPayor.payorName}
                  </h3>
                  <div className={styles.payorModalMeta}>
                    <span className={styles.payorMetaChip}>
                      {detailPayor.deceasedCount}{' '}
                      {detailPayor.deceasedCount === 1 ? 'Deceased Linked' : 'Deceased Linked'}
                    </span>
                    {renderPaymentBadge(detailPayor.paymentStatus)}
                    {renderSmsBadge(detailPayor.smsStatus)}
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.payorModalClose}
                  aria-label="Close payor details"
                  onClick={() => setDetailPayor(null)}
                >
                  ×
                </button>
              </div>

              {/* Scrollable Modal Body */}
              <div className={styles.payorModalBody}>
                {/* Section 1: Payor Information */}
                <div className={styles.payorSectionCard}>
                  <div className={styles.payorSectionHeader}>
                    <div className={styles.payorSectionHeaderLeft}>
                      <span className={styles.payorSectionNum}>1</span>
                      <div>
                        <h4 className={styles.payorSectionTitle}>Payor Information</h4>
                        <p className={styles.payorSectionDesc}>
                          Contact details and profile of the responsible payor
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className={styles.payorFieldGrid3}>
                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldLabel}>Full Name</div>
                      <div className={styles.payorFieldValue}>{detailPayor.payorName}</div>
                    </div>

                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldLabel}>Contact Number</div>
                      <div className={styles.payorFieldValue}>
                        {detailPayor.hasValidPhone ? (
                          <>
                            <span className={styles.phoneMono}>
                              {fmtPhoneDisplay(detailPayor.normalizedPhone)}
                            </span>
                            <div className={styles.payorFieldHintOk}>✓ Valid PH Mobile</div>
                          </>
                        ) : (
                          <span className={styles.payorFieldMuted}>
                            {detailPayor.contactNo === '—' ? 'Not provided' : detailPayor.contactNo}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldLabel}>Relationship to Deceased</div>
                      <div className={styles.payorFieldValue}>{relationshipSummary}</div>
                    </div>
                  </div>

                  <div className={styles.payorFieldGrid3}>
                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldLabel}>Email Address</div>
                      <div className={styles.payorFieldValue}>
                        {detailPayor.email ? (
                          detailPayor.email
                        ) : (
                          <span className={styles.payorFieldMuted}>Not provided</span>
                        )}
                      </div>
                    </div>

                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldLabel}>Linked Deceased</div>
                      <div className={styles.payorFieldValue}>
                        {detailPayor.deceasedCount}{' '}
                        {detailPayor.deceasedCount === 1 ? 'record' : 'records'}
                      </div>
                    </div>

                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldLabel}>Last SMS Activity</div>
                      <div className={styles.payorFieldValue}>
                        {detailPayor.lastSmsSentAt ? (
                          fmtDateTime(detailPayor.lastSmsSentAt)
                        ) : (
                          <span className={styles.payorFieldMuted}>Not sent yet</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className={styles.payorFieldTile}>
                    <div className={styles.payorFieldLabel}>Address</div>
                    <div className={styles.payorFieldValue}>
                      {detailPayor.address && detailPayor.address !== '—' ? (
                        detailPayor.address
                      ) : (
                        <span className={styles.payorFieldMuted}>Not provided</span>
                      )}
                    </div>
                  </div>

                  {detailPayor.notes && (
                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldLabel}>Notes</div>
                      <div className={styles.payorFieldValue}>{detailPayor.notes}</div>
                    </div>
                  )}
                </div>

                {/* Section 2: Associated Deceased Persons */}
                <div className={styles.payorSectionCard}>
                  <div className={styles.payorSectionHeader}>
                    <div className={styles.payorSectionHeaderLeft}>
                      <span className={styles.payorSectionNum}>2</span>
                      <div>
                        <h4 className={styles.payorSectionTitle}>
                          Associated Deceased Persons ({detailPayor.deceasedCount})
                        </h4>
                        <p className={styles.payorSectionDesc}>
                          Deceased records, grave/lot assignments, and relationships linked to this payor
                        </p>
                      </div>
                    </div>
                  </div>

                  {detailPayor.deceasedList.length === 0 ? (
                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldMuted}>
                        No deceased persons are currently linked to this payor.
                      </div>
                    </div>
                  ) : (
                    <div className={styles.payorModalTableWrap}>
                      <table className={styles.subTable}>
                        <thead>
                          <tr>
                            <th>Deceased ID</th>
                            <th>Deceased Name</th>
                            <th>Relationship</th>
                            <th>Grave / Lot</th>
                            <th>Status</th>
                            <th style={{ textAlign: 'right' }}>Balance</th>
                            <th>Unpaid Years</th>
                            <th style={{ textAlign: 'right' }}>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detailPayor.deceasedList.map((d) => (
                            <tr key={d.deceasedId}>
                              <td>
                                <span className={styles.payorRefTag}>{d.deceasedRef}</span>
                              </td>
                              <td>
                                <strong>{d.deceasedName}</strong>
                              </td>
                              <td>{d.relationship || 'Relative'}</td>
                              <td>{d.graveLocation}</td>
                              <td>{renderPaymentBadge(d.paymentStatus)}</td>
                              <td className={styles.amountCell}>
                                {d.outstandingBalance === 0 && d.paymentStatus === 'Paid' ? (
                                  <span className={styles.amountCleared}>Cleared</span>
                                ) : (
                                  <span className={styles.amountDue}>
                                    ₱{fmtMoney(d.outstandingBalance)}
                                  </span>
                                )}
                              </td>
                              <td>
                                {d.unpaidYearsCount > 0
                                  ? `${d.unpaidYearsCount} yrs (${d.unpaidYearsRange})`
                                  : 'Up to date'}
                              </td>
                              <td style={{ textAlign: 'right' }}>
                                <button
                                  type="button"
                                  className={styles.btnSendSm}
                                  disabled={isSmsDisabled}
                                  title={
                                    isSmsDisabled
                                      ? 'SMS sending is currently disabled'
                                      : `Send SMS about ${d.deceasedName}`
                                  }
                                  onClick={() => {
                                    const target = detailPayor;
                                    setDetailPayor(null);
                                    loadPayorIntoComposer(target, d.deceasedId);
                                  }}
                                >
                                  Send SMS
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Section 3: Payment Information */}
                <div className={styles.payorSectionCard}>
                  <div className={styles.payorSectionHeader}>
                    <div className={styles.payorSectionHeaderLeft}>
                      <span className={styles.payorSectionNum}>3</span>
                      <div>
                        <h4 className={styles.payorSectionTitle}>Payment Information</h4>
                        <p className={styles.payorSectionDesc}>
                          Rental account status, outstanding balance, unpaid years, and payment history
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className={styles.payorFieldGrid4}>
                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldLabel}>Payment Status</div>
                      <div className={styles.payorFieldValue}>
                        {renderPaymentBadge(detailPayor.paymentStatus)}
                      </div>
                    </div>

                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldLabel}>Outstanding Balance</div>
                      <div className={styles.payorFieldValue}>
                        {detailPayor.totalOutstandingBalance === 0 &&
                          detailPayor.paymentStatus === 'Paid' ? (
                          <span className={styles.amountCleared}>Cleared (₱0.00)</span>
                        ) : (
                          <span className={styles.amountDue}>
                            ₱{fmtMoney(detailPayor.totalOutstandingBalance)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldLabel}>Total Paid</div>
                      <div className={styles.payorFieldValue}>
                        ₱{fmtMoney(detailPayor.totalPaid)}
                      </div>
                    </div>

                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldLabel}>Unpaid Years</div>
                      <div className={styles.payorFieldValue}>
                        {detailPayor.totalUnpaidYears > 0 ? (
                          <span>
                            {detailPayor.totalUnpaidYears}{' '}
                            {detailPayor.totalUnpaidYears === 1 ? 'year' : 'years'}
                          </span>
                        ) : (
                          <span className={styles.amountCleared}>Up to date</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className={styles.payorSubSectionLabel}>
                    Payment History ({paymentHistoryList.length})
                  </div>

                  {paymentHistoryList.length === 0 ? (
                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldMuted}>
                        No payment transactions recorded for this payor yet.
                      </div>
                    </div>
                  ) : (
                    <div className={styles.payorModalTableWrap}>
                      <table className={styles.subTable}>
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Deceased Person</th>
                            <th>Period</th>
                            <th>Method</th>
                            <th>Receipt / Ref</th>
                            <th style={{ textAlign: 'right' }}>Amount Paid</th>
                          </tr>
                        </thead>
                        <tbody>
                          {paymentHistoryList.map((tx) => (
                            <tr key={tx.id}>
                              <td>{tx.datePaid || '—'}</td>
                              <td>
                                <strong>{tx.deceasedName}</strong>
                              </td>
                              <td>{tx.yearCoveredLabel}</td>
                              <td>{tx.method}</td>
                              <td>
                                <span className={styles.payorRefTag}>
                                  {tx.orNo ? `OR #${tx.orNo}` : tx.ref}
                                </span>
                              </td>
                              <td className={styles.amountCell}>₱{fmtMoney(tx.amountPaid)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Section 4: Recent SMS Activity */}
                <div className={styles.payorSectionCard}>
                  <div className={styles.payorSectionHeader}>
                    <div className={styles.payorSectionHeaderLeft}>
                      <span className={styles.payorSectionNum}>4</span>
                      <div>
                        <h4 className={styles.payorSectionTitle}>
                          Recent SMS Notifications ({detailPayor.smsCount})
                        </h4>
                        <p className={styles.payorSectionDesc}>
                          Message history dispatched to this payor
                        </p>
                      </div>
                    </div>
                  </div>

                  {detailPayor.recentSmsLogs.length === 0 ? (
                    <div className={styles.payorFieldTile}>
                      <div className={styles.payorFieldMuted}>
                        No SMS notifications sent to this payor yet.
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {detailPayor.recentSmsLogs.map((log) => (
                        <div key={log.id} className={styles.payorFieldTile}>
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              gap: '8px',
                              flexWrap: 'wrap',
                            }}
                          >
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                              {renderSmsBadge(log.status)}
                              <span className={styles.entityChip}>{fmtSmsTypeLabel(log.type)}</span>
                              {log.deceasedName && (
                                <span className={styles.entityChip}>{log.deceasedName}</span>
                              )}
                            </div>
                            <span className={styles.fieldHint}>{fmtDateTime(log.createdAt)}</span>
                          </div>
                          <div style={{ marginTop: '6px', fontSize: '0.8rem', lineHeight: 1.45 }}>
                            {log.message}
                          </div>
                          {log.errorMessage && (
                            <div className={styles.fieldError} style={{ marginTop: '4px' }}>
                              Error: {log.errorMessage}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Fixed Sticky Modal Footer */}
              <div className={styles.payorModalFooter}>
                <div className={styles.payorModalFooterLeft}>
                  <button
                    type="button"
                    className={styles.payorFooterOutlineGold}
                    disabled={isSmsDisabled}
                    title={
                      isSmsDisabled
                        ? 'SMS sending is currently disabled'
                        : `Compose SMS for ${detailPayor.payorName}`
                    }
                    onClick={() => {
                      const target = detailPayor;
                      setDetailPayor(null);
                      loadPayorIntoComposer(target);
                    }}
                  >
                    {isSmsDisabled ? 'SMS Disabled' : 'Send SMS →'}
                  </button>
                  <Link
                    href={`/admin/payment-records?search=${encodeURIComponent(detailPayor.payorName)}`}
                    className={styles.btnSecondary}
                    style={{ textDecoration: 'none' }}
                  >
                    Open Payment Records →
                  </Link>
                </div>
                <div className={styles.payorModalFooterRight}>
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    onClick={() => setDetailPayor(null)}
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* =====================================================================
          MODAL 3: SMS LOG DETAIL + LIVE STATUS SYNC
         ===================================================================== */}
      {viewDetailsLog && (
        <div className={styles.modalOverlay} onClick={() => setViewDetailsLog(null)}>
          <div className={styles.modalBox} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <h3>SMS Log Details</h3>
                <div className={styles.modalSub}>{fmtDateTime(viewDetailsLog.createdAt)}</div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setViewDetailsLog(null)}
              >
                ✕
              </button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.detailGrid}>
                <div className={styles.detailTile}>
                  <div className={styles.detailTileLabel}>Recipient</div>
                  <div className={styles.detailTileValue}>
                    {viewDetailsLog.recipientName || viewDetailsLog.payor?.name || 'Recipient'}
                  </div>
                </div>
                <div className={styles.detailTile}>
                  <div className={styles.detailTileLabel}>Contact</div>
                  <div className={`${styles.detailTileValue} ${styles.phoneMono}`}>
                    {fmtPhoneDisplay(viewDetailsLog.recipient)}
                  </div>
                </div>
                <div className={styles.detailTile}>
                  <div className={styles.detailTileLabel}>Status</div>
                  <div className={styles.detailTileValue}>{renderSmsBadge(viewDetailsLog.status)}</div>
                </div>
                <div className={styles.detailTile}>
                  <div className={styles.detailTileLabel}>Notification Type</div>
                  <div className={styles.detailTileValue}>{fmtSmsTypeLabel(viewDetailsLog.type)}</div>
                </div>
                <div className={styles.detailTile}>
                  <div className={styles.detailTileLabel}>Semaphore ID</div>
                  <div className={styles.detailTileValue}>{viewDetailsLog.semaphoreId || '—'}</div>
                </div>
                <div className={styles.detailTile}>
                  <div className={styles.detailTileLabel}>Sent By</div>
                  <div className={styles.detailTileValue}>{viewDetailsLog.sentBy || 'System'}</div>
                </div>
                <div className={styles.detailTile}>
                  <div className={styles.detailTileLabel}>Linked Deceased</div>
                  <div className={styles.detailTileValue}>
                    {viewDetailsLog.deceasedRecord
                      ? `${viewDetailsLog.deceasedRecord.NAME_OF_DECEASED} (${viewDetailsLog.deceasedRecord.REF_NO})`
                      : '—'}
                  </div>
                </div>
                <div className={styles.detailTile}>
                  <div className={styles.detailTileLabel}>Payor / Inquiry</div>
                  <div className={styles.detailTileValue}>
                    {viewDetailsLog.payor?.name || viewDetailsLog.inquiry?.APP_ID || '—'}
                  </div>
                </div>
              </div>

              <div className={styles.sectionLabel}>Message Content</div>
              <div className={styles.previewBubble}>{viewDetailsLog.message}</div>

              {viewDetailsLog.errorMessage && (
                <div className={styles.fieldError}>
                  <strong>Provider Response / Reason:</strong> {viewDetailsLog.errorMessage}
                </div>
              )}
            </div>

            <div
              className={styles.modalFooter}
              style={{ justifyContent: viewDetailsLog.semaphoreId ? 'space-between' : 'flex-end' }}
            >
              {viewDetailsLog.semaphoreId && (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  disabled={syncingLogId === viewDetailsLog.id}
                  onClick={async () => {
                    setSyncingLogId(viewDetailsLog.id);
                    try {
                      const res = await syncSmsDeliveryStatus(viewDetailsLog.id);
                      if (res.success && res.status) {
                        setViewDetailsLog((prev) => (prev ? { ...prev, status: res.status! } : null));
                        await Promise.all([fetchHistory(), fetchPayorTable(true), fetchStats(true)]);
                      } else {
                        alert(res.error || 'Could not refresh delivery status.');
                      }
                    } finally {
                      setSyncingLogId(null);
                    }
                  }}
                >
                  {syncingLogId === viewDetailsLog.id ? 'Checking Semaphore…' : 'Sync Live Status'}
                </button>
              )}
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() => setViewDetailsLog(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL 4: CONFIRM GLOBAL SMS ENABLE / DISABLE
         ===================================================================== */}
      {toggleConfirmTarget !== null && (
        <div
          className={styles.modalOverlay}
          onClick={() => !smsConfig.saving && setToggleConfirmTarget(null)}
        >
          <div
            className={styles.modalBox}
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-sms-toggle-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.modalHeader}>
              <div>
                <h3 id="confirm-sms-toggle-title">
                  {toggleConfirmTarget
                    ? 'Enable Global SMS Notifications?'
                    : 'Disable Global SMS Notifications?'}
                </h3>
                <div className={styles.modalSub}>
                  {toggleConfirmTarget
                    ? 'Confirm resuming outgoing SMS notifications via Semaphore.'
                    : 'Confirm temporarily stopping all outgoing SMS notifications across the system.'}
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                disabled={smsConfig.saving}
                onClick={() => setToggleConfirmTarget(null)}
              >
                ✕
              </button>
            </div>

            <div className={styles.modalBody}>
              {toggleConfirmTarget ? (
                <div className={styles.confirmListBox}>
                  <p style={{ margin: '0 0 10px 0' }}>
                    Turning <strong>SMS ON</strong> will immediately resume outgoing Semaphore SMS
                    delivery for:
                  </p>
                  <ul className={styles.confirmBullets}>
                    <li>Automatic SMS alerts when pending inquiries are approved or rejected</li>
                    <li>Automatic payment confirmation and burial record SMS notifications</li>
                    <li>Manual SMS messages and rental payment reminders</li>
                  </ul>
                  {creditInfo.creditBalance !== null && (
                    <p className={styles.confirmCreditNote}>
                      Current Semaphore balance:{' '}
                      <strong>{creditInfo.creditBalance.toLocaleString('en-PH')} credits</strong> (
                      {creditInfo.creditLabel}).
                    </p>
                  )}
                </div>
              ) : (
                <div className={styles.confirmListBoxWarn}>
                  <p style={{ margin: '0 0 10px 0' }}>
                    Turning <strong>SMS OFF</strong> will immediately block all outgoing SMS
                    requests on the server:
                  </p>
                  <ul className={styles.confirmBullets}>
                    <li>No SMS will be sent through Semaphore and zero credits will be consumed</li>
                    <li>Automatic inquiry approval SMS and payment SMS will be paused</li>
                    <li>Manual SMS sending will be disabled until turned back ON</li>
                    <li>
                      Blocked attempts are logged as <strong>Skipped – SMS Disabled</strong> while
                      inquiry approvals and payments continue working normally
                    </li>
                  </ul>
                </div>
              )}
            </div>

            <div className={styles.modalFooter}>
              <button
                type="button"
                className={styles.btnSecondary}
                disabled={smsConfig.saving}
                onClick={() => setToggleConfirmTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={toggleConfirmTarget ? styles.btnPrimary : styles.btnDangerSolid}
                disabled={smsConfig.saving}
                onClick={handleConfirmToggleSms}
              >
                {smsConfig.saving
                  ? 'Saving…'
                  : toggleConfirmTarget
                    ? 'Yes, Enable SMS'
                    : 'Yes, Disable SMS'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
