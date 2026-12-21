import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Feather } from '@expo/vector-icons';
import { themeColors, Theme } from '../../App';

interface ScreenProps {
  baseUrl: string;
  theme?: Theme;
  initialInquiry?: { plot: string; notes: string } | null;
}

interface BarangayOption {
  id: number;
  name: string;
}

interface PurokOption {
  id: number;
  barangayId: number;
  name: string;
}

interface StagedDocument {
  uri: string;
  name: string;
  mime: string;
  size?: number;
}

interface UploadedDocument {
  name: string;
  url: string;
  mime: string;
  size?: number;
}

function normalizePhilippineNumber(phone: string): string {
  let cleaned = phone.replace(/[\s\u00A0\-\u2013\u2014\(\)\.\,\/]/g, '').trim();
  if (cleaned.startsWith('0063')) {
    cleaned = cleaned.substring(4);
    return cleaned.startsWith('0') ? cleaned : `0${cleaned}`;
  }
  if (cleaned.startsWith('+63')) {
    cleaned = cleaned.substring(3);
    return cleaned.startsWith('0') ? cleaned : `0${cleaned}`;
  }
  if (cleaned.startsWith('630') && cleaned.length === 13) return cleaned.substring(2);
  if (cleaned.startsWith('63') && cleaned.length === 12) return `0${cleaned.substring(2)}`;
  if (cleaned.startsWith('9') && cleaned.length === 10) return `0${cleaned}`;
  return cleaned;
}

function isValidPhilippineNumber(phone: string): boolean {
  return /^09\d{9}$/.test(normalizePhilippineNumber(phone));
}

const STEP_LABELS = ['Personal Info', 'Inquiry Details', 'Review & Verify'] as const;

const RELATIONSHIPS = [
  'Spouse',
  'Child / Son / Daughter',
  'Parent',
  'Sibling',
  'Grandchild',
  'Other Relative',
  'Legal Representative',
];

const INQUIRY_CATEGORIES: Array<{
  icon: keyof typeof Feather.glyphMap;
  title: string;
  value: string;
  desc: string;
}> = [
  {
    icon: 'credit-card',
    title: 'Payment Inquiries',
    value: 'Payment Inquiries',
    desc: 'Rental fees, balances, and payment questions',
  },
  {
    icon: 'heart',
    title: 'Burial Service',
    value: 'Burial',
    desc: 'Burial or interment assistance',
  },
  {
    icon: 'file-text',
    title: 'Transfer Certificate',
    value: 'Certificate for Transfer',
    desc: 'Request certificate for transfer of remains',
  },
  {
    icon: 'message-circle',
    title: 'Other Inquiries',
    value: 'Other Inquiries',
    desc: 'General questions or plot concerns',
  },
];

const QUICK_FEEDBACK_OPTIONS = [
  'Fast & Easy',
  'Smooth Interface',
  'Clear Information',
  'Convenient Booking',
  'Great Experience',
];

const RATING_DESCRIPTIONS: Record<number, string> = {
  1: '1/5 · Needs Improvement',
  2: '2/5 · Fair Experience',
  3: '3/5 · Good System',
  4: '4/5 · Very Good & Helpful',
  5: '5/5 · Excellent & Fast!',
};

