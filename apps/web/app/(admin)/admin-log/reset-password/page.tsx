'use client';

import { useState, useEffect, useMemo, type FormEvent, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import styles from '../page.module.css';
import { BrandCrestIcon } from '../../../../components/AdminIcons';

function evaluateResetPasswordStrength(pw: string) {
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

export default function AdminResetPasswordPage() {
  const router = useRouter();
  const [token, setToken] = useState('');
  const [sessionMode, setSessionMode] = useState<'token' | 'otp_session'>('token');
  const [validating, setValidating] = useState(true);
  const [tokenValid, setTokenValid] = useState(false);
  const [tokenError, setTokenError] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [systemLogo, setSystemLogo] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');

  const strength = useMemo(() => evaluateResetPasswordStrength(newPassword), [newPassword]);
  const passwordsMatch = Boolean(newPassword) && newPassword === confirmPassword;

  useEffect(() => {
    let active = true;

    fetch('/api/settings/public', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (active && data && typeof data.systemLogo === 'string' && data.systemLogo.trim()) {
          setSystemLogo(data.systemLogo);
        }
      })
      .catch(() => {});

    if (typeof window === 'undefined') return;
    const rawToken = new URLSearchParams(window.location.search).get('token')?.trim() || '';

    // Scrub reset token from browser URL bar & history immediately after reading
    if (window.location.search) {
      window.history.replaceState({}, '', '/admin-log/reset-password');
    }

    if (!rawToken) {
      // No link token — strictly verify backend HttpOnly OTP recovery session before allowing access
      import('../../../actions/auth')
        .then(({ getAdminRecoverySessionStatus }) => getAdminRecoverySessionStatus())
        .then((res) => {
          if (!active) return;
          if (res.valid) {
            setSessionMode('otp_session');
            setTokenValid(true);
            setMaskedEmail(res.maskedEmail || '');
          } else {
            setTokenValid(false);
            setTokenError(
              res.message ||
                'Gmail verification is required before resetting the administrator password. Please use Forgot Password on the Admin Login page.'
            );
          }
        })
        .catch(() => {
          if (!active) return;
          setTokenValid(false);
          setTokenError('Unable to verify recovery session. Please start from Admin Login.');
        })
        .finally(() => {
          if (active) setValidating(false);
        });
      return () => {
        active = false;
      };
    }

    setSessionMode('token');
    setToken(rawToken);
    import('../../../actions/auth')
      .then(({ validatePasswordResetToken }) => validatePasswordResetToken(rawToken))
      .then((res) => {
        if (!active) return;
        if (res.valid) {
          setTokenValid(true);
          setMaskedEmail(res.maskedEmail || '');
        } else {
          setTokenValid(false);
          setTokenError(
            res.message || 'This password reset link is invalid or has expired.'
          );
        }
      })
      .catch(() => {
        if (!active) return;
        setTokenValid(false);
        setTokenError('Unable to verify your password reset link. Please try again.');
      })
      .finally(() => {
        if (active) setValidating(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const handlePasswordKeyState = (e: KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || !tokenValid || (sessionMode === 'token' && !token)) return;

    if (!strength.allValid) {
      setSubmitError(
        'Password must be at least 12 characters and include uppercase, lowercase, a number, and a special character.'
      );
      return;
    }

    if (!passwordsMatch) {
      setSubmitError('Passwords do not match. Please re-enter to confirm.');
      return;
    }

    setSubmitting(true);
    setSubmitError('');
    setSubmitSuccess('');

    try {
      const authActions = await import('../../../actions/auth');
      const res =
        sessionMode === 'otp_session'
          ? await authActions.completeAdminRecoveryPasswordReset(newPassword, confirmPassword)
          : await authActions.resetPasswordWithToken(token, newPassword, confirmPassword);
      if (res.success) {
        try {
          sessionStorage.removeItem('eternalrest_admin_tab_session');
          localStorage.removeItem('adminProfile');
        } catch {}
        setSubmitSuccess(
          res.message ||
            'Your admin password has been successfully changed. Please log in using your new password.'
        );
        setNewPassword('');
        setConfirmPassword('');
        setTimeout(() => {
          router.replace('/admin-log?reset=success');
        }, 2000);
      } else {
        setSubmitError(res.message || 'Unable to reset password. Please try again.');
      }
    } catch {
      setSubmitError('Network error while resetting password. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={styles.loginPage}>
      <div className={styles.loginBg} aria-hidden="true" />

      <aside className={styles.loginLeft}>
        <div className={styles.leftPattern} aria-hidden="true" />

        <div className={styles.leftTop}>
          <Link href="/admin-log" className={styles.backLink}>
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
            <span>Back to Admin Sign In</span>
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
              Account <em>Recovery.</em>
              <br />
              Protected <em>Access.</em>
            </h2>
            <p>
              Create a strong new administrator password. After resetting, all existing sessions
              are automatically signed out for your security.
            </p>
          </div>
        </div>

        <div className={styles.leftFooter}>
          <span>© {new Date().getFullYear()} Municipality of Jasaan · MEEDO Cemetery Office</span>
        </div>
      </aside>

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
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              <span>Secure Password Reset</span>
            </span>
            <h3>Set New Password</h3>
            <p>
              {maskedEmail
                ? `Resetting credentials for ${maskedEmail}.`
                : 'Verify your recovery link and set a strong new administrator password.'}
            </p>
          </div>

          {validating ? (
            <div className={styles.infoBanner} role="status">
              <span className={styles.spinnerDark} aria-hidden="true" />
              <span>Verifying your single-use password reset link…</span>
            </div>
          ) : !tokenValid ? (
            <div>
              <div className={styles.loginError} role="alert">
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
                <span>{tokenError}</span>
              </div>
              <div style={{ marginTop: 18 }}>
                <Link
                  href="/admin-log"
                  className={styles.btnPrimary}
                  style={{ textDecoration: 'none' }}
                >
                  <span>Return to Admin Sign In</span>
                </Link>
              </div>
            </div>
          ) : submitSuccess ? (
            <div>
              <div className={styles.successBanner} role="status" aria-live="polite">
                <span>✓ {submitSuccess}</span>
              </div>
              <div style={{ marginTop: 18 }}>
                <Link
                  href="/admin-log?reset=success"
                  className={styles.btnPrimary}
                  style={{ textDecoration: 'none' }}
                >
                  <span>Continue to Sign In</span>
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate>
              <div className={styles.fg}>
                <div className={styles.labelRow}>
                  <label htmlFor="reset-new-password">New Password</label>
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
                    id="reset-new-password"
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="At least 12 characters"
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (submitError) setSubmitError('');
                    }}
                    onKeyUp={handlePasswordKeyState}
                    onKeyDown={handlePasswordKeyState}
                    disabled={submitting}
                    className={styles.inputWithTrailing}
                  />
                  <button
                    type="button"
                    className={styles.fiToggleBtn}
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                    disabled={submitting}
                  >
                    {showNewPassword ? 'Hide' : 'Show'}
                  </button>
                </div>

                {newPassword.length > 0 && (
                  <div className={styles.strengthWrap}>
                    <div className={styles.strengthTrack}>
                      <div
                        className={`${styles.strengthFill} ${styles[`strength_${strength.level}`]}`}
                        style={{ width: `${strength.pct}%` }}
                      />
                    </div>
                    <span
                      className={`${styles.strengthLabel} ${styles[`strengthText_${strength.level}`]}`}
                    >
                      {strength.label}
                    </span>
                  </div>
                )}

                <div className={styles.reqGrid}>
                  <span className={strength.checks.length ? styles.reqMet : styles.reqUnmet}>
                    {strength.checks.length ? '✓' : '○'} 12+ characters
                  </span>
                  <span className={strength.checks.upper ? styles.reqMet : styles.reqUnmet}>
                    {strength.checks.upper ? '✓' : '○'} Uppercase (A–Z)
                  </span>
                  <span className={strength.checks.lower ? styles.reqMet : styles.reqUnmet}>
                    {strength.checks.lower ? '✓' : '○'} Lowercase (a–z)
                  </span>
                  <span className={strength.checks.number ? styles.reqMet : styles.reqUnmet}>
                    {strength.checks.number ? '✓' : '○'} Number (0–9)
                  </span>
                  <span className={strength.checks.symbol ? styles.reqMet : styles.reqUnmet}>
                    {strength.checks.symbol ? '✓' : '○'} Special (!@#$…)
                  </span>
                  <span className={passwordsMatch ? styles.reqMet : styles.reqUnmet}>
                    {passwordsMatch ? '✓' : '○'} Passwords match
                  </span>
                </div>
              </div>

              <div className={styles.fg}>
                <label htmlFor="reset-confirm-password">Confirm New Password</label>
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
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    </svg>
                  </span>
                  <input
                    id="reset-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Re-enter your new password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (submitError) setSubmitError('');
                    }}
                    disabled={submitting}
                    className={styles.inputWithTrailing}
                  />
                  <button
                    type="button"
                    className={styles.fiToggleBtn}
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={
                      showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                    }
                    disabled={submitting}
                  >
                    {showConfirmPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                className={styles.btnPrimary}
                disabled={submitting || !strength.allValid || !passwordsMatch}
              >
                {submitting ? (
                  <>
                    <span className={styles.spinner} aria-hidden="true" />
                    <span>Saving New Password…</span>
                  </>
                ) : (
                  <span>Save New Password</span>
                )}
              </button>

              {submitError && (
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
                  <span>{submitError}</span>
                </div>
              )}
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
