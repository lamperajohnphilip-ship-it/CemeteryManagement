import { handleAdminGmailOAuthCallback } from '../../../../../lib/admin-gmail-callback-handler';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/admin/gmail/callback
 * Delegates to the shared Admin Gmail API OAuth2 callback handler.
 */
export async function GET(request: Request) {
  return handleAdminGmailOAuthCallback(request);
}
