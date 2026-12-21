'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import styles from './page.module.css';
import { EmbeddedThemeCustomizer } from '../../../../components/ThemeCustomizer';
import { useTheme } from '../../../../components/ThemeProvider';
import {
  AlertTriangleIcon,
  BarChartIcon,
  BrandCrestIcon,
  CameraIcon,
  CheckCircleIcon,
  CoinStackIcon,
  DatabaseBackupIcon,
  DeceasedIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  FolderIcon,
  InfoCircleIcon,
  InquiriesIcon,
  LandmarkIcon,
  LockIcon,
  PaletteIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SignOutIcon,
  SmsIcon,
} from '../../../../components/AdminIcons';
import {
  getSettingsData,
  getCemeteryOperationalDiagnostics,
  standardizeAnnualRentalRate,
  exportDeceasedMasterlistCsv,
  exportPaymentLedgerCsv,
  exportOverdueAccountsCsv,
  updateAdminProfile,
  updateAdminPassword,
  requestAdminGmailVerification,
  confirmAdminGmailVerification,
  requestOldRecoveryGmailOtp,
  verifyOldRecoveryGmailOtp,
  requestNewRecoveryGmailOtp,
  confirmNewRecoveryGmailOtp,
  disconnectAdminGmailApi,
  updateSessionTimeout,
  logoutAllDevices,
  updateSystemSettings,
  resetSystemSettingsToDefaults,
  updateNotificationSettings,
  updateSmsSettings,
  testSmsConnection,
  updateEmailSettings,
  testEmailConnection,
  updateUserMobileSettings,
  updateAppearanceSettings,
  triggerManualBackup,
  getAuditLogs,
  exportAuditLogsCsv,
  clearAuditLogs,
} from '../../../actions/settings';

type TabKey =
  | 'account'
  | 'operations'
  | 'office_portal'
  | 'communications'
  | 'appearance'
  | 'reports_audit';

