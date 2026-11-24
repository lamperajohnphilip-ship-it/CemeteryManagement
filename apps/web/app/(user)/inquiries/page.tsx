'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { submitInquiry } from '../../actions/inquiry';
import { sendEmailOtp, verifyEmailOtp } from '../../actions/otp';
import styles from './page.module.css';

export default function InquiryPage() {
  const [step, setStep] = useState(1);
  const totalSteps = 3;
  const stepLabels = ['Personal Information', 'Inquiry Details', 'Review & Confirm'];

  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    relation: '',
    address: '',
    smsInfo: false,
    reason: '',
    deceased: '',
    plot: '',
    notes: ''
  });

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
  const [isUploadingFile, setIsUploadingFile] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [physicalAgreed, setPhysicalAgreed] = useState(false);
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Email OTP Verification States
  const [isEmailVerified, setIsEmailVerified] = useState(false);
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

  useEffect(() => {
    // Handle One-Click Secure Verification Link redirect (?email=...&verified=true)
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const requestedPlot = params.get('plot')?.trim();
      const inquiryNotes = params.get('notes')?.trim();
      const verifiedParam = params.get('verified');
      const emailParam = params.get('email');
      const errorParam = params.get('error');

      if (requestedPlot && requestedPlot.length <= 240) {
        setFormData(prev => ({
          ...prev,
          plot: requestedPlot,
          reason: 'Other Inquiries',
          ...(inquiryNotes ? { notes: inquiryNotes.slice(0, 1200) } : {}),
        }));
      }

      if (verifiedParam === 'true' && emailParam) {
        setFormData(prev => ({ ...prev, email: emailParam }));
        setIsEmailVerified(true);
        setOtpSent(false);
        setOtpMessage({
          text: '✅ Email verified successfully via your secure link! You can now proceed with your inquiry.',
          type: 'success'
        });
        setErrors(prev => ({ ...prev, email: false, emailNotVerified: false }));
        // Clean URL cleanly without triggering a reload
        window.history.replaceState({}, '', window.location.pathname);
      } else if (errorParam) {
        if (emailParam) setFormData(prev => ({ ...prev, email: emailParam }));
        setOtpMessage({ text: decodeURIComponent(errorParam), type: 'error' });
        window.history.replaceState({}, '', window.location.pathname);
      }
    }
  }, []);

  const handleInputChange = (field: string, value: string | boolean) => {
    if (field === 'email') {
      // If user edits email, require re-verification
      setIsEmailVerified(false);
      setOtpSent(false);
      setOtpCode('');
      setOtpMessage(null);
    }
    setFormData(prev => ({ ...prev, [field]: value }));
    setErrors(prev => ({ ...prev, [field]: false, emailNotVerified: false }));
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

    try {
      const applicantName = `${formData.firstName} ${formData.lastName}`.trim() || undefined;
      const res = await sendEmailOtp(email, applicantName);

      if (res.success) {
        setOtpSent(true);
        setResendCooldown(45);
        setOtpMessage({
          text: res.message || `A 6-digit verification code has been sent to ${email}. Check your inbox and spam folder.`,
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
        setOtpMessage({
          text: '✅ Email verified successfully! You can now proceed with your inquiry.',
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

  const handleChangeEmail = () => {
    setIsEmailVerified(false);
    setOtpSent(false);
    setOtpCode('');
    setOtpMessage(null);
  };

  // --- Death Certificate Handlers ---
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

    setIsUploadingFile(true);
    try {
      const fd = new FormData();
      fd.append('file', file);

      const res = await fetch('/api/inquiries/upload', {
        method: 'POST',
        body: fd,
      });

      const data = await res.json();
      if (data.success) {
        setUploadedFile({
          name: data.fileName,
          url: data.url,
          mime: data.mime,
          size: data.size,
        });
        setDeathCertMethod('UPLOAD');
        setPhysicalAgreed(false);
        setErrors(prev => ({ ...prev, deathCert: false }));
      } else {
        setUploadError(data.message || 'Failed to upload document.');
      }
    } catch (err: any) {
      setUploadError(err.message || 'Error communicating with upload server.');
    } finally {
      setIsUploadingFile(false);
    }
  };

  const handleRemoveFile = () => {
    setUploadedFile(null);
    setFilePreviewUrl(null);
    setUploadError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSelectPhysical = (checked: boolean) => {
    setPhysicalAgreed(checked);
    if (checked) {
      setDeathCertMethod('PHYSICAL');
      setUploadedFile(null);
      setFilePreviewUrl(null);
      setUploadError(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setErrors(prev => ({ ...prev, deathCert: false }));
    } else {
      setDeathCertMethod('');
    }
  };

  const validateStep1 = () => {
    const newErrors: Record<string, boolean | string> = {};
    if (formData.firstName.trim().length < 2) newErrors.firstName = true;
    if (formData.lastName.trim().length < 2) newErrors.lastName = true;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) newErrors.email = true;
    if (!isEmailVerified) newErrors.emailNotVerified = true;
    if (!/^[\d\s\-\+]{7,}$/.test(formData.phone.trim())) newErrors.phone = true;
    if (!formData.relation) newErrors.relation = true;
    if (!formData.smsInfo) newErrors.smsInfo = true;

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const validateStep2 = () => {
    const newErrors: Record<string, boolean | string> = {};
    if (!formData.reason) newErrors.reason = true;

    // Death Certificate requirement validation:
    // Must select either Upload (with uploaded file) or Physical submission
    if (!deathCertMethod) {
      newErrors.deathCert = 'Please select a Death Certificate option: Upload a copy or bring physical document.';
    } else if (deathCertMethod === 'UPLOAD' && !uploadedFile?.url) {
      newErrors.deathCert = 'Please upload a scanned copy or clear photo of the Death Certificate (PDF, JPG, PNG).';
    } else if (deathCertMethod === 'PHYSICAL' && !physicalAgreed) {
      newErrors.deathCert = 'Please confirm that you will personally bring the Death Certificate to the Cemetery Office.';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const goToStep2 = () => {
    if (validateStep1()) {
      setStep(2);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const goToStep3 = () => {
    if (validateStep2()) {
      setStep(3);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleFinalSubmit = async () => {
    setSubmitError(null);

    if (!isEmailVerified) {
      setSubmitError('Your email address must be verified before submitting. Please return to Step 1 and verify your email.');
      setStep(1);
      return;
    }

    setIsSubmitting(true);
    const ref = 'APP-' + Date.now().toString().slice(-6);

    try {
      const res = await submitInquiry({
        APP_ID: ref,
        FAMILY_NAME: formData.firstName.trim() + ' ' + formData.lastName.trim(),
        email: formData.email.trim(),
        CONTACT: formData.phone.trim(),
        relationship: formData.relation,
        address: formData.address.trim(),
        reason: formData.reason,
        DECEASED: formData.deceased.trim(),
        REQUESTED_PLOT: formData.plot.trim(),
        notes: formData.notes.trim(),
        deathCertificateMethod: deathCertMethod as 'UPLOAD' | 'PHYSICAL',
        deathCertificateUrl: deathCertMethod === 'UPLOAD' ? (uploadedFile?.url || undefined) : undefined,
        deathCertificateFileName: deathCertMethod === 'UPLOAD' ? (uploadedFile?.name || undefined) : undefined,
        deathCertificateMime: deathCertMethod === 'UPLOAD' ? (uploadedFile?.mime || undefined) : undefined,
      });

      if (!res.success) {
        setIsSubmitting(false);
        setSubmitError(res.message || 'Failed to submit inquiry. Please verify your details.');
        return;
      }

      setRefNum(ref);
    } catch (e: any) {
      console.error("Failed to submit inquiry to db", e);
      setIsSubmitting(false);
      setSubmitError(e?.message || 'A network error occurred while submitting.');
      return;
    }

    // Update local notifications so the admin bell icon works
    const fullName = formData.firstName.trim() + ' ' + formData.lastName.trim();
    let notifications = [];
    try {
      notifications = JSON.parse(localStorage.getItem('notifications') || '[]');
    } catch (e) {
      notifications = [];
    }
    notifications.push({
      id: Date.now(),
      type: 'new_inquiry',
      message: `New verified inquiry request from ${fullName}`,
      ref: ref,
      read: false,
      timestamp: new Date().toISOString()
    });
    localStorage.setItem('notifications', JSON.stringify(notifications));
    window.dispatchEvent(new Event('storage'));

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

    const feedbackPayload = {
      id: Date.now(),
      user_id: userName,
      rating: feedbackRating,
      comment: fullComment,
      date: new Date().toISOString()
    };

    // Save locally for admin reports & dashboard
    try {
      const userFeedbacks = JSON.parse(localStorage.getItem('user_feedback') || '[]');
      userFeedbacks.unshift(feedbackPayload);
      localStorage.setItem('user_feedback', JSON.stringify(userFeedbacks));

      const adminFeedbacks = JSON.parse(localStorage.getItem('cemeteryFeedback') || '[]');
      adminFeedbacks.unshift(feedbackPayload);
      localStorage.setItem('cemeteryFeedback', JSON.stringify(adminFeedbacks));
      window.dispatchEvent(new Event('storage'));
    } catch (e) {
      console.error('Local feedback save error:', e);
    }

    // Sync to backend
    try {
      await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userName,
          rating: feedbackRating,
          comment: fullComment
        })
      });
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
              <p style={{ fontSize: '0.78rem', color: 'rgba(232,224,208,0.5)', margin: '0.3rem 0 0' }}>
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

  return (
    <div className={styles.pageWrapper}>
      <div className={styles.infoPanel}>
        <div>
          <div className={styles.infoEyebrow}>CEMETERY SERVICES</div>
          <h1 className={styles.infoTitle}>SUBMIT AN<br /><em>INQUIRY</em></h1>
          <p className={styles.infoDesc}>Submit a burial, grave reservation, records retrieval, or any service inquiry to the Jasaan Municipal Cemetery Office. No scheduling required — the admin will process your request accordingly.</p>
          <div className={styles.infoDivider}></div>
          <div className={styles.stepsLabel}>HOW IT WORKS</div>
          <div className={styles.stepItem}>
            <div className={styles.stepNum}>1</div>
            <div>
              <div className={styles.stepTitle}>PERSONAL & GOOGLE VERIFICATION</div>
              <div className={styles.stepDesc}>Provide your details and verify your identity securely with Google.</div>
            </div>
          </div>
          <div className={styles.stepItem}>
            <div className={styles.stepNum}>2</div>
            <div>
              <div className={styles.stepTitle}>INQUIRY INFO</div>
              <div className={styles.stepDesc}>Select your reason for inquiry and provide deceased details.</div>
            </div>
          </div>
          <div className={styles.stepItem}>
            <div className={styles.stepNum}>3</div>
            <div>
              <div className={styles.stepTitle}>REVIEW & SUBMIT</div>
              <div className={styles.stepDesc}>Confirm all information before submitting.</div>
            </div>
          </div>
          <div className={styles.stepItem}>
            <div className={styles.stepNum}>✓</div>
            <div>
              <div className={styles.stepTitle}>WAIT FOR CONFIRMATION</div>
              <div className={styles.stepDesc}>Admin will review and approve your inquiry.</div>
            </div>
          </div>
        </div>
        <div className={styles.infoFooter}>
          <div className={styles.infoFooterLabel}>NEED HELP?</div>
          <div className={styles.infoFooterText}>
            Tel: (088) 000-0000<br />
            cemetery@jasaan.gov.ph<br />
            Mon–Fri · 8:00 AM – 5:00 PM
          </div>
        </div>
      </div>

      <div className={styles.formPanel}>
        <div className={styles.progressWrap}>
          <div className={styles.progressHeader}>
            <span className={styles.progressLabel}>{stepLabels[step - 1]}</span>
            <span className={styles.progressCount}>{step} / {totalSteps}</span>
          </div>
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} style={{ width: `${pct}%` }}></div>
          </div>
        </div>

        {step === 1 && (
          <div>
            <div className={styles.sectionBadge}><div className={styles.sectionBadgeNum}>1</div> PERSONAL INFORMATION</div>
            <div className={styles.sectionHeading}>Your Details</div>
            <div className={styles.sectionSubheading}>Provide your verified details so the cemetery office can send your booking confirmation.</div>



            <div className={styles.formCard}>
              <div className={styles.formGrid}>
                <div className={styles.formRow2}>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>First Name <span className={styles.req}>*</span></label>
                    <input className={`${styles.formInput} ${errors.firstName ? styles.formInputErr : ''}`} type="text" placeholder="e.g. Juan" value={formData.firstName} onChange={e => handleInputChange('firstName', e.target.value)} />
                    {errors.firstName && <div className={styles.errMsg} style={{ display: 'block' }}>Please enter your first name.</div>}
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Last Name <span className={styles.req}>*</span></label>
                    <input className={`${styles.formInput} ${errors.lastName ? styles.formInputErr : ''}`} type="text" placeholder="e.g. Dela Cruz" value={formData.lastName} onChange={e => handleInputChange('lastName', e.target.value)} />
                    {errors.lastName && <div className={styles.errMsg} style={{ display: 'block' }}>Please enter your last name.</div>}
                  </div>
                </div>

                {/* Email Address with Real Gmail OTP Verification */}
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>
                    Email Address (Gmail / Personal Email) <span className={styles.req}>*</span>
                    {isEmailVerified && <span style={{ color: '#86efac', marginLeft: 'auto', fontWeight: 'bold' }}>✓ Email Verified</span>}
                  </label>

                  <div className={styles.emailInputWrap}>
                    <input
                      className={`${styles.formInput} ${errors.email || errors.emailNotVerified ? styles.formInputErr : ''}`}
                      type="email"
                      placeholder="e.g. juan@gmail.com"
                      value={formData.email}
                      onChange={e => handleInputChange('email', e.target.value)}
                      disabled={isEmailVerified}
                    />

                    {!isEmailVerified ? (
                      <button
                        type="button"
                        className={styles.btnSendOtp}
                        onClick={handleSendOtp}
                        disabled={isSendingOtp || !formData.email || resendCooldown > 0}
                      >
                        {isSendingOtp ? (
                          <><svg className={styles.spin} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" /></svg> Sending…</>
                        ) : resendCooldown > 0 ? (
                          `Wait (${resendCooldown}s)`
                        ) : otpSent ? (
                          'Resend Code'
                        ) : (
                          'Verify Email'
                        )}
                      </button>
                    ) : (
                      <div className={styles.emailVerifiedBadge}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        Verified
                      </div>
                    )}
                  </div>

                  {isEmailVerified && (
                    <button type="button" className={styles.btnChangeEmail} onClick={handleChangeEmail}>
                      Change email address
                    </button>
                  )}

                  {/* OTP Verification Box */}
                  {!isEmailVerified && otpSent && (
                    <div className={styles.otpVerificationBox}>
                      <div className={styles.otpBoxHeader}>
                        <span>✉️ Enter 6-Digit Code Sent to {formData.email}</span>
                      </div>

                      <p style={{ margin: '0 0 10px 0', fontSize: '0.78rem', color: 'rgba(232, 224, 208, 0.7)', lineHeight: 1.4 }}>
                        Check your Gmail inbox (or spam folder) for the 6-digit code, or click the one-click link inside the email to verify instantly.
                      </p>

                      <div className={styles.otpInputsRow}>
                        <input
                          className={styles.otpInput}
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="123456"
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
                          {isVerifyingOtp ? 'Checking…' : 'Confirm Code'}
                        </button>
                      </div>

                      {otpMessage && (
                        <div className={`${styles.otpStatusMsg} ${otpMessage.type === 'success' ? styles.otpStatusSuccess : otpMessage.type === 'error' ? styles.otpStatusError : styles.otpStatusInfo}`}>
                          {otpMessage.text}
                        </div>
                      )}

                      <div className={styles.otpResendText}>
                        <span>Didn't receive code? Check spam folder.</span>
                        {resendCooldown > 0 ? (
                          <span>Resend available in {resendCooldown}s</span>
                        ) : (
                          <button type="button" className={styles.btnResendCode} onClick={handleSendOtp} disabled={isSendingOtp}>
                            Resend Code Now
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {errors.email && <div className={styles.errMsg} style={{ display: 'block' }}>Please enter a valid email address.</div>}
                  {errors.emailNotVerified && !isEmailVerified && (
                    <div className={styles.errMsg} style={{ display: 'block', color: '#f87171' }}>
                      ⚠️ Please click <strong>"Verify Email"</strong> and enter the 6-digit code sent to your Gmail to verify your identity.
                    </div>
                  )}

                  {otpMessage && (!otpSent || isEmailVerified) && (
                    <div className={`${styles.otpStatusMsg} ${otpMessage.type === 'success' ? styles.otpStatusSuccess : otpMessage.type === 'error' ? styles.otpStatusError : styles.otpStatusInfo}`} style={{ marginTop: '0.6rem' }}>
                      {otpMessage.text}
                    </div>
                  )}
                </div>

                <div className={styles.formRow2}>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Contact Number <span className={styles.req}>*</span></label>
                    <input className={`${styles.formInput} ${errors.phone ? styles.formInputErr : ''}`} type="tel" placeholder="e.g. 0917-123-4567" value={formData.phone} onChange={e => handleInputChange('phone', e.target.value)} />
                    {errors.phone && <div className={styles.errMsg} style={{ display: 'block' }}>Please enter a valid phone number.</div>}
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Relationship to Deceased <span className={styles.req}>*</span></label>
                    <select className={`${styles.formSelect} ${errors.relation ? styles.formSelectErr : ''}`} value={formData.relation} onChange={e => handleInputChange('relation', e.target.value)}>
                      <option value="" disabled>Select relationship…</option>
                      <option>Spouse</option>
                      <option>Child / Son / Daughter</option>
                      <option>Parent</option>
                      <option>Sibling</option>
                      <option>Grandchild</option>
                      <option>Other Relative</option>
                      <option>Legal Representative</option>
                    </select>
                    {errors.relation && <div className={styles.errMsg} style={{ display: 'block' }}>Please select your relationship.</div>}
                  </div>
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Home Address</label>
                  <input className={styles.formInput} type="text" placeholder="Barangay, Municipality, Province" value={formData.address} onChange={e => handleInputChange('address', e.target.value)} />
                </div>
                <label className={styles.consentBox}>
                  <input type="checkbox" checked={formData.smsInfo} onChange={e => handleInputChange('smsInfo', e.target.checked)} />
                  <span className={styles.consentText}>I agree to receive SMS and Email notifications regarding my inquiry status... <span className={styles.req}>*</span></span>
                </label>
                {errors.smsInfo && <div className={styles.errMsg} style={{ display: 'block' }}>You must agree to receive notifications.</div>}
              </div>
            </div>
            <div className={styles.formNav}>
              <button className={styles.btnNext} onClick={goToStep2}>Continue to Inquiry Details <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 12h14M12 5l7 7-7 7" /></svg></button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div>
            <div className={styles.sectionBadge}><div className={styles.sectionBadgeNum}>2</div> INQUIRY DETAILS</div>
            <div className={styles.sectionHeading}>Inquiry Purpose</div>
            <div className={styles.sectionSubheading}>Select your reason for visiting and provide details about the deceased.</div>
            <div className={styles.formCard}>
              <div className={styles.formGrid}>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Inquiry Category <span className={styles.req}>*</span></label>
                  <div className={styles.reasonGrid}>
                    {[
                      { icon: '💳', title: 'PAYMENT INQUIRIES', value: 'Payment Inquiries', desc: 'Payment-related questions and concerns' },
                      { icon: '⚰️', title: 'BURIAL', value: 'Burial', desc: 'Burial or interment service assistance' },
                      { icon: '📜', title: 'CERTIFICATE FOR TRANSFER', value: 'Certificate for Transfer', desc: 'Request certificate for transfer of remains' },
                      { icon: '💬', title: 'OTHER INQUIRIES', value: 'Other Inquiries', desc: 'General questions or other concerns' }
                    ].map(r => (
                      <div key={r.value} className={`${styles.reasonCard} ${formData.reason === r.value ? styles.reasonCardSelected : ''}`} onClick={() => handleInputChange('reason', r.value)}>
                        <div className={styles.reasonIcon}>{r.icon}</div>
                        <div className={styles.reasonTitle}>{r.title}</div>
                        <div className={styles.reasonDesc}>{r.desc}</div>
                      </div>
                    ))}
                  </div>
                  {errors.reason && <div className={styles.reasonErr} style={{ display: 'block' }}>Please select an inquiry category.</div>}
                </div>
                <div className={styles.formRow2}>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Name of Deceased</label>
                    <input className={styles.formInput} type="text" placeholder="Full name" value={formData.deceased} onChange={e => handleInputChange('deceased', e.target.value)} />
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Plot / Section (if known)</label>
                    <input className={styles.formInput} type="text" placeholder="e.g. Section A · A-12" value={formData.plot} onChange={e => handleInputChange('plot', e.target.value)} />
                  </div>
                </div>

                {/* Required Document: Death Certificate */}
                <div className={styles.docSection}>
                  <div className={styles.docSectionHeader}>
                    <div className={styles.docSectionTitle}>
                      <span>📜 Required Document: Death Certificate</span>
                      <span className={styles.req}>*</span>
                    </div>
                    <div className={styles.docSectionDesc}>
                      Please provide proof of the deceased person's death by uploading a scanned copy / photo or by choosing to personally bring the physical document to the Cemetery Office.
                    </div>
                  </div>

                  {/* Submission Options Selector */}
                  <div className={styles.docOptionsGrid}>
                    <div
                      className={`${styles.docOptionCard} ${deathCertMethod === 'UPLOAD' ? styles.docOptionCardSelected : ''}`}
                      onClick={() => {
                        setDeathCertMethod('UPLOAD');
                        setPhysicalAgreed(false);
                      }}
                      role="button"
                    >
                      {deathCertMethod === 'UPLOAD' && <div className={styles.docOptionSelectedBadge}>✓</div>}
                      <div className={styles.docOptionHeader}>
                        <span className={styles.docOptionIcon}>📤</span>
                        <span className={styles.docOptionTitle}>Option A: Upload Copy</span>
                      </div>
                      <div className={styles.docOptionDesc}>
                        Upload a scanned copy or clear photo (PDF, JPG, PNG).
                      </div>
                    </div>

                    <div
                      className={`${styles.docOptionCard} ${deathCertMethod === 'PHYSICAL' ? styles.docOptionCardSelected : ''}`}
                      onClick={() => {
                        handleSelectPhysical(true);
                      }}
                      role="button"
                    >
                      {deathCertMethod === 'PHYSICAL' && <div className={styles.docOptionSelectedBadge}>✓</div>}
                      <div className={styles.docOptionHeader}>
                        <span className={styles.docOptionIcon}>🏢</span>
                        <span className={styles.docOptionTitle}>Option B: Bring Physical Copy</span>
                      </div>
                      <div className={styles.docOptionDesc}>
                        Present physical document to the Cemetery Office.
                      </div>
                    </div>
                  </div>

                  {/* Option A: Upload UI */}
                  {deathCertMethod === 'UPLOAD' && (
                    <div>
                      <input
                        type="file"
                        ref={fileInputRef}
                        style={{ display: 'none' }}
                        accept=".pdf,image/png,image/jpeg,image/jpg"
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
                        >
                          <div className={styles.uploadIcon}>
                            {isUploadingFile ? '⏳' : '📁'}
                          </div>
                          <div className={styles.uploadPrompt}>
                            {isUploadingFile ? 'Uploading document to secure storage…' : 'Click to Browse or Drag & Drop Death Certificate'}
                          </div>
                          <div className={styles.uploadFormats}>
                            Supported formats: PDF, JPG, PNG · Maximum size: 15MB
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
                        <div className={styles.errMsg} style={{ display: 'block', color: '#f87171', marginTop: '6px' }}>
                          ⚠️ {uploadError}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Option B: Physical Submission UI */}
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
                          "I will personally bring the Death Certificate to the Cemetery Office."
                        </span>
                      </label>
                      <div className={styles.physicalNoticeInfo}>
                        <strong>⚠️ Notice for Physical Verification:</strong> Please bring the original or certified true copy of the Death Certificate to the Jasaan Cemetery Office (Municipal Hall, MEEDO Office) during official office hours (Mon–Fri, 8:00 AM – 5:00 PM). The cemetery administrator will inspect and confirm the document to complete your inquiry verification.
                      </div>
                    </div>
                  )}

                  {/* Validation Error Message */}
                  {errors.deathCert && (
                    <div className={styles.errMsg} style={{ display: 'block', color: '#f87171', marginTop: '8px' }}>
                      ⚠️ {errors.deathCert}
                    </div>
                  )}
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Additional Notes</label>
                  <textarea className={styles.formTextarea} placeholder="Notes" value={formData.notes} onChange={e => handleInputChange('notes', e.target.value)}></textarea>
                </div>
              </div>
            </div>
            <div className={styles.formNav}>
              <button className={styles.btnPrev} onClick={() => setStep(1)} disabled={isSubmitting}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 12H5M12 5l-7 7 7 7" /></svg> Back to Personal Info</button>
              <button className={styles.btnNext} onClick={goToStep3} disabled={isSubmitting}>
                Continue to Review & Confirm <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div>
            <div className={styles.sectionBadge}><div className={styles.sectionBadgeNum}>3</div> REVIEW & SUBMIT</div>
            <div className={styles.sectionHeading}>Confirm Details</div>
            <div className={styles.sectionSubheading}>Please review all information before submitting your inquiry request.</div>
            <div className={styles.reviewGrid}>
              <div className={styles.reviewBlock}>
                <div className={styles.reviewBlockTitle}>PERSONAL INFORMATION</div>
                <div className={styles.reviewRow}><div className={styles.reviewKey}>Full Name</div><div className={styles.reviewVal}>{formData.firstName} {formData.lastName}</div></div>
                <div className={styles.reviewRow}><div className={styles.reviewKey}>Email</div><div className={styles.reviewVal}>{formData.email} <span style={{ color: '#86efac', fontSize: '0.75rem' }}>(✓ Verified)</span></div></div>
                <div className={styles.reviewRow}><div className={styles.reviewKey}>Contact</div><div className={styles.reviewVal}>{formData.phone}</div></div>
                <div className={styles.reviewRow}><div className={styles.reviewKey}>Relationship</div><div className={styles.reviewVal}>{formData.relation}</div></div>
                <div className={styles.reviewRow}><div className={styles.reviewKey}>Address</div><div className={styles.reviewVal}>{formData.address || 'Not provided'}</div></div>
                <div className={styles.reviewRow}><div className={styles.reviewKey}>Notifications</div><div className={styles.reviewVal}>Email & SMS Verified</div></div>
              </div>
              <div className={styles.reviewBlock}>
                <div className={styles.reviewBlockTitle}>INQUIRY DETAILS</div>
                <div className={styles.reviewRow}><div className={styles.reviewKey}>Inquiry Category</div><div className={styles.reviewVal}>{formData.reason}</div></div>
                <div className={styles.reviewRow}><div className={styles.reviewKey}>Deceased</div><div className={styles.reviewVal}>{formData.deceased || 'Not specified'}</div></div>
                <div className={styles.reviewRow}><div className={styles.reviewKey}>Plot</div><div className={styles.reviewVal}>{formData.plot || 'Not specified'}</div></div>
                <div className={styles.reviewRow}>
                  <div className={styles.reviewKey}>Death Certificate</div>
                  <div className={styles.reviewVal}>
                    {deathCertMethod === 'UPLOAD' ? (
                      <span style={{ color: '#86efac' }}>📄 Uploaded Copy ({uploadedFile?.name})</span>
                    ) : (
                      <span style={{ color: '#93c5fd' }}>🏢 Physical Submission (Will bring to Cemetery Office)</span>
                    )}
                  </div>
                </div>
                <div className={styles.reviewRow}>
                  <div className={styles.reviewKey}>Doc Status</div>
                  <div className={styles.reviewVal}>
                    {deathCertMethod === 'UPLOAD'
                      ? 'Pending Verification (To be inspected by Admin)'
                      : 'For Physical Submission (Bring original to Cemetery Office)'}
                  </div>
                </div>
                <div className={styles.reviewRow}><div className={styles.reviewKey}>Notes</div><div className={styles.reviewVal} style={{ fontSize: '0.8rem' }}>{formData.notes || 'None'}</div></div>
              </div>
            </div>
            {submitError && (
              <div style={{ margin: '16px 0', padding: '12px 16px', backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.4)', borderRadius: '8px', color: '#fca5a5', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span>⚠️</span>
                <span>{submitError}</span>
              </div>
            )}
            <div className={styles.formNav}>
              <button className={styles.btnPrev} disabled={isSubmitting} onClick={() => setStep(2)}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 12H5M12 5l-7 7 7 7" /></svg> Back to Inquiry Details</button>
              <button className={styles.btnSubmit} disabled={isSubmitting} onClick={handleFinalSubmit}>
                {isSubmitting ? (
                  <><svg className={styles.spin} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" /></svg> Submitting…</>
                ) : (
                  <><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 6L9 17l-5-5" /></svg> Submit Inquiry</>
                )}
              </button>
            </div>
          </div>
        )}


      </div>
    </div>
  );
}
