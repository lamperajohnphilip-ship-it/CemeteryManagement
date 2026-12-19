'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import styles from './AdminNotificationBell.module.css';
import {
  BellNotifIcon,
  DeceasedIcon,
  FeedbackIcon,
  InquiriesIcon,
  PaymentsIcon,
  SettingsIcon,
  SmsIcon,
} from './AdminIcons';
import type {
  AdminNotificationCategory,
  AdminNotificationItem,
} from '../app/api/admin/notifications/route';
import {
  markDueNotificationRead,
  markAllDueNotificationsRead,
} from '../app/actions/due-notifications';

interface AdminNotificationBellProps {
  adminEmail?: string;
}

function formatRelativeTime(iso: string): string {
  try {
    const diffMs = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(diffMs) || diffMs < 60_000) return 'Just now';
    const mins = Math.floor(diffMs / 60_000);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function getStorageKey(adminEmail?: string): string {
  const safe = (adminEmail || 'default').toLowerCase().replace(/[^a-z0-9@._-]/g, '');
  return `eternalrest_admin_read_notifs_v1:${safe}`;
}

function getSoundStorageKey(adminEmail?: string): string {
  const safe = (adminEmail || 'default').toLowerCase().replace(/[^a-z0-9@._-]/g, '');
  return `eternalrest_admin_notif_sound_v1:${safe}`;
}

/**
 * Plays a gentle, refined two-tone notification chime using the Web Audio API.
 * Requires no external MP3 files and works cleanly in both local and deployed builds.
 */
function playNotificationChime(ctxRef: React.MutableRefObject<AudioContext | null>) {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!ctxRef.current) {
      ctxRef.current = new AudioCtx();
    }
    const ctx = ctxRef.current;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (ctx.state !== 'running') return;

    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number, peakGain: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);

      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    // Warm two-note chime (A5 -> E6)
    playTone(880, 0, 0.24, 0.14);
    playTone(1318.5, 0.13, 0.36, 0.12);
  } catch {
    // Ignore audio errors if blocked by browser policy
  }
}

