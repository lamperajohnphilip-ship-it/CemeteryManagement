import crypto from 'crypto';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

/**
 * Hashes a password using memory-hard Node.js scrypt with explicit cost parameters
 * and a 16-byte cryptographic random salt.
 * Output format: "scrypt2:<N>:<r>:<p>:<salt>:<hash>"
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt2:${SCRYPT_N}:${SCRYPT_R}:${SCRYPT_P}:${salt}:${derivedKey.toString('hex')}`;
}

/**
 * Returns true if the stored hash uses the current strongest parameterized scrypt2 format.
 */
export function isCurrentPasswordHashFormat(storedPassword: string): boolean {
  return typeof storedPassword === 'string' && storedPassword.startsWith('scrypt2:');
}

/**
 * Computes a short, non-reversible keyed fingerprint of a stored password hash.
 * Embedded in signed session tokens so changing/resetting a password immediately
 * invalidates all previously issued administrator sessions across every device.
 */
export function computePasswordFingerprint(storedPassword: string): string {
  const secret =
    process.env.SESSION_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    'dev-only-cemetery-session-secret-do-not-use-in-prod';
  return crypto
    .createHmac('sha256', secret)
    .update(`pwd-fp:${storedPassword || ''}`)
    .digest('base64url')
    .slice(0, 22);
}

// Pre-computed dummy scrypt hash used when a user does not exist so login timing
// stays uniform and prevents account-enumeration timing side-channels.
const DUMMY_SCRYPT_HASH =
  `scrypt2:${SCRYPT_N}:${SCRYPT_R}:${SCRYPT_P}:0123456789abcdef0123456789abcdef:` + '0'.repeat(128);

/**
 * Runs a constant-cost scrypt verification against a dummy hash to equalize
 * response latency when an email/username is not found.
 */
export function dummyVerifyPassword(password: string): void {
  try {
    verifyPassword(password || 'dummy-password-check', DUMMY_SCRYPT_HASH);
  } catch {
    // Ignore
  }
}

/**
 * Verifies a plaintext password against a stored password.
 * Supports:
 * - Current parameterized scrypt2 hash ("scrypt2:<N>:<r>:<p>:<salt>:<hash>")
 * - Legacy scrypt salted hash ("scrypt:<salt>:<hash>")
 * - Plaintext fallback (for backwards compatibility with legacy seeded accounts, auto-upgraded on login)
 */
export function verifyPassword(password: string, storedPassword: string): boolean {
  if (!storedPassword || !password) return false;

  // 1. Parameterized scrypt2 format
  if (storedPassword.startsWith('scrypt2:')) {
    const parts = storedPassword.split(':');
    if (parts.length !== 6) return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = parts[4];
    const originalHash = parts[5];
    if (!salt || !originalHash || !Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) {
      return false;
    }

    const derivedKey = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, { N, r, p });
    const keyBuffer = Buffer.from(derivedKey.toString('hex'), 'hex');
    const origBuffer = Buffer.from(originalHash, 'hex');

    if (keyBuffer.length !== origBuffer.length) return false;
    return crypto.timingSafeEqual(keyBuffer, origBuffer);
  }

  // 2. Legacy scrypt format
  if (storedPassword.startsWith('scrypt:')) {
    const parts = storedPassword.split(':');
    if (parts.length !== 3) return false;
    const salt = parts[1];
    const originalHash = parts[2];
    if (!salt || !originalHash) return false;

    const derivedKey = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
    const keyBuffer = Buffer.from(derivedKey.toString('hex'), 'hex');
    const origBuffer = Buffer.from(originalHash, 'hex');

    if (keyBuffer.length !== origBuffer.length) return false;
    return crypto.timingSafeEqual(keyBuffer, origBuffer);
  }

  // 3. Fallback to constant-time plaintext comparison (auto-upgraded on successful login)
  const bufA = Buffer.from(password);
  const bufB = Buffer.from(storedPassword);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
