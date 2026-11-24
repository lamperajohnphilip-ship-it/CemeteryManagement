'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '../../lib/auth';

const CURRENT_YEAR = new Date().getFullYear(); // e.g. 2026
const DEFAULT_ANNUAL_RENTAL_RATE = 500; // ₱500/year

export interface DeceasedRelativeItem {
  id: string;
  ref: string;
  name: string;
  payorId?: string | null;
  payorName?: string;
  payorContact?: string;
  relationship: string;
  graveLocation: string;
  birthDate?: string;
  deathDate?: string;
  burialYear: number;
  annualRentalRate: number;
  lastPaymentYear: number;
  lastPaymentDate?: string;
  totalDue: number;
  totalPaid: number;
  unpaidYearsCount: number;
  unpaidYearsRange: string;
  outstandingBalance: number;
  paymentStatus: 'Paid' | 'Partially Paid' | 'Unpaid' | 'Overdue';
  payments: Array<{
    id: string;
    ref: string;
    orNo?: string;
    amountPaid: number;
    datePaid?: string;
    method?: string;
    remarks?: string;
  }>;
}

export interface PayorRecordItem {
  id: string;
  name: string;
  contactNo: string;
  address: string;
  email?: string;
  notes?: string;
  deceasedCount: number;
  deceasedList: DeceasedRelativeItem[];
  totalOutstandingBalance: number;
  totalPaid: number;
  totalUnpaidYears: number;
  latestPaymentYear: number;
  lastPaymentDate?: string;
  paymentStatus: 'Paid' | 'Partially Paid' | 'Unpaid' | 'Overdue';
  paymentHistory: Array<{
    id: string;
    ref: string;
    orNo?: string;
    deceasedName: string;
    amountPaid: number;
    datePaid?: string;
    method?: string;
    remarks?: string;
  }>;
}

/**
 * Calculates rental payment tracking for a deceased record:
 * - Unpaid years from last payment year up to CURRENT_YEAR
 * - Outstanding balance = unpaidYears * annualRentalRate
 */
