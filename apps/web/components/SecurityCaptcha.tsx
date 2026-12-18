'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import styles from './SecurityCaptcha.module.css';

export type ClientCaptchaProvider = 'turnstile' | 'recaptcha' | 'builtin';
export type ClientCaptchaAction = 'admin_login' | 'admin_forgot_password' | 'user_login';

export interface ClientCaptchaPayload {
  provider: ClientCaptchaProvider;
  token: string;
  answer?: string;
}

interface SecurityCaptchaProps {
  action: ClientCaptchaAction;
  resetSignal: number;
  disabled?: boolean;
  onChange: (payload: ClientCaptchaPayload | null) => void;
}

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        opts: {
          sitekey: string;
          theme?: 'light' | 'dark' | 'auto';
          action?: string;
          callback: (token: string) => void;
          'expired-callback': () => void;
          'error-callback': () => void;
        }
      ) => string;
      reset: (widgetId: string) => void;
      remove: (widgetId: string) => void;
    };
    grecaptcha?: {
      ready: (cb: () => void) => void;
      render: (
        el: HTMLElement,
        opts: {
          sitekey: string;
          theme?: 'light' | 'dark';
          callback: (token: string) => void;
          'expired-callback': () => void;
          'error-callback': () => void;
        }
      ) => number;
      reset: (widgetId: number) => void;
    };
  }
}

function loadExternalScript(src: string, id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('No document'));
      return;
    }
    const existing = document.getElementById(id) as HTMLScriptElement | null;
    if (existing) {
      if (existing.dataset.loaded === 'true') {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Script load error')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.id = id;
    script.src = src;
    script.async = true;
    script.defer = true;
    script.addEventListener(
      'load',
      () => {
        script.dataset.loaded = 'true';
        resolve();
      },
      { once: true }
    );
    script.addEventListener('error', () => reject(new Error('Script load error')), { once: true });
    document.head.appendChild(script);
  });
}

