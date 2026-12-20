import { NextResponse } from 'next/server';
import {
  listActiveBarangays,
  createBarangayRecord,
} from '../../../../lib/jasaan-locations';
import { requireAdmin } from '../../../../lib/auth';
import { getOrSetServerCache, invalidateServerCache } from '../../../../lib/server-cache';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const barangays = await getOrSetServerCache(
      'locations:barangays:active',
      60_000,
      ['locations'],
      () => listActiveBarangays()
    );

    return NextResponse.json({ success: true, barangays });
  } catch (error: unknown) {
    console.error('Error fetching barangays:', error);
    return NextResponse.json(
      {
        success: false,
        barangays: [],
        error: error instanceof Error ? error.message : 'Failed to load Barangays.',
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
    const cleanName = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    if (cleanName.length < 2 || cleanName.length > 100) {
      return NextResponse.json(
        { success: false, error: 'Barangay name must be between 2 and 100 characters.' },
        { status: 400 }
      );
    }

    const result = await createBarangayRecord(cleanName);
    if (result.conflict) {
      return NextResponse.json({ success: false, error: result.conflict }, { status: 409 });
    }

    invalidateServerCache('locations');
    return NextResponse.json({ success: true, barangay: result.barangay }, { status: 201 });
  } catch (error: unknown) {
    console.error('Error creating barangay:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to create Barangay.',
      },
      { status: 500 }
    );
  }
}
