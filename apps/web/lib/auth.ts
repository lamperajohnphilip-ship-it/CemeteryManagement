import { cookies } from 'next/headers';

export const SESSION_COOKIE_NAME = 'cemetery_admin_session';

// Strict upper bound for any admin browser session (8 hours max, no persistent multi-day cookies)
const MAX_SESSION_LIFETIME_MS = 8 * 60 * 60 * 1000;
const DEFAULT_SESSION_LIFETIME_MINUTES = 60;

export interface AdminSession {
  adminId: string;
  email: string;
  name: string;
  role: string;
  department?: string;
  issuedAt: number; // Unix timestamp in ms
  jti: string; // Cryptographically random unique session ID regenerated on every login
  pwdFp?: string; // Non-reversible HMAC fingerprint of admin password hash for instant session revocation
  expiresAt: number; // Unix timestamp in ms
}

function getSecretKey(): string {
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

// ── Web Crypto HMAC SHA-256 (Compatible with both Node.js and Edge Runtime) ──

async function getCryptoKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

function base64UrlEncode(str: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(str, 'utf-8').toString('base64url');
  }
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    const byte = bytes[i];
    if (byte !== undefined) {
      binary += String.fromCharCode(byte);
    }
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(str, 'base64url').toString('utf-8');
  }
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(buffer).toString('base64url');
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    const byte = bytes[i];
    if (byte !== undefined) {
      binary += String.fromCharCode(byte);
    }
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Generates a freshly regenerated, HMAC-SHA256 signed session token.
 * Persistent "Remember Me" is permanently disabled; sessions expire strictly
 * within the administrator's configured timeout (max 8 hours) and when the browser closes.
 */
export async function createSessionToken(
  data: {
    adminId: string;
    email: string;
    name: string;
    role: string;
    department?: string;
    pwdFp?: string;
    sessionTimeoutMinutes?: number;
  }
): Promise<string> {
  const requestedMinutes =
    data.sessionTimeoutMinutes && data.sessionTimeoutMinutes >= 5
      ? data.sessionTimeoutMinutes
      : DEFAULT_SESSION_LIFETIME_MINUTES;
  const durationMs = Math.min(requestedMinutes * 60 * 1000, MAX_SESSION_LIFETIME_MS);

  const now = Date.now();
  const randBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(randBytes);
  const jti = Array.from(randBytes, (b) => b.toString(16).padStart(2, '0')).join('');

  const payload: AdminSession = {
    adminId: data.adminId,
    email: data.email,
    name: data.name,
    role: data.role,
    department: data.department,
    pwdFp: data.pwdFp,
    issuedAt: now,
    jti,
    expiresAt: now + durationMs,
  };

  const payloadStr = JSON.stringify(payload);
  const encodedPayload = base64UrlEncode(payloadStr);

  const key = await getCryptoKey(getSecretKey());
  const enc = new TextEncoder();
  const signatureBuffer = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(encodedPayload));
  const encodedSignature = arrayBufferToBase64Url(signatureBuffer);

  return `${encodedPayload}.${encodedSignature}`;
}

/**
 * Inspects a signed token and reports whether it is valid, expired, or invalid
 * (strictly verifying HMAC-SHA256 before inspecting any claims).
 */
export async function inspectSessionToken(token: string): Promise<{
  status: 'valid' | 'expired' | 'invalid';
  session: AdminSession | null;
}> {
  try {
    if (!token || typeof token !== 'string') {
      return { status: 'invalid', session: null };
    }
    const parts = token.split('.');
    if (parts.length !== 2) return { status: 'invalid', session: null };

    const encodedPayload = parts[0];
    const encodedSignature = parts[1];
    if (!encodedPayload || !encodedSignature) return { status: 'invalid', session: null };
    const key = await getCryptoKey(getSecretKey());

    let sigBase64 = encodedSignature.replace(/-/g, '+').replace(/_/g, '/');
    while (sigBase64.length % 4) sigBase64 += '=';
    const binary = atob(sigBase64);
    const sigBytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      sigBytes[i] = binary.charCodeAt(i);
    }

    const enc = new TextEncoder();
    const isValid = await globalThis.crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      enc.encode(encodedPayload)
    );

    if (!isValid) return { status: 'invalid', session: null };

    const payloadJson = base64UrlDecode(encodedPayload);
    const session: AdminSession = JSON.parse(payloadJson);

    const now = Date.now();
    const maxAllowedExpiry = now + MAX_SESSION_LIFETIME_MS + 60_000;
    if (
      !session ||
      typeof session.expiresAt !== 'number' ||
      !Number.isFinite(session.expiresAt) ||
      typeof session.issuedAt !== 'number' ||
      !session.jti ||
      !session.email
    ) {
      return { status: 'invalid', session: null };
    }

    if (session.expiresAt < now || session.expiresAt > maxAllowedExpiry) {
      return { status: 'expired', session };
    }

    return { status: 'valid', session };
  } catch {
    return { status: 'invalid', session: null };
  }
}

export async function verifySessionToken(token: string): Promise<AdminSession | null> {
  const inspected = await inspectSessionToken(token);
  return inspected.status === 'valid' ? inspected.session : null;
}

// ── Cookie Helpers (Strict Browser Session Cookies — No Persistent Auto-Login) ──

/**
 * Sets an HttpOnly, SameSite=Lax, Secure (in prod) **session cookie**
 * WITHOUT maxAge or expires so the browser discards it when the browser closes.
 * SameSite=Lax preserves full CSRF protection on mutating requests while avoiding
 * iOS Safari/WebKit dropping cookies on top-level navigations and redirects.
 */
export async function setSessionCookie(token: string) {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
}