function computeDeceasedRentalStatus(
  d: any,
  payments: any[]
): DeceasedRelativeItem {
  const annualRate = d.annualRentalRate && d.annualRentalRate > 0 ? d.annualRentalRate : DEFAULT_ANNUAL_RENTAL_RATE;

  // Determine the last year covered by payments
  let lastYear = d.lastPaymentYear || d.YEAR || (d.DATE_OF_DEATH ? new Date(d.DATE_OF_DEATH).getFullYear() : CURRENT_YEAR);

  // Check if any payment records indicate a more recent covered year
  for (const p of payments) {
    if (p.YEAR && p.YEAR > lastYear && (p.STATUS === 'PAID' || p.PAID >= annualRate)) {
      lastYear = p.YEAR;
    }
  }

  // Calculate unpaid years up to CURRENT_YEAR
  let unpaidYearsCount = 0;
  let unpaidYearsRange = 'Up to date';

  if (lastYear < CURRENT_YEAR) {
    unpaidYearsCount = CURRENT_YEAR - lastYear;
    const startUnpaid = lastYear + 1;
    unpaidYearsRange = startUnpaid === CURRENT_YEAR ? `${CURRENT_YEAR}` : `${startUnpaid}–${CURRENT_YEAR}`;
  } else {
    unpaidYearsCount = 0;
    unpaidYearsRange = 'None (Fully Paid)';
  }

  const outstandingBalance = unpaidYearsCount * annualRate;
  const totalPaid = payments.reduce((sum, p) => sum + (parseFloat(p.PAID as any) || 0), 0) + (d.PAID || 0);

  // Requirement 5: Payment status (Paid, Partially Paid, or Unpaid)
  let status: 'Paid' | 'Partially Paid' | 'Unpaid' = 'Paid';
  if (unpaidYearsCount > 0) {
    status = 'Unpaid';
  } else if (d.STATUS === 'PARTIAL' || (d.BALANCE && d.BALANCE > 0)) {
    status = 'Partially Paid';
  } else {
    status = 'Paid';
  }

  const birthDateStr = d.DATE_OF_BIRTH ? new Date(d.DATE_OF_BIRTH).toISOString().split('T')[0] : undefined;
  const deathDateStr = d.DATE_OF_DEATH ? new Date(d.DATE_OF_DEATH).toISOString().split('T')[0] : undefined;
  const lastDatePaidStr = d.lastPaymentDate ? new Date(d.lastPaymentDate).toISOString().split('T')[0] : (payments[0]?.DATE_PAID || undefined);

  return {
    id: d.id,
    ref: d.REF_NO,
    name: d.NAME_OF_DECEASED,
    payorId: d.payorId || null,
    payorName: d.PAYORS_NAME || (d.payor ? d.payor.name : 'Unassigned'),
    payorContact: d.CONTACT_NO || (d.payor ? d.payor.contactNo : undefined),
    relationship: d.relationship || 'Relative',
    graveLocation: d.graveLocation || 'Unassigned Plot',
    birthDate: birthDateStr,
    deathDate: deathDateStr,
    burialYear: d.YEAR || (d.DATE_OF_DEATH ? new Date(d.DATE_OF_DEATH).getFullYear() : CURRENT_YEAR),
    annualRentalRate: annualRate,
    lastPaymentYear: lastYear,
    lastPaymentDate: lastDatePaidStr,
    totalDue: d.TOTAL_DUE || (unpaidYearsCount * annualRate),
    totalPaid,
    unpaidYearsCount,
    unpaidYearsRange,
    outstandingBalance,
    paymentStatus: status,
    payments: payments.map(p => ({
      id: p.id,
      ref: p.REF_NO,
      orNo: p.OR_NO || undefined,
      amountPaid: parseFloat(p.PAID as any) || 0,
      datePaid: p.DATE_PAID || (p.createdAt ? new Date(p.createdAt).toISOString().split('T')[0] : undefined),
      method: p.METHOD || 'Cash',
      remarks: p.REMARKS || undefined,
    })),
  };
}

/**
 * Get Payor Summary Statistics for Dashboard & Module Header
 */
export async function getPayorSummaryStats() {
  try {
    await requireAdmin();

    const [payors, allActiveDeceased] = await Promise.all([
      (prisma as any).payor.findMany({
        include: {
          deceasedRecords: {
            where: { NOT: { isArchived: true } },
            include: {
              payments: {
                where: { NOT: { isArchived: true } },
                orderBy: { createdAt: 'desc' },
              },
            },
          },
        },
      }),
      (prisma as any).deceasedRecord.findMany({
        where: { NOT: { isArchived: true } },
        include: {
          payments: {
            where: { NOT: { isArchived: true } },
            orderBy: { createdAt: 'desc' },
          },
          payor: true,
        },
      }),
    ]);

    let totalPayors = payors.length;
    let totalDeceasedPersons = allActiveDeceased.length;
    let assignedDeceasedCount = 0;
    let unassignedDeceasedCount = 0;
    let overduePayorsCount = 0;
    let totalOutstandingRentalBalances = 0;
    let totalRentalCollected = 0;

    for (const d of allActiveDeceased) {
      if (d.payorId) {
        assignedDeceasedCount++;
      } else {
        unassignedDeceasedCount++;
      }
      const computed = computeDeceasedRentalStatus(d, d.payments || []);
      totalOutstandingRentalBalances += computed.outstandingBalance;
      totalRentalCollected += computed.totalPaid;
    }

    for (const p of payors) {
      let payorHasOverdue = false;
      for (const d of p.deceasedRecords) {
        const computed = computeDeceasedRentalStatus(d, d.payments || []);
        if (computed.paymentStatus === 'Unpaid' || (computed.paymentStatus as any) === 'Overdue') {
          payorHasOverdue = true;
          break;
        }
      }
      if (payorHasOverdue) {
        overduePayorsCount++;
      }
    }

    return {
      success: true,
      stats: {
        totalPayors,
        totalDeceasedPersons,
        totalDeceasedUnderPayors: assignedDeceasedCount,
        assignedDeceasedCount,
        unassignedDeceasedCount,
        overduePayorsCount,
        totalOutstandingRentalBalances,
        totalRentalCollected,
      },
    };
  } catch (error: any) {
    console.error('Error getting payor summary stats:', error);
    return {
      success: false,
      error: error.message || 'Failed to fetch payor statistics.',
      stats: {
        totalPayors: 0,
        totalDeceasedPersons: 0,
        totalDeceasedUnderPayors: 0,
        assignedDeceasedCount: 0,
        unassignedDeceasedCount: 0,
        overduePayorsCount: 0,
        totalOutstandingRentalBalances: 0,
        totalRentalCollected: 0,
      },
    };
  }
}

