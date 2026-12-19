import { NextResponse } from 'next/server';
import { requireAdmin, requireRole } from '../../../../../lib/auth';
import { prisma } from '../../../../../lib/prisma';
import { invalidateServerCache } from '../../../../../lib/server-cache';
import { revalidatePath } from 'next/cache';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    try {
      await requireAdmin();
    } catch (authErr: unknown) {
      return NextResponse.json(
        {
          success: false,
          expired: true,
          error:
            authErr instanceof Error
              ? authErr.message
              : 'Unauthorized: Administrator session has expired. Please sign in again.',
        },
        { status: 401 }
      );
    }

    const records = await prisma.paymentRecord.findMany({
      where: {
        isArchived: true,
        isPlaceholder: false,
        NOT: { paymentType: 'BALANCE_RESET' },
      },
      select: {
        id: true,
        REF_NO: true,
        OR_NO: true,
        PAYORS_NAME: true,
        NAME_OF_DECEASED: true,
        YEAR: true,
        yearCoveredStart: true,
        yearCoveredEnd: true,
        PAID: true,
        DATE_PAID: true,
        METHOD: true,
        REMARKS: true,
        archivedAt: true,
        archiveReason: true,
        deceasedRecordId: true,
      },
      orderBy: { archivedAt: 'desc' },
    });

    return NextResponse.json({
      success: true,
      records: records.map((r) => ({
        ...r,
        archivedAt: r.archivedAt ? r.archivedAt.toISOString() : null,
      })),
    });
  } catch (error: unknown) {
    console.error('API Error in GET /api/admin/payments/archive:', error);
    return NextResponse.json(
      {
        success: false,
        records: [],
        error: error instanceof Error ? error.message : 'Failed to load archived payment records.',
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    try {
      await requireAdmin();
    } catch (authErr: unknown) {
      return NextResponse.json(
        {
          success: false,
          expired: true,
          error:
            authErr instanceof Error
              ? authErr.message
              : 'Unauthorized: Administrator session has expired. Please sign in again.',
        },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, error: 'Invalid request payload.' },
        { status: 400 }
      );
    }

    const action =
      body.action === 'unarchive'
        ? 'unarchive'
        : body.action === 'delete'
          ? 'delete'
          : 'archive';
    const id = typeof body.id === 'string' ? body.id.trim() : '';

    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Payment record ID is required.' },
        { status: 400 }
      );
    }

    const existing = await prisma.paymentRecord.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json(
        { success: false, error: 'Payment record not found.' },
        { status: 404 }
      );
    }

    if (action === 'archive') {
      const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : null;
      await prisma.paymentRecord.update({
        where: { id },
        data: {
          isArchived: true,
          archivedAt: new Date(),
          archiveReason: reason,
        },
      });
    } else if (action === 'unarchive') {
      await prisma.paymentRecord.update({
        where: { id },
        data: {
          isArchived: false,
          archivedAt: null,
          archiveReason: null,
        },
      });
    } else if (action === 'delete') {
      try {
        await requireRole(['Super Administrator']);
      } catch (roleErr: unknown) {
        return NextResponse.json(
          {
            success: false,
            error:
              roleErr instanceof Error
                ? roleErr.message
                : 'Only a Super Administrator can permanently delete archived records.',
          },
          { status: 403 }
        );
      }
      await prisma.paymentRecord.delete({ where: { id } });
    }

    invalidateServerCache('payments', 'overview');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/dashboard');

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error('API Error in POST /api/admin/payments/archive:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to process payment archive request.',
      },
      { status: 500 }
    );
  }
}
