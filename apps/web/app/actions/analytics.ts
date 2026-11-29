'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '../../lib/auth';
import {
  computeMortalityAnalytics,
  normalizeCauseOfDeath,
  type AnalyticsDeceasedInput,
  type MortalityAnalyticsResult,
} from '../../lib/mortality-analytics';

interface RawAnalyticsDeceasedRow {
  id: string;
  REF_NO: string;
  NAME_OF_DECEASED: string;
  DATE_OF_BIRTH: Date | null;
  DATE_OF_DEATH: Date | null;
  burialDate: Date | null;
  YEAR: number | null;
  ageAtDeath: number | null;
  gender: string | null;
  sectionBlock: string | null;
  graveLocation: string | null;
  causeOfDeath: string | null;
  isArchived: boolean;
}

/**
 * Fetches deceased records (including causeOfDeath directly from PostgreSQL)
 * and computes comprehensive mortality & yearly trend analytics.
 */
export async function getMortalityAnalytics(params?: {
  includeArchived?: boolean;
  yearStart?: number | null;
  yearEnd?: number | null;
  sectionBlock?: string | null;
}): Promise<{ success: boolean; data?: MortalityAnalyticsResult; error?: string }> {
  try {
    await requireAdmin();

    const includeArchived = Boolean(params?.includeArchived);
    const rows: RawAnalyticsDeceasedRow[] = includeArchived
      ? await prisma.$queryRaw<RawAnalyticsDeceasedRow[]>`
          SELECT
            id,
            "REF_NO",
            "NAME_OF_DECEASED",
            "DATE_OF_BIRTH",
            "DATE_OF_DEATH",
            "burialDate",
            "YEAR",
            "ageAtDeath",
            "gender",
            "sectionBlock",
            "graveLocation",
            "causeOfDeath",
            "isArchived"
          FROM deceased_records
          ORDER BY "DATE_OF_DEATH" DESC NULLS LAST, "YEAR" DESC NULLS LAST, "NAME_OF_DECEASED" ASC
        `
      : await prisma.$queryRaw<RawAnalyticsDeceasedRow[]>`
          SELECT
            id,
            "REF_NO",
            "NAME_OF_DECEASED",
            "DATE_OF_BIRTH",
            "DATE_OF_DEATH",
            "burialDate",
            "YEAR",
            "ageAtDeath",
            "gender",
            "sectionBlock",
            "graveLocation",
            "causeOfDeath",
            "isArchived"
          FROM deceased_records
          WHERE "isArchived" IS NOT TRUE
          ORDER BY "DATE_OF_DEATH" DESC NULLS LAST, "YEAR" DESC NULLS LAST, "NAME_OF_DECEASED" ASC
        `;

    const inputs: AnalyticsDeceasedInput[] = rows.map((r) => ({
      id: r.id,
      REF_NO: r.REF_NO,
      NAME_OF_DECEASED: r.NAME_OF_DECEASED,
      DATE_OF_BIRTH: r.DATE_OF_BIRTH ? new Date(r.DATE_OF_BIRTH).toISOString() : null,
      DATE_OF_DEATH: r.DATE_OF_DEATH ? new Date(r.DATE_OF_DEATH).toISOString() : null,
      burialDate: r.burialDate ? new Date(r.burialDate).toISOString() : null,
      YEAR: r.YEAR,
      ageAtDeath: r.ageAtDeath,
      gender: r.gender,
      sectionBlock: r.sectionBlock,
      graveLocation: r.graveLocation,
      causeOfDeath: r.causeOfDeath,
      isArchived: Boolean(r.isArchived),
    }));

    const data = computeMortalityAnalytics(inputs, {
      yearStart: params?.yearStart ?? null,
      yearEnd: params?.yearEnd ?? null,
      sectionBlock: params?.sectionBlock ?? null,
    });

    return { success: true, data };
  } catch (error: any) {
    console.error('Error computing mortality analytics:', error);
    return { success: false, error: error?.message || 'Failed to compute analytics.' };
  }
}

/**
 * Updates the Cause of Death for a single deceased record.
 */
export async function updateDeceasedCauseOfDeath(
  deceasedId: string,
  causeOfDeath: string | null
): Promise<{ success: boolean; normalizedCause?: string | null; error?: string }> {
  try {
    await requireAdmin();
    if (!deceasedId || !deceasedId.trim()) {
      throw new Error('Deceased record ID is required.');
    }

    const normalized = normalizeCauseOfDeath(causeOfDeath);
    await prisma.$executeRaw`
      UPDATE deceased_records
      SET "causeOfDeath" = ${normalized}, "updatedAt" = NOW()
      WHERE id = ${deceasedId.trim()}
    `;

    revalidatePath('/admin/analytics');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/cemetery-overview');
    return { success: true, normalizedCause: normalized };
  } catch (error: any) {
    console.error('Error updating cause of death:', error);
    return { success: false, error: error?.message || 'Failed to update cause of death.' };
  }
}

/**
 * Bulk-updates Cause of Death values for multiple deceased records in a single transaction.
 */
export async function bulkUpdateCausesOfDeath(
  updates: Array<{ id: string; causeOfDeath: string | null }>
): Promise<{ success: boolean; updatedCount?: number; error?: string }> {
  try {
    await requireAdmin();
    if (!Array.isArray(updates) || updates.length === 0) {
      return { success: true, updatedCount: 0 };
    }

    const validUpdates = updates.filter((u) => u && typeof u.id === 'string' && u.id.trim().length > 0);
    await prisma.$transaction(async (tx) => {
      for (const item of validUpdates) {
        const normalized = normalizeCauseOfDeath(item.causeOfDeath);
        await tx.$executeRaw`
          UPDATE deceased_records
          SET "causeOfDeath" = ${normalized}, "updatedAt" = NOW()
          WHERE id = ${item.id.trim()}
        `;
      }
    });

    revalidatePath('/admin/analytics');
    revalidatePath('/admin/deceased-information');
    revalidatePath('/admin/cemetery-overview');
    return { success: true, updatedCount: validUpdates.length };
  } catch (error: any) {
    console.error('Error bulk updating causes of death:', error);
    return { success: false, error: error?.message || 'Failed to save cause of death updates.' };
  }
}