/**
 * Get Full Payors List with Deceased Relatives, Unpaid Rental Years, and Payment Records
 */
export async function getPayors(options?: {
  search?: string;
  statusFilter?: string; // 'all' | 'unpaid' | 'overdue' | 'paid' | 'partially paid'
}) {
  try {
    await requireAdmin();

    const [payors, unassignedRaw] = await Promise.all([
      (prisma as any).payor.findMany({
        include: {
          deceasedRecords: {
            where: { NOT: { isArchived: true } },
            include: {
              payments: {
                where: { NOT: { isArchived: true } },
                orderBy: { createdAt: 'desc' },
              },
            },
            orderBy: { createdAt: 'desc' },
          },
          paymentRecords: {
            where: { NOT: { isArchived: true } },
            orderBy: { createdAt: 'desc' },
          },
        },
        orderBy: { name: 'asc' },
      }),
      (prisma as any).deceasedRecord.findMany({
        where: {
          NOT: { isArchived: true },
          payorId: null,
        },
        include: {
          payments: {
            where: { NOT: { isArchived: true } },
            orderBy: { createdAt: 'desc' },
          },
        },
        orderBy: { NAME_OF_DECEASED: 'asc' },
      }),
    ]);

    const unassignedDeceased: DeceasedRelativeItem[] = unassignedRaw.map((d: any) =>
      computeDeceasedRentalStatus(d, d.payments || [])
    );

    let result: PayorRecordItem[] = [];

    for (const p of payors) {
      const deceasedList: DeceasedRelativeItem[] = [];
      let totalOutstandingBalance = 0;
      let totalPaid = 0;
      let totalUnpaidYears = 0;
      let latestPaymentYear = 0;
      let latestPaymentDate: string | undefined = undefined;
      let hasOverdue = false;

      for (const d of p.deceasedRecords) {
        // Collect payments specifically for this deceased person
        const dPayments = d.payments || [];
        const computed = computeDeceasedRentalStatus(d, dPayments);
        deceasedList.push(computed);

        totalOutstandingBalance += computed.outstandingBalance;
        totalPaid += computed.totalPaid;
        totalUnpaidYears += computed.unpaidYearsCount;

        if (computed.lastPaymentYear > latestPaymentYear) {
          latestPaymentYear = computed.lastPaymentYear;
        }
        if (computed.lastPaymentDate && (!latestPaymentDate || computed.lastPaymentDate > latestPaymentDate)) {
          latestPaymentDate = computed.lastPaymentDate;
        }
        if (computed.paymentStatus === 'Unpaid' || (computed.paymentStatus as any) === 'Overdue') {
          hasOverdue = true;
        }
      }

      const overallStatus: 'Paid' | 'Partially Paid' | 'Unpaid' = hasOverdue
        ? 'Unpaid'
        : totalOutstandingBalance === 0
          ? 'Paid'
          : 'Partially Paid';

      const paymentHistory = (p.paymentRecords || []).map((pay: any) => ({
        id: pay.id,
        ref: pay.REF_NO,
        orNo: pay.OR_NO || undefined,
        deceasedName: pay.NAME_OF_DECEASED,
        amountPaid: parseFloat(pay.PAID as any) || 0,
        datePaid: pay.DATE_PAID || (pay.createdAt ? new Date(pay.createdAt).toISOString().split('T')[0] : undefined),
        method: pay.METHOD || 'Cash',
        remarks: pay.REMARKS || undefined,
      }));

      result.push({
        id: p.id,
        name: p.name,
        contactNo: p.contactNo || '—',
        address: p.address || '—',
        email: p.email || undefined,
        notes: p.notes || undefined,
        deceasedCount: p.deceasedRecords.length,
        deceasedList,
        totalOutstandingBalance,
        totalPaid,
        totalUnpaidYears,
        latestPaymentYear: latestPaymentYear || CURRENT_YEAR,
        lastPaymentDate: latestPaymentDate,
        paymentStatus: overallStatus,
        paymentHistory,
      });
    }

    // Apply filtering
    if (options?.search && options.search.trim()) {
      const q = options.search.toLowerCase().trim();
      result = result.filter(
        p =>
          p.name.toLowerCase().includes(q) ||
          p.contactNo.toLowerCase().includes(q) ||
          p.address.toLowerCase().includes(q) ||
          p.deceasedList.some(d => d.name.toLowerCase().includes(q) || d.graveLocation.toLowerCase().includes(q))
      );
    }

    if (options?.statusFilter && options.statusFilter !== 'all') {
      const sf = options.statusFilter.toLowerCase();
      result = result.filter(p => {
        const ps = p.paymentStatus.toLowerCase();
        if (sf === 'unpaid' || sf === 'overdue') return ps === 'unpaid' || ps === 'overdue';
        if (sf === 'partially paid' || sf === 'partial') return ps === 'partially paid' || ps === 'partial';
        if (sf === 'paid') return ps === 'paid';
        return ps === sf;
      });
    }

    return { success: true, payors: result, unassignedDeceased };
  } catch (error: any) {
    console.error('Error fetching payors:', error);
    return { success: false, error: error.message || 'Failed to fetch payor records.', payors: [], unassignedDeceased: [] };
  }
}

