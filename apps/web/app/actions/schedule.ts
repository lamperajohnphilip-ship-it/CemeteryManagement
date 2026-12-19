'use server';

import { prisma } from '../../lib/prisma';
import { requireAdmin } from '../../lib/auth';

export interface BookedScheduleItem {
  date: string | null;
  time: string | null;
  status: string;
}

/**
 * Get booked schedules for a given month (public — no auth required).
 * Returns only date, time, and status (no personal data).
 */
export async function getBookedSchedules(month?: string): Promise<{ success: boolean; schedules: BookedScheduleItem[]; message?: string }> {
  try {
    let dateFilter: any = {};

    if (month) {
      const [year, mon] = month.split('-').map(Number);
      if (year && mon) {
        // Expand by ±7 days so visible spillover cells in the 42-day calendar grid also load accurately
        const startDate = new Date(Date.UTC(year, mon - 1, 1 - 7, 0, 0, 0, 0));
        const endDate = new Date(Date.UTC(year, mon, 7, 23, 59, 59, 999));
        dateFilter = {
          BURIAL_DATE: {
            gte: startDate,
            lte: endDate,
          },
        };
      }
    }

    const inquiries = await prisma.inquiries.findMany({
      where: {
        ...dateFilter,
        BURIAL_DATE: {
          ...dateFilter.BURIAL_DATE,
          not: null,
        },
        TIME: { not: null },
        STATUS: {
          in: ['Accepted', 'Pending', 'In Progress'],
        },
      },
      select: {
        BURIAL_DATE: true,
        TIME: true,
        STATUS: true,
      },
      orderBy: { BURIAL_DATE: 'asc' },
    });

    const schedules: BookedScheduleItem[] = inquiries.map((inq) => ({
      date: inq.BURIAL_DATE ? (inq.BURIAL_DATE.toISOString().split('T')[0] || null) : null,
      time: inq.TIME,
      status: inq.STATUS.toLowerCase(),
    }));

    return { success: true, schedules };
  } catch (error: any) {
    console.error('Failed to fetch booked schedules:', error);
    return { success: false, schedules: [], message: error.message };
  }
}

export interface CalendarEventItem {
  id: number;
  ref: string;
  fullName: string;
  email: string;
  phone: string;
  relation: string;
  address: string;
  deceased: string;
  plot: string;
  date: string;
  formattedDate: string;
  time: string;
  reason: string;
  notes: string;
  remarks: string;
  status: string;
  submittedAt: string;
}

/**
 * Get full calendar data for admin schedule calendar (admin-only).
 */
export async function getScheduleCalendarData(month?: string): Promise<{ success: boolean; events: CalendarEventItem[]; message?: string }> {
  try {
    await requireAdmin();

    let dateFilter: any = {};

    if (month) {
      const [year, mon] = month.split('-').map(Number);
      if (year && mon) {
        // Expand by ±7 days so visible spillover cells in the 42-day calendar grid also load accurately
        const startDate = new Date(Date.UTC(year, mon - 1, 1 - 7, 0, 0, 0, 0));
        const endDate = new Date(Date.UTC(year, mon, 7, 23, 59, 59, 999));
        dateFilter = {
          BURIAL_DATE: {
            gte: startDate,
            lte: endDate,
          },
        };
      }
    }

    const inquiries = await prisma.inquiries.findMany({
      where: {
        ...dateFilter,
        BURIAL_DATE: {
          ...dateFilter.BURIAL_DATE,
          not: null,
        },
      },
      orderBy: { BURIAL_DATE: 'asc' },
    });

    const events: CalendarEventItem[] = inquiries.map((inq) => ({
      id: inq.id,
      ref: inq.APP_ID,
      fullName: inq.FAMILY_NAME,
      email: inq.email,
      phone: inq.CONTACT,
      relation: inq.relationship,
      address: inq.address || '',
      deceased: inq.DECEASED || '',
      plot: inq.REQUESTED_PLOT || '',
      date: inq.BURIAL_DATE ? (inq.BURIAL_DATE.toISOString().split('T')[0] || '') : '',
      formattedDate: inq.BURIAL_DATE
        ? inq.BURIAL_DATE.toLocaleDateString('en-PH', {
            timeZone: 'Asia/Manila',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })
        : '',
      time: inq.TIME || '',
      reason: inq.reason,
      notes: inq.notes || '',
      remarks: inq.remarks || '',
      status: inq.STATUS.toLowerCase(),
      submittedAt: inq.createdAt.toISOString(),
    }));

    return { success: true, events };
  } catch (error: any) {
    console.error('Failed to fetch schedule calendar data:', error);
    return { success: false, events: [], message: error.message };
  }
}

