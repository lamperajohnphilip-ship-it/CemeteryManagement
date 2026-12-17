import { NextResponse } from 'next/server';
import { prisma } from '../../../../lib/prisma';
import {
  buildVerifiedEmailCookieToken,
  clearPendingEmailOtpCookie,
  clearVerifiedEmailCookie,
  getPendingEmailOtpCookie,
  getVerifiedEmailCookie,
  PENDING_EMAIL_OTP_COOKIE,
  VERIFIED_EMAIL_COOKIE,
} from '../../../../lib/email-verification-token';
import { isEmailVerifiedRecently } from '../../../actions/otp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/email/session
 * Returns the server-verified email bound to the caller's HttpOnly signed cookie.
 * Also safely upgrades a browser holding a signed PENDING_EMAIL_OTP_COOKIE once the
 * citizen clicks the "Verify Email Address" link in Gmail (even in another tab or device).
 */
export async function GET() {
  const cookieData = await getVerifiedEmailCookie();
  if (cookieData) {
    // Cross-check PostgreSQL verification log as defense-in-depth
    const dbValid = await isEmailVerifiedRecently(cookieData.email, 180);
    if (!dbValid) {
      await clearVerifiedEmailCookie();
      return NextResponse.json({ verified: false, email: null, method: null, name: null });
    }

    return NextResponse.json({
      verified: true,
      email: cookieData.email,
      name: cookieData.name || null,
      method: cookieData.method,
    });
  }

  // Cross-tab / cross-device one-click email link sync:
  // If this browser requested a specific verificationId and the user clicked "Verify Email Address"
  // in Gmail (on another tab or phone), upgrade this browser's session securely.
  const pending = await getPendingEmailOtpCookie();
  if (pending) {
    try {
      const rec = await prisma.emailVerification.findUnique({
        where: { id: pending.verificationId },
        select: { email: true, verifiedAt: true },
      });

      if (rec && rec.verifiedAt && rec.email.trim().toLowerCase() === pending.email) {
        const response = NextResponse.json({
          verified: true,
          email: pending.email,
          name: null,
          method: 'gmail_otp',
        });
        const { token, maxAge } = buildVerifiedEmailCookieToken({
          email: pending.email,
          method: 'gmail_otp',
          ttlMinutes: 180,
        });
        response.cookies.set(VERIFIED_EMAIL_COOKIE, token, {
          httpOnly: true,
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
          path: '/',
          maxAge,
        });
        response.cookies.delete(PENDING_EMAIL_OTP_COOKIE);
        return response;
      }
    } catch {
      // Non-fatal fallback
    }
  }

  return NextResponse.json({ verified: false, email: null, method: null, name: null });
}

/**
 * DELETE /api/email/session
 * Clears the verified email session cookie when the citizen changes their email address.
 */
export async function DELETE() {
  await clearVerifiedEmailCookie();
  await clearPendingEmailOtpCookie();
  return NextResponse.json({ success: true });
}
