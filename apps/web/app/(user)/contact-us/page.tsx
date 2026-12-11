'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import styles from './page.module.css';

interface PublicContactInfo {
  systemName: string;
  contactNumber: string;
  officialEmail: string;
  officeAddress: string;
}

interface LiveOfficeSchedule {
  isOpen: boolean;
  closingSoon: boolean;
  isWeekend: boolean;
  statusBadge: string;
  headline: string;
  detail: string;
  currentTimeText: string;
  currentDayFull: string;
  dayIndex: number; // 0 = Sun, 1 = Mon ... 6 = Sat
}

const DEFAULT_CONTACT: PublicContactInfo = {
  systemName: 'Eternal Rest — Jasaan Municipal Cemetery',
  contactNumber: '+63 88 888 0000',
  officialEmail: 'cemetery@jasaan.gov.ph',
  officeAddress: 'MEEDO (Municipal Economic Enterprises Development Office), Municipal Hall, Jasaan, Misamis Oriental',
};

const WEEKLY_SCHEDULE = [
  { dayIndex: 1, day: 'Monday', hours: '8:00 AM – 5:00 PM', isOpenDay: true },
  { dayIndex: 2, day: 'Tuesday', hours: '8:00 AM – 5:00 PM', isOpenDay: true },
  { dayIndex: 3, day: 'Wednesday', hours: '8:00 AM – 5:00 PM', isOpenDay: true },
  { dayIndex: 4, day: 'Thursday', hours: '8:00 AM – 5:00 PM', isOpenDay: true },
  { dayIndex: 5, day: 'Friday', hours: '8:00 AM – 5:00 PM', isOpenDay: true },
  { dayIndex: 6, day: 'Saturday', hours: 'Closed (Weekend)', isOpenDay: false },
  { dayIndex: 0, day: 'Sunday', hours: 'Closed (Weekend)', isOpenDay: false },
];

const FAQ_ITEMS = [
  {
    q: 'What are the office hours of the Jasaan Municipal Cemetery Office?',
    a: 'The Municipal Economic Enterprises Development Office (MEEDO) at Jasaan Municipal Hall—which manages the Jasaan Municipal Cemetery as well as the LGU Jasaan Water Supply System—operates Monday to Friday, 8:00 AM to 5:00 PM (Philippine Standard Time) and is closed on Saturdays, Sundays, and official public holidays. The cemetery grounds remain accessible to visitors daily.',
  },
  {
    q: 'Can I still reach the office or file a request when closed or on weekends?',
    a: 'Yes. You can submit a formal Online Inquiry or send us an email 24/7. Requests received after 5:00 PM or on weekends are queued for our staff and reviewed starting the next business day at 8:00 AM.',
  },
  {
    q: 'How do I submit a burial, payment, or transfer certificate request?',
    a: 'Use our Online Inquiries module to submit a formal request step by step. You can verify your Gmail address, upload your Death Certificate or schedule an in-person submission, and receive automatic SMS and email updates upon approval.',
  },
  {
    q: 'How can I locate a departed loved one’s grave plot?',
    a: 'Visit the Dashboard search bar or open Grave Mapping to search by deceased name, payor name, or plot reference number and view the digitized block, lot, and walking route guide.',
  },
];

const WEEKDAY_MAP: Record<string, { index: number; full: string }> = {
  Sun: { index: 0, full: 'Sunday' },
  Mon: { index: 1, full: 'Monday' },
  Tue: { index: 2, full: 'Tuesday' },
  Wed: { index: 3, full: 'Wednesday' },
  Thu: { index: 4, full: 'Thursday' },
  Fri: { index: 5, full: 'Friday' },
  Sat: { index: 6, full: 'Saturday' },
};

