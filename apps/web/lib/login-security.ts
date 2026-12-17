export const MAX_LOGIN_ATTEMPTS = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

export const MAX_RESET_REQUESTS_PER_IP = 5;
export const RESET_REQUEST_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const RESET_REQUEST_EMAIL_COOLDOWN_MS = 2 * 60 * 1000; // 2 minutes per email

export const MAX_RESET_VERIFY_ATTEMPTS = 5;
export const RESET_VERIFY_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export const ADMIN_MIN_PASSWORD_LENGTH = 12;

interface AttemptBucket {
  timestamps: number[];
  lockedUntil: number;
}

interface CachedAdminAuthState {
  exists: boolean;
  pwdFp: string;
  lastLogoutAllAtMs: number;
  role: string;
  sessionTimeout: number;
  cachedAt: number;
}

const ADMIN_AUTH_CACHE_TTL_MS = 5_000; // 5 seconds (immediately evicted on logout/password reset)
const REVOKED_JTI_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

const globalForAuthSecurity = globalThis as unknown as {
  __adminLoginAttempts?: Map<string, AttemptBucket>;
  __adminResetRequests?: Map<string, AttemptBucket>;
  __adminResetAttempts?: Map<string, AttemptBucket>;
  __revokedSessionJtis?: Map<string, number>;
  __loggedExpiredJtis?: Map<string, number>;
  __adminAuthStateCache?: Map<string, CachedAdminAuthState>;
};

const loginAttemptsMap =
  globalForAuthSecurity.__adminLoginAttempts ?? new Map<string, AttemptBucket>();
globalForAuthSecurity.__adminLoginAttempts = loginAttemptsMap;

const resetRequestsMap =
  globalForAuthSecurity.__adminResetRequests ?? new Map<string, AttemptBucket>();
globalForAuthSecurity.__adminResetRequests = resetRequestsMap;

const resetAttemptsMap =
  globalForAuthSecurity.__adminResetAttempts ?? new Map<string, AttemptBucket>();
globalForAuthSecurity.__adminResetAttempts = resetAttemptsMap;

const revokedSessionJtis =
  globalForAuthSecurity.__revokedSessionJtis ?? new Map<string, number>();
globalForAuthSecurity.__revokedSessionJtis = revokedSessionJtis;

const loggedExpiredJtis =
  globalForAuthSecurity.__loggedExpiredJtis ?? new Map<string, number>();
globalForAuthSecurity.__loggedExpiredJtis = loggedExpiredJtis;

const adminAuthStateCache =
  globalForAuthSecurity.__adminAuthStateCache ?? new Map<string, CachedAdminAuthState>();
globalForAuthSecurity.__adminAuthStateCache = adminAuthStateCache;

// Commonly used / breached passwords and cemetery-specific weak candidates
const COMMON_PASSWORDS = new Set([
  'password123!',
  'password1234!',
  'password12345!',
  'p@ssword1234',
  'p@ssw0rd1234',
  'admin123456!',
  'admin@123456',
  'administrator1!',
  'superadmin123!',
  'qwerty123456!',
  'qwertyuiop1!',
  'welcome12345!',
  'letmein12345!',
  'changeme1234!',
  '1234567890a!',
  'abcd12345678!',
  'eternalrest1!',
  'eternalrest123!',
  'jasaan123456!',
  'cemetery1234!',
  'meedo1234567!',
  'iloveyou1234!',
  'passw0rd!123',
  'test12345678!',
]);

function pruneBucket(bucket: AttemptBucket, windowMs: number, now: number) {
  bucket.timestamps = bucket.timestamps.filter((ts) => now - ts <= windowMs);
  if (bucket.lockedUntil > 0 && bucket.lockedUntil <= now) {
    bucket.lockedUntil = 0;
  }
}

function getBucket(map: Map<string, AttemptBucket>, key: string): AttemptBucket {
  let b = map.get(key);
  if (!b) {
    b = { timestamps: [], lockedUntil: 0 };
    map.set(key, b);
  }
  return b;
}

export interface LockoutStatus {
  locked: boolean;
  retryAfterSeconds: number;
  failedAttempts: number;
  remainingAttempts: number;
}

/**
 * Progressive delay applied on failed login attempts to slow down automated credential stuffing.
 */
export function getFailedAttemptDelayMs(failedAttempts: number): number {
  if (failedAttempts <= 1) return 250;
  if (failedAttempts === 2) return 500;
  if (failedAttempts === 3) return 1000;
  return 1800;
}

export function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Evaluates whether a login attempt for a given identifier (email/username) or client IP
 * is currently rate-limited or locked out. Combines fast in-memory tracking with a
 * persistent PostgreSQL AdminAuditLog check so lockouts survive restarts and cold starts.
 */