export async function clearSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

// ── Server-Side Authentication & Authorization Guards ──

/**
 * Validates the session cookie cryptographically AND enforces:
 * 1. Token expiration (logging SESSION_EXPIRED once per session ID)
 * 2. Instant revocation checks (logout / logout-all-devices)
 * 3. Active database account existence & password-fingerprint binding
 *    (so password resets/changes immediately invalidate all prior sessions)
 */
export async function verifyAdminSession(): Promise<{
  success: boolean;
  session?: AdminSession;
  expired?: boolean;
  error?: string;
}> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

    if (!token) {
      return { success: false, error: 'No active administrator session.' };
    }

    const inspected = await inspectSessionToken(token);
    if (inspected.status === 'expired') {
      if (inspected.session) {
        try {
          const { markExpiredJtiLogged } = await import('./login-security');
          if (markExpiredJtiLogged(inspected.session.jti)) {
            const { prisma } = await import('./prisma');
            await prisma.adminAuditLog.create({
              data: {
                activity: `Administrator session expired for ${inspected.session.email}`,
                category: 'SESSION_EXPIRED',
                admin: inspected.session.email,
                status: 'Warning',
                details: 'Session exceeded its allowed lifetime and was terminated.',
              },
            });
          }
        } catch {}
      }
      return { success: false, expired: true, error: 'Session expired. Please sign in again.' };
    }

    if (inspected.status !== 'valid' || !inspected.session) {
      return { success: false, error: 'Invalid or expired session token.' };
    }

    const session = inspected.session;

    // Check immediate in-memory revocation (e.g. post-logout cookie replay)
    const {
      isSessionJtiRevoked,
      getCachedAdminAuthState,
      setCachedAdminAuthState,
    } = await import('./login-security');

    if (isSessionJtiRevoked(session.jti)) {
      return { success: false, error: 'Session has been logged out. Please sign in again.' };
    }

    // Verify against database (cached for 5s and evicted immediately on password reset/logout-all)
    let authState = getCachedAdminAuthState(session.email);
    if (!authState) {
      try {
        const [{ prisma }, { computePasswordFingerprint }] = await Promise.all([
          import('./prisma'),
          import('./crypto'),
        ]);
        const [dbAdmin, latestLogoutAll] = await Promise.all([
          prisma.admin.findUnique({
            where: { email: session.email },
            select: {
              id: true,
              password: true,
              role: true,
              sessionTimeout: true,
            },
          }),
          prisma.adminAuditLog
            .findFirst({
              where: {
                admin: session.email,
                category: 'LOGOUT_ALL',
                status: 'Success',
              },
              orderBy: { createdAt: 'desc' },
              select: { createdAt: true },
            })
            .catch(() => null),
        ]);

        if (!dbAdmin) {
          authState = {
            exists: false,
            pwdFp: '',
            lastLogoutAllAtMs: 0,
            role: '',
            sessionTimeout: DEFAULT_SESSION_LIFETIME_MINUTES,
            cachedAt: Date.now(),
          };
        } else {
          authState = {
            exists: true,
            pwdFp: computePasswordFingerprint(dbAdmin.password),
            lastLogoutAllAtMs: latestLogoutAll ? new Date(latestLogoutAll.createdAt).getTime() : 0,
            role: dbAdmin.role || session.role,
            sessionTimeout: dbAdmin.sessionTimeout || DEFAULT_SESSION_LIFETIME_MINUTES,
            cachedAt: Date.now(),
          };
        }
        setCachedAdminAuthState(session.email, authState);
      } catch {
        // If transient DB reachability occurs, allow cryptographically verified session within its short TTL
        return { success: true, session };
      }
    }

    if (!authState.exists) {
      return { success: false, error: 'Administrator account is no longer active.' };
    }

    // Reject sessions created before a password reset or password change
    if (session.pwdFp && authState.pwdFp && session.pwdFp !== authState.pwdFp) {
      return {
        success: false,
        expired: true,
        error: 'Session invalidated because credentials were updated. Please sign in again.',
      };
    }

    // Reject sessions created before a global "Sign Out All Devices" event
    if (authState.lastLogoutAllAtMs > 0 && session.issuedAt < authState.lastLogoutAllAtMs) {
      return {
        success: false,
        expired: true,
        error: 'Session was terminated remotely. Please sign in again.',
      };
    }

    return {
      success: true,
      session: {
        ...session,
        role: authState.role || session.role,
      },
    };
  } catch (error: any) {
    return { success: false, error: error?.message || 'Authentication error' };
  }
}

/**
 * Enforces admin authentication. Throws or returns an unauthorized error.
 */
export async function requireAdmin(): Promise<AdminSession> {
  const auth = await verifyAdminSession();
  if (!auth.success || !auth.session) {
    throw new Error('Unauthorized: Valid administrator session required.');
  }
  return auth.session;
}

/**
 * Enforces Role-Based Access Control (RBAC).
 * Example: requireRole(['Super Administrator'])
 */
export async function requireRole(allowedRoles: string[]): Promise<AdminSession> {
  const session = await requireAdmin();

  const userRole = session.role || 'Cemetery Staff';
  const hasPermission = allowedRoles.some(
    (r) => r.toLowerCase().trim() === userRole.toLowerCase().trim()
  );

  if (!hasPermission) {
    throw new Error(
      `Forbidden: Action requires one of [${allowedRoles.join(', ')}]. Current role: ${userRole}.`
    );
  }

  return session;
}

/**
 * Retrieves the current authenticated admin profile, returning null if unauthenticated.
 */
export async function getCurrentAdmin(): Promise<AdminSession | null> {
  const auth = await verifyAdminSession();
  return auth.session || null;
}