export default function Inquiries({ baseUrl, theme = 'light', initialInquiry }: ScreenProps) {
  const isDark = theme === 'dark';
  const colors = themeColors[theme];
  const { width: viewportWidth } = useWindowDimensions();
  const isWide = viewportWidth >= 680;
  const styles = getStyles(colors, isDark, isWide);
  const cleanBaseUrl = baseUrl.replace(/\/+$/, '');
  const scrollRef = useRef<ScrollView | null>(null);

  const [step, setStep] = useState(1);
  const totalSteps = 3;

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
    plot: initialInquiry?.plot ?? '',
    notes: initialInquiry?.notes ?? '',
  });

  // Dynamic Barangay & Purok options loaded strictly from PostgreSQL APIs
  const [barangays, setBarangays] = useState<BarangayOption[]>([]);
  const [loadingBarangays, setLoadingBarangays] = useState(true);
  const [barangayLoadError, setBarangayLoadError] = useState('');
  const [puroks, setPuroks] = useState<PurokOption[]>([]);
  const [loadingPuroks, setLoadingPuroks] = useState(false);
  const [purokLoadError, setPurokLoadError] = useState('');

  // Dropdown visibility
  const [showRelationDropdown, setShowRelationDropdown] = useState(false);
  const [showBarangayDropdown, setShowBarangayDropdown] = useState(false);
  const [showPurokDropdown, setShowPurokDropdown] = useState(false);

  // Validation & Submit
  const [errors, setErrors] = useState<Record<string, boolean | string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [refNum, setRefNum] = useState('');

  // Death Certificate states (matches web: staged in Step 2, uploaded upon Step 3 verification)
  const [deathCertMethod, setDeathCertMethod] = useState<'UPLOAD' | 'PHYSICAL' | ''>('');
  const [stagedFile, setStagedFile] = useState<StagedDocument | null>(null);
  const [uploadedFile, setUploadedFile] = useState<UploadedDocument | null>(null);
  const [physicalAgreed, setPhysicalAgreed] = useState(false);
  const [isUploadingFile, setIsUploadingFile] = useState(false);
  const [uploadError, setUploadError] = useState('');

  // Final Step (Step 3): Gmail / Email OTP Verification States
  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpMessage, setOtpMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);

  // Feedback states on completion screen
  const [feedbackRating, setFeedbackRating] = useState(5);
  const [feedbackComment, setFeedbackComment] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);

  const scrollToTop = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (!initialInquiry) return;
    setFormData((previous) => ({
      ...previous,
      reason: 'Other Inquiries',
      plot: initialInquiry.plot,
      notes: initialInquiry.notes,
    }));
  }, [initialInquiry]);

  // Load official Jasaan Barangays dynamically
  useEffect(() => {
    let active = true;
    const loadBarangays = async () => {
      setLoadingBarangays(true);
      setBarangayLoadError('');
      try {
        const response = await fetch(`${cleanBaseUrl}/api/locations/barangays`);
        const data = await response.json();
        if (!active) return;
        if (!response.ok || !data?.success || !Array.isArray(data.barangays)) {
          setBarangayLoadError(data?.error || 'Could not load Barangays.');
          return;
        }
        setBarangays(data.barangays);
      } catch {
        if (active) setBarangayLoadError('Could not load Barangays. Please try again.');
      } finally {
        if (active) setLoadingBarangays(false);
      }
    };
    void loadBarangays();
    return () => {
      active = false;
    };
  }, [cleanBaseUrl]);

  // Load Puroks belonging ONLY to selected Barangay
  useEffect(() => {
    const selectedBarangayId = Number(formData.barangayId);
    if (!Number.isInteger(selectedBarangayId) || selectedBarangayId <= 0) {
      setPuroks([]);
      setLoadingPuroks(false);
      setPurokLoadError('');
      return;
    }

    const controller = new AbortController();
    let active = true;
    const loadPuroks = async () => {
      setLoadingPuroks(true);
      setPurokLoadError('');
      try {
        const response = await fetch(
          `${cleanBaseUrl}/api/locations/puroks?barangayId=${selectedBarangayId}`,
          { signal: controller.signal }
        );
        const data = await response.json();
        if (!active) return;
        if (!response.ok || !data?.success || !Array.isArray(data.puroks)) {
          setPuroks([]);
          setPurokLoadError(data?.error || 'Could not load Puroks for this Barangay.');
          return;
        }
        setPuroks(data.puroks);
      } catch (error) {
        if (active && !(error instanceof Error && error.name === 'AbortError')) {
          setPuroks([]);
          setPurokLoadError('Could not load Puroks. Please choose the Barangay again.');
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
  }, [cleanBaseUrl, formData.barangayId]);

  const handleBarangayChange = (barangayId: string) => {
    const selectedBarangay = barangays.find((b) => String(b.id) === barangayId);
    setPuroks([]);
    setFormData((prev) => ({
      ...prev,
      barangayId,
      barangayName: selectedBarangay?.name ?? '',
      purokId: '',
      purokName: '',
      address: '',
    }));
    setErrors((prev) => ({ ...prev, barangayId: false, purokId: false }));
    setShowBarangayDropdown(false);
    setShowPurokDropdown(false);
  };

  const handlePurokChange = (purokId: string) => {
    const selectedPurok = puroks.find(
      (p) => String(p.id) === purokId && String(p.barangayId) === formData.barangayId
    );
    const barangayName =
      formData.barangayName ||
      barangays.find((b) => String(b.id) === formData.barangayId)?.name ||
      '';
    const address =
      selectedPurok && barangayName
        ? `${selectedPurok.name}, ${barangayName}, Jasaan, Misamis Oriental`
        : '';

    setFormData((prev) => ({
      ...prev,
      purokId: selectedPurok ? String(selectedPurok.id) : '',
      purokName: selectedPurok?.name ?? '',
      barangayName,
      address,
    }));
    setErrors((prev) => ({ ...prev, purokId: false }));
    setShowPurokDropdown(false);
  };

  const handleInputChange = (field: string, value: string | boolean) => {
    if (field === 'email') {
      if (isEmailVerified) {
        fetch(`${cleanBaseUrl}/api/email/session`, {
          method: 'DELETE',
          credentials: 'include',
        }).catch(() => {});
      }
      setIsEmailVerified(false);
      setOtpSent(false);
      setOtpCode('');
      setOtpMessage(null);
    }
    setFormData((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: false, emailNotVerified: false }));
    setSubmitError(null);
  };

  const uploadDocumentToServer = async (doc: StagedDocument) => {
    setIsUploadingFile(true);
    setUploadError('');
    try {
      const body = new FormData();
      body.append('file', {
        uri: doc.uri,
        name: doc.name,
        type: doc.mime || 'application/octet-stream',
      } as unknown as Blob);

      const response = await fetch(`${cleanBaseUrl}/api/inquiries/upload`, {
        method: 'POST',
        body,
        credentials: 'include',
      });
      const resultData = await response.json().catch(() => ({}));
      if (!response.ok || !resultData.success || !resultData.url) {
        const msg = resultData.message || 'Failed to upload the document.';
        setUploadError(msg);
        return { success: false as const, error: msg };
      }
      const nextUploaded: UploadedDocument = {
        name: resultData.fileName || doc.name,
        url: resultData.url,
        mime: resultData.mime || doc.mime,
        size: resultData.size || doc.size,
      };
      setUploadedFile(nextUploaded);
      setStagedFile(null);
      return { success: true as const, file: nextUploaded };
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Could not upload the selected document.';
      setUploadError(msg);
      return { success: false as const, error: msg };
    } finally {
      setIsUploadingFile(false);
    }
  };

  const handlePickDeathCertificate = async () => {
    setUploadError('');
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/jpeg', 'image/png'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled) return;
      const file = result.assets[0];
      if (!file) return;

      const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
      const allowedTypes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];
      const allowedExtensions = ['.pdf', '.jpg', '.jpeg', '.png'];
      if (
        !allowedTypes.includes((file.mimeType ?? '').toLowerCase()) &&
        !allowedExtensions.includes(extension)
      ) {
        setUploadError('Invalid format. Please choose a PDF, JPG, or PNG document.');
        return;
      }
      if (file.size && file.size > 15 * 1024 * 1024) {
        setUploadError('File exceeds the 15MB size limit.');
        return;
      }

      const picked: StagedDocument = {
        uri: file.uri,
        name: file.name,
        mime: file.mimeType || 'application/octet-stream',
        size: file.size,
      };

      // If email is already verified, upload right away; otherwise stage securely until Step 3 verification completes
      if (isEmailVerified) {
        const res = await uploadDocumentToServer(picked);
        if (res.success) {
          setDeathCertMethod('UPLOAD');
          setPhysicalAgreed(false);
          setErrors((prev) => ({ ...prev, deathCert: false }));
        }
        return;
      }

      setStagedFile(picked);
      setUploadedFile({
        name: picked.name,
        url: '',
        mime: picked.mime,
        size: picked.size,
      });
      setDeathCertMethod('UPLOAD');
      setPhysicalAgreed(false);
      setErrors((prev) => ({ ...prev, deathCert: false }));
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Could not select the document.');
    }
  };

  const handleRemoveFile = () => {
    setStagedFile(null);
    setUploadedFile(null);
    setUploadError('');
  };

  const handleSelectPhysical = (checked: boolean) => {
    setPhysicalAgreed(checked);
    if (checked) {
      setDeathCertMethod('PHYSICAL');
      setStagedFile(null);
      setUploadedFile(null);
      setUploadError('');
      setErrors((prev) => ({ ...prev, deathCert: false }));
    } else {
      setDeathCertMethod('');
    }
  };

  // --- Step 3: Gmail / Email OTP Handlers ---
  const handleSendOtp = async () => {
    const email = formData.email.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setErrors((prev) => ({ ...prev, email: true }));
      setOtpMessage({ text: 'Please enter a valid email address first.', type: 'error' });
      return;
    }

    setIsSendingOtp(true);
    setOtpMessage({ text: 'Sending 6-digit verification code to your Gmail…', type: 'info' });

    try {
      const applicantName = `${formData.firstName} ${formData.lastName}`.trim() || undefined;
      const res = await fetch(`${cleanBaseUrl}/api/email/send-verification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, name: applicantName }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.success) {
        setOtpSent(true);
        setResendCooldown(45);
        setOtpMessage({
          text:
            data.message ||
            `A 6-digit verification code has been sent to ${email}. Check your inbox and spam folder.`,
          type: 'success',
        });
      } else {
        setOtpMessage({
          text: data.message || 'Failed to send verification code. Please check your email.',
          type: 'error',
        });
      }
    } catch (err: any) {
      setOtpMessage({
        text: err?.message || 'Error communicating with verification service.',
        type: 'error',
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
      const res = await fetch(`${cleanBaseUrl}/api/email/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, code: cleanCode }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.success) {
        setIsEmailVerified(true);
        setOtpSent(false);
        setOtpCode('');
        setOtpMessage({
          text: 'Email verified securely via 6-digit Gmail OTP! You can now submit your inquiry.',
          type: 'success',
        });
        setErrors((prev) => ({ ...prev, email: false, emailNotVerified: false }));
      } else {
        setOtpMessage({
          text: data.message || 'Incorrect verification code. Please try again.',
          type: 'error',
        });
      }
    } catch (err: any) {
      setOtpMessage({
        text: err?.message || 'Error verifying code. Please try again.',
        type: 'error',
      });
    } finally {
      setIsVerifyingOtp(false);
    }
  };

  const handleChangeEmail = () => {
    fetch(`${cleanBaseUrl}/api/email/session`, {
      method: 'DELETE',
      credentials: 'include',
    }).catch(() => {});
    setIsEmailVerified(false);
    setOtpSent(false);
    setOtpCode('');
    setOtpMessage(null);
  };

  const openGmailInbox = () => {
    const clean = formData.email.trim();
    const searchContinue = 'https://mail.google.com/mail/u/0/#search/Jasaan+Cemetery+Verification';
    const url = clean
      ? `https://accounts.google.com/AccountChooser?service=mail&Email=${encodeURIComponent(clean)}&continue=${encodeURIComponent(searchContinue)}`
      : `https://accounts.google.com/AccountChooser?service=mail&continue=${encodeURIComponent(searchContinue)}`;
    Linking.openURL(url).catch(() => {});
  };

  // --- Step Validation (Matches Web Exactly) ---
  const validateStep1 = () => {
    const newErrors: Record<string, boolean | string> = {};
    if (formData.firstName.trim().length < 2) newErrors.firstName = true;
    if (formData.lastName.trim().length < 2) newErrors.lastName = true;
    if (!isValidPhilippineNumber(formData.phone.trim())) newErrors.phone = true;
    if (!formData.relation) newErrors.relation = true;
    if (!formData.barangayId) newErrors.barangayId = 'Please select your Barangay.';
    const purokMatches =
      Boolean(formData.purokId) &&
      (puroks.length === 0 ||
        puroks.some(
          (p) =>
            String(p.id) === String(formData.purokId) &&
            String(p.barangayId) === String(formData.barangayId)
        ));
    if (!formData.purokId || !purokMatches) newErrors.purokId = 'Please select your Purok.';
    if (!formData.smsInfo) newErrors.smsInfo = true;

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const validateStep2 = () => {
    const newErrors: Record<string, boolean | string> = {};
    if (!formData.reason) newErrors.reason = true;
    if (!deathCertMethod) {
      newErrors.deathCert =
        'Please select a Death Certificate option: Upload a copy or bring physical document.';
    } else if (deathCertMethod === 'UPLOAD' && !uploadedFile?.url && !stagedFile) {
      newErrors.deathCert =
        'Please upload a scanned copy or clear photo of the Death Certificate (PDF, JPG, PNG).';
    } else if (deathCertMethod === 'PHYSICAL' && !physicalAgreed) {
      newErrors.deathCert =
        'Please confirm that you will personally bring the Death Certificate to the Cemetery Office.';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const goToStep2 = () => {
    if (validateStep1()) {
      setStep(2);
      scrollToTop();
    }
  };

  const goToStep3 = () => {
    if (validateStep2()) {
      setStep(3);
      scrollToTop();
    }
  };

  const handleStepClick = (targetStep: number) => {
    if (targetStep === step) return;
    if (targetStep < step) {
      setStep(targetStep);
      scrollToTop();
    } else if (targetStep === 2 && step === 1) {
      goToStep2();
    } else if (targetStep === 3 && step === 2) {
      goToStep3();
    }
  };

  const handleFinalSubmit = async () => {
    setSubmitError(null);

    if (!validateStep1()) {
      setSubmitError(
        'Please complete your personal details and Home Address (Barangay & Purok) in Step 1 before submitting.'
      );
      setStep(1);
      scrollToTop();
      return;
    }

    if (!validateStep2()) {
      setSubmitError(
        'Please complete your inquiry category and Death Certificate option in Step 2 before submitting.'
      );
      setStep(2);
      scrollToTop();
      return;
    }

    if (!isEmailVerified || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
      setErrors((prev) => ({ ...prev, emailNotVerified: true }));
      setSubmitError(
        'Please verify your Gmail address below using the 6-digit OTP code before submitting.'
      );
      return;
    }

    setIsSubmitting(true);
    const ref = 'APP-' + Date.now().toString().slice(-6);

    try {
      // Upload staged Death Certificate now that verified email session cookie is active
      let finalCert = uploadedFile;
      if (deathCertMethod === 'UPLOAD' && !finalCert?.url) {
        if (!stagedFile) {
          setIsSubmitting(false);
          setSubmitError('Please re-attach your Death Certificate document in Step 2.');
          setStep(2);
          return;
        }
        const uploadRes = await uploadDocumentToServer(stagedFile);
        if (!uploadRes.success) {
          setIsSubmitting(false);
          setSubmitError(uploadRes.error || 'Could not upload your Death Certificate. Please try again.');
          return;
        }
        finalCert = uploadRes.file;
      }

      const resolvedBarangayName =
        formData.barangayName ||
        barangays.find((b) => String(b.id) === String(formData.barangayId))?.name ||
        '';
      const resolvedPurokName =
        formData.purokName ||
        puroks.find((p) => String(p.id) === String(formData.purokId))?.name ||
        '';
      const resolvedAddress =
        resolvedPurokName && resolvedBarangayName
          ? `${resolvedPurokName}, ${resolvedBarangayName}, Jasaan, Misamis Oriental`
          : formData.address.trim();

      const response = await fetch(`${cleanBaseUrl}/api/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          APP_ID: ref,
          FAMILY_NAME: `${formData.firstName.trim()} ${formData.lastName.trim()}`,
          email: formData.email.trim(),
          CONTACT: normalizePhilippineNumber(formData.phone.trim()) || formData.phone.trim(),
          relationship: formData.relation,
          barangayId: Number(formData.barangayId),
          purokId: Number(formData.purokId),
          address: resolvedAddress,
          reason: formData.reason,
          DECEASED: formData.deceased.trim(),
          REQUESTED_PLOT: formData.plot.trim(),
          notes: formData.notes.trim(),
          deathCertificateMethod: deathCertMethod,
          deathCertificateUrl: deathCertMethod === 'UPLOAD' ? finalCert?.url : undefined,
          deathCertificateFileName: deathCertMethod === 'UPLOAD' ? finalCert?.name : undefined,
          deathCertificateMime: deathCertMethod === 'UPLOAD' ? finalCert?.mime : undefined,
        }),
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) {
        setSubmitError(result.message || 'Failed to submit inquiry. Please verify your details.');
        setIsSubmitting(false);
        return;
      }

      setRefNum(ref);
      setIsSuccess(true);
      scrollToTop();
    } catch (e: any) {
      setSubmitError(e?.message || 'A network error occurred while submitting. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleFeedbackTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleFeedbackSubmit = async () => {
    if (feedbackRating === 0) return;
    setIsSubmittingFeedback(true);
    const userName =
      `${formData.firstName.trim()} ${formData.lastName.trim()}`.trim() || 'Citizen User';
    const tagText = selectedTags.length > 0 ? `[${selectedTags.join(', ')}] ` : '';
    const fullComment = `${tagText}${feedbackComment}`.trim() || 'Great service experience!';

    try {
      await fetch(`${cleanBaseUrl}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userName,
          rating: feedbackRating,
          comment: fullComment,
        }),
      });
    } catch {
      // Non-fatal
    } finally {
      setIsSubmittingFeedback(false);
      setFeedbackSubmitted(true);
    }
  };

  const resetForm = () => {
    setFormData({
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
      notes: '',
    });
    setFeedbackRating(5);
    setFeedbackComment('');
    setSelectedTags([]);
    setFeedbackSubmitted(false);
    setIsEmailVerified(false);
    setOtpSent(false);
    setOtpCode('');
    setOtpMessage(null);
    setResendCooldown(0);
    setDeathCertMethod('');
    setStagedFile(null);
    setUploadedFile(null);
    setPhysicalAgreed(false);
    setUploadError('');
    setErrors({});
    setSubmitError(null);
    setStep(1);
    setIsSuccess(false);
    scrollToTop();
  };

  const normalizedPhone = normalizePhilippineNumber(formData.phone);
  const phoneLooksValid = formData.phone.trim().length > 0 && isValidPhilippineNumber(formData.phone);
  const pct = (step / totalSteps) * 100;

  /* =====================================================================
     SUCCESS SCREEN (Matches Web Inquiry Confirmation + Rating Card)
     ===================================================================== */
  if (isSuccess) {
    return (
      <ScrollView
        ref={scrollRef}
        style={[styles.container, { backgroundColor: colors.appBg }]}
        contentContainerStyle={styles.scrollContent}
      >
        <View style={styles.successCard}>
          <View style={styles.successRing}>
            <Feather name="check" size={28} color={isDark ? '#D4AE72' : '#14532D'} />
          </View>
          <Text style={styles.successTitle}>INQUIRY SUBMITTED</Text>
          <Text style={styles.successSub}>YOUR REQUEST HAS BEEN RECEIVED</Text>

          <View style={styles.waitingMessage}>
            <Text style={styles.waitingHighlight}>Please wait for admin confirmation</Text>
            <Text style={styles.waitingDesc}>
              A confirmation receipt has been sent to your verified email:{' '}
              <Text style={{ fontWeight: '700', color: colors.text }}>{formData.email}</Text>.
            </Text>
          </View>

          <View style={styles.successRefPill}>
            <Text style={styles.successRefText}>{refNum}</Text>
          </View>

          <View style={styles.successDetails}>
            <View style={styles.successDetRow}>
              <Text style={styles.successDetKey}>NAME</Text>
              <Text style={styles.successDetVal}>
                {formData.firstName} {formData.lastName}
              </Text>
            </View>
            <View style={styles.successDetRow}>
              <Text style={styles.successDetKey}>HOME ADDRESS</Text>
              <Text style={styles.successDetVal}>
                {formData.address ||
                  `${formData.purokName}, ${formData.barangayName}, Jasaan, Misamis Oriental`}
              </Text>
            </View>
            <View style={styles.successDetRow}>
              <Text style={styles.successDetKey}>EMAIL</Text>
              <Text style={styles.successDetVal}>{formData.email} (✓ Verified)</Text>
            </View>
            <View style={styles.successDetRow}>
              <Text style={styles.successDetKey}>CATEGORY</Text>
              <Text style={styles.successDetVal}>{formData.reason}</Text>
            </View>
            <View style={styles.successDetRow}>
              <Text style={styles.successDetKey}>DEATH CERTIFICATE</Text>
              <Text style={styles.successDetVal}>
                {deathCertMethod === 'UPLOAD'
                  ? `Uploaded (${uploadedFile?.name || 'File attached'}) · Pending Verification`
                  : 'Physical Submission · Present at Cemetery Office'}
              </Text>
            </View>
            <View style={[styles.successDetRow, { borderBottomWidth: 0 }]}>
              <Text style={styles.successDetKey}>STATUS</Text>
              <Text style={[styles.successDetVal, styles.statusPendingText]}>
                PENDING · Awaiting Admin Confirmation
              </Text>
            </View>
          </View>

          {/* Rate Your Experience Card */}
          <View style={styles.feedbackCard}>
            {feedbackSubmitted ? (
              <View style={styles.feedbackSubmittedBox}>
                <Text style={styles.feedbackStarsDisplay}>
                  {'★'.repeat(feedbackRating)}
                  {'☆'.repeat(5 - feedbackRating)}
                </Text>
                <Text style={styles.feedbackCardTitle}>Thank You for Your Feedback!</Text>
                <Text style={styles.feedbackCardSub}>
                  You rated our inquiry system {feedbackRating}/5 stars. Your review helps us improve
                  cemetery online services.
                </Text>
              </View>
            ) : (
              <View>
                <Text style={styles.feedbackCardTitle}>Rate Your Experience</Text>
                <Text style={styles.feedbackCardSub}>
                  How did the inquiry filing system work for you today?
                </Text>

                <View style={styles.feedbackStarsRow}>
                  {[1, 2, 3, 4, 5].map((star) => (
                    <TouchableOpacity
                      key={star}
                      style={styles.feedbackStarBtn}
                      onPress={() => setFeedbackRating(star)}
                      accessibilityLabel={`${star} star${star > 1 ? 's' : ''}`}
                    >
                      <Text
                        style={[
                          styles.feedbackStarText,
                          feedbackRating >= star && styles.feedbackStarActive,
                        ]}
                      >
                        ★
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={styles.ratingDescText}>
                  {RATING_DESCRIPTIONS[feedbackRating] || 'Select your rating'}
                </Text>

                <View style={styles.feedbackTagsRow}>
                  {QUICK_FEEDBACK_OPTIONS.map((tag) => {
                    const selected = selectedTags.includes(tag);
                    return (
                      <TouchableOpacity
                        key={tag}
                        style={[styles.feedbackTag, selected && styles.feedbackTagSelected]}
                        onPress={() => toggleFeedbackTag(tag)}
                      >
                        <Text
                          style={[
                            styles.feedbackTagText,
                            selected && styles.feedbackTagTextSelected,
                          ]}
                        >
                          {selected ? '✓ ' : ''}
                          {tag}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <TextInput
                  style={styles.feedbackInput}
                  placeholder="Tell us what you liked or how we can improve (optional)…"
                  placeholderTextColor={colors.boneDim}
                  value={feedbackComment}
                  onChangeText={setFeedbackComment}
                  multiline
                  maxLength={500}
                />

                <TouchableOpacity
                  style={styles.btnSubmitFeedback}
                  onPress={handleFeedbackSubmit}
                  disabled={isSubmittingFeedback}
                >
                  <Text style={styles.btnSubmitFeedbackText}>
                    {isSubmittingFeedback ? 'Submitting…' : 'Submit Feedback'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          <Text style={styles.successInfo}>
            A confirmation will be sent to your email and mobile number. The cemetery office will
            review your request within 1–2 business days.
          </Text>

          <TouchableOpacity style={styles.btnReturnForm} onPress={resetForm} activeOpacity={0.82}>
            <Feather name="rotate-ccw" size={14} color={isDark ? '#D4AE72' : '#14532D'} />
            <Text style={styles.btnReturnFormText}>Submit Another Inquiry</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  /* =====================================================================
     MAIN 3-STEP INQUIRY WORKSPACE (Matches Web Layout)
     ===================================================================== */
  return (
    <ScrollView
      ref={scrollRef}
      style={[styles.container, { backgroundColor: colors.appBg }]}
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.pageShell}>
        {/* ── Unified Header + Interactive 3-Step Strip ── */}
        <View style={styles.topCommandBar}>
          <View style={styles.heroLeft}>
            <Text style={styles.heroEyebrow}>JASAAN MUNICIPAL CEMETERY OFFICE</Text>
            <Text style={styles.heroTitle}>
              Submit a Cemetery <Text style={styles.heroTitleAccent}>Inquiry</Text>
            </Text>
            <Text style={styles.heroDesc}>
              Complete the 3-step form below. Automatic SMS and Email updates are sent once approved.
            </Text>
          </View>

          {/* 3-Step Interactive Pill Strip */}
          <View style={styles.stepperTrack}>
            {STEP_LABELS.map((label, idx) => {
              const sNum = idx + 1;
              const isDone = sNum < step;
              const isCurrent = sNum === step;
              const isClickable = sNum < step;
              return (
                <TouchableOpacity
                  key={label}
                  style={[
                    styles.stepperPill,
                    isCurrent && styles.stepperPillActive,
                    isDone && styles.stepperPillDone,
                  ]}
                  onPress={() => handleStepClick(sNum)}
                  disabled={!isClickable && !isCurrent}
                  activeOpacity={0.8}
                >
                  <View
                    style={[
                      styles.stepperBadge,
                      isCurrent && styles.stepperBadgeActive,
                      isDone && styles.stepperBadgeDone,
                    ]}
                  >
                    <Text
                      style={[
                        styles.stepperBadgeText,
                        (isCurrent || isDone) && styles.stepperBadgeTextActive,
                      ]}
                    >
                      {isDone ? '✓' : sNum}
                    </Text>
                  </View>
                  <View style={styles.stepperInfo}>
                    <Text style={styles.stepperStepMeta}>Step {sNum}</Text>
                    <Text
                      style={[
                        styles.stepperTitle,
                        isCurrent && styles.stepperTitleActive,
                      ]}
                      numberOfLines={1}
                    >
                      {label}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${pct}%` }]} />
          </View>
        </View>

        {/* ============================================================
            STEP 1: PERSONAL & CONTACT INFORMATION
           ============================================================ */}
        {step === 1 && (
          <View style={styles.formCard}>
            <View style={styles.cardHeader}>
              <View style={styles.cardStepBadge}>
                <Text style={styles.cardStepBadgeText}>STEP 1 OF 3</Text>
              </View>
              <Text style={styles.sectionHeading}>Personal &amp; Contact Information</Text>
              <Text style={styles.sectionSubheading}>
                Provide your personal details and mobile number so we can send automatic approval
                alerts. You&apos;ll verify your Gmail at the final step.
              </Text>
            </View>

            {/* First & Last Name */}
            <View style={styles.formRow2}>
              <View style={styles.formGroupHalf}>
                <Text style={styles.formLabel}>
                  First Name <Text style={styles.req}>*</Text>
                </Text>
                <TextInput
                  style={[styles.formInput, errors.firstName ? styles.formInputErr : null]}
                  placeholder="e.g. Juan"
                  placeholderTextColor={colors.boneDim}
                  autoCapitalize="words"
                  value={formData.firstName}
                  onChangeText={(v) => handleInputChange('firstName', v)}
                />
                {errors.firstName ? (
                  <Text style={styles.errMsg}>Please enter your first name.</Text>
                ) : null}
              </View>

              <View style={styles.formGroupHalf}>
                <Text style={styles.formLabel}>
                  Last Name <Text style={styles.req}>*</Text>
                </Text>
                <TextInput
                  style={[styles.formInput, errors.lastName ? styles.formInputErr : null]}
                  placeholder="e.g. Dela Cruz"
                  placeholderTextColor={colors.boneDim}
                  autoCapitalize="words"
                  value={formData.lastName}
                  onChangeText={(v) => handleInputChange('lastName', v)}
                />
                {errors.lastName ? (
                  <Text style={styles.errMsg}>Please enter your last name.</Text>
                ) : null}
              </View>
            </View>

            {/* Mobile Number & Relationship */}
            <View style={styles.formRow2}>
              <View style={styles.formGroupHalf}>
                <Text style={styles.formLabel}>
                  Mobile Number (SMS) <Text style={styles.req}>*</Text>
                </Text>
                <TextInput
                  style={[styles.formInput, errors.phone ? styles.formInputErr : null]}
                  placeholder="0917 123 4567"
                  placeholderTextColor={colors.boneDim}
                  keyboardType="phone-pad"
                  value={formData.phone}
                  onChangeText={(v) => handleInputChange('phone', v)}
                />
                {errors.phone ? (
                  <Text style={styles.errMsg}>
                    Enter a valid 11-digit PH mobile number (e.g. 0917 123 4567).
                  </Text>
                ) : phoneLooksValid ? (
                  <Text style={styles.validHint}>
                    ✓ Valid PH mobile ({normalizedPhone}) · Approval SMS ready
                  </Text>
                ) : (
                  <Text style={styles.formHint}>Format: 09XX XXX XXXX or +639XX XXX XXXX</Text>
                )}
              </View>

              <View style={styles.formGroupHalf}>
                <Text style={styles.formLabel}>
                  Relationship to Deceased <Text style={styles.req}>*</Text>
                </Text>
                <TouchableOpacity
                  style={[styles.dropdownTrigger, errors.relation ? styles.formInputErr : null]}
                  onPress={() => {
                    setShowRelationDropdown((v) => !v);
                    setShowBarangayDropdown(false);
                    setShowPurokDropdown(false);
                  }}
                  activeOpacity={0.75}
                >
                  <Text
                    style={[
                      styles.dropdownTriggerText,
                      !formData.relation && { color: colors.boneDim },
                    ]}
                    numberOfLines={1}
                  >
                    {formData.relation || 'Select relationship…'}
                  </Text>
                  <Feather
                    name={showRelationDropdown ? 'chevron-up' : 'chevron-down'}
                    size={16}
                    color={colors.textMuted}
                  />
                </TouchableOpacity>
                {showRelationDropdown && (
                  <View style={styles.dropdownContainer}>
                    <ScrollView nestedScrollEnabled style={{ maxHeight: 190 }}>
                      {RELATIONSHIPS.map((rel) => (
                        <TouchableOpacity
                          key={rel}
                          style={[
                            styles.dropdownItem,
                            formData.relation === rel && styles.dropdownItemSelected,
                          ]}
                          onPress={() => {
                            handleInputChange('relation', rel);
                            setShowRelationDropdown(false);
                          }}
                        >
                          <Text style={styles.dropdownItemText}>{rel}</Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                )}
                {errors.relation ? (
                  <Text style={styles.errMsg}>Please select your relationship.</Text>
                ) : null}
              </View>
            </View>

            {/* Home Address — Dynamic Barangay & Purok Dependent Dropdowns */}
            <View style={styles.formGroup}>
              <Text style={styles.sectionSubLabel}>HOME ADDRESS</Text>
              <View style={styles.formRow2}>
                <View style={styles.formGroupHalf}>
                  <Text style={styles.formLabel}>
                    Barangay <Text style={styles.req}>*</Text>
                  </Text>
                  <TouchableOpacity
                    style={[
                      styles.dropdownTrigger,
                      errors.barangayId ? styles.formInputErr : null,
                      loadingBarangays && styles.disabledControl,
                    ]}
                    onPress={() => {
                      setShowBarangayDropdown((v) => !v);
                      setShowPurokDropdown(false);
                      setShowRelationDropdown(false);
                    }}
                    disabled={loadingBarangays || barangays.length === 0}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.dropdownTriggerText,
                        !formData.barangayName && { color: colors.boneDim },
                      ]}
                      numberOfLines={1}
                    >
                      {loadingBarangays
                        ? 'Loading Barangays…'
                        : formData.barangayName || 'Select your Barangay'}
                    </Text>
                    <Feather
                      name={showBarangayDropdown ? 'chevron-up' : 'chevron-down'}
                      size={16}
                      color={colors.textMuted}
                    />
                  </TouchableOpacity>

                  {showBarangayDropdown && (
                    <View style={styles.dropdownContainer}>
                      <ScrollView nestedScrollEnabled style={{ maxHeight: 200 }}>
                        {barangays.map((b) => (
                          <TouchableOpacity
                            key={b.id}
                            style={[
                              styles.dropdownItem,
                              String(b.id) === formData.barangayId && styles.dropdownItemSelected,
                            ]}
                            onPress={() => handleBarangayChange(String(b.id))}
                          >
                            <Text style={styles.dropdownItemText}>{b.name}</Text>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    </View>
                  )}
                  {errors.barangayId ? (
                    <Text style={styles.errMsg}>
                      {typeof errors.barangayId === 'string'
                        ? errors.barangayId
                        : 'Please select your Barangay.'}
                    </Text>
                  ) : null}
                  {barangayLoadError ? <Text style={styles.errMsg}>{barangayLoadError}</Text> : null}
                </View>

                <View style={styles.formGroupHalf}>
                  <Text style={styles.formLabel}>
                    Purok <Text style={styles.req}>*</Text>
                  </Text>
                  <TouchableOpacity
                    style={[
                      styles.dropdownTrigger,
                      errors.purokId ? styles.formInputErr : null,
                      (!formData.barangayId || loadingPuroks) && styles.disabledControl,
                    ]}
                    onPress={() => {
                      setShowPurokDropdown((v) => !v);
                      setShowBarangayDropdown(false);
                      setShowRelationDropdown(false);
                    }}
                    disabled={!formData.barangayId || loadingPuroks || puroks.length === 0}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.dropdownTriggerText,
                        !formData.purokName && { color: colors.boneDim },
                      ]}
                      numberOfLines={1}
                    >
                      {!formData.barangayId
                        ? 'Select your Purok'
                        : loadingPuroks
                          ? 'Loading Puroks…'
                          : formData.purokName || 'Select your Purok'}
                    </Text>
                    <Feather
                      name={showPurokDropdown ? 'chevron-up' : 'chevron-down'}
                      size={16}
                      color={colors.textMuted}
                    />
                  </TouchableOpacity>

                  {showPurokDropdown && (
                    <View style={styles.dropdownContainer}>
                      <ScrollView nestedScrollEnabled style={{ maxHeight: 200 }}>
                        {puroks.map((p) => (
                          <TouchableOpacity
                            key={p.id}
                            style={[
                              styles.dropdownItem,
                              String(p.id) === formData.purokId && styles.dropdownItemSelected,
                            ]}
                            onPress={() => handlePurokChange(String(p.id))}
                          >
                            <Text style={styles.dropdownItemText}>{p.name}</Text>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    </View>
                  )}
                  {errors.purokId ? (
                    <Text style={styles.errMsg}>
                      {typeof errors.purokId === 'string'
                        ? errors.purokId
                        : 'Please select your Purok.'}
                    </Text>
                  ) : null}
                  {purokLoadError ? <Text style={styles.errMsg}>{purokLoadError}</Text> : null}
                </View>
              </View>

              {formData.barangayName && formData.purokName ? (
                <Text style={styles.validHint}>
                  ✓ {formData.purokName}, {formData.barangayName}, Jasaan, Misamis Oriental
                </Text>
              ) : null}
            </View>

            {/* SMS & Email Notification Consent */}
            <TouchableOpacity
              style={[styles.consentBox, errors.smsInfo ? styles.consentBoxErr : null]}
              onPress={() => handleInputChange('smsInfo', !formData.smsInfo)}
              activeOpacity={0.78}
            >
              <View style={[styles.checkbox, formData.smsInfo && styles.checkboxChecked]}>
                {formData.smsInfo && <Feather name="check" size={12} color="#FFFFFF" />}
              </View>
              <Text style={styles.consentText}>
                I agree to receive automatic SMS and Email notifications regarding my inquiry
                approval and status updates. <Text style={styles.req}>*</Text>
              </Text>
            </TouchableOpacity>
            {errors.smsInfo ? (
              <Text style={styles.errMsg}>
                Please check this box so we can notify you via SMS and Email.
              </Text>
            ) : null}

            {/* Step 1 Footer */}
            <View style={styles.cardFooterNavSingle}>
              <TouchableOpacity
                style={styles.btnPrimary}
                onPress={goToStep2}
                activeOpacity={0.85}
              >
                <Text style={styles.btnPrimaryText}>Continue to Inquiry Details</Text>
                <Feather name="arrow-right" size={16} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* ============================================================
            STEP 2: INQUIRY PURPOSE & DOCUMENT
           ============================================================ */}
        {step === 2 && (
          <View style={styles.formCard}>
            <View style={styles.cardHeader}>
              <View style={styles.cardStepBadge}>
                <Text style={styles.cardStepBadgeText}>STEP 2 OF 3</Text>
              </View>
              <Text style={styles.sectionHeading}>Inquiry Purpose &amp; Document</Text>
              <Text style={styles.sectionSubheading}>
                Select your inquiry category, specify the deceased/plot, and attach or schedule your
                Death Certificate.
              </Text>
            </View>

            {/* Inquiry Category 4-Card Grid */}
            <View style={styles.formGroup}>
              <Text style={styles.formLabel}>
                Inquiry Category <Text style={styles.req}>*</Text>
              </Text>
              <View style={styles.reasonGrid}>
                {INQUIRY_CATEGORIES.map((cat) => {
                  const selected = formData.reason === cat.value;
                  return (
                    <TouchableOpacity
                      key={cat.value}
                      style={[styles.reasonCard, selected && styles.reasonCardSelected]}
                      onPress={() => handleInputChange('reason', cat.value)}
                      activeOpacity={0.8}
                    >
                      <View
                        style={[
                          styles.reasonIconBox,
                          selected && styles.reasonIconBoxSelected,
                        ]}
                      >
                        <Feather
                          name={cat.icon}
                          size={18}
                          color={selected ? '#FFFFFF' : isDark ? '#D4AE72' : '#14532D'}
                        />
                      </View>
                      <View style={styles.reasonBody}>
                        <Text
                          style={[
                            styles.reasonTitle,
                            selected && styles.reasonTitleSelected,
                          ]}
                        >
                          {cat.title}
                        </Text>
                        <Text style={styles.reasonDesc}>{cat.desc}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {errors.reason ? (
                <Text style={styles.errMsg}>Please select an inquiry category above.</Text>
              ) : null}
            </View>

            {/* Name of Deceased + Plot / Section */}
            <View style={styles.formRow2}>
              <View style={styles.formGroupHalf}>
                <Text style={styles.formLabel}>Name of Deceased</Text>
                <TextInput
                  style={styles.formInput}
                  placeholder="Full name of deceased"
                  placeholderTextColor={colors.boneDim}
                  autoCapitalize="words"
                  value={formData.deceased}
                  onChangeText={(v) => handleInputChange('deceased', v)}
                />
              </View>

              <View style={styles.formGroupHalf}>
                <Text style={styles.formLabel}>
                  Plot / Section <Text style={styles.optionalTag}>(If known)</Text>
                </Text>
                <TextInput
                  style={styles.formInput}
                  placeholder="e.g. Section A · A-12"
                  placeholderTextColor={colors.boneDim}
                  value={formData.plot}
                  onChangeText={(v) => handleInputChange('plot', v)}
                />
              </View>
            </View>

            {/* Required Document: Death Certificate */}
            <View style={styles.docSection}>
              <Text style={styles.docSectionTitle}>
                Required Document: Death Certificate <Text style={styles.req}>*</Text>
              </Text>
              <Text style={styles.docSectionDesc}>
                Upload a clear photo or PDF from your device, or choose to bring the original copy
                to the Cemetery Office.
              </Text>

              <View style={styles.docOptionsGrid}>
                <TouchableOpacity
                  style={[
                    styles.docOptionCard,
                    deathCertMethod === 'UPLOAD' && styles.docOptionCardSelected,
                  ]}
                  onPress={() => {
                    setDeathCertMethod('UPLOAD');
                    setPhysicalAgreed(false);
                    setErrors((prev) => ({ ...prev, deathCert: false }));
                  }}
                  activeOpacity={0.8}
                >
                  {deathCertMethod === 'UPLOAD' && (
                    <View style={styles.docSelectedCheck}>
                      <Feather name="check" size={11} color="#FFFFFF" />
                    </View>
                  )}
                  <View style={styles.docOptionHeader}>
                    <Feather name="upload" size={16} color={isDark ? '#D4AE72' : '#14532D'} />
                    <Text style={styles.docOptionTitle}>Upload Photo / PDF</Text>
                  </View>
                  <Text style={styles.docOptionDesc}>
                    Choose a PDF, JPG, or PNG copy from your device.
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.docOptionCard,
                    deathCertMethod === 'PHYSICAL' && styles.docOptionCardSelected,
                  ]}
                  onPress={() => handleSelectPhysical(true)}
                  activeOpacity={0.8}
                >
                  {deathCertMethod === 'PHYSICAL' && (
                    <View style={styles.docSelectedCheck}>
                      <Feather name="check" size={11} color="#FFFFFF" />
                    </View>
                  )}
                  <View style={styles.docOptionHeader}>
                    <Feather name="briefcase" size={16} color={isDark ? '#D4AE72' : '#14532D'} />
                    <Text style={styles.docOptionTitle}>Bring Physical Copy</Text>
                  </View>
                  <Text style={styles.docOptionDesc}>
                    Present the document in person at the Cemetery Office.
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Upload Zone / Attached File Card */}
              {deathCertMethod === 'UPLOAD' && (
                <View style={{ marginTop: 12 }}>
                  {!uploadedFile ? (
                    <TouchableOpacity
                      style={styles.uploadDropzone}
                      onPress={() => void handlePickDeathCertificate()}
                      disabled={isUploadingFile}
                      activeOpacity={0.8}
                    >
                      {isUploadingFile ? (
                        <ActivityIndicator size="small" color={isDark ? '#D4AE72' : '#14532D'} />
                      ) : (
                        <Feather
                          name="camera"
                          size={22}
                          color={isDark ? '#D4AE72' : '#14532D'}
                        />
                      )}
                      <Text style={styles.uploadPrompt}>
                        {isUploadingFile
                          ? 'Uploading document…'
                          : 'Tap to Choose PDF, JPG, or PNG'}
                      </Text>
                      <Text style={styles.uploadFormats}>PDF, JPG, or PNG · Max size 15MB</Text>
                    </TouchableOpacity>
                  ) : (
                    <View style={styles.uploadedFileCard}>
                      <View style={styles.uploadedFileLeft}>
                        <View style={styles.fileIconBadge}>
                          <Feather name="file" size={16} color={isDark ? '#D4AE72' : '#14532D'} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={styles.uploadedFileName} numberOfLines={1}>
                            {uploadedFile.name}
                          </Text>
                          <Text style={styles.uploadedFileMeta}>
                            ✓ Ready to submit
                            {uploadedFile.size
                              ? ` · ${(uploadedFile.size / 1024 / 1024).toFixed(2)} MB`
                              : ''}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.uploadedFileActions}>
                        <TouchableOpacity
                          style={styles.btnReplaceFile}
                          onPress={() => void handlePickDeathCertificate()}
                        >
                          <Text style={styles.btnReplaceFileText}>Replace</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.btnRemoveFile}
                          onPress={handleRemoveFile}
                        >
                          <Text style={styles.btnRemoveFileText}>Remove</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {uploadError ? <Text style={styles.errMsg}>{uploadError}</Text> : null}
                </View>
              )}

              {/* Physical Submission Notice */}
              {deathCertMethod === 'PHYSICAL' && (
                <View style={styles.physicalNoticeCard}>
                  <TouchableOpacity
                    style={styles.physicalCheckboxRow}
                    onPress={() => handleSelectPhysical(!physicalAgreed)}
                    activeOpacity={0.8}
                  >
                    <View style={[styles.checkbox, physicalAgreed && styles.checkboxChecked]}>
                      {physicalAgreed && <Feather name="check" size={12} color="#FFFFFF" />}
                    </View>
                    <Text style={styles.physicalCheckboxText}>
                      I will personally bring the Death Certificate to the Cemetery Office.
                    </Text>
                  </TouchableOpacity>
                  <Text style={styles.physicalNoticeInfo}>
                    Notice: Bring the original or certified true copy to the Jasaan Cemetery Office
                    (Municipal Hall, MEEDO Office) Mon–Fri, 8:00 AM – 5:00 PM.
                  </Text>
                </View>
              )}

              {errors.deathCert ? (
                <Text style={styles.errMsg}>
                  {typeof errors.deathCert === 'string'
                    ? errors.deathCert
                    : 'Please upload the certificate or confirm physical submission.'}
                </Text>
              ) : null}
            </View>

            {/* Additional Notes / Concern Message */}
            <View style={styles.formGroup}>
              <Text style={styles.formLabel}>
                {formData.reason === 'Other Inquiries' ? 'Your Concern / Inquiry Message' : 'Additional Notes'}{' '}
                {formData.reason !== 'Other Inquiries' && (
                  <Text style={styles.optionalTag}>(Optional)</Text>
                )}
              </Text>
              <TextInput
                style={styles.formTextarea}
                placeholder={
                  formData.reason === 'Other Inquiries'
                    ? 'Describe your concern or question for the Jasaan Cemetery Office…'
                    : 'Write any additional details or questions for the cemetery office…'
                }
                placeholderTextColor={colors.boneDim}
                multiline
                numberOfLines={4}
                textAlignVertical="top"
                value={formData.notes}
                onChangeText={(v) => handleInputChange('notes', v)}
              />
            </View>

            {/* Step 2 Footer */}
            <View style={styles.cardFooterNav}>
              <TouchableOpacity
                style={styles.btnSecondary}
                onPress={() => {
                  setStep(1);
                  scrollToTop();
                }}
                disabled={isSubmitting}
              >
                <Feather name="arrow-left" size={15} color={colors.text} />
                <Text style={styles.btnSecondaryText}>Back</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.btnPrimary, { flex: 1 }]}
                onPress={goToStep3}
                disabled={isSubmitting}
                activeOpacity={0.85}
              >
                <Text style={styles.btnPrimaryText}>Review &amp; Verify</Text>
                <Feather name="arrow-right" size={16} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* ============================================================
            STEP 3: REVIEW & VERIFY INQUIRY
           ============================================================ */}
        {step === 3 && (
          <View style={styles.formCard}>
            <View style={styles.cardHeader}>
              <View style={styles.cardStepBadge}>
                <Text style={styles.cardStepBadgeText}>STEP 3 OF 3</Text>
              </View>
              <Text style={styles.sectionHeading}>Review &amp; Verify Inquiry</Text>
              <Text style={styles.sectionSubheading}>
                Review your details below, then complete Gmail verification at the bottom to submit
                your inquiry.
              </Text>
            </View>

            {/* Review Cards */}
            <View style={styles.reviewGrid}>
              {/* Personal Information Review */}
              <View style={styles.reviewBlock}>
                <View style={styles.reviewBlockHead}>
                  <Text style={styles.reviewBlockTitle}>PERSONAL INFORMATION</Text>
                  <TouchableOpacity
                    style={styles.reviewEditBtn}
                    onPress={() => {
                      setStep(1);
                      scrollToTop();
                    }}
                  >
                    <Text style={styles.reviewEditBtnText}>Edit</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.reviewRow}>
                  <Text style={styles.reviewKey}>Full Name</Text>
                  <Text style={styles.reviewVal}>
                    {formData.firstName} {formData.lastName}
                  </Text>
                </View>
                <View style={styles.reviewRow}>
                  <Text style={styles.reviewKey}>Email</Text>
                  <Text style={styles.reviewVal}>
                    {isEmailVerified && formData.email
                      ? `${formData.email} (✓ Verified)`
                      : 'Verify your Gmail below to submit'}
                  </Text>
                </View>
                <View style={styles.reviewRow}>
                  <Text style={styles.reviewKey}>Mobile (SMS)</Text>
                  <Text style={styles.reviewVal}>{normalizedPhone || formData.phone}</Text>
                </View>
                <View style={styles.reviewRow}>
                  <Text style={styles.reviewKey}>Relationship</Text>
                  <Text style={styles.reviewVal}>{formData.relation}</Text>
                </View>
                <View style={styles.reviewRow}>
                  <Text style={styles.reviewKey}>Barangay</Text>
                  <Text style={styles.reviewVal}>{formData.barangayName || 'Not selected'}</Text>
                </View>
                <View style={styles.reviewRow}>
                  <Text style={styles.reviewKey}>Purok</Text>
                  <Text style={styles.reviewVal}>{formData.purokName || 'Not selected'}</Text>
                </View>
                <View style={styles.reviewRow}>
                  <Text style={styles.reviewKey}>Home Address</Text>
                  <Text style={styles.reviewVal}>
                    {formData.purokName && formData.barangayName
                      ? `${formData.purokName}, ${formData.barangayName}, Jasaan, Misamis Oriental`
                      : formData.address || 'Not provided'}
                  </Text>
                </View>
                <View style={[styles.reviewRow, { borderBottomWidth: 0 }]}>
                  <Text style={styles.reviewKey}>Notifications</Text>
                  <Text style={styles.reviewVal}>Automatic SMS &amp; Email enabled</Text>
                </View>
              </View>

              {/* Inquiry Details Review */}
              <View style={styles.reviewBlock}>
                <View style={styles.reviewBlockHead}>
                  <Text style={styles.reviewBlockTitle}>INQUIRY DETAILS</Text>
                  <TouchableOpacity
                    style={styles.reviewEditBtn}
                    onPress={() => {
                      setStep(2);
                      scrollToTop();
                    }}
                  >
                    <Text style={styles.reviewEditBtnText}>Edit</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.reviewRow}>
                  <Text style={styles.reviewKey}>Category</Text>
                  <Text style={styles.reviewVal}>{formData.reason}</Text>
                </View>
                <View style={styles.reviewRow}>
                  <Text style={styles.reviewKey}>Deceased</Text>
                  <Text style={styles.reviewVal}>{formData.deceased || 'Not specified'}</Text>
                </View>
                <View style={styles.reviewRow}>
                  <Text style={styles.reviewKey}>Plot / Section</Text>
                  <Text style={styles.reviewVal}>{formData.plot || 'Not specified'}</Text>
                </View>
                <View style={styles.reviewRow}>
                  <Text style={styles.reviewKey}>Death Certificate</Text>
                  <Text style={[styles.reviewVal, styles.reviewHighlightVal]}>
                    {deathCertMethod === 'UPLOAD'
                      ? `Uploaded (${uploadedFile?.name || 'Attached'})`
                      : 'Physical Copy (Bring to Cemetery Office)'}
                  </Text>
                </View>
                <View style={[styles.reviewRow, { borderBottomWidth: 0 }]}>
                  <Text style={styles.reviewKey}>Notes</Text>
                  <Text style={styles.reviewVal}>{formData.notes || 'None'}</Text>
                </View>
              </View>
            </View>

            {/* Final Step: Gmail / Email Verification */}
            <View style={styles.finalVerifySection}>
              <View style={styles.verifyLabelRow}>
                <Text style={styles.formLabel}>
                  Final Step: Gmail / Email Verification <Text style={styles.req}>*</Text>
                </Text>
                {isEmailVerified && (
                  <View style={styles.inlineVerifiedPill}>
                    <Text style={styles.inlineVerifiedPillText}>✓ Verified</Text>
                  </View>
                )}
              </View>

              {!isEmailVerified ? (
                <View style={styles.verifyChoicesCard}>
                  <View style={styles.emailInputRow}>
                    <TextInput
                      style={[
                        styles.formInput,
                        { flex: 1 },
                        (errors.email || errors.emailNotVerified) ? styles.formInputErr : null,
                      ]}
                      placeholder="e.g. juan@gmail.com"
                      placeholderTextColor={colors.boneDim}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      value={formData.email}
                      onChangeText={(v) => handleInputChange('email', v)}
                    />
                    <TouchableOpacity
                      style={[
                        styles.btnSendOtp,
                        (isSendingOtp || !formData.email || resendCooldown > 0) &&
                          styles.disabledControl,
                      ]}
                      onPress={handleSendOtp}
                      disabled={isSendingOtp || !formData.email || resendCooldown > 0}
                      activeOpacity={0.82}
                    >
                      {isSendingOtp ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.btnSendOtpText}>
                          {resendCooldown > 0
                            ? `Wait (${resendCooldown}s)`
                            : otpSent
                              ? 'Resend OTP'
                              : 'Send OTP Code'}
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>

                  {/* 6-Digit OTP Verification Box */}
                  {otpSent && (
                    <View style={styles.otpVerificationBox}>
                      <View style={styles.otpHeaderRow}>
                        <Text style={styles.otpHeaderTitle}>
                          Enter 6-Digit OTP Sent to {formData.email}
                        </Text>
                        <TouchableOpacity style={styles.btnOpenGmail} onPress={openGmailInbox}>
                          <Text style={styles.btnOpenGmailText}>Open Gmail ↗</Text>
                        </TouchableOpacity>
                      </View>
                      <Text style={styles.otpHintText}>
                        Check your Gmail inbox (or spam folder) and enter the 6-digit code below.
                        Codes expire in 5 minutes.
                      </Text>

                      <View style={styles.otpInputsRow}>
                        <TextInput
                          style={styles.otpInput}
                          placeholder="000000"
                          placeholderTextColor={colors.boneDim}
                          keyboardType="number-pad"
                          maxLength={6}
                          value={otpCode}
                          onChangeText={(v) => setOtpCode(v.replace(/\D/g, ''))}
                        />
                        <TouchableOpacity
                          style={[
                            styles.btnVerifyOtp,
                            (isVerifyingOtp || otpCode.length !== 6) && styles.disabledControl,
                          ]}
                          onPress={handleVerifyOtp}
                          disabled={isVerifyingOtp || otpCode.length !== 6}
                          activeOpacity={0.82}
                        >
                          {isVerifyingOtp ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <Text style={styles.btnVerifyOtpText}>Confirm Code</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {otpMessage && (
                    <View
                      style={[
                        styles.otpStatusMsg,
                        otpMessage.type === 'success' && styles.otpStatusSuccess,
                        otpMessage.type === 'error' && styles.otpStatusError,
                        otpMessage.type === 'info' && styles.otpStatusInfo,
                      ]}
                    >
                      <Text
                        style={[
                          styles.otpStatusText,
                          otpMessage.type === 'success' && styles.otpStatusSuccessText,
                          otpMessage.type === 'error' && styles.otpStatusErrorText,
                          otpMessage.type === 'info' && styles.otpStatusInfoText,
                        ]}
                      >
                        {otpMessage.text}
                      </Text>
                    </View>
                  )}

                  <Text style={styles.securityHintText}>
                    Verified securely via SHA-256 6-digit OTP &amp; signed session binding.
                  </Text>
                </View>
              ) : (
                <View style={styles.verifiedEmailCard}>
                  <View style={styles.verifiedEmailLeft}>
                    <View style={styles.verifiedCheckCircle}>
                      <Feather name="check" size={14} color="#FFFFFF" />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.verifiedEmailAddress} numberOfLines={1}>
                        {formData.email}
                      </Text>
                      <Text style={styles.verifiedSecurityNote}>
                        Verified via 6-Digit Email OTP · Ready to submit
                      </Text>
                    </View>
                  </View>
                  <TouchableOpacity style={styles.btnChangeEmailPill} onPress={handleChangeEmail}>
                    <Text style={styles.btnChangeEmailPillText}>Change</Text>
                  </TouchableOpacity>
                </View>
              )}

              {errors.emailNotVerified && !isEmailVerified ? (
                <Text style={styles.errMsg}>
                  Please verify your Gmail using the 6-digit OTP code above before submitting.
                </Text>
              ) : null}
            </View>

            {/* Submission Error Banner */}
            {submitError ? (
              <View style={styles.submitErrorBanner}>
                <Feather name="alert-triangle" size={15} color="#B91C1C" />
                <Text style={styles.submitErrorText}>{submitError}</Text>
              </View>
            ) : null}

            {/* Step 3 Footer */}
            <View style={styles.cardFooterNav}>
              <TouchableOpacity
                style={styles.btnSecondary}
                onPress={() => {
                  setStep(2);
                  scrollToTop();
                }}
                disabled={isSubmitting}
              >
                <Feather name="arrow-left" size={15} color={colors.text} />
                <Text style={styles.btnSecondaryText}>Back</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.btnPrimary, { flex: 1 }, isSubmitting && styles.disabledControl]}
                onPress={handleFinalSubmit}
                disabled={isSubmitting}
                activeOpacity={0.85}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Feather name="check" size={16} color="#FFFFFF" />
                )}
                <Text style={styles.btnPrimaryText}>
                  {isSubmitting ? 'Submitting…' : 'Submit Inquiry'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* ── Compact Office Support Footer Strip ── */}
        <View style={styles.officeFooterBar}>
          <Text style={styles.officeFooterText}>
            MEEDO Office, Municipal Hall, Jasaan · Mon–Fri, 8:00 AM – 5:00 PM · (088) 000-0000 ·
            cemetery@jasaan.gov.ph
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

const getStyles = (colors: any, isDark: boolean, isWide: boolean) => {
  const emerald = '#14532D';
  const sage = '#347B58';
  const brass = isDark ? '#D4AE72' : '#C59B5F';
  const brassText = isDark ? '#E4C58F' : '#8B652A';
  const accentBtnBg = isDark ? '#2D6A4F' : emerald;

  return StyleSheet.create({
    container: {
      flex: 1,
    },
    scrollContent: {
      padding: 16,
      paddingBottom: 38,
    },
    pageShell: {
      width: '100%',
      maxWidth: 880,
      alignSelf: 'center',
      gap: 16,
    },

    /* ── Unified Header + Stepper ── */
    topCommandBar: {
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
      borderTopWidth: 2.5,
      borderTopColor: brass,
      borderRadius: 16,
      padding: 16,
      gap: 14,
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: isDark ? 0.25 : 0.06,
      shadowRadius: 16,
      elevation: 2,
    },
    heroLeft: {
      gap: 4,
    },
    heroEyebrow: {
      fontSize: 9.5,
      fontWeight: '700',
      letterSpacing: 1.5,
      color: brassText,
      textTransform: 'uppercase',
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    heroTitle: {
      fontSize: isWide ? 26 : 22,
      fontWeight: '700',
      color: colors.text,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    heroTitleAccent: {
      color: isDark ? '#D4AE72' : sage,
      fontStyle: 'italic',
    },
    heroDesc: {
      fontSize: 12.5,
      lineHeight: 18,
      color: colors.textMuted,
    },

    /* Interactive 3-Step Pill Strip */
    stepperTrack: {
      flexDirection: 'row',
      gap: 8,
    },
    stepperPill: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingVertical: 8,
      paddingHorizontal: 8,
      borderRadius: 11,
      backgroundColor: colors.appBg,
      borderWidth: 1,
      borderColor: colors.divider,
    },
    stepperPillActive: {
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.35)' : '#EBF5EF',
      borderColor: isDark ? '#D4AE72' : emerald,
    },
    stepperPillDone: {
      borderColor: isDark ? 'rgba(88, 180, 132, 0.45)' : '#A7D3B9',
    },
    stepperBadge: {
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: colors.divider,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    stepperBadgeActive: {
      backgroundColor: emerald,
    },
    stepperBadgeDone: {
      backgroundColor: sage,
    },
    stepperBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.textMuted,
    },
    stepperBadgeTextActive: {
      color: '#FFFFFF',
    },
    stepperInfo: {
      flex: 1,
      minWidth: 0,
    },
    stepperStepMeta: {
      fontSize: 8.5,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
      color: colors.boneDim,
      fontWeight: '600',
    },
    stepperTitle: {
      fontSize: 10.5,
      fontWeight: '600',
      color: colors.textMuted,
    },
    stepperTitleActive: {
      color: colors.text,
      fontWeight: '700',
    },
    progressTrack: {
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.divider,
      overflow: 'hidden',
    },
    progressFill: {
      height: '100%',
      backgroundColor: emerald,
    },

    /* ── Main Form Card ── */
    formCard: {
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
      borderRadius: 16,
      padding: 18,
      gap: 14,
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: isDark ? 0.25 : 0.05,
      shadowRadius: 16,
      elevation: 2,
    },
    cardHeader: {
      borderBottomWidth: 1,
      borderBottomColor: colors.divider,
      paddingBottom: 12,
      gap: 4,
    },
    cardStepBadge: {
      alignSelf: 'flex-start',
      paddingVertical: 3,
      paddingHorizontal: 9,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.35)' : '#E8F3ED',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(212, 174, 114, 0.35)' : '#C4DFCF',
      marginBottom: 4,
    },
    cardStepBadgeText: {
      fontSize: 9.5,
      fontWeight: '700',
      letterSpacing: 1.1,
      color: isDark ? '#D4AE72' : emerald,
    },
    sectionHeading: {
      fontSize: 19,
      fontWeight: '700',
      color: colors.text,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    sectionSubheading: {
      fontSize: 12.5,
      lineHeight: 18,
      color: colors.textMuted,
    },
    sectionSubLabel: {
      fontSize: 10,
      fontWeight: '700',
      letterSpacing: 1.2,
      color: brassText,
      marginBottom: 8,
    },

    /* Grid & Inputs */
    formRow2: {
      flexDirection: isWide ? 'row' : 'column',
      gap: 12,
    },
    formGroupHalf: {
      flex: isWide ? 1 : undefined,
    },
    formGroup: {
      gap: 4,
    },
    formLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.text,
      marginBottom: 5,
    },
    optionalTag: {
      fontWeight: '400',
      color: colors.boneDim,
      fontSize: 11,
    },
    req: {
      color: '#DC2626',
    },
    formInput: {
      height: 46,
      backgroundColor: colors.inputBg,
      borderWidth: 1.2,
      borderColor: colors.inputBorder,
      borderRadius: 10,
      paddingHorizontal: 13,
      fontSize: 13.5,
      color: colors.text,
    },
    formTextarea: {
      minHeight: 96,
      backgroundColor: colors.inputBg,
      borderWidth: 1.2,
      borderColor: colors.inputBorder,
      borderRadius: 10,
      paddingHorizontal: 13,
      paddingVertical: 11,
      fontSize: 13.5,
      color: colors.text,
    },
    formInputErr: {
      borderColor: '#DC2626',
    },
    disabledControl: {
      opacity: 0.55,
    },
    formHint: {
      fontSize: 11,
      color: colors.boneDim,
      marginTop: 4,
    },
    validHint: {
      fontSize: 11.5,
      fontWeight: '600',
      color: isDark ? '#4ADE80' : '#15803D',
      marginTop: 5,
    },
    errMsg: {
      fontSize: 11.5,
      color: '#DC2626',
      marginTop: 4,
    },

    /* Dropdowns */
    dropdownTrigger: {
      height: 46,
      backgroundColor: colors.inputBg,
      borderWidth: 1.2,
      borderColor: colors.inputBorder,
      borderRadius: 10,
      paddingHorizontal: 13,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    dropdownTriggerText: {
      flex: 1,
      fontSize: 13.5,
      color: colors.text,
    },
    dropdownContainer: {
      marginTop: 6,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.goldBorder,
      borderRadius: 10,
      overflow: 'hidden',
    },
    dropdownItem: {
      paddingVertical: 11,
      paddingHorizontal: 13,
      borderBottomWidth: 1,
      borderBottomColor: colors.divider,
    },
    dropdownItemSelected: {
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.3)' : '#EBF5EF',
    },
    dropdownItemText: {
      fontSize: 13.5,
      color: colors.text,
    },

    /* Consent Box */
    consentBox: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      padding: 12,
      borderRadius: 11,
      backgroundColor: colors.appBg,
      borderWidth: 1,
      borderColor: colors.divider,
    },
    consentBoxErr: {
      borderColor: '#DC2626',
    },
    checkbox: {
      width: 20,
      height: 20,
      borderRadius: 5,
      borderWidth: 1.5,
      borderColor: isDark ? '#D4AE72' : emerald,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 1,
      flexShrink: 0,
    },
    checkboxChecked: {
      backgroundColor: emerald,
      borderColor: emerald,
    },
    consentText: {
      flex: 1,
      fontSize: 12.5,
      lineHeight: 18,
      color: colors.text,
    },

    /* Step 2: Category Grid */
    reasonGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      marginTop: 4,
    },
    reasonCard: {
      width: isWide ? '48.5%' : '100%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 13,
      borderRadius: 12,
      backgroundColor: colors.appBg,
      borderWidth: 1.4,
      borderColor: colors.divider,
    },
    reasonCardSelected: {
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.35)' : '#EBF5EF',
      borderColor: isDark ? '#D4AE72' : emerald,
    },
    reasonIconBox: {
      width: 40,
      height: 40,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.3)' : '#E8F3ED',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(212, 174, 114, 0.3)' : '#C4DFCF',
      alignItems: 'center',
      justifyContent: 'center',
    },
    reasonIconBoxSelected: {
      backgroundColor: emerald,
      borderColor: emerald,
    },
    reasonBody: {
      flex: 1,
      minWidth: 0,
    },
    reasonTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text,
    },
    reasonTitleSelected: {
      color: isDark ? '#D4AE72' : emerald,
    },
    reasonDesc: {
      fontSize: 11.5,
      color: colors.textMuted,
      marginTop: 2,
    },

    /* Step 2: Death Certificate Section */
    docSection: {
      padding: 14,
      borderRadius: 12,
      backgroundColor: colors.appBg,
      borderWidth: 1,
      borderColor: colors.divider,
    },
    docSectionTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text,
    },
    docSectionDesc: {
      fontSize: 12,
      lineHeight: 17,
      color: colors.textMuted,
      marginTop: 3,
      marginBottom: 12,
    },
    docOptionsGrid: {
      flexDirection: isWide ? 'row' : 'column',
      gap: 10,
    },
    docOptionCard: {
      flex: isWide ? 1 : undefined,
      position: 'relative',
      padding: 13,
      borderRadius: 11,
      backgroundColor: colors.cardBg,
      borderWidth: 1.4,
      borderColor: colors.divider,
      gap: 4,
    },
    docOptionCardSelected: {
      borderColor: isDark ? '#D4AE72' : emerald,
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.25)' : '#F2F9F5',
    },
    docSelectedCheck: {
      position: 'absolute',
      top: 10,
      right: 10,
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: emerald,
      alignItems: 'center',
      justifyContent: 'center',
    },
    docOptionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    docOptionTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text,
    },
    docOptionDesc: {
      fontSize: 11.5,
      color: colors.textMuted,
    },
    uploadDropzone: {
      paddingVertical: 20,
      paddingHorizontal: 14,
      borderRadius: 11,
      borderWidth: 1.5,
      borderStyle: 'dashed',
      borderColor: isDark ? '#D4AE72' : sage,
      backgroundColor: colors.cardBg,
      alignItems: 'center',
      gap: 6,
    },
    uploadPrompt: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text,
    },
    uploadFormats: {
      fontSize: 11,
      color: colors.textMuted,
    },
    uploadedFileCard: {
      padding: 12,
      borderRadius: 11,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(88, 180, 132, 0.45)' : '#A7D3B9',
      gap: 10,
    },
    uploadedFileLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    fileIconBadge: {
      width: 38,
      height: 38,
      borderRadius: 9,
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.35)' : '#E8F3ED',
      alignItems: 'center',
      justifyContent: 'center',
    },
    uploadedFileName: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text,
    },
    uploadedFileMeta: {
      fontSize: 11.5,
      color: isDark ? '#4ADE80' : '#15803D',
      marginTop: 2,
    },
    uploadedFileActions: {
      flexDirection: 'row',
      gap: 8,
    },
    btnReplaceFile: {
      flex: 1,
      paddingVertical: 8,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.divider,
      alignItems: 'center',
    },
    btnReplaceFileText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text,
    },
    btnRemoveFile: {
      flex: 1,
      paddingVertical: 8,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: 'rgba(220, 38, 38, 0.35)',
      alignItems: 'center',
    },
    btnRemoveFileText: {
      fontSize: 12,
      fontWeight: '600',
      color: '#DC2626',
    },
    physicalNoticeCard: {
      marginTop: 12,
      padding: 12,
      borderRadius: 10,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.goldBorder,
      gap: 8,
    },
    physicalCheckboxRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },
    physicalCheckboxText: {
      flex: 1,
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.text,
    },
    physicalNoticeInfo: {
      fontSize: 11.5,
      lineHeight: 16,
      color: colors.textMuted,
    },

    /* Step 3: Review Cards */
    reviewGrid: {
      flexDirection: isWide ? 'row' : 'column',
      gap: 12,
    },
    reviewBlock: {
      flex: isWide ? 1 : undefined,
      backgroundColor: colors.appBg,
      borderWidth: 1,
      borderColor: colors.divider,
      borderRadius: 12,
      padding: 14,
    },
    reviewBlockHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingBottom: 8,
      marginBottom: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.divider,
    },
    reviewBlockTitle: {
      fontSize: 10.5,
      fontWeight: '700',
      letterSpacing: 1.2,
      color: brassText,
    },
    reviewEditBtn: {
      paddingVertical: 3,
      paddingHorizontal: 10,
      borderRadius: 999,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
    },
    reviewEditBtnText: {
      fontSize: 11,
      fontWeight: '700',
      color: isDark ? '#D4AE72' : emerald,
    },
    reviewRow: {
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderBottomColor: colors.divider,
      gap: 2,
    },
    reviewKey: {
      fontSize: 10.5,
      color: colors.textMuted,
      fontWeight: '600',
    },
    reviewVal: {
      fontSize: 13,
      color: colors.text,
      fontWeight: '500',
    },
    reviewHighlightVal: {
      color: isDark ? '#D4AE72' : emerald,
      fontWeight: '700',
    },

    /* Step 3: Final Gmail / OTP Verification */
    finalVerifySection: {
      gap: 8,
      marginTop: 4,
    },
    verifyLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    inlineVerifiedPill: {
      paddingVertical: 3,
      paddingHorizontal: 9,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(74, 222, 128, 0.16)' : '#DCFCE7',
    },
    inlineVerifiedPillText: {
      fontSize: 10.5,
      fontWeight: '700',
      color: isDark ? '#4ADE80' : '#15803D',
    },
    verifyChoicesCard: {
      padding: 14,
      borderRadius: 12,
      backgroundColor: colors.appBg,
      borderWidth: 1,
      borderColor: colors.goldBorder,
      gap: 10,
    },
    emailInputRow: {
      flexDirection: isWide ? 'row' : 'column',
      gap: 8,
    },
    btnSendOtp: {
      height: 46,
      paddingHorizontal: 16,
      borderRadius: 10,
      backgroundColor: accentBtnBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    btnSendOtpText: {
      color: '#FFFFFF',
      fontSize: 13,
      fontWeight: '700',
    },
    otpVerificationBox: {
      padding: 12,
      borderRadius: 10,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.goldBorder,
      gap: 8,
    },
    otpHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    otpHeaderTitle: {
      flex: 1,
      fontSize: 12,
      fontWeight: '700',
      color: colors.text,
    },
    btnOpenGmail: {
      paddingVertical: 5,
      paddingHorizontal: 10,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(212, 174, 114, 0.15)' : '#F4F7F5',
      borderWidth: 1,
      borderColor: colors.divider,
    },
    btnOpenGmailText: {
      fontSize: 11,
      fontWeight: '700',
      color: isDark ? '#D4AE72' : emerald,
    },
    otpHintText: {
      fontSize: 11.5,
      lineHeight: 16,
      color: colors.textMuted,
    },
    otpInputsRow: {
      flexDirection: 'row',
      gap: 8,
    },
    otpInput: {
      flex: 1,
      height: 46,
      backgroundColor: colors.inputBg,
      borderWidth: 1.4,
      borderColor: colors.goldBorder,
      borderRadius: 10,
      textAlign: 'center',
      fontSize: 18,
      fontWeight: '700',
      letterSpacing: 6,
      color: colors.text,
    },
    btnVerifyOtp: {
      height: 46,
      paddingHorizontal: 16,
      borderRadius: 10,
      backgroundColor: emerald,
      alignItems: 'center',
      justifyContent: 'center',
    },
    btnVerifyOtpText: {
      color: '#FFFFFF',
      fontSize: 13,
      fontWeight: '700',
    },
    otpStatusMsg: {
      padding: 10,
      borderRadius: 9,
      borderWidth: 1,
    },
    otpStatusSuccess: {
      backgroundColor: isDark ? 'rgba(22, 163, 74, 0.16)' : '#ECFDF5',
      borderColor: isDark ? 'rgba(74, 222, 128, 0.35)' : '#A7F3D0',
    },
    otpStatusError: {
      backgroundColor: isDark ? 'rgba(220, 38, 38, 0.16)' : '#FEF2F2',
      borderColor: isDark ? 'rgba(248, 113, 113, 0.35)' : '#FECACA',
    },
    otpStatusInfo: {
      backgroundColor: isDark ? 'rgba(212, 174, 114, 0.15)' : '#FFFBEB',
      borderColor: isDark ? 'rgba(212, 174, 114, 0.35)' : '#FDE68A',
    },
    otpStatusText: {
      fontSize: 12,
      lineHeight: 17,
    },
    otpStatusSuccessText: {
      color: isDark ? '#86EFAC' : '#166534',
    },
    otpStatusErrorText: {
      color: isDark ? '#FCA5A5' : '#991B1B',
    },
    otpStatusInfoText: {
      color: isDark ? '#FDE68A' : '#92400E',
    },
    securityHintText: {
      fontSize: 11,
      color: colors.textMuted,
    },
    verifiedEmailCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      padding: 13,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.28)' : '#ECFDF5',
      borderWidth: 1.2,
      borderColor: isDark ? 'rgba(74, 222, 128, 0.4)' : '#86EFAC',
    },
    verifiedEmailLeft: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minWidth: 0,
    },
    verifiedCheckCircle: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: emerald,
      alignItems: 'center',
      justifyContent: 'center',
    },
    verifiedEmailAddress: {
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text,
    },
    verifiedSecurityNote: {
      fontSize: 11,
      color: isDark ? '#86EFAC' : '#166534',
      marginTop: 2,
    },
    btnChangeEmailPill: {
      paddingVertical: 6,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
    },
    btnChangeEmailPillText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.text,
    },

    /* Submission Error Banner */
    submitErrorBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 12,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(220, 38, 38, 0.16)' : '#FEF2F2',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(248, 113, 113, 0.4)' : '#FECACA',
    },
    submitErrorText: {
      flex: 1,
      fontSize: 12.5,
      color: isDark ? '#FCA5A5' : '#991B1B',
      lineHeight: 17,
    },

    /* Footer Buttons */
    cardFooterNavSingle: {
      marginTop: 4,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: colors.divider,
    },
    cardFooterNav: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 4,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: colors.divider,
    },
    btnPrimary: {
      height: 48,
      borderRadius: 11,
      backgroundColor: accentBtnBg,
      borderWidth: 1,
      borderColor: 'rgba(197, 155, 95, 0.55)',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingHorizontal: 16,
    },
    btnPrimaryText: {
      color: '#FFFFFF',
      fontSize: 14,
      fontWeight: '700',
    },
    btnSecondary: {
      height: 48,
      paddingHorizontal: 16,
      borderRadius: 11,
      backgroundColor: colors.appBg,
      borderWidth: 1,
      borderColor: colors.divider,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    btnSecondaryText: {
      color: colors.text,
      fontSize: 13.5,
      fontWeight: '600',
    },

    /* Office Footer Strip */
    officeFooterBar: {
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 12,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
      alignItems: 'center',
    },
    officeFooterText: {
      fontSize: 11,
      lineHeight: 17,
      color: colors.textMuted,
      textAlign: 'center',
    },

    /* ── Success Screen ── */
    successCard: {
      width: '100%',
      maxWidth: 680,
      alignSelf: 'center',
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.goldBorder,
      borderTopWidth: 3,
      borderTopColor: brass,
      borderRadius: 18,
      padding: 20,
      alignItems: 'center',
      gap: 12,
    },
    successRing: {
      width: 62,
      height: 62,
      borderRadius: 31,
      borderWidth: 2,
      borderColor: isDark ? '#D4AE72' : emerald,
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.25)' : '#E8F3ED',
      alignItems: 'center',
      justifyContent: 'center',
    },
    successTitle: {
      fontSize: 20,
      fontWeight: '700',
      letterSpacing: 1.5,
      color: colors.text,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    successSub: {
      fontSize: 10.5,
      letterSpacing: 1.4,
      color: brassText,
      fontWeight: '700',
    },
    waitingMessage: {
      width: '100%',
      padding: 13,
      borderRadius: 12,
      backgroundColor: colors.appBg,
      borderWidth: 1,
      borderColor: colors.goldBorder,
      alignItems: 'center',
      gap: 4,
    },
    waitingHighlight: {
      fontSize: 14,
      fontWeight: '700',
      color: isDark ? '#D4AE72' : emerald,
      textAlign: 'center',
    },
    waitingDesc: {
      fontSize: 12,
      lineHeight: 17,
      color: colors.textMuted,
      textAlign: 'center',
    },
    successRefPill: {
      paddingVertical: 8,
      paddingHorizontal: 20,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(212, 174, 114, 0.16)' : '#E8F3ED',
      borderWidth: 1,
      borderColor: colors.goldBorder,
    },
    successRefText: {
      fontSize: 16,
      fontWeight: '700',
      letterSpacing: 2,
      color: isDark ? '#D4AE72' : emerald,
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    successDetails: {
      width: '100%',
      backgroundColor: colors.appBg,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.divider,
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    successDetRow: {
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.divider,
      gap: 2,
    },
    successDetKey: {
      fontSize: 9.5,
      fontWeight: '700',
      letterSpacing: 1,
      color: colors.textMuted,
    },
    successDetVal: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.text,
    },
    statusPendingText: {
      color: brassText,
      fontWeight: '700',
    },
    feedbackCard: {
      width: '100%',
      padding: 16,
      borderRadius: 14,
      backgroundColor: colors.appBg,
      borderWidth: 1,
      borderColor: colors.goldBorder,
    },
    feedbackSubmittedBox: {
      alignItems: 'center',
      gap: 6,
    },
    feedbackStarsDisplay: {
      fontSize: 24,
      color: '#D97706',
      letterSpacing: 3,
    },
    feedbackCardTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.text,
      textAlign: 'center',
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    feedbackCardSub: {
      fontSize: 12,
      lineHeight: 17,
      color: colors.textMuted,
      textAlign: 'center',
      marginTop: 3,
      marginBottom: 10,
    },
    feedbackStarsRow: {
      flexDirection: 'row',
      justifyContent: 'center',
      gap: 8,
      marginBottom: 6,
    },
    feedbackStarBtn: {
      padding: 4,
    },
    feedbackStarText: {
      fontSize: 28,
      color: colors.divider,
    },
    feedbackStarActive: {
      color: '#D97706',
    },
    ratingDescText: {
      fontSize: 11.5,
      fontWeight: '600',
      color: brassText,
      textAlign: 'center',
      marginBottom: 10,
    },
    feedbackTagsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 6,
      marginBottom: 10,
    },
    feedbackTag: {
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 999,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
    },
    feedbackTagSelected: {
      borderColor: isDark ? '#D4AE72' : emerald,
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.35)' : '#E8F3ED',
    },
    feedbackTagText: {
      fontSize: 11.5,
      color: colors.textMuted,
      fontWeight: '600',
    },
    feedbackTagTextSelected: {
      color: isDark ? '#D4AE72' : emerald,
    },
    feedbackInput: {
      minHeight: 68,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.inputBorder,
      borderRadius: 10,
      padding: 10,
      fontSize: 12.5,
      color: colors.text,
      textAlignVertical: 'top',
      marginBottom: 10,
    },
    btnSubmitFeedback: {
      height: 44,
      borderRadius: 10,
      backgroundColor: accentBtnBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    btnSubmitFeedbackText: {
      color: '#FFFFFF',
      fontSize: 13.5,
      fontWeight: '700',
    },
    successInfo: {
      fontSize: 11.5,
      lineHeight: 17,
      color: colors.textMuted,
      textAlign: 'center',
    },
    btnReturnForm: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      paddingVertical: 11,
      paddingHorizontal: 20,
      borderRadius: 999,
      borderWidth: 1.2,
      borderColor: isDark ? '#D4AE72' : emerald,
    },
    btnReturnFormText: {
      fontSize: 13,
      fontWeight: '700',
      color: isDark ? '#D4AE72' : emerald,
    },
  });
};
