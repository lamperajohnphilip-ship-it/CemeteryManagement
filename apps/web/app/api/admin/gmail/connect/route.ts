import { NextResponse } from 'next/server';
import { getCurrentAdmin } from '../../../../../lib/auth';
import { prisma } from '../../../../../lib/prisma';
import { verifyPassword } from '../../../../../lib/crypto';
import { getBaseUrl } from '../../../../../lib/email';
import { resolveRequestOrigin } from '../../../../../lib/email-verification-token';
import { getGmailOAuthClientConfig } from '../../../../../lib/gmail-api-store';
import {
  ADMIN_GMAIL_OAUTH_STATE_COOKIE,
  buildAdminGmailOAuthStateCookieToken,
} from '../../../../../lib/admin-gmail-oauth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function buildGoogleGmailAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  loginHint?: string;
}) {
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', params.clientId);
  authUrl.searchParams.set('redirect_uri', params.redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set(
    'scope',
    'openid email profile https://www.googleapis.com/auth/gmail.send'
  );
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('prompt', 'consent select_account');
  authUrl.searchParams.set('state', params.state);
  authUrl.searchParams.set('code_challenge', params.codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  if (params.loginHint && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(params.loginHint)) {
    authUrl.searchParams.set('login_hint', params.loginHint);
  }
  return authUrl.toString();
}

/**
 * GET /api/admin/gmail/connect
 * Direct 1-click redirect from Admin Settings → SMS, Email & Automated Alerts to authorize
 * Gmail REST API v1 (`gmail.send`) for sending OTP codes, approval emails, and recovery codes.
 */
export async function GET(request: Request) {
  const reqUrl = new URL(request.url);
  const origin = resolveRequestOrigin(request, getBaseUrl());
  // Reuse the already-registered Google OAuth callback URI so Google never throws redirect_uri_mismatch
  const redirectUri = `${origin}/api/auth/google/callback`;
  const returnTab = reqUrl.searchParams.get('tab') === 'account' ? 'account' : 'communications';
  const mode = reqUrl.searchParams.get('mode') === 'verify_admin' ? 'verify_admin' : 'sender_only';

  const session = await getCurrentAdmin();
  if (!session) {
    return NextResponse.redirect(new URL('/admin-log', origin));
  }

  const cfg = getGmailOAuthClientConfig();
  if (!cfg.isClientConfigured) {
    const errUrl = new URL('/admin/settings', origin);
    errUrl.searchParams.set('tab', returnTab);
    errUrl.searchParams.set('gmailApi', 'error');
    errUrl.searchParams.set(
      'gmailApiError',
      'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set in .env.local / Vercel.'
    );
    return NextResponse.redirect(errUrl);
  }

  const admin =
    (await prisma.admin.findUnique({ where: { id: session.adminId } })) ||
    (await prisma.admin.findUnique({ where: { email: session.email } }));

  const currentEmail = (admin?.email || session.email).trim().toLowerCase();
  const { state, codeChallenge, token, maxAge } = buildAdminGmailOAuthStateCookieToken({
    adminId: admin?.id || session.adminId,
    currentEmail,
    sessionJti: session.jti,
    passwordConfirmed: false,
    mode,
    returnTab,
    redirectUri,
  });

  const authUrl = buildGoogleGmailAuthUrl({
    clientId: cfg.clientId,
    redirectUri,
    state,
    codeChallenge,
  });

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(ADMIN_GMAIL_OAUTH_STATE_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  });
  return response;
}

/**
 * POST /api/admin/gmail/connect
 * Starts a PKCE + CSRF-protected Google OAuth2 flow with `gmail.send` scope so an
 * authenticated administrator can verify/change their Gmail AND authorize the Gmail REST API
 * for sending OTP codes, Forgot Password links, and system notifications.
 */
export async function POST(request: Request) {
  try {
    const session = await getCurrentAdmin();
    if (!session) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized. Please sign in as an administrator.' },
        { status: 401 }
      );
    }

    const origin = resolveRequestOrigin(request, getBaseUrl());
    const redirectUri = `${origin}/api/auth/google/callback`;
    const cfg = getGmailOAuthClientConfig();

    if (!cfg.isClientConfigured) {
      return NextResponse.json({
        success: false,
        unconfigured: true,
        callbackUrl: redirectUri,
        error:
          'Gmail API OAuth credentials are not configured yet. Add GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET (or GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET) in .env / Vercel and register the Authorized Redirect URI in Google Cloud Console.',
      });
    }

    const body = await request.json().catch(() => ({}));
    const targetEmail =
      typeof body?.targetEmail === 'string' ? body.targetEmail.trim().toLowerCase() : '';
    const currentPassword =
      typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    const mode = body?.mode === 'sender_only' ? 'sender_only' : 'verify_admin';
    const returnTab = body?.tab === 'communications' ? 'communications' : 'account';

    const admin =
      (await prisma.admin.findUnique({ where: { id: session.adminId } })) ||
      (await prisma.admin.findUnique({ where: { email: session.email } }));

    if (!admin) {
      return NextResponse.json(
        { success: false, error: 'Administrator account not found.' },
        { status: 404 }
      );
    }

    const currentEmail = admin.email.trim().toLowerCase();
    const isChangingEmail = mode !== 'sender_only' && Boolean(targetEmail) && targetEmail !== currentEmail;
    let passwordConfirmed = false;

    if (currentPassword) {
      if (!verifyPassword(currentPassword, admin.password)) {
        return NextResponse.json(
          { success: false, error: 'Current password is incorrect.' },
          { status: 400 }
        );
      }
      passwordConfirmed = true;
    } else if (isChangingEmail) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Please enter your current password before switching your administrator Gmail via Google.',
        },
        { status: 400 }
      );
    }

    if (isChangingEmail) {
      const duplicate = await prisma.admin.findUnique({ where: { email: targetEmail } });
      if (duplicate && duplicate.id !== admin.id) {
        return NextResponse.json(
          {
            success: false,
            error: 'This Gmail address is already connected to another administrator account.',
          },
          { status: 409 }
        );
      }
    }

    const { state, codeChallenge, token, maxAge } = buildAdminGmailOAuthStateCookieToken({
      adminId: admin.id,
      currentEmail,
      sessionJti: session.jti,
      passwordConfirmed,
      mode,
      returnTab,
      redirectUri,
    });

    const authUrl = buildGoogleGmailAuthUrl({
      clientId: cfg.clientId,
      redirectUri,
      state,
      codeChallenge,
      loginHint: targetEmail || undefined,
    });

    const response = NextResponse.json({
      success: true,
      authUrl,
    });
    response.cookies.set(ADMIN_GMAIL_OAUTH_STATE_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge,
    });
    return response;
  } catch (err: any) {
    console.error('[Admin Gmail Connect Error]:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to initiate Gmail API connection.' },
      { status: 500 }
    );
  }
}
