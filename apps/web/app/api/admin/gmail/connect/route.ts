import { NextResponse } from 'next/server';
import { getCurrentAdmin } from '../../../../../lib/auth';
import { prisma } from '../../../../../lib/prisma';
import { verifyPassword } from '../../../../../lib/crypto';
import { getBaseUrl } from '../../../../../lib/email';
import { resolveRequestOrigin } from '../../../../../lib/email-verification-token';
import { getGmailOAuthClientConfig } from '../../../../../lib/gmail-api-store';
import { createAdminGmailOAuthStateCookie } from '../../../../../lib/admin-gmail-oauth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
    const redirectUri = `${origin}/api/admin/gmail/callback`;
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
    const isChangingEmail = Boolean(targetEmail) && targetEmail !== currentEmail;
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

    const { state, codeChallenge } = await createAdminGmailOAuthStateCookie({
      adminId: admin.id,
      currentEmail,
      sessionJti: session.jti,
      passwordConfirmed,
    });

    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', cfg.clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set(
      'scope',
      'openid email profile https://www.googleapis.com/auth/gmail.send'
    );
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('include_granted_scopes', 'true');
    authUrl.searchParams.set('prompt', 'consent select_account');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    if (targetEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      authUrl.searchParams.set('login_hint', targetEmail);
    }

    return NextResponse.json({
      success: true,
      authUrl: authUrl.toString(),
    });
  } catch (err: any) {
    console.error('[Admin Gmail Connect Error]:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to initiate Gmail API connection.' },
      { status: 500 }
    );
  }
}
