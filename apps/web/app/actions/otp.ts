'use server';

import crypto from 'crypto';
import { headers } from 'next/headers';
import { prisma } from '../../lib/prisma';
import { sendVerificationOtpEmail, getBaseUrl } from '../../lib/email';
import {
  clearVerifiedEmailCookie,
  clearPendingEmailOtpCookie,
  getVerifiedEmailCookie,
  setVerifiedEmailCookie,
  setPendingEmailOtpCookie,
} from '../../lib/email-verification-token';

async function resolveCurrentOrigin(): Promise<string> {
  try {
    const hdrs = await headers();
    const forwardedHost = hdrs.get('x-forwarded-host')?.split(',')[0]?.trim();
    const host = forwardedHost || hdrs.get('host')?.trim();
    if (host) {
      const proto =
        hdrs.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
        (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  } catch {
    // Fallback below
  }
  return getBaseUrl();
}

/**
 * Sends a secure 6-digit verification code (OTP) to the specified email address.
 * 
 * Production & Vercel Compatibility Features:
 * 1. Enforces rate limiting (45s cooldown) per email.
 * 2. Invalidates all previous active OTPs for the email before generating a new one.
 * 3. Uses cryptographically secure random number generation (crypto.randomInt).
 * 4. Stores SHA-256 hash, attempts count, and a 5-minute expiration in Supabase PostgreSQL.
 * 5. Dispatches via Gmail REST API over HTTPS (with automatic fallback to SMTP).
 * 6. Never exposes raw OTP or credentials in production logs or client responses.
 */
export async function sendEmailOtp(email: string, name?: string, originOverride?: string) {
  try {
    if (!email || !email.trim()) {
      return { success: false, message: 'Please provide a valid email address.' };
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { success: false, message: 'Please provide a valid email address.' };
    }

    const now = new Date();

    // Rate Limiting: 45-second cooldown between active unexpired inquiry OTP requests
    const recentVerification = await prisma.emailVerification.findFirst({
      where: {
        email: cleanEmail,
        verifiedAt: null,
        expiresAt: { gt: now },
        NOT: { codeHash: { contains: ':' } },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (recentVerification) {
      const msSinceLastRequest = Date.now() - recentVerification.createdAt.getTime();
      if (msSinceLastRequest < 45 * 1000) {
        const waitSeconds = Math.ceil((45 * 1000 - msSinceLastRequest) / 1000);
        return {
          success: false,
          rateLimited: true,
          message: `A code was recently sent. Please wait ${waitSeconds}s before requesting a new one.`,
        };
      }
    }

    // Invalidate all previous unverified citizen inquiry OTPs for this email
    await prisma.emailVerification.updateMany({
      where: {
        email: cleanEmail,
        verifiedAt: null,
        expiresAt: { gt: now },
        NOT: { codeHash: { contains: ':' } },
      },
      data: {
        expiresAt: now, // Expire immediately
      },
    });

    // Generate cryptographically secure random 6-digit numeric code (100000 - 999999)
    const otpCode = crypto.randomInt(100000, 1000000).toString();
    const codeHash = crypto.createHash('sha256').update(otpCode).digest('hex');
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes expiration

    // Persist hashed OTP record in Supabase database
    const createdRecord = await prisma.emailVerification.create({
      data: {
        email: cleanEmail,
        codeHash,
        expiresAt,
        attempts: 0,
      },
    });

    // Bind pending verification ID to this browser for secure cross-tab / cross-device link sync
    await setPendingEmailOtpCookie({
      verificationId: createdRecord.id,
      email: cleanEmail,
      ttlMinutes: 10,
    });

    const liveOrigin = originOverride?.trim() || (await resolveCurrentOrigin());

    // Send email via Gmail REST API / SMTP
    const emailResult = await sendVerificationOtpEmail(cleanEmail, otpCode, name, liveOrigin);

    if (emailResult.success) {
      return {
        success: true,
        verificationId: createdRecord.id,
        email: cleanEmail,
        message: `A 6-digit verification code has been sent to ${cleanEmail}. Please check your inbox (and spam folder).`,
      };
    } else {
      console.error(`[OTP Error] Failed to send email to ${cleanEmail}:`, emailResult.error);

      await prisma.emailVerification
        .deleteMany({ where: { id: createdRecord.id, verifiedAt: null } })
        .catch(() => {});

      return {
        success: false,
        message: emailResult.error || 'Failed to deliver verification code. Please check your email settings or try again.',
      };
    }
  } catch (error: any) {
    console.error('Error generating email OTP:', error);
    return { success: false, message: error.message || 'An error occurred while generating code.' };
  }
}

/**
 * Verifies a 6-digit verification code against the Supabase database.
 * 
 * Security features:
 * 1. Sanitizes inputs and validates 6-digit numeric format.
 * 2. Compares SHA-256 hash server-side.
 * 3. Enforces a maximum of 5 attempts before locking out the OTP.
 * 4. Checks that the OTP is active and not expired (5-minute window).
 * 5. Marks verifiedAt timestamp in the database upon successful verification.
 */
export async function verifyEmailOtp(email: string, inputCode: string) {
  try {
    if (!email || !inputCode) {
      return { success: false, message: 'Email and verification code are required.' };
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = inputCode.trim().replace(/\s+/g, '');

    if (!/^\d{6}$/.test(cleanCode)) {
      return { success: false, message: 'Verification code must be exactly 6 digits.' };
    }

    // Find the latest active unverified citizen inquiry OTP record for this email
    const record = await prisma.emailVerification.findFirst({
      where: {
        email: cleanEmail,
        verifiedAt: null,
        expiresAt: { gt: new Date() },
        NOT: { codeHash: { contains: ':' } },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!record) {
      return {
        success: false,
        message: 'No active verification code found or it has expired (codes expire after 5 minutes). Please request a new code.',
      };
    }

    // Check maximum attempts limit (5 attempts maximum)
    if (record.attempts >= 5) {
      // Invalidate the code
      await prisma.emailVerification.update({
        where: { id: record.id },
        data: { expiresAt: new Date() },
      });
      return {
        success: false,
        message: 'Too many incorrect attempts (5/5). This code has been invalidated. Please request a new code.',
      };
    }

    // Compute SHA-256 hash of user input using timing-safe comparison
    const inputHash = crypto.createHash('sha256').update(cleanCode).digest('hex');
    const expectedBuf = Buffer.from(record.codeHash, 'utf8');
    const providedBuf = Buffer.from(inputHash, 'utf8');
    const hashesMatch =
      expectedBuf.length === providedBuf.length &&
      crypto.timingSafeEqual(expectedBuf, providedBuf);

    if (!hashesMatch) {
      const newAttempts = record.attempts + 1;
      await prisma.emailVerification.update({
        where: { id: record.id },
        data: { attempts: newAttempts },
      });

      const remaining = 5 - newAttempts;
      return {
        success: false,
        message:
          remaining > 0
            ? `Incorrect verification code (${remaining} attempt${remaining === 1 ? '' : 's'} remaining).`
            : 'Too many incorrect attempts. Please request a new verification code.',
      };
    }

    // Code is valid: mark as verified in Supabase AND bind to caller's HttpOnly signed cookie
    await prisma.emailVerification.update({
      where: { id: record.id },
      data: { verifiedAt: new Date() },
    });

    await setVerifiedEmailCookie({
      email: cleanEmail,
      method: 'gmail_otp',
      ttlMinutes: 180,
    });
    await clearPendingEmailOtpCookie();

    return {
      success: true,
      email: cleanEmail,
      method: 'gmail_otp' as const,
      message: '✅ Email verified securely via 6-digit Gmail OTP!',
    };
  } catch (error: any) {
    console.error('Error verifying email OTP:', error);
    return { success: false, message: error.message || 'Verification failed.' };
  }
}

/**
 * Checks if an email was verified within the past given minutes AND (when called in a
 * browser session) validates the HttpOnly signed verification cookie so no third party
 * can hijack another citizen's recently verified email address.
 */
export async function isEmailVerifiedRecently(
  email: string,
  maxAgeMinutes = 120,
  options?: { requireSessionCookie?: boolean }
): Promise<boolean> {
  if (!email || !email.trim()) return false;
  const cleanEmail = email.trim().toLowerCase();
  const threshold = new Date(Date.now() - maxAgeMinutes * 60 * 1000);

  if (options?.requireSessionCookie) {
    const cookieSession = await getVerifiedEmailCookie();
    if (!cookieSession || cookieSession.email !== cleanEmail) {
      return false;
    }
  }

  const record = await prisma.emailVerification.findFirst({
    where: {
      email: cleanEmail,
      verifiedAt: {
        gte: threshold,
      },
    },
    orderBy: { verifiedAt: 'desc' },
  });

  return !!record;
}

/**
 * Returns the authenticated verified-email state for the current browser session.
 */
export async function getVerifiedEmailSession() {
  const cookieSession = await getVerifiedEmailCookie();
  if (!cookieSession) {
    return { verified: false, email: null, name: null, method: null };
  }
  const dbOk = await isEmailVerifiedRecently(cookieSession.email, 180);
  if (!dbOk) {
    await clearVerifiedEmailCookie();
    return { verified: false, email: null, name: null, method: null };
  }
  return {
    verified: true,
    email: cookieSession.email,
    name: cookieSession.name || null,
    method: cookieSession.method,
  };
}

/**
 * Clears the verified email session cookie on the server.
 */
export async function clearVerifiedEmailSession() {
  await clearVerifiedEmailCookie();
  return { success: true };
}