/**
 * Check if a specific date+time slot is available.
 */
export async function checkSlotAvailability(date: string, time: string) {
  try {
    const parts = (date || '').trim().split('-').map(Number);
    const y = parts[0];
    const m = parts[1];
    const d = parts[2];
    if (!y || !m || !d) {
      return { success: false, available: false, message: 'Invalid date format. Expected YYYY-MM-DD.' };
    }
    const startOfDay = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
    const endOfDay = new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999));

    const conflicting = await prisma.inquiries.findFirst({
      where: {
        BURIAL_DATE: {
          gte: startOfDay,
          lte: endOfDay,
        },
        TIME: time,
        STATUS: { in: ['Accepted', 'Approved', 'Confirmed'] },
      },
      select: { id: true },
    });

    return {
      success: true,
      available: !conflicting,
    };
  } catch (error: any) {
    console.error('Failed to check slot availability:', error);
    return { success: false, available: false, message: error.message };
  }
}

/**
 * Persists a schedule update (reschedule date/time, update status, or edit remarks)
 * directly to PostgreSQL and writes an AdminAuditLog entry.
 */
export async function updateScheduleEntry(
  inquiryId: number,
  updates: {
    burialDate?: string | null;
    time?: string | null;
    status?: string;
    remarks?: string;
  }
): Promise<{ success: boolean; message?: string }> {
  try {
    const admin = await requireAdmin();
    if (!Number.isInteger(inquiryId) || inquiryId <= 0) {
      return { success: false, message: 'Invalid schedule inquiry ID.' };
    }

    const existing = await prisma.inquiries.findUnique({ where: { id: inquiryId } });
    if (!existing) {
      return { success: false, message: 'Scheduled inquiry not found.' };
    }

    let parsedDate: Date | null | undefined = undefined;
    if (updates.burialDate !== undefined) {
      if (!updates.burialDate) {
        parsedDate = null;
      } else {
        const m = updates.burialDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (!m) return { success: false, message: 'Invalid burial date format. Expected YYYY-MM-DD.' };
        parsedDate = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
      }
    }

    const nextTime = updates.time !== undefined ? (updates.time?.trim() || null) : existing.TIME;
    const nextDate = parsedDate !== undefined ? parsedDate : existing.BURIAL_DATE;
    const nextStatus = updates.status?.trim() || existing.STATUS;

    // Prevent double-booking when assigning an accepted/confirmed time slot
    if (
      nextDate &&
      nextTime &&
      ['accepted', 'approved', 'confirmed'].includes(nextStatus.toLowerCase())
    ) {
      const iso = nextDate.toISOString().slice(0, 10);
      const [y, m, d] = iso.split('-').map(Number);
      const conflict = await prisma.inquiries.findFirst({
        where: {
          id: { not: inquiryId },
          BURIAL_DATE: {
            gte: new Date(Date.UTC(y!, m! - 1, d!, 0, 0, 0, 0)),
            lte: new Date(Date.UTC(y!, m! - 1, d!, 23, 59, 59, 999)),
          },
          TIME: nextTime,
          STATUS: { in: ['Accepted', 'Approved', 'Confirmed'] },
        },
        select: { APP_ID: true },
      });
      if (conflict) {
        return {
          success: false,
          message: `Time slot "${nextTime}" on ${iso} is already booked (${conflict.APP_ID}).`,
        };
      }
    }

    await prisma.inquiries.update({
      where: { id: inquiryId },
      data: {
        ...(parsedDate !== undefined ? { BURIAL_DATE: parsedDate } : {}),
        ...(updates.time !== undefined ? { TIME: nextTime } : {}),
        ...(updates.status ? { STATUS: nextStatus } : {}),
        ...(updates.remarks !== undefined ? { remarks: updates.remarks.trim() || null } : {}),
      },
    });

    await prisma.adminAuditLog
      .create({
        data: {
          activity: `Updated schedule for ${existing.APP_ID} (${existing.FAMILY_NAME})`,
          category: 'SCHEDULE_UPDATED',
          admin: admin.name || admin.email,
          status: 'Success',
          details: `Date: ${nextDate ? nextDate.toISOString().slice(0, 10) : 'Cleared'}, Time: ${nextTime || 'Unspecified'}, Status: ${nextStatus}`,
        },
      })
      .catch(() => {});

    return { success: true };
  } catch (error: any) {
    console.error('Failed to update schedule entry:', error);
    return { success: false, message: error?.message || 'Failed to save schedule changes.' };
  }
}
