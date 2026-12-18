import { NextResponse } from 'next/server';
import {
  createGoogleOAuthStateCookie,
  getGoogleOAuthConfig,
  resolveRequestOrigin,
} from '../../../../../lib/email-verification-token';
import { getBaseUrl } from '../../../../../lib/email';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/auth/google/start
 * Initiates a PKCE (S256) + CSRF-protected Google OAuth 2.0 sign-in flow so citizens
 * can verify their Gmail account directly through Google Login.
 *
 * Optional query param:
 *   ?mode=otp  -> after Google Login verifies ownership, also sends a 6-digit OTP to the verified Gmail
 *   ?mode=direct (default) -> verifies Gmail directly via Google's signed email_verified claim
 *   ?step=3 -> restores the final inquiry review & verification step after callback
 */
export async function GET(request: Request) {
  const reqUrl = new URL(request.url);
  const mode = reqUrl.searchParams.get('mode') === 'otp' ? 'otp' : 'direct';
  const emailHint = (reqUrl.searchParams.get('email') || '').trim().toLowerCase();
  const stepParam = reqUrl.searchParams.get('step') === '3' ? '3' : '';

  const { clientId, redirectUriOverride, isConfigured } = getGoogleOAuthConfig();

  // Compute canonical callback origin matching the incoming request host (works on localhost & Vercel)
  const origin = resolveRequestOrigin(request, getBaseUrl());
  const redirectUri = redirectUriOverride || `${origin}/api/auth/google/callback`;
  const returnPath = stepParam ? `/inquiries?step=${stepParam}` : '/inquiries';

  if (!isConfigured) {
    const fallbackUrl = new URL(returnPath, origin);
    fallbackUrl.searchParams.set('googleAuth', 'unconfigured');
    fallbackUrl.searchParams.set(
      'error',
      'Google Sign-In OAuth is not yet configured on the server. Use 6-digit Gmail OTP verification below.'
    );
    return NextResponse.redirect(fallbackUrl);
  }

  const { state, codeChallenge } = await createGoogleOAuthStateCookie(mode, returnPath);

  const googleAuthUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  googleAuthUrl.searchParams.set('client_id', clientId);
  googleAuthUrl.searchParams.set('redirect_uri', redirectUri);
  googleAuthUrl.searchParams.set('response_type', 'code');
  googleAuthUrl.searchParams.set('scope', 'openid email profile');
  googleAuthUrl.searchParams.set('state', state);
  googleAuthUrl.searchParams.set('code_challenge', codeChallenge);
  googleAuthUrl.searchParams.set('code_challenge_method', 'S256');
  googleAuthUrl.searchParams.set('prompt', 'select_account');
  if (emailHint && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailHint)) {
    googleAuthUrl.searchParams.set('login_hint', emailHint);
  }

  return NextResponse.redirect(googleAuthUrl.toString());
}
