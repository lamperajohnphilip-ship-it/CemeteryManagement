'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import styles from './page.module.css';
import {
  getInquiries,
  createAdminInquiry,
  acceptInquiry,
  rejectInquiry,
  updateInquiryStatus,
  resendInquiryEmail,
  verifyDocument,
  sendInquirySms,
  retryInquiryApprovalSms,
  refreshInquirySmsStatuses,
  deleteInquiry,
  deleteAllInquiries,
} from '../../../actions/inquiry';
import { getDeceasedOptionsForSelect } from '../../../actions/deceased';
import {
  getAdminClientCache,
  setAdminClientCache,
  invalidateAdminClientCache,
} from '../../../../lib/admin-client-cache';
import { useDebouncedValue } from '../../../../lib/use-debounced-value';
import {
  buildInquiryStatusSms,
  calculateSmsSegments,
  getSmsDeliveryStatusInfo,
  isValidPhilippineNumber,
  normalizePhilippineNumber,
} from '../../../../lib/sms-utils';
import { isSafeDeathCertificateUrl } from '../../../../lib/death-cert-url';

interface InquiryEmailItem {
  id: string;
  emailType: string;
  status: string;
  subject: string;
  createdAt: string;
  errorMessage?: string | null;
}

interface InquirySmsItem {
  id: string;
  recipient?: string | null;
  status: string;
  type?: string | null;
  message: string;
  semaphoreId?: string | null;
  senderName?: string | null;
  errorMessage?: string | null;
  createdAt: string;
}

interface Inquiry {
  id: number;
  ref: string;
  fullName: string;
  email: string;
  emailVerified: boolean;
  emailVerifiedAt?: string;
  phone: string;
  relation: string;
  barangayId?: number | null;
  barangayName?: string;
  purokId?: number | null;
  purokName?: string;
  address: string;
  deceased: string;
  plot: string;
  preferredDate?: string;
  preferredTime: string;
  reason: string;
  notes: string;
  remarks?: string;
  status: string;
  submittedAt?: string;
  deathCertificateMethod?: string;
  deathCertificateUrl?: string;
  deathCertificateFileName?: string;
  deathCertificateMime?: string;
  documentStatus: string;
  documentVerifiedAt?: string;
  documentVerifiedBy?: string;
  documentNotes?: string;
  emailLogs: InquiryEmailItem[];
  smsNotifications: InquirySmsItem[];
}

interface EmailLog {
  id: string;
  inquiryId?: number | null;
  inquiryAppId?: string | null;
  recipient: string;
  emailType: string;
  subject: string;
  status: string;
  sentAt?: string | null;
  errorMessage?: string | null;
  createdAt: string;
}

const DEFAULT_INQUIRY_TYPES = [
  'Payment Inquiries',
  'Burial',
  'Certificate for Transfer',
  'Other Inquiries',
];

function normalizeInquiryStatus(raw: string): 'pending' | 'approved' | 'completed' | 'rejected' | 'inprogress' {
  const s = (raw || '').toLowerCase().trim();
  if (s === 'accepted' || s === 'approved' || s === 'confirmed') return 'approved';
  if (s === 'completed') return 'completed';
  if (s === 'rejected') return 'rejected';
  if (s === 'inprogress' || s === 'in progress') return 'inprogress';
  return 'pending';
}

function getStatusLabel(status: string): string {
  const norm = normalizeInquiryStatus(status);
  if (norm === 'approved') return 'Approved';
  if (norm === 'completed') return 'Completed';
  if (norm === 'rejected') return 'Rejected';
  if (norm === 'inprogress') return 'In Progress';
  return 'Pending';
}

function formatDateShort(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
}

