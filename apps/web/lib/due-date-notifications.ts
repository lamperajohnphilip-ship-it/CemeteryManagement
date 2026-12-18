import { prisma } from './prisma';
import { invalidateServerCache, registerCacheInvalidationListener } from './server-cache';
import {
  collectDueNotificationCandidates,
  diffCalendarDays,
  formatDaysRemainingLabel,
  formatDueDateDisplay,
  getManilaToday,
  type DueObligationCandidate,
} from './due-date-monitor';

export interface PersistedDueNotificationItem {
  id: string;
  obligationKey: string;
  notificationType: 'UPCOMING_7_DAY' | 'OVERDUE';
  deceasedRecordId: string;
  deceasedRef: string;
  deceasedName: string;
  graveLocation: string | null;
  payorId: string | null;
  payorName: string;
  rentalYear: number;
  dueDate: string; // YYYY-MM-DD
  dueDateDisplay: string;
  daysRemaining: number;
  daysRemainingLabel: string;
  amountDue: number;
  paymentStatus: 'Due in 7 Days' | 'Due Soon' | 'Due Today' | 'Overdue';
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DueDateSyncSummary {
  success: boolean;
  skippedBySetting?: boolean;
  manilaDate: string;
  checkedCount: number;
  upcomingCount: number;
  overdueCount: number;
  createdOrUpdated: number;
  resolvedCount: number;
  smsAutoSent: false; // Explicitly never auto-sends SMS
  error?: string;
}

interface RawDueNotificationRow {
  id: string;
  obligationKey: string;
  notificationType: string;
  deceasedRecordId: string;
  deceasedRef: string | null;
  deceasedName: string;
  graveLocation: string | null;
  payorId: string | null;
  payorName: string;
  rentalYear: number;
  dueDate: string;
  amountDue: number;
  paymentStatus: string;
  isRead: boolean;
  readAt: Date | null;
  isResolved: boolean;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

let tableEnsured = false;
let lastSyncAtMs = 0;
let lastSyncDateIso = '';
let syncInFlight: Promise<DueDateSyncSummary> | null = null;
const AUTO_SYNC_THROTTLE_MS = 60_000;

/**
 * Ensures the due_date_notifications table exists in PostgreSQL without requiring a destructive migration.
 * Uses UNIQUE("obligationKey") to enforce zero duplicate notifications at the database level.
 */
export async function ensureDueDateNotificationsTable(): Promise<boolean> {
  if (tableEnsured) return true;
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "due_date_notifications" (
        "id" TEXT PRIMARY KEY,
        "obligationKey" TEXT NOT NULL UNIQUE,
        "notificationType" TEXT NOT NULL,
        "deceasedRecordId" TEXT NOT NULL,
        "deceasedRef" TEXT,
        "deceasedName" TEXT NOT NULL,
        "graveLocation" TEXT,
        "payorId" TEXT,
        "payorName" TEXT NOT NULL,
        "rentalYear" INTEGER NOT NULL,
        "dueDate" TEXT NOT NULL,
        "amountDue" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "paymentStatus" TEXT NOT NULL,
        "isRead" BOOLEAN NOT NULL DEFAULT FALSE,
        "readAt" TIMESTAMPTZ,
        "readBy" TEXT,
        "isResolved" BOOLEAN NOT NULL DEFAULT FALSE,
        "resolvedAt" TIMESTAMPTZ,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await prisma.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "idx_due_notifs_active"
      ON "due_date_notifications" ("isResolved", "notificationType", "dueDate");
    `);
    tableEnsured = true;
    return true;
  } catch (error) {
    console.warn('[due-date-notifications] Could not ensure table:', error);
    return false;
  }
}

export function resetDueDateSyncThrottle() {
  lastSyncAtMs = 0;
  lastSyncDateIso = '';
}

registerCacheInvalidationListener((tags) => {
  if (
    tags.includes('payments') ||
    tags.includes('deceased') ||
    tags.includes('payors') ||
    tags.includes('settings')
  ) {
    resetDueDateSyncThrottle();
  }
});

function makeDeterministicId(obligationKey: string): string {
  return `dn_${obligationKey.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

/**
 * Synchronizes active deceased rental due dates into the persisted due_date_notifications table.
 *
 * Guarantees:
 * - Uses Asia/Manila timezone strictly.
 * - Creates at most ONE notification per (deceasedRecordId, rentalYear, dueDate) reminder period.
 * - Handles overdue obligations separately from upcoming 7-day advance notifications.
 * - Automatically resolves notifications once paid, updated, or archived.
 * - Respects SystemSetting.notifOverduePayment and operates completely independently of global SMS ON/OFF.
 * - NEVER triggers outgoing SMS messages.
 */
export async function syncDueDateNotifications(options?: {
  force?: boolean;
  referenceDate?: Date | string;
}): Promise<DueDateSyncSummary> {
  const manilaToday = getManilaToday(options?.referenceDate);
  const nowMs = Date.now();

  if (
    !options?.force &&
    !options?.referenceDate &&
    lastSyncDateIso === manilaToday.iso &&
    nowMs - lastSyncAtMs < AUTO_SYNC_THROTTLE_MS
  ) {
    return {
      success: true,
      manilaDate: manilaToday.iso,
      checkedCount: 0,
      upcomingCount: 0,
      overdueCount: 0,
      createdOrUpdated: 0,
      resolvedCount: 0,
      smsAutoSent: false,
    };
  }

  // Coalesce concurrent sync calls (e.g. Dashboard + Notification Bell loading simultaneously)
  if (syncInFlight && !options?.referenceDate) {
    return syncInFlight;
  }

  const runSync = async (): Promise<DueDateSyncSummary> => {
  try {
    // Respect admin notification toggle (completely independent of smsEnabled!)
    const settingRow = await prisma.$queryRaw<
      Array<{ notifOverduePayment: boolean | null }>
    >`
      SELECT "notifOverduePayment" FROM "system_settings" WHERE "id" = 'default' LIMIT 1
    `.catch(() => []);

    const notifEnabled =
      settingRow.length > 0 ? settingRow[0]!.notifOverduePayment !== false : true;

    if (!notifEnabled) {
      return {
        success: true,
        skippedBySetting: true,
        manilaDate: manilaToday.iso,
        checkedCount: 0,
        upcomingCount: 0,
        overdueCount: 0,
        createdOrUpdated: 0,
        resolvedCount: 0,
        smsAutoSent: false,
      };
    }

    const ready = await ensureDueDateNotificationsTable();
    if (!ready) {
      return {
        success: false,
        manilaDate: manilaToday.iso,
        checkedCount: 0,
        upcomingCount: 0,
        overdueCount: 0,
        createdOrUpdated: 0,
        resolvedCount: 0,
        smsAutoSent: false,
        error: 'Due date notifications table unavailable.',
      };
    }

    const activeDeceased = await prisma.deceasedRecord.findMany({
      where: { NOT: { isArchived: true } },
      select: {
        id: true,
        REF_NO: true,
        NAME_OF_DECEASED: true,
        PAYORS_NAME: true,
        payorId: true,
        graveLocation: true,
        sectionBlock: true,
        lotNumber: true,
        burialDate: true,
        DATE_OF_DEATH: true,
        YEAR: true,
        annualRentalRate: true,
        lastPaymentYear: true,
        TOTAL_DUE: true,
        PAID: true,
        BALANCE: true,
        isArchived: true,
        payor: {
          select: { id: true, name: true },
        },
        payments: {
          where: { NOT: { isArchived: true } },
          select: {
            id: true,
            REF_NO: true,
            OR_NO: true,
            PAID: true,
            TOTAL_DUE: true,
            BALANCE: true,
            YEAR: true,
            yearCoveredStart: true,
            yearCoveredEnd: true,
            DATE_PAID: true,
            DUE_DATE: true,
            METHOD: true,
            REMARKS: true,
            reviewNotes: true,
            paymentType: true,
            isPlaceholder: true,
            isArchived: true,
            createdAt: true,
          },
        },
      },
    });

    const { upcoming, overdue, checkedCount } = collectDueNotificationCandidates(
      activeDeceased,
      manilaToday.iso
    );
    const allCandidates: DueObligationCandidate[] = [...upcoming, ...overdue];
    const activeKeys = new Set(allCandidates.map((c) => c.obligationKey));

    // Fetch existing unresolved rows so we only write actual deltas and resolve settled ones cleanly
    const existingRows = await prisma.$queryRaw<RawDueNotificationRow[]>`
      SELECT
        "id", "obligationKey", "notificationType", "deceasedRecordId", "deceasedRef",
        "deceasedName", "graveLocation", "payorId", "payorName", "rentalYear",
        "dueDate", "amountDue", "paymentStatus", "isRead", "readAt",
        "isResolved", "resolvedAt", "createdAt", "updatedAt"
      FROM "due_date_notifications"
      WHERE "isResolved" = FALSE
    `;

    const existingByKey = new Map<string, RawDueNotificationRow>();
    for (const row of existingRows) {
      existingByKey.set(row.obligationKey, row);
    }

    let createdOrUpdated = 0;

    for (const c of allCandidates) {
      const prev = existingByKey.get(c.obligationKey);
      const needsWrite =
        !prev ||
        prev.paymentStatus !== c.paymentStatus ||
        Math.abs(Number(prev.amountDue || 0) - c.amountDue) > 0.005 ||
        prev.payorName !== c.payorName ||
        prev.deceasedName !== c.deceasedName ||
        prev.payorId !== c.payorId;

      if (!needsWrite) continue;

      const id = makeDeterministicId(c.obligationKey);
      await prisma.$executeRaw`
        INSERT INTO "due_date_notifications" (
          "id", "obligationKey", "notificationType", "deceasedRecordId", "deceasedRef",
          "deceasedName", "graveLocation", "payorId", "payorName", "rentalYear",
          "dueDate", "amountDue", "paymentStatus", "isRead", "isResolved", "resolvedAt",
          "createdAt", "updatedAt"
        ) VALUES (
          ${id}, ${c.obligationKey}, ${c.notificationType}, ${c.deceasedRecordId}, ${c.deceasedRef || null},
          ${c.deceasedName}, ${c.graveLocation}, ${c.payorId}, ${c.payorName}, ${c.rentalYear},
          ${c.dueDate}, ${c.amountDue}, ${c.paymentStatus}, FALSE, FALSE, NULL,
          NOW(), NOW()
        )
        ON CONFLICT ("obligationKey") DO UPDATE SET
          "notificationType" = EXCLUDED."notificationType",
          "deceasedRef" = EXCLUDED."deceasedRef",
          "deceasedName" = EXCLUDED."deceasedName",
          "graveLocation" = EXCLUDED."graveLocation",
          "payorId" = EXCLUDED."payorId",
          "payorName" = EXCLUDED."payorName",
          "amountDue" = EXCLUDED."amountDue",
          "paymentStatus" = EXCLUDED."paymentStatus",
          "isResolved" = FALSE,
          "resolvedAt" = NULL,
          "updatedAt" = NOW()
      `;
      createdOrUpdated++;
    }

    // Resolve any previously active notification whose obligation is now paid, moved, or archived
    const keysToResolve = existingRows
      .filter((r) => !activeKeys.has(r.obligationKey))
      .map((r) => r.obligationKey);

    let resolvedCount = 0;
    for (const key of keysToResolve) {
      await prisma.$executeRaw`
        UPDATE "due_date_notifications"
        SET "isResolved" = TRUE, "resolvedAt" = NOW(), "updatedAt" = NOW()
        WHERE "obligationKey" = ${key} AND "isResolved" = FALSE
      `;
      resolvedCount++;
    }

    lastSyncAtMs = Date.now();
    lastSyncDateIso = manilaToday.iso;

    if (createdOrUpdated > 0 || resolvedCount > 0) {
      invalidateServerCache('notifications', 'overview');
    }

    return {
      success: true,
      manilaDate: manilaToday.iso,
      checkedCount,
      upcomingCount: upcoming.length,
      overdueCount: overdue.length,
      createdOrUpdated,
      resolvedCount,
      smsAutoSent: false,
    };
  } catch (error: unknown) {
    console.error('[due-date-notifications] Sync error:', error);
    return {
      success: false,
      manilaDate: manilaToday.iso,
      checkedCount: 0,
      upcomingCount: 0,
      overdueCount: 0,
      createdOrUpdated: 0,
      resolvedCount: 0,
      smsAutoSent: false,
      error: error instanceof Error ? error.message : 'Failed to sync due date notifications.',
    };
  }
  };

  if (options?.referenceDate) {
    return runSync();
  }
  syncInFlight = runSync().finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

function mapRawRowToItem(
  row: RawDueNotificationRow,
  manilaDateIso: string
): PersistedDueNotificationItem {
  const daysRemaining = diffCalendarDays(row.dueDate, manilaDateIso) ?? 0;
  const status = row.paymentStatus as PersistedDueNotificationItem['paymentStatus'];
  return {
    id: row.id,
    obligationKey: row.obligationKey,
    notificationType:
      row.notificationType === 'OVERDUE' ? 'OVERDUE' : 'UPCOMING_7_DAY',
    deceasedRecordId: row.deceasedRecordId,
    deceasedRef: row.deceasedRef || '',
    deceasedName: row.deceasedName,
    graveLocation: row.graveLocation || null,
    payorId: row.payorId || null,
    payorName: row.payorName,
    rentalYear: Number(row.rentalYear),
    dueDate: row.dueDate,
    dueDateDisplay: formatDueDateDisplay(row.dueDate),
    daysRemaining,
    daysRemainingLabel: formatDaysRemainingLabel(status, daysRemaining),
    amountDue: Number(row.amountDue) || 0,
    paymentStatus: status,
    isRead: Boolean(row.isRead),
    readAt: row.readAt ? new Date(row.readAt).toISOString() : null,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

/**
 * Fetches active (unresolved) 7-day upcoming and overdue admin notifications.
 * Runs a throttled idempotent sync first so results stay fresh and accurately resolved.
 */
export async function getActiveDueDateNotifications(options?: {
  forceSync?: boolean;
}): Promise<{
  manilaDate: string;
  upcoming: PersistedDueNotificationItem[];
  overdue: PersistedDueNotificationItem[];
  unreadUpcomingCount: number;
  unreadOverdueCount: number;
}> {
  const manilaToday = getManilaToday();

  await syncDueDateNotifications({ force: Boolean(options?.forceSync) }).catch(() => {});

  const ready = await ensureDueDateNotificationsTable();
  if (!ready) {
    return {
      manilaDate: manilaToday.iso,
      upcoming: [],
      overdue: [],
      unreadUpcomingCount: 0,
      unreadOverdueCount: 0,
    };
  }

  try {
    const rows = await prisma.$queryRaw<RawDueNotificationRow[]>`
      SELECT
        "id", "obligationKey", "notificationType", "deceasedRecordId", "deceasedRef",
        "deceasedName", "graveLocation", "payorId", "payorName", "rentalYear",
        "dueDate", "amountDue", "paymentStatus", "isRead", "readAt",
        "isResolved", "resolvedAt", "createdAt", "updatedAt"
      FROM "due_date_notifications"
      WHERE "isResolved" = FALSE
      ORDER BY "dueDate" ASC, "payorName" ASC
    `;

    const upcoming: PersistedDueNotificationItem[] = [];
    const overdue: PersistedDueNotificationItem[] = [];

    for (const row of rows) {
      const mapped = mapRawRowToItem(row, manilaToday.iso);
      if (mapped.notificationType === 'UPCOMING_7_DAY') {
        upcoming.push(mapped);
      } else {
        overdue.push(mapped);
      }
    }

    return {
      manilaDate: manilaToday.iso,
      upcoming,
      overdue,
      unreadUpcomingCount: upcoming.filter((n) => !n.isRead).length,
      unreadOverdueCount: overdue.filter((n) => !n.isRead).length,
    };
  } catch (error) {
    console.error('[due-date-notifications] Query error:', error);
    return {
      manilaDate: manilaToday.iso,
      upcoming: [],
      overdue: [],
      unreadUpcomingCount: 0,
      unreadOverdueCount: 0,
    };
  }
}

export async function markPersistedDueNotificationRead(
  notificationId: string,
  adminIdentifier?: string
): Promise<boolean> {
  const ready = await ensureDueDateNotificationsTable();
  if (!ready || !notificationId) return false;
  try {
    await prisma.$executeRaw`
      UPDATE "due_date_notifications"
      SET "isRead" = TRUE, "readAt" = NOW(), "readBy" = ${adminIdentifier || null}, "updatedAt" = NOW()
      WHERE "id" = ${notificationId}
    `;
    invalidateServerCache('notifications', 'overview');
    return true;
  } catch (error) {
    console.error('[due-date-notifications] markRead error:', error);
    return false;
  }
}

export async function markAllUpcomingDueNotificationsRead(
  adminIdentifier?: string
): Promise<boolean> {
  const ready = await ensureDueDateNotificationsTable();
  if (!ready) return false;
  try {
    await prisma.$executeRaw`
      UPDATE "due_date_notifications"
      SET "isRead" = TRUE, "readAt" = NOW(), "readBy" = ${adminIdentifier || null}, "updatedAt" = NOW()
      WHERE "isResolved" = FALSE AND "notificationType" = 'UPCOMING_7_DAY' AND "isRead" = FALSE
    `;
    invalidateServerCache('notifications', 'overview');
    return true;
  } catch (error) {
    console.error('[due-date-notifications] markAllRead error:', error);
    return false;
  }
}
