import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { verifyAdminSession } from '../../../../lib/auth';
import { syncDueDateNotifications } from '../../../../lib/due-date-notifications';

export const dynamic = 'force-dynamic';

function isAuthorizedCronRequest(request: NextRequest): boolean {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!secret) return false;

  const authHeader = (request.headers.get('authorization') || '').trim();
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(authHeader, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function handleDueDateCron(request: NextRequest) {
  const cronOk = isAuthorizedCronRequest(request);
  if (!cronOk) {
    const admin = await verifyAdminSession();
    if (!admin.success || !admin.session) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized cron or admin request.' },
        { status: 401 }
      );
    }
  }

  const summary = await syncDueDateNotifications({ force: true });
  return NextResponse.json(summary, {
    status: summary.success ? 200 : 500,
    headers: { 'Cache-Control': 'no-store' },
  });
}

/**
 * Scheduled daily endpoint (Asia/Manila) that scans all active rental obligations,
 * creates/updates 7-day advance admin notifications without duplicates,
 * handles overdue records separately, and resolves settled obligations.
 * Never triggers outgoing SMS automatically.
 */
export async function GET(request: NextRequest) {
  return handleDueDateCron(request);
}

export async function POST(request: NextRequest) {
  return handleDueDateCron(request);
}