/**
 * Record a Cemetery Rental Payment for a specific Deceased Relative under a Payor
 */
export async function recordPayorRentalPayment(data: {
  payorId: string;
  deceasedRecordId: string;
  orNo: string;
  amountPaid: number;
  yearPaid: number;
  yearsCovered?: number;
  paymentDate?: string;
  method?: string;
  remarks?: string;
}) {
  try {
    const admin = await requireAdmin();

    if (!data.payorId || !data.deceasedRecordId) {
      throw new Error('Payor and Deceased Record are required.');
    }
    if (!data.orNo || !data.orNo.trim()) {
      throw new Error('Official Receipt (OR) number is required.');
    }
    const cleanOR = data.orNo.trim();
    const amount = parseFloat(data.amountPaid as any) || 0;
    if (amount <= 0) {
      throw new Error('Payment amount must be greater than zero.');
    }

    const payor = await (prisma as any).payor.findUnique({
      where: { id: data.payorId },
    });
    if (!payor) throw new Error('Payor not found.');

    const deceased = await (prisma as any).deceasedRecord.findUnique({
      where: { id: data.deceasedRecordId },
    });
    if (!deceased) throw new Error('Deceased record not found.');

    // Check duplicate OR_NO
    const existingOR = await (prisma as any).paymentRecord.findFirst({
      where: { OR_NO: cleanOR },
    });
    if (existingOR) {
      throw new Error(`Official Receipt (OR) #${cleanOR} is already recorded in the system.`);
    }

    const annualRate = deceased.annualRentalRate || DEFAULT_ANNUAL_RENTAL_RATE;
    const yearsPaidCount = data.yearsCovered || Math.max(1, Math.floor(amount / annualRate));
    const newLastPaymentYear = Math.max(deceased.lastPaymentYear || deceased.YEAR || 2021, data.yearPaid);

    // Compute updated due and balance
    const currentUnpaid = Math.max(0, CURRENT_YEAR - newLastPaymentYear);
    const newBalance = currentUnpaid * annualRate;
    const newStatus = newBalance === 0 ? 'PAID' : 'PARTIAL';

    // Generate unique payment REF_NO
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = Math.floor(1000 + Math.random() * 9000);
    const refNo = `RENT-${dateStr}-${rand}`;

    const paymentDateStr: string = data.paymentDate || new Date().toISOString().split('T')[0] || '';

    // Transaction: Create PaymentRecord + Update DeceasedRecord
    const result = await prisma.$transaction(async tx => {
      // 1. Create PaymentRecord
      const payment = await (tx as any).paymentRecord.create({
        data: {
          REF_NO: refNo,
          PAYORS_NAME: payor.name,
          CONTACT_NO: payor.contactNo,
          NAME_OF_DECEASED: deceased.NAME_OF_DECEASED,
          ADDRESS: payor.address,
          DATE_OF_BIRTH: deceased.DATE_OF_BIRTH,
          DATE_OF_DEATH: deceased.DATE_OF_DEATH,
          YEAR: data.yearPaid,
          TOTAL_DUE: amount + newBalance,
          PAID: amount,
          BALANCE: newBalance,
          STATUS: newStatus,
          REMARKS: data.remarks ? `Cemetery Rental OR #${cleanOR}: ₱${amount.toLocaleString()} (${data.remarks})` : `Cemetery Rental OR #${cleanOR}: ₱${amount.toLocaleString()}`,
          OR_NO: cleanOR,
          DATE_PAID: paymentDateStr,
          METHOD: data.method || 'Cash',
          deceasedRecordId: deceased.id,
          payorId: payor.id,
          graveLocation: deceased.graveLocation,
          relationship: deceased.relationship,
        },
      });

      // 2. Update DeceasedRecord
      const updatedDeceased = await (tx as any).deceasedRecord.update({
        where: { id: deceased.id },
        data: {
          PAID: (deceased.PAID || 0) + amount,
          BALANCE: newBalance,
          STATUS: newStatus,
          lastPaymentYear: newLastPaymentYear,
          lastPaymentDate: new Date(paymentDateStr),
        },
      });

      return { payment, updatedDeceased };
    });

    // Send SMS Notification receipt if contact number is available
    if (payor.contactNo && payor.contactNo !== '—' && payor.contactNo !== 'N/A') {
      try {
        const { sendSmsNotification } = await import('./sms');
        const smsMsg = `Payment of ₱${amount.toLocaleString()} for ${deceased.NAME_OF_DECEASED}'s cemetery rental received. OR #${cleanOR}. Covered up to ${newLastPaymentYear}. Thank you! - Jasaan Cemetery Office`;
        await sendSmsNotification({
          recipient: payor.contactNo,
          recipientName: payor.name,
          message: smsMsg,
          type: 'PAYMENT_RECEIVED',
          sentBy: admin.name || 'Admin Superuser',
        });
      } catch (smsErr) {
        console.warn('Could not send payment receipt SMS:', smsErr);
      }
    }

    revalidatePath('/admin/payors');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/cemetery-overview');

    return { success: true, record: result.payment };
  } catch (error: any) {
    console.error('Error recording payor rental payment:', error);
    return { success: false, error: error.message || 'Failed to record payment.' };
  }
}

