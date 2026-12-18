import { NextResponse } from 'next/server';
import { prisma } from '../../../../lib/prisma';
import { requireAdmin } from '../../../../lib/auth';

export async function GET() {
  try {
    try {
      await requireAdmin();
    } catch (authErr: any) {
      return NextResponse.json(
        { success: false, count: 0, error: authErr?.message || 'Unauthorized' },
        { status: 401 }
      );
    }

    const count = await prisma.inquiries.count({
      where: { STATUS: { in: ['Pending', 'PENDING', 'pending'] } },
    });
    return NextResponse.json({ success: true, count });
  } catch (error: any) {
    console.error('API Error counting pending inquiries:', error);
    return NextResponse.json({ success: false, count: 0, error: error.message }, { status: 500 });
  }
}
