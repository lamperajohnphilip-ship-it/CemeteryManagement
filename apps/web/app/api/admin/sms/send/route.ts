import { NextRequest, NextResponse } from 'next/server';
import { sendSmsNotification, sendBulkSmsNotification } from '../../../../actions/sms';
import { requireAdmin } from '../../../../../lib/auth';

/**
 * POST /api/admin/sms/send
 * 
 * Internal secure backend endpoint for dispatching SMS notifications via Semaphore.
 * Validates the payload, executes server-side SMS dispatch, logs to DB,
 * and returns safe responses without exposing API keys.
 */
export async function POST(req: NextRequest) {
  try {
    // Defense-in-depth: verify admin session and use authenticated identity for sentBy
    const session = await requireAdmin();
    const body = await req.json();
    const {
      recipient,
      recipients,
      recipientName,
      message,
      type = 'CUSTOM',
      deceasedRecordId,
      payorId,
      paymentRecordId,
      inquiryId,
      allowDuplicate,
    } = body;
    const sentBy = session.name || session.email;

    // Handle Bulk SMS if an array of recipients is provided
    if (Array.isArray(recipients) && recipients.length > 0) {
      if (!message && !recipients.some(r => r.message)) {
        return NextResponse.json(
          { success: false, error: 'SMS message content is required.' },
          { status: 400 }
        );
      }

      const result = await sendBulkSmsNotification({
        recipients,
        defaultMessage: message,
        type,
        sentBy,
      });

      const statusCode = (result as any).disabled
        ? 503
        : (result as any).insufficientCredits
          ? 402
          : result.success
            ? 200
            : 400;
      return NextResponse.json(result, { status: statusCode });
    }

    // Handle Single SMS (can auto-resolve recipient from linked DB record if relational ID provided)
    if ((!recipient || !recipient.trim()) && !deceasedRecordId && !payorId && !paymentRecordId && !inquiryId) {
      return NextResponse.json(
        { success: false, error: 'Recipient phone number or a linked record ID is required.' },
        { status: 400 }
      );
    }

    if (!message || !message.trim()) {
      return NextResponse.json(
        { success: false, error: 'SMS message content is required.' },
        { status: 400 }
      );
    }

    const result = await sendSmsNotification({
      recipient,
      recipientName,
      message,
      type,
      sentBy,
      deceasedRecordId,
      payorId,
      paymentRecordId,
      inquiryId: inquiryId !== undefined ? Number(inquiryId) : undefined,
      allowDuplicate: Boolean(allowDuplicate),
    });

    if (!result.success) {
      const httpStatus =
        (result as any).unconfigured || (result as any).disabled
          ? 503
          : (result as any).insufficientCredits
            ? 402
            : 400;
      return NextResponse.json(
        {
          success: false,
          error: result.error || 'Failed to send SMS.',
          status: (result as any).status || 'Failed',
          messageId: (result as any).messageId || null,
          smsLogId: (result as any).smsLogId || null,
          unconfigured: (result as any).unconfigured || false,
          disabled: (result as any).disabled || false,
          skipped: (result as any).skipped || false,
          insufficientCredits: (result as any).insufficientCredits || false,
          availableCredits: (result as any).availableCredits ?? null,
          requiredCredits: (result as any).requiredCredits ?? null,
          duplicatePrevented: (result as any).duplicatePrevented || false,
        },
        { status: httpStatus }
      );
    }

    const providerStatus = result.status || 'Queued';
    const statusMessage =
      providerStatus === 'Delivered'
        ? 'SMS delivered to recipient.'
        : providerStatus === 'Sent'
          ? 'SMS accepted and sent to recipient carrier.'
          : `SMS accepted by Semaphore (${providerStatus}) and queued for carrier delivery.`;

    return NextResponse.json({
      success: true,
      message: statusMessage,
      messageId: result.messageId,
      smsLogId: (result as any).smsLogId || null,
      status: providerStatus,
      senderName: (result as any).senderName || null,
      network: (result as any).network || null,
      recipient: result.recipient,
      sentAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('[API /api/admin/sms/send Error]', error);
    const msg = error?.message || 'Internal server error while processing SMS.';
    const status = msg.startsWith('Unauthorized') ? 401 : msg.startsWith('Forbidden') ? 403 : 500;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