/**
 * Update Payor Details (Contact Number, Address, Email, Notes)
 */
export async function updatePayor(
  id: string,
  data: {
    contactNo?: string;
    address?: string;
    email?: string;
    notes?: string;
  }
) {
  try {
    await requireAdmin();

    const updated = await (prisma as any).payor.update({
      where: { id },
      data: {
        contactNo: data.contactNo?.trim() || null,
        address: data.address?.trim() || null,
        email: data.email?.trim() || null,
        notes: data.notes?.trim() || null,
      },
    });

    revalidatePath('/admin/payors');
    revalidatePath('/admin/payment-records');
    return { success: true, payor: updated };
  } catch (error: any) {
    console.error('Error updating payor:', error);
    return { success: false, error: error.message || 'Failed to update payor.' };
  }
}

/**
 * Update Deceased Person's Grave Location and Relationship to Payor
 */
export async function updateDeceasedGraveAndRelationship(
  deceasedRecordId: string,
  data: {
    relationship?: string;
    graveLocation?: string;
    annualRentalRate?: number;
    lastPaymentYear?: number;
  }
) {
  try {
    await requireAdmin();

    const updated = await (prisma as any).deceasedRecord.update({
      where: { id: deceasedRecordId },
      data: {
        relationship: data.relationship?.trim(),
        graveLocation: data.graveLocation?.trim(),
        annualRentalRate: data.annualRentalRate ? parseFloat(data.annualRentalRate as any) : undefined,
        lastPaymentYear: data.lastPaymentYear ? parseInt(data.lastPaymentYear as any) : undefined,
      },
    });

    revalidatePath('/admin/payors');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    return { success: true, record: updated };
  } catch (error: any) {
    console.error('Error updating grave and relationship:', error);
    return { success: false, error: error.message || 'Failed to update record.' };
  }
}

