import crypto from 'crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { prisma } from '../../../../../lib/prisma';
import {
  consumeGoogleOAuthStateCookie,
  getGoogleOAuthConfig,
  GOOGLE_OAUTH_STATE_COOKIE,
  resolveRequestOrigin,
  setVerifiedEmailCookie,
} from '../../../../../lib/email-verification-token';
import { ADMIN_GMAIL_OAUTH_STATE_COOKIE } from '../../../../../lib/admin-gmail-oauth';
import { handleAdminGmailOAuthCallback } from '../../../../../lib/admin-gmail-callback-handler';
import { sendEmailOtp } from '../../../../actions/otp';
import { getBaseUrl } from '../../../../../lib/email';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/auth/google/callback
 * Verifies CSRF state + PKCE code_verifier, exchanges Google's authorization code
 * server-to-server, validates `email_verified === true`, writes an audited DB verification
 * record, and binds the verified Gmail to the user's browser via an HttpOnly signed cookie.
 */
export async function GET(request: Request) {
  // If this OAuth return originated from Admin Settings -> Connect Gmail API, handle it securely here
  const cookieStore = await cookies();
  const hasAdminGmailState = Boolean(cookieStore.get(ADMIN_GMAIL_OAUTH_STATE_COOKIE)?.value);
  const hasPublicGoogleState = Boolean(cookieStore.get(GOOGLE_OAUTH_STATE_COOKIE)?.value);
  if (hasAdminGmailState && !hasPublicGoogleState) {
    return handleAdminGmailOAuthCallback(request);
  }

  const reqUrl = new URL(request.url);
  const origin = resolveRequestOrigin(request, getBaseUrl());
  const { clientId, clientSecret, redirectUriOverride, isConfigured } = getGoogleOAuthConfig();
  const redirectUri = redirectUriOverride || `${origin}/api/auth/google/callback`;

  const oauthError = reqUrl.searchParams.get('error');
  const code = reqUrl.searchParams.get('code');
  const returnedState = reqUrl.searchParams.get('state');

  if (oauthError) {
    const friendly =
      oauthError === 'access_denied'
        ? 'Google sign-in was cancelled. You can retry or verify with a 6-digit Gmail OTP code.'
        : `Google sign-in failed (${oauthError}).`;
    return NextResponse.redirect(
      new URL(`/inquiries?step=3&error=${encodeURIComponent(friendly)}`, origin)
    );
  }

  // 1. Validate single-use CSRF state & PKCE verifier from HttpOnly signed cookie
  const statePayload = await consumeGoogleOAuthStateCookie(returnedState);
  if (!statePayload || !code) {
    return NextResponse.redirect(
      new URL(
        `/inquiries?step=3&error=${encodeURIComponent(
          'Your Google verification session expired or failed security checks. Please try again.'
        )}`,
        origin
      )
    );
  }

  if (!isConfigured) {
    return NextResponse.redirect(
      new URL(
        `/inquiries?step=3&error=${encodeURIComponent('Google OAuth is not configured on the server.')}`,
        origin
      )
    );
  }

  try {
    // 2. Exchange authorization code + PKCE code_verifier server-side
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        code_verifier: statePayload.codeVerifier,
      }).toString(),
      cache: 'no-store',
    });

    const tokenJson = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson?.access_token) {
      console.error('[Google OAuth Token Error]:', tokenJson?.error || tokenRes.status);
      return NextResponse.redirect(
        new URL(
          `/inquiries?error=${encodeURIComponent(
            'Could not complete Google authentication. Please try again or use 6-digit Gmail OTP.'
          )}`,
          origin
        )
      );
    }

    // 3. Fetch verified identity profile directly from Google OpenID Connect UserInfo
    const userInfoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      cache: 'no-store',
    });
    const profile = await userInfoRes.json().catch(() => ({}));

    if (!userInfoRes.ok || !profile?.email || profile.email_verified !== true) {
      return NextResponse.redirect(
        new URL(
          `/inquiries?error=${encodeURIComponent(
            'Google did not confirm a verified email address for this account.'
          )}`,
          origin
        )
      );
    }

    const cleanEmail = String(profile.email).trim().toLowerCase();
    const displayName = typeof profile.name === 'string' ? profile.name.trim() : '';
    const subHash = crypto
      .createHash('sha256')
      .update(String(profile.sub || cleanEmail))
      .digest('hex')
      .slice(0, 24);

    // 4. Optional dual-factor mode: send a 6-digit OTP to the Google-authenticated email
    if (statePayload.mode === 'otp') {
      const otpRes = await sendEmailOtp(cleanEmail, displayName || undefined);
      const target = new URL(statePayload.returnTo || '/inquiries?step=3', origin);
      target.searchParams.set('googleAuth', otpRes.success ? 'otp_sent' : 'otp_error');
      target.searchParams.set('googleEmail', cleanEmail);
      if (displayName) target.searchParams.set('googleName', displayName);
      if (!otpRes.success && otpRes.message) {
        target.searchParams.set('error', otpRes.message);
      }
      return NextResponse.redirect(target);
    }

    // 5. Direct verified Google Sign-In: persist verified record + bind HttpOnly signed session cookie
    await prisma.emailVerification.updateMany({
      where: { email: cleanEmail, verifiedAt: null },
      data: { expiresAt: new Date() },
    });

    await prisma.emailVerification.create({
      data: {
        email: cleanEmail,
        codeHash: `google-oauth-verified:${subHash}`,
        expiresAt: new Date(Date.now() + 3 * 60 * 60 * 1000), // 3 hours
        verifiedAt: new Date(),
        attempts: 0,
      },
    });

    await setVerifiedEmailCookie({
      email: cleanEmail,
      name: displayName || undefined,
      method: 'google_oauth',
      ttlMinutes: 180,
    });

    const target = new URL(statePayload.returnTo || '/inquiries?step=3', origin);
    target.searchParams.set('googleAuth', 'verified');
    return NextResponse.redirect(target);
  } catch (err: any) {
    console.error('[Google OAuth Callback Exception]:', err?.message || err);
    return NextResponse.redirect(
      new URL(
        `/inquiries?step=3&error=${encodeURIComponent(
          'Security error during Google verification. Please try again.'
        )}`,
        origin
      )
    );
  }
}
