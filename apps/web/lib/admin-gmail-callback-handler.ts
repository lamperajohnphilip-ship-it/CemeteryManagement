import crypto from 'crypto';
import { NextResponse } from 'next/server';
import {
  getCurrentAdmin,
  createSessionToken,
  setSessionCookie,
} from './auth';
import { prisma } from './prisma';
import { computePasswordFingerprint } from './crypto';
import {
  revokeSessionJti,
  isSessionJtiRevoked,
  invalidateAdminSessionCache,
} from './login-security';
import { getBaseUrl, clearGmailAccessTokenCache } from './email';
import { resolveRequestOrigin } from './email-verification-token';
import {
  getGmailOAuthClientConfig,
  saveConnectedGmailApiToken,
} from './gmail-api-store';
import {
  ADMIN_GMAIL_OAUTH_STATE_COOKIE,
  consumeAdminGmailOAuthStateCookie,
} from './admin-gmail-oauth';

function redirectWithError(origin: string, message: string, tab = 'communications') {
  const url = new URL('/admin/settings', origin);
  url.searchParams.set('tab', tab);
  url.searchParams.set('gmailApi', 'error');
  url.searchParams.set('gmailApiError', message);
  const res = NextResponse.redirect(url);
  res.cookies.delete(ADMIN_GMAIL_OAUTH_STATE_COOKIE);
  return res;
}

/**
 * Shared handler for Admin Gmail API OAuth2 callback (works on both
 * `/api/auth/google/callback` and `/api/admin/gmail/callback`).
 */