/**
 * Manually Create a New Payor
 */
export async function createPayor(data: {
  name: string;
  contactNo?: string;
  address?: string;
  email?: string;
  notes?: string;
}) {
  try {
    await requireAdmin();

    const cleanName = data.name?.trim();
    if (!cleanName) {
      return { success: false, error: 'Payor name is required.' };
    }

    // Check duplicate
    const existing = await (prisma as any).payor.findUnique({
      where: { name: cleanName },
    });
    if (existing) {
      return { success: false, error: `Payor "${cleanName}" already exists in the system.` };
    }

    const payor = await (prisma as any).payor.create({
      data: {
        name: cleanName,
        contactNo: data.contactNo?.trim() || null,
        address: data.address?.trim() || null,
        email: data.email?.trim() || null,
        notes: data.notes?.trim() || null,
      },
    });

    revalidatePath('/admin/payors');
    revalidatePath('/admin/cemetery-overview');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    return { success: true, payor };
  } catch (error: any) {
    console.error('Error creating payor:', error);
    return { success: false, error: error.message || 'Failed to create payor.' };
  }
}

/**
 * Delete a Payor (safely unlinks any deceased records first)
 */
export async function deletePayor(payorId: string) {
  try {
    await requireAdmin();

    const payor = await (prisma as any).payor.findUnique({
      where: { id: payorId },
    });
    if (!payor) {
      return { success: false, error: 'Payor not found.' };
    }

    await prisma.$transaction(async (tx) => {
      // Unlink deceased records
      await (tx as any).deceasedRecord.updateMany({
        where: { payorId },
        data: { payorId: null },
      });
      // Unlink payment records
      await (tx as any).paymentRecord.updateMany({
        where: { payorId },
        data: { payorId: null },
      });
      // Delete the payor
      await (tx as any).payor.delete({
        where: { id: payorId },
      });
    });

    revalidatePath('/admin/payors');
    revalidatePath('/admin/cemetery-overview');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/deceased-information');
    return { success: true };
  } catch (error: any) {
    console.error('Error deleting payor:', error);
    return { success: false, error: error.message || 'Failed to delete payor.' };
  }
}

