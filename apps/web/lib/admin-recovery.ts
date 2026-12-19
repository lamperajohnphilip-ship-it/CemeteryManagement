import crypto from 'crypto';
import { cookies } from 'next/headers';
import { prisma } from './prisma';

export const ADMIN_RECOVERY_SESSION_COOKIE = 'cemetery_admin_recovery_session';
export const RECOVERY_OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const RECOVERY_OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const RECOVERY_SESSION_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const RECOVERY_MAX_VERIFY_ATTEMPTS = 5;

export interface AuthorizedRecoveryAdmin {
  id: string;
  email: string;
  name: string | null;
  username: string | null;
  role: string;
  verifiedAt: Date;
}

export interface AdminRecoverySessionPayload {
  adminId: string;
  email: string;
  tokenHash: string;
  exp: number;
}

function getRecoverySigningSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('CRITICAL SECURITY ERROR: SESSION_SECRET must be set in production.');
  }
  return 'dev-only-cemetery-session-secret-do-not-use-in-prod';
}

function signRecoveryPayload(payloadB64: string): string {
  return crypto
    .createHmac('sha256', getRecoverySigningSecret())
    .update(`admin-recovery-v1:${payloadB64}`)
    .digest('base64url');
}

/**
 * Partially masks an email address for display without exposing the full recovery Gmail.
 * Example: "lyndie.santos@gmail.com" -> "ly****@gmail.com"
 */
export function maskRecoveryEmail(email: string): string {
  const clean = (email || '').trim().toLowerCase();
  const atIndex = clean.indexOf('@');
  if (atIndex <= 0) return '****';
  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex + 1);
  if (!domain) return '****';
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}****@${domain}`;
}

/**
 * Strictly retrieves the official verified recovery Gmail saved in Admin Settings (PostgreSQL).
 * - Never returns a hardcoded or fallback email.
 * - Requires an explicit verified EmailVerification record tied to the admin's current email.
 * - Prioritizes Super Administrator when multiple accounts exist.
 */
export async function getAuthorizedRecoveryAdmin(): Promise<AuthorizedRecoveryAdmin | null> {
  const admins = await prisma.admin.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      email: true,
      name: true,
      username: true,
      role: true,
    },
  });

  if (admins.length === 0) return null;

  // Sort Super Administrator(s) first while preserving creation order
  const prioritized = [...admins].sort((a, b) => {
    const aSuper = a.role.toLowerCase().includes('super') ? 0 : 1;
    const bSuper = b.role.toLowerCase().includes('super') ? 0 : 1;
    return aSuper - bSuper;
  });

  for (const admin of prioritized) {
    const cleanEmail = (admin.email || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) continue;

    const verifiedRec = await prisma.emailVerification.findFirst({
      where: {
        email: cleanEmail,
        codeHash: { startsWith: `admin-otp:${admin.id}:` },
        verifiedAt: { not: null },
      },
      orderBy: { verifiedAt: 'desc' },
      select: { verifiedAt: true },
    });

    if (verifiedRec?.verifiedAt) {
      return {
        id: admin.id,
        email: cleanEmail,
        name: admin.name,
        username: admin.username,
        role: admin.role,
        verifiedAt: verifiedRec.verifiedAt,
      };
    }
  }

  return null;
}

/**
 * Sets an HttpOnly, SameSite=Strict, short-lived signed cookie proving the administrator
 * successfully completed Gmail OTP verification for the single-use recovery session.
 */
export async function setAdminRecoverySessionCookie(params: {
  adminId: string;
  email: string;
  tokenHash: string;
  ttlMs?: number;
}) {
  const ttlMs = params.ttlMs ?? RECOVERY_SESSION_TTL_MS;
  const payload: AdminRecoverySessionPayload = {
    adminId: params.adminId,
    email: params.email.trim().toLowerCase(),
    tokenHash: params.tokenHash,
    exp: Date.now() + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const token = `${payloadB64}.${signRecoveryPayload(payloadB64)}`;

  const cookieStore = await cookies();
  cookieStore.set(ADMIN_RECOVERY_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: Math.floor(ttlMs / 1000),
  });
}

/**
 * Cryptographically verifies and decodes the HttpOnly recovery session cookie.
 */
export async function getAdminRecoverySessionCookie(): Promise<AdminRecoverySessionPayload | null> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(ADMIN_RECOVERY_SESSION_COOKIE)?.value;
    if (!raw || typeof raw !== 'string') return null;

    const parts = raw.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, providedSig] = parts;
    if (!payloadB64 || !providedSig) return null;

    const expectedSig = signRecoveryPayload(payloadB64);
    const a = Buffer.from(providedSig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as AdminRecoverySessionPayload;

    if (
      !parsed ||
      typeof parsed.adminId !== 'string' ||
      typeof parsed.email !== 'string' ||
      typeof parsed.tokenHash !== 'string' ||
      typeof parsed.exp !== 'number' ||
      Date.now() > parsed.exp
    ) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export async function clearAdminRecoverySessionCookie() {
  try {
    const cookieStore = await cookies();
    cookieStore.set(ADMIN_RECOVERY_SESSION_COOKIE, '', {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 0,
    });
  } catch {
    // Ignore outside request context
  }
}
