import { prisma } from './prisma';
import { DEFAULT_SMS_LOW_CREDIT_THRESHOLD } from './sms-utils';
import { getOrSetServerCache, invalidateServerCache } from './server-cache';

export interface SmsRuntimeConfig {
  smsEnabled: boolean;
  smsProvider: string;
  smsSenderName: string;
  lowCreditThreshold: number;
  updatedAt: string | null;
}

let thresholdColumnReady = false;

/**
 * Ensures the optional smsLowCreditThreshold column exists on system_settings
 * in both local and deployed PostgreSQL databases without requiring manual migration.
 */
async function ensureLowCreditThresholdColumn(): Promise<boolean> {
  if (thresholdColumnReady) return true;
  try {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "system_settings" ADD COLUMN IF NOT EXISTS "smsLowCreditThreshold" INTEGER NOT NULL DEFAULT ${DEFAULT_SMS_LOW_CREDIT_THRESHOLD}`
    );
    thresholdColumnReady = true;
    return true;
  } catch (err) {
    console.warn('[SMS Control] Could not ensure smsLowCreditThreshold column:', err);
    return false;
  }
}

function getEnvDefaultThreshold(): number {
  const raw = Number(process.env.SMS_LOW_CREDIT_THRESHOLD);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 100000) {
    return Math.floor(raw);
  }
  return DEFAULT_SMS_LOW_CREDIT_THRESHOLD;
}

function clampThreshold(val: unknown): number {
  const parsed = Number(val);
  if (!Number.isFinite(parsed)) return getEnvDefaultThreshold();
  return Math.max(1, Math.min(100000, Math.floor(parsed)));
}

export function invalidateSmsRuntimeConfigCache() {
  invalidateServerCache('sms', 'settings');
}

/**
 * Reads persisted global SMS settings from PostgreSQL (SystemSetting id = 'default').
 * Pass `{ bypassCache: true }` before dispatching outgoing SMS so global OFF toggles
 * take effect immediately even across multiple server instances.
 */
export async function getSmsRuntimeConfig(options?: {
  bypassCache?: boolean;
}): Promise<SmsRuntimeConfig> {
  const loadFresh = async (): Promise<SmsRuntimeConfig> => {
    let settings = await prisma.systemSetting.findUnique({
      where: { id: 'default' },
      select: {
        smsEnabled: true,
        smsProvider: true,
        smsSenderName: true,
        updatedAt: true,
      },
    });

    if (!settings) {
      settings = await prisma.systemSetting.upsert({
        where: { id: 'default' },
        update: {},
        create: {
          id: 'default',
          smsEnabled: true,
          smsProvider: 'Semaphore',
          smsSenderName: process.env.SEMAPHORE_SENDER_NAME?.trim() || 'EternalRest',
        },
        select: {
          smsEnabled: true,
          smsProvider: true,
          smsSenderName: true,
          updatedAt: true,
        },
      });
    }

    let lowCreditThreshold = getEnvDefaultThreshold();
    const hasColumn = await ensureLowCreditThresholdColumn();
    if (hasColumn) {
      try {
        const rows = await prisma.$queryRaw<Array<{ smsLowCreditThreshold: number | null }>>`
          SELECT "smsLowCreditThreshold" FROM "system_settings" WHERE id = 'default' LIMIT 1
        `;
        const dbVal = rows[0]?.smsLowCreditThreshold;
        if (dbVal !== null && dbVal !== undefined && Number.isFinite(Number(dbVal))) {
          lowCreditThreshold = clampThreshold(dbVal);
        }
      } catch (err) {
        console.warn('[SMS Control] Could not read smsLowCreditThreshold:', err);
      }
    }

    return {
      smsEnabled: settings.smsEnabled !== false,
      smsProvider: settings.smsProvider || 'Semaphore',
      smsSenderName: settings.smsSenderName || process.env.SEMAPHORE_SENDER_NAME?.trim() || 'EternalRest',
      lowCreditThreshold,
      updatedAt: settings.updatedAt ? new Date(settings.updatedAt).toISOString() : null,
    };
  };

  if (options?.bypassCache) {
    return loadFresh();
  }

  return getOrSetServerCache('sms:runtime-config', 20_000, ['settings', 'sms'], loadFresh);
}

/**
 * Persists global SMS ON/OFF toggle and/or low-credit warning threshold to PostgreSQL
 * and records an Administrator Audit Log entry.
 */
export async function updateSmsRuntimeConfig(
  updates: {
    smsEnabled?: boolean;
    lowCreditThreshold?: number;
    smsProvider?: string;
    smsSenderName?: string;
  },
  actor: { name?: string; email?: string }
): Promise<SmsRuntimeConfig> {
  const before = await getSmsRuntimeConfig();

  const prismaUpdates: {
    smsEnabled?: boolean;
    smsProvider?: string;
    smsSenderName?: string;
  } = {};

  if (typeof updates.smsEnabled === 'boolean') {
    prismaUpdates.smsEnabled = updates.smsEnabled;
  }
  if (typeof updates.smsProvider === 'string' && updates.smsProvider.trim()) {
    prismaUpdates.smsProvider = updates.smsProvider.trim();
  }
  if (typeof updates.smsSenderName === 'string' && updates.smsSenderName.trim()) {
    prismaUpdates.smsSenderName = updates.smsSenderName.trim();
  }

  await prisma.systemSetting.upsert({
    where: { id: 'default' },
    update: prismaUpdates,
    create: {
      id: 'default',
      smsEnabled: typeof updates.smsEnabled === 'boolean' ? updates.smsEnabled : true,
      smsProvider: prismaUpdates.smsProvider || 'Semaphore',
      smsSenderName:
        prismaUpdates.smsSenderName || process.env.SEMAPHORE_SENDER_NAME?.trim() || 'EternalRest',
    },
  });

  if (updates.lowCreditThreshold !== undefined) {
    const cleanThreshold = clampThreshold(updates.lowCreditThreshold);
    const hasColumn = await ensureLowCreditThresholdColumn();
    if (hasColumn) {
      await prisma.$executeRaw`
        UPDATE "system_settings"
        SET "smsLowCreditThreshold" = ${cleanThreshold}, "updatedAt" = NOW()
        WHERE id = 'default'
      `;
    }
  }

  invalidateServerCache('settings', 'sms', 'notifications');
  const after = await getSmsRuntimeConfig({ bypassCache: true });
  const actorLabel = actor.name || actor.email || 'Administrator';

  const changeParts: string[] = [];
  if (typeof updates.smsEnabled === 'boolean' && updates.smsEnabled !== before.smsEnabled) {
    changeParts.push(
      updates.smsEnabled
        ? 'Global SMS Sending ENABLED'
        : 'Global SMS Sending DISABLED (all outgoing SMS paused)'
    );
  }
  if (
    updates.lowCreditThreshold !== undefined &&
    after.lowCreditThreshold !== before.lowCreditThreshold
  ) {
    changeParts.push(
      `Low-credit threshold changed from ${before.lowCreditThreshold} to ${after.lowCreditThreshold}`
    );
  }
  if (changeParts.length === 0) {
    changeParts.push(
      `SMS control settings saved (Enabled: ${after.smsEnabled}, Low Credit Threshold: ${after.lowCreditThreshold})`
    );
  }

  try {
    await prisma.adminAuditLog.create({
      data: {
        activity: `${changeParts.join(' · ')} by ${actorLabel}`,
        category: 'SETTINGS_CHANGED',
        admin: actor.email || actorLabel,
        status: after.smsEnabled ? 'Success' : 'Warning',
        details: `smsEnabled=${after.smsEnabled}, lowCreditThreshold=${after.lowCreditThreshold}, senderName=${after.smsSenderName}`,
      },
    });
  } catch (err) {
    console.warn('[SMS Control] Failed to write audit log:', err);
  }

  return after;
}