function formatDuration(totalMinutes: number): string {
  const safe = Math.max(1, Math.round(totalMinutes));
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h`;
  return `${mins}m`;
}

/**
 * Computes real-time Philippine Standard Time (Asia/Manila) office availability:
 * - Open: Monday–Friday, 8:00 AM to 5:00 PM (08:00 <= time < 17:00)
 * - Closed: Weekdays before 8:00 AM or 5:00 PM onward (e.g., 6:00 PM = Closed)
 * - Closed: Weekends (Saturday & Sunday)
 */
function computeLiveOfficeSchedule(now: Date): LiveOfficeSchedule {
  const tz = 'Asia/Manila';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const weekdayShort = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');

  const dayMeta = WEEKDAY_MAP[weekdayShort] ?? { index: 1, full: 'Monday' };
  const isWeekend = dayMeta.index === 0 || dayMeta.index === 6;

  const currentTimeText = new Intl.DateTimeFormat('en-PH', {
    timeZone: tz,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(now);

  const minutesNow = hour * 60 + minute;
  const openMinute = 8 * 60; // 8:00 AM
  const closeMinute = 17 * 60; // 5:00 PM

  if (isWeekend) {
    return {
      isOpen: false,
      closingSoon: false,
      isWeekend: true,
      statusBadge: 'Closed · Weekend',
      headline: 'Closed for the Weekend',
      detail: 'Office is closed on Saturdays & Sundays · Opens Monday at 8:00 AM',
      currentTimeText: `${currentTimeText} PHT`,
      currentDayFull: dayMeta.full,
      dayIndex: dayMeta.index,
    };
  }

  if (minutesNow >= openMinute && minutesNow < closeMinute) {
    const minsUntilClose = closeMinute - minutesNow;
    const closingSoon = minsUntilClose <= 60;
    return {
      isOpen: true,
      closingSoon,
      isWeekend: false,
      statusBadge: closingSoon ? 'Closing Soon' : 'Open Now',
      headline: closingSoon
        ? `Open · Closes in ${formatDuration(minsUntilClose)}`
        : 'Open Now · 8:00 AM – 5:00 PM',
      detail: `Closes today at 5:00 PM (${formatDuration(minsUntilClose)} remaining)`,
      currentTimeText: `${currentTimeText} PHT`,
      currentDayFull: dayMeta.full,
      dayIndex: dayMeta.index,
    };
  }

  if (minutesNow < openMinute) {
    const minsUntilOpen = openMinute - minutesNow;
    return {
      isOpen: false,
      closingSoon: false,
      isWeekend: false,
      statusBadge: 'Closed Now',
      headline: 'Closed · Opens Today at 8:00 AM',
      detail: `Opens in ${formatDuration(minsUntilOpen)} (8:00 AM – 5:00 PM PHT)`,
      currentTimeText: `${currentTimeText} PHT`,
      currentDayFull: dayMeta.full,
      dayIndex: dayMeta.index,
    };
  }

  // Weekday at or after 5:00 PM (e.g., 5:00 PM, 6:00 PM, evening)
  const isFriday = dayMeta.index === 5;
  return {
    isOpen: false,
    closingSoon: false,
    isWeekend: false,
    statusBadge: 'Closed Now',
    headline: isFriday ? 'Closed · Opens Monday at 8:00 AM' : 'Closed · Opens Tomorrow at 8:00 AM',
    detail: isFriday
      ? 'Office closed at 5:00 PM · Closed on weekends (Sat–Sun)'
      : 'Office closed at 5:00 PM · Resumes tomorrow at 8:00 AM PHT',
    currentTimeText: `${currentTimeText} PHT`,
    currentDayFull: dayMeta.full,
    dayIndex: dayMeta.index,
  };
}

export default function ContactUsPage() {
  const [office, setOffice] = useState<PublicContactInfo>(DEFAULT_CONTACT);
  const [liveSchedule, setLiveSchedule] = useState<LiveOfficeSchedule | null>(null);
  const [copiedField, setCopiedField] = useState<'phone' | 'email' | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  // Real-time ticking Philippine Standard Time clock (updates every second)
  useEffect(() => {
    const tick = () => setLiveSchedule(computeLiveOfficeSchedule(new Date()));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);

  // Load official office settings from database & refresh on tab focus or live updates
  useEffect(() => {
    const loadPublicContact = () => {
      fetch('/api/settings/public', { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!data) return;
          setOffice({
            systemName: data.systemName?.trim() || DEFAULT_CONTACT.systemName,
            contactNumber: data.contactNumber?.trim() || DEFAULT_CONTACT.contactNumber,
            officialEmail: data.officialEmail?.trim() || DEFAULT_CONTACT.officialEmail,
            officeAddress: data.officeAddress?.trim() || DEFAULT_CONTACT.officeAddress,
          });
        })
        .catch(() => { });
    };

    loadPublicContact();

    const onContactUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ contactNumber?: string }>).detail;
      if (detail?.contactNumber?.trim()) {
        setOffice((prev) => ({ ...prev, contactNumber: detail.contactNumber!.trim() }));
      } else {
        loadPublicContact();
      }
    };

    window.addEventListener('focus', loadPublicContact);
    window.addEventListener('eternalrest:contact-updated', onContactUpdated);
    return () => {
      window.removeEventListener('focus', loadPublicContact);
      window.removeEventListener('eternalrest:contact-updated', onContactUpdated);
    };
  }, []);

  const handleCopy = async (value: string, field: 'phone' | 'email') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const mapsQuery = encodeURIComponent(office.officeAddress || 'Jasaan Municipal Hall, Misamis Oriental');
  const mapsDirectionsUrl = `https://www.google.com/maps/search/?api=1&query=${mapsQuery}`;
  const mapsEmbedUrl = `https://maps.google.com/maps?q=${mapsQuery}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
  const cleanTelHref = `tel:${office.contactNumber.replace(/[^0-9+]/g, '')}`;

  const statusToneClass = liveSchedule
    ? liveSchedule.isOpen
      ? liveSchedule.closingSoon
        ? styles.statusClosingSoon
        : styles.statusOpen
      : styles.statusClosed
    : styles.statusNeutral;

  return (
    <div className={styles.mainContent}>
      {/* Hero Header with Live Real-Time Office Status Banner */}
      <section className={styles.pageHeader}>
        <div className={styles.eyebrow}>ETERNAL REST — MUNICIPALITY OF JASAAN</div>
        <h1 className={styles.pageTitle}>
          CONTACT <em>OUR</em> OFFICE
        </h1>
        <div className={styles.headerDivider} />
        <p className={styles.headerSubtitle}>
          Connect with the <strong>Municipal Economic Enterprises Development Office (MEEDO)</strong> of
          Jasaan, Misamis Oriental—operator of the Jasaan Municipal Cemetery and the LGU Jasaan Water
          Supply System—for burial assistance, plot records, rental payments, or visitor guidance.
        </p>

        {/* Live Real-Time Status Strip */}
        <div className={styles.liveBanner} role="status" aria-live="polite">
          <span className={`${styles.livePill} ${statusToneClass}`}>
            <span
              className={`${styles.liveDot} ${liveSchedule?.isOpen ? styles.liveDotPulse : ''}`}
              aria-hidden="true"
            />
            {liveSchedule ? liveSchedule.statusBadge : 'Checking Hours…'}
          </span>
          <span className={styles.liveClockText}>
            {liveSchedule ? liveSchedule.currentTimeText : 'Asia/Manila (PHT)'}
          </span>
          <span className={styles.liveSeparator} aria-hidden="true">·</span>
          <span className={styles.liveDetailText}>
            {liveSchedule ? liveSchedule.detail : 'Mon–Fri, 8:00 AM – 5:00 PM · Closed Weekends'}
          </span>
        </div>
      </section>

      <div className={styles.container}>
        {/* 4 Official Contact Info Cards */}
        <section className={styles.infoGrid} aria-label="Official contact details">
          {/* Office Address */}
          <article className={styles.infoCard}>
            <div className={styles.infoCardTop}>
              <div className={styles.infoIconWrap} aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M12 21s-7-5.686-7-11a7 7 0 1 1 14 0c0 5.314-7 11-7 11z" />
                  <circle cx="12" cy="10" r="2.5" />
                </svg>
              </div>
              <span className={styles.infoTag}>Walk-In Desk</span>
            </div>
            <div className={styles.infoLabel}>Office Location</div>
            <div className={styles.infoValue}>{office.officeAddress}</div>
            <a
              href={mapsDirectionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.infoActionLink}
            >
              Open in Google Maps ↗
            </a>
          </article>

          {/* Phone / Hotline */}
          <article className={styles.infoCard}>
            <div className={styles.infoCardTop}>
              <div className={styles.infoIconWrap} aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.58 2.81.7A2 2 0 0 1 22 16.92z" />
                </svg>
              </div>
              <span className={styles.infoTag}>Hotline</span>
            </div>
            <div className={styles.infoLabel}>Phone &amp; Inquiries</div>
            <a href={cleanTelHref} className={styles.infoValueLink}>
              {office.contactNumber}
            </a>
            <div className={styles.infoActionsRow}>
              <a href={cleanTelHref} className={styles.infoActionLink}>
                Call Office
              </a>
              <button
                type="button"
                className={styles.copyBtn}
                onClick={() => handleCopy(office.contactNumber, 'phone')}
              >
                {copiedField === 'phone' ? '✓ Copied' : 'Copy'}
              </button>
            </div>
          </article>

          {/* Official Email */}
          <article className={styles.infoCard}>
            <div className={styles.infoCardTop}>
              <div className={styles.infoIconWrap} aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <rect x="2" y="4" width="20" height="16" rx="2" />
                  <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                </svg>
              </div>
              <span className={styles.infoTag}>24/7 Inbox</span>
            </div>
            <div className={styles.infoLabel}>Official Email</div>
            <a href={`mailto:${office.officialEmail}`} className={styles.infoValueLink}>
              {office.officialEmail}
            </a>
            <div className={styles.infoActionsRow}>
              <a href={`mailto:${office.officialEmail}`} className={styles.infoActionLink}>
                Send Email
              </a>
              <button
                type="button"
                className={styles.copyBtn}
                onClick={() => handleCopy(office.officialEmail, 'email')}
              >
                {copiedField === 'email' ? '✓ Copied' : 'Copy'}
              </button>
            </div>
          </article>

          {/* Real-Time Office Hours Card */}
          <article className={styles.infoCard}>
            <div className={styles.infoCardTop}>
              <div className={styles.infoIconWrap} aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
              </div>
              <span className={`${styles.miniStatusPill} ${statusToneClass}`}>
                <span className={styles.miniDot} aria-hidden="true" />
                {liveSchedule ? (liveSchedule.isOpen ? 'Open' : 'Closed') : '…'}
              </span>
            </div>
            <div className={styles.infoLabel}>Office Hours (PHT)</div>
            <div className={styles.infoValue}>
              {liveSchedule ? liveSchedule.headline : 'Mon – Fri, 8:00 AM – 5:00 PM'}
            </div>
            <div className={styles.infoSubNote}>
              {liveSchedule ? liveSchedule.detail : 'Closed on Saturdays & Sundays'}
            </div>
          </article>
        </section>

        {/* Balanced 2-Column Row: Weekly Schedule + Office Location Map */}
        <section className={styles.mainGrid} aria-label="Office schedule and location map">
          {/* Left Card: Real-Time Weekly Operating Hours */}
          <div className={styles.panelCard}>
            <div className={styles.panelHeader}>
              <div>
                <span className={styles.cardEyebrow}>REAL-TIME SCHEDULE (PHT)</span>
                <h2 className={styles.panelTitle}>Opening &amp; Closing Hours</h2>
              </div>
              <span className={`${styles.miniStatusPill} ${statusToneClass}`}>
                <span className={styles.miniDot} aria-hidden="true" />
                {liveSchedule ? liveSchedule.statusBadge : 'Live'}
              </span>
            </div>

            <div className={styles.scheduleList}>
              {WEEKLY_SCHEDULE.map((row) => {
                const isToday = liveSchedule?.dayIndex === row.dayIndex;
                return (
                  <div
                    key={row.day}
                    className={`${styles.scheduleRow} ${isToday ? styles.scheduleRowToday : ''} ${!row.isOpenDay ? styles.scheduleRowWeekend : ''
                      }`}
                  >
                    <div className={styles.scheduleDayWrap}>
                      <span className={styles.scheduleDay}>{row.day}</span>
                      {isToday && <span className={styles.todayTag}>Today</span>}
                    </div>
                    <span
                      className={`${styles.scheduleHours} ${!row.isOpenDay ? styles.scheduleHoursClosed : ''
                        }`}
                    >
                      {row.hours}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className={styles.scheduleFootNote}>
              Cemetery grounds remain open for family visits daily. Administrative office desk is
              open Mon–Fri, 8:00 AM – 5:00 PM and closed on weekends &amp; holidays.
            </div>
          </div>

          {/* Right Card: Municipal Hall & Cemetery Office Map */}
          <div className={styles.panelCard}>
            <div className={styles.panelHeader}>
              <div>
                <span className={styles.cardEyebrow}>VISIT US IN PERSON</span>
                <h2 className={styles.panelTitle}>Municipal Hall &amp; Cemetery Office</h2>
              </div>
              <a
                href={mapsDirectionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.directionsBtn}
              >
                Directions ↗
              </a>
            </div>

            <div className={styles.mapFrameWrap}>
              <iframe
                title="Jasaan Municipal Cemetery Office Map"
                src={mapsEmbedUrl}
                className={styles.mapFrame}
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
              />
            </div>

            <div className={styles.visitNotes}>
              <div className={styles.visitNoteItem}>
                <span className={styles.visitBullet}>•</span>
                <span>
                  <strong>Desk Location:</strong> Municipal Economic Enterprises Development Office (MEEDO), Jasaan Municipal Hall
                </span>
              </div>
              <div className={styles.visitNoteItem}>
                <span className={styles.visitBullet}>•</span>
                <span>
                  <strong>Enterprises Under MEEDO:</strong> Jasaan Municipal Cemetery &amp; LGU Jasaan Water Supply System (Jasaan, Misamis Oriental)
                </span>
              </div>
              <div className={styles.visitNoteItem}>
                <span className={styles.visitBullet}>•</span>
                <span>
                  <strong>What to Bring:</strong> Valid ID, Inquiry Ref Code, Death Certificate, or Official Receipt
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Full-Width 3-Column Quick Citizen Services */}
        <section className={styles.servicesSection} aria-labelledby="services-heading">
          <div className={styles.sectionHeader}>
            <span className={styles.cardEyebrow}>SELF-SERVICE PORTAL</span>
            <h2 id="services-heading" className={styles.sectionTitle}>
              Quick Citizen <span>Services</span>
            </h2>
          </div>

          <div className={styles.servicesGrid}>
            <Link href="/inquiries" className={styles.serviceCard}>
              <div className={styles.serviceCardTop}>
                <div className={styles.serviceIconWrap} aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <line x1="16" y1="13" x2="8" y2="13" />
                    <line x1="16" y1="17" x2="8" y2="17" />
                  </svg>
                </div>
                <span className={styles.serviceArrow} aria-hidden="true">→</span>
              </div>
              <div className={styles.serviceTitle}>Submit Formal Inquiry</div>
              <div className={styles.serviceDesc}>
                File burial, rental payment, and transfer requests online with SMS updates.
              </div>
            </Link>

            <Link href="/grave-mapping" className={styles.serviceCard}>
              <div className={styles.serviceCardTop}>
                <div className={styles.serviceIconWrap} aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" />
                    <line x1="8" y1="2" x2="8" y2="18" />
                    <line x1="16" y1="6" x2="16" y2="22" />
                  </svg>
                </div>
                <span className={styles.serviceArrow} aria-hidden="true">→</span>
              </div>
              <div className={styles.serviceTitle}>Interactive Grave Mapping</div>
              <div className={styles.serviceDesc}>
                Locate block, lot, and walking route to a departed loved one’s memorial plot.
              </div>
            </Link>

            <Link href="/announcements" className={styles.serviceCard}>
              <div className={styles.serviceCardTop}>
                <div className={styles.serviceIconWrap} aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                  </svg>
                </div>
                <span className={styles.serviceArrow} aria-hidden="true">→</span>
              </div>
              <div className={styles.serviceTitle}>Public Announcements</div>
              <div className={styles.serviceDesc}>
                View cemetery schedules, municipal advisories, and holiday visiting guidelines.
              </div>
            </Link>
          </div>
        </section>

        {/* Frequently Asked Questions */}
        <section className={styles.faqSection} aria-labelledby="faq-heading">
          <div className={styles.sectionHeader}>
            <span className={styles.cardEyebrow}>HELP CENTER</span>
            <h2 id="faq-heading" className={styles.sectionTitle}>
              Frequently Asked <span>Questions</span>
            </h2>
          </div>

          <div className={styles.faqList}>
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q} className={`${styles.faqItem} ${isOpen ? styles.faqItemOpen : ''}`}>
                  <button
                    type="button"
                    className={styles.faqTrigger}
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    aria-expanded={isOpen}
                  >
                    <span>{item.q}</span>
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      className={`${styles.faqChevron} ${isOpen ? styles.faqChevronOpen : ''}`}
                      aria-hidden="true"
                    >
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </button>
                  {isOpen && <div className={styles.faqAnswer}>{item.a}</div>}
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Consistent Portal Footer */}
      <footer className={styles.footer}>
        <div className={styles.footerText}>
          Eternal Rest · Jasaan &nbsp;|&nbsp; Municipality of Jasaan Cemetery Portal &nbsp;|&nbsp; Contact Us
        </div>
      </footer>
    </div>
  );
}