export async function checkLoginRateLimit(
  identifier: string,
  clientIp: string
): Promise<LockoutStatus> {
  const now = Date.now();
  const cleanId = identifier.trim().toLowerCase();
  const idKey = `id:${cleanId}`;
  const ipKey = `ip:${clientIp || 'unknown'}`;

  const idBucket = getBucket(loginAttemptsMap, idKey);
  const ipBucket = getBucket(loginAttemptsMap, ipKey);
  pruneBucket(idBucket, LOGIN_WINDOW_MS, now);
  pruneBucket(ipBucket, LOGIN_WINDOW_MS, now);

  const memLockedUntil = Math.max(idBucket.lockedUntil, ipBucket.lockedUntil);
  if (memLockedUntil > now) {
    return {
      locked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((memLockedUntil - now) / 1000)),
      failedAttempts: Math.max(idBucket.timestamps.length, ipBucket.timestamps.length, MAX_LOGIN_ATTEMPTS),
      remainingAttempts: 0,
    };
  }

  let dbRecentFailures = 0;
  let dbLatestFailureMs = 0;
  if (cleanId) {
    try {
      const { prisma } = await import('./prisma');
      const windowStart = new Date(now - LOGIN_WINDOW_MS);
      const recentLogs = await prisma.adminAuditLog.findMany({
        where: {
          category: { in: ['LOGIN', 'PASSWORD_CHANGED'] },
          admin: cleanId,
          createdAt: { gte: windowStart },
        },
        orderBy: { createdAt: 'desc' },
        take: MAX_LOGIN_ATTEMPTS + 2,
        select: { category: true, status: true, createdAt: true },
      });

      for (const entry of recentLogs) {
        if (entry.status === 'Success') break;
        if (entry.category === 'LOGIN' && entry.status === 'Failed') {
          dbRecentFailures++;
          const ts = new Date(entry.createdAt).getTime();
          if (ts > dbLatestFailureMs) dbLatestFailureMs = ts;
        }
      }
    } catch {
      // Fall back gracefully to in-memory tracking if DB query is unavailable
    }
  }

  const effectiveFailures = Math.max(
    idBucket.timestamps.length,
    ipBucket.timestamps.length,
    dbRecentFailures
  );

  if (effectiveFailures >= MAX_LOGIN_ATTEMPTS) {
    const lockEnd =
      dbLatestFailureMs > 0
        ? Math.max(now + 1000, dbLatestFailureMs + LOGIN_LOCKOUT_MS)
        : now + LOGIN_LOCKOUT_MS;
    if (lockEnd > now) {
      idBucket.lockedUntil = Math.max(idBucket.lockedUntil, lockEnd);
      return {
        locked: true,
        retryAfterSeconds: Math.max(1, Math.ceil((lockEnd - now) / 1000)),
        failedAttempts: effectiveFailures,
        remainingAttempts: 0,
      };
    }
  }

  return {
    locked: false,
    retryAfterSeconds: 0,
    failedAttempts: effectiveFailures,
    remainingAttempts: Math.max(0, MAX_LOGIN_ATTEMPTS - effectiveFailures),
  };
}

/**
 * Records a failed login attempt for both the target account identifier and client IP,
 * triggering a temporary lockout once MAX_LOGIN_ATTEMPTS is reached.
 */
export function recordFailedLoginAttempt(identifier: string, clientIp: string): LockoutStatus {
  const now = Date.now();
  const cleanId = identifier.trim().toLowerCase();
  const idBucket = getBucket(loginAttemptsMap, `id:${cleanId}`);
  const ipBucket = getBucket(loginAttemptsMap, `ip:${clientIp || 'unknown'}`);

  pruneBucket(idBucket, LOGIN_WINDOW_MS, now);
  pruneBucket(ipBucket, LOGIN_WINDOW_MS, now);

  idBucket.timestamps.push(now);
  ipBucket.timestamps.push(now);

  const count = Math.max(idBucket.timestamps.length, ipBucket.timestamps.length);
  if (count >= MAX_LOGIN_ATTEMPTS) {
    const lockedUntil = now + LOGIN_LOCKOUT_MS;
    idBucket.lockedUntil = lockedUntil;
    if (ipBucket.timestamps.length >= MAX_LOGIN_ATTEMPTS * 2) {
      ipBucket.lockedUntil = lockedUntil;
    }
    return {
      locked: true,
      retryAfterSeconds: Math.ceil(LOGIN_LOCKOUT_MS / 1000),
      failedAttempts: count,
      remainingAttempts: 0,
    };
  }

  return {
    locked: false,
    retryAfterSeconds: 0,
    failedAttempts: count,
    remainingAttempts: Math.max(0, MAX_LOGIN_ATTEMPTS - count),
  };
}

