'use server';

import fs from 'fs';
import path from 'path';
import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { getOrSetServerCache, invalidateServerCache } from '../../lib/server-cache';
import { getCurrentAdmin, requireAdmin } from '../../lib/auth';
import { getManilaToday } from '../../lib/due-date-monitor';

// Helper to seed from legacy JSON if DB is empty
async function seedFromLegacy() {
  const dataFilePath = path.join(process.cwd(), 'data', 'announcements.json');
  if (fs.existsSync(dataFilePath)) {
    const raw = fs.readFileSync(dataFilePath, 'utf8');
    try {
      const list = JSON.parse(raw);
      for (const ann of list) {
        await prisma.announcement.create({
          data: {
            title: ann.title,
            content: ann.content,
            category: ann.category,
            badge: ann.badge || null,
            visibility: ann.visibility,
            status: ann.status || 'active',
            date: new Date(ann.date || Date.now()),
            validFrom: ann.validFrom || null,
            validUntil: ann.validUntil || null,
            views: ann.views || 0,
          }
        });
      }
      // Rename file to prevent re-seeding
      fs.renameSync(dataFilePath, dataFilePath + '.migrated');
      console.log('Migrated legacy announcements to PostgreSQL');
    } catch (e) {
      console.error('Error seeding legacy announcements:', e);
    }
  }
}

export async function getAnnouncements(incrementViews = false, options?: { publicOnly?: boolean }) {
  try {
    const adminSession = await getCurrentAdmin();
    const isPublicRequest = Boolean(options?.publicOnly) || Boolean(incrementViews) || !adminSession;
    const todayManilaIso = getManilaToday().iso;

    const formatted = await getOrSetServerCache(
      'announcements:all',
      30_000,
      ['announcements'],
      async () => {
        let records = await prisma.announcement.findMany({
          orderBy: { date: 'desc' }
        });

        if (records.length === 0) {
          await seedFromLegacy();
          records = await prisma.announcement.findMany({
            orderBy: { date: 'desc' }
          });
        }

        return records.map(record => ({
          id: record.id,
          title: record.title,
          content: record.content,
          category: record.category,
          badge: record.badge,
          visibility: record.visibility,
          status: record.status,
          date: record.date.toISOString(),
          validFrom: record.validFrom,
          validUntil: record.validUntil,
          views: record.views,
        }));
      }
    );

    const visibleAnnouncements = !isPublicRequest
      ? formatted
      : formatted.filter((a) => {
          const isActive = (a.status || '').toLowerCase() === 'active';
          const vis = (a.visibility || '').toLowerCase();
          const isPublic = vis === 'public' || vis.startsWith('public');
          if (!isActive || !isPublic) return false;
          // Enforce validFrom / validUntil schedule window in Asia/Manila
          const fromIso = a.validFrom ? String(a.validFrom).slice(0, 10) : '';
          const untilIso = a.validUntil ? String(a.validUntil).slice(0, 10) : '';
          if (fromIso && /^\d{4}-\d{2}-\d{2}$/.test(fromIso) && todayManilaIso < fromIso) {
            return false;
          }
          if (untilIso && /^\d{4}-\d{2}-\d{2}$/.test(untilIso) && todayManilaIso > untilIso) {
            return false;
          }
          return true;
        });

    if (incrementViews && visibleAnnouncements.length > 0) {
      const ids = visibleAnnouncements.map((a) => a.id);
      void prisma.announcement
        .updateMany({
          where: { id: { in: ids } },
          data: { views: { increment: 1 } },
        })
        .catch(() => {});
    }

    return { success: true, announcements: visibleAnnouncements };
  } catch (error: any) {
    console.error('Failed to get announcements from DB:', error);
    return { success: false, error: error.message, announcements: [] };
  }
}

export async function saveAnnouncement(ann: any) {
  try {
    await requireAdmin();

    if (!ann || typeof ann !== 'object' || !String(ann.title || '').trim() || !String(ann.content || '').trim()) {
      return { success: false, error: 'Title and content are required.' };
    }
    // Only treat as an update when a valid positive integer id is provided.
    // Reject anything that looks like a Date.now() timestamp (> 9_999_999).
    const rawId = ann.id !== undefined && ann.id !== null ? parseInt(ann.id.toString(), 10) : null;
    let recordId: number | null =
      rawId && !isNaN(rawId) && rawId > 0 && rawId < 9_000_000 ? rawId : null;

    if (recordId) {
      // Use findFirst – safe for any field; id is @id so it's inherently unique.
      const exists = await prisma.announcement.findFirst({ where: { id: recordId } });
      if (!exists) recordId = null;
    }

    if (recordId) {
      await prisma.announcement.update({
        where: { id: recordId },
        data: {
          title: ann.title,
          content: ann.content,
          category: ann.category,
          badge: ann.badge || ann.category?.toUpperCase() || 'ANNOUNCEMENT',
          visibility: ann.visibility || 'Public',
          status: ann.status || 'active',
          validFrom: ann.validFrom || null,
          validUntil: ann.validUntil || null,
        }
      });
    } else {
      await prisma.announcement.create({
        data: {
          title: ann.title,
          content: ann.content,
          category: ann.category,
          badge: ann.badge || ann.category?.toUpperCase() || 'ANNOUNCEMENT',
          visibility: ann.visibility || 'Public',
          status: ann.status || 'active',
          date: new Date(),
          validFrom: ann.validFrom || new Date().toISOString().split('T')[0],
          validUntil: ann.validUntil || null,
          views: 0
        }
      });
    }

    invalidateServerCache('announcements');
    revalidatePath('/admin/announcements');
    revalidatePath('/announcements');
    return { success: true };
  } catch (error: any) {
    // Log the full error server-side only; never expose stack traces to the client.
    console.error('Failed to save announcement:', error);
    if (error?.message?.startsWith('Unauthorized') || error?.message?.startsWith('Forbidden')) {
      return { success: false, error: error.message };
    }
    return { success: false, error: 'Failed to save announcement. Please try again.' };
  }
}

export async function deleteAnnouncement(id: number) {
  try {
    await requireAdmin();
    await prisma.announcement.delete({ where: { id } });
    invalidateServerCache('announcements');
    revalidatePath('/admin/announcements');
    revalidatePath('/announcements');
    return { success: true };
  } catch (error: any) {
    console.error('Failed to delete announcement:', error);
    return { success: false, error: error.message };
  }
}

export async function toggleAnnouncementStatus(id: number) {
  try {
    await requireAdmin();
    const ann = await prisma.announcement.findFirst({ where: { id } });
    if (!ann) throw new Error("Announcement not found");
    await prisma.announcement.update({
      where: { id },
      data: { status: ann.status === 'active' ? 'archived' : 'active' }
    });
    invalidateServerCache('announcements');
    revalidatePath('/admin/announcements');
    revalidatePath('/announcements');
    return { success: true };
  } catch (error: any) {
    console.error('Failed to toggle status:', error);
    if (error?.message?.startsWith('Unauthorized') || error?.message?.startsWith('Forbidden')) {
      return { success: false, error: error.message };
    }
    return { success: false, error: 'Failed to update announcement status. Please try again.' };
  }
}
