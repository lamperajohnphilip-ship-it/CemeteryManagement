import { NextResponse } from 'next/server';
import { retryInquiryApprovalSms } from '../../../actions/inquiry';
import { requireAdmin } from '../../../../lib/auth';

/**
 * POST /api/inquiries/resend-sms
 * Retries the automatic approval SMS for an already-approved inquiry
 * without changing or re-approving the inquiry status.
 */
export async function POST(request: Request) {
  try {
    try {
      await requireAdmin();
    } catch (authErr: any) {
      return NextResponse.json(
        { success: false, error: authErr?.message || 'Unauthorized' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { id, recipientOverride } = body || {};

    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Missing required inquiry id parameter.' },
        { status: 400 }
      );
    }

    const result = await retryInquiryApprovalSms(Number(id), recipientOverride);
    if (result.success) {
      return NextResponse.json(result);
    }
    return NextResponse.json(result, { status: (result as any).alreadySent ? 409 : 400 });
  } catch (error: any) {
    console.error('API Error in resend-sms inquiry endpoint:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