/**
 * Clears in-memory failure counters after a successful login or password reset.
 */
export function clearLoginFailures(identifier: string, clientIp: string) {
  const cleanId = identifier.trim().toLowerCase();
  loginAttemptsMap.delete(`id:${cleanId}`);
  const ipBucket = loginAttemptsMap.get(`ip:${clientIp || 'unknown'}`);
  if (ipBucket) {
    ipBucket.timestamps = [];
    ipBucket.lockedUntil = 0;
  }
}

/**
 * Rate-limits Forgot Password requests per client IP to stop email flooding & probing.
 */
export function checkPasswordResetRequestIpLimit(clientIp: string): LockoutStatus {
  const now = Date.now();
  const key = `req-ip:${clientIp || 'unknown'}`;
  const bucket = getBucket(resetRequestsMap, key);
  pruneBucket(bucket, RESET_REQUEST_WINDOW_MS, now);

  if (bucket.lockedUntil > now) {
    return {
      locked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.lockedUntil - now) / 1000)),
      failedAttempts: bucket.timestamps.length,
      remainingAttempts: 0,
    };
  }

  return {
    locked: false,
    retryAfterSeconds: 0,
    failedAttempts: bucket.timestamps.length,
    remainingAttempts: Math.max(0, MAX_RESET_REQUESTS_PER_IP - bucket.timestamps.length),
  };
}

export function recordPasswordResetRequestIp(clientIp: string): LockoutStatus {
  const now = Date.now();
  const key = `req-ip:${clientIp || 'unknown'}`;
  const bucket = getBucket(resetRequestsMap, key);
  pruneBucket(bucket, RESET_REQUEST_WINDOW_MS, now);

  bucket.timestamps.push(now);
  if (bucket.timestamps.length >= MAX_RESET_REQUESTS_PER_IP) {
    bucket.lockedUntil = now + RESET_REQUEST_WINDOW_MS;
    return {
      locked: true,
      retryAfterSeconds: Math.ceil(RESET_REQUEST_WINDOW_MS / 1000),
      failedAttempts: bucket.timestamps.length,
      remainingAttempts: 0,
    };
  }

  return {
    locked: false,
    retryAfterSeconds: 0,
    failedAttempts: bucket.timestamps.length,
    remainingAttempts: Math.max(0, MAX_RESET_REQUESTS_PER_IP - bucket.timestamps.length),
  };
}

/**
 * Rate-limits password reset token verification attempts.
 */
export function checkPasswordResetVerifyLimit(scopeKey: string, clientIp: string): LockoutStatus {
  const now = Date.now();
  const key = `reset:${scopeKey.trim().toLowerCase()}|${clientIp || 'unknown'}`;
  const bucket = getBucket(resetAttemptsMap, key);
  pruneBucket(bucket, RESET_VERIFY_WINDOW_MS, now);

  if (bucket.lockedUntil > now) {
    return {
      locked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.lockedUntil - now) / 1000)),
      failedAttempts: bucket.timestamps.length,
      remainingAttempts: 0,
    };
  }

  return {
    locked: false,
    retryAfterSeconds: 0,
    failedAttempts: bucket.timestamps.length,
    remainingAttempts: Math.max(0, MAX_RESET_VERIFY_ATTEMPTS - bucket.timestamps.length),
  };
}

export function recordFailedResetVerifyAttempt(scopeKey: string, clientIp: string): LockoutStatus {
  const now = Date.now();
  const key = `reset:${scopeKey.trim().toLowerCase()}|${clientIp || 'unknown'}`;
  const bucket = getBucket(resetAttemptsMap, key);
  pruneBucket(bucket, RESET_VERIFY_WINDOW_MS, now);

  bucket.timestamps.push(now);
  if (bucket.timestamps.length >= MAX_RESET_VERIFY_ATTEMPTS) {
    bucket.lockedUntil = now + RESET_VERIFY_WINDOW_MS;
    return {
      locked: true,
      retryAfterSeconds: Math.ceil(RESET_VERIFY_WINDOW_MS / 1000),
      failedAttempts: bucket.timestamps.length,
      remainingAttempts: 0,
    };
  }

  return {
    locked: false,
    retryAfterSeconds: 0,
    failedAttempts: bucket.timestamps.length,
    remainingAttempts: Math.max(0, MAX_RESET_VERIFY_ATTEMPTS - bucket.timestamps.length),
  };
}

