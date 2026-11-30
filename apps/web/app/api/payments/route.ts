import { NextResponse } from 'next/server';
import { requireAdmin } from '../../../lib/auth';
import { addPaymentRecord, getPaymentRecords, updatePaymentRecord } from '../../actions/payments';

export async function GET() {
  try {
    await requireAdmin();
    const res = await getPaymentRecords();
    return NextResponse.json(res, { status: res.success ? 200 : 500 });
  } catch (error: any) {
    const status = error?.message?.includes('Unauthorized') ? 401 : 500;
    return NextResponse.json({ success: false, error: error?.message || 'Failed to fetch payments' }, { status });
  }
}

export async function POST(request: Request) {
  try {
    await requireAdmin();
    const body = await request.json();
    const res = await addPaymentRecord(body);
    return NextResponse.json(res, { status: res.success ? 201 : 400 });
  } catch (error: any) {
    const status = error?.message?.includes('Unauthorized') ? 401 : 500;
    return NextResponse.json({ success: false, error: error?.message || 'Failed to create payment' }, { status });
  }
}

export async function PATCH(request: Request) {
  try {
    await requireAdmin();
    const body = await request.json();
    const { id, ...data } = body;
    if (!id) {
      return NextResponse.json({ success: false, error: 'Missing required payment record id.' }, { status: 400 });
    }
    const res = await updatePaymentRecord(id, data);
    return NextResponse.json(res, { status: res.success ? 200 : 400 });
  } catch (error: any) {
    const status = error?.message?.includes('Unauthorized') ? 401 : 500;
    return NextResponse.json({ success: false, error: error?.message || 'Failed to update payment' }, { status });
  }
}
