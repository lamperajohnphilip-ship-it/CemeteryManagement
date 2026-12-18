import { NextResponse } from 'next/server';
import { requireAdmin } from '../../../../../lib/auth';
import {
  archiveMultipleDeceasedRecords,
  unarchiveMultipleDeceasedRecords,
} from '../../../../actions/deceased';

export const dynamic = 'force-dynamic';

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

    const action = body.action === 'unarchive' ? 'unarchive' : 'archive';
    const rawIds = Array.isArray(body.ids) ? body.ids : [];
    const ids: string[] = Array.from(
      new Set<string>(rawIds.map((v: unknown) => String(v ?? '').trim()).filter(Boolean))
    );

    if (ids.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No deceased record IDs were provided.' },
        { status: 400 }
      );
    }

    if (action === 'unarchive') {
      const result = await unarchiveMultipleDeceasedRecords(ids);
      return NextResponse.json(result, { status: result.success ? 200 : 400 });
    }

    const reason = typeof body.reason === 'string' ? body.reason : undefined;
    const result = await archiveMultipleDeceasedRecords(ids, reason);
    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  } catch (error: unknown) {
    console.error('API Error in /api/admin/deceased/archive:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to process archive request.',
      },
      { status: 500 }
    );
  }
}
