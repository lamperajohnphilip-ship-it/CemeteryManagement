'use client';

import { useState, useEffect, useMemo, type FormEvent, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import styles from './page.module.css';
import { BrandCrestIcon, EyeIcon, EyeOffIcon } from '../../../components/AdminIcons';
import SecurityCaptcha, { type ClientCaptchaPayload } from '../../../components/SecurityCaptcha';

function evaluateRecoveryPassword(pw: string) {
  const checks = {
    length: pw.length >= 12,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    number: /[0-9]/.test(pw),
    symbol: /[^A-Za-z0-9]/.test(pw),
  };
  const metCount = Object.values(checks).filter(Boolean).length;
  const label =
    pw.length === 0
      ? ''
      : metCount <= 2
        ? 'Weak'
        : metCount === 3
          ? 'Fair'
          : metCount === 4
            ? 'Good'
            : 'Strong';
  const level =
    pw.length === 0
      ? 'none'
      : metCount <= 2
        ? 'weak'
        : metCount === 3
          ? 'fair'
          : metCount === 4
            ? 'good'
            : 'strong';
  return {
    checks,
    allValid: metCount === 5,
    pct: pw.length === 0 ? 0 : Math.min(100, Math.round((metCount / 5) * 100)),
    label,
    level,
  };
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getSafeRedirectDestination(): string {
  if (typeof window === 'undefined') return '/admin/dashboard';
  const raw = new URLSearchParams(window.location.search).get('redirect');
  if (
    raw &&
    raw.startsWith('/admin/') &&
    !raw.startsWith('//') &&
    !raw.includes('\\') &&
    raw !== '/admin-log'
  ) {
    return raw;
  }
  return '/admin/dashboard';
}

export default function AdminLoginPage() {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeBanner, setNoticeBanner] = useState<{ type: 'info' | 'success'; text: string } | null>(
    null
  );
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [isPending, setIsPending] = useState(false);
  const [systemLogo, setSystemLogo] = useState<string | null>(null);

  // CAPTCHA state for main login form
  const [loginCaptcha, setLoginCaptcha] = useState<ClientCaptchaPayload | null>(null);
  const [loginCaptchaReset, setLoginCaptchaReset] = useState(0);

  const router = useRouter();

  // ── 3-Step Recovery Gmail Forgot Password Modal State ────────────────────
  const [showResetModal, setShowResetModal] = useState(false);
  const [recoveryStep, setRecoveryStep] = useState<'loading' | 'unconfigured' | 'send' | 'verify' | 'reset'>('loading');
  const [recoveryMaskedEmail, setRecoveryMaskedEmail] = useState('');
  const [recoveryUnconfiguredMsg, setRecoveryUnconfiguredMsg] = useState('');
  const [recoveryHasPendingCode, setRecoveryHasPendingCode] = useState(false);
  const [recoveryCooldown, setRecoveryCooldown] = useState(0);
  const [recoveryOtpCode, setRecoveryOtpCode] = useState('');
  const [recoveryNewPassword, setRecoveryNewPassword] = useState('');
  const [recoveryConfirmPassword, setRecoveryConfirmPassword] = useState('');
  const [showRecoveryNewPw, setShowRecoveryNewPw] = useState(false);
  const [showRecoveryConfirmPw, setShowRecoveryConfirmPw] = useState(false);
  const [resetCaptcha, setResetCaptcha] = useState<ClientCaptchaPayload | null>(null);
  const [resetCaptchaReset, setResetCaptchaReset] = useState(0);
  const [resetMsg, setResetMsg] = useState('');
  const [resetError, setResetError] = useState('');
  const [resetLoading, setResetLoading] = useState(false);

  const recoveryPwStrength = useMemo(
    () => evaluateRecoveryPassword(recoveryNewPassword),
    [recoveryNewPassword]
  );
  const recoveryPwMatch =
    Boolean(recoveryNewPassword) && recoveryNewPassword === recoveryConfirmPassword;

  // Clear any legacy persistent profile & read status query banner (reset/expired/session_ended)
  useEffect(() => {
    let active = true;
    try {
      localStorage.removeItem('adminProfile');
      sessionStorage.removeItem('eternalrest_admin_tab_session');
    } catch {}

    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const resetParam = sp.get('reset');
      const reasonParam = sp.get('reason');
      if (resetParam === 'success') {
        setNoticeBanner({
          type: 'success',
          text: 'Your admin password has been successfully changed. Please log in using your new password.',
        });
      } else if (reasonParam === 'expired') {
        setNoticeBanner({
          type: 'info',
          text: 'Your administrator session expired. Please sign in again to continue.',
        });
      } else if (reasonParam === 'session_ended') {
        setNoticeBanner({
          type: 'info',
          text: 'Automatic login is disabled. Please enter your credentials to start a new session.',
        });
      }
    }

    fetch('/api/settings/public', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (active && data && typeof data.systemLogo === 'string' && data.systemLogo.trim()) {
          setSystemLogo(data.systemLogo);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  // Tick down login lockout timer
  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = setInterval(() => {
      setLockoutSeconds((prev) => {
        if (prev <= 1) {
          setErrorMsg('');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutSeconds]);

  // Tick down recovery OTP 60-second resend cooldown
  useEffect(() => {
    if (recoveryCooldown <= 0) return;
    const timer = setInterval(() => {
      setRecoveryCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [recoveryCooldown]);

  // Close recovery modal on Escape key
  useEffect(() => {
    if (!showResetModal) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !resetLoading) {
        setShowResetModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showResetModal, resetLoading]);

  // Deter casual browser inspection (right-click & DevTools/view-source shortcuts) on the login page
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      const key = (e.key || '').toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      const isBlockedShortcut =
        e.key === 'F12' ||
        (ctrlOrMeta && e.shiftKey && (key === 'i' || key === 'j' || key === 'c')) ||
        (ctrlOrMeta && e.altKey && (key === 'i' || key === 'j' || key === 'c' || key === 'u')) ||
        (ctrlOrMeta && key === 'u');

      if (isBlockedShortcut) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    document.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, []);

  const handlePasswordKeyState = (e: KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  };

  const handleLogin = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (isPending || lockoutSeconds > 0) return;

    if (!identifier.trim() || !password) {
      setErrorMsg('Please enter your administrator email/username and password.');
      return;
    }

    if (!loginCaptcha || !loginCaptcha.token) {
      setErrorMsg('Please complete the security CAPTCHA verification before signing in.');
      return;
    }

    setIsPending(true);
    setErrorMsg('');

    try {
      const { loginAdmin } = await import('../../actions/auth');
      const result: {
        success: boolean;
        admin?: { id: string; name: string; email: string; role: string };
        error?: string;
        locked?: boolean;
        retryAfterSeconds?: number;
        captchaFailed?: boolean;
      } = await loginAdmin(identifier.trim(), password, loginCaptcha);

      if (result.success && result.admin) {
        // Mark active browser-tab session ONLY in sessionStorage (cleared on browser close; never auto-logs in)
        try {
          localStorage.removeItem('adminProfile');
          sessionStorage.setItem('eternalrest_admin_tab_session', '1');
        } catch {}

        router.replace(getSafeRedirectDestination());
      } else {
        // Always generate a brand-new single-use CAPTCHA after any failed attempt
        setLoginCaptcha(null);
        setLoginCaptchaReset((c) => c + 1);

        if (
          result.locked &&
          typeof result.retryAfterSeconds === 'number' &&
          result.retryAfterSeconds > 0
        ) {
          setLockoutSeconds(result.retryAfterSeconds);
        }
        setErrorMsg(result.error || 'Invalid email/username or password.');
      }
    } catch {
      setLoginCaptcha(null);
      setLoginCaptchaReset((c) => c + 1);
      setErrorMsg('Unable to reach the authentication service. Please try again.');
    } finally {
      setIsPending(false);
    }
  };

  const openRecoveryModal = async () => {
    setResetMsg('');
    setResetError('');
    setRecoveryOtpCode('');
    setRecoveryNewPassword('');
    setRecoveryConfirmPassword('');
    setShowRecoveryNewPw(false);
    setShowRecoveryConfirmPw(false);
    setResetCaptcha(null);
    setResetCaptchaReset((c) => c + 1);
    setRecoveryStep('loading');
    setShowResetModal(true);

    try {
      const { getAdminRecoveryInfo } = await import('../../actions/auth');
      const info = await getAdminRecoveryInfo();
      if (info.configured && info.maskedEmail) {
        setRecoveryMaskedEmail(info.maskedEmail);
        setRecoveryCooldown(info.cooldownSeconds || 0);
        setRecoveryHasPendingCode(Boolean(info.hasPendingCode));
        setRecoveryStep('send');
      } else {
        setRecoveryMaskedEmail('');
        setRecoveryUnconfiguredMsg(
          info.message ||
            'No verified recovery Gmail is configured in Admin Settings. Please contact the authorized system administrator or use the approved recovery procedure.'
        );
        setRecoveryStep('unconfigured');
      }
    } catch {
      setRecoveryUnconfiguredMsg('Unable to load password recovery configuration. Please try again.');
      setRecoveryStep('unconfigured');
    }
  };

  const handleSendRecoveryCode = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (resetLoading || recoveryCooldown > 0) return;

    if (!resetCaptcha || !resetCaptcha.token) {
      setResetError('Please complete the security CAPTCHA verification first.');
      return;
    }

    setResetLoading(true);
    setResetError('');
    setResetMsg('');
    try {
      const { sendAdminRecoveryOtp } = await import('../../actions/auth');
      const res = await sendAdminRecoveryOtp(resetCaptcha);
      setResetCaptcha(null);
      setResetCaptchaReset((c) => c + 1);

      if (res.success) {
        if (res.maskedEmail) setRecoveryMaskedEmail(res.maskedEmail);
        setRecoveryCooldown(res.cooldownSeconds || 60);
        setRecoveryHasPendingCode(true);
        setRecoveryOtpCode('');
        setResetMsg(res.message);
        setRecoveryStep('verify');
      } else if (res.alreadySent) {
        if (res.maskedEmail) setRecoveryMaskedEmail(res.maskedEmail);
        setRecoveryCooldown(res.cooldownSeconds || 60);
        setRecoveryHasPendingCode(true);
        setResetMsg(res.message);
        setRecoveryStep('verify');
      } else if (res.unconfigured) {
        setRecoveryUnconfiguredMsg(res.message);
        setRecoveryStep('unconfigured');
      } else {
        if (res.cooldownSeconds && res.cooldownSeconds > 0) {
          setRecoveryCooldown(res.cooldownSeconds);
        }
        setResetError(res.message || 'Unable to send verification code.');
      }
    } catch {
      setResetCaptcha(null);
      setResetCaptchaReset((c) => c + 1);
      setResetError('Network error. Please try again.');
    } finally {
      setResetLoading(false);
    }
  };

  const handleVerifyRecoveryCode = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (resetLoading) return;

    const cleanCode = recoveryOtpCode.trim().replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      setResetError('Please enter the 6-digit verification code sent to your Gmail.');
      return;
    }

    setResetLoading(true);
    setResetError('');
    try {
      const { verifyAdminRecoveryOtp } = await import('../../actions/auth');
      const res = await verifyAdminRecoveryOtp(cleanCode);

      if (res.success) {
        if (res.maskedEmail) setRecoveryMaskedEmail(res.maskedEmail);
        setResetMsg(res.message);
        setResetError('');
        setRecoveryOtpCode('');
        setRecoveryNewPassword('');
        setRecoveryConfirmPassword('');
        setRecoveryStep('reset');
      } else {
        setResetError(res.message || 'Invalid verification code.');
        if (res.invalidated) {
          setRecoveryOtpCode('');
          setRecoveryHasPendingCode(false);
        }
      }
    } catch {
      setResetError('Network error while verifying code. Please try again.');
    } finally {
      setResetLoading(false);
    }
  };

  const handleCompleteRecoveryReset = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (resetLoading) return;

    if (!recoveryPwStrength.allValid) {
      setResetError(
        'Password must be at least 12 characters and include uppercase, lowercase, a number, and a special character.'
      );
      return;
    }
    if (!recoveryPwMatch) {
      setResetError('Passwords do not match. Please re-enter to confirm.');
      return;
    }

    setResetLoading(true);
    setResetError('');
    try {
      const { completeAdminRecoveryPasswordReset } = await import('../../actions/auth');
      const res = await completeAdminRecoveryPasswordReset(
        recoveryNewPassword,
        recoveryConfirmPassword
      );

      if (res.success) {
        try {
          sessionStorage.removeItem('eternalrest_admin_tab_session');
          localStorage.removeItem('adminProfile');
        } catch {}
        setShowResetModal(false);
        setPassword('');
        setErrorMsg('');
        setLoginCaptcha(null);
        setLoginCaptchaReset((c) => c + 1);
        setNoticeBanner({
          type: 'success',
          text:
            res.message ||
            'Your admin password has been successfully changed. Please log in using your new password.',
        });
      } else {
        setResetError(res.message || 'Unable to save new password.');
        if (res.sessionExpired) {
          setRecoveryStep('send');
          setResetCaptcha(null);
          setResetCaptchaReset((c) => c + 1);
        }
      }
    } catch {
      setResetError('Network error while saving new password. Please try again.');
    } finally {
      setResetLoading(false);
    }
  };

  return (
    <div className={styles.loginPage}>
      <div className={styles.loginBg} aria-hidden="true" />

      {/* ── Left Emerald Brand Panel ── */}
      <aside className={styles.loginLeft}>
        <div className={styles.leftPattern} aria-hidden="true" />

        <div className={styles.leftTop}>
          <Link href="/" className={styles.backLink}>
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
            <span>Back to Public Portal</span>
          </Link>
        </div>

        <div className={styles.leftBody}>
          <div className={styles.emblem}>
            <div className={styles.emblemSeal}>
              {systemLogo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={systemLogo} alt="Municipal Seal" className={styles.emblemLogoImg} />
              ) : (
                <BrandCrestIcon size={26} />
              )}
            </div>
            <div className={styles.emblemText}>
              <h1>Eternal Rest</h1>
              <p>Municipality of Jasaan · Misamis Oriental</p>
            </div>
          </div>

          <div className={styles.tagline}>
            <h2>
              Preserving <em>Memory.</em>
              <br />
              Dignifying <em>Rest.</em>
            </h2>
            <p>
              Official MEEDO administrative portal for managing cemetery records, grave plot
              allocations, burial inquiries, rental ledgers, and family SMS notifications.
            </p>
          </div>
        </div>

        <div className={styles.leftFooter}>
          <span>© {new Date().getFullYear()} Municipality of Jasaan · MEEDO Cemetery Office</span>
        </div>
      </aside>

      {/* ── Right Sign-In Form Surface ── */}
      <main className={styles.loginRight}>
        <div className={styles.formContainer}>
          <div className={styles.formHead}>
            <span className={styles.labelTag}>
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
              <span>Authorized Admin Access</span>
            </span>
            <h3>Administrator Sign In</h3>
            <p>Enter your municipal credentials and complete security verification to sign in.</p>
          </div>

          {noticeBanner && (
            <div
              className={
                noticeBanner.type === 'success' ? styles.successBanner : styles.infoBanner
              }
              role="status"
              aria-live="polite"
            >
              <span>{noticeBanner.text}</span>
            </div>
          )}

          {lockoutSeconds > 0 && (
            <div className={styles.lockoutBanner} role="alert" aria-live="polite">
              <div className={styles.lockoutIcon} aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
              </div>
              <div className={styles.lockoutBody}>
                <strong>Sign-in Temporarily Locked</strong>
                <span>
                  Too many failed attempts. Try again in{' '}
                  <code className={styles.lockoutTimer}>{formatCountdown(lockoutSeconds)}</code>.
                </span>
              </div>
            </div>
          )}

          <form onSubmit={handleLogin} autoComplete="off" noValidate>
            <div className={styles.fg}>
              <label htmlFor="admin-identifier">Admin Email or Username</label>
              <div className={styles.fi}>
                <span className={styles.fiLeadIco} aria-hidden="true">
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
                    <polyline points="22,6 12,13 2,6" />
                  </svg>
                </span>
                <input
                  id="admin-identifier"
                  name="username"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="admin@jasaan.gov.ph"
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  disabled={isPending || lockoutSeconds > 0}
                  aria-invalid={Boolean(errorMsg)}
                />
              </div>
            </div>

            <div className={styles.fg}>
              <div className={styles.labelRow}>
                <label htmlFor="admin-password">Password</label>
                {capsLockOn && (
                  <span className={styles.capsBadge} role="status">
                    Caps Lock is ON
                  </span>
                )}
              </div>
              <div className={styles.fi}>
                <span className={styles.fiLeadIco} aria-hidden="true">
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                </span>
                <input
                  id="admin-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="off"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  onKeyUp={handlePasswordKeyState}
                  onKeyDown={handlePasswordKeyState}
                  disabled={isPending || lockoutSeconds > 0}
                  aria-invalid={Boolean(errorMsg)}
                  className={styles.inputWithTrailing}
                />
                <button
                  type="button"
                  className={styles.fiToggleBtn}
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  title={showPassword ? 'Hide password' : 'Show password'}
                  disabled={isPending}
                >
                  {showPassword ? (
                    <svg
                      width="17"
                      height="17"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  ) : (
                    <svg
                      width="17"
                      height="17"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            {/* Backend-Enforced CAPTCHA Verification */}
            <SecurityCaptcha
              action="admin_login"
              resetSignal={loginCaptchaReset}
              disabled={isPending || lockoutSeconds > 0}
              onChange={(payload) => {
                setLoginCaptcha(payload);
                if (errorMsg) setErrorMsg('');
              }}
            />

            <div className={styles.frow}>
              <span className={styles.sessionPolicyHint}>
                Session expires when browser closes
              </span>
              <button type="button" className={styles.flink} onClick={openRecoveryModal}>
                Forgot password?
              </button>
            </div>

            <button
              type="submit"
              className={styles.btnPrimary}
              disabled={isPending || lockoutSeconds > 0 || !loginCaptcha}
            >
              {isPending ? (
                <>
                  <span className={styles.spinner} aria-hidden="true" />
                  <span>Verifying Credentials…</span>
                </>
              ) : lockoutSeconds > 0 ? (
                <span>Locked ({formatCountdown(lockoutSeconds)})</span>
              ) : (
                <>
                  <span>Sign In to Admin Portal</span>
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <line x1="5" y1="12" x2="19" y2="12" />
                    <polyline points="12 5 19 12 12 19" />
                  </svg>
                </>
              )}
            </button>

            {errorMsg && lockoutSeconds === 0 && (
              <div className={styles.loginError} role="alert" aria-live="polite">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <span>{errorMsg}</span>
              </div>
            )}
          </form>

          <div className={styles.loginNotice}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={styles.noticeIco}
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="16" x2="12" y2="12" />
              <line x1="12" y1="8" x2="12.01" y2="8" />
            </svg>
            <span>
              This system is restricted to authorized MEEDO and municipal cemetery administrators.
              All sign-in attempts and administrative actions are recorded in the security audit
              log.
            </span>
          </div>
        </div>
      </main>

      {/* ── Secure 3-Step Recovery Gmail Modal (Registered Admin Settings Gmail Only) ── */}
      {showResetModal && (
        <div
          className={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget && !resetLoading) {
              setShowResetModal(false);
            }
          }}
        >
          <div
            className={styles.modalCard}
            role="dialog"
            aria-modal="true"
            aria-labelledby="recovery-modal-title"
          >
            <div className={styles.modalHeader}>
              <div>
                <h3 id="recovery-modal-title">Admin Password Recovery</h3>
                <p>
                  Verify access to the official recovery Gmail saved in Admin Settings before
                  creating a new administrator password.
                </p>
              </div>
              <button
                type="button"
                className={styles.modalCloseBtn}
                onClick={() => setShowResetModal(false)}
                disabled={resetLoading}
                aria-label="Close recovery dialog"
              >
                ✕
              </button>
            </div>

            {(recoveryStep === 'send' || recoveryStep === 'verify' || recoveryStep === 'reset') && (
              <div className={styles.recoveryStepper} aria-label="Password recovery progress">
                <span
                  className={`${styles.recoveryStep} ${
                    recoveryStep === 'send' ? styles.recoveryStepActive : styles.recoveryStepDone
                  }`}
                >
                  <span className={styles.recoveryStepNum}>
                    {recoveryStep === 'send' ? '1' : '✓'}
                  </span>
                  <span>Send Code</span>
                </span>
                <span className={styles.recoveryStepLine} aria-hidden="true" />
                <span
                  className={`${styles.recoveryStep} ${
                    recoveryStep === 'verify'
                      ? styles.recoveryStepActive
                      : recoveryStep === 'reset'
                        ? styles.recoveryStepDone
                        : ''
                  }`}
                >
                  <span className={styles.recoveryStepNum}>
                    {recoveryStep === 'reset' ? '✓' : '2'}
                  </span>
                  <span>Verify Gmail</span>
                </span>
                <span className={styles.recoveryStepLine} aria-hidden="true" />
                <span
                  className={`${styles.recoveryStep} ${
                    recoveryStep === 'reset' ? styles.recoveryStepActive : ''
                  }`}
                >
                  <span className={styles.recoveryStepNum}>3</span>
                  <span>New Password</span>
                </span>
              </div>
            )}

            {recoveryStep === 'loading' && (
              <div className={styles.modalForm}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 0' }}>
                  <span className={styles.spinnerDark} aria-hidden="true" />
                  <span className={styles.resetPostHint}>
                    Loading registered recovery email from Admin Settings…
                  </span>
                </div>
              </div>
            )}

            {recoveryStep === 'unconfigured' && (
              <div className={styles.modalForm}>
                <div className={styles.recoveryWarnBox} role="alert">
                  {recoveryUnconfiguredMsg}
                </div>
                <div className={styles.modalActions}>
                  <button
                    type="button"
                    onClick={() => setShowResetModal(false)}
                    className={styles.modalBtnPrimary}
                  >
                    Back to Sign In
                  </button>
                </div>
              </div>
            )}

            {recoveryStep === 'send' && (
              <form onSubmit={handleSendRecoveryCode} className={styles.modalForm} noValidate>
                <div className={styles.recoveryEmailCard}>
                  <span className={styles.recoveryEmailLabel}>Registered recovery email</span>
                  <span className={styles.recoveryEmailValue}>{recoveryMaskedEmail}</span>
                  <span className={styles.recoveryEmailHint}>
                    Only the verified Gmail saved in Admin Settings can receive recovery codes.
                  </span>
                </div>

                <SecurityCaptcha
                  action="admin_forgot_password"
                  resetSignal={resetCaptchaReset}
                  disabled={resetLoading}
                  onChange={(payload) => {
                    setResetCaptcha(payload);
                    if (resetError) setResetError('');
                  }}
                />

                {recoveryHasPendingCode && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className={styles.recoveryInlineBtn}
                      onClick={() => {
                        setResetError('');
                        setRecoveryStep('verify');
                      }}
                    >
                      Already received a 6-digit code? Enter it →
                    </button>
                  </div>
                )}

                <div className={styles.modalActions}>
                  <button
                    type="button"
                    onClick={() => setShowResetModal(false)}
                    disabled={resetLoading}
                    className={styles.modalBtnGhost}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={resetLoading || recoveryCooldown > 0 || !resetCaptcha}
                    className={styles.modalBtnPrimary}
                  >
                    {resetLoading
                      ? 'Sending Code…'
                      : recoveryCooldown > 0
                        ? `Resend Code (${recoveryCooldown}s)`
                        : 'Send Verification Code'}
                  </button>
                </div>
              </form>
            )}

            {recoveryStep === 'verify' && (
              <form onSubmit={handleVerifyRecoveryCode} className={styles.modalForm} noValidate>
                {resetMsg && (
                  <div className={styles.modalSuccess} role="status" aria-live="polite" style={{ marginTop: 0 }}>
                    {resetMsg}
                  </div>
                )}

                <div className={styles.recoveryEmailCard}>
                  <span className={styles.recoveryEmailLabel}>Verification code sent to</span>
                  <span className={styles.recoveryEmailValue}>{recoveryMaskedEmail}</span>
                  <span className={styles.recoveryEmailHint}>
                    Code expires in 5 minutes (maximum 5 attempts). Check Spam/Junk if not visible.
                  </span>
                </div>

                <div className={styles.modalField}>
                  <label htmlFor="recovery-otp-input">6-Digit Gmail Verification Code</label>
                  <input
                    id="recovery-otp-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="000000"
                    value={recoveryOtpCode}
                    onChange={(e) => {
                      setRecoveryOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                      if (resetError) setResetError('');
                    }}
                    disabled={resetLoading}
                    className={styles.recoveryOtpInput}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className={styles.recoveryInlineBtn}
                    disabled={resetLoading || recoveryCooldown > 0}
                    onClick={() => {
                      setResetError('');
                      setResetMsg('');
                      setResetCaptcha(null);
                      setResetCaptchaReset((c) => c + 1);
                      setRecoveryStep('send');
                    }}
                  >
                    {recoveryCooldown > 0
                      ? `Resend available in ${recoveryCooldown}s`
                      : 'Request a new code'}
                  </button>
                </div>

                <div className={styles.modalActions}>
                  <button
                    type="button"
                    onClick={() => setShowResetModal(false)}
                    disabled={resetLoading}
                    className={styles.modalBtnGhost}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={resetLoading || recoveryOtpCode.length !== 6}
                    className={styles.modalBtnPrimary}
                  >
                    {resetLoading ? 'Verifying…' : 'Verify Code'}
                  </button>
                </div>
              </form>
            )}

            {recoveryStep === 'reset' && (
              <form onSubmit={handleCompleteRecoveryReset} className={styles.modalForm} noValidate>
                <div className={styles.modalSuccess} role="status" style={{ marginTop: 0 }}>
                  Gmail verified ({recoveryMaskedEmail}). Create a strong new administrator password.
                </div>

                <div className={styles.modalField}>
                  <label htmlFor="recovery-new-password">New Password</label>
                  <div className={styles.modalPasswordWrap}>
                    <input
                      id="recovery-new-password"
                      type={showRecoveryNewPw ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="Minimum 12 characters"
                      value={recoveryNewPassword}
                      onChange={(e) => {
                        setRecoveryNewPassword(e.target.value);
                        if (resetError) setResetError('');
                      }}
                      disabled={resetLoading}
                      className={styles.modalInput}
                    />
                    <button
                      type="button"
                      className={styles.modalEyeBtn}
                      onClick={() => setShowRecoveryNewPw((v) => !v)}
                      aria-label={showRecoveryNewPw ? 'Hide new password' : 'Show new password'}
                    >
                      {showRecoveryNewPw ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                    </button>
                  </div>

                  {recoveryNewPassword && (
                    <div className={styles.strengthRow}>
                      <div className={styles.strengthTrack}>
                        <div
                          className={`${styles.strengthFill} ${
                            styles[`strength_${recoveryPwStrength.level}`] || ''
                          }`}
                          style={{ width: `${recoveryPwStrength.pct}%` }}
                        />
                      </div>
                      <span
                        className={`${styles.strengthLabel} ${
                          styles[`strengthText_${recoveryPwStrength.level}`] || ''
                        }`}
                      >
                        {recoveryPwStrength.label}
                      </span>
                    </div>
                  )}

                  <div className={styles.reqGrid}>
                    <span className={recoveryPwStrength.checks.length ? styles.reqMet : styles.reqUnmet}>
                      {recoveryPwStrength.checks.length ? '✓' : '○'} 12+ characters
                    </span>
                    <span className={recoveryPwStrength.checks.upper ? styles.reqMet : styles.reqUnmet}>
                      {recoveryPwStrength.checks.upper ? '✓' : '○'} Uppercase letter
                    </span>
                    <span className={recoveryPwStrength.checks.lower ? styles.reqMet : styles.reqUnmet}>
                      {recoveryPwStrength.checks.lower ? '✓' : '○'} Lowercase letter
                    </span>
                    <span className={recoveryPwStrength.checks.number ? styles.reqMet : styles.reqUnmet}>
                      {recoveryPwStrength.checks.number ? '✓' : '○'} At least one number
                    </span>
                    <span className={recoveryPwStrength.checks.symbol ? styles.reqMet : styles.reqUnmet}>
                      {recoveryPwStrength.checks.symbol ? '✓' : '○'} Special character
                    </span>
                    <span className={recoveryPwMatch ? styles.reqMet : styles.reqUnmet}>
                      {recoveryPwMatch ? '✓' : '○'} Passwords match
                    </span>
                  </div>
                </div>

                <div className={styles.modalField}>
                  <label htmlFor="recovery-confirm-password">Confirm New Password</label>
                  <div className={styles.modalPasswordWrap}>
                    <input
                      id="recovery-confirm-password"
                      type={showRecoveryConfirmPw ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="Re-enter new password"
                      value={recoveryConfirmPassword}
                      onChange={(e) => {
                        setRecoveryConfirmPassword(e.target.value);
                        if (resetError) setResetError('');
                      }}
                      disabled={resetLoading}
                      className={styles.modalInput}
                    />
                    <button
                      type="button"
                      className={styles.modalEyeBtn}
                      onClick={() => setShowRecoveryConfirmPw((v) => !v)}
                      aria-label={showRecoveryConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                    >
                      {showRecoveryConfirmPw ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                    </button>
                  </div>
                </div>

                <div className={styles.modalActions}>
                  <button
                    type="button"
                    onClick={() => setShowResetModal(false)}
                    disabled={resetLoading}
                    className={styles.modalBtnGhost}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={resetLoading || !recoveryPwStrength.allValid || !recoveryPwMatch}
                    className={styles.modalBtnPrimary}
                  >
                    {resetLoading ? 'Saving Password…' : 'Save New Password'}
                  </button>
                </div>
              </form>
            )}

            {resetError && (
              <div className={styles.modalError} role="alert" aria-live="polite">
                {resetError}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
