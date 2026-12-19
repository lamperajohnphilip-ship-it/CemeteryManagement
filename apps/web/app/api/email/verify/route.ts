import { NextResponse } from 'next/server';
import { verifyEmailOtp } from '../../../actions/otp';
import { getBaseUrl } from '../../../../lib/email';
import {
  buildVerifiedEmailCookieToken,
  PENDING_EMAIL_OTP_COOKIE,
  resolveRequestOrigin,
  VERIFIED_EMAIL_COOKIE,
} from '../../../../lib/email-verification-token';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const origin = resolveRequestOrigin(request, getBaseUrl());
  try {
    const { searchParams } = new URL(request.url);
    const rawEmail = searchParams.get('email');
    const rawCode = searchParams.get('code');

    if (!rawEmail || !rawCode) {
      return NextResponse.redirect(
        new URL(
          '/inquiries?step=3&error=' + encodeURIComponent('Invalid or missing verification link parameters.'),
          origin
        )
      );
    }

    // URLSearchParams already decodes percent-encoded characters (avoid double-decoding errors on '+' etc.)
    const cleanEmail = rawEmail.trim().toLowerCase();
    const cleanCode = rawCode.trim();

    const result = await verifyEmailOtp(cleanEmail, cleanCode);

    if (result.success) {
      const response = NextResponse.redirect(
        new URL('/inquiries?step=3&emailVerified=1', origin)
      );
      const { token, maxAge } = buildVerifiedEmailCookieToken({
        email: cleanEmail,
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
    } else {
      return NextResponse.redirect(
        new URL(`/inquiries?step=3&error=${encodeURIComponent(result.message)}`, origin)
      );
    }
  } catch (error: any) {
    console.error('API Error in GET email verification link:', error);
    return NextResponse.redirect(
      new URL(
        '/inquiries?step=3&error=' + encodeURIComponent(error?.message || 'Verification failed.'),
        origin
      )
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { email, code } = body;

    if (!email || !code) {
      return NextResponse.json(
        { success: false, message: 'Email and 6-digit verification code are required.' },
        { status: 400 }
      );
    }

    const result = await verifyEmailOtp(email, code);

    if (result.success && result.email) {
      const response = NextResponse.json(result);
      const { token, maxAge } = buildVerifiedEmailCookieToken({
        email: result.email,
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
    } else {
      return NextResponse.json(result, { status: 400 });
    }
  } catch (error: any) {
    console.error('API Error in email verification:', error);
    return NextResponse.json(
      { success: false, message: error?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
