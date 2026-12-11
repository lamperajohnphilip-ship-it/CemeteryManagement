'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import styles from './page.module.css';
import { EmbeddedThemeCustomizer } from '../../../../components/ThemeCustomizer';
import { useTheme } from '../../../../components/ThemeProvider';
import {
  getSettingsData,
  getCemeteryOperationalDiagnostics,
  standardizeAnnualRentalRate,
  exportDeceasedMasterlistCsv,
  exportPaymentLedgerCsv,
  exportOverdueAccountsCsv,
  updateAdminProfile,
  updateAdminPassword,
  updateSessionTimeout,
  logoutAllDevices,
  createAdminAccount,
  deleteAdminAccount,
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
  | 'team'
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

interface AdminAccountRow {
  id: string;
  email: string;
  name: string | null;
  username: string | null;
  contactNumber: string | null;
  role: string;
  department: string | null;
  sessionTimeout: number;
  createdAt: string | Date;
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
  const [adminId, setAdminId] = useState('');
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

  // ── 2. Admin Team State ─────────────────────────────────
  const [adminAccounts, setAdminAccounts] = useState<AdminAccountRow[]>([]);
  const [addAdminModalOpen, setAddAdminModalOpen] = useState(false);
  const [deleteAdminTarget, setDeleteAdminTarget] = useState<AdminAccountRow | null>(null);
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminUsername, setNewAdminUsername] = useState('');
  const [newAdminRole, setNewAdminRole] = useState('Staff Administrator');
  const [newAdminDept, setNewAdminDept] = useState('MEEDO - Municipal Economic Enterprises Development Office');
  const [newAdminPhone, setNewAdminPhone] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');

  // ── 3. Cemetery Operations & Fees State ─────────────────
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
          setAdminId(a.id || '');
          setFullName(a.name || 'Super Admin');
          setUsername(a.username || 'superadmin');
          setEmail(a.email || currentAdminEmail);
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

        if (Array.isArray(res.adminAccounts)) setAdminAccounts(res.adminAccounts);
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
      length: newPassword.length >= 8,
      upper: /[A-Z]/.test(newPassword),
      lower: /[a-z]/.test(newPassword),
      number: /[0-9]/.test(newPassword),
      matches: Boolean(newPassword) && newPassword === confirmPassword,
    }),
    [newPassword, confirmPassword]
  );

  const passwordStrength = useMemo(() => {
    if (!newPassword) return { score: 0, label: 'None', color: 'var(--text-tertiary)' };
    let score = 0;
    if (newPassword.length >= 8) score += 1;
    if (/[A-Z]/.test(newPassword)) score += 1;
    if (/[a-z]/.test(newPassword) && /[0-9]/.test(newPassword)) score += 1;
    if (/[^A-Za-z0-9]/.test(newPassword) || newPassword.length >= 12) score += 1;

    if (score === 1) return { score: 1, label: 'Weak', color: 'var(--status-err-text)' };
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
        localStorage.setItem(
          'adminProfile',
          JSON.stringify({ emailAddress: email, name: fullName, username, contactNumber, department, role, avatar })
        );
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

  const handleSavePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      showToast('Please fill in all password fields.', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast('New passwords do not match.', 'error');
      return;
    }
    if (!passwordChecks.length || !passwordChecks.upper || !passwordChecks.lower || !passwordChecks.number) {
      showToast('Password does not meet all security requirements.', 'error');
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
        showToast('All active sessions have been terminated.', 'success');
        setLogoutAllModalOpen(false);
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Failed to terminate sessions.', 'error');
      }
    } catch {
      showToast('Error terminating sessions.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateAdmin = async () => {
    setSaving(true);
    try {
      const res = await createAdminAccount({
        name: newAdminName,
        email: newAdminEmail,
        username: newAdminUsername,
        password: newAdminPassword,
        role: newAdminRole,
        department: newAdminDept,
        contactNumber: newAdminPhone,
      });
      if (res.success && res.admin) {
        setAdminAccounts((prev) => [...prev, res.admin!]);
        setStats((prev) => ({ ...prev, adminCount: prev.adminCount + 1 }));
        setAddAdminModalOpen(false);
        setNewAdminName('');
        setNewAdminEmail('');
        setNewAdminUsername('');
        setNewAdminPhone('');
        setNewAdminPassword('');
        setNewAdminRole('Staff Administrator');
        showToast(`Administrator account created for ${res.admin.name}.`, 'success');
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Failed to create administrator account.', 'error');
      }
    } catch {
      showToast('Error creating administrator account.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteAdmin = async () => {
    if (!deleteAdminTarget) return;
    setSaving(true);
    try {
      const res = await deleteAdminAccount(deleteAdminTarget.id);
      if (res.success) {
        setAdminAccounts((prev) => prev.filter((a) => a.id !== deleteAdminTarget.id));
        setStats((prev) => ({ ...prev, adminCount: Math.max(1, prev.adminCount - 1) }));
        showToast(`Removed administrator: ${deleteAdminTarget.name || deleteAdminTarget.email}.`, 'success');
        setDeleteAdminTarget(null);
        fetchAuditLogs();
      } else {
        showToast(res.error || 'Failed to remove administrator.', 'error');
      }
    } catch {
      showToast('Error removing administrator.', 'error');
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

  const navItems: { key: TabKey; label: string; icon: string; badge?: number }[] = [
    { key: 'account', label: 'Account & Security', icon: '🔒' },
    { key: 'team', label: 'Admin Team & Roles', icon: '👥', badge: stats.adminCount },
    { key: 'operations', label: 'Fees & Data Check', icon: '📊', badge: totalDataIssues > 0 ? totalDataIssues : undefined },
    { key: 'office_portal', label: 'Office & Public Portal', icon: '🏛️' },
    { key: 'communications', label: 'SMS, Email & Alerts', icon: '💬' },
    { key: 'appearance', label: 'Appearance', icon: '🎨' },
    { key: 'reports_audit', label: 'Exports, Backup & Audit', icon: '📁', badge: auditCount > 0 ? auditCount : undefined },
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
            <span className={styles.toastIcon}>{t.type === 'success' ? '✓' : t.type === 'error' ? '⚠' : 'ℹ'}</span>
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
          <p>Manage administrator access, cemetery fee standards, data quality checks, public portal controls, messaging gateways, and official exports.</p>
        </div>
        <div className={styles.headerBadges}>
          {maintenanceMode && (
            <span className={styles.maintenanceAlertBadge}>
              <span>⚠️</span> Maintenance Mode Active
            </span>
          )}
          <span className={styles.systemBadge}>
            <span className={styles.systemBadgeDot}></span>
            <span>Database Online</span>
          </span>
        </div>
      </div>

      {/* Actionable 4-Card Live Overview Strip */}
      <div className={styles.healthStrip}>
        <button type="button" className={styles.healthCard} onClick={() => setActiveTab('operations')}>
          <div className={styles.healthCardTop}>
            <span className={styles.healthLabel}>Collections &amp; Balances</span>
            <span className={styles.healthIcon}>💰</span>
          </div>
          <div className={styles.healthValue}>{formatPhp(diag.totalBalance)}</div>
          <div className={styles.healthMeta}>
            Unpaid/Partial: {diag.unpaidCount + diag.partialCount} · Collected: {formatPhp(diag.totalCollected)}
          </div>
        </button>

        <button
          type="button"
          className={`${styles.healthCard} ${totalDataIssues > 0 ? styles.healthCardWarn : ''}`}
          onClick={() => setActiveTab('operations')}
        >
          <div className={styles.healthCardTop}>
            <span className={styles.healthLabel}>Data Quality Check</span>
            <span className={styles.healthIcon}>🩺</span>
          </div>
          <div className={styles.healthValue}>
            {totalDataIssues === 0 ? 'All Clean' : `${totalDataIssues} Item${totalDataIssues === 1 ? '' : 's'}`}
          </div>
          <div className={styles.healthMeta}>
            {diag.missingContactCount} missing phone · {diag.missingLocationCount} missing lot
          </div>
        </button>

        <button
          type="button"
          className={`${styles.healthCard} ${maintenanceMode ? styles.healthCardErr : ''}`}
          onClick={() => setActiveTab('office_portal')}
        >
          <div className={styles.healthCardTop}>
            <span className={styles.healthLabel}>Public Portal</span>
            <span className={styles.healthIcon}>🏛️</span>
          </div>
          <div className={styles.healthValue}>{maintenanceMode ? 'Maintenance' : 'Live & Open'}</div>
          <div className={styles.healthMeta}>
            {stats.pendingInquiriesCount} pending citizen {stats.pendingInquiriesCount === 1 ? 'inquiry' : 'inquiries'}
          </div>
        </button>

        <button type="button" className={styles.healthCard} onClick={() => setActiveTab('reports_audit')}>
          <div className={styles.healthCardTop}>
            <span className={styles.healthLabel}>Reports &amp; Backups</span>
            <span className={styles.healthIcon}>📁</span>
          </div>
          <div className={styles.healthValue}>{stats.deceasedCount.toLocaleString()} Active</div>
          <div className={styles.healthMeta}>
            {lastBackupAt ? `Last backup: ${lastBackupAt.split(',')[0]}` : 'No manual backup yet'}
          </div>
        </button>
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
                  <p>Update your administrator profile, change your password, and manage session security.</p>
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
                        <span>📷 Upload Photo</span>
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
                      <button type="button" className={styles.passwordToggleBtn} onClick={() => setShowCurrentPassword(!showCurrentPassword)}>
                        {showCurrentPassword ? '👁' : '👁‍🗨'}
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
                          placeholder="Minimum 8 characters"
                        />
                        <button type="button" className={styles.passwordToggleBtn} onClick={() => setShowNewPassword(!showNewPassword)}>
                          {showNewPassword ? '👁' : '👁‍🗨'}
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
                        <button type="button" className={styles.passwordToggleBtn} onClick={() => setShowConfirmPassword(!showConfirmPassword)}>
                          {showConfirmPassword ? '👁' : '👁‍🗨'}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className={styles.reqList}>
                    <div className={`${styles.reqItem} ${passwordChecks.length ? styles.reqMet : ''}`}>
                      <span>{passwordChecks.length ? '✓' : '○'}</span> At least 8 characters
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
                        🔒 Sign Out All Devices
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* =================================================================
              2. ADMIN TEAM & ROLES
             ================================================================= */}
          {activeTab === 'team' && (
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div className={styles.cardHeaderInfo}>
                  <h4>Admin Team &amp; Roles</h4>
                  <p>Manage authorized cemetery staff accounts, assign office roles, and revoke inactive access.</p>
                </div>
                <button type="button" className={styles.btnGold + ' ' + styles.btnSmall} onClick={() => setAddAdminModalOpen(true)}>
                  + Add Administrator
                </button>
              </div>
              <div className={styles.cardBody}>
                <div className={styles.tableWrapper}>
                  <table className={styles.auditTable}>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Email &amp; Username</th>
                        <th>Role</th>
                        <th>Department</th>
                        <th>Added</th>
                        <th style={{ textAlign: 'right' }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {adminAccounts.map((acct) => {
                        const isSelf = acct.id === adminId || acct.email.toLowerCase() === email.toLowerCase();
                        return (
                          <tr key={acct.id}>
                            <td>
                              <div className={styles.auditActivityCell}>
                                {acct.name || 'Administrator'}
                                {isSelf && <span className={styles.youBadge}>You</span>}
                              </div>
                              {acct.contactNumber && <div className={styles.auditDetailsSub}>{acct.contactNumber}</div>}
                            </td>
                            <td>
                              <div>{acct.email}</div>
                              {acct.username && <div className={styles.auditDetailsSub}>@{acct.username}</div>}
                            </td>
                            <td>
                              <span className={styles.roleBadge}>{acct.role}</span>
                            </td>
                            <td style={{ color: 'var(--text-secondary)' }}>{acct.department || 'MEEDO'}</td>
                            <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>{formatTimestamp(acct.createdAt)}</td>
                            <td style={{ textAlign: 'right' }}>
                              {isSelf ? (
                                <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>Current User</span>
                              ) : (
                                <button
                                  type="button"
                                  className={styles.btnDanger + ' ' + styles.btnSmall}
                                  onClick={() => setDeleteAdminTarget(acct)}
                                >
                                  Remove
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* =================================================================
              3. CEMETERY FEES, BILLING & DATA INTEGRITY CHECK
             ================================================================= */}
          {activeTab === 'operations' && (
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div className={styles.cardHeaderInfo}>
                  <h4>Cemetery Fees &amp; Data Quality Check</h4>
                  <p>Review live lease collection totals, standardize annual grave rental rates, and detect incomplete burial records.</p>
                </div>
                <button
                  type="button"
                  className={styles.btnOutline + ' ' + styles.btnSmall}
                  onClick={fetchDiagnostics}
                  disabled={loadingDiag}
                >
                  {loadingDiag ? 'Scanning…' : '🔄 Re-Scan Records'}
                </button>
              </div>
              <div className={styles.cardBody}>
                {/* Live Financial & Account Breakdown */}
                <div className={styles.opsSummaryGrid}>
                  <div className={styles.opsStatCard}>
                    <span className={styles.opsStatLabel}>Active Grave Accounts</span>
                    <span className={styles.opsStatValue}>{diag.totalActiveGraves.toLocaleString()}</span>
                    <span className={styles.opsStatSub}>
                      {diag.paidCount} Paid · {diag.partialCount} Partial · {diag.unpaidCount} Unpaid
                    </span>
                  </div>

                  <div className={styles.opsStatCard}>
                    <span className={styles.opsStatLabel}>Total Rent Collected</span>
                    <span className={styles.opsStatValue} style={{ color: 'var(--status-ok-text)' }}>
                      {formatPhp(diag.totalCollected)}
                    </span>
                    <span className={styles.opsStatSub}>Across {stats.paymentCount} recorded payments</span>
                  </div>

                  <div className={styles.opsStatCard}>
                    <span className={styles.opsStatLabel}>Total Outstanding Balance</span>
                    <span className={styles.opsStatValue} style={{ color: 'var(--brass-text)' }}>
                      {formatPhp(diag.totalBalance)}
                    </span>
                    <span className={styles.opsStatSub}>Standard rate: {formatPhp(diag.commonAnnualRate)} / year</span>
                  </div>
                </div>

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
                  <p>Update official cemetery contact details displayed to citizens, toggle public features, or enable Maintenance Mode.</p>
                </div>
                <button type="button" className={styles.btnOutline + ' ' + styles.btnSmall} onClick={() => setResetDefaultsModalOpen(true)}>
                  ↺ Restore Office Defaults
                </button>
              </div>
              <div className={styles.cardBody}>
                {/* Seal Uploader */}
                <div className={styles.logoUploadRow}>
                  <div className={styles.logoPreviewBox}>
                    {systemLogo ? <img src={systemLogo} alt="Municipal Seal" className={styles.logoPreviewImg} /> : <span>⚱</span>}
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
                        <h5 style={{ color: maintenanceMode ? 'var(--status-err-text)' : 'var(--text-primary)', fontSize: '0.98rem', marginBottom: 3 }}>
                          {maintenanceMode ? '⚠️ Maintenance Banner is ACTIVE' : 'Public Maintenance Banner'}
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
                      <span>⚠️</span>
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
                  <p>Configure and test your Semaphore SMS and Gmail SMTP gateways, and control which alerts are sent automatically.</p>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <span className={`${styles.statusPill} ${smsConfigured ? styles.statusSuccess : styles.statusWarning}`}>
                    SMS: {smsConfigured ? 'Ready' : 'Needs Key'}
                  </span>
                  <span className={`${styles.statusPill} ${emailConfigured ? styles.statusSuccess : styles.statusWarning}`}>
                    SMTP: {emailConfigured ? 'Ready' : 'Needs Config'}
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
                    <select className={styles.formSelect} value={smsProvider} onChange={(e) => setSmsProvider(e.target.value)}>
                      <option value="Semaphore">Semaphore API (Philippines)</option>
                      <option value="Twilio">Twilio</option>
                      <option value="Infobip">Infobip</option>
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
                        💬 Test SMS
                      </button>
                    </div>
                  </div>
                </div>

                {/* Email SMTP */}
                <div className={styles.subSectionCard}>
                  <div className={styles.sectionDividerTitle}>Email SMTP (Gmail / Nodemailer)</div>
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
                          ✉️ Test Email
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
                  <p>Switch between Light Mode and Dark Mode for the Admin Portal only using the default Emerald Garden palette.</p>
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
                  <p>Download official CSV reports for MEEDO / Municipal Treasurer filing, run full JSON backups, and audit admin activity.</p>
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
                        <h5 className={styles.exportCardTitle}>📋 Active Deceased Masterlist (CSV)</h5>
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
                        {runningExportKey === 'deceased' ? 'Exporting…' : '⬇ Download CSV'}
                      </button>
                    </div>
                  </div>

                  <div className={styles.exportCard}>
                    <div className={styles.exportCardHeader}>
                      <div>
                        <h5 className={styles.exportCardTitle}>💰 Payment Ledger Report (CSV)</h5>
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
                        {runningExportKey === 'payments' ? 'Exporting…' : '⬇ Download CSV'}
                      </button>
                    </div>
                  </div>

                  <div className={styles.exportCard}>
                    <div className={styles.exportCardHeader}>
                      <div>
                        <h5 className={styles.exportCardTitle}>⚠️ Overdue &amp; Unpaid Accounts (CSV)</h5>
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
                        {runningExportKey === 'overdue' ? 'Exporting…' : '⬇ Download CSV'}
                      </button>
                    </div>
                  </div>

                  <div className={styles.exportCard}>
                    <div className={styles.exportCardHeader}>
                      <div>
                        <h5 className={styles.exportCardTitle}>💾 Full Database Backup (JSON)</h5>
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
                        💾 Generate Backup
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
                        {runningExportKey === 'audit' ? 'Exporting…' : '⬇ Export Audit CSV'}
                      </button>
                      <button type="button" className={styles.btnOutline + ' ' + styles.btnSmall} onClick={() => fetchAuditLogs(1)} disabled={loadingAudit}>
                        🔄 Refresh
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
                      <option value="SETTINGS_CHANGED">Settings Changed</option>
                      <option value="PASSWORD_CHANGED">Password Changed</option>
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

      {/* Add Administrator Modal */}
      {addAdminModalOpen && (
        <div className={styles.modalBackdrop}>
          <div className={styles.modalContent} style={{ maxWidth: 540 }}>
            <div className={styles.modalHeader}>
              <h4>Add Administrator Account</h4>
              <button type="button" className={styles.modalCloseBtn} onClick={() => setAddAdminModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.formGrid}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Full Name *</label>
                  <input type="text" className={styles.formInput} value={newAdminName} onChange={(e) => setNewAdminName(e.target.value)} placeholder="e.g. Maria Santos" />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Email Address *</label>
                  <input type="email" className={styles.formInput} value={newAdminEmail} onChange={(e) => setNewAdminEmail(e.target.value)} placeholder="staff@jasaan.gov.ph" />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Username</label>
                  <input type="text" className={styles.formInput} value={newAdminUsername} onChange={(e) => setNewAdminUsername(e.target.value)} placeholder="e.g. msantos" />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Assigned Role *</label>
                  <select className={styles.formSelect} value={newAdminRole} onChange={(e) => setNewAdminRole(e.target.value)}>
                    <option value="Super Administrator">Super Administrator</option>
                    <option value="Staff Administrator">Staff Administrator</option>
                    <option value="Records Clerk">Records Clerk</option>
                    <option value="Billing Officer">Billing Officer</option>
                  </select>
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Department</label>
                  <input type="text" className={styles.formInput} value={newAdminDept} onChange={(e) => setNewAdminDept(e.target.value)} />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Contact Number</label>
                  <input type="text" className={styles.formInput} value={newAdminPhone} onChange={(e) => setNewAdminPhone(e.target.value)} placeholder="+63 917 000 0000" />
                </div>
                <div className={styles.formGroup + ' ' + styles.formGridFull}>
                  <label className={styles.formLabel}>Temporary Password *</label>
                  <input
                    type="password"
                    className={styles.formInput}
                    value={newAdminPassword}
                    onChange={(e) => setNewAdminPassword(e.target.value)}
                    placeholder="Min. 8 chars with uppercase, lowercase, and number"
                  />
                </div>
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.btnOutline} onClick={() => setAddAdminModalOpen(false)} disabled={saving}>
                Cancel
              </button>
              <button type="button" className={styles.btnGold} onClick={handleCreateAdmin} disabled={saving}>
                {saving && <span className={styles.spinner}></span>}
                Create Account
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Remove Admin Modal */}
      {deleteAdminTarget && (
        <div className={styles.modalBackdrop}>
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <h4 style={{ color: 'var(--status-err-text)' }}>Remove Administrator Account?</h4>
              <button type="button" className={styles.modalCloseBtn} onClick={() => setDeleteAdminTarget(null)}>
                ✕
              </button>
            </div>
            <div className={styles.modalBody}>
              <p>
                Remove <strong>{deleteAdminTarget.name || deleteAdminTarget.email}</strong> ({deleteAdminTarget.role})? They will immediately lose Admin Portal access.
              </p>
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.btnOutline} onClick={() => setDeleteAdminTarget(null)} disabled={saving}>
                Cancel
              </button>
              <button type="button" className={styles.btnDanger} onClick={handleConfirmDeleteAdmin} disabled={saving}>
                {saving && <span className={styles.spinner}></span>}
                Remove Account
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