function formatDateTime(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isImageDoc(url?: string, mime?: string): boolean {
  if (!url) return false;
  return Boolean(mime?.includes('image') || /\.(jpg|jpeg|png|webp)$/i.test(url));
}

export default function InquiriesPage() {
  const cachedInquiries = getAdminClientCache<Inquiry[]>('inquiries:list', 120_000);
  const [inquiries, setInquiries] = useState<Inquiry[]>(cachedInquiries?.data ?? []);
  const [deceasedOptions, setDeceasedOptions] = useState<Array<{ id: string; name: string; plot: string }>>([]);
  const [isLoading, setIsLoading] = useState(!cachedInquiries);

  // Filters & Pagination
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebouncedValue(searchTerm, 180);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'completed' | 'rejected' | 'inprogress'>('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [docFilter, setDocFilter] = useState('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  // Actions & Toast
  const [processingId, setProcessingId] = useState<number | null>(null);
  const [syncingSmsInquiryId, setSyncingSmsInquiryId] = useState<number | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    type: 'success' | 'warning';
    resendAction?: { id: number; type: 'acceptance' | 'rejection' };
    smsRetryInquiryId?: number;
  } | null>(null);

  // Direct Inquiry SMS Modal
  const [smsModal, setSmsModal] = useState<{
    open: boolean;
    inquiryId: number | null;
    recipient: string;
    template: 'INQUIRY_UPDATE' | 'INQUIRY_APPROVED' | 'INQUIRY_REJECTED' | 'DOC_FOLLOWUP' | 'CUSTOM';
    message: string;
    sending: boolean;
    feedback: {
      type: 'success' | 'warning' | 'error';
      title: string;
      detail: string;
      status?: string;
      messageId?: string | null;
    } | null;
  }>({
    open: false,
    inquiryId: null,
    recipient: '',
    template: 'INQUIRY_UPDATE',
    message: '',
    sending: false,
    feedback: null,
  });

  // Modals
  const [viewModalId, setViewModalId] = useState<number | null>(null);
  const [adminDocNotes, setAdminDocNotes] = useState('');

  const [rejectModal, setRejectModal] = useState<{ open: boolean; id: number | null; reason: string }>({
    open: false,
    id: null,
    reason: '',
  });
  const [deleteModal, setDeleteModal] = useState<{ open: boolean; id: number | null }>({
    open: false,
    id: null,
  });
  const [deleteAllModalOpen, setDeleteAllModalOpen] = useState(false);
  const [deleteCategory, setDeleteCategory] = useState<string>('ALL');
  const [isDeletingAll, setIsDeletingAll] = useState(false);
  const [statusModal, setStatusModal] = useState<{ open: boolean; id: number | null; selected: string }>({
    open: false,
    id: null,
    selected: 'pending',
  });
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title: string } | null>(null);

  // Email Logs Modal
  const [emailLogsModal, setEmailLogsModal] = useState(false);
  const [emailLogs, setEmailLogs] = useState<EmailLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // New Inquiry Form Modal (Admin walk-in / phone intake)
  const [showNewModal, setShowNewModal] = useState(false);
  const [newForm, setNewForm] = useState({
    fullName: '',
    contact: '',
    email: '',
    relationship: 'Relative',
    address: '',
    reason: 'Burial',
    deceased: '',
    requestedPlot: '',
    burialDate: '',
    preferredTime: '',
    notes: '',
    certMethod: 'PHYSICAL' as 'UPLOAD' | 'PHYSICAL',
    certUrl: '',
    certFileName: '',
    certMime: '',
  });
  const [newFormErrors, setNewFormErrors] = useState<Record<string, string>>({});
  const [newFormErrorBanner, setNewFormErrorBanner] = useState('');
  const [isUploadingCert, setIsUploadingCert] = useState(false);
  const [isCreatingInquiry, setIsCreatingInquiry] = useState(false);
  const certInputRef = useRef<HTMLInputElement>(null);

  const showToast = (
    message: string,
    type: 'success' | 'warning' = 'success',
    resendAction?: { id: number; type: 'acceptance' | 'rejection' },
    smsRetryInquiryId?: number
  ) => {
    setToast({ message, type, resendAction, smsRetryInquiryId });
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);

  // Lazy-load lightweight deceased options ONLY when the New Inquiry modal opens
  const loadDeceasedOptionsIfNeeded = async () => {
    if (deceasedOptions.length > 0) return;
    try {
      const decRes = await getDeceasedOptionsForSelect();
      if (decRes.success && decRes.records) {
        setDeceasedOptions(
          decRes.records.map((d: any) => ({
            id: d.id,
            name: d.NAME_OF_DECEASED,
            plot: d.graveLocation || '',
          }))
        );
      }
    } catch {
      // Non-fatal
    }
  };

  const loadInquiries = async (force = false) => {
    const cached = !force ? getAdminClientCache<Inquiry[]>('inquiries:list', 120_000) : null;
    if (cached) {
      setInquiries(cached.data);
      setIsLoading(false);
      if (!cached.isStale) return;
    } else if (inquiries.length === 0) {
      setIsLoading(true);
    }

    if (force) {
      invalidateAdminClientCache('inquiries:list', 'overview:*', 'sms:*');
    }

    try {
      const res = await getInquiries();

      if (res.success && res.records) {
        const mapped: Inquiry[] = res.records.map((r: any) => ({
          id: r.id,
          ref: r.APP_ID,
          fullName: r.FAMILY_NAME,
          email: r.email || '',
          emailVerified: Boolean(r.emailVerified),
          emailVerifiedAt: r.emailVerifiedAt ? new Date(r.emailVerifiedAt).toISOString() : undefined,
          phone: r.CONTACT || '',
          relation: r.relationship || '',
          barangayId: r.barangayId ?? null,
          barangayName: r.barangay?.name || '',
          purokId: r.purokId ?? null,
          purokName: r.purok?.name || '',
          address:
            r.purok?.name && r.barangay?.name
              ? `${r.purok.name}, ${r.barangay.name}, Jasaan, Misamis Oriental`
              : r.address || '',
          deceased: r.DECEASED || '',
          plot: r.REQUESTED_PLOT || '',
          preferredDate: r.BURIAL_DATE ? new Date(r.BURIAL_DATE).toISOString().split('T')[0] : '',
          preferredTime: r.TIME || '',
          reason: r.reason || '',
          notes: r.notes || '',
          remarks: r.remarks || '',
          status: normalizeInquiryStatus(r.STATUS),
          submittedAt: r.createdAt ? new Date(r.createdAt).toISOString() : undefined,
          deathCertificateMethod: r.deathCertificateMethod || '',
          deathCertificateUrl: r.deathCertificateUrl || '',
          deathCertificateFileName: r.deathCertificateFileName || '',
          deathCertificateMime: r.deathCertificateMime || '',
          documentStatus:
            r.documentStatus ||
            (r.deathCertificateMethod === 'PHYSICAL'
              ? 'For Physical Submission'
              : 'Pending Verification'),
          documentVerifiedAt: r.documentVerifiedAt
            ? new Date(r.documentVerifiedAt).toISOString()
            : undefined,
          documentVerifiedBy: r.documentVerifiedBy || '',
          documentNotes: r.documentNotes || '',
          emailLogs: Array.isArray(r.emailLogs)
            ? r.emailLogs.map((el: any) => ({
                id: el.id,
                emailType: el.emailType,
                status: el.status,
                subject: el.subject,
                createdAt: new Date(el.createdAt).toISOString(),
                errorMessage: el.errorMessage,
              }))
            : [],
          smsNotifications: Array.isArray(r.smsNotifications)
            ? r.smsNotifications.map((sm: any) => ({
                id: sm.id,
                recipient: sm.recipient || null,
                status: sm.status,
                type: sm.type,
                message: sm.message,
                semaphoreId: sm.semaphoreId || null,
                senderName: sm.senderName || null,
                errorMessage: sm.errorMessage || null,
                createdAt: new Date(sm.createdAt).toISOString(),
              }))
            : [],
        }));
        setInquiries(mapped);
        setAdminClientCache('inquiries:list', mapped);
      } else if (res.message) {
        showToast(res.message, 'warning');
      }
    } catch (e: any) {
      showToast(e?.message || 'Failed to load inquiries.', 'warning');
    } finally {
      setIsLoading(false);
    }
  };

  const loadEmailLogs = async () => {
    setLoadingLogs(true);
    try {
      const res = await fetch('/api/admin/email-logs?limit=60');
      const data = await res.json();
      if (data.success && data.logs) setEmailLogs(data.logs);
    } catch (_) {
    } finally {
      setLoadingLogs(false);
    }
  };

  useEffect(() => {
    loadInquiries();
  }, []);

  // Unique inquiry types from DB + defaults
  const inquiryTypeOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_INQUIRY_TYPES);
    for (const item of inquiries) {
      if (item.reason) set.add(item.reason);
    }
    return Array.from(set);
  }, [inquiries]);

  // Filtering
  const filteredInquiries = useMemo(() => {
    const q = debouncedSearchTerm.toLowerCase().trim();
    return inquiries.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (typeFilter !== 'all' && a.reason !== typeFilter) return false;
      if (docFilter !== 'all') {
        if (docFilter === 'UPLOAD' || docFilter === 'PHYSICAL') {
          if (a.deathCertificateMethod !== docFilter) return false;
        } else if (a.documentStatus !== docFilter) {
          return false;
        }
      }
      if (q) {
        const match =
          a.ref.toLowerCase().includes(q) ||
          a.fullName.toLowerCase().includes(q) ||
          a.phone.toLowerCase().includes(q) ||
          a.email.toLowerCase().includes(q) ||
          a.deceased.toLowerCase().includes(q) ||
          a.reason.toLowerCase().includes(q) ||
          a.documentStatus.toLowerCase().includes(q) ||
          (a.deathCertificateFileName || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [inquiries, statusFilter, typeFilter, docFilter, debouncedSearchTerm]);

  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearchTerm, statusFilter, typeFilter, docFilter]);

  const hasActiveFilters =
    searchTerm.trim() !== '' ||
    statusFilter !== 'all' ||
    typeFilter !== 'all' ||
    docFilter !== 'all';

  const resetFilters = () => {
    setSearchTerm('');
    setStatusFilter('all');
    setTypeFilter('all');
    setDocFilter('all');
  };

  // Pagination
  const totalPages = Math.max(1, Math.ceil(filteredInquiries.length / rowsPerPage));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * rowsPerPage;
  const pageItems = filteredInquiries.slice(startIdx, startIdx + rowsPerPage);
  const showingStart = filteredInquiries.length === 0 ? 0 : startIdx + 1;
  const showingEnd = Math.min(startIdx + rowsPerPage, filteredInquiries.length);

  // Badge renderers
  const renderStatusBadge = (status: string) => {
    const norm = normalizeInquiryStatus(status);
    const cls =
      norm === 'approved'
        ? styles.stApproved
        : norm === 'completed'
          ? styles.stCompleted
          : norm === 'rejected'
            ? styles.stRejected
            : norm === 'inprogress'
              ? styles.stInProgress
              : styles.stPending;
    return (
      <span className={`${styles.statusBadge} ${cls}`}>
        <span className={styles.statusDot} />
        {getStatusLabel(norm)}
      </span>
    );
  };

  const renderDocStatusBadge = (docStatus: string) => {
    const cls =
      docStatus === 'Verified'
        ? styles.docVerified
        : docStatus === 'Rejected'
          ? styles.docRejected
          : docStatus === 'For Physical Submission'
            ? styles.docPhysical
            : styles.docPending;
    return <span className={`${styles.docBadge} ${cls}`}>{docStatus}</span>;
  };

  // Build Inquiry SMS preset text
  const buildSmsPresetForInquiry = (
    inq: Inquiry,
    tpl: 'INQUIRY_UPDATE' | 'INQUIRY_APPROVED' | 'INQUIRY_REJECTED' | 'DOC_FOLLOWUP' | 'CUSTOM'
  ): string => {
    if (tpl === 'CUSTOM') return '';
    if (tpl === 'DOC_FOLLOWUP') {
      return `Hi ${inq.fullName}, regarding your inquiry (Ref: ${inq.ref}${inq.deceased ? ` for ${inq.deceased}` : ''}): please submit or verify the required Death Certificate at Jasaan Cemetery Office. Thank you.`;
    }
    const statusArg =
      tpl === 'INQUIRY_APPROVED'
        ? 'Approved'
        : tpl === 'INQUIRY_REJECTED'
          ? 'Rejected'
          : getStatusLabel(inq.status);
    return buildInquiryStatusSms({
      applicantName: inq.fullName,
      appId: inq.ref,
      status: statusArg,
      deceasedName: inq.deceased || null,
      scheduleDate: inq.preferredDate ? formatDateShort(inq.preferredDate) : null,
      scheduleTime: inq.preferredTime || null,
      reasonOrNote: inq.remarks || null,
    });
  };

  const openInquirySmsModal = (inq: Inquiry) => {
    const defaultTpl: 'INQUIRY_UPDATE' | 'INQUIRY_APPROVED' | 'INQUIRY_REJECTED' =
      inq.status === 'approved'
        ? 'INQUIRY_APPROVED'
        : inq.status === 'rejected'
          ? 'INQUIRY_REJECTED'
          : 'INQUIRY_UPDATE';

    setSmsModal({
      open: true,
      inquiryId: inq.id,
      recipient: inq.phone || '',
      template: defaultTpl,
      message: buildSmsPresetForInquiry(inq, defaultTpl),
      sending: false,
      feedback: null,
    });
  };

  const handleRefreshInquirySms = async (inquiryId: number, silent: boolean = false) => {
    setSyncingSmsInquiryId(inquiryId);
    try {
      const res = await refreshInquirySmsStatuses(inquiryId);
      if (res.success) {
        if (Array.isArray(res.logs)) {
          const mappedLogs: InquirySmsItem[] = res.logs.map((sm: any) => ({
            id: sm.id,
            recipient: sm.recipient || null,
            status: sm.status,
            type: sm.type,
            message: sm.message,
            semaphoreId: sm.semaphoreId || null,
            senderName: sm.senderName || null,
            errorMessage: sm.errorMessage || null,
            createdAt: new Date(sm.createdAt).toISOString(),
          }));
          setInquiries((prev) =>
            prev.map((item) =>
              item.id === inquiryId ? { ...item, smsNotifications: mappedLogs } : item
            )
          );
        }
        if (!silent) {
          showToast(
            res.checkedCount === 0
              ? 'All SMS notifications for this inquiry already have final provider statuses.'
              : res.updatedCount > 0
                ? `Updated ${res.updatedCount} SMS delivery status(es) from Semaphore.`
                : `Checked ${res.checkedCount} pending SMS record(s) with Semaphore (still processing).`,
            'success'
          );
        }
      } else if (!silent) {
        showToast(res.error || 'Could not refresh SMS statuses from Semaphore.', 'warning');
      }
    } catch (e: any) {
      if (!silent) {
        showToast(e?.message || 'Error refreshing SMS status.', 'warning');
      }
    } finally {
      setSyncingSmsInquiryId(null);
    }
  };

  const handleSendDirectInquirySms = async (allowDuplicate: boolean = false) => {
    if (!smsModal.inquiryId || smsModal.sending) return;
    const rawPhone = smsModal.recipient.trim();
    if (!rawPhone) {
      setSmsModal((prev) => ({
        ...prev,
        feedback: {
          type: 'error',
          title: 'Missing Phone Number',
          detail: 'Enter the recipient Philippine mobile number (e.g., 0917 123 4567).',
        },
      }));
      return;
    }
    if (!isValidPhilippineNumber(rawPhone)) {
      setSmsModal((prev) => ({
        ...prev,
        feedback: {
          type: 'error',
          title: 'Invalid Philippine Mobile Number',
          detail: `"${rawPhone}" is not a valid 11-digit PH mobile number. Use 09XXXXXXXXX or +639XXXXXXXXX.`,
        },
      }));
      return;
    }
    if (!smsModal.message.trim()) {
      setSmsModal((prev) => ({
        ...prev,
        feedback: {
          type: 'error',
          title: 'Message Required',
          detail: 'Enter the SMS message content before sending.',
        },
      }));
      return;
    }

    const targetId = smsModal.inquiryId;
    setSmsModal((prev) => ({ ...prev, sending: true, feedback: null }));

    try {
      const res = await sendInquirySms({
        inquiryId: targetId,
        message: smsModal.message.trim(),
        recipientOverride: rawPhone,
        type: smsModal.template === 'DOC_FOLLOWUP' ? 'INQUIRY_UPDATE' : smsModal.template,
        allowDuplicate,
      });

      await loadInquiries(true);

      if (res.success) {
        const statusInfo = getSmsDeliveryStatusInfo(res.status);
        setSmsModal((prev) => ({
          ...prev,
          sending: false,
          feedback: {
            type: 'success',
            title: `SMS ${statusInfo.label}`,
            detail:
              res.message ||
              `Accepted by Semaphore for ${res.recipient} (Status: ${res.status || 'Pending'}).`,
            status: res.status,
            messageId: res.messageId || null,
          },
        }));

        // Poll Semaphore once after 3.5 seconds so Pending/Queued updates to Sent/Failed automatically
        if (res.status === 'Pending' || res.status === 'Queued') {
          setTimeout(() => {
            handleRefreshInquirySms(targetId, true);
          }, 3500);
        }
      } else {
        setSmsModal((prev) => ({
          ...prev,
          sending: false,
          feedback: {
            type:
              res.duplicatePrevented ||
              res.unconfigured ||
              res.disabled ||
              res.insufficientCredits ||
              res.skipped
                ? 'warning'
                : 'error',
            title: res.duplicatePrevented
              ? 'Duplicate SMS Prevented'
              : res.unconfigured
                ? 'SMS Gateway Not Configured'
                : res.disabled
                  ? 'SMS Sending Disabled'
                  : res.insufficientCredits
                    ? 'Insufficient Semaphore Credits'
                    : 'SMS Sending Failed',
            detail: res.error || 'Semaphore rejected or failed to accept this SMS.',
            status: res.status || 'Failed',
            messageId: res.messageId || null,
          },
        }));
      }
    } catch (e: any) {
      setSmsModal((prev) => ({
        ...prev,
        sending: false,
        feedback: {
          type: 'error',
          title: 'SMS Request Error',
          detail: e?.message || 'Unexpected error contacting SMS service.',
        },
      }));
    }
  };

  const handleRetryApprovalSms = async (id: number) => {
    const target = inquiries.find((i) => i.id === id);
    setProcessingId(id);
    try {
      const res: any = await retryInquiryApprovalSms(id);
      await loadInquiries(true);
      if (res.success) {
        const st = getSmsDeliveryStatusInfo(res.status);
        showToast(
          res.message ||
            `Approval SMS retry ${st.label} for ${res.recipient || target?.phone || 'requester'}.`,
          'success'
        );
        if (res.status === 'Pending' || res.status === 'Queued') {
          setTimeout(() => handleRefreshInquirySms(id, true), 3500);
        }
      } else {
        showToast(
          res.error || 'Failed to retry approval SMS.',
          'warning',
          undefined,
          res.alreadySent ? undefined : id
        );
      }
    } catch (e: any) {
      showToast(e?.message || 'Error retrying approval SMS.', 'warning', undefined, id);
    } finally {
      setProcessingId(null);
    }
  };

  // Inquiry Actions
  const handleApprove = async (id: number) => {
    const target = inquiries.find((i) => i.id === id);
    if (!target || processingId !== null) return;
    setProcessingId(id);
    try {
      const res: any = await acceptInquiry(id);
      if (res.success) {
        await loadInquiries(true);
        const parts: string[] = [`Inquiry ${target.ref} approved.`];
        if (res.emailSent) parts.push(`Email sent to ${target.email}.`);
        else if (res.emailError) parts.push(`Email failed: ${res.emailError}`);

        if (res.smsAlreadySent) {
          const st = getSmsDeliveryStatusInfo(res.smsStatus);
          parts.push(`Approval SMS already sent (${st.label}).`);
        } else if (res.smsTriggered) {
          if (res.smsSent) {
            const st = getSmsDeliveryStatusInfo(res.smsStatus);
            parts.push(`Automatic approval SMS ${st.label} for ${res.smsRecipient || target.phone}.`);
            if (res.smsStatus === 'Pending' || res.smsStatus === 'Queued') {
              setTimeout(() => handleRefreshInquirySms(id, true), 3500);
            }
          } else if (res.smsDisabled) {
            parts.push('Approval SMS skipped (SMS sending is disabled).');
          } else if (res.smsInsufficientCredits) {
            parts.push('Approval SMS skipped (insufficient Semaphore credits).');
          } else {
            parts.push(`Approval SMS NOT SENT: ${res.smsError || 'Provider rejected SMS.'}`);
          }
        }

        const hasFailure = Boolean(res.emailError || res.smsCanRetry || (res.smsTriggered && !res.smsSent));
        showToast(
          parts.join(' '),
          hasFailure ? 'warning' : 'success',
          !res.emailSent && target.email ? { id, type: 'acceptance' } : undefined,
          res.smsCanRetry || (res.smsTriggered && !res.smsSent) ? id : undefined
        );
      } else {
        showToast(res.message || 'Failed to approve inquiry.', 'warning');
      }
    } catch (e: any) {
      showToast(e?.message || 'Error approving inquiry.', 'warning');
    } finally {
      setProcessingId(null);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteModal.id || processingId !== null) return;
    const target = inquiries.find((i) => i.id === deleteModal.id);
    if (!target) {
      setDeleteModal({ open: false, id: null });
      return;
    }
    setProcessingId(deleteModal.id);
    try {
      const res: any = await deleteInquiry(deleteModal.id);
      if (res.success) {
        setDeleteModal({ open: false, id: null });
        if (viewModalId === target.id) {
          setViewModalId(null);
        }
        invalidateAdminClientCache('inquiries');
        await loadInquiries(true);
        showToast(res.message || `Inquiry ${target.ref} deleted.`, 'success');
      } else {
        showToast(res.message || 'Failed to delete inquiry.', 'warning');
      }
    } catch (e: any) {
      showToast(e?.message || 'Error deleting inquiry.', 'warning');
    } finally {
      setProcessingId(null);
    }
  };

  const handleDeleteAllConfirm = async () => {
    if (isDeletingAll || processingId !== null) return;
    setIsDeletingAll(true);
    try {
      const res: any = await deleteAllInquiries(deleteCategory);
      if (res.success) {
        setDeleteAllModalOpen(false);
        setDeleteCategory('ALL');
        setViewModalId(null);
        invalidateAdminClientCache('inquiries');
        await loadInquiries(true);
        showToast(res.message || 'Selected inquiries have been deleted.', 'success');
      } else {
        showToast(res.message || 'Failed to delete inquiries.', 'warning');
      }
    } catch (e: any) {
      showToast(e?.message || 'Error deleting inquiries.', 'warning');
    } finally {
      setIsDeletingAll(false);
    }
  };

  const handleRejectConfirm = async () => {
    if (!rejectModal.id || processingId !== null) return;
    const target = inquiries.find((i) => i.id === rejectModal.id);
    if (!target) return;
    setProcessingId(rejectModal.id);
    try {
      const res: any = await rejectInquiry(rejectModal.id, rejectModal.reason);
      if (res.success) {
        setRejectModal({ open: false, id: null, reason: '' });
        await loadInquiries(true);
        const parts: string[] = [`Inquiry ${target.ref} rejected.`];
        if (res.emailSent) parts.push(`Email sent to ${target.email}.`);
        else if (res.emailError) parts.push(`Email failed: ${res.emailError}`);

        if (target.phone) {
          if (res.smsSent) {
            const st = getSmsDeliveryStatusInfo(res.smsStatus);
            parts.push(`SMS ${st.label} for ${res.smsRecipient || target.phone}.`);
            if (res.smsStatus === 'Pending' || res.smsStatus === 'Queued') {
              setTimeout(() => handleRefreshInquirySms(target.id, true), 3500);
            }
          } else if (res.smsDisabled) {
            parts.push('SMS skipped (SMS sending is disabled).');
          } else if (res.smsInsufficientCredits) {
            parts.push('SMS skipped (insufficient Semaphore credits).');
          } else {
            parts.push(`SMS NOT SENT: ${res.smsError || 'Provider rejected SMS.'}`);
          }
        }

        const hasFailure = Boolean(res.emailError || (target.phone && !res.smsSent));
        showToast(
          parts.join(' '),
          hasFailure ? 'warning' : 'success',
          !res.emailSent && target.email ? { id: target.id, type: 'rejection' } : undefined
        );
      } else {
        showToast(res.message || 'Failed to reject inquiry.', 'warning');
      }
    } catch (e: any) {
      showToast(e?.message || 'Error rejecting inquiry.', 'warning');
    } finally {
      setProcessingId(null);
    }
  };

  const handleMarkCompleted = async (id: number) => {
    if (processingId !== null) return;
    const target = inquiries.find((i) => i.id === id);
    if (!target) return;
    setProcessingId(id);
    try {
      const res = await updateInquiryStatus(id, 'Completed');
      if (res.success) {
        await loadInquiries(true);
        showToast(`Inquiry ${target.ref} marked as Completed.`);
      } else {
        showToast(res.message || 'Failed to update status.', 'warning');
      }
    } catch (e: any) {
      showToast(e?.message || 'Error updating status.', 'warning');
    } finally {
      setProcessingId(null);
    }
  };

  const handleStatusModalSave = async () => {
    if (!statusModal.id || processingId !== null) return;
    const target = inquiries.find((i) => i.id === statusModal.id);
    if (!target) return;
    setProcessingId(statusModal.id);
    try {
      const res: any = await updateInquiryStatus(statusModal.id, statusModal.selected);
      if (res.success) {
        setStatusModal({ open: false, id: null, selected: 'pending' });
        await loadInquiries(true);
        const smsFailed = Boolean(res.smsError);
        const emailFailed = Boolean(res.emailError);
        showToast(
          res.message || `Status updated to ${getStatusLabel(statusModal.selected)}.`,
          smsFailed || emailFailed ? 'warning' : 'success',
          undefined,
          smsFailed && statusModal.selected === 'approved' ? target.id : undefined
        );
      } else {
        showToast(res.message || 'Failed to update status.', 'warning');
      }
    } catch (e: any) {
      showToast(e?.message || 'Error updating status.', 'warning');
    } finally {
      setProcessingId(null);
    }
  };

  const handleVerifyDocument = async (
    id: number,
    status: 'Verified' | 'Rejected' | 'Pending Verification' | 'For Physical Submission',
    notes?: string
  ) => {
    setProcessingId(id);
    try {
      const res = await verifyDocument(id, status, notes);
      if (res.success) {
        await loadInquiries(true);
        showToast(`Death Certificate status updated to "${status}".`);
      } else {
        showToast(res.message || 'Failed to update requirement status.', 'warning');
      }
    } catch (e: any) {
      showToast(e?.message || 'Error updating requirement status.', 'warning');
    } finally {
      setProcessingId(null);
    }
  };

  const handleResendEmail = async (id: number, type: 'acceptance' | 'rejection' | 'receipt') => {
    setProcessingId(id);
    try {
      const res = await resendInquiryEmail(id, type);
      showToast(res.message || 'Email processed.', res.success ? 'success' : 'warning');
      if (res.success) await loadInquiries(true);
    } catch (e: any) {
      showToast(e?.message || 'Failed to resend email.', 'warning');
    } finally {
      setProcessingId(null);
    }
  };

  // New Inquiry Upload & Submit
  const handleCertFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingCert(true);
    setNewFormErrorBanner('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/inquiries/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setNewFormErrors((prev) => ({
          ...prev,
          certFile: data.message || 'Failed to upload document.',
        }));
        return;
      }
      setNewForm((prev) => ({
        ...prev,
        certMethod: 'UPLOAD',
        certUrl: data.url,
        certFileName: data.fileName,
        certMime: data.mime,
      }));
      setNewFormErrors((prev) => {
        const next = { ...prev };
        delete next.certFile;
        return next;
      });
    } catch (err: any) {
      setNewFormErrors((prev) => ({
        ...prev,
        certFile: err?.message || 'Upload failed.',
      }));
    } finally {
      setIsUploadingCert(false);
      if (certInputRef.current) certInputRef.current.value = '';
    }
  };

  const openNewInquiryModal = () => {
    setNewForm({
      fullName: '',
      contact: '',
      email: '',
      relationship: 'Relative',
      address: '',
      reason: 'Burial',
      deceased: '',
      requestedPlot: '',
      burialDate: '',
      preferredTime: '',
      notes: '',
      certMethod: 'PHYSICAL',
      certUrl: '',
      certFileName: '',
      certMime: '',
    });
    setNewFormErrors({});
    setNewFormErrorBanner('');
    setShowNewModal(true);
    loadDeceasedOptionsIfNeeded();
  };

  const handleCreateAdminInquiry = async () => {
    const errs: Record<string, string> = {};
    if (!newForm.fullName.trim()) errs.fullName = 'Requester full name is required.';
    if (!newForm.contact.trim()) errs.contact = 'Contact number is required.';
    if (newForm.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newForm.email.trim())) {
      errs.email = 'Enter a valid email address.';
    }
    if (!newForm.reason.trim()) errs.reason = 'Inquiry type / subject is required.';
    if (newForm.certMethod === 'UPLOAD' && !newForm.certUrl) {
      errs.certFile = 'Upload a Death Certificate file or choose physical submission.';
    }

    if (Object.keys(errs).length > 0) {
      setNewFormErrors(errs);
      setNewFormErrorBanner('Please complete the highlighted required fields.');
      return;
    }

    setNewFormErrors({});
    setNewFormErrorBanner('');
    setIsCreatingInquiry(true);
    try {
      const res = await createAdminInquiry({
        FAMILY_NAME: newForm.fullName.trim(),
        CONTACT: newForm.contact.trim(),
        email: newForm.email.trim() || undefined,
        relationship: newForm.relationship.trim() || 'Relative',
        address: newForm.address.trim() || undefined,
        reason: newForm.reason.trim(),
        DECEASED: newForm.deceased.trim() || undefined,
        REQUESTED_PLOT: newForm.requestedPlot.trim() || undefined,
        BURIAL_DATE: newForm.burialDate || undefined,
        TIME: newForm.preferredTime.trim() || undefined,
        notes: newForm.notes.trim() || undefined,
        deathCertificateMethod: newForm.certMethod,
        deathCertificateUrl: newForm.certMethod === 'UPLOAD' ? newForm.certUrl : null,
        deathCertificateFileName: newForm.certMethod === 'UPLOAD' ? newForm.certFileName : null,
        deathCertificateMime: newForm.certMethod === 'UPLOAD' ? newForm.certMime : null,
      });

      if (!res.success) {
        setNewFormErrorBanner(res.message || 'Failed to log inquiry.');
        return;
      }

      setShowNewModal(false);
      await loadInquiries(true);
      showToast(res.message || 'Inquiry logged successfully.');
    } catch (e: any) {
      setNewFormErrorBanner(e?.message || 'Unexpected error creating inquiry.');
    } finally {
      setIsCreatingInquiry(false);
    }
  };

  // Export CSV
  const exportCSV = () => {
    if (filteredInquiries.length === 0) {
      showToast('No inquiries to export.', 'warning');
      return;
    }
    const headers = [
      'INQUIRY ID',
      'REQUESTER NAME',
      'CONTACT NUMBER',
      'EMAIL',
      'RELATIONSHIP',
      'BARANGAY',
      'PUROK',
      'HOME ADDRESS',
      'INQUIRY TYPE',
      'RELATED DECEASED',
      'REQUESTED PLOT',
      'DEATH CERT METHOD',
      'DEATH CERT STATUS',
      'DATE SUBMITTED',
      'INQUIRY STATUS',
      'NOTES',
    ];
    const rows = filteredInquiries.map((a) =>
      [
        a.ref,
        a.fullName,
        a.phone,
        a.email,
        a.relation || 'Relative',
        a.barangayName || '—',
        a.purokName || '—',
        a.address || '—',
        a.reason,
        a.deceased,
        a.plot,
        a.deathCertificateMethod || '—',
        a.documentStatus,
        formatDateShort(a.submittedAt),
        getStatusLabel(a.status),
        a.notes,
      ]
        .map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`)
        .join(',')
    );
    const csv = [headers.map((h) => `"${h}"`).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `inquiries_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const viewApp = useMemo(
    () => (viewModalId !== null ? inquiries.find((i) => i.id === viewModalId) || null : null),
    [viewModalId, inquiries]
  );
  const smsApp = useMemo(
    () => (smsModal.inquiryId !== null ? inquiries.find((i) => i.id === smsModal.inquiryId) || null : null),
    [smsModal.inquiryId, inquiries]
  );
  const rejectApp = useMemo(
    () => (rejectModal.id !== null ? inquiries.find((i) => i.id === rejectModal.id) || null : null),
    [rejectModal.id, inquiries]
  );

  const deleteApp = useMemo(
    () => (deleteModal.id !== null ? inquiries.find((i) => i.id === deleteModal.id) || null : null),
    [deleteModal.id, inquiries]
  );
  const deleteCategoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const item of inquiries) {
      const key = (item.reason || '').trim().toLowerCase();
      counts[key] = (counts[key] || 0) + 1;
    }
    return counts;
  }, [inquiries]);

  const deleteTargetCount = useMemo(() => {
    if (deleteCategory === 'ALL') return inquiries.length;
    return deleteCategoryCounts[deleteCategory.trim().toLowerCase()] || 0;
  }, [deleteCategory, deleteCategoryCounts, inquiries.length]);

  const statusApp = useMemo(
    () => (statusModal.id !== null ? inquiries.find((i) => i.id === statusModal.id) || null : null),
    [statusModal.id, inquiries]
  );

  // Automatically sync pending/queued Semaphore statuses whenever an Inquiry Details modal opens
  useEffect(() => {
    if (!viewApp) return;
    const hasPending = viewApp.smsNotifications.some(
      (s) => s.semaphoreId && (s.status === 'Pending' || s.status === 'Queued')
    );
    if (hasPending) {
      handleRefreshInquirySms(viewApp.id, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewModalId]);

  return (
    <div className={styles.pageWrap}>
      {/* Page Header */}
      <div className={styles.headerRow}>
        <div className={styles.titleBlock}>
          <h3>Inquiry Management</h3>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.btnDanger}
            disabled={inquiries.length === 0 || isDeletingAll || processingId !== null}
            onClick={() => {
              setDeleteCategory('ALL');
              setDeleteAllModalOpen(true);
            }}
          >
            Delete All
          </button>
        </div>
      </div>

      {/* Feedback Toast */}
      {toast && (
        <div
          className={`${styles.toastBanner} ${toast.type === 'warning' ? styles.toastWarning : ''}`}
        >
          <span>{toast.message}</span>
          <div className={styles.toastActions}>
            {toast.resendAction && (
              <button
                type="button"
                className={`${styles.btnGold} ${styles.btnCompact}`}
                onClick={() =>
                  toast.resendAction &&
                  handleResendEmail(toast.resendAction.id, toast.resendAction.type)
                }
              >
                Retry Email
              </button>
            )}
            {toast.smsRetryInquiryId && (
              <>
                <button
                  type="button"
                  className={`${styles.btnGold} ${styles.btnCompact}`}
                  disabled={processingId !== null}
                  onClick={() => toast.smsRetryInquiryId && handleRetryApprovalSms(toast.smsRetryInquiryId)}
                >
                  Retry Approval SMS
                </button>
                <button
                  type="button"
                  className={`${styles.btnOutline} ${styles.btnCompact}`}
                  onClick={() => {
                    const found = inquiries.find((i) => i.id === toast.smsRetryInquiryId);
                    if (found) openInquirySmsModal(found);
                  }}
                >
                  Edit / Send SMS
                </button>
              </>
            )}
            <button
              type="button"
              className={`${styles.btnGhost} ${styles.btnCompact}`}
              onClick={() => setToast(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Unified Search & Filter Toolbar */}
      <div className={styles.toolbarCard}>
        <div className={styles.toolbarTop}>
          <div className={styles.filterField}>
            <label htmlFor="inq-search">Search Inquiries</label>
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
                id="inq-search"
                type="text"
                className={styles.searchInput}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search Inquiry ID, requester, contact, deceased, subject..."
              />
              {searchTerm && (
                <button
                  type="button"
                  className={styles.searchClear}
                  onClick={() => setSearchTerm('')}
                  title="Clear search"
                >
                  ×
                </button>
              )}
            </div>
          </div>

          <div className={styles.filterField}>
            <label htmlFor="inq-type-filter">Inquiry Type</label>
            <select
              id="inq-type-filter"
              className={styles.filterSelect}
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
            >
              <option value="all">All Inquiry Types</option>
              {inquiryTypeOptions.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div className={styles.filterField}>
            <label htmlFor="inq-status-filter">Inquiry Status</label>
            <select
              id="inq-status-filter"
              className={styles.filterSelect}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="completed">Completed</option>
              <option value="inprogress">In Progress</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>

          <div className={styles.filterField}>
            <label htmlFor="inq-doc-filter">Death Certificate Status</label>
            <select
              id="inq-doc-filter"
              className={styles.filterSelect}
              value={docFilter}
              onChange={(e) => setDocFilter(e.target.value)}
            >
              <option value="all">All Requirement Statuses</option>
              <option value="Pending Verification">Pending Verification</option>
              <option value="Verified">Verified</option>
              <option value="For Physical Submission">For Physical Submission</option>
              <option value="Rejected">Rejected Document</option>
              <option value="UPLOAD">Digital Upload Only</option>
              <option value="PHYSICAL">Physical Copy Only</option>
            </select>
          </div>

          {hasActiveFilters && (
            <button type="button" className={styles.btnGhost} onClick={resetFilters}>
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Main 9-Column Inquiry Table */}
      <div className={styles.panel}>
        <div className={styles.panelHead}>
          <div className={styles.panelHeadTitle}>
            <h4>Inquiry Submissions</h4>
          </div>
        </div>

        <div className={styles.tableWrapper}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th className={`${styles.th} ${styles.colId}`}>Inquiry ID</th>
                <th className={`${styles.th} ${styles.colRequester}`}>Requester Name</th>
                <th className={`${styles.th} ${styles.colContact}`}>Contact Number</th>
                <th className={`${styles.th} ${styles.colType}`}>Inquiry Type / Subject</th>
                <th className={`${styles.th} ${styles.colDeceased}`}>Related Deceased</th>
                <th className={`${styles.th} ${styles.colCert}`}>Death Certificate</th>
                <th className={`${styles.th} ${styles.colDate}`}>Date Submitted</th>
                <th className={`${styles.th} ${styles.colStatus}`}>Inquiry Status</th>
                <th className={`${styles.th} ${styles.colActions} ${styles.thCenter}`}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={9} className={styles.loadingCell}>
                    Loading inquiries…
                  </td>
                </tr>
              ) : (
                pageItems.map((app) => {
                  const isBusy = processingId === app.id;
                  const imgDoc = isImageDoc(app.deathCertificateUrl, app.deathCertificateMime);

                  return (
                    <tr
                      key={app.id}
                      className={styles.tr}
                      onClick={() => {
                        setAdminDocNotes(app.documentNotes || '');
                        setViewModalId(app.id);
                      }}
                    >
                      <td className={`${styles.td} ${styles.colId}`} title={app.ref}>
                        <span className={styles.refBadge}>{app.ref || '—'}</span>
                      </td>

                      <td className={`${styles.td} ${styles.colRequester}`} title={app.fullName}>
                        <div className={styles.cellStack}>
                          <span className={styles.cellPrimary}>{app.fullName || '—'}</span>
                          <span className={styles.cellSub} title={app.email}>
                            {app.email || 'Walk-in / No email'}
                          </span>
                        </div>
                      </td>

                      <td className={`${styles.td} ${styles.colContact} ${styles.tdNumeric}`}>
                        <div className={styles.cellStack}>
                          <span className={styles.cellPrimary}>{app.phone || '—'}</span>
                          <span className={styles.cellSub}>{app.relation || 'Relative'}</span>
                        </div>
                      </td>

                      <td className={`${styles.td} ${styles.colType}`} title={app.reason}>
                        <span className={styles.typeChip}>{app.reason || 'General'}</span>
                      </td>

                      <td className={`${styles.td} ${styles.colDeceased}`} title={app.deceased}>
                        <div className={styles.cellStack}>
                          <span className={styles.cellPrimary}>
                            {app.deceased || <span className={styles.mutedText}>Not specified</span>}
                          </span>
                          {app.plot && <span className={styles.cellSub}>Plot: {app.plot}</span>}
                        </div>
                      </td>

                      <td
                        className={`${styles.td} ${styles.colCert}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isSafeDeathCertificateUrl(app.deathCertificateUrl) ? (
                          <div className={styles.certCell}>
                            {imgDoc ? (
                              <button
                                type="button"
                                className={styles.certThumbBtn}
                                onClick={() =>
                                  setLightboxImage({
                                    url: app.deathCertificateUrl!,
                                    title: `${app.fullName} — Death Certificate`,
                                  })
                                }
                                title="Inspect Death Certificate image"
                              >
                                <img
                                  src={app.deathCertificateUrl}
                                  alt="Death Certificate"
                                  className={styles.certThumbImg}
                                />
                              </button>
                            ) : (
                              <a
                                href={app.deathCertificateUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={styles.certThumbBtn}
                                title="Open PDF Death Certificate"
                              >
                                PDF
                              </a>
                            )}
                            <div className={styles.certInfo}>
                              {renderDocStatusBadge(app.documentStatus)}
                              <div className={styles.certMetaLine}>
                                <button
                                  type="button"
                                  className={styles.certQuickLink}
                                  onClick={() => {
                                    if (imgDoc) {
                                      setLightboxImage({
                                        url: app.deathCertificateUrl!,
                                        title: `${app.fullName} — Death Certificate`,
                                      });
                                    } else {
                                      window.open(app.deathCertificateUrl, '_blank');
                                    }
                                  }}
                                >
                                  View
                                </button>
                                <span>·</span>
                                <a
                                  href={app.deathCertificateUrl}
                                  download={app.deathCertificateFileName || 'death-certificate'}
                                  className={styles.certQuickLink}
                                >
                                  Download
                                </a>
                              </div>
                            </div>
                          </div>
                        ) : app.deathCertificateMethod === 'PHYSICAL' ? (
                          <div className={styles.certInfo}>
                            {renderDocStatusBadge(app.documentStatus)}
                            <span className={styles.cellSub}>In-person submission</span>
                          </div>
                        ) : (
                          <span className={styles.mutedText}>Not provided</span>
                        )}
                      </td>

                      <td className={`${styles.td} ${styles.colDate} ${styles.tdNumeric}`}>
                        {formatDateShort(app.submittedAt)}
                      </td>

                      <td className={`${styles.td} ${styles.colStatus}`}>
                        {renderStatusBadge(app.status)}
                      </td>

                      <td
                        className={`${styles.td} ${styles.colActions} ${styles.tdCenter}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className={styles.rowActions}>
                          <button
                            type="button"
                            className={styles.rowBtn}
                            onClick={() => {
                              setAdminDocNotes(app.documentNotes || '');
                              setViewModalId(app.id);
                            }}
                          >
                            View
                          </button>

                          {app.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                className={`${styles.rowBtn} ${styles.rowBtnApprove}`}
                                disabled={isBusy}
                                onClick={() => handleApprove(app.id)}
                                title="Approve inquiry and automatically send approval SMS & Email notification"
                              >
                                {isBusy ? '…' : 'Approve'}
                              </button>
                              <button
                                type="button"
                                className={`${styles.rowBtn} ${styles.rowBtnReject}`}
                                disabled={isBusy}
                                onClick={() =>
                                  setRejectModal({
                                    open: true,
                                    id: app.id,
                                    reason: 'Requirements incomplete or document needs resubmission.',
                                  })
                                }
                                title="Reject inquiry"
                              >
                                Reject
                              </button>
                            </>
                          )}

                          {app.status === 'approved' && (
                            <button
                              type="button"
                              className={`${styles.rowBtn} ${styles.rowBtnComplete}`}
                              disabled={isBusy}
                              onClick={() => handleMarkCompleted(app.id)}
                              title="Mark inquiry as completed"
                            >
                              {isBusy ? '…' : 'Complete'}
                            </button>
                          )}

                          {(app.status === 'completed' ||
                            app.status === 'rejected' ||
                            app.status === 'inprogress') && (
                            <button
                              type="button"
                              className={styles.rowBtn}
                              disabled={isBusy}
                              onClick={() =>
                                setStatusModal({ open: true, id: app.id, selected: app.status })
                              }
                              title="Update inquiry status"
                            >
                              Status
                            </button>
                          )}

                          <button
                            type="button"
                            className={`${styles.rowBtn} ${styles.rowBtnReject}`}
                            disabled={isBusy}
                            onClick={() => setDeleteModal({ open: true, id: app.id })}
                            title="Delete inquiry record"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>

          {!isLoading && filteredInquiries.length === 0 && (
            <div className={styles.emptyState}>
              <div className={styles.emptyIcon}>📩</div>
              <h5>No Inquiries Found</h5>
              <p>
                {hasActiveFilters
                  ? 'No inquiries match your current search or filter settings.'
                  : 'No cemetery inquiries have been submitted yet.'}
              </p>
              {hasActiveFilters && (
                <button type="button" className={styles.btnOutline} onClick={resetFilters}>
                  Reset Search &amp; Filters
                </button>
              )}
            </div>
          )}
        </div>

        {/* Pagination Footer */}
        {filteredInquiries.length > 0 && (
          <div className={styles.panelFooter}>
            <div className={styles.paginationInfo}>
              Showing <strong>{showingStart}</strong>–<strong>{showingEnd}</strong> of{' '}
              <strong>{filteredInquiries.length}</strong> inquiries
            </div>
            <div className={styles.paginationControls}>
              <select
                className={styles.rowsSelect}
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
          INQUIRY DETAILS MODAL (5 Clean Sections)
         ================================================================ */}
      {viewApp && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget) setViewModalId(null);
          }}
        >
          <div className={`${styles.modalContent} ${styles.modalWide}`}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Inquiry Details — {viewApp.fullName}</h3>
                <div className={styles.modalHeaderMeta}>
                  <span className={styles.refBadge}>{viewApp.ref}</span>
                  {renderStatusBadge(viewApp.status)}
                  {renderDocStatusBadge(viewApp.documentStatus)}
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setViewModalId(null)}
                aria-label="Close inquiry details"
              >
                ×
              </button>
            </div>

            <div className={styles.modalBody}>
              {/* 1. Requester Information */}
              <div className={styles.sectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>1</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Requester Information</h4>
                      <p className={styles.sectionDesc}>Contact details of the submitting person</p>
                    </div>
                  </div>
                </div>
                <div className={styles.detailGrid3}>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Full Name</div>
                    <div className={styles.detailValue}>{viewApp.fullName}</div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Contact Number</div>
                    <div className={styles.detailValue}>{viewApp.phone || '—'}</div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Relationship</div>
                    <div className={styles.detailValue}>{viewApp.relation || 'Relative'}</div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Email Address</div>
                    <div className={styles.detailValue}>{viewApp.email || 'Not provided'}</div>
                    {viewApp.email && (
                      <div
                        className={
                          viewApp.emailVerified ? styles.verifiedPill : styles.unverifiedPill
                        }
                      >
                        {viewApp.emailVerified ? '✓ Verified Email' : 'Unverified Email'}
                      </div>
                    )}
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Barangay</div>
                    <div className={styles.detailValue}>{viewApp.barangayName || '—'}</div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Purok</div>
                    <div className={styles.detailValue}>{viewApp.purokName || '—'}</div>
                  </div>
                  <div className={`${styles.detailItem} ${styles.detailItemFull}`}>
                    <div className={styles.detailLabel}>Home Address</div>
                    <div className={styles.detailValue}>{viewApp.address || 'Not provided'}</div>
                  </div>
                </div>
              </div>

              {/* 2. Inquiry Details */}
              <div className={styles.sectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>2</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Inquiry Details</h4>
                      <p className={styles.sectionDesc}>Request subject, schedule, and message</p>
                    </div>
                  </div>
                </div>
                <div className={styles.detailGrid3}>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Inquiry Type / Subject</div>
                    <div className={styles.detailValue}>{viewApp.reason || '—'}</div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Date Submitted</div>
                    <div className={styles.detailValue}>{formatDateTime(viewApp.submittedAt)}</div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Preferred Schedule</div>
                    <div className={styles.detailValue}>
                      {viewApp.preferredDate
                        ? `${formatDateShort(viewApp.preferredDate)}${viewApp.preferredTime ? ` · ${viewApp.preferredTime}` : ''}`
                        : 'Not specified'}
                    </div>
                  </div>
                  <div className={`${styles.detailItem} ${styles.detailItemFull}`}>
                    <div className={styles.detailLabel}>Inquiry Message / Notes</div>
                    <div className={`${styles.detailValue} ${styles.detailValuePre}`}>
                      {viewApp.notes || 'No message provided.'}
                    </div>
                  </div>
                  {viewApp.remarks && (
                    <div className={`${styles.detailItem} ${styles.detailItemFull}`}>
                      <div className={styles.detailLabel}>Admin Remarks</div>
                      <div className={styles.detailValue}>{viewApp.remarks}</div>
                    </div>
                  )}
                </div>
              </div>

              {/* 3. Related Deceased Information */}
              <div className={styles.sectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>3</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Related Deceased Information</h4>
                      <p className={styles.sectionDesc}>
                        Associated deceased person and requested plot reference
                      </p>
                    </div>
                  </div>
                  {viewApp.deceased && (
                    <Link
                      href={`/admin/deceased-information?search=${encodeURIComponent(viewApp.deceased)}`}
                      className={styles.detailLink}
                    >
                      Check in Deceased Registry →
                    </Link>
                  )}
                </div>
                <div className={styles.detailGrid2}>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Deceased Person</div>
                    <div className={styles.detailValue}>{viewApp.deceased || 'Not specified'}</div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Requested Grave / Plot</div>
                    <div className={styles.detailValue}>{viewApp.plot || 'Not specified'}</div>
                  </div>
                </div>
              </div>

              {/* 4. Death Certificate Requirement */}
              <div className={styles.sectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>4</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Death Certificate Requirement</h4>
                      <p className={styles.sectionDesc}>
                        Document verification is tracked separately from Inquiry Status
                      </p>
                    </div>
                  </div>
                  {renderDocStatusBadge(viewApp.documentStatus)}
                </div>

                <div className={styles.detailGrid3}>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Submission Method</div>
                    <div className={styles.detailValue}>
                      {viewApp.deathCertificateMethod === 'PHYSICAL'
                        ? 'Physical Copy to Office'
                        : viewApp.deathCertificateUrl
                          ? 'Digital Upload (Photo / PDF)'
                          : 'Not Specified'}
                    </div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Verification Status</div>
                    <div className={styles.detailValue}>{viewApp.documentStatus}</div>
                  </div>
                  <div className={styles.detailItem}>
                    <div className={styles.detailLabel}>Last Reviewed</div>
                    <div className={styles.detailValue}>
                      {viewApp.documentVerifiedAt
                        ? `${formatDateShort(viewApp.documentVerifiedAt)}${viewApp.documentVerifiedBy ? ` (${viewApp.documentVerifiedBy})` : ''}`
                        : 'Not yet reviewed'}
                    </div>
                  </div>
                </div>

                {viewApp.deathCertificateUrl ? (
                  <div className={styles.docViewerBox}>
                    <div className={styles.docToolbar}>
                      <span
                        className={styles.docFileName}
                        title={viewApp.deathCertificateFileName || 'Death Certificate'}
                      >
                        {viewApp.deathCertificateFileName || 'Death_Certificate'}
                      </span>
                      <div className={styles.docToolbarActions}>
                        {isImageDoc(viewApp.deathCertificateUrl, viewApp.deathCertificateMime) && (
                          <button
                            type="button"
                            className={`${styles.btnGhost} ${styles.btnCompact}`}
                            onClick={() =>
                              setLightboxImage({
                                url: viewApp.deathCertificateUrl!,
                                title: `${viewApp.fullName} — Death Certificate`,
                              })
                            }
                          >
                            Expand Image
                          </button>
                        )}
                        {isSafeDeathCertificateUrl(viewApp.deathCertificateUrl) ? (
                          <>
                            <a
                              href={viewApp.deathCertificateUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`${styles.btnGhost} ${styles.btnCompact}`}
                            >
                              Open Tab ↗
                            </a>
                            <a
                              href={viewApp.deathCertificateUrl}
                              download={viewApp.deathCertificateFileName || 'Death_Certificate'}
                              className={`${styles.btnOutline} ${styles.btnCompact}`}
                            >
                              Download
                            </a>
                          </>
                        ) : null}
                      </div>
                    </div>
                    {!isSafeDeathCertificateUrl(viewApp.deathCertificateUrl) ? (
                      <div className={styles.missingNoticeBox}>
                        Attachment URL failed security validation and was blocked from rendering.
                      </div>
                    ) : isImageDoc(viewApp.deathCertificateUrl, viewApp.deathCertificateMime) ? (
                      <div
                        className={styles.docPreviewWrap}
                        onClick={() =>
                          setLightboxImage({
                            url: viewApp.deathCertificateUrl!,
                            title: `${viewApp.fullName} — Death Certificate`,
                          })
                        }
                      >
                        <img
                          src={viewApp.deathCertificateUrl}
                          alt="Uploaded Death Certificate"
                          className={styles.docPreviewImg}
                        />
                      </div>
                    ) : (
                      <iframe
                        src={viewApp.deathCertificateUrl}
                        title="Death Certificate PDF"
                        className={styles.docIframe}
                      />
                    )}
                  </div>
                ) : viewApp.deathCertificateMethod === 'PHYSICAL' ? (
                  <div className={styles.physicalNoticeBox}>
                    The requester indicated they will bring the original Death Certificate in person
                    to the Municipal Cemetery Office. Once inspected, click{' '}
                    <strong>Mark as Verified</strong> below.
                  </div>
                ) : (
                  <div className={styles.missingNoticeBox}>
                    No Death Certificate file or physical submission selection is attached to this
                    inquiry.
                  </div>
                )}

                <div className={styles.verifyControls}>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="doc-verify-notes">
                      Verification Notes (Optional)
                    </label>
                    <input
                      id="doc-verify-notes"
                      type="text"
                      className={styles.formControl}
                      value={adminDocNotes}
                      onChange={(e) => setAdminDocNotes(e.target.value)}
                      placeholder="e.g. Official PSA Death Certificate verified / Image blurry, request clearer copy..."
                    />
                  </div>
                  <div className={styles.verifyBtnRow}>
                    <button
                      type="button"
                      className={`${styles.btnSuccess} ${styles.btnCompact}`}
                      disabled={processingId !== null}
                      onClick={() => handleVerifyDocument(viewApp.id, 'Verified', adminDocNotes)}
                    >
                      Mark as Verified
                    </button>
                    <button
                      type="button"
                      className={`${styles.btnDanger} ${styles.btnCompact}`}
                      disabled={processingId !== null}
                      onClick={() => handleVerifyDocument(viewApp.id, 'Rejected', adminDocNotes)}
                    >
                      Reject Document
                    </button>
                    <button
                      type="button"
                      className={`${styles.btnGhost} ${styles.btnCompact}`}
                      disabled={processingId !== null}
                      onClick={() =>
                        handleVerifyDocument(viewApp.id, 'Pending Verification', adminDocNotes)
                      }
                    >
                      Pending Verification
                    </button>
                    <button
                      type="button"
                      className={`${styles.btnBlue} ${styles.btnCompact}`}
                      disabled={processingId !== null}
                      onClick={() =>
                        handleVerifyDocument(viewApp.id, 'For Physical Submission', adminDocNotes)
                      }
                    >
                      For Physical Submission
                    </button>
                  </div>
                </div>
              </div>

              {/* 5. Inquiry Status and History */}
              <div className={styles.sectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>5</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Inquiry Status &amp; History</h4>
                      <p className={styles.sectionDesc}>
                        Current status and live Email / SMS provider delivery history for this inquiry
                      </p>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    {viewApp.status === 'approved' &&
                      !viewApp.smsNotifications.some(
                        (s) =>
                          s.type === 'INQUIRY_APPROVED' &&
                          (s.status === 'Sent' ||
                            s.status === 'Delivered' ||
                            s.status === 'Pending' ||
                            s.status === 'Queued')
                      ) && (
                        <button
                          type="button"
                          className={`${styles.btnGold} ${styles.btnCompact}`}
                          disabled={processingId !== null}
                          onClick={() => handleRetryApprovalSms(viewApp.id)}
                          title="Retry automatic approval SMS without changing inquiry status"
                        >
                          {processingId === viewApp.id ? 'Retrying…' : 'Retry Approval SMS'}
                        </button>
                      )}
                    {viewApp.smsNotifications.length > 0 && (
                      <button
                        type="button"
                        className={`${styles.btnGhost} ${styles.btnCompact}`}
                        disabled={syncingSmsInquiryId === viewApp.id}
                        onClick={() => handleRefreshInquirySms(viewApp.id, false)}
                      >
                        {syncingSmsInquiryId === viewApp.id ? 'Checking Semaphore…' : 'Refresh SMS Status'}
                      </button>
                    )}
                    {renderStatusBadge(viewApp.status)}
                  </div>
                </div>

                {viewApp.emailLogs.length === 0 && viewApp.smsNotifications.length === 0 ? (
                  <div className={styles.mutedText}>
                    Submitted on {formatDateTime(viewApp.submittedAt)}. No automated Email or SMS
                    notifications logged yet.
                  </div>
                ) : (
                  <div className={styles.historyList}>
                    {viewApp.emailLogs.map((log) => (
                      <div key={`email-${log.id}`} className={styles.historyItem}>
                        <div className={styles.historyLeft}>
                          <strong>Email · {log.emailType}</strong>
                          <span className={styles.cellSub}>
                            {log.errorMessage || log.subject}
                          </span>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div
                            style={{
                              fontWeight: 700,
                              color: log.status === 'Sent' ? 'var(--status-ok-text)' : 'var(--status-err-text)',
                              fontSize: '0.73rem',
                            }}
                          >
                            {log.status}
                          </div>
                          <div className={styles.cellSub}>{formatDateTime(log.createdAt)}</div>
                        </div>
                      </div>
                    ))}
                    {viewApp.smsNotifications.map((sms) => {
                      const info = getSmsDeliveryStatusInfo(sms.status);
                      const statusColor =
                        info.tone === 'delivered' || info.tone === 'sent'
                          ? 'var(--status-ok-text)'
                          : info.tone === 'failed'
                            ? 'var(--status-err-text)'
                            : 'var(--brass-text)';
                      return (
                        <div key={`sms-${sms.id}`} className={styles.historyItem}>
                          <div className={styles.historyLeft} style={{ minWidth: 0 }}>
                            <strong>
                              SMS · {sms.type || 'NOTIFICATION'}
                              {sms.recipient ? ` → ${sms.recipient}` : ''}
                            </strong>
                            <span
                              className={styles.cellSub}
                              style={{ whiteSpace: 'normal', wordBreak: 'break-word' }}
                            >
                              {sms.message}
                            </span>
                            {(sms.semaphoreId || sms.senderName) && (
                              <span className={styles.cellSub}>
                                {sms.senderName ? `Sender: ${sms.senderName}` : ''}
                                {sms.senderName && sms.semaphoreId ? ' · ' : ''}
                                {sms.semaphoreId ? `Semaphore ID: #${sms.semaphoreId}` : ''}
                              </span>
                            )}
                            {sms.errorMessage && (
                              <span
                                style={{
                                  color: 'var(--status-err-text)',
                                  fontSize: '0.74rem',
                                  fontWeight: 600,
                                  marginTop: '2px',
                                }}
                              >
                                Error: {sms.errorMessage}
                              </span>
                            )}
                          </div>
                          <div style={{ textAlign: 'right', flexShrink: 0 }}>
                            <div
                              title={info.description}
                              style={{
                                fontWeight: 700,
                                color: statusColor,
                                fontSize: '0.73rem',
                              }}
                            >
                              {info.label}
                            </div>
                            <div className={styles.cellSub}>{formatDateTime(sms.createdAt)}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className={styles.modalFooter}>
              <div className={styles.modalFooterLeft}>
                {viewApp.status === 'pending' && (
                  <>
                    <button
                      type="button"
                      className={styles.btnSuccess}
                      disabled={processingId !== null}
                      onClick={() => handleApprove(viewApp.id)}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className={styles.btnDanger}
                      disabled={processingId !== null}
                      onClick={() => {
                        setViewModalId(null);
                        setRejectModal({
                          open: true,
                          id: viewApp.id,
                          reason: 'Requirements incomplete or document needs resubmission.',
                        });
                      }}
                    >
                      Reject
                    </button>
                  </>
                )}
                {viewApp.status !== 'completed' && viewApp.status !== 'rejected' && (
                  <button
                    type="button"
                    className={styles.btnBlue}
                    disabled={processingId !== null}
                    onClick={() => handleMarkCompleted(viewApp.id)}
                  >
                    Mark Completed
                  </button>
                )}
                {(viewApp.status === 'approved' || viewApp.status === 'rejected') &&
                  viewApp.email && (
                    <button
                      type="button"
                      className={styles.btnGhost}
                      disabled={processingId !== null}
                      onClick={() =>
                        handleResendEmail(
                          viewApp.id,
                          viewApp.status === 'approved' ? 'acceptance' : 'rejection'
                        )
                      }
                    >
                      Resend Email
                    </button>
                  )}
                <button
                  type="button"
                  className={styles.btnDanger}
                  disabled={processingId !== null}
                  onClick={() => {
                    setViewModalId(null);
                    setDeleteModal({ open: true, id: viewApp.id });
                  }}
                >
                  Delete
                </button>
                {viewApp.status === 'approved' &&
                  !viewApp.smsNotifications.some(
                    (s) =>
                      s.type === 'INQUIRY_APPROVED' &&
                      (s.status === 'Sent' ||
                        s.status === 'Delivered' ||
                        s.status === 'Pending' ||
                        s.status === 'Queued')
                  ) && (
                    <button
                      type="button"
                      className={styles.btnGold}
                      disabled={processingId !== null}
                      onClick={() => handleRetryApprovalSms(viewApp.id)}
                    >
                      {processingId === viewApp.id ? 'Retrying SMS…' : 'Retry Approval SMS'}
                    </button>
                  )}
                <button
                  type="button"
                  className={styles.btnOutline}
                  onClick={() => openInquirySmsModal(viewApp)}
                >
                  Send SMS
                </button>
                <Link href={`/admin/sms?inquiryId=${viewApp.id}`} className={styles.btnGhost}>
                  SMS Center ↗
                </Link>
              </div>
              <div className={styles.modalFooterRight}>
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={() => {
                    setStatusModal({ open: true, id: viewApp.id, selected: viewApp.status });
                  }}
                >
                  Change Status
                </button>
                <button
                  type="button"
                  className={styles.btnGold}
                  onClick={() => setViewModalId(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          LOG NEW INQUIRY FORM MODAL (3 Organized Sections)
         ================================================================ */}
      {showNewModal && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget && !isCreatingInquiry) setShowNewModal(false);
          }}
        >
          <div className={`${styles.modalContent} ${styles.modalWide}`}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Log New Inquiry</h3>
                <div className={styles.modalHeaderMeta}>
                  <span>
                    Record a walk-in or phone inquiry · Fields marked{' '}
                    <span className={styles.reqStar}>*</span> are required
                  </span>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                disabled={isCreatingInquiry}
                onClick={() => setShowNewModal(false)}
              >
                ×
              </button>
            </div>

            <div className={styles.modalBody}>
              {newFormErrorBanner && (
                <div className={styles.modalErrorBanner}>{newFormErrorBanner}</div>
              )}

              {/* Section 1: Requester Information */}
              <div className={styles.sectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>1</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Requester Information</h4>
                      <p className={styles.sectionDesc}>Name and contact details of the inquirer</p>
                    </div>
                  </div>
                </div>
                <div className={styles.formGrid2}>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="new-inq-name">
                      Full Name<span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      id="new-inq-name"
                      type="text"
                      className={`${styles.formControl} ${newFormErrors.fullName ? styles.inputInvalid : ''}`}
                      value={newForm.fullName}
                      onChange={(e) => setNewForm((p) => ({ ...p, fullName: e.target.value }))}
                      placeholder="e.g. Maria Dela Cruz"
                    />
                    {newFormErrors.fullName && (
                      <span className={styles.fieldError}>{newFormErrors.fullName}</span>
                    )}
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="new-inq-contact">
                      Contact Number<span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      id="new-inq-contact"
                      type="tel"
                      className={`${styles.formControl} ${newFormErrors.contact ? styles.inputInvalid : ''}`}
                      value={newForm.contact}
                      onChange={(e) => setNewForm((p) => ({ ...p, contact: e.target.value }))}
                      placeholder="09XX XXX XXXX"
                    />
                    {newFormErrors.contact && (
                      <span className={styles.fieldError}>{newFormErrors.contact}</span>
                    )}
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="new-inq-email">
                      Email Address (Optional)
                    </label>
                    <input
                      id="new-inq-email"
                      type="email"
                      className={`${styles.formControl} ${newFormErrors.email ? styles.inputInvalid : ''}`}
                      value={newForm.email}
                      onChange={(e) => setNewForm((p) => ({ ...p, email: e.target.value }))}
                      placeholder="requester@email.com"
                    />
                    {newFormErrors.email && (
                      <span className={styles.fieldError}>{newFormErrors.email}</span>
                    )}
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="new-inq-rel">
                      Relationship to Deceased
                    </label>
                    <input
                      id="new-inq-rel"
                      type="text"
                      className={styles.formControl}
                      value={newForm.relationship}
                      onChange={(e) => setNewForm((p) => ({ ...p, relationship: e.target.value }))}
                      placeholder="e.g. Spouse, Child, Relative"
                    />
                  </div>
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.fieldLabel} htmlFor="new-inq-addr">
                    Address (Optional)
                  </label>
                  <input
                    id="new-inq-addr"
                    type="text"
                    className={styles.formControl}
                    value={newForm.address}
                    onChange={(e) => setNewForm((p) => ({ ...p, address: e.target.value }))}
                    placeholder="Barangay, Jasaan, Misamis Oriental"
                  />
                </div>
              </div>

              {/* Section 2: Inquiry Details */}
              <div className={styles.sectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>2</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Inquiry Details</h4>
                      <p className={styles.sectionDesc}>
                        Subject, related deceased person, and inquiry message
                      </p>
                    </div>
                  </div>
                </div>
                <div className={styles.formGrid2}>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="new-inq-type">
                      Inquiry Type / Subject<span className={styles.reqStar}>*</span>
                    </label>
                    <select
                      id="new-inq-type"
                      className={`${styles.formControl} ${newFormErrors.reason ? styles.inputInvalid : ''}`}
                      value={newForm.reason}
                      onChange={(e) => setNewForm((p) => ({ ...p, reason: e.target.value }))}
                    >
                      {DEFAULT_INQUIRY_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    {newFormErrors.reason && (
                      <span className={styles.fieldError}>{newFormErrors.reason}</span>
                    )}
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="new-inq-deceased">
                      Related Deceased Person (Optional)
                    </label>
                    <input
                      id="new-inq-deceased"
                      list="inquiry-deceased-list"
                      className={styles.formControl}
                      value={newForm.deceased}
                      onChange={(e) => {
                        const val = e.target.value;
                        const matched = deceasedOptions.find(
                          (d) => d.name.toLowerCase() === val.toLowerCase()
                        );
                        setNewForm((p) => ({
                          ...p,
                          deceased: val,
                          requestedPlot: matched?.plot || p.requestedPlot,
                        }));
                      }}
                      placeholder="Select or type deceased person's name"
                    />
                    <datalist id="inquiry-deceased-list">
                      {deceasedOptions.map((d) => (
                        <option key={d.id} value={d.name} />
                      ))}
                    </datalist>
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="new-inq-plot">
                      Requested Plot / Grave (Optional)
                    </label>
                    <input
                      id="new-inq-plot"
                      type="text"
                      className={styles.formControl}
                      value={newForm.requestedPlot}
                      onChange={(e) =>
                        setNewForm((p) => ({ ...p, requestedPlot: e.target.value }))
                      }
                      placeholder="e.g. Lower Cemetery - Plot 14"
                    />
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="new-inq-date">
                      Preferred Date (Optional)
                    </label>
                    <input
                      id="new-inq-date"
                      type="date"
                      className={styles.formControl}
                      value={newForm.burialDate}
                      onChange={(e) => setNewForm((p) => ({ ...p, burialDate: e.target.value }))}
                    />
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="new-inq-time">
                      Preferred Time Slot (Optional)
                    </label>
                    <select
                      id="new-inq-time"
                      className={styles.formControl}
                      value={newForm.preferredTime}
                      onChange={(e) => setNewForm((p) => ({ ...p, preferredTime: e.target.value }))}
                    >
                      <option value="">— No specific slot —</option>
                      <option value="8:00 AM – 9:00 AM">8:00 AM – 9:00 AM</option>
                      <option value="9:00 AM – 10:00 AM">9:00 AM – 10:00 AM</option>
                      <option value="10:00 AM – 11:00 AM">10:00 AM – 11:00 AM</option>
                      <option value="11:00 AM – 12:00 PM">11:00 AM – 12:00 PM</option>
                      <option value="1:00 PM – 2:00 PM">1:00 PM – 2:00 PM</option>
                      <option value="2:00 PM – 3:00 PM">2:00 PM – 3:00 PM</option>
                      <option value="3:00 PM – 4:00 PM">3:00 PM – 4:00 PM</option>
                      <option value="4:00 PM – 5:00 PM">4:00 PM – 5:00 PM</option>
                    </select>
                  </div>
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.fieldLabel} htmlFor="new-inq-notes">
                    Inquiry Message / Details
                  </label>
                  <textarea
                    id="new-inq-notes"
                    rows={3}
                    className={styles.formControl}
                    value={newForm.notes}
                    onChange={(e) => setNewForm((p) => ({ ...p, notes: e.target.value }))}
                    placeholder="Describe the request, questions, or appointment details..."
                  />
                </div>
              </div>

              {/* Section 3: Requirements (Death Certificate) */}
              <div className={styles.sectionCard}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderLeft}>
                    <span className={styles.sectionNum}>3</span>
                    <div>
                      <h4 className={styles.sectionTitle}>Requirements — Death Certificate</h4>
                      <p className={styles.sectionDesc}>
                        Upload a digital copy or indicate in-person physical submission
                      </p>
                    </div>
                  </div>
                </div>

                <div className={styles.modeSegment}>
                  <button
                    type="button"
                    className={`${styles.modeBtn} ${newForm.certMethod === 'UPLOAD' ? styles.modeBtnActive : ''}`}
                    onClick={() => setNewForm((p) => ({ ...p, certMethod: 'UPLOAD' }))}
                  >
                    <span>Upload Death Certificate</span>
                    <span className={styles.modeBtnSub}>Attach PDF, JPG, or PNG (max 15MB)</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.modeBtn} ${newForm.certMethod === 'PHYSICAL' ? styles.modeBtnActive : ''}`}
                    onClick={() => setNewForm((p) => ({ ...p, certMethod: 'PHYSICAL' }))}
                  >
                    <span>Bring in Person (Physical Copy)</span>
                    <span className={styles.modeBtnSub}>
                      Requester will present original copy at the office
                    </span>
                  </button>
                </div>

                {newForm.certMethod === 'UPLOAD' ? (
                  <div className={styles.formGroup}>
                    <input
                      ref={certInputRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      style={{ display: 'none' }}
                      onChange={handleCertFileSelect}
                    />
                    <div className={styles.uploadBox}>
                      <div>
                        <div className={styles.cellPrimary}>
                          {newForm.certFileName || 'No Death Certificate uploaded yet'}
                        </div>
                        <div className={styles.cellSub}>
                          {newForm.certUrl
                            ? 'Uploaded and ready to attach to this inquiry.'
                            : 'Accepted formats: PDF, JPG, PNG up to 15MB.'}
                        </div>
                      </div>
                      <div className={styles.docToolbarActions}>
                        <button
                          type="button"
                          className={styles.btnOutline}
                          disabled={isUploadingCert}
                          onClick={() => certInputRef.current?.click()}
                        >
                          {isUploadingCert
                            ? 'Uploading…'
                            : newForm.certUrl
                              ? 'Replace File'
                              : 'Choose File'}
                        </button>
                        {newForm.certUrl && (
                          <button
                            type="button"
                            className={styles.btnGhost}
                            onClick={() =>
                              setNewForm((p) => ({
                                ...p,
                                certUrl: '',
                                certFileName: '',
                                certMime: '',
                              }))
                            }
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                    {newFormErrors.certFile && (
                      <span className={styles.fieldError}>{newFormErrors.certFile}</span>
                    )}
                  </div>
                ) : (
                  <div className={styles.physicalNoticeBox}>
                    Document status will be set to <strong>For Physical Submission</strong> until
                    verified in person by cemetery staff.
                  </div>
                )}
              </div>
            </div>

            <div className={styles.modalFooter}>
              <div className={styles.modalFooterRight}>
                <button
                  type="button"
                  className={styles.btnOutline}
                  disabled={isCreatingInquiry}
                  onClick={() => setShowNewModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.btnGold}
                  disabled={isCreatingInquiry || isUploadingCert}
                  onClick={handleCreateAdminInquiry}
                >
                  {isCreatingInquiry ? 'Saving…' : 'Save Inquiry'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          REJECT INQUIRY MODAL
         ================================================================ */}
      {rejectModal.open && rejectApp && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget && processingId === null) {
              setRejectModal({ open: false, id: null, reason: '' });
            }
          }}
        >
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Reject Inquiry</h3>
                <div className={styles.modalHeaderMeta}>
                  <span>{rejectApp.fullName}</span>
                  <span className={styles.refBadge}>{rejectApp.ref}</span>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setRejectModal({ open: false, id: null, reason: '' })}
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              {(rejectApp.email || rejectApp.phone) && (
                <div className={styles.missingNoticeBox}>
                  A rejection notification will be sent automatically
                  {rejectApp.email ? (
                    <>
                      {' '}to <strong>{rejectApp.email}</strong>
                    </>
                  ) : null}
                  {rejectApp.phone ? (
                    <>
                      {rejectApp.email ? ' and via SMS to ' : ' via SMS to '}
                      <strong>{rejectApp.phone}</strong>
                    </>
                  ) : null}
                  .
                </div>
              )}
              <div className={styles.formGroup}>
                <label className={styles.fieldLabel} htmlFor="reject-reason-field">
                  Reason for Rejection
                </label>
                <textarea
                  id="reject-reason-field"
                  rows={4}
                  className={styles.formControl}
                  value={rejectModal.reason}
                  onChange={(e) => setRejectModal((p) => ({ ...p, reason: e.target.value }))}
                  placeholder="Provide a clear reason for rejecting this inquiry..."
                />
              </div>
            </div>
            <div className={styles.modalFooter}>
              <div className={styles.modalFooterRight}>
                <button
                  type="button"
                  className={styles.btnOutline}
                  disabled={processingId !== null}
                  onClick={() => setRejectModal({ open: false, id: null, reason: '' })}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.btnDanger}
                  disabled={processingId !== null}
                  onClick={handleRejectConfirm}
                >
                  {processingId !== null ? 'Rejecting…' : 'Confirm Reject'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          DELETE INQUIRY CONFIRMATION MODAL
         ================================================================ */}
      {deleteModal.open && deleteApp && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget && processingId === null) {
              setDeleteModal({ open: false, id: null });
            }
          }}
        >
          <div className={styles.modalContent} style={{ maxWidth: 460 }}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Delete Inquiry</h3>
                <div className={styles.modalHeaderMeta}>
                  <span>{deleteApp.fullName}</span>
                  <span className={styles.metaDot}>•</span>
                  <span className={styles.refCode}>{deleteApp.ref}</span>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                disabled={processingId !== null}
                onClick={() => setDeleteModal({ open: false, id: null })}
                aria-label="Close modal"
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.6, color: 'var(--text-secondary)' }}>
                Are you sure you want to permanently delete inquiry{' '}
                <strong style={{ color: 'var(--text-primary)' }}>{deleteApp.ref}</strong> submitted by{' '}
                <strong style={{ color: 'var(--text-primary)' }}>{deleteApp.fullName}</strong>? This action cannot be undone.
              </p>
            </div>
            <div className={styles.modalFooter}>
              <div className={styles.modalFooterRight}>
                <button
                  type="button"
                  className={styles.btnOutline}
                  disabled={processingId !== null}
                  onClick={() => setDeleteModal({ open: false, id: null })}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.btnDanger}
                  disabled={processingId !== null}
                  onClick={handleDeleteConfirm}
                >
                  {processingId !== null ? 'Deleting…' : 'Confirm Delete'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          DELETE ALL / BY CATEGORY INQUIRIES CONFIRMATION MODAL
         ================================================================ */}
      {deleteAllModalOpen && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget && !isDeletingAll) {
              setDeleteAllModalOpen(false);
            }
          }}
        >
          <div className={styles.modalContent} style={{ maxWidth: 480 }}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Delete Inquiries</h3>
                <div className={styles.modalHeaderMeta}>
                  <span>
                    {deleteTargetCount} matching record{deleteTargetCount === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                disabled={isDeletingAll}
                onClick={() => setDeleteAllModalOpen(false)}
                aria-label="Close modal"
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              <div style={{ marginBottom: 16 }}>
                <label
                  htmlFor="delete-category-select"
                  style={{
                    display: 'block',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                    color: 'var(--text-secondary)',
                    marginBottom: 8,
                  }}
                >
                  Select Category to Delete
                </label>
                <select
                  id="delete-category-select"
                  className={styles.filterSelect}
                  style={{ width: '100%' }}
                  value={deleteCategory}
                  disabled={isDeletingAll}
                  onChange={(e) => setDeleteCategory(e.target.value)}
                >
                  <option value="ALL">
                    All Categories ({inquiries.length} record{inquiries.length === 1 ? '' : 's'})
                  </option>
                  {inquiryTypeOptions.map((cat) => {
                    const count = deleteCategoryCounts[cat.trim().toLowerCase()] || 0;
                    return (
                      <option key={cat} value={cat}>
                        {cat} ({count} record{count === 1 ? '' : 's'})
                      </option>
                    );
                  })}
                </select>
              </div>
              <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.6, color: 'var(--text-secondary)' }}>
                {deleteTargetCount === 0 ? (
                  <>
                    There are currently no inquiries under{' '}
                    <strong style={{ color: 'var(--text-primary)' }}>{deleteCategory}</strong>.
                  </>
                ) : deleteCategory === 'ALL' ? (
                  <>
                    Are you sure you want to permanently delete{' '}
                    <strong style={{ color: 'var(--text-primary)' }}>
                      all {deleteTargetCount} inquiry record{deleteTargetCount === 1 ? '' : 's'}
                    </strong>
                    ? This will clear the entire Inquiries list and cannot be undone.
                  </>
                ) : (
                  <>
                    Are you sure you want to permanently delete all{' '}
                    <strong style={{ color: 'var(--text-primary)' }}>
                      {deleteTargetCount} {deleteCategory}
                    </strong>{' '}
                    inquiry record{deleteTargetCount === 1 ? '' : 's'}? Inquiries in other categories will remain untouched.
                  </>
                )}
              </p>
            </div>
            <div className={styles.modalFooter}>
              <div className={styles.modalFooterRight}>
                <button
                  type="button"
                  className={styles.btnOutline}
                  disabled={isDeletingAll}
                  onClick={() => setDeleteAllModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.btnDanger}
                  disabled={isDeletingAll || deleteTargetCount === 0}
                  onClick={handleDeleteAllConfirm}
                >
                  {isDeletingAll
                    ? 'Deleting…'
                    : deleteCategory === 'ALL'
                      ? `Confirm Delete All (${deleteTargetCount})`
                      : `Delete ${deleteCategory} (${deleteTargetCount})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          CHANGE STATUS MODAL
         ================================================================ */}
      {statusModal.open && statusApp && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget && processingId === null) {
              setStatusModal({ open: false, id: null, selected: 'pending' });
            }
          }}
        >
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Update Inquiry Status</h3>
                <div className={styles.modalHeaderMeta}>
                  <span>{statusApp.fullName}</span>
                  <span className={styles.refBadge}>{statusApp.ref}</span>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setStatusModal({ open: false, id: null, selected: 'pending' })}
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.statusChoiceGrid}>
                {[
                  { val: 'pending', label: 'Pending' },
                  { val: 'approved', label: 'Approved (Send Notice)' },
                  { val: 'completed', label: 'Completed' },
                  { val: 'inprogress', label: 'In Progress' },
                  { val: 'rejected', label: 'Rejected (Send Notice)' },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    className={`${styles.statusChoiceBtn} ${
                      statusModal.selected === opt.val ? styles.statusChoiceActive : ''
                    }`}
                    onClick={() => setStatusModal((p) => ({ ...p, selected: opt.val }))}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.modalFooter}>
              <div className={styles.modalFooterRight}>
                <button
                  type="button"
                  className={styles.btnOutline}
                  disabled={processingId !== null}
                  onClick={() => setStatusModal({ open: false, id: null, selected: 'pending' })}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.btnGold}
                  disabled={processingId !== null}
                  onClick={handleStatusModalSave}
                >
                  {processingId !== null ? 'Saving…' : 'Update Status'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          EMAIL LOGS MODAL
         ================================================================ */}
      {emailLogsModal && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget) setEmailLogsModal(false);
          }}
        >
          <div className={`${styles.modalContent} ${styles.modalWide}`}>
            <div className={styles.modalHeader}>
              <div className={styles.modalHeaderTitle}>
                <h3>Email Notification Logs</h3>
                <div className={styles.modalHeaderMeta}>
                  <span>Outgoing verification, receipt, approval, and rejection emails</span>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setEmailLogsModal(false)}
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className={`${styles.btnOutline} ${styles.btnCompact}`}
                  disabled={loadingLogs}
                  onClick={loadEmailLogs}
                >
                  {loadingLogs ? 'Refreshing…' : 'Refresh Logs'}
                </button>
              </div>
              {loadingLogs ? (
                <div className={styles.loadingCell}>Loading email logs…</div>
              ) : emailLogs.length === 0 ? (
                <div className={styles.loadingCell}>No outgoing email logs yet.</div>
              ) : (
                <div className={styles.logsWrap}>
                  <table className={styles.logsTable}>
                    <thead>
                      <tr>
                        <th>Recipient</th>
                        <th>Type</th>
                        <th>Status</th>
                        <th>Date</th>
                        <th>Subject / Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {emailLogs.map((log) => (
                        <tr key={log.id}>
                          <td>{log.recipient}</td>
                          <td>{log.emailType}</td>
                          <td
                            style={{
                              fontWeight: 700,
                              color: log.status === 'Sent' ? 'var(--status-ok-text)' : 'var(--status-err-text)',
                            }}
                          >
                            {log.status}
                          </td>
                          <td className={styles.tdNumeric}>{formatDateTime(log.createdAt)}</td>
                          <td title={log.errorMessage || log.subject}>
                            {log.errorMessage || log.subject}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className={styles.modalFooter}>
              <div className={styles.modalFooterRight}>
                <button
                  type="button"
                  className={styles.btnGold}
                  onClick={() => setEmailLogsModal(false)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          DIRECT SEND SMS MODAL (INQUIRY MODULE -> SEMAPHORE API)
         ================================================================ */}
      {smsModal.open && smsApp && (() => {
        const normalizedNum = normalizePhilippineNumber(smsModal.recipient);
        const phoneOk = isValidPhilippineNumber(smsModal.recipient);
        const seg = calculateSmsSegments(smsModal.message);

        return (
          <div
            className={styles.modalOverlay}
            onClick={(e) => {
              if (e.target === e.currentTarget && !smsModal.sending) {
                setSmsModal((prev) => ({ ...prev, open: false }));
              }
            }}
          >
            <div className={styles.modalContent}>
              <div className={styles.modalHeader}>
                <div className={styles.modalHeaderTitle}>
                  <h3>Send Inquiry SMS</h3>
                  <div className={styles.modalHeaderMeta}>
                    <span>{smsApp.fullName}</span>
                    <span className={styles.refBadge}>{smsApp.ref}</span>
                    {renderStatusBadge(smsApp.status)}
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.modalClose}
                  disabled={smsModal.sending}
                  onClick={() => setSmsModal((prev) => ({ ...prev, open: false }))}
                  aria-label="Close SMS modal"
                >
                  ×
                </button>
              </div>

              <div className={styles.modalBody}>
                {smsModal.feedback && (
                  <div
                    className={
                      smsModal.feedback.type === 'error'
                        ? styles.modalErrorBanner
                        : smsModal.feedback.type === 'warning'
                          ? styles.missingNoticeBox
                          : styles.physicalNoticeBox
                    }
                    style={{ marginBottom: '12px' }}
                  >
                    <div style={{ fontWeight: 700, marginBottom: '2px' }}>
                      {smsModal.feedback.title}
                    </div>
                    <div style={{ fontSize: '0.82rem', lineHeight: 1.45 }}>
                      {smsModal.feedback.detail}
                    </div>
                    {smsModal.feedback.messageId && (
                      <div style={{ fontSize: '0.74rem', marginTop: '4px', opacity: 0.85 }}>
                        Semaphore Message ID: <code>#{smsModal.feedback.messageId}</code>
                      </div>
                    )}
                    {smsModal.feedback.type === 'warning' &&
                      smsModal.feedback.title === 'Duplicate SMS Prevented' && (
                        <div style={{ marginTop: '8px' }}>
                          <button
                            type="button"
                            className={`${styles.btnOutline} ${styles.btnCompact}`}
                            disabled={smsModal.sending}
                            onClick={() => handleSendDirectInquirySms(true)}
                          >
                            Send Anyway
                          </button>
                        </div>
                      )}
                  </div>
                )}

                <div className={styles.formGrid2}>
                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="inq-sms-phone">
                      Recipient Mobile Number<span className={styles.reqStar}>*</span>
                    </label>
                    <input
                      id="inq-sms-phone"
                      type="tel"
                      className={`${styles.formControl} ${smsModal.recipient.trim() && !phoneOk ? styles.inputInvalid : ''}`}
                      value={smsModal.recipient}
                      onChange={(e) =>
                        setSmsModal((prev) => ({
                          ...prev,
                          recipient: e.target.value,
                          feedback: null,
                        }))
                      }
                      placeholder="09XX XXX XXXX or +639XXXXXXXXX"
                    />
                    {smsModal.recipient.trim() ? (
                      phoneOk ? (
                        <span className={styles.cellSub} style={{ color: 'var(--status-ok-text)' }}>
                          ✓ Valid PH mobile ({normalizedNum})
                        </span>
                      ) : (
                        <span className={styles.fieldError}>
                          Enter an 11-digit PH mobile number (e.g. 09171234567).
                        </span>
                      )
                    ) : (
                      <span className={styles.fieldError}>
                        No contact number on this inquiry — enter a valid mobile number.
                      </span>
                    )}
                  </div>

                  <div className={styles.formGroup}>
                    <label className={styles.fieldLabel} htmlFor="inq-sms-tpl">
                      Message Template
                    </label>
                    <select
                      id="inq-sms-tpl"
                      className={styles.formControl}
                      value={smsModal.template}
                      onChange={(e) => {
                        const nextTpl = e.target.value as typeof smsModal.template;
                        setSmsModal((prev) => ({
                          ...prev,
                          template: nextTpl,
                          message:
                            nextTpl === 'CUSTOM'
                              ? prev.message
                              : buildSmsPresetForInquiry(smsApp, nextTpl),
                          feedback: null,
                        }));
                      }}
                    >
                      <option value="INQUIRY_UPDATE">Inquiry Status Update</option>
                      <option value="INQUIRY_APPROVED">Approval Notification</option>
                      <option value="INQUIRY_REJECTED">Rejection Notice</option>
                      <option value="DOC_FOLLOWUP">Death Certificate Follow-up</option>
                      <option value="CUSTOM">Custom Message</option>
                    </select>
                  </div>
                </div>

                <div className={styles.formGroup}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label className={styles.fieldLabel} htmlFor="inq-sms-body">
                      SMS Message Content<span className={styles.reqStar}>*</span>
                    </label>
                    <span className={styles.cellSub}>
                      {seg.chars} / {seg.maxChars} chars · {seg.segments}{' '}
                      {seg.segments === 1 ? 'segment' : 'segments'} ({seg.encoding})
                    </span>
                  </div>
                  <textarea
                    id="inq-sms-body"
                    rows={5}
                    className={styles.formControl}
                    value={smsModal.message}
                    onChange={(e) =>
                      setSmsModal((prev) => ({
                        ...prev,
                        message: e.target.value,
                        feedback: null,
                      }))
                    }
                    placeholder="Type the SMS message to send to the inquiry requester..."
                  />
                  <span className={styles.cellSub}>
                    Dispatched via Semaphore SMS Gateway. Provider acceptance (Pending/Queued) and
                    carrier status (Sent/Failed) are logged automatically in Inquiry History.
                  </span>
                </div>
              </div>

              <div className={styles.modalFooter}>
                <div className={styles.modalFooterLeft}>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    disabled={syncingSmsInquiryId === smsApp.id}
                    onClick={() => handleRefreshInquirySms(smsApp.id, false)}
                  >
                    {syncingSmsInquiryId === smsApp.id ? 'Checking Status…' : 'Refresh Status'}
                  </button>
                </div>
                <div className={styles.modalFooterRight}>
                  <button
                    type="button"
                    className={styles.btnOutline}
                    disabled={smsModal.sending}
                    onClick={() => setSmsModal((prev) => ({ ...prev, open: false }))}
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    className={styles.btnGold}
                    disabled={smsModal.sending || !phoneOk || !smsModal.message.trim()}
                    onClick={() => handleSendDirectInquirySms(false)}
                  >
                    {smsModal.sending ? 'Sending via Semaphore…' : 'Send SMS'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================================================================
          FULLSCREEN IMAGE LIGHTBOX
         ================================================================ */}
      {lightboxImage && (
        <div className={styles.lightboxOverlay} onClick={() => setLightboxImage(null)}>
          <div className={styles.lightboxContainer} onClick={(e) => e.stopPropagation()}>
            <div className={styles.lightboxHeader}>
              <span className={styles.lightboxTitle}>{lightboxImage.title}</span>
              <div className={styles.docToolbarActions}>
                <a
                  href={lightboxImage.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${styles.btnGhost} ${styles.btnCompact}`}
                >
                  Open Original ↗
                </a>
                <a
                  href={lightboxImage.url}
                  download="death-certificate"
                  className={`${styles.btnOutline} ${styles.btnCompact}`}
                >
                  Download
                </a>
                <button
                  type="button"
                  className={styles.modalClose}
                  onClick={() => setLightboxImage(null)}
                >
                  ×
                </button>
              </div>
            </div>
            <div className={styles.lightboxBody}>
              <img
                src={lightboxImage.url}
                alt="Death Certificate Fullscreen"
                className={styles.lightboxImg}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
