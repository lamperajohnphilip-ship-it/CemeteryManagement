'use client';

import { useState, useEffect, useMemo } from 'react';
import styles from './page.module.css';
import {
  getAdminClientCache,
  invalidateAdminClientCache,
  setAdminClientCache,
} from '../../../../lib/admin-client-cache';

interface Feedback {
  id: number;
  user_id: string;
  rating: number;
  comment: string;
  date: string;
}

type SortOption = 'newest' | 'oldest' | 'highest' | 'lowest';

function getSentimentMeta(rating: number): {
  label: string;
  toneClass: string;
  badgeClass: string;
} {
  if (rating >= 5) {
    return { label: 'Excellent', toneClass: '', badgeClass: styles.badgeHigh ?? '' };
  }
  if (rating === 4) {
    return { label: 'Good', toneClass: '', badgeClass: styles.badgeHigh ?? '' };
  }
  if (rating === 3) {
    return { label: 'Average', toneClass: styles.cardToneMid ?? '', badgeClass: styles.badgeMid ?? '' };
  }
  if (rating === 2) {
    return { label: 'Fair', toneClass: styles.cardToneLow ?? '', badgeClass: styles.badgeLow ?? '' };
  }
  return { label: 'Needs Attention', toneClass: styles.cardToneLow ?? '', badgeClass: styles.badgeLow ?? '' };
}

