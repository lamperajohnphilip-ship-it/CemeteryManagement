import { NextResponse } from 'next/server';
import {
  listActivePuroksByBarangayId,
  createPurokRecord,
} from '../../../../lib/jasaan-locations';
import { requireAdmin } from '../../../../lib/auth';
import { getOrSetServerCache, invalidateServerCache } from '../../../../lib/server-cache';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const rawId = searchParams.get('barangayId');
    const barangayId = rawId ? Number(rawId) : NaN;

    if (!Number.isInteger(barangayId) || barangayId <= 0) {
      return NextResponse.json(
        { success: false, puroks: [], error: 'A valid barangayId is required.' },
        { status: 400 }
      );
    }

    const puroks = await getOrSetServerCache(
      `locations:puroks:${barangayId}`,
      60_000,
      ['locations'],
      () => listActivePuroksByBarangayId(barangayId)
    );

    return NextResponse.json({ success: true, puroks });
  } catch (error: unknown) {
    console.error('Error fetching puroks:', error);
    return NextResponse.json(
      {
        success: false,
        puroks: [],
        error: error instanceof Error ? error.message : 'Failed to load Puroks.',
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
        { success: false, error: authErr instanceof Error ? authErr.message : 'Unauthorized' },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => null);
    const barangayId = Number(body?.barangayId);
    const cleanName = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';

    if (!Number.isInteger(barangayId) || barangayId <= 0) {
      return NextResponse.json(
        { success: false, error: 'A valid Barangay ID is required.' },
        { status: 400 }
      );
    }
    if (cleanName.length < 2 || cleanName.length > 100) {
      return NextResponse.json(
        { success: false, error: 'Purok name must be between 2 and 100 characters.' },
        { status: 400 }
      );
    }

    const result = await createPurokRecord(barangayId, cleanName);
    if (result.notFound) {
      return NextResponse.json({ success: false, error: result.notFound }, { status: 404 });
    }
    if (result.conflict) {
      return NextResponse.json({ success: false, error: result.conflict }, { status: 409 });
    }

    invalidateServerCache('locations');
    return NextResponse.json({ success: true, purok: result.purok }, { status: 201 });
  } catch (error: unknown) {
    console.error('Error creating purok:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to create Purok.',
      },
      { status: 500 }
    );
  }
}
