'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { submitInquiry } from '../../actions/inquiry';
import { sendEmailOtp, verifyEmailOtp } from '../../actions/otp';
import { isValidPhilippineNumber, normalizePhilippineNumber } from '../../../lib/sms-utils';
import styles from './page.module.css';

const PENDING_CERT_DB = 'cemetery_inquiry_files_db';
const PENDING_CERT_STORE = 'pending_files';
const PENDING_CERT_KEY = 'death_certificate';

function openPendingCertDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      resolve(null);
      return;
    }
    try {
      const req = window.indexedDB.open(PENDING_CERT_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PENDING_CERT_STORE)) {
          db.createObjectStore(PENDING_CERT_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function savePendingCertFile(file: File): Promise<void> {
  const db = await openPendingCertDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(PENDING_CERT_STORE, 'readwrite');
      tx.objectStore(PENDING_CERT_STORE).put(file, PENDING_CERT_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function loadPendingCertFile(): Promise<File | null> {
  const db = await openPendingCertDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PENDING_CERT_STORE, 'readonly');
      const req = tx.objectStore(PENDING_CERT_STORE).get(PENDING_CERT_KEY);
      req.onsuccess = () => {
        const result = req.result;
        db.close();
        resolve(result instanceof File ? result : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function clearPendingCertFile(): Promise<void> {
  const db = await openPendingCertDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(PENDING_CERT_STORE, 'readwrite');
      tx.objectStore(PENDING_CERT_STORE).delete(PENDING_CERT_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export default function InquiryPage() {
  const [step, setStep] = useState(1);
  const totalSteps = 3;
  const stepLabels = ['Personal Info', 'Inquiry Details', 'Review & Verify'];
  const formTopRef = useRef<HTMLDivElement>(null);

  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    relation: '',
    barangayId: '',
    purokId: '',
    barangayName: '',
    purokName: '',
    address: '',
    smsInfo: false,
    reason: '',
    deceased: '',
    plot: '',
    notes: ''
  });

  // Dynamic Barangay & Purok options loaded strictly from database APIs
  const [barangays, setBarangays] = useState<Array<{ id: number; name: string }>>([]);
  const [loadingBarangays, setLoadingBarangays] = useState(true);
  const [barangayLoadError, setBarangayLoadError] = useState<string | null>(null);
  const [puroks, setPuroks] = useState<Array<{ id: number; barangayId: number; name: string }>>([]);
  const [loadingPuroks, setLoadingPuroks] = useState(false);
  const [purokLoadError, setPurokLoadError] = useState<string | null>(null);

  const [errors, setErrors] = useState<Record<string, boolean | string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [refNum, setRefNum] = useState('');

  // Death Certificate submission states
  const [deathCertMethod, setDeathCertMethod] = useState<'UPLOAD' | 'PHYSICAL' | ''>('');
  const [uploadedFile, setUploadedFile] = useState<{
    name: string;
    url: string;
    mime: string;
    size?: number;
  } | null>(null);
  const [pendingCertFile, setPendingCertFile] = useState<File | null>(null);
  const [isUploadingFile, setIsUploadingFile] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [physicalAgreed, setPhysicalAgreed] = useState(false);
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Email OTP & Google OAuth Verification States
  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [verifiedMethod, setVerifiedMethod] = useState<'google_oauth' | 'gmail_otp' | null>(null);
  const [googleOAuthEnabled, setGoogleOAuthEnabled] = useState(false);
  const [isRedirectingGoogle, setIsRedirectingGoogle] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [otpMessage, setOtpMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);

  // Feedback Modal States
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [feedbackRating, setFeedbackRating] = useState(5);
  const [feedbackHoverRating, setFeedbackHoverRating] = useState(0);
  const [feedbackComment, setFeedbackComment] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);

  const quickFeedbackOptions = [
    '⚡ Fast & Easy',
    '📱 Smooth Interface',
    '📋 Clear Information',
    '⏱️ Convenient Booking',
    '✨ Great Experience'
  ];

  const ratingDescriptions: Record<number, string> = {
    1: '1/5 · Needs Improvement',
    2: '2/5 · Fair Experience',
    3: '3/5 · Good System',
    4: '4/5 · Very Good & Helpful',
    5: '5/5 · Excellent & Fast!'
  };

  // Cooldown countdown timer for OTP resend
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const interval = setInterval(() => {
      setResendCooldown(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [resendCooldown]);

  const DRAFT_STORAGE_KEY = 'cemetery_inquiry_draft_v1';
  const isExternalAuthRedirectRef = useRef(false);

  const clearSavedInquiryDraft = () => {
    try {
      sessionStorage.removeItem(DRAFT_STORAGE_KEY);
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch (_) { }
    clearPendingCertFile().catch(() => { });
  };

  const saveDraftToSession = (override?: {
    formData?: Partial<typeof formData>;
    step?: number;
    deathCertMethod?: 'UPLOAD' | 'PHYSICAL' | '';
    uploadedFile?: typeof uploadedFile;
    physicalAgreed?: boolean;
  }) => {
    try {
      const serialized = JSON.stringify({
        ...formData,
        ...(override?.formData || {}),
        _step: override?.step ?? step,
        _deathCertMethod:
          override?.deathCertMethod !== undefined ? override.deathCertMethod : deathCertMethod,
        _uploadedFile:
          override?.uploadedFile !== undefined ? override.uploadedFile : uploadedFile,
        _physicalAgreed:
          override?.physicalAgreed !== undefined ? override.physicalAgreed : physicalAgreed,
      });
      sessionStorage.setItem(DRAFT_STORAGE_KEY, serialized);
      localStorage.setItem(DRAFT_STORAGE_KEY, serialized);
    } catch (_) { }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const params = new URLSearchParams(window.location.search);
    const requestedPlot = params.get('plot')?.trim();
    const inquiryNotes = params.get('notes')?.trim();
    const googleAuthParam = params.get('googleAuth');
    const googleEmailParam = params.get('googleEmail');
    const googleNameParam = params.get('googleName');
    const emailVerifiedParam = params.get('emailVerified');
    const stepParam = params.get('step');
    const errorParam = params.get('error');

    const isReturningFromVerification = Boolean(googleAuthParam || emailVerifiedParam === '1');

    // 1. Only restore draft when returning directly from Google Sign-In or Gmail "Verify Email Address".
    // Normal page navigation (switching to another page and coming back) always starts with a fresh blank form.
    if (isReturningFromVerification) {
      let restoredStep = 1;
      try {
        const savedRaw =
          sessionStorage.getItem(DRAFT_STORAGE_KEY) || localStorage.getItem(DRAFT_STORAGE_KEY);
        if (savedRaw) {
          const parsed = JSON.parse(savedRaw);
          if (parsed && typeof parsed === 'object') {
            setFormData(prev => ({
              ...prev,
              firstName: parsed.firstName || prev.firstName,
              lastName: parsed.lastName || prev.lastName,
              email: parsed.email || prev.email,
              phone: parsed.phone || prev.phone,
              relation: parsed.relation || prev.relation,
              barangayId: parsed.barangayId ? String(parsed.barangayId) : prev.barangayId,
              purokId: parsed.purokId ? String(parsed.purokId) : prev.purokId,
              barangayName: parsed.barangayName || prev.barangayName,
              purokName: parsed.purokName || prev.purokName,
              address: parsed.address || prev.address,
              smsInfo: typeof parsed.smsInfo === 'boolean' ? parsed.smsInfo : prev.smsInfo,
              reason: parsed.reason || prev.reason,
              deceased: parsed.deceased || prev.deceased,
              plot: parsed.plot || prev.plot,
              notes: parsed.notes || prev.notes,
            }));
            if (parsed._deathCertMethod === 'UPLOAD' || parsed._deathCertMethod === 'PHYSICAL') {
              setDeathCertMethod(parsed._deathCertMethod);
            }
            if (parsed._uploadedFile && typeof parsed._uploadedFile === 'object' && parsed._uploadedFile.url) {
              setUploadedFile(parsed._uploadedFile);
            } else if (parsed._deathCertMethod === 'UPLOAD') {
              loadPendingCertFile().then((staged) => {
                if (!staged) return;
                setPendingCertFile(staged);
                setUploadedFile({
                  name: staged.name,
                  url: '',
                  mime: staged.type || 'application/octet-stream',
                  size: staged.size,
                });
                if (staged.type.startsWith('image/')) {
                  const reader = new FileReader();
                  reader.onload = (e) => setFilePreviewUrl(e.target?.result as string);
                  reader.readAsDataURL(staged);
                }
              });
            }
            if (typeof parsed._physicalAgreed === 'boolean') {
              setPhysicalAgreed(parsed._physicalAgreed);
            }
            if (parsed._step === 2 || parsed._step === 3) {
              restoredStep = parsed._step;
            }
          }
        }
        sessionStorage.removeItem(DRAFT_STORAGE_KEY);
        localStorage.removeItem(DRAFT_STORAGE_KEY);
      } catch (_) { }

      if (stepParam === '3' || googleAuthParam || emailVerifiedParam === '1') {
        setStep(3);
      } else if (restoredStep > 1 && !requestedPlot) {
        setStep(restoredStep);
      }
    } else {
      // Fresh visit or returned from another page: discard any unsaved draft so the user enters fresh info
      clearSavedInquiryDraft();
      fetch('/api/email/session', { method: 'DELETE' }).catch(() => { });
    }

    if (requestedPlot && requestedPlot.length <= 240) {
      setFormData(prev => ({
        ...prev,
        plot: requestedPlot,
        reason: 'Other Inquiries',
        ...(inquiryNotes ? { notes: inquiryNotes.slice(0, 1200) } : {}),
      }));
    }

    if (googleAuthParam === 'otp_sent' && googleEmailParam) {
      setFormData(prev => {
        const nameParts = (googleNameParam || '').trim().split(/\s+/);
        return {
          ...prev,
          email: googleEmailParam,
          firstName: prev.firstName || nameParts[0] || '',
          lastName: prev.lastName || nameParts.slice(1).join(' ') || '',
        };
      });
      setOtpSent(true);
      setResendCooldown(45);
      setOtpMessage({
        text: `Google account confirmed! A 6-digit OTP has been sent to ${googleEmailParam}. Open Gmail to enter your code.`,
        type: 'success',
      });
    } else if (errorParam) {
      setOtpMessage({ text: decodeURIComponent(errorParam), type: 'error' });
    }

    // 2. Always verify email state strictly from server HttpOnly signed cookie when returning from verification
    const hydrateSecureEmailState = async () => {
      try {
        const googleStatusRes = await fetch('/api/auth/google/status', { cache: 'no-store' })
          .then(r => r.json())
          .catch(() => null);

        if (googleStatusRes && typeof googleStatusRes.oauthEnabled === 'boolean') {
          setGoogleOAuthEnabled(googleStatusRes.oauthEnabled);
        }

        if (!isReturningFromVerification) {
          return;
        }

        const sessionRes = await fetch('/api/email/session', { cache: 'no-store' })
          .then(r => r.json())
          .catch(() => null);

        if (sessionRes?.verified && sessionRes?.email) {
          setFormData(prev => {
            const nameParts = (sessionRes.name || '').trim().split(/\s+/);
            return {
              ...prev,
              email: sessionRes.email,
              firstName: prev.firstName || nameParts[0] || '',
              lastName: prev.lastName || nameParts.slice(1).join(' ') || '',
            };
          });
          setIsEmailVerified(true);
          setVerifiedMethod(sessionRes.method || 'gmail_otp');
          setOtpSent(false);
          setErrors(prev => ({ ...prev, email: false, emailNotVerified: false }));

          if (googleAuthParam === 'verified' || emailVerifiedParam === '1') {
            setOtpMessage({
              text:
                sessionRes.method === 'google_oauth'
                  ? `✅ Verified securely via Google Sign-In (${sessionRes.email}). You can now submit your inquiry.`
                  : `✅ Email verified securely (${sessionRes.email}). You can now submit your inquiry.`,
              type: 'success',
            });
          }
        }
      } catch (_) { }
    };

    hydrateSecureEmailState();

    if (googleAuthParam || emailVerifiedParam || errorParam || googleEmailParam || googleNameParam || stepParam) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    // Navigating away to another page clears any unsaved inquiry draft (unless leaving for Google OAuth)
    return () => {
      if (!isExternalAuthRedirectRef.current) {
        clearSavedInquiryDraft();
      }
    };
  }, []);

  // Automatically detect when user clicks the "Verify Email Address" button in Gmail (another tab or device)
  useEffect(() => {
    if (!otpSent || isEmailVerified) return;
    let active = true;

    const checkLinkVerification = async () => {
      try {
        const res = await fetch('/api/email/session', { cache: 'no-store' });
        const data = await res.json().catch(() => null);
        if (active && data?.verified && data?.email) {
          setFormData(prev => ({ ...prev, email: data.email }));
          setIsEmailVerified(true);
          setVerifiedMethod(data.method || 'gmail_otp');
          setOtpSent(false);
          setOtpCode('');
          setErrors(prev => ({ ...prev, email: false, emailNotVerified: false }));
          setOtpMessage({
            text: `Email verified securely (${data.email}). You can now submit your inquiry.`,
            type: 'success',
          });
        }
      } catch (_) { }
    };

    const interval = setInterval(checkLinkVerification, 3000);
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        checkLinkVerification();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [otpSent, isEmailVerified]);

  // Load official Jasaan Barangays dynamically from PostgreSQL
  useEffect(() => {
    let active = true;
    const loadBarangays = async () => {
      setLoadingBarangays(true);
      setBarangayLoadError(null);
      try {
        const res = await fetch('/api/locations/barangays', { cache: 'no-store' });
        const data = await res.json().catch(() => null);
        if (!active) return;
        if (res.ok && data?.success && Array.isArray(data.barangays)) {
          setBarangays(data.barangays);
        } else {
          setBarangayLoadError(data?.error || 'Could not load Barangays.');
        }
      } catch {
        if (active) setBarangayLoadError('Could not load Barangays. Please refresh.');
      } finally {
        if (active) setLoadingBarangays(false);
      }
    };
    void loadBarangays();
    return () => {
      active = false;
    };
  }, []);

  // Load Puroks belonging ONLY to the selected Barangay dynamically from PostgreSQL
  useEffect(() => {
    const selectedId = Number(formData.barangayId);
    if (!Number.isInteger(selectedId) || selectedId <= 0) {
      setPuroks([]);
      setLoadingPuroks(false);
      setPurokLoadError(null);
      return;
    }

    const controller = new AbortController();
    let active = true;

    const loadPuroks = async () => {
      setLoadingPuroks(true);
      setPurokLoadError(null);
      try {
        const res = await fetch(`/api/locations/puroks?barangayId=${selectedId}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await res.json().catch(() => null);
        if (!active) return;
        if (res.ok && data?.success && Array.isArray(data.puroks)) {
          const validPuroks: Array<{ id: number; barangayId: number; name: string }> = data.puroks;
          setPuroks(validPuroks);
          // Safety check: if a restored purokId does not belong to this Barangay, clear it
          setFormData(prev => {
            if (!prev.purokId) return prev;
            const match = validPuroks.find(p => String(p.id) === String(prev.purokId));
            if (!match) {
              return { ...prev, purokId: '', purokName: '', address: '' };
            }
            const nextAddress = prev.barangayName
              ? `${match.name}, ${prev.barangayName}, Jasaan, Misamis Oriental`
              : prev.address;
            return { ...prev, purokName: match.name, address: nextAddress };
          });
        } else {
          setPuroks([]);
          setPurokLoadError(data?.error || 'Could not load Puroks for this Barangay.');
        }
      } catch (err: any) {
        if (active && err?.name !== 'AbortError') {
          setPuroks([]);
          setPurokLoadError('Could not load Puroks. Please try selecting your Barangay again.');
        }
      } finally {
        if (active) setLoadingPuroks(false);
      }
    };

    void loadPuroks();
    return () => {
      active = false;
      controller.abort();
    };
  }, [formData.barangayId]);

  const handleBarangayChange = (nextBarangayId: string) => {
    const selectedBarangay = barangays.find(b => String(b.id) === nextBarangayId);
    setPuroks([]);
    setFormData(prev => ({
      ...prev,
      barangayId: nextBarangayId,
      barangayName: selectedBarangay?.name || '',
      purokId: '',
      purokName: '',
      address: '',
    }));
    setErrors(prev => ({ ...prev, barangayId: false, purokId: false }));
  };

  const handlePurokChange = (nextPurokId: string) => {
    const selectedPurok = puroks.find(
      p => String(p.id) === nextPurokId && String(p.barangayId) === String(formData.barangayId)
    );
    const bName =
      formData.barangayName ||
      barangays.find(b => String(b.id) === String(formData.barangayId))?.name ||
      '';
    const formatted =
      selectedPurok && bName
        ? `${selectedPurok.name}, ${bName}, Jasaan, Misamis Oriental`
        : '';

    setFormData(prev => ({
      ...prev,
      purokId: selectedPurok ? String(selectedPurok.id) : '',
      purokName: selectedPurok?.name || '',
      barangayName: bName,
      address: formatted,
    }));
    setErrors(prev => ({ ...prev, purokId: false }));
  };

  const handleInputChange = (field: string, value: string | boolean) => {
    if (field === 'email') {
      // If user edits email, require fresh verification and clear server session
      if (isEmailVerified) {
        fetch('/api/email/session', { method: 'DELETE' }).catch(() => { });
      }
      setIsEmailVerified(false);
      setVerifiedMethod(null);
      setOtpSent(false);
      setOtpCode('');
      setOtpMessage(null);
    }
    setFormData(prev => ({ ...prev, [field]: value }));
    setErrors(prev => ({ ...prev, [field]: false, emailNotVerified: false }));
  };

  const getGoogleSignInUrl = (mode: 'direct' | 'otp' = 'direct') => {
    if (googleOAuthEnabled) {
      const qs = new URLSearchParams({ mode, step: '3' });
      if (formData.email.trim()) {
        qs.set('email', formData.email.trim());
      }
      return `/api/auth/google/start?${qs.toString()}`;
    }
    const clean = formData.email.trim();
    const gmailContinue = 'https://mail.google.com/mail/u/0/';
    if (clean) {
      return `https://accounts.google.com/AccountChooser?service=mail&Email=${encodeURIComponent(clean)}&continue=${encodeURIComponent(gmailContinue)}`;
    }
    return `https://accounts.google.com/AccountChooser?service=mail&continue=${encodeURIComponent(gmailContinue)}`;
  };

  const handleGoogleSignInClick = () => {
    saveDraftToSession({ step: 3 });
    if (googleOAuthEnabled) {
      isExternalAuthRedirectRef.current = true;
      setIsRedirectingGoogle(true);
      return;
    }
    setOtpMessage({
      text: 'Google Sign-In opened in a new tab. Sign in to your Google account, then enter your Gmail below and click "Send OTP Code" to complete verification.',
      type: 'info',
    });
    const emailEl = document.getElementById('inq-email') as HTMLInputElement | null;
    if (emailEl) emailEl.focus();
  };

  const getGmailInboxRedirectUrl = (emailAddr?: string) => {
    const clean = (emailAddr || '').trim();
    const searchContinue = 'https://mail.google.com/mail/u/0/#search/Jasaan+Cemetery+Verification';
    if (clean) {
      return `https://accounts.google.com/AccountChooser?service=mail&Email=${encodeURIComponent(clean)}&continue=${encodeURIComponent(searchContinue)}`;
    }
    return `https://accounts.google.com/AccountChooser?service=mail&continue=${encodeURIComponent(searchContinue)}`;
  };

  // --- Email OTP Verification Handlers ---
  const handleSendOtp = async () => {
    const email = formData.email.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setErrors(prev => ({ ...prev, email: true }));
      setOtpMessage({ text: 'Please enter a valid email address first.', type: 'error' });
      return;
    }

    setIsSendingOtp(true);
    setOtpMessage({ text: 'Sending 6-digit verification code to your Gmail…', type: 'info' });
    saveDraftToSession({ step: 3 });

    try {
      const applicantName = `${formData.firstName} ${formData.lastName}`.trim() || undefined;
      const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
      const res = await sendEmailOtp(email, applicantName, origin);

      if (res.success) {
        setOtpSent(true);
        setResendCooldown(45);
        setOtpMessage({
          text: res.message || `A 6-digit verification code has been sent to ${email}. You can enter the code below or click "Verify Email Address" in your Gmail.`,
          type: 'success'
        });
      } else {
        setOtpMessage({
          text: res.message || 'Failed to send verification code. Please check your email.',
          type: 'error'
        });
      }
    } catch (err: any) {
      setOtpMessage({
        text: err.message || 'Error communicating with verification service.',
        type: 'error'
      });
    } finally {
      setIsSendingOtp(false);
    }
  };

  const handleVerifyOtp = async () => {
    const email = formData.email.trim();
    const cleanCode = otpCode.trim().replace(/\s+/g, '');

    if (!cleanCode || cleanCode.length !== 6) {
      setOtpMessage({ text: 'Please enter the 6-digit verification code.', type: 'error' });
      return;
    }

    setIsVerifyingOtp(true);
    setOtpMessage({ text: 'Verifying code…', type: 'info' });

    try {
      const res = await verifyEmailOtp(email, cleanCode);

      if (res.success) {
        setIsEmailVerified(true);
        setVerifiedMethod('gmail_otp');
        setOtpMessage({
          text: '✅ Email verified securely via 6-digit Gmail OTP! You can now proceed with your inquiry.',
          type: 'success'
        });
        setErrors(prev => ({ ...prev, email: false, emailNotVerified: false }));
      } else {
        setOtpMessage({
          text: res.message || 'Incorrect verification code. Please try again.',
          type: 'error'
        });
      }
    } catch (err: any) {
      setOtpMessage({
        text: err.message || 'Error verifying code. Please try again.',
        type: 'error'
      });
    } finally {
      setIsVerifyingOtp(false);
    }
  };

  const handleChangeEmail = async () => {
    try {
      await fetch('/api/email/session', { method: 'DELETE' });
    } catch (_) { }
    setIsEmailVerified(false);
    setVerifiedMethod(null);
    setOtpSent(false);
    setOtpCode('');
    setOtpMessage(null);
  };

  // --- Death Certificate Handlers ---
  const uploadFileToServer = async (file: File) => {
    setIsUploadingFile(true);
    setUploadError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);

      const res = await fetch('/api/inquiries/upload', {
        method: 'POST',
        body: fd,
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.url) {
        const uploaded = {
          name: data.fileName || file.name,
          url: data.url as string,
          mime: (data.mime || file.type) as string,
          size: (data.size || file.size) as number,
        };
        setUploadedFile(uploaded);
        setPendingCertFile(null);
        await clearPendingCertFile();
        return { success: true as const, file: uploaded };
      }
      const errText = data.message || 'Failed to upload document.';
      setUploadError(errText);
      return { success: false as const, error: errText };
    } catch (err: any) {
      const errText = err?.message || 'Error communicating with upload server.';
      setUploadError(errText);
      return { success: false as const, error: errText };
    } finally {
      setIsUploadingFile(false);
    }
  };

  const handleFileUpload = async (file: File) => {
    setUploadError(null);
    if (!file) return;

    const validTypes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];
    const validExts = ['.pdf', '.jpg', '.jpeg', '.png'];
    const ext = file.name.substring(file.name.lastIndexOf('.')).toLowerCase();

    if (!validTypes.includes(file.type.toLowerCase()) && !validExts.includes(ext)) {
      setUploadError('Invalid format. Please upload a PDF, JPG, or PNG document.');
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setUploadError('File exceeds 15MB size limit.');
      return;
    }

    // Set local image thumbnail
    if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = (e) => setFilePreviewUrl(e.target?.result as string);
      reader.readAsDataURL(file);
    } else {
      setFilePreviewUrl(null);
    }

    // If Gmail is already verified, upload straight away; otherwise stage securely until Step 3 verification completes
    if (isEmailVerified) {
      const result = await uploadFileToServer(file);
      if (result.success) {
        setDeathCertMethod('UPLOAD');
        setPhysicalAgreed(false);
        setErrors(prev => ({ ...prev, deathCert: false }));
      }
      return;
    }

    setPendingCertFile(file);
    setUploadedFile({
      name: file.name,
      url: '',
      mime: file.type || 'application/octet-stream',
      size: file.size,
    });
    setDeathCertMethod('UPLOAD');
    setPhysicalAgreed(false);
    setErrors(prev => ({ ...prev, deathCert: false }));
    await savePendingCertFile(file);
  };

  const handleRemoveFile = () => {
    setUploadedFile(null);
    setPendingCertFile(null);
    setFilePreviewUrl(null);
    setUploadError(null);
    clearPendingCertFile().catch(() => { });
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSelectPhysical = (checked: boolean) => {
    setPhysicalAgreed(checked);
    if (checked) {
      setDeathCertMethod('PHYSICAL');
      setUploadedFile(null);
      setPendingCertFile(null);
      setFilePreviewUrl(null);
      setUploadError(null);
      clearPendingCertFile().catch(() => { });
      if (fileInputRef.current) fileInputRef.current.value = '';
      setErrors(prev => ({ ...prev, deathCert: false }));
    } else {
      setDeathCertMethod('');
    }
  };

  const scrollToFormTop = () => {
    if (formTopRef.current) {
      const top = formTopRef.current.getBoundingClientRect().top + window.scrollY - 84;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const scrollToFirstError = (errorKeys: string[]) => {
    if (typeof document === 'undefined' || errorKeys.length === 0) return;
    requestAnimationFrame(() => {
      for (const key of errorKeys) {
        const el = document.querySelector(`[data-field="${key}"]`) as HTMLElement | null;
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const focusable = el.querySelector('input, select, textarea, button') as HTMLElement | null;
          if (focusable) focusable.focus({ preventScroll: true });
          break;
        }
      }
    });
  };

  const validateStep1 = () => {
    const newErrors: Record<string, boolean | string> = {};
    if (formData.firstName.trim().length < 2) newErrors.firstName = true;
    if (formData.lastName.trim().length < 2) newErrors.lastName = true;
    if (!isValidPhilippineNumber(formData.phone.trim())) newErrors.phone = true;
    if (!formData.relation) newErrors.relation = true;
    if (!formData.barangayId) {
      newErrors.barangayId = 'Please select your Barangay.';
    }
    const purokBelongsToBarangay =
      Boolean(formData.purokId) &&
      (puroks.length === 0 ||
        puroks.some(
          p =>
            String(p.id) === String(formData.purokId) &&
            String(p.barangayId) === String(formData.barangayId)
        ));
    if (!formData.purokId || !purokBelongsToBarangay) {
      newErrors.purokId = 'Please select your Purok.';
    }
    if (!formData.smsInfo) newErrors.smsInfo = true;

    setErrors(newErrors);
    const keys = Object.keys(newErrors);
    if (keys.length > 0) {
      scrollToFirstError(keys);
      return false;
    }
    return true;
  };

  const validateStep2 = () => {
    const newErrors: Record<string, boolean | string> = {};
    if (!formData.reason) newErrors.reason = true;

    // Death Certificate requirement validation:
    // Must select either Upload (with uploaded file) or Physical submission
    if (!deathCertMethod) {
      newErrors.deathCert = 'Please select a Death Certificate option: Upload a copy or bring physical document.';
    } else if (deathCertMethod === 'UPLOAD' && !uploadedFile?.url && !pendingCertFile) {
      newErrors.deathCert = 'Please upload a scanned copy or clear photo of the Death Certificate (PDF, JPG, PNG).';
    } else if (deathCertMethod === 'PHYSICAL' && !physicalAgreed) {
      newErrors.deathCert = 'Please confirm that you will personally bring the Death Certificate to the Cemetery Office.';
    }

    setErrors(newErrors);
    const keys = Object.keys(newErrors);
    if (keys.length > 0) {
      scrollToFirstError(keys);
      return false;
    }
    return true;
  };

  const goToStep2 = () => {
    if (validateStep1()) {
      saveDraftToSession({ step: 2 });
      setStep(2);
      scrollToFormTop();
    }
  };

  const goToStep3 = () => {
    if (validateStep2()) {
      saveDraftToSession({ step: 3 });
      setStep(3);
      scrollToFormTop();
    }
  };

  const handleStepClick = (targetStep: number) => {
    if (targetStep === step) return;
    if (targetStep < step) {
      setStep(targetStep);
      scrollToFormTop();
    } else if (targetStep === 2 && step === 1) {
      goToStep2();
    } else if (targetStep === 3 && step === 2) {
      goToStep3();
    }
  };

  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleFinalSubmit = async () => {
    setSubmitError(null);

    if (
      formData.firstName.trim().length < 2 ||
      formData.lastName.trim().length < 2 ||
      !isValidPhilippineNumber(formData.phone.trim()) ||
      !formData.relation ||
      !formData.barangayId ||
      !formData.purokId ||
      !formData.smsInfo
    ) {
      setSubmitError('Please complete your personal details and Home Address (Barangay & Purok) in Step 1 before submitting.');
      setStep(1);
      scrollToFormTop();
      return;
    }

    if (
      !formData.reason ||
      !deathCertMethod ||
      (deathCertMethod === 'UPLOAD' && !uploadedFile?.url && !pendingCertFile) ||
      (deathCertMethod === 'PHYSICAL' && !physicalAgreed)
    ) {
      setSubmitError('Please complete your inquiry category and Death Certificate option in Step 2 before submitting.');
      setStep(2);
      scrollToFormTop();
      return;
    }

    if (!isEmailVerified || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
      setErrors(prev => ({ ...prev, emailNotVerified: true }));
      setSubmitError('Please verify your Gmail address below using Sign in with Google or the 6-digit OTP code before submitting.');
      scrollToFirstError(['emailNotVerified', 'email']);
      return;
    }

    setIsSubmitting(true);
    const ref = 'APP-' + Date.now().toString().slice(-6);

    try {
      // If Death Certificate was staged in Step 2 prior to Step 3 Gmail verification, upload it now with the verified session
      let finalCert = uploadedFile;
      if (deathCertMethod === 'UPLOAD' && !finalCert?.url) {
        const fileToUpload = pendingCertFile || (await loadPendingCertFile());
        if (!fileToUpload) {
          setIsSubmitting(false);
          setSubmitError('Please re-attach your Death Certificate document in Step 2.');
          setStep(2);
          return;
        }
        const uploadRes = await uploadFileToServer(fileToUpload);
        if (!uploadRes.success) {
          setIsSubmitting(false);
          setSubmitError(uploadRes.error || 'Could not upload your Death Certificate. Please try again.');
          return;
        }
        finalCert = uploadRes.file;
      }

      const resolvedBarangayName =
        formData.barangayName ||
        barangays.find(b => String(b.id) === String(formData.barangayId))?.name ||
        '';
      const resolvedPurokName =
        formData.purokName ||
        puroks.find(p => String(p.id) === String(formData.purokId))?.name ||
        '';
      const resolvedFormattedAddress =
        resolvedPurokName && resolvedBarangayName
          ? `${resolvedPurokName}, ${resolvedBarangayName}, Jasaan, Misamis Oriental`
          : formData.address.trim();

      const res = await submitInquiry({
        APP_ID: ref,
        FAMILY_NAME: formData.firstName.trim() + ' ' + formData.lastName.trim(),
        email: formData.email.trim(),
        CONTACT: normalizePhilippineNumber(formData.phone.trim()) || formData.phone.trim(),
        relationship: formData.relation,
        barangayId: Number(formData.barangayId),
        purokId: Number(formData.purokId),
        address: resolvedFormattedAddress,
        reason: formData.reason,
        DECEASED: formData.deceased.trim(),
        REQUESTED_PLOT: formData.plot.trim(),
        notes: formData.notes.trim(),
        deathCertificateMethod: deathCertMethod as 'UPLOAD' | 'PHYSICAL',
        deathCertificateUrl: deathCertMethod === 'UPLOAD' ? (finalCert?.url || undefined) : undefined,
        deathCertificateFileName: deathCertMethod === 'UPLOAD' ? (finalCert?.name || undefined) : undefined,
        deathCertificateMime: deathCertMethod === 'UPLOAD' ? (finalCert?.mime || undefined) : undefined,
      });

      if (!res.success) {
        setIsSubmitting(false);
        setSubmitError(res.message || 'Failed to submit inquiry. Please verify your details.');
        return;
      }

      setRefNum(ref);
      try {
        sessionStorage.removeItem(DRAFT_STORAGE_KEY);
        localStorage.removeItem(DRAFT_STORAGE_KEY);
        await clearPendingCertFile();
      } catch (_) { }
    } catch (e: any) {
      console.error("Failed to submit inquiry to db", e);
      setIsSubmitting(false);
      setSubmitError(e?.message || 'A network error occurred while submitting.');
      return;
    }

    setIsSubmitting(false);
    setIsSuccess(true);
    setShowFeedbackModal(true); // Automatically show feedback modal
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const toggleTag = (tag: string) => {
    if (selectedTags.includes(tag)) {
      setSelectedTags(selectedTags.filter(t => t !== tag));
    } else {
      setSelectedTags([...selectedTags, tag]);
    }
  };

  const handleFeedbackSubmit = async () => {
    if (feedbackRating === 0) {
      alert('Please select a star rating.');
      return;
    }

    setIsSubmittingFeedback(true);

    const userName = formData.firstName ? `${formData.firstName.trim()} ${formData.lastName.trim()}` : 'Citizen User';
    const tagText = selectedTags.length > 0 ? `[${selectedTags.join(', ')}] ` : '';
    const fullComment = `${tagText}${feedbackComment}`.trim() || 'Great service experience!';

    // Persist feedback strictly to PostgreSQL via /api/feedback
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userName,
          rating: feedbackRating,
          comment: fullComment,
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        console.error('Feedback API returned error:', errBody?.error || res.statusText);
      }
    } catch (err) {
      console.error('Failed to sync feedback to backend API:', err);
    }

    setIsSubmittingFeedback(false);
    setFeedbackSubmitted(true);
    setShowFeedbackModal(false);
  };

  const pct = (step / totalSteps) * 100;
  const currentActiveRating = feedbackHoverRating || feedbackRating;

  if (isSuccess) {
    return (
      <div className={styles.successPage}>
        <div className={styles.successRing}>
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M20 6L9 17l-5-5" />
          </svg>
        </div>
        <div className={styles.successTitle}>INQUIRY SUBMITTED</div>
        <div className={styles.successSub}>YOUR REQUEST HAS BEEN RECEIVED</div>

        <div className={styles.waitingMessage}>
          <p><span className={styles.highlight}>Please wait for admin confirmation</span></p>
          <p style={{ fontSize: '0.9rem', marginTop: '0.3rem' }}>
            A confirmation receipt has been sent to your verified email: <strong>{formData.email}</strong>.
          </p>
        </div>

        <div className={styles.successRef}>{refNum}</div>

        <div className={styles.successDetails}>
          <div className={styles.successDetRow}><div className={styles.successDetKey}>NAME</div><div className={styles.successDetVal}>{formData.firstName + ' ' + formData.lastName}</div></div>
          <div className={styles.successDetRow}><div className={styles.successDetKey}>HOME ADDRESS</div><div className={styles.successDetVal}>{formData.address || `${formData.purokName}, ${formData.barangayName}, Jasaan, Misamis Oriental`}</div></div>
          <div className={styles.successDetRow}><div className={styles.successDetKey}>EMAIL</div><div className={styles.successDetVal}>{formData.email} (✓ Verified)</div></div>
          <div className={styles.successDetRow}><div className={styles.successDetKey}>CATEGORY</div><div className={styles.successDetVal}>{formData.reason}</div></div>
          <div className={styles.successDetRow}>
            <div className={styles.successDetKey}>DEATH CERTIFICATE</div>
            <div className={styles.successDetVal}>
              {deathCertMethod === 'UPLOAD'
                ? `Uploaded (${uploadedFile?.name || 'File attached'}) · Pending Verification`
                : 'Physical Submission · To be presented at Cemetery Office'}
            </div>
          </div>
          <div className={styles.successDetRow}><div className={styles.successDetKey}>STATUS</div><div className={`${styles.successDetVal} ${styles.statusPending}`}>PENDING · Awaiting Admin Confirmation</div></div>
        </div>

        {/* Feedback Section on Success Screen */}
        <div className={styles.feedbackCard}>
          {feedbackSubmitted ? (
            <div className={styles.feedbackCardSubmitted}>
              <div className={styles.feedbackStarsDisplay}>
                {'★'.repeat(feedbackRating)}{'☆'.repeat(5 - feedbackRating)}
              </div>
              <div className={styles.feedbackCardTitle}>Thank You for Your Feedback!</div>
              <div className={styles.feedbackSubmittedText}>
                You rated our booking system {feedbackRating}/5 stars.
              </div>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: '0.3rem 0 0' }}>
                Your review helps us improve cemetery online services for everyone.
              </p>
            </div>
          ) : (
            <div>
              <div className={styles.feedbackCardTitle}>⭐ How was your experience?</div>
              <div className={styles.feedbackCardSub}>
                Let us know how the online booking system worked for you!
              </div>
              <button
                className={styles.btnOpenFeedback}
                onClick={() => setShowFeedbackModal(true)}
              >
                ★ Rate Us & Leave Feedback
              </button>
            </div>
          )}
        </div>

        <div className={styles.successInfo}>
          A confirmation will be sent to your email and mobile number.<br />
          The cemetery office will review your request within 1–2 business days.
        </div>

        <Link href="/" className={styles.btnHome}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 9.5L12 3l9 6.5V20a1 1 0 01-1 1H4a1 1 0 01-1-1z" />
          </svg>
          Return to Portal
        </Link>

        {/* Feedback / Rate Us Modal */}
        {showFeedbackModal && (
          <div className={styles.feedbackModalOverlay}>
            <div className={styles.feedbackModal}>
              <button
                className={styles.feedbackClose}
                onClick={() => setShowFeedbackModal(false)}
                title="Close"
              >
                &times;
              </button>

              <div className={styles.feedbackHeaderIcon}>⭐</div>
              <div className={styles.feedbackTitle}>Rate Your Experience</div>
              <div className={styles.feedbackSubtitle}>
                How did the inquiry filing system work for you today?
              </div>

              {/* Star Rating */}
              <div className={styles.starRatingWrap}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    className={`${styles.starButton} ${currentActiveRating >= star ? styles.starFilled : ''}`}
                    onClick={() => setFeedbackRating(star)}
                    onMouseEnter={() => setFeedbackHoverRating(star)}
                    onMouseLeave={() => setFeedbackHoverRating(0)}
                    title={`${star} Star${star > 1 ? 's' : ''}`}
                  >
                    <svg viewBox="0 0 24 24">
                      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                    </svg>
                  </button>
                ))}
              </div>

              {/* Rating Description */}
              <div className={styles.starRatingLabel}>
                {ratingDescriptions[currentActiveRating] || 'Select your rating'}
              </div>

              {/* Quick Tags */}
              <div className={styles.quickTagsWrap}>
                {quickFeedbackOptions.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={`${styles.quickTag} ${selectedTags.includes(tag) ? styles.quickTagSelected : ''}`}
                    onClick={() => toggleTag(tag)}
                  >
                    {tag}
                  </button>
                ))}
              </div>

              {/* Comment Box */}
              <textarea
                className={styles.feedbackCommentArea}
                placeholder="Tell us what you liked or how we can improve (optional)…"
                value={feedbackComment}
                onChange={(e) => setFeedbackComment(e.target.value)}
                maxLength={500}
              />

              {/* Actions */}
              <div className={styles.feedbackModalActions}>
                <button
                  type="button"
                  className={styles.btnSkipFeedback}
                  onClick={() => setShowFeedbackModal(false)}
                  disabled={isSubmittingFeedback}
                >
                  Maybe Later
                </button>
                <button
                  type="button"
                  className={styles.btnSubmitFeedback}
                  onClick={handleFeedbackSubmit}
                  disabled={isSubmittingFeedback}
                >
                  {isSubmittingFeedback ? 'Submitting…' : '✓ Submit Feedback'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  const normalizedPhone = normalizePhilippineNumber(formData.phone);
  const phoneLooksValid = formData.phone.trim().length > 0 && isValidPhilippineNumber(formData.phone);

  return (
    <div className={styles.pageWrapper}>
      <div className={styles.pageShell}>
        {/* ── Compact Unified Header + Interactive 3-Step Strip ── */}
        <header className={styles.topCommandBar} ref={formTopRef}>
          <div className={styles.topCommandRow}>
            <div className={styles.heroLeft}>
              <div className={styles.heroEyebrow}>Jasaan Municipal Cemetery Office</div>
              <h1 className={styles.heroTitle}>Submit a Cemetery <em>Inquiry</em></h1>
              <p className={styles.heroDesc}>
                Complete the 3-step form below. Automatic SMS and Email updates are sent once approved.
              </p>
            </div>

            <nav className={styles.stepperTrack} aria-label="Inquiry progress">
              {stepLabels.map((label, idx) => {
                const sNum = idx + 1;
                const isDone = sNum < step;
                const isCurrent = sNum === step;
                const isClickable = sNum < step;
                return (
                  <button
                    key={label}
                    type="button"
                    className={`${styles.stepperPill} ${isCurrent ? styles.stepperPillActive : ''} ${isDone ? styles.stepperPillDone : ''}`}
                    onClick={() => handleStepClick(sNum)}
                    disabled={!isClickable && !isCurrent}
                    aria-current={isCurrent ? 'step' : undefined}
                  >
                    <span className={styles.stepperBadge}>{isDone ? '✓' : sNum}</span>
                    <span className={styles.stepperInfo}>
                      <span className={styles.stepperStepMeta}>Step {sNum}</span>
                      <span className={styles.stepperTitle}>{label}</span>
                    </span>
                  </button>
                );
              })}
            </nav>
          </div>
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} style={{ width: `${pct}%` }}></div>
          </div>
        </header>

        {/* ── Clean Organized Step-by-Step Form Workspace ── */}
        <main className={styles.formColumn}>
            {step === 1 && (
              <div className={styles.stepPane}>
                <div className={styles.formCard}>
                  <div className={styles.cardHeader}>
                    <div className={styles.cardHeaderLeft}>
                      <span className={styles.cardStepBadge}>Step 1 of 3</span>
                      <h2 className={styles.sectionHeading}>Personal &amp; Contact Information</h2>
                      <p className={styles.sectionSubheading}>
                        Provide your personal details and mobile number so we can send automatic approval alerts. You&apos;ll verify your Gmail at the final step.
                      </p>
                    </div>
                  </div>

                  <div className={styles.formGrid}>
                    <div className={styles.formRow2}>
                      <div className={styles.formGroup} data-field="firstName">
                        <label className={styles.formLabel} htmlFor="inq-first-name">
                          First Name <span className={styles.req}>*</span>
                        </label>
                        <input
                          id="inq-first-name"
                          className={`${styles.formInput} ${errors.firstName ? styles.formInputErr : ''}`}
                          type="text"
                          autoComplete="given-name"
                          autoCapitalize="words"
                          placeholder="e.g. Juan"
                          value={formData.firstName}
                          onChange={e => handleInputChange('firstName', e.target.value)}
                        />
                        {errors.firstName && <div className={styles.errMsg}>Please enter your first name.</div>}
                      </div>

                      <div className={styles.formGroup} data-field="lastName">
                        <label className={styles.formLabel} htmlFor="inq-last-name">
                          Last Name <span className={styles.req}>*</span>
                        </label>
                        <input
                          id="inq-last-name"
                          className={`${styles.formInput} ${errors.lastName ? styles.formInputErr : ''}`}
                          type="text"
                          autoComplete="family-name"
                          autoCapitalize="words"
                          placeholder="e.g. Dela Cruz"
                          value={formData.lastName}
                          onChange={e => handleInputChange('lastName', e.target.value)}
                        />
                        {errors.lastName && <div className={styles.errMsg}>Please enter your last name.</div>}
                      </div>
                    </div>

                    <div className={styles.formRow2}>
                      <div className={styles.formGroup} data-field="phone">
                        <label className={styles.formLabel} htmlFor="inq-phone">
                          Mobile Number (SMS) <span className={styles.req}>*</span>
                        </label>
                        <input
                          id="inq-phone"
                          className={`${styles.formInput} ${errors.phone ? styles.formInputErr : ''}`}
                          type="tel"
                          inputMode="tel"
                          autoComplete="tel"
                          placeholder="0917 123 4567"
                          value={formData.phone}
                          onChange={e => handleInputChange('phone', e.target.value)}
                        />
                        {errors.phone ? (
                          <div className={styles.errMsg}>Enter a valid 11-digit PH mobile number (e.g. 0917 123 4567).</div>
                        ) : phoneLooksValid ? (
                          <div className={styles.validHint}>✓ Valid PH mobile ({normalizedPhone}) · Approval SMS ready</div>
                        ) : (
                          <div className={styles.formHint}>Format: 09XX XXX XXXX or +639XX XXX XXXX</div>
                        )}
                      </div>

                      <div className={styles.formGroup} data-field="relation">
                        <label className={styles.formLabel} htmlFor="inq-relation">
                          Relationship to Deceased <span className={styles.req}>*</span>
                        </label>
                        <select
                          id="inq-relation"
                          className={`${styles.formSelect} ${errors.relation ? styles.formSelectErr : ''}`}
                          value={formData.relation}
                          onChange={e => handleInputChange('relation', e.target.value)}
                        >
                          <option value="" disabled>Select relationship…</option>
                          <option>Spouse</option>
                          <option>Child / Son / Daughter</option>
                          <option>Parent</option>
                          <option>Sibling</option>
                          <option>Grandchild</option>
                          <option>Other Relative</option>
                          <option>Legal Representative</option>
                        </select>
                        {errors.relation && <div className={styles.errMsg}>Please select your relationship.</div>}
                      </div>
                    </div>

                    <div className={styles.formGroup}>
                      <div className={styles.formLabel}>Home Address</div>
                      <div className={styles.formRow2}>
                        <div className={styles.formGroup} data-field="barangayId">
                          <label className={styles.formLabel} htmlFor="inq-barangay">
                            Barangay <span className={styles.req}>*</span>
                          </label>
                          <select
                            id="inq-barangay"
                            className={`${styles.formSelect} ${errors.barangayId ? styles.formSelectErr : ''}`}
                            value={formData.barangayId}
                            onChange={e => handleBarangayChange(e.target.value)}
                            disabled={loadingBarangays}
                          >
                            <option value="" disabled>
                              {loadingBarangays ? 'Loading Barangays…' : 'Select your Barangay'}
                            </option>
                            {barangays.map(b => (
                              <option key={b.id} value={String(b.id)}>
                                {b.name}
                              </option>
                            ))}
                          </select>
                          {errors.barangayId && (
                            <div className={styles.errMsg}>
                              {typeof errors.barangayId === 'string'
                                ? errors.barangayId
                                : 'Please select your Barangay.'}
                            </div>
                          )}
                          {barangayLoadError && (
                            <div className={styles.errMsg}>{barangayLoadError}</div>
                          )}
                        </div>

                        <div className={styles.formGroup} data-field="purokId">
                          <label className={styles.formLabel} htmlFor="inq-purok">
                            Purok <span className={styles.req}>*</span>
                          </label>
                          <select
                            id="inq-purok"
                            className={`${styles.formSelect} ${errors.purokId ? styles.formSelectErr : ''}`}
                            value={formData.purokId}
                            onChange={e => handlePurokChange(e.target.value)}
                            disabled={!formData.barangayId || loadingPuroks}
                          >
                            <option value="" disabled>
                              {!formData.barangayId
                                ? 'Select your Purok'
                                : loadingPuroks
                                  ? 'Loading Puroks…'
                                  : 'Select your Purok'}
                            </option>
                            {puroks.map(p => (
                              <option key={p.id} value={String(p.id)}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                          {errors.purokId && (
                            <div className={styles.errMsg}>
                              {typeof errors.purokId === 'string'
                                ? errors.purokId
                                : 'Please select your Purok.'}
                            </div>
                          )}
                          {purokLoadError && (
                            <div className={styles.errMsg}>{purokLoadError}</div>
                          )}
                        </div>
                      </div>
                      {formData.barangayName && formData.purokName && (
                        <div className={styles.validHint}>
                          ✓ {formData.purokName}, {formData.barangayName}, Jasaan, Misamis Oriental
                        </div>
                      )}
                    </div>

                    <div data-field="smsInfo">
                      <label className={`${styles.consentBox} ${errors.smsInfo ? styles.consentBoxErr : ''}`}>
                        <input
                          type="checkbox"
                          checked={formData.smsInfo}
                          onChange={e => handleInputChange('smsInfo', e.target.checked)}
                        />
                        <span className={styles.consentText}>
                          I agree to receive automatic SMS and Email notifications regarding my inquiry approval and status updates. <span className={styles.req}>*</span>
                        </span>
                      </label>
                      {errors.smsInfo && <div className={styles.errMsg}>Please check this box so we can notify you via SMS and Email.</div>}
                    </div>
                  </div>

                  <div className={styles.cardFooterNav}>
                    <button type="button" className={styles.btnNext} onClick={goToStep2}>
                      Continue to Inquiry Details
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className={styles.stepPane}>
                <div className={styles.formCard}>
                  <div className={styles.cardHeader}>
                    <div className={styles.cardHeaderLeft}>
                      <span className={styles.cardStepBadge}>Step 2 of 3</span>
                      <h2 className={styles.sectionHeading}>Inquiry Purpose &amp; Document</h2>
                      <p className={styles.sectionSubheading}>
                        Select your inquiry category, optionally specify the deceased/plot, and attach or schedule your Death Certificate.
                      </p>
                    </div>
                  </div>

                  <div className={styles.formGrid}>
                    <div className={styles.formGroup} data-field="reason">
                      <label className={styles.formLabel}>
                        Inquiry Category <span className={styles.req}>*</span>
                      </label>
                      <div className={styles.reasonGrid}>
                        {[
                          { icon: '💳', title: 'Payment Inquiries', value: 'Payment Inquiries', desc: 'Rental fees, balances, and payment questions' },
                          { icon: '⚰️', title: 'Burial Service', value: 'Burial', desc: 'Burial or interment assistance' },
                          { icon: '📜', title: 'Transfer Certificate', value: 'Certificate for Transfer', desc: 'Request certificate for transfer of remains' },
                          { icon: '💬', title: 'Other Inquiries', value: 'Other Inquiries', desc: 'General questions or plot concerns' }
                        ].map(r => (
                          <button
                            key={r.value}
                            type="button"
                            className={`${styles.reasonCard} ${formData.reason === r.value ? styles.reasonCardSelected : ''}`}
                            onClick={() => handleInputChange('reason', r.value)}
                            aria-pressed={formData.reason === r.value}
                          >
                            <div className={styles.reasonIcon}>{r.icon}</div>
                            <div className={styles.reasonBody}>
                              <div className={styles.reasonTitle}>{r.title}</div>
                              <div className={styles.reasonDesc}>{r.desc}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                      {errors.reason && <div className={styles.errMsg}>Please select an inquiry category above.</div>}
                    </div>

                    <div className={styles.formRow2}>
                      <div className={styles.formGroup}>
                        <label className={styles.formLabel} htmlFor="inq-deceased">
                          Name of Deceased <span className={styles.optionalTag}>(Optional)</span>
                        </label>
                        <input
                          id="inq-deceased"
                          className={styles.formInput}
                          type="text"
                          autoCapitalize="words"
                          placeholder="Full name of deceased"
                          value={formData.deceased}
                          onChange={e => handleInputChange('deceased', e.target.value)}
                        />
                      </div>

                      <div className={styles.formGroup}>
                        <label className={styles.formLabel} htmlFor="inq-plot">
                          Plot / Section <span className={styles.optionalTag}>(If known)</span>
                        </label>
                        <input
                          id="inq-plot"
                          className={styles.formInput}
                          type="text"
                          placeholder="e.g. Section A · A-12"
                          value={formData.plot}
                          onChange={e => handleInputChange('plot', e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Required Document: Death Certificate */}
                    <div className={styles.docSection} data-field="deathCert">
                      <div className={styles.docSectionHeader}>
                        <div className={styles.docSectionTitle}>
                          <span>📜 Required Document: Death Certificate</span>
                          <span className={styles.req}>*</span>
                        </div>
                        <div className={styles.docSectionDesc}>
                          Upload a clear photo or PDF from your device, or choose to bring the original copy to the Cemetery Office.
                        </div>
                      </div>

                      <div className={styles.docOptionsGrid}>
                        <button
                          type="button"
                          className={`${styles.docOptionCard} ${deathCertMethod === 'UPLOAD' ? styles.docOptionCardSelected : ''}`}
                          onClick={() => {
                            setDeathCertMethod('UPLOAD');
                            setPhysicalAgreed(false);
                            setErrors(prev => ({ ...prev, deathCert: false }));
                          }}
                          aria-pressed={deathCertMethod === 'UPLOAD'}
                        >
                          {deathCertMethod === 'UPLOAD' && <div className={styles.docOptionSelectedBadge}>✓</div>}
                          <div className={styles.docOptionHeader}>
                            <span className={styles.docOptionIcon}>📤</span>
                            <span className={styles.docOptionTitle}>Upload Photo / PDF</span>
                          </div>
                          <div className={styles.docOptionDesc}>
                            Take a photo or choose a PDF, JPG, or PNG copy.
                          </div>
                        </button>

                        <button
                          type="button"
                          className={`${styles.docOptionCard} ${deathCertMethod === 'PHYSICAL' ? styles.docOptionCardSelected : ''}`}
                          onClick={() => handleSelectPhysical(true)}
                          aria-pressed={deathCertMethod === 'PHYSICAL'}
                        >
                          {deathCertMethod === 'PHYSICAL' && <div className={styles.docOptionSelectedBadge}>✓</div>}
                          <div className={styles.docOptionHeader}>
                            <span className={styles.docOptionIcon}>🏢</span>
                            <span className={styles.docOptionTitle}>Bring Physical Copy</span>
                          </div>
                          <div className={styles.docOptionDesc}>
                            Present the document in person at the Cemetery Office.
                          </div>
                        </button>
                      </div>

                      {deathCertMethod === 'UPLOAD' && (
                        <div>
                          <input
                            type="file"
                            ref={fileInputRef}
                            style={{ display: 'none' }}
                            accept=".pdf,image/png,image/jpeg,image/jpg,image/*"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) handleFileUpload(file);
                            }}
                          />

                          {!uploadedFile ? (
                            <div
                              className={`${styles.uploadDropzone} ${isDragOver ? styles.uploadDropzoneActive : ''}`}
                              onClick={() => fileInputRef.current?.click()}
                              onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
                              onDragLeave={() => setIsDragOver(false)}
                              onDrop={(e) => {
                                e.preventDefault();
                                setIsDragOver(false);
                                const file = e.dataTransfer.files?.[0];
                                if (file) handleFileUpload(file);
                              }}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  fileInputRef.current?.click();
                                }
                              }}
                            >
                              <div className={styles.uploadIcon}>{isUploadingFile ? '⏳' : '📷'}</div>
                              <div className={styles.uploadPrompt}>
                                {isUploadingFile ? 'Uploading document…' : 'Tap to Take Photo or Choose File'}
                              </div>
                              <div className={styles.uploadFormats}>
                                PDF, JPG, or PNG · Max size 15MB
                              </div>
                            </div>
                          ) : (
                            <div className={styles.uploadedFileCard}>
                              <div className={styles.uploadedFileLeft}>
                                {filePreviewUrl ? (
                                  <img src={filePreviewUrl} alt="Death Certificate Preview" className={styles.fileThumbnail} />
                                ) : (
                                  <div className={styles.filePdfIcon}>PDF</div>
                                )}
                                <div className={styles.uploadedFileInfo}>
                                  <div className={styles.uploadedFileName} title={uploadedFile.name}>
                                    {uploadedFile.name}
                                  </div>
                                  <div className={styles.uploadedFileMeta}>
                                    <span>✓ Ready to submit</span>
                                    {uploadedFile.size && (
                                      <span>· {(uploadedFile.size / 1024 / 1024).toFixed(2)} MB</span>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <div className={styles.uploadedFileActions}>
                                <button
                                  type="button"
                                  className={styles.btnReplaceFile}
                                  onClick={() => fileInputRef.current?.click()}
                                >
                                  Replace
                                </button>
                                <button
                                  type="button"
                                  className={styles.btnRemoveFile}
                                  onClick={handleRemoveFile}
                                >
                                  ✕ Remove
                                </button>
                              </div>
                            </div>
                          )}

                          {uploadError && (
                            <div className={styles.errMsg} style={{ marginTop: '6px' }}>
                              ⚠️ {uploadError}
                            </div>
                          )}
                        </div>
                      )}

                      {deathCertMethod === 'PHYSICAL' && (
                        <div className={styles.physicalNoticeCard}>
                          <label className={styles.physicalCheckboxLabel}>
                            <input
                              type="checkbox"
                              className={styles.physicalCheckbox}
                              checked={physicalAgreed}
                              onChange={(e) => handleSelectPhysical(e.target.checked)}
                            />
                            <span className={styles.physicalCheckboxText}>
                              I will personally bring the Death Certificate to the Cemetery Office.
                            </span>
                          </label>
                          <div className={styles.physicalNoticeInfo}>
                            <strong>Notice:</strong> Bring the original or certified true copy to the Jasaan Cemetery Office (Municipal Hall, MEEDO Office) Mon–Fri, 8:00 AM – 5:00 PM.
                          </div>
                        </div>
                      )}

                      {errors.deathCert && (
                        <div className={styles.errMsg} style={{ marginTop: '8px' }}>
                          ⚠️ {errors.deathCert}
                        </div>
                      )}
                    </div>

                    <div className={styles.formGroup}>
                      <label className={styles.formLabel} htmlFor="inq-notes">
                        Additional Notes <span className={styles.optionalTag}>(Optional)</span>
                      </label>
                      <textarea
                        id="inq-notes"
                        className={styles.formTextarea}
                        placeholder="Write any additional details or questions for the cemetery office…"
                        value={formData.notes}
                        onChange={e => handleInputChange('notes', e.target.value)}
                      ></textarea>
                    </div>
                  </div>

                  <div className={styles.cardFooterNav}>
                    <button type="button" className={styles.btnPrev} onClick={() => { setStep(1); scrollToFormTop(); }} disabled={isSubmitting}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M19 12H5M12 5l-7 7 7 7" /></svg>
                      Back
                    </button>
                    <button type="button" className={styles.btnNext} onClick={goToStep3} disabled={isSubmitting}>
                      Review &amp; Verify
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className={styles.stepPane}>
                <div className={styles.formCard}>
                  <div className={styles.cardHeader}>
                    <div className={styles.cardHeaderLeft}>
                      <span className={styles.cardStepBadge}>Step 3 of 3</span>
                      <h2 className={styles.sectionHeading}>Review &amp; Verify Inquiry</h2>
                      <p className={styles.sectionSubheading}>
                        Review your details below, then complete Gmail verification at the bottom to submit your inquiry.
                      </p>
                    </div>
                  </div>

                  <div className={styles.reviewGrid}>
                    <div className={styles.reviewBlock}>
                      <div className={styles.reviewBlockHead}>
                        <span className={styles.reviewBlockTitle}>Personal Information</span>
                        <button type="button" className={styles.reviewEditBtn} onClick={() => { setStep(1); scrollToFormTop(); }}>
                          Edit
                        </button>
                      </div>
                      <div className={styles.reviewRow}><div className={styles.reviewKey}>Full Name</div><div className={styles.reviewVal}>{formData.firstName} {formData.lastName}</div></div>
                      <div className={styles.reviewRow}>
                        <div className={styles.reviewKey}>Email</div>
                        <div className={styles.reviewVal}>
                          {isEmailVerified && formData.email ? (
                            <>{formData.email} <span className={styles.inlineVerifiedTag}>✓ Verified</span></>
                          ) : (
                            <span style={{ color: 'var(--text-tertiary)' }}>Verify your Gmail below to submit</span>
                          )}
                        </div>
                      </div>
                      <div className={styles.reviewRow}><div className={styles.reviewKey}>Mobile (SMS)</div><div className={styles.reviewVal}>{normalizedPhone || formData.phone}</div></div>
                      <div className={styles.reviewRow}><div className={styles.reviewKey}>Relationship</div><div className={styles.reviewVal}>{formData.relation}</div></div>
                      <div className={styles.reviewRow}><div className={styles.reviewKey}>Barangay</div><div className={styles.reviewVal}>{formData.barangayName || 'Not selected'}</div></div>
                      <div className={styles.reviewRow}><div className={styles.reviewKey}>Purok</div><div className={styles.reviewVal}>{formData.purokName || 'Not selected'}</div></div>
                      <div className={styles.reviewRow}>
                        <div className={styles.reviewKey}>Home Address</div>
                        <div className={styles.reviewVal}>
                          {formData.purokName && formData.barangayName
                            ? `${formData.purokName}, ${formData.barangayName}, Jasaan, Misamis Oriental`
                            : formData.address || 'Not provided'}
                        </div>
                      </div>
                      <div className={styles.reviewRow}><div className={styles.reviewKey}>Notifications</div><div className={styles.reviewVal}>Automatic SMS &amp; Email enabled</div></div>
                    </div>

                    <div className={styles.reviewBlock}>
                      <div className={styles.reviewBlockHead}>
                        <span className={styles.reviewBlockTitle}>Inquiry Details</span>
                        <button type="button" className={styles.reviewEditBtn} onClick={() => { setStep(2); scrollToFormTop(); }}>
                          Edit
                        </button>
                      </div>
                      <div className={styles.reviewRow}><div className={styles.reviewKey}>Category</div><div className={styles.reviewVal}>{formData.reason}</div></div>
                      <div className={styles.reviewRow}><div className={styles.reviewKey}>Deceased</div><div className={styles.reviewVal}>{formData.deceased || 'Not specified'}</div></div>
                      <div className={styles.reviewRow}><div className={styles.reviewKey}>Plot / Section</div><div className={styles.reviewVal}>{formData.plot || 'Not specified'}</div></div>
                      <div className={styles.reviewRow}>
                        <div className={styles.reviewKey}>Death Certificate</div>
                        <div className={styles.reviewVal}>
                          {deathCertMethod === 'UPLOAD' ? (
                            <span style={{ color: 'var(--primary-text)', fontWeight: 600 }}>📄 Uploaded ({uploadedFile?.name})</span>
                          ) : (
                            <span style={{ color: 'var(--primary-secondary)', fontWeight: 600 }}>🏢 Physical Copy (Bring to Cemetery Office)</span>
                          )}
                        </div>
                      </div>
                      <div className={styles.reviewRow}><div className={styles.reviewKey}>Notes</div><div className={styles.reviewVal}>{formData.notes || 'None'}</div></div>
                    </div>
                  </div>

                  {/* Final Step: Gmail / Email Verification (Placed Last in Form) */}
                  <div className={styles.finalVerifySection} data-field="email">
                    <label className={styles.formLabel} htmlFor="inq-email">
                      <span>Final Step: Gmail / Email Verification <span className={styles.req}>*</span></span>
                      {isEmailVerified && (
                        <span className={styles.inlineVerifiedTag}>
                          ✓ Verified ({verifiedMethod === 'google_oauth' ? 'Google Sign-In' : 'Email OTP'})
                        </span>
                      )}
                    </label>

                    {!isEmailVerified ? (
                      <div className={styles.verifyChoicesCard} data-field="emailNotVerified">
                        {/* Choice 1: Direct Link to Google Sign-In */}
                        <a
                          href={getGoogleSignInUrl('direct')}
                          target={googleOAuthEnabled ? undefined : '_blank'}
                          rel={googleOAuthEnabled ? undefined : 'noopener noreferrer'}
                          className={styles.btnContinueGoogle}
                          onClick={handleGoogleSignInClick}
                          aria-disabled={isRedirectingGoogle || isSendingOtp}
                        >
                          <span className={styles.googleLogoCircle} aria-hidden="true">
                            <svg width="18" height="18" viewBox="0 0 24 24">
                              <path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
                              <path fill="#34A853" d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z" />
                              <path fill="#FBBC05" d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z" />
                              <path fill="#EA4335" d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
                            </svg>
                          </span>
                          <span>
                            {isRedirectingGoogle
                              ? 'Redirecting to Google Sign-In…'
                              : googleOAuthEnabled
                                ? 'Sign in with Google'
                                : 'Sign in with Google ↗'}
                          </span>
                        </a>

                        {/* Clean Divider between the 2 Verification Choices */}
                        <div className={styles.verifyDivider}>
                          <span>or verify with 6-digit OTP code</span>
                        </div>

                        {/* Choice 2: Enter Email + Send 6-Digit OTP */}
                        <div className={styles.emailInputWrap}>
                          <input
                            id="inq-email"
                            className={`${styles.formInput} ${errors.email || errors.emailNotVerified ? styles.formInputErr : ''}`}
                            type="email"
                            inputMode="email"
                            autoComplete="email"
                            autoCapitalize="none"
                            placeholder="e.g. juan@gmail.com"
                            value={formData.email}
                            onChange={e => handleInputChange('email', e.target.value)}
                          />
                          <button
                            type="button"
                            className={styles.btnSendOtp}
                            onClick={() => {
                              saveDraftToSession({ step: 3 });
                              handleSendOtp();
                            }}
                            disabled={isSendingOtp || !formData.email || resendCooldown > 0}
                          >
                            {isSendingOtp ? (
                              <><svg className={styles.spin} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" /></svg> Sending…</>
                            ) : resendCooldown > 0 ? (
                              `Wait (${resendCooldown}s)`
                            ) : otpSent ? (
                              'Resend OTP'
                            ) : (
                              'Send OTP Code'
                            )}
                          </button>
                        </div>

                        {/* OTP Input Panel once Code is Sent */}
                        {otpSent && (
                          <div className={styles.otpVerificationBox}>
                            <div className={styles.otpBoxHeaderRow}>
                              <div className={styles.otpBoxHeader}>
                                <span>✉️ Enter 6-Digit OTP Sent to {formData.email}</span>
                              </div>
                              <a
                                href={getGmailInboxRedirectUrl(formData.email)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={styles.btnOpenGmail}
                              >
                                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                                  <path fill="#EA4335" d="M24 5.457v13.909c0 .904-.732 1.636-1.636 1.636h-3.819V11.73L12 16.64l-6.545-4.91v9.273H1.636A1.636 1.636 0 0 1 0 19.366V5.457c0-2.023 2.309-3.178 3.927-1.964L5.455 4.64 12 9.548l6.545-4.91 1.528-1.145C21.69 2.28 24 3.434 24 5.457z" />
                                </svg>
                                Open Gmail Inbox ↗
                              </a>
                            </div>

                            <p className={styles.otpHintText}>
                              Check your Gmail inbox (or spam folder) and enter the 6-digit code below. Codes expire in 5 minutes.
                            </p>

                            <div className={styles.otpInputsRow}>
                              <input
                                className={styles.otpInput}
                                type="text"
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                maxLength={6}
                                placeholder="000000"
                                value={otpCode}
                                onChange={e => setOtpCode(e.target.value.replace(/\D/g, ''))}
                                onKeyDown={e => {
                                  if (e.key === 'Enter' && otpCode.length === 6) {
                                    e.preventDefault();
                                    handleVerifyOtp();
                                  }
                                }}
                                autoFocus
                              />
                              <button
                                type="button"
                                className={styles.btnVerifyOtp}
                                onClick={handleVerifyOtp}
                                disabled={isVerifyingOtp || otpCode.length !== 6}
                              >
                                {isVerifyingOtp ? 'Verifying…' : 'Confirm Code'}
                              </button>
                            </div>

                            {otpMessage && (
                              <div className={`${styles.otpStatusMsg} ${otpMessage.type === 'success' ? styles.otpStatusSuccess : otpMessage.type === 'error' ? styles.otpStatusError : styles.otpStatusInfo}`}>
                                {otpMessage.text}
                              </div>
                            )}

                            <div className={styles.otpResendText}>
                              <span>Didn&apos;t receive code? Check spam folder.</span>
                              {resendCooldown > 0 ? (
                                <span>Resend in {resendCooldown}s</span>
                              ) : (
                                <button type="button" className={styles.btnResendCode} onClick={handleSendOtp} disabled={isSendingOtp}>
                                  Resend Code Now
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        <div className={styles.securityHintRow}>
                          <span>🔒 Verified securely via Google OAuth 2.0 or SHA-256 OTP &amp; HttpOnly session binding.</span>
                        </div>
                      </div>
                    ) : (
                      <div className={styles.verifiedEmailCard}>
                        <div className={styles.verifiedEmailLeft}>
                          <span className={styles.verifiedCheckCircle}>✓</span>
                          <div className={styles.verifiedEmailMeta}>
                            <div className={styles.verifiedEmailAddress}>{formData.email}</div>
                            <div className={styles.verifiedSecurityNote}>
                              🔒 Verified via {verifiedMethod === 'google_oauth' ? 'Google Sign-In' : '6-Digit Email OTP'} · Ready to submit
                            </div>
                          </div>
                        </div>
                        <button type="button" className={styles.btnChangeEmailPill} onClick={handleChangeEmail}>
                          Change
                        </button>
                      </div>
                    )}

                    {errors.email && <div className={styles.errMsg}>Please enter a valid email address.</div>}
                    {errors.emailNotVerified && !isEmailVerified && (
                      <div className={styles.errMsg}>
                        ⚠️ Please verify your email using <strong>Sign in with Google</strong> or the <strong>6-digit OTP code</strong>.
                      </div>
                    )}

                    {otpMessage && (!otpSent || isEmailVerified) && (
                      <div className={`${styles.otpStatusMsg} ${otpMessage.type === 'success' ? styles.otpStatusSuccess : otpMessage.type === 'error' ? styles.otpStatusError : styles.otpStatusInfo}`}>
                        {otpMessage.text}
                      </div>
                    )}
                  </div>

                  {submitError && (
                    <div className={styles.submitErrorBanner}>
                      <span>⚠️</span>
                      <span>{submitError}</span>
                    </div>
                  )}

                  <div className={styles.cardFooterNav}>
                    <button type="button" className={styles.btnPrev} disabled={isSubmitting} onClick={() => { setStep(2); scrollToFormTop(); }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M19 12H5M12 5l-7 7 7 7" /></svg>
                      Back
                    </button>
                    <button type="button" className={styles.btnSubmit} disabled={isSubmitting} onClick={handleFinalSubmit}>
                      {isSubmitting ? (
                        <><svg className={styles.spin} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" /></svg> Submitting…</>
                      ) : (
                        <><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M20 6L9 17l-5-5" /></svg> Submit Inquiry</>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}
        </main>

        {/* ── Compact Office Support Footer Strip ── */}
        <footer className={styles.officeFooterBar}>
          <span>📍 MEEDO Office, Municipal Hall, Jasaan</span>
          <span className={styles.footerDot}>·</span>
          <span>🕒 Mon–Fri, 8:00 AM – 5:00 PM</span>
          <span className={styles.footerDot}>·</span>
          <span>📞 (088) 000-0000</span>
          <span className={styles.footerDot}>·</span>
          <span>✉️ cemetery@jasaan.gov.ph</span>
        </footer>
      </div>
    </div>
  );
}
