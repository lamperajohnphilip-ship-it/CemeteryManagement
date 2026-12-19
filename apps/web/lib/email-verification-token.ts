import crypto from 'crypto';
import { cookies } from 'next/headers';

export const VERIFIED_EMAIL_COOKIE = 'cemetery_verified_email';
export const PENDING_EMAIL_OTP_COOKIE = 'cemetery_pending_email_otp';
export const GOOGLE_OAUTH_STATE_COOKIE = 'cemetery_google_oauth_state';

export type EmailVerificationMethod = 'google_oauth' | 'gmail_otp';

export interface VerifiedEmailCookiePayload {
  email: string;
  name?: string;
  method: EmailVerificationMethod;
  verifiedAt: number;
  exp: number;
}

export interface PendingEmailOtpCookiePayload {
  verificationId: string;
  email: string;
  exp: number;
}

export interface GoogleOAuthStatePayload {
  state: string;
  codeVerifier: string;
  mode: 'direct' | 'otp';
  returnTo: string;
  exp: number;
}

function getSigningSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim();
  if (secret) {
    return secret;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'CRITICAL SECURITY ERROR: SESSION_SECRET (or NEXTAUTH_SECRET) must be set in production.'
    );
  }
  return 'dev-only-cemetery-session-secret-do-not-use-in-prod';
}

function signPayload(payloadB64: string): string {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(payloadB64)
    .digest('base64url');
}

function encodeSignedToken<T extends object>(payload: T): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

function decodeSignedToken<T extends { exp: number }>(token?: string | null): T | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = signPayload(payloadB64);
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as T;
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Builds the signed cookie value & options so Route Handlers can set cookies directly
 * on a returned NextResponse (including NextResponse.redirect).
 */
export function buildVerifiedEmailCookieToken(params: {
  email: string;
  name?: string;
  method: EmailVerificationMethod;
  ttlMinutes?: number;
}) {
  const ttlMs = (params.ttlMinutes ?? 180) * 60 * 1000; // 3 hours default
  const payload: VerifiedEmailCookiePayload = {
    email: params.email.trim().toLowerCase(),
    name: params.name?.trim() || undefined,
    method: params.method,
    verifiedAt: Date.now(),
    exp: Date.now() + ttlMs,
  };
  return {
    token: encodeSignedToken(payload),
    maxAge: Math.floor(ttlMs / 1000),
  };
}

/**
 * Sets an HttpOnly HMAC-signed cookie binding a verified email address to this browser session.
 * Prevents attackers from spoofing verification via URL params or hijacking another user's OTP.
 */
export async function setVerifiedEmailCookie(params: {
  email: string;
  name?: string;
  method: EmailVerificationMethod;
  ttlMinutes?: number;
}) {
  const { token, maxAge } = buildVerifiedEmailCookieToken(params);
  const cookieStore = await cookies();
  cookieStore.set(VERIFIED_EMAIL_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  });
}

/**
 * Builds a short-lived signed cookie binding a browser to the exact EmailVerification row
 * it requested, enabling secure cross-tab / cross-device link verification sync.
 */
export function buildPendingEmailOtpCookieToken(params: {
  verificationId: string;
  email: string;
  ttlMinutes?: number;
}) {
  const ttlMs = (params.ttlMinutes ?? 10) * 60 * 1000;
  const payload: PendingEmailOtpCookiePayload = {
    verificationId: params.verificationId,
    email: params.email.trim().toLowerCase(),
    exp: Date.now() + ttlMs,
  };
  return {
    token: encodeSignedToken(payload),
    maxAge: Math.floor(ttlMs / 1000),
  };
}

export async function setPendingEmailOtpCookie(params: {
  verificationId: string;
  email: string;
  ttlMinutes?: number;
}) {
  const { token, maxAge } = buildPendingEmailOtpCookieToken(params);
  const cookieStore = await cookies();
  cookieStore.set(PENDING_EMAIL_OTP_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  });
}

export async function getPendingEmailOtpCookie(): Promise<PendingEmailOtpCookiePayload | null> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(PENDING_EMAIL_OTP_COOKIE)?.value;
    return decodeSignedToken<PendingEmailOtpCookiePayload>(raw);
  } catch {
    return null;
  }
}

