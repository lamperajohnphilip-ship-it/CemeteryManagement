import crypto from 'crypto';
import { cookies } from 'next/headers';

export const ADMIN_GMAIL_OAUTH_STATE_COOKIE = 'cemetery_admin_gmail_oauth_state';

export interface AdminGmailOAuthStatePayload {
  state: string;
  codeVerifier: string;
  adminId: string;
  currentEmail: string;
  sessionJti: string;
  passwordConfirmed: boolean;
  exp: number;
}

function getSigningSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET must be set in production.');
  }
  return 'dev-only-cemetery-session-secret-do-not-use-in-prod';
}

function sign(payloadB64: string): string {
  return crypto.createHmac('sha256', getSigningSecret()).update(payloadB64).digest('base64url');
}

export async function createAdminGmailOAuthStateCookie(params: {
  adminId: string;
  currentEmail: string;
  sessionJti: string;
  passwordConfirmed: boolean;
}): Promise<{ state: string; codeChallenge: string }> {
  const state = crypto.randomBytes(24).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

  const payload: AdminGmailOAuthStatePayload = {
    state,
    codeVerifier,
    adminId: params.adminId,
    currentEmail: params.currentEmail.trim().toLowerCase(),
    sessionJti: params.sessionJti,
    passwordConfirmed: params.passwordConfirmed,
    exp: Date.now() + 10 * 60 * 1000, // 10 minutes
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const token = `${payloadB64}.${sign(payloadB64)}`;

  const cookieStore = await cookies();
  cookieStore.set(ADMIN_GMAIL_OAUTH_STATE_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 600,
  });

  return { state, codeChallenge };
}

export async function consumeAdminGmailOAuthStateCookie(
  returnedState: string | null
): Promise<AdminGmailOAuthStatePayload | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(ADMIN_GMAIL_OAUTH_STATE_COOKIE)?.value;
  cookieStore.delete(ADMIN_GMAIL_OAUTH_STATE_COOKIE);

  if (!raw || !returnedState) return null;
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = sign(payloadB64);
  const sigA = Buffer.from(providedSig, 'utf8');
  const sigB = Buffer.from(expectedSig, 'utf8');
  if (sigA.length !== sigB.length || !crypto.timingSafeEqual(sigA, sigB)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as AdminGmailOAuthStatePayload;
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }

    const stA = Buffer.from(parsed.state, 'utf8');
    const stB = Buffer.from(returnedState, 'utf8');
    if (stA.length !== stB.length || !crypto.timingSafeEqual(stA, stB)) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}