export function clearResetVerifyFailures(scopeKey: string, clientIp: string) {
  resetAttemptsMap.delete(`reset:${scopeKey.trim().toLowerCase()}|${clientIp || 'unknown'}`);
}

// ── Session Revocation & Per-Admin Auth State Cache ──────────────────────────

export function revokeSessionJti(jti?: string | null) {
  if (!jti) return;
  const now = Date.now();
  if (revokedSessionJtis.size > 512) {
    for (const [k, exp] of revokedSessionJtis.entries()) {
      if (exp <= now) revokedSessionJtis.delete(k);
    }
  }
  revokedSessionJtis.set(jti, now + REVOKED_JTI_TTL_MS);
}

export function isSessionJtiRevoked(jti?: string | null): boolean {
  if (!jti) return false;
  const exp = revokedSessionJtis.get(jti);
  if (!exp) return false;
  if (exp <= Date.now()) {
    revokedSessionJtis.delete(jti);
    return false;
  }
  return true;
}

export function markExpiredJtiLogged(jti?: string | null): boolean {
  if (!jti) return false;
  const now = Date.now();
  if (loggedExpiredJtis.size > 512) {
    for (const [k, exp] of loggedExpiredJtis.entries()) {
      if (exp <= now) loggedExpiredJtis.delete(k);
    }
  }
  const existing = loggedExpiredJtis.get(jti);
  if (existing && existing > now) return false;
  loggedExpiredJtis.set(jti, now + 60 * 60 * 1000);
  return true;
}

export function getCachedAdminAuthState(email: string): CachedAdminAuthState | null {
  const entry = adminAuthStateCache.get(email.trim().toLowerCase());
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > ADMIN_AUTH_CACHE_TTL_MS) {
    adminAuthStateCache.delete(email.trim().toLowerCase());
    return null;
  }
  return entry;
}

export function setCachedAdminAuthState(email: string, state: Omit<CachedAdminAuthState, 'cachedAt'>) {
  adminAuthStateCache.set(email.trim().toLowerCase(), {
    ...state,
    cachedAt: Date.now(),
  });
}

export function invalidateAdminSessionCache(email?: string | null) {
  if (!email) {
    adminAuthStateCache.clear();
    return;
  }
  adminAuthStateCache.delete(email.trim().toLowerCase());
}

/**
 * Validates strong administrator password requirements consistently across
 * password resets, settings password updates, and new admin account creation:
 * - At least 12 characters (max 128)
 * - Uppercase, lowercase, number, and special character
 * - Rejects commonly used / breached passwords & passwords containing email/username
 */
export function validateStrongPassword(
  password: string,
  context?: { email?: string | null; username?: string | null }
): { valid: boolean; error?: string } {
  if (!password || password.length < ADMIN_MIN_PASSWORD_LENGTH) {
    return {
      valid: false,
      error: `Password must be at least ${ADMIN_MIN_PASSWORD_LENGTH} characters long.`,
    };
  }
  if (password.length > 128) {
    return { valid: false, error: 'Password cannot exceed 128 characters.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, error: 'Password must include at least one uppercase letter (A–Z).' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, error: 'Password must include at least one lowercase letter (a–z).' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, error: 'Password must include at least one number (0–9).' };
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return {
      valid: false,
      error: 'Password must include at least one special character (e.g. ! @ # $ % & *).',
    };
  }

  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) {
    return {
      valid: false,
      error: 'This password is too common or compromised. Please choose a unique passphrase.',
    };
  }
  if (/^(.)\1+$/.test(password) || /(012345|123456|abcdef|qwerty)/i.test(lower)) {
    return {
      valid: false,
      error: 'Avoid predictable sequences like 123456 or qwerty in your password.',
    };
  }

  if (context?.email) {
    const localPart = context.email.split('@')[0]?.trim().toLowerCase() || '';
    if (localPart.length >= 4 && lower.includes(localPart)) {
      return {
        valid: false,
        error: 'Password must not contain your administrator email address.',
      };
    }
  }

  if (context?.username) {
    const userLower = context.username.trim().toLowerCase();
    if (userLower.length >= 4 && lower.includes(userLower)) {
      return {
        valid: false,
        error: 'Password must not contain your administrator username.',
      };
    }
  }

  return { valid: true };
}

/**
 * Strictly validates post-login redirect paths to prevent open-redirect attacks.
 */
export function sanitizeAdminRedirectPath(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '/admin/dashboard';
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith('/admin/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    trimmed.includes('\r') ||
    trimmed.includes('\n') ||
    trimmed === '/admin-log'
  ) {
    return '/admin/dashboard';
  }
  return trimmed;
}
