import { NextResponse } from 'next/server';
import { getGoogleOAuthConfig } from '../../../../../lib/email-verification-token';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/auth/google/status
 * Reports whether Google OAuth 2.0 Sign-In is configured on the server
 * without ever exposing client secrets.
 */
export async function GET() {
  const { isConfigured } = getGoogleOAuthConfig();
  return NextResponse.json({ oauthEnabled: isConfigured });
}