export async function clearPendingEmailOtpCookie() {
  try {
    const cookieStore = await cookies();
    cookieStore.delete(PENDING_EMAIL_OTP_COOKIE);
  } catch {
    // Ignore outside request context
  }
}

/**
 * Reads and cryptographically verifies the signed verified-email cookie.
 */
export async function getVerifiedEmailCookie(): Promise<VerifiedEmailCookiePayload | null> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(VERIFIED_EMAIL_COOKIE)?.value;
    return decodeSignedToken<VerifiedEmailCookiePayload>(raw);
  } catch {
    return null;
  }
}

/**
 * Clears the verified-email cookie (e.g., when changing email or after completing submission).
 */
export async function clearVerifiedEmailCookie() {
  try {
    const cookieStore = await cookies();
    cookieStore.delete(VERIFIED_EMAIL_COOKIE);
  } catch {
    // Ignore outside request context
  }
}

/**
 * Generates PKCE verifier/challenge (S256) and CSRF state, storing them in a short-lived HttpOnly cookie.
 */
export async function createGoogleOAuthStateCookie(
  mode: 'direct' | 'otp' = 'direct',
  returnTo: string = '/inquiries'
): Promise<{ state: string; codeChallenge: string }> {
  const state = crypto.randomBytes(24).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

  const safeReturnTo = returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/inquiries';
  const ttlMs = 10 * 60 * 1000; // 10 minutes
  const token = encodeSignedToken<GoogleOAuthStatePayload>({
    state,
    codeVerifier,
    mode,
    returnTo: safeReturnTo,
    exp: Date.now() + ttlMs,
  });

  const cookieStore = await cookies();
  cookieStore.set(GOOGLE_OAUTH_STATE_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 600,
  });

  return { state, codeChallenge };
}

/**
 * Validates and consumes the Google OAuth state cookie (single-use, timing-safe state check).
 */
export async function consumeGoogleOAuthStateCookie(
  returnedState: string | null
): Promise<GoogleOAuthStatePayload | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(GOOGLE_OAUTH_STATE_COOKIE)?.value;
  // Always clear single-use OAuth state cookie immediately
  cookieStore.delete(GOOGLE_OAUTH_STATE_COOKIE);

  if (!returnedState) return null;
  const payload = decodeSignedToken<GoogleOAuthStatePayload>(raw);
  if (!payload) return null;

  const a = Buffer.from(payload.state, 'utf8');
  const b = Buffer.from(returnedState, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  return payload;
}

/**
 * Loads Google OAuth 2.0 Web Client credentials strictly from server environment variables.
 */
export function getGoogleOAuthConfig() {
  const clientId = (
    process.env.GOOGLE_CLIENT_ID ||
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
    process.env.GMAIL_CLIENT_ID ||
    ''
  ).trim();
  const clientSecret = (
    process.env.GOOGLE_CLIENT_SECRET ||
    process.env.GMAIL_CLIENT_SECRET ||
    ''
  ).trim();
  const redirectUriOverride = (process.env.GOOGLE_REDIRECT_URI || '').trim();
  const isConfigured = Boolean(clientId && clientSecret);
  return { clientId, clientSecret, redirectUriOverride, isConfigured };
}

/**
 * Resolves the canonical public origin for OAuth redirect URIs behind proxies (Vercel/nginx) or localhost.
 */
export function resolveRequestOrigin(request: Request, fallbackBaseUrl: string): string {
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (forwardedHost) {
    const proto = forwardedProto || (forwardedHost.startsWith('localhost') ? 'http' : 'https');
    return `${proto}://${forwardedHost}`.replace(/\/+$/, '');
  }
  try {
    const reqUrl = new URL(request.url);
    if (reqUrl.origin && reqUrl.origin !== 'null') {
      return reqUrl.origin.replace(/\/+$/, '');
    }
  } catch {
    // Fallback below
  }
  return fallbackBaseUrl.replace(/\/+$/, '');
}
