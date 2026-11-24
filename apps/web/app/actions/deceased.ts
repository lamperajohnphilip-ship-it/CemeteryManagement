'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { requireAdmin, requireRole } from '../../lib/auth';

// Helper for status calculation
function calculateStatusAndBalance(totalDue: number, paid: number) {
  const balance = Math.max(0, totalDue - paid);
  let status = 'UNPAID';

  if (balance === 0 && totalDue > 0) {
    status = 'PAID';
  } else if (balance === 0 && totalDue === 0 && paid > 0) {
    status = 'PAID';
  } else if (paid > 0 && balance > 0) {
    status = 'PARTIAL';
  } else if (paid === 0) {
    status = 'UNPAID';
  }

  return { balance, status };
}

// Generate unique REF_NO
async function generateRefNo() {
  const date = new Date();
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');

  const randomStr = Math.floor(1000 + Math.random() * 9000).toString();
  let refNo = `REF-${yyyy}${mm}${dd}-${randomStr}`;

  let exists = await prisma.deceasedRecord.findUnique({ where: { REF_NO: refNo } });
  while (exists) {
    const newRandom = Math.floor(1000 + Math.random() * 9000).toString();
    refNo = `REF-${yyyy}${mm}${dd}-${newRandom}`;
    exists = await prisma.deceasedRecord.findUnique({ where: { REF_NO: refNo } });
  }
  return refNo;
}

