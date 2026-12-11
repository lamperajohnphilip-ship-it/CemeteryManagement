'use server';

import fs from 'fs';
import path from 'path';
import { prisma } from '../../lib/prisma';
import { getOrSetServerCache, invalidateServerCache } from '../../lib/server-cache';

export interface FeedbackEntry {
  id: number;
  user_id: string;
  rating: number;
  comment: string;
  date: string;
}

const feedbackFilePath = path.join(process.cwd(), 'data', 'feedback.json');

function readJsonFeedback(): FeedbackEntry[] {
  try {
    if (!fs.existsSync(feedbackFilePath)) return [];
    const raw = fs.readFileSync(feedbackFilePath, 'utf8');
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({
        id: Number(item.id) || Date.now(),
        user_id: String(item.user_id || item.user_name || 'Citizen'),
        rating: Math.max(1, Math.min(5, Number(item.rating) || 5)),
        comment: String(item.comment || ''),
        date: item.date ? String(item.date) : new Date().toISOString(),
      }));
  } catch {
    return [];
  }
}

function writeJsonFeedback(list: FeedbackEntry[]) {
  try {
    const dir = path.dirname(feedbackFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(feedbackFilePath, JSON.stringify(list, null, 2), 'utf8');
  } catch {
    // Ignore on read-only serverless filesystems; PostgreSQL holds the primary copy
  }
}

export async function getFeedback(): Promise<{
  success: boolean;
  feedback: FeedbackEntry[];
  error?: string;
}> {
  try {
    const merged = await getOrSetServerCache(
      'feedback:merged',
      25_000,
      ['feedback'],
      async () => {
        const [dbRows, jsonRows] = await Promise.all([
          prisma.feedback
            .findMany({
              orderBy: { created_at: 'desc' },
              take: 100,
            })
            .catch(() => []),
          Promise.resolve(readJsonFeedback()),
        ]);

        const mappedDb: FeedbackEntry[] = dbRows.map((row) => ({
          id: row.id,
          user_id: row.user_name || 'Citizen',
          rating: Math.max(1, Math.min(5, Number(row.rating) || 5)),
          comment: row.comment || '',
          date: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
        }));

        // Merge DB rows and legacy JSON rows cleanly without duplicates
        const seenKeys = new Set<string>();
        const deduped: FeedbackEntry[] = [];

        for (const item of [...mappedDb, ...jsonRows]) {
          const dedupeKey = `${item.user_id.trim().toLowerCase()}|${item.rating}|${item.comment.trim().toLowerCase()}`;
          if (seenKeys.has(dedupeKey)) continue;
          seenKeys.add(dedupeKey);
          deduped.push(item);
        }

        deduped.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        return deduped;
      }
    );

    return { success: true, feedback: merged };
  } catch (error: any) {
    console.error('Failed to get feedback:', error);
    return { success: false, error: error?.message || 'Failed to get feedback', feedback: [] };
  }
}

export async function saveFeedback(feedbackItem: {
  id?: number;
  user_id: string;
  rating: number;
  comment: string;
  date?: string;
}) {
  try {
    const cleanUser = (feedbackItem.user_id || 'Citizen').trim().slice(0, 100) || 'Citizen';
    const cleanRating = Math.max(1, Math.min(5, Math.round(Number(feedbackItem.rating) || 5)));
    const cleanComment = (feedbackItem.comment || '').trim();
    const createdAt = feedbackItem.date ? new Date(feedbackItem.date) : new Date();

    let savedEntry: FeedbackEntry = {
      id: feedbackItem.id || Date.now(),
      user_id: cleanUser,
      rating: cleanRating,
      comment: cleanComment,
      date: createdAt.toISOString(),
    };

    // Persist to PostgreSQL so feedback survives deployments and triggers live Admin notifications
    try {
      const dbCreated = await prisma.feedback.create({
        data: {
          user_name: cleanUser,
          rating: cleanRating,
          comment: cleanComment || null,
          created_at: createdAt,
        },
      });
      savedEntry = {
        id: dbCreated.id,
        user_id: dbCreated.user_name,
        rating: dbCreated.rating,
        comment: dbCreated.comment || '',
        date: dbCreated.created_at
          ? new Date(dbCreated.created_at).toISOString()
          : createdAt.toISOString(),
      };
    } catch (dbErr) {
      console.warn('Could not persist feedback to PostgreSQL, falling back to JSON:', dbErr);
    }

    // Mirror to local JSON file for backwards compatibility
    const existingJson = readJsonFeedback();
    existingJson.unshift(savedEntry);
    writeJsonFeedback(existingJson);

    invalidateServerCache('feedback', 'notifications');
    return { success: true, feedback: savedEntry };
  } catch (error: any) {
    console.error('Failed to save feedback:', error);
    return { success: false, error: error?.message || 'Failed to save feedback' };
  }
}

export async function deleteFeedback(id: number) {
  try {
    if (Number.isFinite(id) && id <= 2147483647) {
      await prisma.feedback.deleteMany({ where: { id } }).catch(() => {});
    }

    const existingJson = readJsonFeedback();
    const filtered = existingJson.filter((item) => item.id !== id);
    if (filtered.length !== existingJson.length) {
      writeJsonFeedback(filtered);
    }

    invalidateServerCache('feedback', 'notifications');

    return { success: true };
  } catch (error: any) {
    console.error('Failed to delete feedback:', error);
    return { success: false, error: error?.message || 'Failed to delete feedback' };
  }
}