export default function SecurityCaptcha({
  action,
  resetSignal,
  disabled = false,
  onChange,
}: SecurityCaptchaProps) {
  const [provider, setProvider] = useState<ClientCaptchaProvider | null>(null);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [challengeToken, setChallengeToken] = useState<string>('');
  const [imageDataUri, setImageDataUri] = useState<string>('');
  const [answer, setAnswer] = useState<string>('');
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>('');

  const widgetContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);
  const recaptchaWidgetIdRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const fetchChallenge = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    setAnswer('');
    onChangeRef.current(null);

    try {
      const res = await fetch(
        `/api/auth/captcha/challenge?action=${encodeURIComponent(action)}&t=${Date.now()}`,
        { cache: 'no-store' }
      );
      if (!res.ok) {
        throw new Error('Could not load security CAPTCHA.');
      }
      const data = await res.json();

      if (data.provider === 'turnstile' && data.siteKey) {
        setProvider('turnstile');
        setSiteKey(data.siteKey);
        setChallengeToken('');
        setImageDataUri('');
        setExpiresAt(0);
      } else if (data.provider === 'recaptcha' && data.siteKey) {
        setProvider('recaptcha');
        setSiteKey(data.siteKey);
        setChallengeToken('');
        setImageDataUri('');
        setExpiresAt(0);
      } else if (data.provider === 'builtin' && data.token && data.imageDataUri) {
        setProvider('builtin');
        setSiteKey(null);
        setChallengeToken(data.token);
        setImageDataUri(data.imageDataUri);
        const exp = Number(data.expiresAt) || Date.now() + 180_000;
        setExpiresAt(exp);
        setSecondsLeft(Math.max(0, Math.ceil((exp - Date.now()) / 1000)));
      } else {
        throw new Error('Invalid CAPTCHA configuration returned by server.');
      }
    } catch {
      setLoadError('Unable to load security CAPTCHA. Click Refresh to retry.');
      onChangeRef.current(null);
    } finally {
      setLoading(false);
    }
  }, [action]);

  // Initial load + automatic refresh whenever parent bumps resetSignal (e.g. failed login / invalid code)
  useEffect(() => {
    if (provider === 'turnstile' && turnstileWidgetIdRef.current && window.turnstile && resetSignal > 0) {
      onChangeRef.current(null);
      try {
        window.turnstile.reset(turnstileWidgetIdRef.current);
      } catch {
        fetchChallenge();
      }
      return;
    }
    if (provider === 'recaptcha' && recaptchaWidgetIdRef.current !== null && window.grecaptcha && resetSignal > 0) {
      onChangeRef.current(null);
      try {
        window.grecaptcha.reset(recaptchaWidgetIdRef.current);
      } catch {
        fetchChallenge();
      }
      return;
    }
    fetchChallenge();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action, resetSignal]);

  // Render external Cloudflare Turnstile or Google reCAPTCHA widgets when active
  useEffect(() => {
    let cancelled = false;
    if (!siteKey || !widgetContainerRef.current) return;

    if (provider === 'turnstile') {
      loadExternalScript(
        'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
        'cf-turnstile-script'
      )
        .then(() => {
          if (cancelled || !widgetContainerRef.current || !window.turnstile) return;
          if (turnstileWidgetIdRef.current) {
            try {
              window.turnstile.remove(turnstileWidgetIdRef.current);
            } catch {}
            turnstileWidgetIdRef.current = null;
          }
          widgetContainerRef.current.innerHTML = '';
          turnstileWidgetIdRef.current = window.turnstile.render(widgetContainerRef.current, {
            sitekey: siteKey,
            theme: 'light',
            action,
            callback: (token: string) => {
              onChangeRef.current({ provider: 'turnstile', token });
            },
            'expired-callback': () => {
              onChangeRef.current(null);
            },
            'error-callback': () => {
              onChangeRef.current(null);
              setLoadError('CAPTCHA widget failed to verify. Please refresh and try again.');
            },
          });
        })
        .catch(() => {
          if (!cancelled) {
            setLoadError('Unable to reach Cloudflare Turnstile. Please check your connection.');
            onChangeRef.current(null);
          }
        });
    } else if (provider === 'recaptcha') {
      loadExternalScript(
        'https://www.google.com/recaptcha/api.js?render=explicit',
        'google-recaptcha-script'
      )
        .then(() => {
          if (cancelled || !widgetContainerRef.current || !window.grecaptcha) return;
          window.grecaptcha.ready(() => {
            if (cancelled || !widgetContainerRef.current || !window.grecaptcha) return;
            widgetContainerRef.current.innerHTML = '';
            recaptchaWidgetIdRef.current = window.grecaptcha.render(widgetContainerRef.current, {
              sitekey: siteKey,
              theme: 'light',
              callback: (token: string) => {
                onChangeRef.current({ provider: 'recaptcha', token });
              },
              'expired-callback': () => {
                onChangeRef.current(null);
              },
              'error-callback': () => {
                onChangeRef.current(null);
                setLoadError('reCAPTCHA verification failed. Please retry.');
              },
            });
          });
        })
        .catch(() => {
          if (!cancelled) {
            setLoadError('Unable to reach Google reCAPTCHA. Please check your connection.');
            onChangeRef.current(null);
          }
        });
    }

    return () => {
      cancelled = true;
      if (turnstileWidgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {}
        turnstileWidgetIdRef.current = null;
      }
    };
  }, [provider, siteKey, action]);

  // Expiration countdown for built-in cryptographic CAPTCHA
  useEffect(() => {
    if (provider !== 'builtin' || !expiresAt) return;
    const interval = setInterval(() => {
      const rem = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (rem === 0) {
        onChangeRef.current(null);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [provider, expiresAt]);

  const handleAnswerChange = (rawVal: string) => {
    const cleaned = rawVal.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    setAnswer(cleaned);
    if (cleaned.length === 6 && challengeToken && secondsLeft > 0) {
      onChangeRef.current({
        provider: 'builtin',
        token: challengeToken,
        answer: cleaned,
      });
    } else {
      onChangeRef.current(null);
    }
  };

  const isExpired = provider === 'builtin' && expiresAt > 0 && secondsLeft === 0;
  const isReady = provider === 'builtin' && answer.length === 6 && !isExpired;
  const inputId = `security-captcha-${action}`;

  return (
    <div className={styles.captchaGroup}>
      <div className={styles.captchaHeader}>
        <label htmlFor={inputId} className={styles.captchaLabel}>
          Security Verification
        </label>

        {provider === 'builtin' && !loading && !loadError && (
          <span className={`${styles.ttlText} ${isExpired ? styles.ttlExpired : ''}`}>
            {isExpired
              ? 'Expired'
              : `Expires ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`}
          </span>
        )}
      </div>

      {loadError ? (
        <div className={styles.errorRow}>
          <span>{loadError}</span>
          <button
            type="button"
            className={styles.refreshBtn}
            onClick={fetchChallenge}
            disabled={disabled}
          >
            Retry
          </button>
        </div>
      ) : provider === 'turnstile' || provider === 'recaptcha' ? (
        <div className={styles.externalWidgetWrap}>
          <div ref={widgetContainerRef} />
        </div>
      ) : (
        <div className={styles.inlineWrap}>
          <div className={styles.codeVisualCluster}>
            <div className={styles.imageFrame}>
              {loading || !imageDataUri ? (
                <div className={styles.loadingPlaceholder}>Loading…</div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imageDataUri}
                  alt="Security verification code"
                  className={styles.challengeImg}
                  draggable={false}
                />
              )}
            </div>

            <button
              type="button"
              className={styles.refreshIconBtn}
              onClick={fetchChallenge}
              disabled={disabled || loading}
              title="Refresh security code"
              aria-label="Refresh security code"
            >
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
                <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                <path d="M21 3v5h-5" />
              </svg>
            </button>
          </div>

          <div className={styles.inputWrap}>
            <input
              id={inputId}
              type="text"
              inputMode="text"
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              maxLength={6}
              placeholder={isExpired ? 'Click refresh' : 'Enter 6-char code'}
              value={answer}
              onChange={(e) => handleAnswerChange(e.target.value)}
              disabled={disabled || loading || isExpired}
              className={`${styles.answerInput} ${isReady ? styles.answerInputReady : ''}`}
              aria-label="Enter the 6-character security code"
            />
            {isReady && (
              <span className={styles.readyCheck} aria-hidden="true">
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </span>
            )}
          </div>
        </div>
      )}

      {isExpired && (
        <div className={styles.expiredNote}>
          Security code expired. Click the refresh icon to load a new code.
        </div>
      )}
    </div>
  );
}