interface Toast {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

interface SystemStats {
  deceasedCount: number;
  archivedDeceasedCount: number;
  paymentCount: number;
  payorCount: number;
  inquiryCount: number;
  pendingInquiriesCount: number;
  announcementCount: number;
  smsCount: number;
  adminCount: number;
}

interface OperationalDiagnostics {
  totalActiveGraves: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
  totalCollected: number;
  totalBalance: number;
  missingContactCount: number;
  missingLocationCount: number;
  needsReviewCount: number;
  unassignedPayorCount: number;
  unsetRateCount: number;
  commonAnnualRate: number;
}

const DEFAULT_STATS: SystemStats = {
  deceasedCount: 0,
  archivedDeceasedCount: 0,
  paymentCount: 0,
  payorCount: 0,
  inquiryCount: 0,
  pendingInquiriesCount: 0,
  announcementCount: 0,
  smsCount: 0,
  adminCount: 1,
};

const DEFAULT_DIAG: OperationalDiagnostics = {
  totalActiveGraves: 0,
  paidCount: 0,
  partialCount: 0,
  unpaidCount: 0,
  totalCollected: 0,
  totalBalance: 0,
  missingContactCount: 0,
  missingLocationCount: 0,
  needsReviewCount: 0,
  unassignedPayorCount: 0,
  unsetRateCount: 0,
  commonAnnualRate: 500,
};

function triggerDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function formatPhp(amount: number) {
  return `₱${Number(amount || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function resizeImageToDataUrl(file: File, maxSize = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const src = reader.result as string;
      const img = new Image();
      img.onerror = () => resolve(src);
      img.onload = () => {
        try {
          const scale = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(src);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(src);
        }
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

export default function AdminSettingsPage() {
  const { mode: activeThemeMode } = useTheme();
  const [activeTab, setActiveTab] = useState<TabKey>('account');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [stats, setStats] = useState<SystemStats>(DEFAULT_STATS);
  const [diag, setDiag] = useState<OperationalDiagnostics>(DEFAULT_DIAG);
  const [loadingDiag, setLoadingDiag] = useState(false);

  // ── 1. Account & Security State ─────────────────────────
  const [fullName, setFullName] = useState('Super Admin');
  const [username, setUsername] = useState('superadmin');
  const [email, setEmail] = useState('admin@jasaan.gov.ph');
  const [contactNumber, setContactNumber] = useState('+63 88 888 0000');
  const [role, setRole] = useState('Super Administrator');
  const [department, setDepartment] = useState('MEEDO - Municipal Economic Enterprises Development Office');
  const [avatar, setAvatar] = useState<string | null>(null);
  const [adminCreatedAt, setAdminCreatedAt] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [sessionTimeout, setSessionTimeout] = useState(60);

  // Verified Gmail & Forgot Password Recovery state
  const [adminEmailVerified, setAdminEmailVerified] = useState(false);
  const [adminEmailVerifiedAt, setAdminEmailVerifiedAt] = useState<string | null>(null);
  const [gmailDraft, setGmailDraft] = useState('');
  const [gmailCurrentPassword, setGmailCurrentPassword] = useState('');
  const [showGmailPassword, setShowGmailPassword] = useState(false);
  const [gmailOtpSent, setGmailOtpSent] = useState(false);
  const [gmailOtpTarget, setGmailOtpTarget] = useState('');
  const [gmailOtpCode, setGmailOtpCode] = useState('');
  const [gmailSendingOtp, setGmailSendingOtp] = useState(false);
  const [gmailVerifyingOtp, setGmailVerifyingOtp] = useState(false);
  const [gmailCooldown, setGmailCooldown] = useState(0);
  const [gmailApiConnected, setGmailApiConnected] = useState(false);
  const [gmailApiClientConfigured, setGmailApiClientConfigured] = useState(false);
  const [gmailApiSenderEmail, setGmailApiSenderEmail] = useState<string | null>(null);
  const [disconnectingGmailApi, setDisconnectingGmailApi] = useState(false);

  // 2-Phase Change Verified Recovery Email State (Current Password -> Old Gmail OTP -> New Gmail OTP)
  const [changeRecoveryOpen, setChangeRecoveryOpen] = useState(false);
  const [changePhase, setChangePhase] = useState<'verify_old' | 'verify_new'>('verify_old');
  const [changeCurrentPassword, setChangeCurrentPassword] = useState('');
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [changeOldOtpSent, setChangeOldOtpSent] = useState(false);
  const [changeOldOtpCode, setChangeOldOtpCode] = useState('');
  const [changeNewEmail, setChangeNewEmail] = useState('');
  const [changeNewOtpSent, setChangeNewOtpSent] = useState(false);
  const [changeNewOtpCode, setChangeNewOtpCode] = useState('');
  const [changeBusy, setChangeBusy] = useState(false);
  const [changeCooldown, setChangeCooldown] = useState(0);

  // ── 2. Cemetery Operations & Fees State ─────────────────
  const [standardRateInput, setStandardRateInput] = useState(500);
  const [rateScope, setRateScope] = useState<'missing_only' | 'all_active'>('missing_only');
  const [confirmRateModalOpen, setConfirmRateModalOpen] = useState(false);

  // ── 4. Office & Public Portal State ─────────────────────
  const [systemName, setSystemName] = useState('Eternal Rest - Cemetery Management System');
  const [systemDescription, setSystemDescription] = useState('Web and Mobile-based Cemetery Management System for the Municipality of Jasaan');
  const [systemLogo, setSystemLogo] = useState<string | null>(null);
  const [sysContactNumber, setSysContactNumber] = useState('+63 88 888 0000');
  const [officialEmail, setOfficialEmail] = useState('admin@jasaan.gov.ph');
  const [officeAddress, setOfficeAddress] = useState('MEEDO (Municipal Economic Enterprises Development Office), Municipal Hall, Jasaan, Misamis Oriental');
  const [userAccessEnabled, setUserAccessEnabled] = useState(true);
  const [inquiriesEnabled, setInquiriesEnabled] = useState(true);
  const [announcementsEnabled, setAnnouncementsEnabled] = useState(true);
  const [graveLocatorEnabled, setGraveLocatorEnabled] = useState(true);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState(
    'The cemetery management portal is currently undergoing scheduled maintenance. Please check back shortly.'
  );
  const [resetDefaultsModalOpen, setResetDefaultsModalOpen] = useState(false);

  // ── 5. Communications (SMS, Email & Alerts) State ───────
  const [smsEnabled, setSmsEnabled] = useState(true);
  const [smsProvider, setSmsProvider] = useState('Semaphore');
  const [smsSenderName, setSmsSenderName] = useState('SEMAPHORE');
  const [smsConfigured, setSmsConfigured] = useState(false);
  const [testSmsModalOpen, setTestSmsModalOpen] = useState(false);
  const [testSmsPhone, setTestSmsPhone] = useState('09171234567');
  const [testingSms, setTestingSms] = useState(false);

  const [emailEnabled, setEmailEnabled] = useState(true);
  const [emailSenderName, setEmailSenderName] = useState('Municipality of Jasaan Cemetery Management System');
  const [emailSenderAddress, setEmailSenderAddress] = useState('admin@jasaan.gov.ph');
  const [emailConfigured, setEmailConfigured] = useState(false);
  const [testEmailModalOpen, setTestEmailModalOpen] = useState(false);
  const [testEmailAddress, setTestEmailAddress] = useState('admin@jasaan.gov.ph');
  const [testingEmail, setTestingEmail] = useState(false);

  const [notifNewInquiry, setNotifNewInquiry] = useState(true);
  const [notifInquiryAccepted, setNotifInquiryAccepted] = useState(true);
  const [notifInquiryRejected, setNotifInquiryRejected] = useState(true);
  const [notifPayment, setNotifPayment] = useState(true);
  const [notifOverduePayment, setNotifOverduePayment] = useState(true);
  const [notifAnnouncement, setNotifAnnouncement] = useState(true);

  // ── 7. Reports, Backups & Audit State ───────────────────
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [lastBackupFile, setLastBackupFile] = useState<string | null>(null);
  const [lastBackupChecksum, setLastBackupChecksum] = useState<string | null>(null);
  const [runningExportKey, setRunningExportKey] = useState<string | null>(null);

  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditCount, setAuditCount] = useState(0);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditCategory, setAuditCategory] = useState('ALL');
  const [auditStatusFilter, setAuditStatusFilter] = useState('ALL');
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
  const [loadingAudit, setLoadingAudit] = useState(false);

  // ── Confirmation Modals ─────────────────────────────────
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [logoutAllModalOpen, setLogoutAllModalOpen] = useState(false);
  const [maintenanceModalOpen, setMaintenanceModalOpen] = useState(false);
  const [clearAuditModalOpen, setClearAuditModalOpen] = useState(false);

  const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const removeToast = (id: number) => setToasts((prev) => prev.filter((t) => t.id !== id));

  const fetchDiagnostics = useCallback(async () => {
    setLoadingDiag(true);
    try {
      const res = await getCemeteryOperationalDiagnostics();
      if (res.success && res.diagnostics) {
        setDiag(res.diagnostics);
        setStandardRateInput(res.diagnostics.commonAnnualRate || 500);
      }
    } catch (e) {
      console.error('Diagnostics error', e);
    } finally {
      setLoadingDiag(false);
    }
  }, []);

  const fetchInitialData = useCallback(async () => {
    setLoading(true);
    try {
      let currentAdminEmail = '';
      try {
        const stored = localStorage.getItem('adminProfile');
        if (stored) {
          const parsed = JSON.parse(stored);
          currentAdminEmail = parsed.emailAddress || parsed.email || '';
        }
      } catch { }

      const [res, diagRes] = await Promise.all([
        getSettingsData(currentAdminEmail || undefined),
        getCemeteryOperationalDiagnostics(),
      ]);

      if (diagRes.success && diagRes.diagnostics) {
        setDiag(diagRes.diagnostics);
        setStandardRateInput(diagRes.diagnostics.commonAnnualRate || 500);
      }

      if (res.success && res.settings) {
        const s = res.settings;
        const a = res.admin;

        if (a) {
          setFullName(a.name || 'Super Admin');
          setUsername(a.username || 'superadmin');
          setEmail(a.email || currentAdminEmail);
          setGmailDraft(a.email || currentAdminEmail);
          setContactNumber(a.contactNumber || '+63 88 888 0000');
          setRole(a.role || 'Super Administrator');
          setDepartment(a.department || 'MEEDO - Municipal Economic Enterprises Development Office');
          setAvatar(a.avatar || null);
          setSessionTimeout(a.sessionTimeout || s.sessionTimeout || 60);
          setAdminCreatedAt(
            a.createdAt
              ? new Date(a.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
              : null
          );
        }

        if (res.adminEmailVerification) {
          setAdminEmailVerified(Boolean(res.adminEmailVerification.verified));
          setAdminEmailVerifiedAt(res.adminEmailVerification.verifiedAt || null);
          if (res.adminEmailVerification.oldEmailChangeAuthorized) {
            setChangePhase('verify_new');
          }
          if (res.adminEmailVerification.pendingEmail && !res.adminEmailVerification.verified) {
            setGmailDraft(res.adminEmailVerification.pendingEmail);
            setGmailOtpSent(true);
            setGmailOtpTarget(res.adminEmailVerification.pendingEmail);
            if (res.adminEmailVerification.pendingCooldownSeconds > 0) {
              setGmailCooldown(res.adminEmailVerification.pendingCooldownSeconds);
            }
          }
        }
        if (res.gmailApi) {
          setGmailApiConnected(Boolean(res.gmailApi.connected));
          setGmailApiClientConfigured(Boolean(res.gmailApi.clientConfigured));
          setGmailApiSenderEmail(res.gmailApi.senderEmail || null);
        }

        if (res.stats) setStats(res.stats);

        setSystemName(s.systemName || 'Eternal Rest - Cemetery Management System');
        setSystemDescription(s.systemDescription || '');
        setSystemLogo(s.systemLogo || null);
        setSysContactNumber(s.contactNumber || '');
        setOfficialEmail(s.officialEmail || '');
        setOfficeAddress(s.officeAddress || '');

        setUserAccessEnabled(s.userAccessEnabled);
        setInquiriesEnabled(s.inquiriesEnabled);
        setAnnouncementsEnabled(s.announcementsEnabled);
        setGraveLocatorEnabled(s.graveLocatorEnabled);
        setMaintenanceMode(s.maintenanceMode);
        setMaintenanceMessage(s.maintenanceMessage);

        setSmsEnabled(s.smsEnabled);
        setSmsProvider(s.smsProvider || 'Semaphore');
        setSmsSenderName(s.smsSenderName || 'SEMAPHORE');
        setSmsConfigured(res.gateways?.smsConfigured ?? false);

        setEmailEnabled(s.emailEnabled);
        setEmailSenderName(s.emailSenderName || 'Municipality of Jasaan Cemetery Management System');
        setEmailSenderAddress(s.emailSenderAddress || 'admin@jasaan.gov.ph');
        setEmailConfigured(res.gateways?.emailConfigured ?? false);

        setNotifNewInquiry(s.notifNewInquiry);
        setNotifInquiryAccepted(s.notifInquiryAccepted);
        setNotifInquiryRejected(s.notifInquiryRejected);
        setNotifPayment(s.notifPayment);
        setNotifOverduePayment(s.notifOverduePayment);
        setNotifAnnouncement(s.notifAnnouncement);

        setLastBackupAt(
          s.lastBackupAt ? new Date(s.lastBackupAt).toLocaleString('en-US', { timeZone: 'Asia/Manila' }) : null
        );
        setLastBackupFile(s.lastBackupFile || null);

        setAuditLogs(res.auditLogs || []);
        setAuditCount(res.auditCount || 0);
        setAuditTotalPages(Math.ceil((res.auditCount || 0) / 15) || 1);
      } else {
        showToast(res.error || 'Could not load settings from server.', 'error');
      }
    } catch {
      showToast('Network error while retrieving settings.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchInitialData();
  }, [fetchInitialData]);

  // Handle OAuth return from /api/admin/gmail/callback
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab') as TabKey | null;
    const gmailApiParam = params.get('gmailApi');
    const gmailEmailParam = params.get('gmailEmail');
    const gmailErrParam = params.get('gmailApiError');

    if (
      tabParam &&
      ['account', 'operations', 'office_portal', 'communications', 'appearance', 'reports_audit'].includes(tabParam)
    ) {
      setActiveTab(tabParam);
    }

    if (gmailApiParam === 'connected') {
      showToast(
        gmailEmailParam
          ? `Gmail API connected as ${gmailEmailParam}! OTP codes & approval emails will now send via Gmail REST API.`
          : 'Gmail API connected successfully! OTP codes & approval emails are now active.',
        'success'
      );
      fetchInitialData();
    } else if (gmailApiParam === 'api_only') {
      showToast(gmailErrParam || 'Gmail API sender connected.', 'info');
      fetchInitialData();
    } else if (gmailApiParam === 'error') {
      showToast(gmailErrParam || 'Could not connect Gmail API. Please try again.', 'error');
    }

    if (gmailApiParam || gmailEmailParam || gmailErrParam || tabParam) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [showToast, fetchInitialData]);

  const handleDisconnectGmailApi = async () => {
    setDisconnectingGmailApi(true);
    try {
      const res = await disconnectAdminGmailApi();
      if (res.success) {
        setGmailApiConnected(false);
        setGmailApiSenderEmail(null);
        showToast(res.message || 'Gmail API disconnected.', 'info');
        fetchInitialData();
      } else {
        showToast(res.error || 'Failed to disconnect Gmail API.', 'error');
      }
    } catch {
      showToast('Error disconnecting Gmail API.', 'error');
    } finally {
      setDisconnectingGmailApi(false);
    }
  };

  const fetchAuditLogs = useCallback(
    async (page = 1, category = auditCategory, search = auditSearch, status = auditStatusFilter) => {
      setLoadingAudit(true);
      try {
        const res = await getAuditLogs({ category, status, search, page, limit: 15 });
        if (res.success) {
          setAuditLogs(res.logs || []);
          setAuditCount(res.total || 0);
          setAuditPage(res.page || 1);
          setAuditTotalPages(res.totalPages || 1);
        }
      } catch (e) {
        console.error('Failed to load audit logs', e);
      } finally {
        setLoadingAudit(false);
      }
    },
    [auditCategory, auditSearch, auditStatusFilter]
  );

  // ── Derived Metrics ─────────────────────────────────────
  const totalDataIssues =
    diag.missingContactCount + diag.missingLocationCount + diag.needsReviewCount + diag.unassignedPayorCount;

  const passwordChecks = useMemo(
    () => ({
      length: newPassword.length >= 12,
      upper: /[A-Z]/.test(newPassword),
      lower: /[a-z]/.test(newPassword),
      number: /[0-9]/.test(newPassword),
      special: /[^A-Za-z0-9]/.test(newPassword),
      matches: Boolean(newPassword) && newPassword === confirmPassword,
    }),
    [newPassword, confirmPassword]
  );

  const passwordStrength = useMemo(() => {
    if (!newPassword) return { score: 0, label: 'None', color: 'var(--text-tertiary)' };
    let score = 0;
    if (newPassword.length >= 12) score += 1;
    if (/[A-Z]/.test(newPassword) && /[a-z]/.test(newPassword)) score += 1;
    if (/[0-9]/.test(newPassword)) score += 1;
    if (/[^A-Za-z0-9]/.test(newPassword)) score += 1;

    if (score <= 1) return { score: 1, label: 'Weak', color: 'var(--status-err-text)' };
    if (score === 2) return { score: 2, label: 'Fair', color: 'var(--brass-text)' };
    if (score === 3) return { score: 3, label: 'Good', color: 'var(--primary-text)' };
    return { score: 4, label: 'Strong', color: 'var(--status-ok-text)' };
  }, [newPassword]);

  // ── Handlers ────────────────────────────────────────────
  const handleSaveProfile = async () => {
    setSaving(true);
    try {
      const res = await updateAdminProfile(email, {
        name: fullName,
        username,
        contactNumber,
        department,
        avatar,
        role,
      });
      if (res.success) {
        if (contactNumber.trim()) {
          setSysContactNumber(contactNumber.trim());
        }
        window.dispatchEvent(
          new CustomEvent('eternalrest:profile-updated', {
            detail: { name: fullName, role, avatar },
          })
        );
        if (contactNumber.trim()) {
          window.dispatchEvent(
            new CustomEvent('eternalrest:contact-updated', {
              detail: { contactNumber: contactNumber.trim() },
            })
          );
        }
        showToast('Admin profile & Contact Us number updated successfully!', 'success');
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Failed to update profile.', 'error');
      }
    } catch {
      showToast('Error updating profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      showToast('Profile image size must be under 5MB.', 'error');
      return;
    }
    try {
      const optimized = await resizeImageToDataUrl(file, 256);
      setAvatar(optimized);
      showToast('Photo loaded. Click "Save Profile" to apply.', 'info');
    } catch {
      showToast('Could not process selected image.', 'error');
    }
  };

  const handleSystemLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      showToast('Logo image size must be under 5MB.', 'error');
      return;
    }
    setSaving(true);
    try {
      const optimized = await resizeImageToDataUrl(file, 256);
      setSystemLogo(optimized);
      const res = await updateSystemSettings({ systemLogo: optimized }, email);
      if (res.success) {
        window.dispatchEvent(
          new CustomEvent('eternalrest:branding-updated', {
            detail: { systemLogo: optimized },
          })
        );
        showToast('Municipal seal updated across Admin Sidebar & Public Navbar!', 'success');
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Failed to save uploaded logo.', 'error');
      }
    } catch {
      showToast('Could not upload logo image.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveSystemLogo = async () => {
    setSaving(true);
    try {
      setSystemLogo(null);
      const res = await updateSystemSettings({ systemLogo: null }, email);
      if (res.success) {
        window.dispatchEvent(
          new CustomEvent('eternalrest:branding-updated', {
            detail: { systemLogo: null },
          })
        );
        showToast('Municipal seal removed and reset to default icon.', 'info');
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Failed to remove logo.', 'error');
      }
    } catch {
      showToast('Error removing logo.', 'error');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (gmailCooldown <= 0) return;
    const timer = setInterval(() => {
      setGmailCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [gmailCooldown]);

  const normalizedCurrentEmail = email.trim().toLowerCase();
  const normalizedGmailDraft = gmailDraft.trim().toLowerCase();
  const isChangingGmail = Boolean(normalizedGmailDraft) && normalizedGmailDraft !== normalizedCurrentEmail;

  useEffect(() => {
    if (changeCooldown <= 0) return;
    const timer = setInterval(() => {
      setChangeCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [changeCooldown]);

  const resetChangeRecoveryWizard = () => {
    setChangeRecoveryOpen(false);
    setChangeCurrentPassword('');
    setShowChangePassword(false);
    setChangeOldOtpSent(false);
    setChangeOldOtpCode('');
    setChangeNewEmail('');
    setChangeNewOtpSent(false);
    setChangeNewOtpCode('');
    setChangeCooldown(0);
  };

  const handleSendOldRecoveryOtp = async () => {
    if (!changeCurrentPassword) {
      showToast('Enter your current password to verify your identity.', 'error');
      return;
    }
    setChangeBusy(true);
    try {
      const res = await requestOldRecoveryGmailOtp(changeCurrentPassword);
      if (res.success) {
        setChangeOldOtpSent(true);
        setChangeOldOtpCode('');
        setChangeCooldown(res.retryAfterSeconds || 60);
        showToast(res.message || 'Verification code sent to your current recovery Gmail.', 'success');
        fetchAuditLogs();
      } else if (res.alreadySent) {
        setChangeOldOtpSent(true);
        if (res.retryAfterSeconds) setChangeCooldown(res.retryAfterSeconds);
        showToast(res.error || 'A code was already sent to your current recovery Gmail.', 'info');
      } else {
        showToast(res.error || 'Could not send code to current recovery Gmail.', 'error');
      }
    } catch {
      showToast('Network error while sending verification code.', 'error');
    } finally {
      setChangeBusy(false);
    }
  };

  const handleVerifyOldRecoveryOtp = async () => {
    const cleanCode = changeOldOtpCode.trim().replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      showToast('Enter the 6-digit verification code sent to your current Gmail.', 'error');
      return;
    }
    setChangeBusy(true);
    try {
      const res = await verifyOldRecoveryGmailOtp(cleanCode);
      if (res.success) {
        setChangePhase('verify_new');
        setChangeOldOtpSent(false);
        setChangeOldOtpCode('');
        setChangeCurrentPassword('');
        setChangeCooldown(0);
        showToast(res.message || 'Current Gmail verified! Now enter your new recovery Gmail.', 'success');
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Incorrect verification code.', 'error');
      }
    } catch {
      showToast('Network error while verifying current Gmail.', 'error');
    } finally {
      setChangeBusy(false);
    }
  };

  const handleSendNewRecoveryOtp = async () => {
    const cleanNew = changeNewEmail.trim().toLowerCase();
    if (!cleanNew || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanNew)) {
      showToast('Enter a valid new Gmail address.', 'error');
      return;
    }
    setChangeBusy(true);
    try {
      const res = await requestNewRecoveryGmailOtp(cleanNew);
      if (res.success) {
        setChangeNewOtpSent(true);
        setChangeNewOtpCode('');
        setChangeCooldown(res.retryAfterSeconds || 60);
        showToast(res.message || `Verification code sent to ${cleanNew}.`, 'success');
        fetchAuditLogs();
      } else if (res.alreadySent) {
        setChangeNewOtpSent(true);
        if (res.retryAfterSeconds) setChangeCooldown(res.retryAfterSeconds);
        showToast(res.error || 'Code already sent to your new Gmail.', 'info');
      } else {
        if (res.phase1Expired) setChangePhase('verify_old');
        showToast(res.error || 'Could not send code to new Gmail.', 'error');
      }
    } catch {
      showToast('Network error while sending code to new Gmail.', 'error');
    } finally {
      setChangeBusy(false);
    }
  };

  const handleConfirmNewRecoveryOtp = async () => {
    const cleanNew = changeNewEmail.trim().toLowerCase();
    const cleanCode = changeNewOtpCode.trim().replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      showToast('Enter the 6-digit verification code sent to your new Gmail.', 'error');
      return;
    }
    setChangeBusy(true);
    try {
      const res = await confirmNewRecoveryGmailOtp(cleanNew, cleanCode);
      if (res.success && res.email) {
        const updated = res.email;
        setEmail(updated);
        setGmailDraft(updated);
        setAdminEmailVerified(true);
        setAdminEmailVerifiedAt(res.verifiedAt || new Date().toISOString());
        setChangePhase('verify_old');
        resetChangeRecoveryWizard();
        window.dispatchEvent(
          new CustomEvent('eternalrest:profile-updated', {
            detail: { email: updated },
          })
        );
        showToast(res.message || `Recovery Gmail updated to ${updated}!`, 'success');
        fetchAuditLogs();
      } else {
        if (res.phase1Expired) setChangePhase('verify_old');
        showToast(res.error || 'Could not verify new Gmail code.', 'error');
      }
    } catch {
      showToast('Network error while updating recovery Gmail.', 'error');
    } finally {
      setChangeBusy(false);
    }
  };

  const handleSendAdminGmailOtp = async () => {
    if (!normalizedGmailDraft || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizedGmailDraft)) {
      showToast('Please enter a valid Gmail address.', 'error');
      return;
    }
    if (isChangingGmail && !gmailCurrentPassword) {
      showToast('Enter your current password to change your administrator Gmail.', 'error');
      return;
    }
    setGmailSendingOtp(true);
    try {
      const res = await requestAdminGmailVerification(
        normalizedGmailDraft,
        isChangingGmail ? gmailCurrentPassword : undefined
      );
      if (res.success) {
        setGmailOtpSent(true);
        setGmailOtpTarget(res.targetEmail || normalizedGmailDraft);
        setGmailOtpCode('');
        setGmailCooldown(60);
        showToast(res.message || 'Verification code sent to your Gmail inbox.', 'success');
        fetchAuditLogs();
      } else if (res.alreadySent) {
        setGmailOtpSent(true);
        setGmailOtpTarget(res.targetEmail || normalizedGmailDraft);
        if (typeof res.retryAfterSeconds === 'number' && res.retryAfterSeconds > 0) {
          setGmailCooldown(res.retryAfterSeconds);
        }
        showToast(
          res.error || 'A verification code was already sent. Please enter the 6-digit code below.',
          'info'
        );
      } else {
        showToast(res.error || 'Could not send verification code.', 'error');
      }
    } catch {
      showToast('Network error while sending verification code.', 'error');
    } finally {
      setGmailSendingOtp(false);
    }
  };

  const handleConfirmAdminGmailOtp = async () => {
    const cleanTarget = (gmailOtpTarget || normalizedGmailDraft).trim().toLowerCase();
    const cleanCode = gmailOtpCode.trim().replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      showToast('Please enter the 6-digit verification code sent to your Gmail.', 'error');
      return;
    }
    const changingTarget = cleanTarget !== normalizedCurrentEmail;
    if (changingTarget && !gmailCurrentPassword) {
      showToast('Enter your current password to confirm the Gmail change.', 'error');
      return;
    }
    setGmailVerifyingOtp(true);
    try {
      const res = await confirmAdminGmailVerification(
        cleanTarget,
        cleanCode,
        changingTarget ? gmailCurrentPassword : undefined
      );
      if (res.success) {
        const verifiedEmail = res.email || cleanTarget;
        setEmail(verifiedEmail);
        setGmailDraft(verifiedEmail);
        setAdminEmailVerified(true);
        setAdminEmailVerifiedAt(res.verifiedAt || new Date().toISOString());
        setGmailOtpSent(false);
        setGmailOtpTarget('');
        setGmailOtpCode('');
        setGmailCurrentPassword('');
        setShowGmailPassword(false);
        setGmailCooldown(0);
        window.dispatchEvent(
          new CustomEvent('eternalrest:profile-updated', {
            detail: { email: verifiedEmail },
          })
        );
        showToast(res.message || 'Administrator Gmail verified and connected to Forgot Password!', 'success');
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Verification failed. Please check the 6-digit code.', 'error');
      }
    } catch {
      showToast('Error confirming Gmail verification code.', 'error');
    } finally {
      setGmailVerifyingOtp(false);
    }
  };

  const handleSavePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      showToast('Please fill in all password fields.', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast('New passwords do not match.', 'error');
      return;
    }
    if (
      !passwordChecks.length ||
      !passwordChecks.upper ||
      !passwordChecks.lower ||
      !passwordChecks.number ||
      !passwordChecks.special
    ) {
      showToast('Password does not meet all security requirements (12+ chars, upper, lower, number, special character).', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await updateAdminPassword(email, currentPassword, newPassword);
      if (res.success) {
        showToast('Password updated successfully!', 'success');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Failed to update password.', 'error');
      }
    } catch {
      showToast('Error updating password.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSessionTimeout = async () => {
    setSaving(true);
    try {
      const res = await updateSessionTimeout(sessionTimeout);
      if (res.success) {
        showToast(`Session timeout saved (${res.sessionTimeout} minutes).`, 'success');
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Failed to save session timeout.', 'error');
      }
    } catch {
      showToast('Error saving session timeout.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmLogoutAll = async () => {
    setSaving(true);
    try {
      const res = await logoutAllDevices(email);
      if (res.success) {
        showToast('Session terminated. Redirecting to login…', 'success');
        setLogoutAllModalOpen(false);
        if (typeof window !== 'undefined') {
          localStorage.removeItem('adminProfile');
          sessionStorage.removeItem('eternalrest_admin_tab_session');
          window.location.href = '/admin-log';
        }
      } else {
        showToast(res.error || 'Failed to terminate sessions.', 'error');
      }
    } catch {
      showToast('Error terminating sessions.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyRentalRate = async () => {
    setSaving(true);
    try {
      const res = await standardizeAnnualRentalRate(standardRateInput, rateScope);
      if (res.success) {
        setConfirmRateModalOpen(false);
        showToast(`Updated annual grave rental rate to ₱${res.rate} for ${res.updatedCount} record(s).`, 'success');
        fetchDiagnostics();
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Failed to update annual rental rate.', 'error');
      }
    } catch {
      showToast('Error updating rental rate.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveOfficeAndPortal = async (overrideMaintenance?: boolean) => {
    const isMaint = overrideMaintenance !== undefined ? overrideMaintenance : maintenanceMode;
    setSaving(true);
    try {
      const [sysRes, portalRes] = await Promise.all([
        updateSystemSettings(
          {
            systemName,
            systemDescription,
            systemLogo,
            contactNumber: sysContactNumber,
            officialEmail,
            officeAddress,
          },
          email
        ),
        updateUserMobileSettings(
          {
            userAccessEnabled,
            inquiriesEnabled,
            announcementsEnabled,
            graveLocatorEnabled,
            maintenanceMode: isMaint,
            maintenanceMessage,
          },
          email
        ),
      ]);

      if (sysRes.success && portalRes.success) {
        setMaintenanceMode(isMaint);
        setMaintenanceModalOpen(false);
        window.dispatchEvent(
          new CustomEvent('eternalrest:branding-updated', {
            detail: { systemLogo },
          })
        );
        showToast(
          isMaint ? 'Maintenance Mode is now ACTIVE for public visitors.' : 'Office details and Public Portal controls saved!',
          isMaint ? 'info' : 'success'
        );
        fetchAuditLogs();
      } else {
        showToast(sysRes.error || portalRes.error || 'Failed to save office & portal settings.', 'error');
      }
    } catch {
      showToast('Error saving office & portal settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmResetDefaults = async () => {
    setSaving(true);
    try {
      const res = await resetSystemSettingsToDefaults();
      if (res.success) {
        setResetDefaultsModalOpen(false);
        showToast('Office settings restored to Municipality of Jasaan defaults.', 'success');
        fetchInitialData();
      } else {
        showToast(res.error || 'Failed to restore defaults.', 'error');
      }
    } catch {
      showToast('Error restoring defaults.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCommunications = async () => {
    setSaving(true);
    try {
      const [smsRes, emailRes, notifRes] = await Promise.all([
        updateSmsSettings({ smsEnabled, smsProvider, smsSenderName }, email),
        updateEmailSettings({ emailEnabled, emailSenderName, emailSenderAddress }, email),
        updateNotificationSettings(
          {
            notifNewInquiry,
            notifInquiryAccepted,
            notifInquiryRejected,
            notifPayment,
            notifOverduePayment,
            notifAnnouncement,
          },
          email
        ),
      ]);
      if (smsRes.success && emailRes.success && notifRes.success) {
        showToast('SMS, Email, and alert preferences saved successfully!', 'success');
        fetchAuditLogs();
      } else {
        showToast(smsRes.error || emailRes.error || notifRes.error || 'Failed to save communication settings.', 'error');
      }
    } catch {
      showToast('Error saving communication settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSendTestSms = async () => {
    if (!testSmsPhone.trim()) {
      showToast('Please enter a valid target mobile number.', 'error');
      return;
    }
    setTestingSms(true);
    try {
      const res = await testSmsConnection(testSmsPhone, email);
      if (res.success) {
        showToast(res.message || 'Test SMS dispatched successfully!', 'success');
        setTestSmsModalOpen(false);
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Failed to dispatch test SMS.', 'error');
      }
    } catch {
      showToast('Error executing SMS test.', 'error');
    } finally {
      setTestingSms(false);
    }
  };

  const handleSendTestEmail = async () => {
    if (!testEmailAddress.trim()) {
      showToast('Please enter a valid recipient email address.', 'error');
      return;
    }
    setTestingEmail(true);
    try {
      const res = await testEmailConnection(testEmailAddress, email);
      if (res.success) {
        showToast(res.message || 'Test email sent successfully!', 'success');
        setTestEmailModalOpen(false);
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Failed to dispatch test email.', 'error');
      }
    } catch {
      showToast('Error executing Email test.', 'error');
    } finally {
      setTestingEmail(false);
    }
  };

  const handleSaveAppearance = async (newTheme: string) => {
    try {
      await updateAppearanceSettings({ defaultTheme: newTheme }, email);
      showToast(`Admin appearance updated (${newTheme.toUpperCase()} mode).`, 'success');
      fetchAuditLogs();
    } catch {
      showToast('Appearance updated locally.', 'info');
    }
  };

  // Municipal CSV & JSON Exports
  const handleRunExport = async (kind: 'deceased' | 'payments' | 'overdue' | 'audit') => {
    setRunningExportKey(kind);
    try {
      let res: { success: boolean; csv?: string; count?: number; filename?: string; error?: string };
      if (kind === 'deceased') res = await exportDeceasedMasterlistCsv();
      else if (kind === 'payments') res = await exportPaymentLedgerCsv();
      else if (kind === 'overdue') res = await exportOverdueAccountsCsv();
      else res = await exportAuditLogsCsv({ category: auditCategory, status: auditStatusFilter, search: auditSearch });

      if (res.success && res.csv) {
        triggerDownload(res.csv, res.filename || `jasaan_${kind}.csv`, 'text/csv;charset=utf-8;');
        showToast(`Downloaded ${res.count ?? 0} row(s) (${res.filename}).`, 'success');
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Export failed.', 'error');
      }
    } catch {
      showToast('Unexpected error while generating CSV export.', 'error');
    } finally {
      setRunningExportKey(null);
    }
  };

  const handleExecuteBackup = async () => {
    setRunningExportKey('backup');
    try {
      const res = await triggerManualBackup(email);
      if (res.success && res.jsonString) {
        triggerDownload(res.jsonString, res.filename || `cemetery_backup_${Date.now()}.json`, 'application/json');
        setLastBackupAt(new Date().toLocaleString('en-US', { timeZone: 'Asia/Manila' }));
        setLastBackupFile(res.filename || null);
        setLastBackupChecksum(res.checksum || null);
        setBackupModalOpen(false);
        showToast(
          `Full JSON backup downloaded (${res.counts?.deceasedRecords || 0} deceased, ${res.counts?.paymentRecords || 0} payments).`,
          'success'
        );
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Failed to create backup.', 'error');
      }
    } catch {
      showToast('Error generating manual backup.', 'error');
    } finally {
      setRunningExportKey(null);
    }
  };

  const handleClearAuditLogs = async () => {
    setSaving(true);
    try {
      const res = await clearAuditLogs(email);
      if (res.success) {
        setClearAuditModalOpen(false);
        showToast('Audit log history cleared.', 'success');
        fetchAuditLogs(1, 'ALL', '', 'ALL');
      } else {
        showToast(res.error || 'Failed to clear audit logs.', 'error');
      }
    } catch {
      showToast('Error clearing audit logs.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const formatTimestamp = (dateStr: string | Date) => {
    try {
      return new Date(dateStr).toLocaleString('en-US', {
        timeZone: 'Asia/Manila',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
    } catch {
      return String(dateStr);
    }
  };

  const navItems: { key: TabKey; label: string; icon: React.ReactNode; badge?: number }[] = [
    { key: 'account', label: 'Account & Security', icon: <LockIcon size={17} /> },
    { key: 'operations', label: 'Fees & Data Check', icon: <BarChartIcon size={17} />, badge: totalDataIssues > 0 ? totalDataIssues : undefined },
    { key: 'office_portal', label: 'Office & Public Portal', icon: <LandmarkIcon size={17} /> },
    { key: 'communications', label: 'SMS, Email & Alerts', icon: <SmsIcon size={17} /> },
    { key: 'appearance', label: 'Appearance', icon: <PaletteIcon size={17} /> },
    { key: 'reports_audit', label: 'Exports, Backup & Audit', icon: <FolderIcon size={17} />, badge: auditCount > 0 ? auditCount : undefined },
  ];

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: 16 }}>
        <div className={styles.spinner} style={{ width: 28, height: 28, borderWidth: 3 }}></div>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>Loading Cemetery Settings…</p>
      </div>
    );
  }

  return (
    <div className={styles.settingsContainer}>
      {/* Toast Notifications */}
      <div className={styles.toastContainer}>
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`${styles.toast} ${t.type === 'success' ? styles.toastSuccess : t.type === 'error' ? styles.toastError : styles.toastInfo
              }`}
          >
            <span className={styles.toastIcon}>
              {t.type === 'success' ? (
                <CheckCircleIcon size={16} />
              ) : t.type === 'error' ? (
                <AlertTriangleIcon size={16} />
              ) : (
                <InfoCircleIcon size={16} />
              )}
            </span>
            <span className={styles.toastMessage}>{t.message}</span>
            <button type="button" className={styles.toastClose} onClick={() => removeToast(t.id)}>
              ✕
            </button>
          </div>
        ))}
      </div>

      {/* Page Header */}
      <div className={styles.pageHeader}>
        <div className={styles.headerTitleGroup}>
          <h3>Settings</h3>
        </div>
        <div className={styles.headerBadges}>
          {maintenanceMode && (
            <span className={styles.maintenanceAlertBadge}>
              <AlertTriangleIcon size={14} />
              <span>Maintenance Mode Active</span>
            </span>
          )}
          <span className={styles.systemBadge}>
            <span className={styles.systemBadgeDot}></span>
            <span>Database Online</span>
          </span>
        </div>
      </div>

      {/* Main 2-Column Settings Layout */}
      <div className={styles.settingsLayout}>
        {/* Clean 7-Item Navigation Sidebar */}
        <aside className={styles.tabsNav}>
          <div className={styles.tabsNavLabel}>SETTINGS</div>
          {navItems.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`${styles.tabButton} ${activeTab === tab.key ? styles.tabButtonActive : ''}`}
              onClick={() => setActiveTab(tab.key)}
            >
              <span className={styles.tabIcon}>{tab.icon}</span>
              <span className={styles.tabText}>{tab.label}</span>
              {tab.badge !== undefined && <span className={styles.tabBadge}>{tab.badge}</span>}
            </button>
          ))}
        </aside>

        {/* Active Tab Content */}
        <main className={styles.contentArea}>
          {/* =================================================================
              1. ACCOUNT & SECURITY
             ================================================================= */}
          {activeTab === 'account' && (
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div className={styles.cardHeaderInfo}>
                  <h4>Account &amp; Security</h4>
                </div>
                <span className={styles.statusPill + ' ' + styles.statusSuccess}>{role}</span>
              </div>
              <div className={styles.cardBody}>
                {/* Profile Section */}
                <div className={styles.avatarSection}>
                  <div className={styles.avatarCircle}>
                    {avatar ? (
                      <img src={avatar} alt="Profile" className={styles.avatarImage} />
                    ) : (
                      <span>{fullName.charAt(0).toUpperCase() || 'A'}</span>
                    )}
                  </div>
                  <div className={styles.avatarActions}>
                    <div className={styles.avatarName}>{fullName}</div>
                    <div className={styles.avatarRole}>
                      {email} {adminCreatedAt ? `· Member since ${adminCreatedAt}` : ''}
                    </div>
                    <div className={styles.avatarButtons}>
                      <label className={styles.btnOutline + ' ' + styles.btnSmall} style={{ cursor: 'pointer' }}>
                        <CameraIcon size={14} />
                        <span>Upload Photo</span>
                        <input type="file" accept="image/*" onChange={handleAvatarUpload} style={{ display: 'none' }} />
                      </label>
                      {avatar && (
                        <button
                          type="button"
                          className={styles.btnDanger + ' ' + styles.btnSmall}
                          onClick={() => {
                            setAvatar(null);
                            showToast('Photo removed. Click "Save Profile" to apply.', 'info');
                          }}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className={styles.formGrid}>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Full Name</label>
                    <input type="text" className={styles.formInput} value={fullName} onChange={(e) => setFullName(e.target.value)} />
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Username</label>
                    <input type="text" className={styles.formInput} value={username} onChange={(e) => setUsername(e.target.value)} />
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Contact Number</label>
                    <input type="text" className={styles.formInput} value={contactNumber} onChange={(e) => setContactNumber(e.target.value)} />
                    <span className={styles.formHint}>Saving updates the hotline number shown on the public Contact Us page.</span>
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Department / Office</label>
                    <input type="text" className={styles.formInput} value={department} onChange={(e) => setDepartment(e.target.value)} />
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                  <button type="button" className={styles.btnGold} onClick={handleSaveProfile} disabled={saving}>
                    {saving && <span className={styles.spinner}></span>}
                    Save Profile
                  </button>
                </div>

                {/* Admin Account Security / Recovery Email */}
                <div className={styles.subSectionCard}>
                  <div className={styles.gmailSectionHeader}>
                    <div>
                      <h5 className={styles.gmailHeaderTitle}>
                        <InquiriesIcon size={16} />
                        <span>Admin Account Security / Recovery Email</span>
                      </h5>
                      <p className={styles.gmailHeaderSub}>
                        Official recovery Gmail used exclusively for Admin Forgot Password verification. Only a verified Gmail saved here can recover the admin account.
                      </p>
                    </div>
                    {adminEmailVerified ? (
                      <span className={`${styles.statusPill} ${styles.statusSuccess}`}>
                        <CheckCircleIcon size={13} />
                        <span>Verified</span>
                      </span>
                    ) : (
                      <span className={`${styles.statusPill} ${styles.statusWarning}`}>
                        <AlertTriangleIcon size={13} />
                        <span>Not Verified</span>
                      </span>
                    )}
                  </div>

                  {/* Summary Status Card */}
                  <div className={styles.recoverySummaryGrid}>
                    <div className={styles.recoverySummaryItem}>
                      <span className={styles.recoverySummaryLabel}>Registered Recovery Gmail</span>
                      <span className={styles.recoverySummaryValue}>{email || 'Not configured'}</span>
                    </div>
                    <div className={styles.recoverySummaryItem}>
                      <span className={styles.recoverySummaryLabel}>Verification Status</span>
                      <span className={styles.recoverySummaryValue}>
                        {adminEmailVerified ? 'Verified (Active for Forgot Password)' : 'Unverified (Forgot Password Disabled)'}
                      </span>
                    </div>
                    <div className={styles.recoverySummaryItem}>
                      <span className={styles.recoverySummaryLabel}>Last Verification Date</span>
                      <span className={styles.recoverySummaryValue}>
                        {adminEmailVerified && adminEmailVerifiedAt
                          ? new Date(adminEmailVerifiedAt).toLocaleString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                              hour: 'numeric',
                              minute: '2-digit',
                              timeZone: 'Asia/Manila',
                            })
                          : 'Not yet verified'}
                      </span>
                    </div>
                  </div>

                  {adminEmailVerified ? (
                    <>
                      {!changeRecoveryOpen ? (
                        <div className={styles.gmailActionsRow}>
                          <button
                            type="button"
                            className={styles.btnOutline}
                            onClick={() => setChangeRecoveryOpen(true)}
                          >
                            Change Recovery Email
                          </button>
                        </div>
                      ) : (
                        <div className={styles.recoveryChangePanel}>
                          <div className={styles.recoveryPhaseBar}>
                            <span
                              className={`${styles.recoveryPhaseBadge} ${
                                changePhase === 'verify_old'
                                  ? styles.recoveryPhaseActive
                                  : styles.recoveryPhaseDone
                              }`}
                            >
                              {changePhase === 'verify_old' ? '1.' : '✓'} Verify Current Recovery Gmail
                            </span>
                            <span
                              className={`${styles.recoveryPhaseBadge} ${
                                changePhase === 'verify_new' ? styles.recoveryPhaseActive : ''
                              }`}
                            >
                              2. Verify &amp; Save New Gmail
                            </span>
                          </div>

                          {changePhase === 'verify_old' ? (
                            <>
                              <div className={styles.formGroup} style={{ marginBottom: 4 }}>
                                <label className={styles.formLabel} htmlFor="change-recovery-current-pw">
                                  Current Administrator Password
                                </label>
                                <div className={styles.passwordInputWrapper}>
                                  <input
                                    id="change-recovery-current-pw"
                                    type={showChangePassword ? 'text' : 'password'}
                                    className={styles.formInput}
                                    value={changeCurrentPassword}
                                    onChange={(e) => setChangeCurrentPassword(e.target.value)}
                                    placeholder="Enter current password"
                                    autoComplete="current-password"
                                  />
                                  <button
                                    type="button"
                                    className={styles.passwordToggleBtn}
                                    onClick={() => setShowChangePassword((v) => !v)}
                                    aria-label={showChangePassword ? 'Hide password' : 'Show password'}
                                  >
                                    {showChangePassword ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                                  </button>
                                </div>
                                <span className={styles.formHint}>
                                  Step 1 sends a 6-digit code to your current recovery Gmail ({email}). You can enter a new Gmail only after verifying the current one.
                                </span>
                              </div>

                              <div className={styles.gmailActionsRow}>
                                <button
                                  type="button"
                                  className={styles.btnOutline}
                                  onClick={resetChangeRecoveryWizard}
                                  disabled={changeBusy}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  className={styles.btnGold}
                                  onClick={handleSendOldRecoveryOtp}
                                  disabled={changeBusy || changeCooldown > 0 || !changeCurrentPassword}
                                >
                                  {changeBusy && <span className={styles.spinner}></span>}
                                  {changeCooldown > 0
                                    ? `Resend Code (${changeCooldown}s)`
                                    : 'Send Code to Current Gmail'}
                                </button>
                              </div>

                              {changeOldOtpSent && (
                                <div className={styles.gmailOtpBox}>
                                  <div className={styles.gmailOtpHeader}>
                                    <span>
                                      Enter the 6-digit code sent to your current Gmail <strong>{email}</strong>
                                    </span>
                                    <a
                                      href={`https://accounts.google.com/AccountChooser?service=mail&Email=${encodeURIComponent(email)}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={styles.inlineLinkBtn}
                                    >
                                      Open Gmail Inbox ↗
                                    </a>
                                  </div>
                                  <div className={styles.gmailOtpRow}>
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      maxLength={6}
                                      className={styles.gmailOtpInput}
                                      value={changeOldOtpCode}
                                      onChange={(e) => setChangeOldOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' && changeOldOtpCode.length === 6 && !changeBusy) {
                                          e.preventDefault();
                                          handleVerifyOldRecoveryOtp();
                                        }
                                      }}
                                      placeholder="000000"
                                      aria-label="6-digit code for current recovery Gmail"
                                    />
                                    <button
                                      type="button"
                                      className={styles.btnGold}
                                      onClick={handleVerifyOldRecoveryOtp}
                                      disabled={changeBusy || changeOldOtpCode.length !== 6}
                                    >
                                      {changeBusy && <span className={styles.spinner}></span>}
                                      Verify Current Gmail
                                    </button>
                                  </div>
                                  <span className={styles.formHint}>
                                    Code expires in 5 minutes (maximum 5 attempts).
                                  </span>
                                </div>
                              )}
                            </>
                          ) : (
                            <>
                              <div className={styles.formGroup} style={{ marginBottom: 4 }}>
                                <label className={styles.formLabel} htmlFor="change-recovery-new-gmail">
                                  New Recovery Gmail Address
                                </label>
                                <input
                                  id="change-recovery-new-gmail"
                                  type="email"
                                  className={styles.formInput}
                                  value={changeNewEmail}
                                  onChange={(e) => {
                                    setChangeNewEmail(e.target.value);
                                    if (changeNewOtpSent) {
                                      setChangeNewOtpSent(false);
                                      setChangeNewOtpCode('');
                                    }
                                  }}
                                  placeholder="newrecovery@gmail.com"
                                  autoComplete="email"
                                />
                                <span className={styles.formHint}>
                                  Your current recovery Gmail ({email}) stays active until the new Gmail code is verified. Both addresses will be notified once changed.
                                </span>
                              </div>

                              <div className={styles.gmailActionsRow}>
                                <button
                                  type="button"
                                  className={styles.btnOutline}
                                  onClick={resetChangeRecoveryWizard}
                                  disabled={changeBusy}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  className={styles.btnGold}
                                  onClick={handleSendNewRecoveryOtp}
                                  disabled={changeBusy || changeCooldown > 0 || !changeNewEmail.trim()}
                                >
                                  {changeBusy && <span className={styles.spinner}></span>}
                                  {changeCooldown > 0
                                    ? `Resend Code (${changeCooldown}s)`
                                    : 'Send Code to New Gmail'}
                                </button>
                              </div>

                              {(changeNewOtpSent || changeNewEmail.trim().includes('@')) && (
                                <div className={styles.gmailOtpBox}>
                                  <div className={styles.gmailOtpHeader}>
                                    <span>
                                      {changeNewOtpSent ? (
                                        <>
                                          Enter the 6-digit code sent to <strong>{changeNewEmail.trim().toLowerCase()}</strong>
                                        </>
                                      ) : (
                                        <>
                                          6-Digit Verification Code for <strong>{changeNewEmail.trim().toLowerCase()}</strong>
                                        </>
                                      )}
                                    </span>
                                    <a
                                      href={`https://accounts.google.com/AccountChooser?service=mail&Email=${encodeURIComponent(changeNewEmail.trim().toLowerCase())}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={styles.inlineLinkBtn}
                                    >
                                      Open Gmail Inbox ↗
                                    </a>
                                  </div>
                                  <div className={styles.gmailOtpRow}>
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      maxLength={6}
                                      className={styles.gmailOtpInput}
                                      value={changeNewOtpCode}
                                      onChange={(e) => setChangeNewOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' && changeNewOtpCode.length === 6 && !changeBusy) {
                                          e.preventDefault();
                                          handleConfirmNewRecoveryOtp();
                                        }
                                      }}
                                      placeholder="000000"
                                      aria-label="6-digit code for new recovery Gmail"
                                    />
                                    <button
                                      type="button"
                                      className={styles.btnGold}
                                      onClick={handleConfirmNewRecoveryOtp}
                                      disabled={changeBusy || changeNewOtpCode.length !== 6}
                                    >
                                      {changeBusy && <span className={styles.spinner}></span>}
                                      Verify &amp; Save New Gmail
                                    </button>
                                  </div>
                                  <span className={styles.formHint}>
                                    {changeNewOtpSent
                                      ? 'Code expires in 5 minutes. Check Spam/Junk if not visible.'
                                      : 'Click "Send Code to New Gmail" above, then enter the 6-digit code here.'}
                                  </span>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      {/* Initial Recovery Gmail Verification Setup */}
                      <div className={styles.formGrid}>
                        <div className={`${styles.formGroup} ${isChangingGmail ? '' : styles.formGridFull}`}>
                          <label className={styles.formLabel} htmlFor="admin-recovery-gmail">
                            Official Recovery Gmail
                          </label>
                          <input
                            id="admin-recovery-gmail"
                            type="email"
                            className={styles.formInput}
                            value={gmailDraft}
                            onChange={(e) => {
                              setGmailDraft(e.target.value);
                              if (gmailOtpSent && e.target.value.trim().toLowerCase() !== gmailOtpTarget) {
                                setGmailOtpSent(false);
                                setGmailOtpCode('');
                              }
                            }}
                            placeholder="yourname@gmail.com"
                            autoComplete="email"
                          />
                          <span className={styles.formHint}>
                            {isChangingGmail
                              ? `Setting ${normalizedGmailDraft} as your official recovery Gmail. Enter your current password and verify the 6-digit code.`
                              : 'Verify this Gmail address so it becomes your official Admin Forgot Password recovery email.'}
                          </span>
                        </div>

                        {isChangingGmail && (
                          <div className={styles.formGroup}>
                            <label className={styles.formLabel} htmlFor="admin-gmail-password">
                              Current Password (Required)
                            </label>
                            <div className={styles.passwordInputWrapper}>
                              <input
                                id="admin-gmail-password"
                                type={showGmailPassword ? 'text' : 'password'}
                                className={styles.formInput}
                                value={gmailCurrentPassword}
                                onChange={(e) => setGmailCurrentPassword(e.target.value)}
                                placeholder="Enter current password"
                                autoComplete="current-password"
                              />
                              <button
                                type="button"
                                className={styles.passwordToggleBtn}
                                onClick={() => setShowGmailPassword((v) => !v)}
                                aria-label={showGmailPassword ? 'Hide current password' : 'Show current password'}
                              >
                                {showGmailPassword ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                              </button>
                            </div>
                            <span className={styles.formHint}>
                              Protects your account from unauthorized email changes.
                            </span>
                          </div>
                        )}
                      </div>

                      <div className={styles.gmailActionsRow}>
                        {(isChangingGmail || gmailOtpSent) && (
                          <button
                            type="button"
                            className={styles.btnOutline}
                            onClick={() => {
                              setGmailDraft(email);
                              setGmailCurrentPassword('');
                              setShowGmailPassword(false);
                              setGmailOtpSent(false);
                              setGmailOtpTarget('');
                              setGmailOtpCode('');
                            }}
                            disabled={gmailSendingOtp || gmailVerifyingOtp}
                          >
                            Cancel
                          </button>
                        )}
                        <button
                          type="button"
                          className={styles.btnGold}
                          onClick={handleSendAdminGmailOtp}
                          disabled={gmailSendingOtp || gmailVerifyingOtp || gmailCooldown > 0 || !normalizedGmailDraft}
                        >
                          {gmailSendingOtp && <span className={styles.spinner}></span>}
                          {gmailCooldown > 0
                            ? `Resend Code (${gmailCooldown}s)`
                            : isChangingGmail
                              ? 'Send Code to New Gmail'
                              : 'Send Verification Code'}
                        </button>
                      </div>

                      {(gmailOtpSent || isChangingGmail) && (
                        <div className={styles.gmailOtpBox}>
                          <div className={styles.gmailOtpHeader}>
                            <span>
                              {gmailOtpSent ? (
                                <>
                                  Enter the 6-digit OTP code sent to <strong>{gmailOtpTarget || normalizedGmailDraft}</strong>
                                </>
                              ) : (
                                <>
                                  6-Digit OTP Verification for <strong>{normalizedGmailDraft}</strong>
                                </>
                              )}
                            </span>
                            <a
                              href={`https://accounts.google.com/AccountChooser?service=mail&Email=${encodeURIComponent(gmailOtpTarget || normalizedGmailDraft)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={styles.inlineLinkBtn}
                            >
                              Open Gmail Inbox ↗
                            </a>
                          </div>
                          <div className={styles.gmailOtpRow}>
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              className={styles.gmailOtpInput}
                              value={gmailOtpCode}
                              onChange={(e) => setGmailOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && gmailOtpCode.length === 6 && !gmailVerifyingOtp) {
                                  e.preventDefault();
                                  handleConfirmAdminGmailOtp();
                                }
                              }}
                              placeholder="000000"
                              aria-label="6-digit Gmail verification code"
                            />
                            <button
                              type="button"
                              className={styles.btnGold}
                              onClick={handleConfirmAdminGmailOtp}
                              disabled={gmailVerifyingOtp || gmailOtpCode.length !== 6}
                            >
                              {gmailVerifyingOtp && <span className={styles.spinner}></span>}
                              {isChangingGmail ? 'Verify & Update Gmail' : 'Verify & Connect Gmail'}
                            </button>
                          </div>
                          <span className={styles.formHint}>
                            {gmailOtpSent
                              ? 'Code expires in 5 minutes. Check your Spam or Junk folder if you do not see it right away.'
                              : 'Click "Send Code to New Gmail" above to send the 6-digit OTP to your inbox, then enter the code here.'}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Change Password */}
                <div className={styles.subSectionCard}>
                  <h5 style={{ fontSize: '0.95rem', color: 'var(--text-primary)', marginBottom: 14 }}>Change Password</h5>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Current Password</label>
                    <div className={styles.passwordInputWrapper}>
                      <input
                        type={showCurrentPassword ? 'text' : 'password'}
                        className={styles.formInput}
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        placeholder="Enter current password"
                      />
                      <button type="button" className={styles.passwordToggleBtn} onClick={() => setShowCurrentPassword(!showCurrentPassword)} aria-label={showCurrentPassword ? 'Hide current password' : 'Show current password'}>
                        {showCurrentPassword ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                      </button>
                    </div>
                  </div>

                  <div className={styles.formGrid}>
                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>New Password</label>
                      <div className={styles.passwordInputWrapper}>
                        <input
                          type={showNewPassword ? 'text' : 'password'}
                          className={styles.formInput}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Minimum 12 characters"
                        />
                        <button type="button" className={styles.passwordToggleBtn} onClick={() => setShowNewPassword(!showNewPassword)} aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}>
                          {showNewPassword ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                        </button>
                      </div>
                      {newPassword && (
                        <div className={styles.strengthMeter}>
                          <div className={styles.strengthBars}>
                            {[1, 2, 3, 4].map((lvl) => (
                              <div
                                key={lvl}
                                className={styles.strengthBar}
                                style={{ background: passwordStrength.score >= lvl ? passwordStrength.color : 'var(--border-color)' }}
                              />
                            ))}
                          </div>
                          <div className={styles.strengthText} style={{ color: passwordStrength.color }}>
                            <span>Strength: {passwordStrength.label}</span>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Confirm New Password</label>
                      <div className={styles.passwordInputWrapper}>
                        <input
                          type={showConfirmPassword ? 'text' : 'password'}
                          className={styles.formInput}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Repeat new password"
                        />
                        <button type="button" className={styles.passwordToggleBtn} onClick={() => setShowConfirmPassword(!showConfirmPassword)} aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}>
                          {showConfirmPassword ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className={styles.reqList}>
                    <div className={`${styles.reqItem} ${passwordChecks.length ? styles.reqMet : ''}`}>
                      <span>{passwordChecks.length ? '✓' : '○'}</span> At least 12 characters
                    </div>
                    <div className={`${styles.reqItem} ${passwordChecks.upper ? styles.reqMet : ''}`}>
                      <span>{passwordChecks.upper ? '✓' : '○'}</span> Uppercase letter (A–Z)
                    </div>
                    <div className={`${styles.reqItem} ${passwordChecks.lower ? styles.reqMet : ''}`}>
                      <span>{passwordChecks.lower ? '✓' : '○'}</span> Lowercase letter (a–z)
                    </div>
                    <div className={`${styles.reqItem} ${passwordChecks.number ? styles.reqMet : ''}`}>
                      <span>{passwordChecks.number ? '✓' : '○'}</span> Number (0–9)
                    </div>
                    <div className={`${styles.reqItem} ${passwordChecks.special ? styles.reqMet : ''}`}>
                      <span>{passwordChecks.special ? '✓' : '○'}</span> Special character (!@#$%^&amp;*)
                    </div>
                    <div className={`${styles.reqItem} ${passwordChecks.matches ? styles.reqMet : ''}`}>
                      <span>{passwordChecks.matches ? '✓' : '○'}</span> Passwords match
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
                    <button type="button" className={styles.btnGold} onClick={handleSavePassword} disabled={saving || !newPassword}>
                      {saving && <span className={styles.spinner}></span>}
                      Update Password
                    </button>
                  </div>
                </div>

                {/* Session Timeout & Logout All */}
                <div className={styles.subSectionCard}>
                  <h5 style={{ fontSize: '0.95rem', color: 'var(--text-primary)', marginBottom: 14 }}>Session Controls</h5>
                  <div className={styles.formGrid}>
                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Auto-Logout After Inactivity</label>
                      <div style={{ display: 'flex', gap: 10 }}>
                        <select
                          className={styles.formSelect}
                          value={sessionTimeout}
                          onChange={(e) => setSessionTimeout(Number(e.target.value))}
                          style={{ flex: 1 }}
                        >
                          <option value={15}>15 Minutes (High Security)</option>
                          <option value={30}>30 Minutes</option>
                          <option value={60}>1 Hour (Recommended)</option>
                          <option value={120}>2 Hours</option>
                          <option value={480}>8 Hours (Full Shift)</option>
                        </select>
                        <button type="button" className={styles.btnGold + ' ' + styles.btnSmall} onClick={handleSaveSessionTimeout} disabled={saving}>
                          Save
                        </button>
                      </div>
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Active Browser Sessions</label>
                      <button type="button" className={styles.btnDanger} style={{ height: 42 }} onClick={() => setLogoutAllModalOpen(true)}>
                        <SignOutIcon size={15} />
                        <span>Sign Out All Devices</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* =================================================================
              2. CEMETERY FEES, BILLING & DATA INTEGRITY CHECK
             ================================================================= */}
          {activeTab === 'operations' && (
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div className={styles.cardHeaderInfo}>
                  <h4>Cemetery Fees &amp; Data Quality Check</h4>
                </div>
                <button
                  type="button"
                  className={styles.btnOutline + ' ' + styles.btnSmall}
                  onClick={fetchDiagnostics}
                  disabled={loadingDiag}
                >
                  <RefreshCwIcon size={14} />
                  <span>{loadingDiag ? 'Scanning…' : 'Re-Scan Records'}</span>
                </button>
              </div>
              <div className={styles.cardBody}>
                {/* Standard Annual Rental Fee Control */}
                <div className={styles.sectionDividerTitle}>Standard Annual Grave Rental Fee</div>
                <div className={styles.livePreviewCard} style={{ marginTop: 12, marginBottom: 24 }}>
                  <div style={{ flex: 1, minWidth: 240 }}>
                    <div className={styles.livePreviewLabel}>Standardize Annual Lease Rate (PHP)</div>
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '4px 0 12px 0' }}>
                      Set the official municipal annual grave rent rate for records missing a rate ({diag.unsetRateCount} currently unset) or across all active graves.
                    </p>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                      <input
                        type="number"
                        min={1}
                        step={50}
                        className={styles.formInput}
                        value={standardRateInput}
                        onChange={(e) => setStandardRateInput(Number(e.target.value))}
                        style={{ width: 140 }}
                      />
                      <select
                        className={styles.formSelect}
                        value={rateScope}
                        onChange={(e) => setRateScope(e.target.value as 'missing_only' | 'all_active')}
                        style={{ minWidth: 220 }}
                      >
                        <option value="missing_only">Apply to records missing a rate ({diag.unsetRateCount})</option>
                        <option value="all_active">Apply to all active graves ({diag.totalActiveGraves})</option>
                      </select>
                      <button
                        type="button"
                        className={styles.btnGold + ' ' + styles.btnSmall}
                        onClick={() => setConfirmRateModalOpen(true)}
                        disabled={saving || standardRateInput <= 0}
                      >
                        Apply Rate
                      </button>
                    </div>
                  </div>
                </div>

                {/* Live Data Quality & Integrity Diagnostics */}
                <div className={styles.sectionDividerTitle}>Live Data Quality Diagnostics</div>
                <div className={styles.diagList} style={{ marginTop: 12 }}>
                  <div className={styles.diagRow}>
                    <div className={styles.diagInfo}>
                      <span className={styles.diagTitle}>Payors Missing Mobile Contact Numbers</span>
                      <span className={styles.diagDesc}>
                        Records without a phone number cannot receive SMS renewal or overdue notices.
                      </span>
                    </div>
                    <div className={styles.diagActions}>
                      <span className={`${styles.statusPill} ${diag.missingContactCount > 0 ? styles.statusWarning : styles.statusSuccess}`}>
                        {diag.missingContactCount === 0 ? 'All Set' : `${diag.missingContactCount} Missing`}
                      </span>
                      <Link href="/admin/sms" className={styles.inlineLinkBtn}>
                        Review in SMS →
                      </Link>
                    </div>
                  </div>

                  <div className={styles.diagRow}>
                    <div className={styles.diagInfo}>
                      <span className={styles.diagTitle}>Deceased Records Missing Grave Section / Lot</span>
                      <span className={styles.diagDesc}>
                        Assign section and plot coordinates so families can locate graves on the public map.
                      </span>
                    </div>
                    <div className={styles.diagActions}>
                      <span className={`${styles.statusPill} ${diag.missingLocationCount > 0 ? styles.statusWarning : styles.statusSuccess}`}>
                        {diag.missingLocationCount === 0 ? 'All Mapped' : `${diag.missingLocationCount} Unassigned`}
                      </span>
                      <Link href="/admin/deceased-information" className={styles.inlineLinkBtn}>
                        Fix Records →
                      </Link>
                    </div>
                  </div>

                  <div className={styles.diagRow}>
                    <div className={styles.diagInfo}>
                      <span className={styles.diagTitle}>Unpaid &amp; Partial Lease Accounts</span>
                      <span className={styles.diagDesc}>
                        Accounts with outstanding cemetery rent eligible for collection follow-up or SMS reminders.
                      </span>
                    </div>
                    <div className={styles.diagActions}>
                      <span className={`${styles.statusPill} ${diag.unpaidCount + diag.partialCount > 0 ? styles.statusWarning : styles.statusSuccess}`}>
                        {diag.unpaidCount + diag.partialCount} Accounts
                      </span>
                      <Link href="/admin/payment-records" className={styles.inlineLinkBtn}>
                        Open Payments →
                      </Link>
                    </div>
                  </div>

                  <div className={styles.diagRow}>
                    <div className={styles.diagInfo}>
                      <span className={styles.diagTitle}>Records Flagged for Manual Verification</span>
                      <span className={styles.diagDesc}>
                        Imported or incomplete entries marked as needing administrative review.
                      </span>
                    </div>
                    <div className={styles.diagActions}>
                      <span className={`${styles.statusPill} ${diag.needsReviewCount > 0 ? styles.statusError : styles.statusSuccess}`}>
                        {diag.needsReviewCount === 0 ? 'Verified' : `${diag.needsReviewCount} Flagged`}
                      </span>
                      <Link href="/admin/deceased-information" className={styles.inlineLinkBtn}>
                        Inspect →
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* =================================================================
              4. OFFICE DETAILS & PUBLIC PORTAL
             ================================================================= */}
          {activeTab === 'office_portal' && (
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div className={styles.cardHeaderInfo}>
                  <h4>Office Details &amp; Public Portal</h4>
                </div>
                <button type="button" className={styles.btnOutline + ' ' + styles.btnSmall} onClick={() => setResetDefaultsModalOpen(true)}>
                  <RotateCcwIcon size={14} />
                  <span>Restore Office Defaults</span>
                </button>
              </div>
              <div className={styles.cardBody}>
                {/* Seal Uploader */}
                <div className={styles.logoUploadRow}>
                  <div className={styles.logoPreviewBox}>
                    {systemLogo ? <img src={systemLogo} alt="Municipal Seal" className={styles.logoPreviewImg} /> : <BrandCrestIcon size={26} />}
                  </div>
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <div style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '0.92rem' }}>Official Municipal Seal / Logo</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                      Used on system identity headers and printed municipal notices (PNG/JPG, max 2MB).
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <label className={styles.btnOutline + ' ' + styles.btnSmall} style={{ cursor: 'pointer' }}>
                      <span>Upload Seal</span>
                      <input type="file" accept="image/*" onChange={handleSystemLogoUpload} style={{ display: 'none' }} />
                    </label>
                    {systemLogo && (
                      <button type="button" className={styles.btnDanger + ' ' + styles.btnSmall} onClick={handleRemoveSystemLogo} disabled={saving}>
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                {/* Official Office Details */}
                <div className={styles.formGrid}>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Cemetery / System Name</label>
                    <input type="text" className={styles.formInput} value={systemName} onChange={(e) => setSystemName(e.target.value)} />
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Official Office Email</label>
                    <input type="email" className={styles.formInput} value={officialEmail} onChange={(e) => setOfficialEmail(e.target.value)} />
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Office Contact Number</label>
                    <input type="text" className={styles.formInput} value={sysContactNumber} onChange={(e) => setSysContactNumber(e.target.value)} />
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Municipal Office Address</label>
                    <input type="text" className={styles.formInput} value={officeAddress} onChange={(e) => setOfficeAddress(e.target.value)} />
                  </div>
                  <div className={styles.formGroup + ' ' + styles.formGridFull}>
                    <label className={styles.formLabel}>Public Description</label>
                    <textarea className={styles.formTextarea} value={systemDescription} onChange={(e) => setSystemDescription(e.target.value)} />
                  </div>
                </div>

                {/* Maintenance Mode */}
                <div className={styles.subSectionCard}>
                  <div
                    style={{
                      background: maintenanceMode ? 'var(--status-err-bg)' : 'var(--bg-subtle)',
                      border: maintenanceMode ? '1px solid var(--status-err-border)' : '1px solid var(--border-color)',
                      borderRadius: 12,
                      padding: 18,
                      marginBottom: 20,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
                      <div>
                        <h5 style={{ color: maintenanceMode ? 'var(--status-err-text)' : 'var(--text-primary)', fontSize: '0.98rem', marginBottom: 3, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                          {maintenanceMode ? (
                            <>
                              <AlertTriangleIcon size={16} />
                              <span>Maintenance Banner is ACTIVE</span>
                            </>
                          ) : (
                            'Public Maintenance Banner'
                          )}
                        </h5>
                        <p style={{ color: 'var(--text-secondary)', fontSize: '0.82rem', margin: 0 }}>
                          Display an advisory banner across the Public Portal during cemetery office maintenance or updates.
                        </p>
                      </div>
                      <label className={styles.switch}>
                        <input
                          type="checkbox"
                          checked={maintenanceMode}
                          onChange={(e) => {
                            if (e.target.checked) setMaintenanceModalOpen(true);
                            else handleSaveOfficeAndPortal(false);
                          }}
                        />
                        <span className={styles.slider}></span>
                      </label>
                    </div>

                    <div style={{ marginTop: 14 }}>
                      <label className={styles.formLabel}>Public Advisory Message</label>
                      <textarea
                        className={styles.formTextarea}
                        value={maintenanceMessage}
                        onChange={(e) => setMaintenanceMessage(e.target.value)}
                      />
                    </div>
                    <div className={styles.maintenancePreviewBox}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', marginTop: 2, flexShrink: 0 }}>
                        <AlertTriangleIcon size={15} />
                      </span>
                      <div>
                        <strong>Live Public Banner Preview:</strong> {maintenanceMessage || 'System maintenance in progress.'}
                      </div>
                    </div>
                  </div>

                  {/* Real Public Feature Switches */}
                  <h5 style={{ fontSize: '0.95rem', color: 'var(--text-primary)', marginBottom: 8 }}>Public Portal Modules</h5>
                  <div className={styles.toggleRow}>
                    <div className={styles.toggleInfo}>
                      <h5>Public Portal Access</h5>
                      <p>Allow families and citizens to access the online cemetery portal.</p>
                    </div>
                    <label className={styles.switch}>
                      <input type="checkbox" checked={userAccessEnabled} onChange={(e) => setUserAccessEnabled(e.target.checked)} />
                      <span className={styles.slider}></span>
                    </label>
                  </div>

                  <div className={styles.toggleRow}>
                    <div className={styles.toggleInfo}>
                      <h5>Online Burial &amp; Service Inquiries</h5>
                      <p>Allow citizens to submit online burial, lot reservation, and death certificate inquiries.</p>
                    </div>
                    <label className={styles.switch}>
                      <input type="checkbox" checked={inquiriesEnabled} onChange={(e) => setInquiriesEnabled(e.target.checked)} />
                      <span className={styles.slider}></span>
                    </label>
                  </div>

                  <div className={styles.toggleRow}>
                    <div className={styles.toggleInfo}>
                      <h5>Public Announcements</h5>
                      <p>Display visiting hours, All Saints&apos; Day advisories, and municipal notices publicly.</p>
                    </div>
                    <label className={styles.switch}>
                      <input type="checkbox" checked={announcementsEnabled} onChange={(e) => setAnnouncementsEnabled(e.target.checked)} />
                      <span className={styles.slider}></span>
                    </label>
                  </div>

                  <div className={styles.toggleRow}>
                    <div className={styles.toggleInfo}>
                      <h5>Interactive Grave Locator Map</h5>
                      <p>Allow visitors to search deceased loved ones and view grave locations on the map.</p>
                    </div>
                    <label className={styles.switch}>
                      <input type="checkbox" checked={graveLocatorEnabled} onChange={(e) => setGraveLocatorEnabled(e.target.checked)} />
                      <span className={styles.slider}></span>
                    </label>
                  </div>
                </div>
              </div>
              <div className={styles.cardFooter}>
                <button type="button" className={styles.btnOutline} onClick={fetchInitialData} disabled={saving}>
                  Cancel
                </button>
                <button type="button" className={styles.btnGold} onClick={() => handleSaveOfficeAndPortal()} disabled={saving}>
                  {saving && <span className={styles.spinner}></span>}
                  Save Office &amp; Portal Settings
                </button>
              </div>
            </div>
          )}

          {/* =================================================================
              5. SMS, EMAIL & ALERTS
             ================================================================= */}
          {activeTab === 'communications' && (
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div className={styles.cardHeaderInfo}>
                  <h4>SMS, Email &amp; Automated Alerts</h4>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <span className={`${styles.statusPill} ${smsConfigured ? styles.statusSuccess : styles.statusWarning}`}>
                    SMS: {smsConfigured ? 'Ready' : 'Needs Key'}
                  </span>
                  <span className={`${styles.statusPill} ${emailConfigured ? styles.statusSuccess : styles.statusWarning}`}>
                    {gmailApiConnected
                      ? 'Gmail API: Connected'
                      : emailConfigured
                        ? 'SMTP: Ready'
                        : 'Email: Needs Config'}
                  </span>
                </div>
              </div>
              <div className={styles.cardBody}>
                {/* SMS Gateway */}
                <div className={styles.sectionDividerTitle}>SMS Gateway ({stats.smsCount.toLocaleString()} Sent)</div>
                <div className={styles.toggleRow}>
                  <div className={styles.toggleInfo}>
                    <h5>Enable SMS Notifications</h5>
                    <p>Dispatch automated renewal reminders and inquiry updates to Philippine mobile numbers (Globe, Smart, DITO).</p>
                  </div>
                  <label className={styles.switch}>
                    <input type="checkbox" checked={smsEnabled} onChange={(e) => setSmsEnabled(e.target.checked)} />
                    <span className={styles.slider}></span>
                  </label>
                </div>

                <div className={styles.formGrid} style={{ marginTop: 14 }}>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>SMS Provider</label>
                    <select className={styles.formSelect} value="Semaphore" onChange={() => setSmsProvider('Semaphore')}>
                      <option value="Semaphore">Semaphore API (Philippines — Integrated)</option>
                    </select>
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Sender Name</label>
                    <div style={{ display: 'flex', gap: 10 }}>
                      <input
                        type="text"
                        className={styles.formInput}
                        value={smsSenderName}
                        onChange={(e) => setSmsSenderName(e.target.value)}
                        style={{ flex: 1 }}
                      />
                      <button type="button" className={styles.btnOutline + ' ' + styles.btnSmall} onClick={() => setTestSmsModalOpen(true)}>
                        <SmsIcon size={14} />
                        <span>Test SMS</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Email Gateway (Gmail REST API & SMTP) */}
                <div className={styles.subSectionCard}>
                  <div className={styles.sectionDividerTitle}>
                    Email Delivery ({gmailApiConnected ? 'Gmail REST API Connected' : 'Gmail API / SMTP'})
                  </div>

                  {/* 1-Click Gmail REST API OAuth Connection Box */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      flexWrap: 'wrap',
                      padding: '12px 14px',
                      marginBottom: 14,
                      borderRadius: 10,
                      border: `1px solid ${gmailApiConnected ? 'var(--status-ok-border)' : 'var(--border-strong)'}`,
                      background: gmailApiConnected ? 'var(--status-ok-bg)' : 'var(--bg-subtle)',
                    }}
                  >
                    <div style={{ minWidth: 220, flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-primary)' }}>
                        {gmailApiConnected
                          ? `✓ Gmail REST API Connected (${gmailApiSenderEmail || 'Authorized'})`
                          : 'Gmail REST API (Recommended for OTP & Approval Emails)'}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                        {gmailApiConnected
                          ? 'OTP codes, Forgot Password codes, and Inquiry approval emails are dispatched directly via Google Gmail REST API over HTTPS (no App Password needed).'
                          : gmailApiClientConfigured
                            ? 'Authorize a Gmail account to send 6-digit OTP verification codes and inquiry approval emails reliably without SMTP App Password errors.'
                            : 'Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.local / Vercel first, then connect your Gmail here.'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      {gmailApiClientConfigured && (
                        <a
                          href="/api/admin/gmail/connect?mode=sender_only&tab=communications"
                          className={gmailApiConnected ? `${styles.btnOutline} ${styles.btnSmall}` : `${styles.btnGold} ${styles.btnSmall}`}
                          style={{ textDecoration: 'none', whiteSpace: 'nowrap' }}
                        >
                          {gmailApiConnected ? 'Reconnect Gmail API' : 'Connect Gmail API'}
                        </a>
                      )}
                      {gmailApiConnected && (
                        <button
                          type="button"
                          className={`${styles.btnOutline} ${styles.btnSmall}`}
                          onClick={handleDisconnectGmailApi}
                          disabled={disconnectingGmailApi}
                        >
                          {disconnectingGmailApi ? 'Disconnecting…' : 'Disconnect'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className={styles.toggleRow}>
                    <div className={styles.toggleInfo}>
                      <h5>Enable Email Notifications</h5>
                      <p>Send official inquiry confirmations, approval emails, and password recovery codes.</p>
                    </div>
                    <label className={styles.switch}>
                      <input type="checkbox" checked={emailEnabled} onChange={(e) => setEmailEnabled(e.target.checked)} />
                      <span className={styles.slider}></span>
                    </label>
                  </div>

                  <div className={styles.formGrid} style={{ marginTop: 14 }}>
                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Sender Display Name</label>
                      <input
                        type="text"
                        className={styles.formInput}
                        value={emailSenderName}
                        onChange={(e) => setEmailSenderName(e.target.value)}
                      />
                    </div>
                    <div className={styles.formGroup}>
                      <label className={styles.formLabel}>Sender Email Address</label>
                      <div style={{ display: 'flex', gap: 10 }}>
                        <input
                          type="email"
                          className={styles.formInput}
                          value={emailSenderAddress}
                          onChange={(e) => setEmailSenderAddress(e.target.value)}
                          style={{ flex: 1 }}
                        />
                        <button type="button" className={styles.btnOutline + ' ' + styles.btnSmall} onClick={() => setTestEmailModalOpen(true)}>
                          <InquiriesIcon size={14} />
                          <span>Test Email</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Essential Alert Triggers */}
                <div className={styles.subSectionCard}>
                  <div className={styles.sectionDividerTitle}>Automated Alert Triggers</div>
                  <div className={styles.toggleRow}>
                    <div className={styles.toggleInfo}>
                      <h5>New Citizen Inquiries</h5>
                      <p>Alert staff when a family submits a burial or plot inquiry.</p>
                    </div>
                    <label className={styles.switch}>
                      <input type="checkbox" checked={notifNewInquiry} onChange={(e) => setNotifNewInquiry(e.target.checked)} />
                      <span className={styles.slider}></span>
                    </label>
                  </div>

                  <div className={styles.toggleRow}>
                    <div className={styles.toggleInfo}>
                      <h5>Inquiry Approvals &amp; Rejections</h5>
                      <p>Notify citizens automatically when an inquiry is approved or declined.</p>
                    </div>
                    <label className={styles.switch}>
                      <input
                        type="checkbox"
                        checked={notifInquiryAccepted && notifInquiryRejected}
                        onChange={(e) => {
                          setNotifInquiryAccepted(e.target.checked);
                          setNotifInquiryRejected(e.target.checked);
                        }}
                      />
                      <span className={styles.slider}></span>
                    </label>
                  </div>

                  <div className={styles.toggleRow}>
                    <div className={styles.toggleInfo}>
                      <h5>Payment Receipts</h5>
                      <p>Send acknowledgment when a grave rental payment is logged.</p>
                    </div>
                    <label className={styles.switch}>
                      <input type="checkbox" checked={notifPayment} onChange={(e) => setNotifPayment(e.target.checked)} />
                      <span className={styles.slider}></span>
                    </label>
                  </div>

                  <div className={styles.toggleRow}>
                    <div className={styles.toggleInfo}>
                      <h5>Overdue Lease Reminders</h5>
                      <p>Notify payors with unpaid or overdue annual grave rental balances.</p>
                    </div>
                    <label className={styles.switch}>
                      <input type="checkbox" checked={notifOverduePayment} onChange={(e) => setNotifOverduePayment(e.target.checked)} />
                      <span className={styles.slider}></span>
                    </label>
                  </div>

                  <div className={styles.toggleRow}>
                    <div className={styles.toggleInfo}>
                      <h5>Public Announcement Notices</h5>
                      <p>Broadcast cemetery schedules and municipal advisories.</p>
                    </div>
                    <label className={styles.switch}>
                      <input type="checkbox" checked={notifAnnouncement} onChange={(e) => setNotifAnnouncement(e.target.checked)} />
                      <span className={styles.slider}></span>
                    </label>
                  </div>
                </div>
              </div>
              <div className={styles.cardFooter}>
                <button type="button" className={styles.btnOutline} onClick={fetchInitialData} disabled={saving}>
                  Cancel
                </button>
                <button type="button" className={styles.btnGold} onClick={handleSaveCommunications} disabled={saving}>
                  {saving && <span className={styles.spinner}></span>}
                  Save Communications
                </button>
              </div>
            </div>
          )}

          {/* =================================================================
              6. APPEARANCE (ADMIN PORTAL ONLY)
             ================================================================= */}
          {activeTab === 'appearance' && (
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div className={styles.cardHeaderInfo}>
                  <h4>Appearance</h4>
                </div>
                <span className={styles.statusPill + ' ' + styles.statusSuccess}>
                  {activeThemeMode === 'dark' ? 'DARK MODE' : 'LIGHT MODE'} · DEFAULT
                </span>
              </div>
              <div className={styles.cardBody}>
                <EmbeddedThemeCustomizer onModeChange={(nextMode) => handleSaveAppearance(nextMode)} />
              </div>
            </div>
          )}

          {/* =================================================================
              7. MUNICIPAL EXPORTS, BACKUPS & AUDIT LOG
             ================================================================= */}
          {activeTab === 'reports_audit' && (
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div className={styles.cardHeaderInfo}>
                  <h4>Exports, Backups &amp; Audit Log</h4>
                </div>
                {lastBackupAt && (
                  <span className={styles.statusPill + ' ' + styles.statusSuccess}>Last Backup: {lastBackupAt.split(',')[0]}</span>
                )}
              </div>
              <div className={styles.cardBody}>
                {/* 4 Practical One-Click Municipal Downloads */}
                <div className={styles.sectionDividerTitle}>Official Municipal Exports &amp; Database Backup</div>
                <div className={styles.exportCardsGrid} style={{ marginTop: 12 }}>
                  <div className={styles.exportCard}>
                    <div className={styles.exportCardHeader}>
                      <div>
                        <h5 className={styles.exportCardTitle}>
                          <DeceasedIcon size={16} />
                          <span>Active Deceased Masterlist (CSV)</span>
                        </h5>
                        <p className={styles.exportCardDesc}>
                          Complete registry with grave section/lot, burial dates, payors, contacts, rental rates, and balances.
                        </p>
                      </div>
                    </div>
                    <div className={styles.exportCardFooter}>
                      <span className={styles.exportCountTag}>{stats.deceasedCount} active records</span>
                      <button
                        type="button"
                        className={styles.btnOutline + ' ' + styles.btnSmall}
                        onClick={() => handleRunExport('deceased')}
                        disabled={runningExportKey !== null}
                      >
                        <DownloadIcon size={14} />
                        <span>{runningExportKey === 'deceased' ? 'Exporting…' : 'Download CSV'}</span>
                      </button>
                    </div>
                  </div>

                  <div className={styles.exportCard}>
                    <div className={styles.exportCardHeader}>
                      <div>
                        <h5 className={styles.exportCardTitle}>
                          <CoinStackIcon size={16} />
                          <span>Payment Ledger Report (CSV)</span>
                        </h5>
                        <p className={styles.exportCardDesc}>
                          All recorded grave rental payments with OR numbers, dates paid, methods, and amounts for Treasurer auditing.
                        </p>
                      </div>
                    </div>
                    <div className={styles.exportCardFooter}>
                      <span className={styles.exportCountTag}>{stats.paymentCount} transactions</span>
                      <button
                        type="button"
                        className={styles.btnOutline + ' ' + styles.btnSmall}
                        onClick={() => handleRunExport('payments')}
                        disabled={runningExportKey !== null}
                      >
                        <DownloadIcon size={14} />
                        <span>{runningExportKey === 'payments' ? 'Exporting…' : 'Download CSV'}</span>
                      </button>
                    </div>
                  </div>

                  <div className={styles.exportCard}>
                    <div className={styles.exportCardHeader}>
                      <div>
                        <h5 className={styles.exportCardTitle}>
                          <AlertTriangleIcon size={16} />
                          <span>Overdue &amp; Unpaid Accounts (CSV)</span>
                        </h5>
                        <p className={styles.exportCardDesc}>
                          Targeted collection list sorted by highest outstanding balance with payor mobile numbers for follow-up.
                        </p>
                      </div>
                    </div>
                    <div className={styles.exportCardFooter}>
                      <span className={styles.exportCountTag}>{diag.unpaidCount + diag.partialCount} accounts due</span>
                      <button
                        type="button"
                        className={styles.btnOutline + ' ' + styles.btnSmall}
                        onClick={() => handleRunExport('overdue')}
                        disabled={runningExportKey !== null}
                      >
                        <DownloadIcon size={14} />
                        <span>{runningExportKey === 'overdue' ? 'Exporting…' : 'Download CSV'}</span>
                      </button>
                    </div>
                  </div>

                  <div className={styles.exportCard}>
                    <div className={styles.exportCardHeader}>
                      <div>
                        <h5 className={styles.exportCardTitle}>
                          <DatabaseBackupIcon size={16} />
                          <span>Full Database Backup (JSON)</span>
                        </h5>
                        <p className={styles.exportCardDesc}>
                          Complete snapshot of deceased, payments, inquiries, announcements, SMS logs &amp; settings with SHA-256 checksum.
                        </p>
                      </div>
                    </div>
                    <div className={styles.exportCardFooter}>
                      <span className={styles.exportCountTag}>
                        {lastBackupChecksum ? `SHA-256: ${lastBackupChecksum.slice(0, 10)}…` : lastBackupFile ? 'Verified JSON' : 'Ready'}
                      </span>
                      <button
                        type="button"
                        className={styles.btnGold + ' ' + styles.btnSmall}
                        onClick={() => setBackupModalOpen(true)}
                        disabled={runningExportKey !== null}
                      >
                        <DatabaseBackupIcon size={14} />
                        <span>Generate Backup</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Administrator Audit Trail */}
                <div className={styles.subSectionCard}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                    <div>
                      <h5 style={{ fontSize: '0.96rem', color: 'var(--text-primary)', margin: 0 }}>Administrator Audit &amp; Activity Log</h5>
                      <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '2px 0 0 0' }}>
                        Permanent trail of logins, exports, fee updates, password changes, and backups.
                      </p>
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className={styles.btnOutline + ' ' + styles.btnSmall}
                        onClick={() => handleRunExport('audit')}
                        disabled={runningExportKey !== null}
                      >
                        <DownloadIcon size={14} />
                        <span>{runningExportKey === 'audit' ? 'Exporting…' : 'Export Audit CSV'}</span>
                      </button>
                      <button type="button" className={styles.btnOutline + ' ' + styles.btnSmall} onClick={() => fetchAuditLogs(1)} disabled={loadingAudit}>
                        <RefreshCwIcon size={14} />
                        <span>Refresh</span>
                      </button>
                      <button type="button" className={styles.btnDanger + ' ' + styles.btnSmall} onClick={() => setClearAuditModalOpen(true)}>
                        Clear Logs
                      </button>
                    </div>
                  </div>

                  <div className={styles.auditFilterBar}>
                    <input
                      type="text"
                      className={styles.auditSearchInput}
                      placeholder="Search activity, administrator, or details..."
                      value={auditSearch}
                      onChange={(e) => {
                        setAuditSearch(e.target.value);
                        fetchAuditLogs(1, auditCategory, e.target.value, auditStatusFilter);
                      }}
                    />

                    <select
                      className={styles.auditCategorySelect}
                      value={auditCategory}
                      onChange={(e) => {
                        setAuditCategory(e.target.value);
                        fetchAuditLogs(1, e.target.value, auditSearch, auditStatusFilter);
                      }}
                    >
                      <option value="ALL">All Categories</option>
                      <option value="LOGIN">Logins</option>
                      <option value="LOGOUT">Logouts</option>
                      <option value="LOGOUT_ALL">Sign Out All Devices</option>
                      <option value="SESSION_EXPIRED">Session Expirations</option>
                      <option value="CAPTCHA_FAILED">CAPTCHA Failures</option>
                      <option value="ACCOUNT_LOCKOUT">Account Lockouts</option>
                      <option value="PASSWORD_RESET_REQUEST">Password Reset Requests</option>
                      <option value="PASSWORD_CHANGED">Password Changed / Reset</option>
                      <option value="SETTINGS_CHANGED">Settings Changed</option>
                      <option value="NOTIFICATION_SETTINGS_CHANGED">Notification Settings</option>
                      <option value="SYSTEM_CONFIG_CHANGED">System &amp; Fees</option>
                      <option value="BACKUP">Exports &amp; Backups</option>
                    </select>

                    <select
                      className={styles.auditCategorySelect}
                      value={auditStatusFilter}
                      onChange={(e) => {
                        setAuditStatusFilter(e.target.value);
                        fetchAuditLogs(1, auditCategory, auditSearch, e.target.value);
                      }}
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="Success">Success</option>
                      <option value="Warning">Warning</option>
                      <option value="Failed">Failed</option>
                    </select>
                  </div>

                  <div className={styles.tableWrapper}>
                    <table className={styles.auditTable}>
                      <thead>
                        <tr>
                          <th>Activity</th>
                          <th>Administrator</th>
                          <th>Date / Time</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {loadingAudit ? (
                          <tr>
                            <td colSpan={4} style={{ textAlign: 'center', padding: 28, color: 'var(--text-secondary)' }}>
                              Loading audit history…
                            </td>
                          </tr>
                        ) : auditLogs.length === 0 ? (
                          <tr>
                            <td colSpan={4} style={{ textAlign: 'center', padding: 28, color: 'var(--text-secondary)' }}>
                              No audit activity records match your filters.
                            </td>
                          </tr>
                        ) : (
                          auditLogs.map((log) => (
                            <tr key={log.id}>
                              <td>
                                <div className={styles.auditActivityCell}>{log.activity}</div>
                                {log.details && <div className={styles.auditDetailsSub}>{log.details}</div>}
                              </td>
                              <td style={{ whiteSpace: 'nowrap' }}>{log.admin}</td>
                              <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>{formatTimestamp(log.createdAt)}</td>
                              <td>
                                <span
                                  className={`${styles.statusPill} ${log.status === 'Success'
                                      ? styles.statusSuccess
                                      : log.status === 'Warning'
                                        ? styles.statusWarning
                                        : styles.statusError
                                    }`}
                                >
                                  {log.status}
                                </span>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {auditTotalPages > 1 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 }}>
                      <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                        Page {auditPage} of {auditTotalPages} ({auditCount} records)
                      </span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className={styles.btnOutline + ' ' + styles.btnSmall}
                          disabled={auditPage <= 1}
                          onClick={() => fetchAuditLogs(auditPage - 1)}
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          className={styles.btnOutline + ' ' + styles.btnSmall}
                          disabled={auditPage >= auditTotalPages}
                          onClick={() => fetchAuditLogs(auditPage + 1)}
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* =====================================================================
          MODALS
         ===================================================================== */}

      {/* Confirm Standardize Annual Rental Rate Modal */}
      {confirmRateModalOpen && (
        <div className={styles.modalBackdrop}>
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <h4>Confirm Annual Rental Rate Update</h4>
              <button type="button" className={styles.modalCloseBtn} onClick={() => setConfirmRateModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className={styles.modalBody}>
              <p>
                Update the annual grave rental rate to <strong>{formatPhp(standardRateInput)} / year</strong> for{' '}
                <strong>
                  {rateScope === 'missing_only'
                    ? `${diag.unsetRateCount} record(s) missing a rate`
                    : `all ${diag.totalActiveGraves} active grave record(s)`}
                </strong>
                ?
              </p>
              <p style={{ marginTop: 10, color: 'var(--text-secondary)' }}>
                Existing payment receipts and historical payments will not be altered.
              </p>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.btnOutline} onClick={() => setConfirmRateModalOpen(false)} disabled={saving}>
                Cancel
              </button>
              <button type="button" className={styles.btnGold} onClick={handleApplyRentalRate} disabled={saving}>
                {saving && <span className={styles.spinner}></span>}
                Confirm Update
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Office Defaults Modal */}
      {resetDefaultsModalOpen && (
        <div className={styles.modalBackdrop}>
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <h4>Restore Municipal Office Defaults?</h4>
              <button type="button" className={styles.modalCloseBtn} onClick={() => setResetDefaultsModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className={styles.modalBody}>
              <p>Restore the cemetery name, office email, phone number, and municipal address back to Jasaan MEEDO defaults?</p>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.btnOutline} onClick={() => setResetDefaultsModalOpen(false)} disabled={saving}>
                Cancel
              </button>
              <button type="button" className={styles.btnGold} onClick={handleConfirmResetDefaults} disabled={saving}>
                {saving && <span className={styles.spinner}></span>}
                Restore Defaults
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Test SMS Modal */}
      {testSmsModalOpen && (
        <div className={styles.modalBackdrop}>
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <h4>Send Test SMS</h4>
              <button type="button" className={styles.modalCloseBtn} onClick={() => setTestSmsModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Target Mobile Number</label>
                <input type="text" className={styles.formInput} value={testSmsPhone} onChange={(e) => setTestSmsPhone(e.target.value)} placeholder="09171234567" />
                <span className={styles.formHint}>11-digit Philippine mobile number starting with 09.</span>
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.btnOutline} onClick={() => setTestSmsModalOpen(false)} disabled={testingSms}>
                Cancel
              </button>
              <button type="button" className={styles.btnGold} onClick={handleSendTestSms} disabled={testingSms}>
                {testingSms && <span className={styles.spinner}></span>}
                Send Test SMS
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Test Email Modal */}
      {testEmailModalOpen && (
        <div className={styles.modalBackdrop}>
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <h4>Send Test Email</h4>
              <button type="button" className={styles.modalCloseBtn} onClick={() => setTestEmailModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Target Recipient Email</label>
                <input type="email" className={styles.formInput} value={testEmailAddress} onChange={(e) => setTestEmailAddress(e.target.value)} placeholder="admin@jasaan.gov.ph" />
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.btnOutline} onClick={() => setTestEmailModalOpen(false)} disabled={testingEmail}>
                Cancel
              </button>
              <button type="button" className={styles.btnGold} onClick={handleSendTestEmail} disabled={testingEmail}>
                {testingEmail && <span className={styles.spinner}></span>}
                Send Test Email
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Backup Confirmation Modal */}
      {backupModalOpen && (
        <div className={styles.modalBackdrop}>
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <h4>Download Full Database Backup</h4>
              <button type="button" className={styles.modalCloseBtn} onClick={() => setBackupModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className={styles.modalBody}>
              <p>
                Download a verified JSON archive containing <strong>{stats.deceasedCount} active deceased records</strong>,{' '}
                <strong>{stats.paymentCount} payments</strong>, <strong>{stats.inquiryCount} inquiries</strong>, announcements, and audit logs.
              </p>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.btnOutline} onClick={() => setBackupModalOpen(false)} disabled={runningExportKey === 'backup'}>
                Cancel
              </button>
              <button type="button" className={styles.btnGold} onClick={handleExecuteBackup} disabled={runningExportKey === 'backup'}>
                {runningExportKey === 'backup' && <span className={styles.spinner}></span>}
                Download Backup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Logout All Devices Modal */}
      {logoutAllModalOpen && (
        <div className={styles.modalBackdrop}>
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <h4>Sign Out All Devices?</h4>
              <button type="button" className={styles.modalCloseBtn} onClick={() => setLogoutAllModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className={styles.modalBody}>
              <p>Invalidate active administrator sessions across all browsers and record this security action in the audit log?</p>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.btnOutline} onClick={() => setLogoutAllModalOpen(false)} disabled={saving}>
                Cancel
              </button>
              <button type="button" className={styles.btnDanger} onClick={handleConfirmLogoutAll} disabled={saving}>
                {saving && <span className={styles.spinner}></span>}
                Sign Out All Devices
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Maintenance Mode Modal */}
      {maintenanceModalOpen && (
        <div className={styles.modalBackdrop}>
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <h4 style={{ color: 'var(--status-err-text)' }}>Activate Maintenance Banner?</h4>
              <button type="button" className={styles.modalCloseBtn} onClick={() => setMaintenanceModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className={styles.modalBody}>
              <p>This will immediately display the maintenance advisory across the Public Portal. Administrators retain full portal access.</p>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.btnOutline} onClick={() => setMaintenanceModalOpen(false)} disabled={saving}>
                Cancel
              </button>
              <button type="button" className={styles.btnDanger} onClick={() => handleSaveOfficeAndPortal(true)} disabled={saving}>
                {saving && <span className={styles.spinner}></span>}
                Activate Maintenance
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear Audit Logs Modal */}
      {clearAuditModalOpen && (
        <div className={styles.modalBackdrop}>
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <h4 style={{ color: 'var(--status-err-text)' }}>Clear Audit Log History?</h4>
              <button type="button" className={styles.modalCloseBtn} onClick={() => setClearAuditModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className={styles.modalBody}>
              <p>
                This permanently clears recorded audit entries while keeping one record of the reset. Download an <strong>Export Audit CSV</strong> first if you need a municipal archive copy.
              </p>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.btnOutline} onClick={() => setClearAuditModalOpen(false)} disabled={saving}>
                Cancel
              </button>
              <button type="button" className={styles.btnDanger} onClick={handleClearAuditLogs} disabled={saving}>
                {saving && <span className={styles.spinner}></span>}
                Confirm Clear
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
