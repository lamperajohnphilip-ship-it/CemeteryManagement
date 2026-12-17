import { NextResponse } from 'next/server';
import { sendEmailOtp } from '../../../actions/otp';
import { getBaseUrl } from '../../../../lib/email';
import {
  buildPendingEmailOtpCookieToken,
  PENDING_EMAIL_OTP_COOKIE,
  resolveRequestOrigin,
} from '../../../../lib/email-verification-token';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { email, name } = body;

    if (!email || !email.trim()) {
      return NextResponse.json(
        { success: false, message: 'Email address is required.' },
        { status: 400 }
      );
    }

    const origin = resolveRequestOrigin(request, getBaseUrl());
    const result = await sendEmailOtp(email, name, origin);

    if (result.success) {
      const response = NextResponse.json({
        success: true,
        message: result.message,
      });
      if ('verificationId' in result && result.verificationId && result.email) {
        const { token, maxAge } = buildPendingEmailOtpCookieToken({
          verificationId: result.verificationId,
          email: result.email,
          ttlMinutes: 10,
        });
        response.cookies.set(PENDING_EMAIL_OTP_COOKIE, token, {
          httpOnly: true,
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
          path: '/',
          maxAge,
        });
      }
      return response;
    } else {
      return NextResponse.json(result, { status: 400 });
    }
  } catch (error: any) {
    console.error('[API Error send-verification]:', error?.message || error);
    return NextResponse.json(
      { success: false, message: error?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
