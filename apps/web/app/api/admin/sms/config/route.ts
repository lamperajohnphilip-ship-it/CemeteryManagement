import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requireAdmin, requireRole } from '../../../../../lib/auth';
import { getSmsRuntimeConfig, updateSmsRuntimeConfig } from '../../../../../lib/sms-control';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/sms/config
 * Returns persisted global SMS ON/OFF status and low-credit warning threshold.
 * Restricted to authenticated administrators.
 */
export async function GET() {
  try {
    await requireAdmin();
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Unauthorized' },
      { status: 401 }
    );
  }

  try {
    const config = await getSmsRuntimeConfig();
    return NextResponse.json({
      success: true,
      config,
    });
  } catch (error: any) {
    console.error('[API /api/admin/sms/config GET Error]', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to load SMS configuration.' },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/admin/sms/config
 * Updates persisted global SMS ON/OFF toggle and/or low-credit warning threshold.
 * Restricted to authenticated administrators.
 */
export async function PATCH(req: NextRequest) {
  let session;
  try {
    session = await requireRole(['Super Administrator']);
  } catch (error: any) {
    const msg = error?.message || 'Unauthorized';
    return NextResponse.json(
      { success: false, error: msg },
      { status: msg.startsWith('Forbidden') ? 403 : 401 }
    );
  }

  try {
    const body = await req.json();
    const updates: { smsEnabled?: boolean; lowCreditThreshold?: number } = {};

    if (body && typeof body.smsEnabled === 'boolean') {
      updates.smsEnabled = body.smsEnabled;
    }
    if (body && body.lowCreditThreshold !== undefined) {
      const parsed = Number(body.lowCreditThreshold);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100000) {
        return NextResponse.json(
          { success: false, error: 'Low-credit warning threshold must be a whole number between 1 and 100,000.' },
          { status: 400 }
        );
      }
      updates.lowCreditThreshold = Math.floor(parsed);
    }

    if (updates.smsEnabled === undefined && updates.lowCreditThreshold === undefined) {
      return NextResponse.json(
        { success: false, error: 'Provide smsEnabled and/or lowCreditThreshold to update.' },
        { status: 400 }
      );
    }

    const config = await updateSmsRuntimeConfig(updates, {
      name: session.name,
      email: session.email,
    });

    try {
      revalidatePath('/admin/sms');
      revalidatePath('/admin/settings');
      revalidatePath('/admin/inquiries');
    } catch {
      // Ignore outside Next request cache
    }

    return NextResponse.json({
      success: true,
      config,
      message:
        typeof updates.smsEnabled === 'boolean'
          ? updates.smsEnabled
            ? 'SMS notifications are now ENABLED across the system.'
            : 'SMS notifications are now DISABLED. Outgoing SMS sending is paused.'
          : `Low-credit warning threshold saved (${config.lowCreditThreshold} credits).`,
    });
  } catch (error: any) {
    console.error('[API /api/admin/sms/config PATCH Error]', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to update SMS configuration.' },
      { status: 500 }
    );
  }
}