function getInitials(name: string): string {
  const clean = (name || 'Citizen').trim();
  const parts = clean.split(/[\s_@.-]+/).filter(Boolean);
  const first = parts[0];
  const second = parts[1];
  if (first && second) {
    return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase() || 'CZ';
}

function formatRelativeDate(dateStr: string): string {
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return '';
  const diffMs = Date.now() - parsed.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  if (diffDays < 30) {
    const weeks = Math.floor(diffDays / 7);
    return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`;
  }
  const months = Math.floor(diffDays / 30);
  if (months < 12) return `${months} ${months === 1 ? 'month' : 'months'} ago`;
  const years = Math.floor(months / 12);
  return `${years} ${years === 1 ? 'year' : 'years'} ago`;
}

function formatFullDate(dateStr: string): string {
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function FeedbackPage() {
  const cachedFeedback = getAdminClientCache<Feedback[]>('feedback:list', 120_000);
  const [feedbackList, setFeedbackList] = useState<Feedback[]>(cachedFeedback?.data ?? []);
  const [loading, setLoading] = useState(!cachedFeedback);
  const [toast, setToast] = useState<{ message: string; isError?: boolean } | null>(null);
  const [ratingFilter, setRatingFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<Feedback | null>(null);
  const [selectedFeedback, setSelectedFeedback] = useState<Feedback | null>(null);

  const loadFeedback = async (force = false) => {
    const cached = !force ? getAdminClientCache<Feedback[]>('feedback:list', 120_000) : null;
    if (cached && !cached.isStale) {
      setFeedbackList(cached.data);
      setLoading(false);
      return;
    }

    if (force) {
      invalidateAdminClientCache('feedback:list');
    }
    setLoading(true);
    try {
      const res = await fetch('/api/feedback', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data.success && Array.isArray(data.feedback)) {
        const sorted: Feedback[] = [...data.feedback].sort(
          (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
        );
        setFeedbackList(sorted);
        setAdminClientCache('feedback:list', sorted);
        setToast(null);
      } else {
        setToast({
          message: data.error || 'Failed to load user feedback from database.',
          isError: true,
        });
      }
    } catch (e) {
      console.error('Failed to load feedback from server API:', e);
      setToast({ message: 'Unable to connect to feedback service.', isError: true });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFeedback();
  }, []);

  const ratingStats = useMemo(() => {
    const counts: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    let sum = 0;
    for (const item of feedbackList) {
      const r = Math.min(5, Math.max(1, Math.round(Number(item.rating) || 0)));
      counts[r] = (counts[r] || 0) + 1;
      sum += r;
    }
    const total = feedbackList.length;
    const avg = total > 0 ? sum / total : 0;
    return { counts, total, avg };
  }, [feedbackList]);

  const filteredFeedback = useMemo(() => {
    const base = feedbackList.filter((f) => {
      if (ratingFilter !== 'all' && Number(f.rating) !== Number(ratingFilter)) return false;
      return true;
    });

    return [...base].sort((a, b) => {
      if (sortBy === 'oldest') {
        return new Date(a.date).getTime() - new Date(b.date).getTime();
      }
      if (sortBy === 'highest') {
        return (
          Number(b.rating) - Number(a.rating) ||
          new Date(b.date).getTime() - new Date(a.date).getTime()
        );
      }
      if (sortBy === 'lowest') {
        return (
          Number(a.rating) - Number(b.rating) ||
          new Date(b.date).getTime() - new Date(a.date).getTime()
        );
      }
      return new Date(b.date).getTime() - new Date(a.date).getTime();
    });
  }, [feedbackList, ratingFilter, sortBy]);

  const executeDelete = async () => {
    if (!confirmDeleteItem || deletingId !== null) return;
    const targetId = confirmDeleteItem.id;

    setDeletingId(targetId);
    try {
      const res = await fetch(`/api/feedback?id=${targetId}`, {
        method: 'DELETE',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.success) {
        setToast({
          message: body?.error || 'Failed to delete feedback on server.',
          isError: true,
        });
        return;
      }
      const updated = feedbackList.filter((f) => f.id !== targetId);
      setFeedbackList(updated);
      setAdminClientCache('feedback:list', updated);
      setConfirmDeleteItem(null);
      if (selectedFeedback?.id === targetId) {
        setSelectedFeedback(null);
      }
      setToast({ message: 'Feedback entry removed.' });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('eternalrest:notifications-refresh'));
      }
    } catch (e) {
      console.error('Failed to delete feedback on server:', e);
      setToast({
        message: 'Network error while deleting feedback. Please try again.',
        isError: true,
      });
    } finally {
      setDeletingId(null);
    }
  };

  const renderStars = (rating: number, size = 15) => {
    const filled = Math.round(rating);
    return Array.from({ length: 5 }).map((_, i) => (
      <svg
        key={i}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill={i < filled ? '#C59B5F' : 'none'}
        stroke={i < filled ? '#C59B5F' : '#CBD5E1'}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
      </svg>
    ));
  };

  const toggleRatingFilter = (star: number) => {
    const key = String(star);
    setRatingFilter((prev) => (prev === key ? 'all' : key));
  };

  return (
    <div className={styles.pageWrap}>
      {/* Page Header */}
      <div className={styles.headerRow}>
        <div className={styles.titleBlock}>
          <h3>User Feedback</h3>
        </div>
        <div className={styles.headerActions}>
          <select
            aria-label="Sort feedback"
            className={styles.sortSelect}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="highest">Highest Rated</option>
            <option value="lowest">Lowest Rated</option>
          </select>
          <button
            type="button"
            className={styles.refreshBtn}
            onClick={() => loadFeedback(true)}
            disabled={loading}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={loading ? styles.spinIcon : undefined}
            >
              <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
              <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
              <path d="M16 16h5v5" />
            </svg>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Feedback Toast / Error */}
      {toast && (
        <div className={`${styles.toastBanner} ${toast.isError ? styles.toastError : ''}`}>
          <span>{toast.message}</span>
          <button type="button" className={styles.toastDismiss} onClick={() => setToast(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Interactive Rating Breakdown Panel */}
      {feedbackList.length > 0 && (
        <div className={styles.overviewPanel}>
          <div className={styles.scoreBox}>
            <div className={styles.scoreNumber}>{ratingStats.avg.toFixed(1)}</div>
            <div className={styles.scoreStars}>{renderStars(ratingStats.avg, 17)}</div>
            <div className={styles.scoreCaption}>
              {ratingStats.total} {ratingStats.total === 1 ? 'Review' : 'Reviews'}
            </div>
          </div>

          <div className={styles.distributionList}>
            {[5, 4, 3, 2, 1].map((star) => {
              const count = ratingStats.counts[star] || 0;
              const pct = ratingStats.total > 0 ? Math.round((count / ratingStats.total) * 100) : 0;
              const isActive = ratingFilter === String(star);
              const fillClass =
                star >= 4 ? styles.distFillHigh : star === 3 ? styles.distFillMid : styles.distFillLow;

              return (
                <button
                  key={star}
                  type="button"
                  className={`${styles.distRow} ${isActive ? styles.distRowActive : ''}`}
                  onClick={() => toggleRatingFilter(star)}
                  title={`Filter by ${star}-star feedback`}
                >
                  <span className={styles.distLabel}>
                    {star}
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="#C59B5F"
                      stroke="#C59B5F"
                      strokeWidth="1.5"
                    >
                      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                    </svg>
                  </span>
                  <div className={styles.distTrack}>
                    <div className={`${styles.distFill} ${fillClass}`} style={{ width: `${pct}%` }} />
                  </div>
                  <span className={styles.distCount}>{count}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Star Filter Pills */}
      <div className={styles.filterBar}>
        <div className={styles.filterPills}>
          <button
            type="button"
            className={`${styles.filterPill} ${ratingFilter === 'all' ? styles.filterPillActive : ''}`}
            onClick={() => setRatingFilter('all')}
          >
            All Ratings
            <span className={styles.pillCount}>{ratingStats.total}</span>
          </button>
          {[5, 4, 3, 2, 1].map((star) => (
            <button
              key={star}
              type="button"
              className={`${styles.filterPill} ${
                ratingFilter === String(star) ? styles.filterPillActive : ''
              }`}
              onClick={() => toggleRatingFilter(star)}
            >
              {star} ★
              <span className={styles.pillCount}>{ratingStats.counts[star] || 0}</span>
            </button>
          ))}
        </div>
        <span className={styles.resultMeta}>
          {filteredFeedback.length} {filteredFeedback.length === 1 ? 'entry' : 'entries'}
        </span>
      </div>

      {/* Feedback Content */}
      {loading && feedbackList.length === 0 ? (
        <div className={styles.statePanel}>
          <p className={styles.stateTitle}>Loading Feedback</p>
          <p className={styles.stateText}>Retrieving citizen ratings and comments…</p>
        </div>
      ) : filteredFeedback.length === 0 ? (
        <div className={styles.statePanel}>
          <svg
            width="36"
            height="36"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            opacity="0.35"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <p className={styles.stateTitle}>
            {feedbackList.length === 0 ? 'No Feedback Yet' : 'No Matching Feedback'}
          </p>
          <p className={styles.stateText}>
            {feedbackList.length === 0
              ? 'Citizen reviews submitted from the public portal will appear here.'
              : `No ${ratingFilter}-star feedback entries found.`}
          </p>
          {ratingFilter !== 'all' && (
            <button
              type="button"
              className={styles.resetFilterBtn}
              onClick={() => setRatingFilter('all')}
            >
              Show All Ratings
            </button>
          )}
        </div>
      ) : (
        <div className={styles.cardsGrid}>
          {filteredFeedback.map((feedback) => {
            const sentiment = getSentimentMeta(feedback.rating);
            const author = feedback.user_id || 'Citizen';
            const commentText = (feedback.comment || '').trim();
            const isLong = commentText.length > 220;
            const previewText = isLong ? `${commentText.slice(0, 220).trimEnd()}…` : commentText;

            return (
              <article
                key={feedback.id}
                className={`${styles.feedbackCard} ${sentiment.toneClass}`}
              >
                <div className={styles.cardHeader}>
                  <div className={styles.authorGroup}>
                    <div className={styles.avatar} aria-hidden="true">
                      {getInitials(author)}
                    </div>
                    <div className={styles.authorMeta}>
                      <div className={styles.authorName}>{author}</div>
                      <div className={styles.dateRow}>
                        <span>{formatFullDate(feedback.date)}</span>
                        <span>·</span>
                        <span>{formatRelativeDate(feedback.date)}</span>
                      </div>
                    </div>
                  </div>

                  <div className={styles.ratingCluster}>
                    <div className={styles.starRow} aria-label={`${feedback.rating} out of 5 stars`}>
                      {renderStars(feedback.rating, 14)}
                    </div>
                    <span className={`${styles.sentimentBadge} ${sentiment.badgeClass}`}>
                      {sentiment.label}
                    </span>
                  </div>
                </div>

                <div className={styles.commentBox}>
                  <span className={styles.quoteMark} aria-hidden="true">
                    “
                  </span>
                  {previewText ? (
                    <p className={styles.commentText}>{previewText}</p>
                  ) : (
                    <p className={styles.commentEmpty}>No written comment provided.</p>
                  )}
                </div>

                <div className={styles.cardFooter}>
                  <span className={styles.ratingFraction}>{feedback.rating}.0 / 5.0</span>
                  <div className={styles.cardActions}>
                    {isLong && (
                      <button
                        type="button"
                        className={styles.viewBtn}
                        onClick={() => setSelectedFeedback(feedback)}
                      >
                        Read Full
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.deleteBtn}
                      disabled={deletingId === feedback.id}
                      onClick={() => setConfirmDeleteItem(feedback)}
                      title="Delete feedback"
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                      Delete
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Full Feedback Reader Modal */}
      {selectedFeedback && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedFeedback(null)}
        >
          <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div className={styles.authorGroup}>
                <div className={styles.avatar} aria-hidden="true">
                  {getInitials(selectedFeedback.user_id || 'Citizen')}
                </div>
                <div>
                  <h4 className={styles.modalTitle}>{selectedFeedback.user_id || 'Citizen'}</h4>
                  <div className={styles.dateRow}>
                    <span>{formatFullDate(selectedFeedback.date)}</span>
                    <span>·</span>
                    <span>{formatRelativeDate(selectedFeedback.date)}</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setSelectedFeedback(null)}
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <div className={styles.starRow}>
              {renderStars(selectedFeedback.rating, 18)}
              <span
                className={`${styles.sentimentBadge} ${
                  getSentimentMeta(selectedFeedback.rating).badgeClass
                }`}
                style={{ marginLeft: '8px' }}
              >
                {getSentimentMeta(selectedFeedback.rating).label} · {selectedFeedback.rating}.0/5
              </span>
            </div>

            <div className={styles.commentBox}>
              <p className={styles.commentText}>
                {selectedFeedback.comment?.trim() || 'No written comment provided.'}
              </p>
            </div>

            <div className={styles.modalFooter}>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setSelectedFeedback(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteItem && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          onClick={() => (deletingId === null ? setConfirmDeleteItem(null) : undefined)}
        >
          <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h4 className={styles.modalTitle}>Delete Feedback</h4>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setConfirmDeleteItem(null)}
                disabled={deletingId !== null}
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <p className={styles.stateText}>
              Permanently remove this {confirmDeleteItem.rating}-star feedback submitted by{' '}
              <strong>{confirmDeleteItem.user_id || 'Citizen'}</strong>? This action cannot be
              undone.
            </p>

            <div className={styles.modalFooter}>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setConfirmDeleteItem(null)}
                disabled={deletingId !== null}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.btnDanger}
                onClick={executeDelete}
                disabled={deletingId !== null}
              >
                {deletingId !== null ? 'Deleting…' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