export async function addDeceasedRecord(data: {
  PAYORS_NAME?: string;
  CONTACT_NO?: string;
  NAME_OF_DECEASED: string;
  ADDRESS?: string;
  DATE_OF_BIRTH: string;
  DATE_OF_DEATH: string;
  YEAR?: number;
  TOTAL_DUE?: number;
  PAID?: number;
  REMARKS?: string;
  payorId?: string | null;
  graveLocation?: string;
  relationship?: string;
  annualRentalRate?: number;
  lastPaymentYear?: number;
}) {
  try {
    const admin = await requireAdmin();

    // 1. Validation
    if (!data.NAME_OF_DECEASED || !data.NAME_OF_DECEASED.trim()) {
      throw new Error('Deceased person name is required.');
    }
    if (!data.DATE_OF_BIRTH || !data.DATE_OF_DEATH) {
      throw new Error('Missing birth or death dates.');
    }

    const totalDue = parseFloat(data.TOTAL_DUE as any) || 0;
    const paid = parseFloat(data.PAID as any) || 0;
    const year = parseInt(data.YEAR as any) || new Date().getFullYear();

    if (totalDue < 0 || paid < 0) {
      throw new Error('Payments cannot be negative numbers.');
    }

    if (paid > totalDue && totalDue > 0) {
      throw new Error('Initial payment amount cannot exceed total amount due.');
    }

    // 2. Calculations
    const { balance, status } = calculateStatusAndBalance(totalDue, paid);

    // 3. Generate REF_NO
    const refNo = await generateRefNo();

    // 4. Resolve Payor association
    // Requirement 4: Creating a deceased record registers it in Payor Management,
    // but should NOT automatically create a separate payor or assign payment responsibility
    // without the admin specifying the responsible payor.
    let resolvedPayorId: string | null = null;
    let resolvedPayorName = 'Unassigned';
    let resolvedContact = data.CONTACT_NO?.trim() || 'N/A';
    let resolvedAddress = data.ADDRESS?.trim() || 'Jasaan, Misamis Oriental';

    if (data.payorId && data.payorId.trim() && data.payorId !== 'unassigned') {
      const existingPayor = await (prisma as any).payor.findUnique({
        where: { id: data.payorId.trim() },
      });
      if (existingPayor) {
        resolvedPayorId = existingPayor.id;
        resolvedPayorName = existingPayor.name;
        if (existingPayor.contactNo && resolvedContact === 'N/A') resolvedContact = existingPayor.contactNo;
        if (existingPayor.address && resolvedAddress === 'Jasaan, Misamis Oriental') resolvedAddress = existingPayor.address;
      }
    } else if (data.PAYORS_NAME && data.PAYORS_NAME.trim()) {
      const rawPayorName = data.PAYORS_NAME.trim();
      const lower = rawPayorName.toLowerCase();
      const isUnassignedPlaceholder =
        lower === 'unassigned' ||
        lower === 'none' ||
        lower === 'unknown' ||
        lower === 'n/a' ||
        lower === 'no payor' ||
        lower === 'to be assigned';

      if (!isUnassignedPlaceholder) {
        resolvedPayorName = rawPayorName;
        // Find existing payor or create new one if explicitly provided by name
        let payor = await (prisma as any).payor.findUnique({ where: { name: rawPayorName } });
        if (!payor) {
          payor = await (prisma as any).payor.create({
            data: {
              name: rawPayorName,
              contactNo: data.CONTACT_NO?.trim() || null,
              address: data.ADDRESS?.trim() || null,
            },
          });
        }
        resolvedPayorId = payor?.id || null;
      }
    }

    const graveLoc = data.graveLocation?.trim() || data.REMARKS?.trim() || 'Unassigned Plot';
    const rel = data.relationship?.trim() || 'Relative';
    const annualRate = data.annualRentalRate ? parseFloat(data.annualRentalRate as any) : 500;
    const lastPayYear = data.lastPaymentYear ? parseInt(data.lastPaymentYear as any) : year;

    // 5. Atomic Database Transaction: Insert DeceasedRecord AND optional initial PaymentRecord
    const record = await prisma.$transaction(async (tx) => {
      const decRecord = await tx.deceasedRecord.create({
        data: {
          REF_NO: refNo,
          PAYORS_NAME: resolvedPayorName,
          CONTACT_NO: resolvedContact,
          NAME_OF_DECEASED: data.NAME_OF_DECEASED.trim(),
          ADDRESS: resolvedAddress,
          DATE_OF_BIRTH: new Date(data.DATE_OF_BIRTH),
          DATE_OF_DEATH: new Date(data.DATE_OF_DEATH),
          YEAR: year,
          TOTAL_DUE: totalDue,
          PAID: paid,
          BALANCE: balance,
          STATUS: status,
          REMARKS: data.REMARKS ? data.REMARKS.trim() : null,
          payorId: resolvedPayorId,
          annualRentalRate: annualRate,
          lastPaymentYear: lastPayYear,
          lastPaymentDate: paid > 0 ? new Date() : null,
          graveLocation: graveLoc,
          relationship: rel,
        },
      });

      // Always create connected PaymentRecord so Deceased Information and Payment Records are 100% synchronized
      const paymentRef = `PAY-${refNo.replace(/^REF-/, '')}`;
      await tx.paymentRecord.create({
        data: {
          REF_NO: paymentRef,
          PAYORS_NAME: resolvedPayorName,
          CONTACT_NO: resolvedContact,
          NAME_OF_DECEASED: data.NAME_OF_DECEASED.trim(),
          ADDRESS: resolvedAddress,
          DATE_OF_BIRTH: new Date(data.DATE_OF_BIRTH),
          DATE_OF_DEATH: new Date(data.DATE_OF_DEATH),
          YEAR: year,
          TOTAL_DUE: totalDue,
          PAID: paid,
          BALANCE: balance,
          STATUS: status,
          REMARKS: data.REMARKS || (paid > 0 ? 'Initial burial registration payment' : 'Initial burial registration & plot fee'),
          METHOD: 'Cash',
          DATE_PAID: paid > 0 ? new Date().toISOString().split('T')[0] : '',
          deceasedRecordId: decRecord.id,
          payorId: resolvedPayorId,
          graveLocation: decRecord.graveLocation,
          relationship: decRecord.relationship,
        },
      });

      return decRecord;
    });

    // Dispatch automated SMS confirmation to contact number
    if (data.CONTACT_NO && data.CONTACT_NO.trim()) {
      try {
        const { sendSmsNotification } = await import('./sms');
        const burialSms = `Dear ${data.PAYORS_NAME}, the burial record for ${data.NAME_OF_DECEASED} (Ref: ${refNo}) has been registered. - Jasaan Cemetery`;
        await sendSmsNotification({
          recipient: data.CONTACT_NO.trim(),
          recipientName: data.PAYORS_NAME,
          message: burialSms,
          type: 'BURIAL_RECORDED',
          sentBy: admin.name || 'System Administrator',
        });
      } catch (smsErr) {
        console.warn('Burial confirmation SMS warning:', smsErr);
      }
    }

    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/payors');
    revalidatePath('/admin/cemetery-overview');
    revalidatePath('/admin/sms');
    return { success: true, record };
  } catch (error: any) {
    console.error('Error adding deceased record:', error);
    return { success: false, error: error.message || 'Failed to create deceased record.' };
  }
}

