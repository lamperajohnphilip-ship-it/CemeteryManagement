import { NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { requireAdmin } from '../../../lib/auth';
import { addDeceasedRecord, updateDeceasedRecord } from '../../actions/deceased';

export async function GET(request: Request) {
  try {
    try {
      await requireAdmin();
    } catch (authErr: any) {
      return NextResponse.json(
        { success: false, error: authErr?.message || 'Unauthorized' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search')?.trim();
    const status = searchParams.get('status')?.trim();
    const review = searchParams.get('review')?.trim();
    const includeArchived = searchParams.get('includeArchived') === 'true';

    const where: any = {};
    if (!includeArchived) {
      where.NOT = { isArchived: true };
    }
    if (status && status !== 'all') {
      where.STATUS = status.toUpperCase();
    }
    if (review === 'flagged') {
      where.needsReview = true;
    } else if (review === 'verified') {
      where.needsReview = false;
    }
    if (search) {
      where.OR = [
        { REF_NO: { contains: search, mode: 'insensitive' } },
        { NAME_OF_DECEASED: { contains: search, mode: 'insensitive' } },
        { PAYORS_NAME: { contains: search, mode: 'insensitive' } },
        { graveLocation: { contains: search, mode: 'insensitive' } },
        { sectionBlock: { contains: search, mode: 'insensitive' } },
      ];
    }

    const records = await prisma.deceasedRecord.findMany({
      where,
      include: {
        payor: true,
        payments: {
          where: { NOT: { isArchived: true } },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json({ success: true, records });
  } catch (error: any) {
    console.error('API Error fetching deceased records:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await requireAdmin();
    const body = await request.json();
    const res = await addDeceasedRecord(body);
    return NextResponse.json(res, { status: res.success ? 201 : 400 });
  } catch (error: any) {
    const status = error?.message?.includes('Unauthorized') ? 401 : 500;
    return NextResponse.json({ success: false, error: error?.message || 'Failed to create record' }, { status });
  }
}

export async function PATCH(request: Request) {
  try {
    await requireAdmin();
    const body = await request.json();
    const { id, ...data } = body;
    if (!id) {
      return NextResponse.json({ success: false, error: 'Missing required deceased record id.' }, { status: 400 });
    }
    const res = await updateDeceasedRecord(id, data);
    return NextResponse.json(res, { status: res.success ? 200 : 400 });
  } catch (error: any) {
    const status = error?.message?.includes('Unauthorized') ? 401 : 500;
    return NextResponse.json({ success: false, error: error?.message || 'Failed to update record' }, { status });
  }
}