/**
 * Link an existing Deceased Record to a Payor
 */
export async function linkExistingDeceasedToPayor(data: {
  payorId: string;
  deceasedRecordId: string;
  relationship?: string;
  graveLocation?: string;
  annualRentalRate?: number;
  lastPaymentYear?: number;
}) {
  try {
    await requireAdmin();

    const payor = await (prisma as any).payor.findUnique({
      where: { id: data.payorId },
    });
    if (!payor) {
      return { success: false, error: 'Payor not found.' };
    }

    const deceased = await (prisma as any).deceasedRecord.findUnique({
      where: { id: data.deceasedRecordId },
    });
    if (!deceased) {
      return { success: false, error: 'Deceased record not found.' };
    }

    await prisma.$transaction(async (tx) => {
      // Update deceased record
      await (tx as any).deceasedRecord.update({
        where: { id: data.deceasedRecordId },
        data: {
          payorId: payor.id,
          PAYORS_NAME: payor.name,
          CONTACT_NO: payor.contactNo || deceased.CONTACT_NO,
          relationship: data.relationship?.trim() || deceased.relationship || 'Relative',
          graveLocation: data.graveLocation?.trim() || deceased.graveLocation || 'Unassigned Plot',
          annualRentalRate: data.annualRentalRate ? parseFloat(data.annualRentalRate as any) : (deceased.annualRentalRate || 500),
          lastPaymentYear: data.lastPaymentYear ? parseInt(data.lastPaymentYear as any) : deceased.lastPaymentYear,
        },
      });

      // Link any payment records for this deceased record to this payor
      await (tx as any).paymentRecord.updateMany({
        where: { deceasedRecordId: data.deceasedRecordId },
        data: {
          payorId: payor.id,
          PAYORS_NAME: payor.name,
        },
      });
    });

    revalidatePath('/admin/payors');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/cemetery-overview');
    return { success: true };
  } catch (error: any) {
    console.error('Error linking deceased to payor:', error);
    return { success: false, error: error.message || 'Failed to link deceased record.' };
  }
}

/**
 * Create a Brand New Deceased Relative directly under a Payor
 */
export async function createNewDeceasedUnderPayor(data: {
  payorId: string;
  name: string;
  relationship?: string;
  graveLocation?: string;
  birthDate?: string;
  deathDate?: string;
  annualRentalRate?: number;
  lastPaymentYear?: number;
  remarks?: string;
}) {
  try {
    await requireAdmin();

    const cleanName = data.name?.trim();
    if (!cleanName) {
      return { success: false, error: 'Deceased person name is required.' };
    }

    const payor = await (prisma as any).payor.findUnique({
      where: { id: data.payorId },
    });
    if (!payor) {
      return { success: false, error: 'Payor not found.' };
    }

    // Generate unique REF_NO
    const date = new Date();
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    const randomStr = Math.floor(1000 + Math.random() * 9000).toString();
    const refNo = `REF-${yyyy}${mm}${dd}-${randomStr}`;

    const burialYear = data.deathDate ? new Date(data.deathDate).getFullYear() : CURRENT_YEAR;
    const lastPayYear = data.lastPaymentYear ? parseInt(data.lastPaymentYear as any) : burialYear;
    const rate = data.annualRentalRate ? parseFloat(data.annualRentalRate as any) : DEFAULT_ANNUAL_RENTAL_RATE;

    const newDeceased = await (prisma as any).deceasedRecord.create({
      data: {
        REF_NO: refNo,
        PAYORS_NAME: payor.name,
        CONTACT_NO: payor.contactNo || 'N/A',
        NAME_OF_DECEASED: cleanName,
        ADDRESS: payor.address || 'Jasaan, Misamis Oriental',
        DATE_OF_BIRTH: data.birthDate ? new Date(data.birthDate) : new Date('1950-01-01'),
        DATE_OF_DEATH: data.deathDate ? new Date(data.deathDate) : new Date(),
        YEAR: burialYear,
        TOTAL_DUE: 0,
        PAID: 0,
        BALANCE: 0,
        STATUS: 'PAID',
        REMARKS: data.remarks?.trim() || `Added under payor ${payor.name}`,
        payorId: payor.id,
        relationship: data.relationship?.trim() || 'Relative',
        graveLocation: data.graveLocation?.trim() || 'Unassigned Plot',
        annualRentalRate: rate,
        lastPaymentYear: lastPayYear,
      },
    });

    revalidatePath('/admin/payors');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/cemetery-overview');
    return { success: true, record: newDeceased };
  } catch (error: any) {
    console.error('Error creating deceased under payor:', error);
    return { success: false, error: error.message || 'Failed to create deceased person.' };
  }
}

