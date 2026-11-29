import crypto from 'crypto';
import { cookies } from 'next/headers';

export const VERIFIED_EMAIL_COOKIE = 'cemetery_verified_email';
export const GOOGLE_OAUTH_STATE_COOKIE = 'cemetery_google_oauth_state';

export type EmailVerificationMethod = 'google_oauth' | 'gmail_otp';

export interface VerifiedEmailCookiePayload {
  email: string;
  name?: string;
  method: EmailVerificationMethod;
  verifiedAt: number;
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
  return (
    process.env.SESSION_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    'jasaan-cemetery-secure-session-key-prod-2026-eed34f9a'
  );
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
 * Sets an HttpOnly HMAC-signed cookie binding a verified email address to this browser session.
 * Prevents attackers from spoofing verification via URL params or hijacking another user's OTP.
 */
export async function setVerifiedEmailCookie(params: {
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

  const token = encodeSignedToken(payload);
  const cookieStore = await cookies();
  cookieStore.set(VERIFIED_EMAIL_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: Math.floor(ttlMs / 1000),
  });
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
  const clientId = (process.env.GOOGLE_CLIENT_ID || process.env.GMAIL_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || process.env.GMAIL_CLIENT_SECRET || '').trim();
  const isConfigured = Boolean(clientId && clientSecret);
  return { clientId, clientSecret, isConfigured };
}