export async function getDeceasedRecords() {
  try {
    const records = await prisma.deceasedRecord.findMany({
      where: { NOT: { isArchived: true } },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, records };
  } catch (error: any) {
    console.error('Error fetching deceased records:', error);
    return { success: false, error: error.message };
  }
}

export async function getArchivedRecords() {
  try {
    await requireAdmin();
    const records = await prisma.deceasedRecord.findMany({
      where: { isArchived: true },
      orderBy: { archivedAt: 'desc' },
    });
    return { success: true, records };
  } catch (error: any) {
    console.error('Error fetching archived records:', error);
    return { success: false, error: error.message };
  }
}

export async function updateDeceasedRecord(
  id: string,
  data: Partial<{
    PAYORS_NAME: string;
    CONTACT_NO: string;
    NAME_OF_DECEASED: string;
    ADDRESS: string;
    DATE_OF_BIRTH: string;
    DATE_OF_DEATH: string;
    YEAR: number;
    TOTAL_DUE: number;
    PAID: number;
    REMARKS: string;
    payorId: string | null;
    graveLocation: string;
    relationship: string;
    annualRentalRate: number;
    lastPaymentYear: number;
  }>
) {
  try {
    await requireAdmin();

    const existing = await prisma.deceasedRecord.findUnique({ where: { id } });
    if (!existing) throw new Error('Record not found');

    const totalDue = data.TOTAL_DUE !== undefined ? parseFloat(data.TOTAL_DUE as any) : existing.TOTAL_DUE;
    const paid = data.PAID !== undefined ? parseFloat(data.PAID as any) : existing.PAID;

    if (totalDue < 0 || paid < 0) {
      throw new Error('Payments cannot be negative.');
    }

    const { balance, status } = calculateStatusAndBalance(totalDue, paid);

    const updateData: any = {
      TOTAL_DUE: totalDue,
      PAID: paid,
      BALANCE: balance,
      STATUS: status,
    };

    // Payor resolution
    if (data.payorId !== undefined) {
      if (data.payorId === null || data.payorId === '' || data.payorId === 'unassigned') {
        updateData.payorId = null;
        updateData.PAYORS_NAME = 'Unassigned';
      } else {
        const payor = await (prisma as any).payor.findUnique({ where: { id: data.payorId.trim() } });
        if (payor) {
          updateData.payorId = payor.id;
          updateData.PAYORS_NAME = payor.name;
          if (payor.contactNo && !data.CONTACT_NO) updateData.CONTACT_NO = payor.contactNo;
          if (payor.address && !data.ADDRESS) updateData.ADDRESS = payor.address;
        }
      }
    } else if (data.PAYORS_NAME !== undefined) {
      const cleanPayor = data.PAYORS_NAME.trim();
      const lower = cleanPayor.toLowerCase();
      const isUnassignedPlaceholder =
        lower === 'unassigned' ||
        lower === 'none' ||
        lower === 'unknown' ||
        lower === 'n/a' ||
        lower === 'no payor' ||
        lower === 'to be assigned' ||
        cleanPayor === '';

      if (isUnassignedPlaceholder) {
        updateData.payorId = null;
        updateData.PAYORS_NAME = 'Unassigned';
      } else {
        updateData.PAYORS_NAME = cleanPayor;
        let payor = await (prisma as any).payor.findUnique({ where: { name: cleanPayor } });
        if (!payor) {
          payor = await (prisma as any).payor.create({
            data: {
              name: cleanPayor,
              contactNo: data.CONTACT_NO !== undefined ? data.CONTACT_NO.trim() : existing.CONTACT_NO,
              address: data.ADDRESS !== undefined ? data.ADDRESS.trim() : existing.ADDRESS,
            },
          });
        }
        if (payor) {
          updateData.payorId = payor.id;
        }
      }
    }

    if (data.CONTACT_NO !== undefined) updateData.CONTACT_NO = data.CONTACT_NO.trim();
    if (data.NAME_OF_DECEASED !== undefined) updateData.NAME_OF_DECEASED = data.NAME_OF_DECEASED.trim();
    if (data.ADDRESS !== undefined) updateData.ADDRESS = data.ADDRESS.trim();
    if (data.DATE_OF_BIRTH !== undefined) updateData.DATE_OF_BIRTH = new Date(data.DATE_OF_BIRTH);
    if (data.DATE_OF_DEATH !== undefined) updateData.DATE_OF_DEATH = new Date(data.DATE_OF_DEATH);
    if (data.YEAR !== undefined) updateData.YEAR = parseInt(data.YEAR as any);
    if (data.REMARKS !== undefined) updateData.REMARKS = data.REMARKS.trim();
    if (data.graveLocation !== undefined) updateData.graveLocation = data.graveLocation.trim();
    if (data.relationship !== undefined) updateData.relationship = data.relationship.trim();
    if (data.annualRentalRate !== undefined) updateData.annualRentalRate = parseFloat(data.annualRentalRate as any);
    if (data.lastPaymentYear !== undefined) updateData.lastPaymentYear = parseInt(data.lastPaymentYear as any);

    const record = await prisma.deceasedRecord.update({
      where: { id },
      data: updateData,
    });

    // Synchronize connected payment records so payor / grave changes stay consistent
    await (prisma as any).paymentRecord.updateMany({
      where: { deceasedRecordId: id },
      data: {
        ...(updateData.payorId !== undefined ? { payorId: updateData.payorId } : {}),
        ...(updateData.PAYORS_NAME !== undefined ? { PAYORS_NAME: updateData.PAYORS_NAME } : {}),
        ...(updateData.NAME_OF_DECEASED !== undefined ? { NAME_OF_DECEASED: updateData.NAME_OF_DECEASED } : {}),
        ...(updateData.graveLocation !== undefined ? { graveLocation: updateData.graveLocation } : {}),
        ...(updateData.relationship !== undefined ? { relationship: updateData.relationship } : {}),
      },
    });

    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/payment-records');
    revalidatePath('/admin/payors');
    revalidatePath('/admin/cemetery-overview');
    return { success: true, record };
  } catch (error: any) {
    console.error('Error updating deceased record:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Fetch list of registered Payors for dropdowns and selection in Deceased Information
 */
export async function getExistingPayorsForSelect() {
  try {
    const payors = await (prisma as any).payor.findMany({
      select: {
        id: true,
        name: true,
        contactNo: true,
        address: true,
        _count: {
          select: { deceasedRecords: { where: { NOT: { isArchived: true } } } },
        },
      },
      orderBy: { name: 'asc' },
    });

    return {
      success: true,
      payors: payors.map((p: any) => ({
        id: p.id,
        name: p.name,
        contactNo: p.contactNo || '',
        address: p.address || '',
        deceasedCount: p._count?.deceasedRecords || 0,
      })),
    };
  } catch (err: any) {
    console.error('Error fetching payors for select:', err);
    return { success: false, payors: [] };
  }
}

export async function archiveDeceasedRecord(id: string, reason?: string) {
  try {
    await requireAdmin();

    await prisma.deceasedRecord.update({
      where: { id },
      data: {
        isArchived: true,
        archivedAt: new Date(),
        archiveReason: reason ? reason.trim() : null,
      },
    });

    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    return { success: true };
  } catch (error: any) {
    console.error('Error archiving deceased record:', error);
    return { success: false, error: error.message };
  }
}

export async function unarchiveDeceasedRecord(id: string) {
  try {
    await requireAdmin();

    await prisma.deceasedRecord.update({
      where: { id },
      data: {
        isArchived: false,
        archivedAt: null,
        archiveReason: null,
      },
    });

    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    return { success: true };
  } catch (error: any) {
    console.error('Error unarchiving deceased record:', error);
    return { success: false, error: error.message };
  }
}

export async function deleteDeceasedRecord(id: string) {
  try {
    await requireRole(['Super Administrator', 'Cemetery Staff']);

    await prisma.deceasedRecord.delete({
      where: { id },
    });

    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    return { success: true };
  } catch (error: any) {
    console.error('Error deleting deceased record:', error);
    return { success: false, error: error.message };
  }
}

export async function deleteMultipleDeceasedRecords(ids: string[]) {
  try {
    // Bulk destruction requires Super Administrator privilege
    await requireRole(['Super Administrator']);

    await prisma.deceasedRecord.deleteMany({
      where: { id: { in: ids } },
    });

    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/archive');
    revalidatePath('/admin/payment-records');
    return { success: true };
  } catch (error: any) {
    console.error('Error deleting multiple deceased records:', error);
    return { success: false, error: error.message };
  }
}