export async function handleAdminGmailOAuthCallback(request: Request) {
  const reqUrl = new URL(request.url);
  const origin = resolveRequestOrigin(request, getBaseUrl());

  const oauthError = reqUrl.searchParams.get('error');
  const code = reqUrl.searchParams.get('code');
  const returnedState = reqUrl.searchParams.get('state');

  if (oauthError) {
    const friendly =
      oauthError === 'access_denied'
        ? 'Google authorization was cancelled. No changes were made.'
        : `Google authorization failed (${oauthError}).`;
    return redirectWithError(origin, friendly);
  }

  const statePayload = await consumeAdminGmailOAuthStateCookie(returnedState);
  if (!statePayload || !code) {
    return redirectWithError(
      origin,
      'Your Gmail API authorization session expired or failed security checks. Please try again.'
    );
  }

  const returnTab = statePayload.returnTab || 'communications';
  const redirectUri = statePayload.redirectUri || `${origin}/api/auth/google/callback`;

  const session = await getCurrentAdmin();
  if (session && session.adminId !== statePayload.adminId) {
    return redirectWithError(
      origin,
      'Administrator session mismatch. Please try connecting Gmail API again.',
      returnTab
    );
  }
  if (isSessionJtiRevoked(statePayload.sessionJti)) {
    return NextResponse.redirect(new URL('/admin-log?reason=expired', origin));
  }

  const cfg = getGmailOAuthClientConfig();
  if (!cfg.isClientConfigured) {
    return redirectWithError(origin, 'Gmail API OAuth credentials are not configured on the server.', returnTab);
  }

  try {
    // 1. Exchange authorization code + PKCE verifier for access_token & refresh_token
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        code_verifier: statePayload.codeVerifier,
      }).toString(),
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });

    const tokenJson = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson?.access_token) {
      const detail = tokenJson?.error_description || tokenJson?.error || `HTTP ${tokenRes.status}`;
      console.error('[Admin Gmail Callback Token Error]:', detail);
      return redirectWithError(
        origin,
        `Could not complete Google OAuth token exchange (${detail}). Verify that ${redirectUri} is added as an Authorized Redirect URI in Google Cloud Console.`,
        returnTab
      );
    }

    // 2. Fetch verified Gmail address from Google OpenID Connect UserInfo
    const userInfoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    const profile = await userInfoRes.json().catch(() => ({}));

    if (!userInfoRes.ok || !profile?.email || profile.email_verified !== true) {
      return redirectWithError(
        origin,
        'Google did not return a verified Gmail address for this account.',
        returnTab
      );
    }

    const cleanEmail = String(profile.email).trim().toLowerCase();
    const grantedScope = String(tokenJson.scope || '');
    const hasGmailSendScope = grantedScope.includes('gmail.send');
    const refreshToken = typeof tokenJson.refresh_token === 'string' ? tokenJson.refresh_token.trim() : '';

    const admin =
      (await prisma.admin.findUnique({ where: { id: statePayload.adminId } })) ||
      (await prisma.admin.findUnique({ where: { email: statePayload.currentEmail } }));

    if (!admin) {
      return redirectWithError(origin, 'Administrator account not found.', returnTab);
    }

    const oldEmail = admin.email.trim().toLowerCase();
    const isChangingEmail = cleanEmail !== oldEmail;

    // 3. Persist encrypted Gmail API refresh token if Google granted gmail.send + refresh_token
    let apiTokenSaved = false;
    if (refreshToken && hasGmailSendScope) {
      await saveConnectedGmailApiToken({ email: cleanEmail, refreshToken });
      clearGmailAccessTokenCache();
      apiTokenSaved = true;

      await prisma.systemSetting
        .upsert({
          where: { id: 'default' },
          update: { emailSenderAddress: cleanEmail, emailEnabled: true },
          create: { id: 'default', emailSenderAddress: cleanEmail, emailEnabled: true },
        })
        .catch(() => {});
    }

    // 3b. Sender-only connection mode (from Admin Settings -> SMS, Email & Automated Alerts)
    if (statePayload.mode === 'sender_only') {
      if (!apiTokenSaved) {
        return redirectWithError(
          origin,
          !hasGmailSendScope
            ? 'Google did not grant the "Send email on your behalf" (gmail.send) permission. Please click Connect Gmail API again and check the permission box.'
            : 'Google did not return an offline refresh token. Remove this app in Google Account → Security → Third-party access, then click Connect Gmail API again.',
          returnTab
        );
      }

      await prisma.adminAuditLog
        .create({
          data: {
            activity: `Connected Gmail REST API sender (${cleanEmail})`,
            category: 'SETTINGS_CHANGED',
            admin: oldEmail,
            status: 'Success',
            details: 'Authorized Gmail REST API v1 (gmail.send) for OTP codes, inquiry approvals, and recovery emails.',
          },
        })
        .catch(() => {});

      const successUrl = new URL('/admin/settings', origin);
      successUrl.searchParams.set('tab', returnTab);
      successUrl.searchParams.set('gmailApi', 'connected');
      successUrl.searchParams.set('gmailEmail', cleanEmail);
      successUrl.searchParams.set('apiAuthorized', '1');
      const res = NextResponse.redirect(successUrl);
      res.cookies.delete(ADMIN_GMAIL_OAUTH_STATE_COOKIE);
      return res;
    }

    // 4. Protect against unauthorized email change if password was not confirmed
    if (isChangingEmail && !statePayload.passwordConfirmed) {
      const url = new URL('/admin/settings', origin);
      url.searchParams.set('tab', returnTab);
      url.searchParams.set('gmailApi', apiTokenSaved ? 'api_only' : 'error');
      url.searchParams.set('gmailEmail', cleanEmail);
      url.searchParams.set(
        'gmailApiError',
        apiTokenSaved
          ? `Gmail API sender connected as ${cleanEmail}. To also switch your Admin Login & Forgot Password email from ${oldEmail} to ${cleanEmail}, enter your Current Password and click Connect with Gmail API again.`
          : `Enter your Current Password first to change your Admin Gmail from ${oldEmail} to ${cleanEmail}.`
      );
      const res = NextResponse.redirect(url);
      res.cookies.delete(ADMIN_GMAIL_OAUTH_STATE_COOKIE);
      return res;
    }

    if (isChangingEmail) {
      const duplicate = await prisma.admin.findUnique({ where: { email: cleanEmail } });
      if (duplicate && duplicate.id !== admin.id) {
        return redirectWithError(
          origin,
          `The Gmail ${cleanEmail} is already connected to another administrator account.`,
          returnTab
        );
      }
    }

    // 5. Mark Gmail verified in PostgreSQL & update Admin.email atomically
    const now = new Date();
    const subHash = crypto
      .createHash('sha256')
      .update(String(profile.sub || cleanEmail))
      .digest('hex')
      .slice(0, 24);

    await prisma.$transaction(async (tx) => {
      await tx.emailVerification.create({
        data: {
          email: cleanEmail,
          codeHash: `admin-otp:${admin.id}:google-oauth:${subHash}`,
          attempts: 0,
          verifiedAt: now,
          expiresAt: new Date(Date.now() + 5 * 60 * 1000),
        },
      });

      if (isChangingEmail) {
        await tx.admin.update({
          where: { id: admin.id },
          data: { email: cleanEmail },
        });
        await tx.passwordReset.updateMany({
          where: { email: oldEmail, usedAt: null },
          data: { usedAt: now },
        });
      }
    });

    // 6. Refresh HttpOnly admin session cookie with the verified email
    revokeSessionJti(session?.jti || statePayload.sessionJti);
    invalidateAdminSessionCache(oldEmail);
    invalidateAdminSessionCache(cleanEmail);

    const refreshedToken = await createSessionToken({
      adminId: admin.id,
      email: cleanEmail,
      name: admin.name || session?.name || 'Administrator',
      role: admin.role || session?.role || 'Administrator',
      department: admin.department || session?.department || 'MEEDO',
      pwdFp: computePasswordFingerprint(admin.password),
      sessionTimeoutMinutes: admin.sessionTimeout || 60,
    });
    await setSessionCookie(refreshedToken);

    await prisma.adminAuditLog
      .create({
        data: {
          activity: isChangingEmail
            ? `Administrator Gmail changed & connected via Gmail API (${oldEmail} → ${cleanEmail})`
            : `Administrator Gmail verified & connected via Gmail API (${cleanEmail})`,
          category: 'SETTINGS_CHANGED',
          admin: cleanEmail,
          status: 'Success',
          details: apiTokenSaved
            ? 'Verified via Google OAuth2 and authorized Gmail REST API v1 (gmail.send) for Forgot Password & system emails.'
            : 'Verified via Google OAuth2 and connected to Admin Sign-In & Forgot Password recovery.',
        },
      })
      .catch(() => {});

    const successUrl = new URL('/admin/settings', origin);
    successUrl.searchParams.set('tab', returnTab);
    successUrl.searchParams.set('gmailApi', 'connected');
    successUrl.searchParams.set('gmailEmail', cleanEmail);
    if (apiTokenSaved) {
      successUrl.searchParams.set('apiAuthorized', '1');
    }
    const res = NextResponse.redirect(successUrl);
    res.cookies.delete(ADMIN_GMAIL_OAUTH_STATE_COOKIE);
    return res;
  } catch (err: any) {
    console.error('[Admin Gmail Callback Exception]:', err);
    return redirectWithError(
      origin,
      err?.message || 'Unexpected error while completing Gmail API authorization.',
      returnTab
    );
  }
}
