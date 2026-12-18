import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '../../../../../lib/auth';
import { fetchSemaphoreCreditBalance } from '../../../../../lib/semaphore-client';
import { getSmsRuntimeConfig } from '../../../../../lib/sms-control';
import { classifySmsCreditBalance } from '../../../../../lib/sms-utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/sms/balance
 * Retrieves the live Semaphore account credit balance directly from Semaphore API v4
 * (GET /account?apikey=...) using backend environment credentials.
 * Never exposes API credentials and never returns simulated or stale balances on failure.
 * Restricted to authenticated administrators.
 */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Unauthorized' },
      { status: 401 }
    );
  }

  try {
    const forceRefresh = request.nextUrl.searchParams.get('refresh') === '1';
    const [balanceRes, config] = await Promise.all([
      fetchSemaphoreCreditBalance({ forceRefresh }),
      getSmsRuntimeConfig(),
    ]);

    if (!balanceRes.configured) {
      return NextResponse.json(
        {
          success: false,
          configured: false,
          creditBalance: null,
          creditStatus: classifySmsCreditBalance(null, config.lowCreditThreshold),
          lowCreditThreshold: config.lowCreditThreshold,
          smsEnabled: config.smsEnabled,
          retrievedAt: null,
          error:
            balanceRes.error ||
            'Semaphore API key is not configured in server environment variables.',
        },
        { status: 400 }
      );
    }

    if (!balanceRes.success || balanceRes.creditBalance === null) {
      return NextResponse.json(
        {
          success: false,
          configured: true,
          creditBalance: null,
          creditStatus: classifySmsCreditBalance(null, config.lowCreditThreshold),
          lowCreditThreshold: config.lowCreditThreshold,
          smsEnabled: config.smsEnabled,
          retrievedAt: null,
          httpStatus: balanceRes.httpStatus,
          error: balanceRes.error || 'Could not retrieve live balance from Semaphore.',
        },
        { status: balanceRes.httpStatus && balanceRes.httpStatus >= 400 ? balanceRes.httpStatus : 502 }
      );
    }

    const creditStatus = classifySmsCreditBalance(
      balanceRes.creditBalance,
      config.lowCreditThreshold
    );

    return NextResponse.json({
      success: true,
      configured: true,
      creditBalance: balanceRes.creditBalance,
      creditStatus,
      lowCreditThreshold: config.lowCreditThreshold,
      smsEnabled: config.smsEnabled,
      accountId: balanceRes.accountId,
      accountName: balanceRes.accountName,
      accountStatus: balanceRes.accountStatus,
      senderName: balanceRes.senderName,
      activeSenderNames: balanceRes.activeSenderNames || [],
      senderNameWarning: balanceRes.senderNameWarning || null,
      rateLimited: Boolean(balanceRes.rateLimited),
      retrievedAt: balanceRes.retrievedAt || new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('[API /api/admin/sms/balance Error]', error);
    return NextResponse.json(
      {
        success: false,
        configured: true,
        creditBalance: null,
        retrievedAt: null,
        error: error?.message || 'Unexpected server error while fetching Semaphore credit balance.',
      },
      { status: 500 }
    );
  }
}