/**
 * Unlink a Deceased Person from a Payor
 */
export async function unlinkDeceasedFromPayor(deceasedRecordId: string) {
  try {
    await requireAdmin();

    await (prisma as any).deceasedRecord.update({
      where: { id: deceasedRecordId },
      data: {
        payorId: null,
      },
    });

    revalidatePath('/admin/payors');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/cemetery-overview');
    return { success: true };
  } catch (error: any) {
    console.error('Error unlinking deceased from payor:', error);
    return { success: false, error: error.message || 'Failed to unlink deceased person.' };
  }
}

/**
 * Fetch all Deceased Records for selection dropdown in Link Modal
 */
export async function getAllDeceasedForSelection() {
  try {
    await requireAdmin();

    const records = await (prisma as any).deceasedRecord.findMany({
      where: { NOT: { isArchived: true } },
      select: {
        id: true,
        REF_NO: true,
        NAME_OF_DECEASED: true,
        PAYORS_NAME: true,
        payorId: true,
        graveLocation: true,
        relationship: true,
        DATE_OF_DEATH: true,
      },
      orderBy: { NAME_OF_DECEASED: 'asc' },
    });

    return {
      success: true,
      records: records.map((r: any) => ({
        id: r.id,
        ref: r.REF_NO,
        name: r.NAME_OF_DECEASED,
        currentPayor: r.PAYORS_NAME,
        payorId: r.payorId,
        graveLocation: r.graveLocation || 'Unassigned Plot',
        relationship: r.relationship || 'Relative',
        deathDate: r.DATE_OF_DEATH ? new Date(r.DATE_OF_DEATH).toISOString().split('T')[0] : '',
        isAssigned: !!r.payorId,
      })),
    };
  } catch (error: any) {
    console.error('Error fetching deceased for selection:', error);
    return { success: false, records: [] };
  }
}

/**
 * Get all active deceased persons with rental calculation & payor assignment
 * Used for comprehensive monitoring and unassigned deceased assignment
 */
export async function getAllDeceasedPersonsMonitoring() {
  try {
    await requireAdmin();

    const records = await (prisma as any).deceasedRecord.findMany({
      where: { NOT: { isArchived: true } },
      include: {
        payments: {
          where: { NOT: { isArchived: true } },
          orderBy: { createdAt: 'desc' },
        },
        payor: true,
      },
      orderBy: { NAME_OF_DECEASED: 'asc' },
    });

    const items: DeceasedRelativeItem[] = records.map((d: any) =>
      computeDeceasedRentalStatus(d, d.payments || [])
    );

    return { success: true, items };
  } catch (err: any) {
    console.error('Error in getAllDeceasedPersonsMonitoring:', err);
    return { success: false, items: [], error: err.message };
  }
}

/**
 * Assign or reassign a Payor to a Deceased Record
 */
export async function assignPayorToDeceased(data: {
  deceasedRecordId: string;
  payorId: string;
  relationship?: string;
  graveLocation?: string;
  annualRentalRate?: number;
  lastPaymentYear?: number;
}) {
  return linkExistingDeceasedToPayor(data);
}
