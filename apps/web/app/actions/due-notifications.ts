'use server';

import { requireAdmin } from '../../lib/auth';
import {
  getActiveDueDateNotifications,
  markAllUpcomingDueNotificationsRead,
  markPersistedDueNotificationRead,
  syncDueDateNotifications,
  type PersistedDueNotificationItem,
} from '../../lib/due-date-notifications';

export async function fetchDueDateNotifications(options?: { forceSync?: boolean }): Promise<{
  success: boolean;
  manilaDate?: string;
  upcoming?: PersistedDueNotificationItem[];
  overdue?: PersistedDueNotificationItem[];
  unreadUpcomingCount?: number;
  unreadOverdueCount?: number;
  error?: string;
}> {
  try {
    await requireAdmin();
    const result = await getActiveDueDateNotifications({
      forceSync: Boolean(options?.forceSync),
    });
    return { success: true, ...result };
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || 'Failed to load due date notifications.',
    };
  }
}

export async function markDueNotificationRead(notificationId: string): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    const admin = await requireAdmin();
    const ok = await markPersistedDueNotificationRead(notificationId, admin.email);
    return { success: ok };
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || 'Failed to mark notification as read.',
    };
  }
}

export async function markAllDueNotificationsRead(): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    const admin = await requireAdmin();
    const ok = await markAllUpcomingDueNotificationsRead(admin.email);
    return { success: ok };
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || 'Failed to mark all notifications as read.',
    };
  }
}

export async function runDueDateMonitorNow() {
  try {
    await requireAdmin();
    const summary = await syncDueDateNotifications({ force: true });
    return summary;
  } catch (error: any) {
    return {
      success: false,
      manilaDate: '',
      checkedCount: 0,
      upcomingCount: 0,
      overdueCount: 0,
      createdOrUpdated: 0,
      resolvedCount: 0,
      smsAutoSent: false as const,
      error: error?.message || 'Unauthorized',
    };
  }
}
