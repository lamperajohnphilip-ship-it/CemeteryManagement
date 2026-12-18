import crypto from 'crypto';
import { prisma } from './prisma';

const TOKEN_PREFIX = 'gmail-api-oauth-token:v1:';
const PERMANENT_EXPIRY = new Date('2099-12-31T23:59:59.000Z');

export interface GmailOAuthClientConfig {
  clientId: string;
  clientSecret: string;
  envRefreshToken: string;
  envSenderEmail: string;
  isClientConfigured: boolean;
}

export interface ConnectedGmailApiInfo {
  connected: boolean;
  clientConfigured: boolean;
  source: 'env' | 'oauth' | 'none';
  senderEmail: string | null;
  connectedAt: string | null;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

function getEncryptionKey(): Buffer {
  const secret =
    process.env.SESSION_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    (process.env.NODE_ENV === 'production'
      ? ''
      : 'dev-only-cemetery-session-secret-do-not-use-in-prod');

  if (!secret) {
    throw new Error('SESSION_SECRET must be configured in production to encrypt Gmail API tokens.');
  }

  return crypto.createHash('sha256').update(`${secret}:eternalrest-gmail-api-v1`).digest();
}

function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${TOKEN_PREFIX}${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decryptSecret(encoded: string): string | null {
  if (!encoded || !encoded.startsWith(TOKEN_PREFIX)) return null;
  const payload = encoded.slice(TOKEN_PREFIX.length);
  const parts = payload.split('.');
  if (parts.length !== 3) return null;

  try {
    const [ivB64, tagB64, dataB64] = parts;
    if (!ivB64 || !tagB64 || !dataB64) return null;
    const key = getEncryptionKey();
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const data = Buffer.from(dataB64, 'base64url');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch (err) {
    console.warn('[Gmail API Store] Failed to decrypt stored OAuth refresh token:', err);
    return null;
  }
}

/**
 * Resolves Google / Gmail OAuth2 client credentials from server environment variables.
 */
export function getGmailOAuthClientConfig(): GmailOAuthClientConfig {
  const clientId = (
    process.env.GMAIL_CLIENT_ID ||
    process.env.GOOGLE_CLIENT_ID ||
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
    ''
  ).trim();

  const clientSecret = (
    process.env.GMAIL_CLIENT_SECRET ||
    process.env.GOOGLE_CLIENT_SECRET ||
    ''
  ).trim();

  const envRefreshToken = (process.env.GMAIL_REFRESH_TOKEN || '').trim();
  const envSenderEmail = (
    process.env.GMAIL_SENDER_EMAIL ||
    process.env.EMAIL_USER ||
    ''
  )
    .trim()
    .toLowerCase();

  return {
    clientId,
    clientSecret,
    envRefreshToken,
    envSenderEmail,
    isClientConfigured: Boolean(clientId && clientSecret),
  };
}

/**
 * Encrypts and persists an admin-authorized Gmail API refresh token in PostgreSQL.
 */
export async function saveConnectedGmailApiToken(params: {
  email: string;
  refreshToken: string;
}): Promise<void> {
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanToken = params.refreshToken.trim();
  if (!cleanEmail || !cleanToken) return;

  const encryptedHash = encryptSecret(cleanToken);
  const now = new Date();

  await prisma.$transaction([
    prisma.emailVerification.deleteMany({
      where: { codeHash: { startsWith: TOKEN_PREFIX } },
    }),
    prisma.emailVerification.create({
      data: {
        email: cleanEmail,
        codeHash: encryptedHash,
        attempts: 0,
        verifiedAt: now,
        expiresAt: PERMANENT_EXPIRY,
      },
    }),
  ]);
}

/**
 * Removes any admin-connected Gmail API OAuth refresh token stored in PostgreSQL.
 */
export async function disconnectStoredGmailApiToken(): Promise<void> {
  await prisma.emailVerification.deleteMany({
    where: { codeHash: { startsWith: TOKEN_PREFIX } },
  });
}

/**
 * Returns the active Gmail API connection (prefers Admin OAuth token stored in DB,
 * falling back to GMAIL_REFRESH_TOKEN from environment variables).
 */
export async function getConnectedGmailApiConnection(): Promise<ConnectedGmailApiInfo> {
  const cfg = getGmailOAuthClientConfig();

  if (!cfg.isClientConfigured) {
    return {
      connected: false,
      clientConfigured: false,
      source: 'none',
      senderEmail: null,
      connectedAt: null,
      clientId: '',
      clientSecret: '',
      refreshToken: '',
    };
  }

  // 1. Check DB-persisted OAuth token connected via Admin Settings
  try {
    const stored = await prisma.emailVerification.findFirst({
      where: {
        codeHash: { startsWith: TOKEN_PREFIX },
        verifiedAt: { not: null },
      },
      orderBy: { createdAt: 'desc' },
      select: { email: true, codeHash: true, verifiedAt: true },
    });

    if (stored) {
      const decrypted = decryptSecret(stored.codeHash);
      if (decrypted) {
        return {
          connected: true,
          clientConfigured: true,
          source: 'oauth',
          senderEmail: stored.email.trim().toLowerCase(),
          connectedAt: stored.verifiedAt ? stored.verifiedAt.toISOString() : null,
          clientId: cfg.clientId,
          clientSecret: cfg.clientSecret,
          refreshToken: decrypted,
        };
      }
    }
  } catch (err) {
    console.warn('[Gmail API Store] Could not read DB OAuth token:', err);
  }

  // 2. Fallback to static environment GMAIL_REFRESH_TOKEN
  if (cfg.envRefreshToken) {
    return {
      connected: true,
      clientConfigured: true,
      source: 'env',
      senderEmail: cfg.envSenderEmail || null,
      connectedAt: null,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      refreshToken: cfg.envRefreshToken,
    };
  }

  return {
    connected: false,
    clientConfigured: true,
    source: 'none',
    senderEmail: null,
    connectedAt: null,
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    refreshToken: '',
  };
}
