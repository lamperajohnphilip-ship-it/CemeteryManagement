'use client';

import { useState, useEffect, useMemo } from 'react';
import styles from './page.module.css';
import {
  getScheduleCalendarData,
  updateScheduleEntry,
  type CalendarEventItem,
} from '../../../actions/schedule';

type CalendarEvent = CalendarEventItem;

function normalizeSlot(raw: string | null | undefined): string {
  return (raw || '').replace(/[-–—]/g, '–').replace(/\s+/g, ' ').trim();
}

const TIME_SLOTS = [
  '8:00 AM – 9:00 AM',
  '9:00 AM – 10:00 AM',
  '10:00 AM – 11:00 AM',
  '11:00 AM – 12:00 PM',
  '1:00 PM – 2:00 PM',
  '2:00 PM – 3:00 PM',
  '3:00 PM – 4:00 PM',
  '4:00 PM – 5:00 PM',
];

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const STATUS_LABEL: Record<string, string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  approved: 'Accepted',
  confirmed: 'Accepted',
  completed: 'Completed',
  rejected: 'Rejected',
  inprogress: 'In Progress',
  'in progress': 'In Progress',
  cancelled: 'Cancelled',
};

export default function ScheduleCalendarPage() {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [detailModal, setDetailModal] = useState<{ open: boolean; event: CalendarEvent | null }>({ open: false, event: null });
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('');
  const [editStatus, setEditStatus] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editFeedback, setEditFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const openDetailModal = (evt: CalendarEvent) => {
    setEditDate(evt.date || '');
    setEditTime(normalizeSlot(evt.time));
    setEditStatus(STATUS_LABEL[evt.status] || evt.status || 'Pending');
    setEditRemarks(evt.remarks || '');
    setEditFeedback(null);
    setDetailModal({ open: true, event: evt });
  };

  const handleSaveScheduleEdit = async () => {
    if (!detailModal.event || savingEdit) return;
    setSavingEdit(true);
    setEditFeedback(null);
    try {
      const res = await updateScheduleEntry(detailModal.event.id, {
        burialDate: editDate || null,
        time: editTime || null,
        status: editStatus,
        remarks: editRemarks,
      });
      if (res.success) {
        setEditFeedback({ type: 'ok', msg: 'Schedule updated and saved to database.' });
        await loadData();
        setTimeout(() => {
          setDetailModal({ open: false, event: null });
          setEditFeedback(null);
        }, 700);
      } else {
        setEditFeedback({ type: 'err', msg: res.message || 'Could not update schedule.' });
      }
    } catch (e: any) {
      setEditFeedback({ type: 'err', msg: e?.message || 'Error saving schedule.' });
    } finally {
      setSavingEdit(false);
    }
  };

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const monthStr = `${year}-${String(month + 1).padStart(2, '0')}`;

  /* ── Load data ── */
  const loadData = async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await getScheduleCalendarData(monthStr);
      if (res.success && res.events) {
        setEvents(res.events);
      } else {
        setLoadError(res.message || 'Unable to load scheduled inquiries for this month.');
      }
    } catch (e: any) {
      setLoadError(e?.message || 'Unable to load schedule calendar data.');
    }
    setIsLoading(false);
  };

  useEffect(() => { loadData(); }, [monthStr]);

  /* ── Calendar grid ── */
  const calendarDays = useMemo(() => {
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const daysInPrevMonth = new Date(year, month, 0).getDate();

    const days: { date: string; dayNum: number; isCurrentMonth: boolean; isToday: boolean }[] = [];

    // Previous month fill
    for (let i = firstDay - 1; i >= 0; i--) {
      const d = daysInPrevMonth - i;
      const prevMonth = month === 0 ? 12 : month;
      const prevYear = month === 0 ? year - 1 : year;
      const dateStr = `${prevYear}-${String(prevMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      days.push({ date: dateStr, dayNum: d, isCurrentMonth: false, isToday: false });
    }

    // Current month
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      days.push({ date: dateStr, dayNum: d, isCurrentMonth: true, isToday: dateStr === todayStr });
    }

    // Next month fill
    const remaining = 42 - days.length;
    for (let d = 1; d <= remaining; d++) {
      const nextMonth = month === 11 ? 1 : month + 2;
      const nextYear = month === 11 ? year + 1 : year;
      const dateStr = `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      days.push({ date: dateStr, dayNum: d, isCurrentMonth: false, isToday: false });
    }

    return days;
  }, [year, month]);

  /* ── Events grouped by date (respecting status filter) ── */
  const eventsByDate = useMemo(() => {
    const map: Record<string, CalendarEvent[]> = {};
    events.forEach(evt => {
      if (!evt.date) return;
      if (statusFilter !== 'all') {
        const normStatus = (STATUS_LABEL[evt.status] || evt.status || '').toLowerCase();
        if (normStatus !== statusFilter) return;
      }
      if (!map[evt.date]) map[evt.date] = [];
      map[evt.date]!.push(evt);
    });
    return map;
  }, [events, statusFilter]);

  /* ── Navigation ── */
  const prevMonth = () => setCurrentDate(new Date(year, month - 1, 1));
  const nextMonth = () => setCurrentDate(new Date(year, month + 1, 1));
  const goToToday = () => { setCurrentDate(new Date()); setSelectedDay(null); };

  /* ── Event badge class ── */
  const getEventClass = (status: string) => {
    switch ((status || '').toLowerCase().trim()) {
      case 'accepted': case 'approved': case 'confirmed': case 'completed': return styles.eventAccepted;
      case 'pending': return styles.eventPending;
      case 'rejected': return styles.eventRejected;
      case 'inprogress': case 'in progress': return styles.eventInprogress;
      case 'cancelled': return styles.eventCancelled;
      default: return styles.eventPending;
    }
  };

  const getStatusBadgeClass = (status: string) => {
    switch ((status || '').toLowerCase().trim()) {
      case 'accepted': case 'approved': case 'confirmed': case 'completed': return styles.badgeAccepted;
      case 'pending': return styles.badgePending;
      case 'rejected': return styles.badgeRejected;
      case 'inprogress': case 'in progress': return styles.badgeInprogress;
      case 'cancelled': return styles.badgeCancelled;
      default: return styles.badgePending;
    }
  };

  /* ── Day view events ── */
  const dayViewEvents = selectedDay ? (eventsByDate[selectedDay] || []) : [];
  const selectedDayFormatted = selectedDay
    ? new Date(selectedDay + 'T00:00:00').toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    : '';

  return (
    <div style={{ padding: '0 4px' }}>
      {/* Header */}
      <div className={styles.pageHeader}>
        <h3>Schedule Calendar</h3>
      </div>

      {/* Calendar */}
      <div className={styles.calendarPanel}>
        <div className={styles.calendarToolbar}>
          <div className={styles.calendarNav}>
            <button className={styles.calendarNavBtn} onClick={prevMonth}>← Prev</button>
            <span className={styles.calendarMonth}>{MONTH_NAMES[month]} {year}</span>
            <button className={styles.calendarNavBtn} onClick={nextMonth}>Next →</button>
          </div>
          <div className={styles.calendarActions}>
            <div className={styles.legend}>
              <div className={styles.legendItem}><span className={`${styles.legendDot} ${styles.legendAccepted}`} /> Accepted</div>
              <div className={styles.legendItem}><span className={`${styles.legendDot} ${styles.legendPending}`} /> Pending</div>
              <div className={styles.legendItem}><span className={`${styles.legendDot} ${styles.legendRejected}`} /> Rejected</div>
            </div>
            <select
              aria-label="Filter schedules by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              style={{
                padding: '6px 10px',
                borderRadius: '8px',
                border: '1px solid var(--admin-border)',
                background: 'var(--admin-panel-bg)',
                color: 'var(--text-primary)',
                fontSize: '0.78rem',
              }}
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="accepted">Accepted</option>
              <option value="in progress">In Progress</option>
              <option value="completed">Completed</option>
              <option value="rejected">Rejected</option>
            </select>
            <button className={styles.todayBtn} onClick={goToToday}>Today</button>
          </div>
        </div>

        {loadError && (
          <div style={{ padding: '12px 16px', margin: '0 16px 12px', borderRadius: '8px', background: 'rgba(185, 28, 28, 0.08)', color: '#b91c1c', fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{loadError}</span>
            <button type="button" className={styles.calendarNavBtn} onClick={loadData}>Retry</button>
          </div>
        )}

        {isLoading ? (
          <div className={styles.loadingWrap}>⏳ Loading calendar data…</div>
        ) : (
          <div className={styles.calendarGrid}>
            {DAY_NAMES.map(d => (
              <div key={d} className={styles.dayHeader}>{d}</div>
            ))}
            {calendarDays.map((day, idx) => {
              const dayEvents = eventsByDate[day.date] || [];
              const maxShow = 3;
              return (
                <div
                  key={idx}
                  className={`${styles.dayCell} ${!day.isCurrentMonth ? styles.dayCellOther : ''} ${day.isToday ? styles.dayCellToday : ''}`}
                  onClick={() => setSelectedDay(day.date)}
                >
                  <div className={styles.dayNumber}>{day.dayNum}</div>
                  <div className={styles.dayEvents}>
                    {dayEvents.slice(0, maxShow).map(evt => (
                      <div
                        key={evt.id}
                        className={`${styles.eventBadge} ${getEventClass(evt.status)}`}
                        onClick={(e) => { e.stopPropagation(); openDetailModal(evt); }}
                        title={`${evt.time} · ${evt.fullName || evt.deceased} · ${STATUS_LABEL[evt.status] || evt.status}`}
                      >
                        {evt.time?.split(' – ')[0] || ''} {evt.fullName || evt.deceased}
                      </div>
                    ))}
                    {dayEvents.length > maxShow && (
                      <div className={styles.moreEvents} onClick={() => setSelectedDay(day.date)}>
                        +{dayEvents.length - maxShow} more
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Day View */}
      {selectedDay && (
        <div className={styles.dayViewPanel}>
          <div className={styles.dayViewHeader}>
            <span className={styles.dayViewTitle}>📋 {selectedDayFormatted}</span>
            <button className={styles.dayViewClose} onClick={() => setSelectedDay(null)}>✕ Close</button>
          </div>
          <div className={styles.dayViewBody}>
            {dayViewEvents.length === 0 ? (
              <div className={styles.emptyState}>
                <div className={styles.emptyIcon}>📅</div>
                <h5>No Schedules</h5>
                <p>No inquiries are scheduled for this date. All time slots are available.</p>
              </div>
            ) : (
              <>
                {TIME_SLOTS.map(slot => {
                  const slotEvents = dayViewEvents.filter(e => normalizeSlot(e.time) === slot);
                  return (
                    <div key={slot} className={styles.timeSlotRow}>
                      <div className={styles.timeSlotTime}>{slot}</div>
                      <div className={styles.timeSlotContent}>
                        {slotEvents.length === 0 ? (
                          <div className={styles.timeSlotAvailable}>✓ Available</div>
                        ) : (
                          slotEvents.map(evt => (
                            <div
                              key={evt.id}
                              className={styles.timeSlotEvent}
                              onClick={() => openDetailModal(evt)}
                            >
                              <div className={styles.timeSlotEventName}>
                                {evt.fullName || evt.deceased || '—'}
                                <span className={`${styles.badge} ${getStatusBadgeClass(evt.status)}`} style={{ marginLeft: '10px' }}>
                                  {STATUS_LABEL[evt.status] || evt.status}
                                </span>
                              </div>
                              <div className={styles.timeSlotEventMeta}>
                                {evt.deceased && <span>⚰️ {evt.deceased}</span>}
                                <span>📋 {evt.reason}</span>
                                <span>📞 {evt.phone}</span>
                                <span style={{ color: 'var(--text-secondary)' }}>Ref: {evt.ref}</span>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  );
                })}
                {(() => {
                  const otherSlotEvents = dayViewEvents.filter(e => !TIME_SLOTS.includes(normalizeSlot(e.time)));
                  if (otherSlotEvents.length === 0) return null;
                  return (
                    <div className={styles.timeSlotRow}>
                      <div className={styles.timeSlotTime}>Other / Unspecified Time</div>
                      <div className={styles.timeSlotContent}>
                        {otherSlotEvents.map(evt => (
                          <div
                            key={evt.id}
                            className={styles.timeSlotEvent}
                            onClick={() => openDetailModal(evt)}
                          >
                            <div className={styles.timeSlotEventName}>
                              {evt.fullName || evt.deceased || '—'}
                              <span className={`${styles.badge} ${getStatusBadgeClass(evt.status)}`} style={{ marginLeft: '10px' }}>
                                {STATUS_LABEL[evt.status] || evt.status}
                              </span>
                            </div>
                            <div className={styles.timeSlotEventMeta}>
                              {evt.time && <span>🕒 {evt.time}</span>}
                              {evt.deceased && <span>⚰️ {evt.deceased}</span>}
                              <span>📋 {evt.reason}</span>
                              <span>📞 {evt.phone}</span>
                              <span style={{ color: 'var(--text-secondary)' }}>Ref: {evt.ref}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        </div>
      )}

      {/* Detail Modal */}
      {detailModal.open && detailModal.event && (() => {
        const evt = detailModal.event;
        return (
          <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setDetailModal({ open: false, event: null }); }}>
            <div className={styles.modal}>
              <div className={styles.modalHeader}>
                <h3>📋 Schedule Details</h3>
                <button className={styles.modalClose} onClick={() => setDetailModal({ open: false, event: null })}>✕</button>
              </div>
              <div className={styles.modalBody}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                  <span className={`${styles.badge} ${getStatusBadgeClass(evt.status)}`}>
                    {STATUS_LABEL[evt.status] || evt.status}
                  </span>
                  <span style={{ fontSize: '0.78rem', color: 'var(--primary-text)', fontFamily: "'DM Mono', monospace" }}>{evt.ref}</span>
                </div>

                {editFeedback && (
                  <div
                    style={{
                      marginBottom: '12px',
                      padding: '8px 12px',
                      borderRadius: '8px',
                      fontSize: '0.8rem',
                      background: editFeedback.type === 'ok' ? '#EBF5EF' : '#FDF0F0',
                      border: `1px solid ${editFeedback.type === 'ok' ? '#B8DEC7' : '#E5B4B4'}`,
                      color: editFeedback.type === 'ok' ? '#165235' : '#9B2C2C',
                    }}
                  >
                    {editFeedback.msg}
                  </div>
                )}

                <div className={styles.detailGrid}>
                  <div className={styles.detailCard}>
                    <div className={styles.detailLabel}>Deceased Name</div>
                    <div className={`${styles.detailValue} ${styles.highlight}`}>{evt.deceased || '—'}</div>
                  </div>
                  <div className={styles.detailCard}>
                    <div className={styles.detailLabel}>Family / Applicant</div>
                    <div className={styles.detailValue}>{evt.fullName}</div>
                  </div>
                  <div className={styles.detailCard}>
                    <div className={styles.detailLabel}>Inquiry Category</div>
                    <div className={styles.detailValue}>{evt.reason}</div>
                  </div>
                  <div className={styles.detailCard}>
                    <div className={styles.detailLabel}>Contact</div>
                    <div className={styles.detailValue}>{evt.phone}</div>
                  </div>
                  <div className={styles.detailCard}>
                    <label className={styles.detailLabel} htmlFor="sched-edit-date">Burial Date</label>
                    <input
                      id="sched-edit-date"
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--admin-border)', fontSize: '0.82rem', marginTop: '4px' }}
                    />
                  </div>
                  <div className={styles.detailCard}>
                    <label className={styles.detailLabel} htmlFor="sched-edit-time">Time Slot</label>
                    <select
                      id="sched-edit-time"
                      value={editTime}
                      onChange={(e) => setEditTime(e.target.value)}
                      style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--admin-border)', fontSize: '0.82rem', marginTop: '4px' }}
                    >
                      <option value="">Unspecified</option>
                      {TIME_SLOTS.map((slot) => (
                        <option key={slot} value={slot}>{slot}</option>
                      ))}
                    </select>
                  </div>
                  <div className={styles.detailCard}>
                    <label className={styles.detailLabel} htmlFor="sched-edit-status">Status</label>
                    <select
                      id="sched-edit-status"
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value)}
                      style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--admin-border)', fontSize: '0.82rem', marginTop: '4px' }}
                    >
                      <option value="Pending">Pending</option>
                      <option value="Accepted">Accepted</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Completed">Completed</option>
                      <option value="Rejected">Rejected</option>
                    </select>
                  </div>
                  <div className={styles.detailCard}>
                    <div className={styles.detailLabel}>Email</div>
                    <div className={styles.detailValue}>{evt.email || '—'}</div>
                  </div>
                  {evt.plot && (
                    <div className={styles.detailCard}>
                      <div className={styles.detailLabel}>Requested Plot</div>
                      <div className={`${styles.detailValue} ${styles.highlight}`}>{evt.plot}</div>
                    </div>
                  )}
                  <div className={`${styles.detailCard} ${styles.fullWidth}`}>
                    <label className={styles.detailLabel} htmlFor="sched-edit-remarks">Admin Remarks</label>
                    <input
                      id="sched-edit-remarks"
                      type="text"
                      value={editRemarks}
                      onChange={(e) => setEditRemarks(e.target.value)}
                      placeholder="Optional rescheduling or office notes…"
                      style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--admin-border)', fontSize: '0.82rem', marginTop: '4px' }}
                    />
                  </div>
                  <div className={`${styles.detailCard} ${styles.fullWidth}`}>
                    <div className={styles.detailLabel}>Submitted At</div>
                    <div className={styles.detailValue} style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      {evt.submittedAt ? new Date(evt.submittedAt).toLocaleString('en-PH') : '—'}
                    </div>
                  </div>
                </div>
              </div>
              <div className={styles.modalFooter} style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  onClick={() => setDetailModal({ open: false, event: null })}
                  disabled={savingEdit}
                  style={{ padding: '7px 14px', borderRadius: '8px', border: '1px solid var(--admin-border)', background: 'transparent', cursor: 'pointer', fontSize: '0.82rem' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.btnGold}
                  disabled={savingEdit}
                  onClick={handleSaveScheduleEdit}
                >
                  {savingEdit ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