function AdminNotificationBellInner({ adminEmail }: AdminNotificationBellProps) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<AdminNotificationItem[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [ringing, setRinging] = useState(false);
  const [incomingToast, setIncomingToast] = useState<AdminNotificationItem | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const hasLoadedOnceRef = useRef(false);
  const readIdsRef = useRef<Set<string>>(new Set());
  const soundEnabledRef = useRef(true);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ringTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFetchAtRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);

  useEffect(() => {
    readIdsRef.current = readIds;
  }, [readIds]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  // Unlock browser Web AudioContext on the admin's first user gesture so background alerts can chime
  useEffect(() => {
    const unlockAudio = () => {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        if (!audioCtxRef.current) {
          audioCtxRef.current = new AudioCtx();
        }
        if (audioCtxRef.current.state === 'suspended') {
          audioCtxRef.current.resume().catch(() => {});
        }
      } catch {
        // Ignore
      }
    };
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, []);

  // Load persisted read IDs and sound preference for this admin
  useEffect(() => {
    try {
      const raw = localStorage.getItem(getStorageKey(adminEmail));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const loaded = new Set(parsed.filter((x): x is string => typeof x === 'string'));
          setReadIds(loaded);
          readIdsRef.current = loaded;
        }
      }
      const savedSound = localStorage.getItem(getSoundStorageKey(adminEmail));
      if (savedSound === 'false') {
        setSoundEnabled(false);
        soundEnabledRef.current = false;
      } else {
        setSoundEnabled(true);
        soundEnabledRef.current = true;
      }
    } catch {
      // Ignore storage errors
    }
  }, [adminEmail]);

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    soundEnabledRef.current = next;
    try {
      localStorage.setItem(getSoundStorageKey(adminEmail), String(next));
    } catch {
      // Ignore storage errors
    }
    if (next) {
      playNotificationChime(audioCtxRef);
    }
  };

  const persistReadIds = useCallback(
    (next: Set<string>) => {
      try {
        const arr = Array.from(next).slice(-250);
        localStorage.setItem(getStorageKey(adminEmail), JSON.stringify(arr));
      } catch {
        // Ignore storage errors
      }
    },
    [adminEmail]
  );

  const fetchNotifications = useCallback(async (silent = false, force = false) => {
    const now = Date.now();
    if (inFlightRef.current) return;
    if (!force && silent && now - lastFetchAtRef.current < 10_000) return;

    inFlightRef.current = true;
    lastFetchAtRef.current = now;
    if (!silent) setLoading(true);
    try {
      const res = await fetch(
        force ? '/api/admin/notifications?refresh=1' : '/api/admin/notifications',
        { cache: 'no-store' }
      );
      const data = await res.json();
      if (res.ok && data.success) {
        const items: AdminNotificationItem[] = Array.isArray(data.notifications)
          ? data.notifications
          : [];

        if (!hasLoadedOnceRef.current) {
          // Baseline load: record existing notification IDs so initial page open does not chime
          items.forEach((item) => seenIdsRef.current.add(item.id));
          hasLoadedOnceRef.current = true;
        } else {
          // Detect newly arrived unread notifications
          const newlyArrived = items.filter(
            (item) => !seenIdsRef.current.has(item.id) && !readIdsRef.current.has(item.id)
          );
          items.forEach((item) => seenIdsRef.current.add(item.id));

          if (newlyArrived.length > 0) {
            if (soundEnabledRef.current) {
              playNotificationChime(audioCtxRef);
            }
            setRinging(true);
            if (ringTimerRef.current) clearTimeout(ringTimerRef.current);
            ringTimerRef.current = setTimeout(() => setRinging(false), 1200);

            const newest = newlyArrived[0];
            if (newest) {
              setIncomingToast(newest);
              if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
              toastTimerRef.current = setTimeout(() => setIncomingToast(null), 6000);
            }
          }
        }

        setNotifications(items);
        // Synchronize persisted server read state for 7-day due date notifications
        const persistedRead = items
          .filter((item) => item.isPersistedDueNotification && item.persistedIsRead)
          .map((item) => item.id);
        if (persistedRead.length > 0) {
          setReadIds((prev) => {
            let changed = false;
            const next = new Set(prev);
            for (const id of persistedRead) {
              if (!next.has(id)) {
                next.add(id);
                changed = true;
              }
            }
            if (changed) {
              persistReadIds(next);
              return next;
            }
            return prev;
          });
        }
        setError(null);
      } else {
        setError(data.error || 'Could not load notifications.');
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to reach notification service.');
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [persistReadIds]);

  // Single deferred initial load + visibility-aware 45s polling + focus cooldown + cross-tab & mutation events
  useEffect(() => {
    const initialTimer = setTimeout(() => {
      fetchNotifications(false, true);
    }, 350);

    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchNotifications(true, false);
    }, 45_000);

    const onFocus = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchNotifications(true, false);
    };
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        fetchNotifications(true, false);
      }
    };
    const onRefreshEvent = () => {
      fetchNotifications(true, true);
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('eternalrest:notifications-refresh', onRefreshEvent);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('eternalrest:notifications-refresh', onRefreshEvent);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (ringTimerRef.current) clearTimeout(ringTimerRef.current);
    };
  }, [fetchNotifications]);

  // Close on outside click or Escape key
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !readIds.has(n.id)).length,
    [notifications, readIds]
  );

  const hasUrgentUnread = useMemo(
    () => notifications.some((n) => !readIds.has(n.id) && n.severity === 'urgent'),
    [notifications, readIds]
  );

  const groupedNotifications = useMemo(() => {
    const unread: AdminNotificationItem[] = [];
    const read: AdminNotificationItem[] = [];
    for (const item of notifications) {
      if (readIds.has(item.id)) read.push(item);
      else unread.push(item);
    }
    return { unread, read };
  }, [notifications, readIds]);

  const markAsRead = (id: string) => {
    setReadIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      persistReadIds(next);
      return next;
    });
    if (id.startsWith('dn_')) {
      void markDueNotificationRead(id).catch(() => {});
    }
  };

  const handleMarkAllRead = () => {
    const next = new Set(readIds);
    const hasDueNotifs = notifications.some((n) => n.id.startsWith('dn_'));
    notifications.forEach((n) => next.add(n.id));
    setReadIds(next);
    persistReadIds(next);
    if (hasDueNotifs) {
      void markAllDueNotificationsRead().catch(() => {});
    }
  };

  const handleSelectItem = (item: AdminNotificationItem) => {
    markAsRead(item.id);
    setOpen(false);
    router.push(item.href);
  };

  const renderCategoryIcon = (category: AdminNotificationCategory) => {
    switch (category) {
      case 'inquiry':
        return <InquiriesIcon size={16} />;
      case 'payment':
        return <PaymentsIcon size={16} />;
      case 'sms':
        return <SmsIcon size={16} />;
      case 'feedback':
        return <FeedbackIcon size={16} />;
      default:
        return <DeceasedIcon size={16} />;
    }
  };

  const renderNotificationCard = (item: AdminNotificationItem, isUnread: boolean) => (
    <button
      key={item.id}
      type="button"
      className={`${styles.notifItem} ${isUnread ? styles.notifItemUnread : ''}`}
      onClick={() => handleSelectItem(item)}
    >
      <span
        className={`${styles.catIcon} ${
          item.severity === 'urgent'
            ? styles.catUrgent
            : item.severity === 'warning'
              ? styles.catWarn
              : item.severity === 'success'
                ? styles.catSuccess
                : styles.catInfo
        }`}
      >
        {renderCategoryIcon(item.category)}
      </span>

      <div className={styles.notifBody}>
        <div className={styles.notifTopRow}>
          <span className={styles.notifTitle}>{item.title}</span>
          <span className={styles.notifTimeWrap}>
            <span className={styles.notifTime}>{formatRelativeTime(item.timestamp)}</span>
            {isUnread && <span className={styles.unreadDot} aria-label="Unread" />}
          </span>
        </div>

        <p className={styles.notifDesc}>{item.description}</p>

        <div className={styles.notifBottomRow}>
          {item.meta ? <span className={styles.metaBadge}>{item.meta}</span> : <span />}
          <span className={styles.notifAction}>{item.actionLabel} →</span>
        </div>
      </div>
    </button>
  );

  return (
    <div className={styles.bellWrapper} ref={containerRef}>
      <button
        type="button"
        className={`${styles.bellBtn} ${open ? styles.bellBtnActive : ''} ${
          ringing ? styles.bellBtnRinging : ''
        }`}
        onClick={() => {
          const next = !open;
          setOpen(next);
          setIncomingToast(null);
          if (next) fetchNotifications(true);
        }}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={
          unreadCount > 0
            ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}${soundEnabled ? ' · Sound ON' : ' · Muted'}`
            : `Notifications${soundEnabled ? ' · Sound ON' : ' · Muted'}`
        }
      >
        <span className={ringing ? styles.bellShake : ''}>
          <BellNotifIcon size={17} />
        </span>
        {unreadCount > 0 && (
          <span
            className={`${styles.unreadBadge} ${hasUrgentUnread ? styles.unreadBadgeUrgent : ''}`}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* Live Incoming Alert Toast (appears briefly when a new notification arrives while closed) */}
      {!open && incomingToast && (
        <div className={styles.incomingToast} role="status" aria-live="polite">
          <button
            type="button"
            className={styles.incomingToastMain}
            onClick={() => {
              setIncomingToast(null);
              handleSelectItem(incomingToast);
            }}
          >
            <span className={styles.incomingToastDot} aria-hidden="true" />
            <div className={styles.incomingToastText}>
              <span className={styles.incomingToastLabel}>NEW NOTIFICATION</span>
              <strong>{incomingToast.title}</strong>
              <p>{incomingToast.description}</p>
            </div>
          </button>
          <button
            type="button"
            className={styles.incomingToastClose}
            onClick={() => setIncomingToast(null)}
            aria-label="Dismiss notification alert"
          >
            ×
          </button>
        </div>
      )}

      {open && (
        <div className={styles.popover} role="dialog" aria-label="Administrator Notifications">
          {/* Top Header */}
          <div className={styles.popoverHeader}>
            <div className={styles.headerTitleGroup}>
              <h4 className={styles.popoverTitle}>Notifications</h4>
              <span
                className={`${styles.headerCountPill} ${
                  unreadCount > 0 ? styles.headerCountPillActive : ''
                }`}
              >
                {unreadCount > 0 ? `${unreadCount} new` : 'All read'}
              </span>
            </div>

            <div className={styles.headerActions}>
              {unreadCount > 0 && (
                <button
                  type="button"
                  className={styles.markAllBtn}
                  onClick={handleMarkAllRead}
                  title="Mark all notifications as read"
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M18 6 7 17l-5-5" />
                    <path d="m22 10-7.5 7.5L13 16" />
                  </svg>
                  Mark read
                </button>
              )}
              <button
                type="button"
                className={`${styles.iconActionBtn} ${
                  soundEnabled ? styles.soundBtnOn : styles.soundBtnOff
                }`}
                onClick={toggleSound}
                title={
                  soundEnabled
                    ? 'Alert sound is ON (click to mute)'
                    : 'Alert sound is muted (click to enable & preview)'
                }
                aria-label={soundEnabled ? 'Mute notification sound' : 'Enable notification sound'}
                aria-pressed={soundEnabled}
              >
                {soundEnabled ? (
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                  </svg>
                ) : (
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <line x1="23" y1="9" x2="17" y2="15" />
                    <line x1="17" y1="9" x2="23" y2="15" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                className={styles.iconActionBtn}
                onClick={() => fetchNotifications(false, true)}
                disabled={loading}
                title="Refresh notifications"
                aria-label="Refresh notifications"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={loading ? styles.spinIcon : ''}
                  aria-hidden="true"
                >
                  <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                  <polyline points="21 3 21 9 15 9" />
                </svg>
              </button>
            </div>
          </div>

          {/* Unified Merged Notification Feed (Unread vs Earlier) */}
          <div className={styles.listWrap}>
            {loading && notifications.length === 0 ? (
              <div className={styles.emptyBox}>
                <span className={styles.emptyTitle}>Loading notifications…</span>
              </div>
            ) : error ? (
              <div className={styles.errorBox}>
                <span>{error}</span>
                <button
                  type="button"
                  className={styles.retryBtn}
                  onClick={() => fetchNotifications(false, true)}
                >
                  Retry
                </button>
              </div>
            ) : notifications.length === 0 ? (
              <div className={styles.emptyBox}>
                <div className={styles.emptyIconWrap} aria-hidden="true">
                  <BellNotifIcon size={20} />
                </div>
                <strong className={styles.emptyTitle}>You’re all caught up</strong>
                <span className={styles.emptySub}>
                  New notifications will appear here automatically.
                </span>
              </div>
            ) : (
              <>
                {groupedNotifications.unread.length > 0 && (
                  <div className={styles.sectionGroup}>
                    <div className={styles.sectionLabel}>
                      <span>New · Needs Attention</span>
                      <span>{groupedNotifications.unread.length}</span>
                    </div>
                    {groupedNotifications.unread.map((item) =>
                      renderNotificationCard(item, true)
                    )}
                  </div>
                )}

                {groupedNotifications.read.length > 0 && (
                  <div className={styles.sectionGroup}>
                    <div className={styles.sectionLabel}>
                      <span>Earlier</span>
                      <span>{groupedNotifications.read.length}</span>
                    </div>
                    {groupedNotifications.read.map((item) =>
                      renderNotificationCard(item, false)
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Clean Footer */}
          <div className={styles.popoverFooter}>
            <Link
              href="/admin/inquiries"
              className={styles.footerPrimaryLink}
              onClick={() => setOpen(false)}
            >
              Review Inquiries →
            </Link>
            <Link
              href="/admin/settings"
              className={styles.footerSettingsLink}
              onClick={() => setOpen(false)}
            >
              <SettingsIcon size={13} />
              Preferences
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

const AdminNotificationBell = React.memo(AdminNotificationBellInner);
export default AdminNotificationBell;
