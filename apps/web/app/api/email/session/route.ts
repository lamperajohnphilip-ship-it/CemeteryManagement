import { NextResponse } from 'next/server';
import {
  clearVerifiedEmailCookie,
  getVerifiedEmailCookie,
} from '../../../../lib/email-verification-token';
import { isEmailVerifiedRecently } from '../../../actions/otp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/email/session
 * Returns the server-verified email bound to the caller's HttpOnly signed cookie.
 * Never trusts query string parameters to prevent client-side spoofing.
 */
export async function GET() {
  const cookieData = await getVerifiedEmailCookie();
  if (!cookieData) {
    return NextResponse.json({ verified: false, email: null, method: null, name: null });
  }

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

/**
 * DELETE /api/email/session
 * Clears the verified email session cookie when the citizen changes their email address.
 */
export async function DELETE() {
  await clearVerifiedEmailCookie();
  return NextResponse.json({ success: true });
}
