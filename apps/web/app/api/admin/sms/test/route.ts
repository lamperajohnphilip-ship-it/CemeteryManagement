import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '../../../../../lib/auth';
import { fetchSemaphoreAccount } from '../../../../../lib/semaphore-client';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/sms/test
 * Diagnostic endpoint to verify Semaphore API v4 connectivity and credit balance.
 * Uses server-side environment variables (API_BASE_URL, API_KEY / SEMAPHORE_API_KEY).
 * Restricted to authorized administrators.
 */
export async function GET(_req: NextRequest) {
  try {
    await requireAdmin();
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error?.message || 'Unauthorized' },
      { status: error?.message?.includes('Forbidden') ? 403 : 401 }
    );
  }

  const result = await fetchSemaphoreAccount();

  if (!result.configured) {
    return NextResponse.json(
      {
        success: false,
        configured: false,
        message: result.error || 'API_KEY / SEMAPHORE_API_KEY is not configured in environment variables.',
      },
      { status: 400 }
    );
  }

  if (!result.success) {
    return NextResponse.json(
      {
        success: false,
        configured: true,
        httpStatus: result.httpStatus,
        error: result.error,
        message: result.error || 'Semaphore API key was rejected or gateway is unreachable.',
      },
      { status: result.httpStatus && result.httpStatus >= 400 ? result.httpStatus : 502 }
    );
  }

  return NextResponse.json({
    success: true,
    configured: true,
    senderName: result.senderName,
    activeSenderNames: result.activeSenderNames || [],
    senderNameWarning: result.senderNameWarning || null,
    account: result.account,
    retrievedAt: new Date().toISOString(),
    message: result.senderNameWarning
      ? `Semaphore API connected, but check sender name: ${result.senderNameWarning}`
      : 'Semaphore API connected successfully!',
  });
}
