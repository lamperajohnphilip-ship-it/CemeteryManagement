'use server';

import { prisma } from '../../lib/prisma';
import { getOrSetServerCache, invalidateServerCache } from '../../lib/server-cache';
import { requireAdmin } from '../../lib/auth';

export interface FeedbackEntry {
  id: number;
  user_id: string;
  rating: number;
  comment: string;
  date: string;
}

export async function getFeedback(options?: { bypassCache?: boolean }): Promise<{
  success: boolean;
  feedback: FeedbackEntry[];
  error?: string;
}> {
  try {
    if (options?.bypassCache) {
      invalidateServerCache('feedback');
    }

    const rows = await getOrSetServerCache(
      'feedback:db:list',
      25_000,
      ['feedback'],
      async () => {
        const dbRows = await prisma.feedback.findMany({
          orderBy: { created_at: 'desc' },
          take: 200,
        });

        return dbRows.map((row) => ({
          id: row.id,
          user_id: row.user_name || 'Citizen',
          rating: Math.max(1, Math.min(5, Number(row.rating) || 5)),
          comment: row.comment || '',
          date: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
        }));
      }
    );

    return { success: true, feedback: rows };
  } catch (error: unknown) {
    console.error('Failed to get feedback:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to load feedback from database.',
      feedback: [],
    };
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

    const dbCreated = await prisma.feedback.create({
      data: {
        user_name: cleanUser,
        rating: cleanRating,
        comment: cleanComment || null,
        created_at: Number.isNaN(createdAt.getTime()) ? new Date() : createdAt,
      },
    });

    const savedEntry: FeedbackEntry = {
      id: dbCreated.id,
      user_id: dbCreated.user_name,
      rating: dbCreated.rating,
      comment: dbCreated.comment || '',
      date: dbCreated.created_at
        ? new Date(dbCreated.created_at).toISOString()
        : new Date().toISOString(),
    };

    invalidateServerCache('feedback', 'notifications');
    return { success: true, feedback: savedEntry };
  } catch (error: unknown) {
    console.error('Failed to save feedback:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to save feedback to database.',
    };
  }
}

export async function deleteFeedback(id: number) {
  try {
    await requireAdmin();
    if (!Number.isInteger(id) || id <= 0 || id > 2147483647) {
      return { success: false, error: 'Invalid feedback record ID.' };
    }

    const result = await prisma.feedback.deleteMany({ where: { id } });
    if (result.count === 0) {
      return { success: false, error: 'Feedback record not found in database.' };
    }

    invalidateServerCache('feedback', 'notifications');
    return { success: true };
  } catch (error: unknown) {
    console.error('Failed to delete feedback:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to delete feedback.',
    };
  }
}
