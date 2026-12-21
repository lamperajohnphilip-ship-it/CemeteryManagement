import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Feather } from '@expo/vector-icons';
import { Theme, themeColors } from '../../App';

interface ScreenProps {
  baseUrl: string;
  theme?: Theme;
  onNavigate?: (screen: 'inquiries' | 'mapping' | 'announcements') => void;
}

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
  officeAddress:
    'MEEDO (Municipal Economic Enterprises Development Office), Municipal Hall, Jasaan, Misamis Oriental',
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
    a: 'Visit the Home search bar or open Grave Mapping to search by deceased name, payor name, or plot reference number and view the digitized block, lot, and walking route guide.',
  },
];

const QUICK_SERVICES: Array<{
  screen: 'inquiries' | 'mapping' | 'announcements';
  icon: keyof typeof Feather.glyphMap;
  title: string;
  desc: string;
}> = [
  {
    screen: 'inquiries',
    icon: 'file-text',
    title: 'Submit Formal Inquiry',
    desc: 'File burial, rental payment, and transfer requests online with SMS updates.',
  },
  {
    screen: 'mapping',
    icon: 'map',
    title: 'Interactive Grave Mapping',
    desc: 'Locate block, lot, and walking route to a departed loved one’s memorial plot.',
  },
  {
    screen: 'announcements',
    icon: 'bell',
    title: 'Public Announcements',
    desc: 'View cemetery schedules, municipal advisories, and holiday visiting guidelines.',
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

export default function ContactUs({ baseUrl, theme = 'light', onNavigate }: ScreenProps) {
  const isDark = theme === 'dark';
  const colors = themeColors[theme];
  const { width: viewportWidth } = useWindowDimensions();
  const isWide = viewportWidth >= 700;
  const styles = getStyles(colors, isDark, isWide);
  const cleanBaseUrl = baseUrl.replace(/\/+$/, '');

  const [office, setOffice] = useState<PublicContactInfo>(DEFAULT_CONTACT);
  const [liveSchedule, setLiveSchedule] = useState<LiveOfficeSchedule>(() =>
    computeLiveOfficeSchedule(new Date())
  );
  const [copiedField, setCopiedField] = useState<'phone' | 'email' | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [refreshing, setRefreshing] = useState(false);

  const loadContactInfo = useCallback(async () => {
    const response = await fetch(`${cleanBaseUrl}/api/settings/public`, { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`Could not load contact details (${response.status}).`);
    }
    const data = await response.json();
    if (!data) return;
    setOffice({
      systemName: data.systemName?.trim() || DEFAULT_CONTACT.systemName,
      contactNumber: data.contactNumber?.trim() || DEFAULT_CONTACT.contactNumber,
      officialEmail: data.officialEmail?.trim() || DEFAULT_CONTACT.officialEmail,
      officeAddress: data.officeAddress?.trim() || DEFAULT_CONTACT.officeAddress,
    });
  }, [cleanBaseUrl]);

  useEffect(() => {
    loadContactInfo().catch(() => {});
    const timer = setInterval(() => {
      setLiveSchedule(computeLiveOfficeSchedule(new Date()));
    }, 1000);
    return () => clearInterval(timer);
  }, [loadContactInfo]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await loadContactInfo();
    } catch (error) {
      Alert.alert(
        'Unable to refresh',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setRefreshing(false);
    }
  };

  const handleCopy = async (value: string, field: 'phone' | 'email') => {
    try {
      await Clipboard.setStringAsync(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const openExternal = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch (error) {
      Alert.alert(
        'Unable to open link',
        error instanceof Error ? error.message : 'No app is available to open this link.'
      );
    }
  };

  const mapsQuery = encodeURIComponent(
    office.officeAddress || 'Jasaan Municipal Hall, Misamis Oriental'
  );
  const mapsDirectionsUrl = `https://www.google.com/maps/search/?api=1&query=${mapsQuery}`;
  const mapsEmbedUrl = `https://maps.google.com/maps?q=${mapsQuery}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
  const cleanTelHref = `tel:${office.contactNumber.replace(/[^0-9+]/g, '')}`;
  const mailtoHref = `mailto:${office.officialEmail}`;

  const pillBg = liveSchedule.isOpen
    ? liveSchedule.closingSoon
      ? isDark
        ? 'rgba(217, 119, 6, 0.22)'
        : '#FEF3C7'
      : isDark
        ? 'rgba(22, 163, 74, 0.2)'
        : '#DCFCE7'
    : isDark
      ? 'rgba(220, 38, 38, 0.2)'
      : '#FEE2E2';

  const pillText = liveSchedule.isOpen
    ? liveSchedule.closingSoon
      ? isDark
        ? '#FCD34D'
        : '#92400E'
      : isDark
        ? '#4ADE80'
        : '#166534'
    : isDark
      ? '#FCA5A5'
      : '#991B1B';

  const pillDot = liveSchedule.isOpen
    ? liveSchedule.closingSoon
      ? '#D97706'
      : '#16A34A'
    : '#DC2626';

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.appBg }]}
      contentContainerStyle={styles.contentContainer}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.gold} />
      }
    >
      <View style={styles.pageShell}>
        {/* ── Hero Header + Live Real-Time Status Strip ── */}
        <View style={styles.pageHeader}>
          <Text style={styles.eyebrow}>ETERNAL REST — MUNICIPALITY OF JASAAN</Text>
          <Text style={styles.pageTitle}>
            CONTACT <Text style={styles.pageTitleEm}>OUR</Text> OFFICE
          </Text>
          <View style={styles.headerDivider} />
          <Text style={styles.headerSubtitle}>
            Connect with the{' '}
            <Text style={styles.subtitleStrong}>
              Municipal Economic Enterprises Development Office (MEEDO)
            </Text>{' '}
            of Jasaan, Misamis Oriental—operator of the Jasaan Municipal Cemetery and the LGU
            Jasaan Water Supply System—for burial assistance, plot records, rental payments, or
            visitor guidance.
          </Text>

          {/* Live Real-Time Status Banner */}
          <View style={styles.liveBanner}>
            <View style={[styles.livePill, { backgroundColor: pillBg }]}>
              <View style={[styles.liveDot, { backgroundColor: pillDot }]} />
              <Text style={[styles.livePillText, { color: pillText }]}>
                {liveSchedule.statusBadge}
              </Text>
            </View>
            <Text style={styles.liveClockText}>{liveSchedule.currentTimeText}</Text>
            <Text style={styles.liveDetailText}>{liveSchedule.detail}</Text>
          </View>
        </View>

        {/* ── 4 Official Contact Info Cards ── */}
        <View style={styles.infoGrid}>
          {/* Office Location */}
          <View style={styles.infoCard}>
            <View style={styles.infoCardTop}>
              <View style={styles.infoIconWrap}>
                <Feather name="map-pin" size={18} color={isDark ? '#D4AE72' : '#14532D'} />
              </View>
              <View style={styles.infoTag}>
                <Text style={styles.infoTagText}>Walk-In Desk</Text>
              </View>
            </View>
            <Text style={styles.infoLabel}>OFFICE LOCATION</Text>
            <Text style={styles.infoValue}>{office.officeAddress}</Text>
            <TouchableOpacity onPress={() => void openExternal(mapsDirectionsUrl)}>
              <Text style={styles.infoActionLink}>Open in Google Maps ↗</Text>
            </TouchableOpacity>
          </View>

          {/* Phone & Inquiries */}
          <View style={styles.infoCard}>
            <View style={styles.infoCardTop}>
              <View style={styles.infoIconWrap}>
                <Feather name="phone" size={18} color={isDark ? '#D4AE72' : '#14532D'} />
              </View>
              <View style={styles.infoTag}>
                <Text style={styles.infoTagText}>Hotline</Text>
              </View>
            </View>
            <Text style={styles.infoLabel}>PHONE &amp; INQUIRIES</Text>
            <TouchableOpacity onPress={() => void openExternal(cleanTelHref)}>
              <Text style={styles.infoValueLink}>{office.contactNumber}</Text>
            </TouchableOpacity>
            <View style={styles.infoActionsRow}>
              <TouchableOpacity onPress={() => void openExternal(cleanTelHref)}>
                <Text style={styles.infoActionLink}>Call Office</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.copyBtn}
                onPress={() => void handleCopy(office.contactNumber, 'phone')}
              >
                <Text style={styles.copyBtnText}>
                  {copiedField === 'phone' ? '✓ Copied' : 'Copy'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Official Email */}
          <View style={styles.infoCard}>
            <View style={styles.infoCardTop}>
              <View style={styles.infoIconWrap}>
                <Feather name="mail" size={18} color={isDark ? '#D4AE72' : '#14532D'} />
              </View>
              <View style={styles.infoTag}>
                <Text style={styles.infoTagText}>24/7 Inbox</Text>
              </View>
            </View>
            <Text style={styles.infoLabel}>OFFICIAL EMAIL</Text>
            <TouchableOpacity onPress={() => void openExternal(mailtoHref)}>
              <Text style={styles.infoValueLink}>{office.officialEmail}</Text>
            </TouchableOpacity>
            <View style={styles.infoActionsRow}>
              <TouchableOpacity onPress={() => void openExternal(mailtoHref)}>
                <Text style={styles.infoActionLink}>Send Email</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.copyBtn}
                onPress={() => void handleCopy(office.officialEmail, 'email')}
              >
                <Text style={styles.copyBtnText}>
                  {copiedField === 'email' ? '✓ Copied' : 'Copy'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Office Hours (PHT) */}
          <View style={styles.infoCard}>
            <View style={styles.infoCardTop}>
              <View style={styles.infoIconWrap}>
                <Feather name="clock" size={18} color={isDark ? '#D4AE72' : '#14532D'} />
              </View>
              <View style={[styles.miniStatusPill, { backgroundColor: pillBg }]}>
                <View style={[styles.miniDot, { backgroundColor: pillDot }]} />
                <Text style={[styles.miniStatusText, { color: pillText }]}>
                  {liveSchedule.isOpen ? 'Open' : 'Closed'}
                </Text>
              </View>
            </View>
            <Text style={styles.infoLabel}>OFFICE HOURS (PHT)</Text>
            <Text style={styles.infoValue}>{liveSchedule.headline}</Text>
            <Text style={styles.infoSubNote}>{liveSchedule.detail}</Text>
          </View>
        </View>

        {/* ── 2-Column Main Row: Weekly Schedule + Municipal Hall & Cemetery Office Map ── */}
        <View style={styles.mainGrid}>
          {/* Left Panel: Real-Time Weekly Operating Hours */}
          <View style={styles.panelCard}>
            <View style={styles.panelHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardEyebrow}>REAL-TIME SCHEDULE (PHT)</Text>
                <Text style={styles.panelTitle}>Opening &amp; Closing Hours</Text>
              </View>
              <View style={[styles.miniStatusPill, { backgroundColor: pillBg }]}>
                <View style={[styles.miniDot, { backgroundColor: pillDot }]} />
                <Text style={[styles.miniStatusText, { color: pillText }]}>
                  {liveSchedule.statusBadge}
                </Text>
              </View>
            </View>

            <View style={styles.scheduleList}>
              {WEEKLY_SCHEDULE.map((row) => {
                const isToday = liveSchedule.dayIndex === row.dayIndex;
                return (
                  <View
                    key={row.day}
                    style={[
                      styles.scheduleRow,
                      isToday && styles.scheduleRowToday,
                      !row.isOpenDay && styles.scheduleRowWeekend,
                    ]}
                  >
                    <View style={styles.scheduleDayWrap}>
                      <Text style={styles.scheduleDay}>{row.day}</Text>
                      {isToday && (
                        <View style={styles.todayTag}>
                          <Text style={styles.todayTagText}>Today</Text>
                        </View>
                      )}
                    </View>
                    <Text
                      style={[
                        styles.scheduleHours,
                        !row.isOpenDay && styles.scheduleHoursClosed,
                      ]}
                    >
                      {row.hours}
                    </Text>
                  </View>
                );
              })}
            </View>

            <Text style={styles.scheduleFootNote}>
              Cemetery grounds remain open for family visits daily. Administrative office desk is
              open Mon–Fri, 8:00 AM – 5:00 PM and closed on weekends &amp; holidays.
            </Text>
          </View>

          {/* Right Panel: Municipal Hall & Cemetery Office Map + Visit Notes */}
          <View style={styles.panelCard}>
            <View style={styles.panelHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardEyebrow}>VISIT US IN PERSON</Text>
                <Text style={styles.panelTitle}>Municipal Hall &amp; Cemetery Office</Text>
              </View>
              <TouchableOpacity
                style={styles.directionsBtn}
                onPress={() => void openExternal(mapsDirectionsUrl)}
                activeOpacity={0.8}
              >
                <Text style={styles.directionsBtnText}>Directions ↗</Text>
              </TouchableOpacity>
            </View>

            {/* Map Embed (Web iframe) or Tappable Map Preview Card (Native iOS/Android) */}
            {Platform.OS === 'web' ? (
              <View style={styles.mapFrameWrap}>
                {React.createElement('iframe', {
                  title: 'Jasaan Municipal Cemetery Office Map',
                  src: mapsEmbedUrl,
                  style: { width: '100%', height: 220, border: 0, display: 'block' },
                  loading: 'lazy',
                  referrerPolicy: 'no-referrer-when-downgrade',
                })}
              </View>
            ) : (
              <TouchableOpacity
                style={styles.nativeMapCard}
                onPress={() => void openExternal(mapsDirectionsUrl)}
                activeOpacity={0.85}
              >
                <View style={styles.nativeMapPinBadge}>
                  <Feather name="map-pin" size={22} color="#FFFFFF" />
                </View>
                <Text style={styles.nativeMapTitle}>Jasaan Municipal Hall · MEEDO</Text>
                <Text style={styles.nativeMapSub} numberOfLines={2}>
                  {office.officeAddress}
                </Text>
                <View style={styles.nativeMapCta}>
                  <Feather name="navigation" size={13} color="#FFFFFF" />
                  <Text style={styles.nativeMapCtaText}>Open in Google Maps</Text>
                </View>
              </TouchableOpacity>
            )}

            {/* Visit Notes (Exact match with web) */}
            <View style={styles.visitNotes}>
              <View style={styles.visitNoteItem}>
                <Text style={styles.visitBullet}>•</Text>
                <Text style={styles.visitNoteText}>
                  <Text style={styles.visitNoteStrong}>Desk Location:</Text> Municipal Economic
                  Enterprises Development Office (MEEDO), Jasaan Municipal Hall
                </Text>
              </View>
              <View style={styles.visitNoteItem}>
                <Text style={styles.visitBullet}>•</Text>
                <Text style={styles.visitNoteText}>
                  <Text style={styles.visitNoteStrong}>Enterprises Under MEEDO:</Text> Jasaan
                  Municipal Cemetery &amp; LGU Jasaan Water Supply System (Jasaan, Misamis
                  Oriental)
                </Text>
              </View>
              <View style={styles.visitNoteItem}>
                <Text style={styles.visitBullet}>•</Text>
                <Text style={styles.visitNoteText}>
                  <Text style={styles.visitNoteStrong}>What to Bring:</Text> Valid ID, Inquiry Ref
                  Code, Death Certificate, or Official Receipt
                </Text>
              </View>
            </View>
          </View>
        </View>

        {/* ── Quick Citizen Services (3-Card Section) ── */}
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHeader}>
            <Text style={styles.cardEyebrow}>SELF-SERVICE PORTAL</Text>
            <Text style={styles.sectionTitle}>
              Quick Citizen <Text style={styles.sectionTitleSpan}>Services</Text>
            </Text>
          </View>

          <View style={styles.servicesGrid}>
            {QUICK_SERVICES.map((svc) => (
              <TouchableOpacity
                key={svc.screen}
                style={styles.serviceCard}
                onPress={() => onNavigate?.(svc.screen)}
                activeOpacity={0.82}
              >
                <View style={styles.serviceCardTop}>
                  <View style={styles.serviceIconWrap}>
                    <Feather name={svc.icon} size={18} color={isDark ? '#D4AE72' : '#14532D'} />
                  </View>
                  <Feather name="arrow-right" size={16} color={isDark ? '#D4AE72' : '#347B58'} />
                </View>
                <Text style={styles.serviceTitle}>{svc.title}</Text>
                <Text style={styles.serviceDesc}>{svc.desc}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* ── Frequently Asked Questions ── */}
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHeader}>
            <Text style={styles.cardEyebrow}>HELP CENTER</Text>
            <Text style={styles.sectionTitle}>
              Frequently Asked <Text style={styles.sectionTitleSpan}>Questions</Text>
            </Text>
          </View>

          <View style={styles.faqList}>
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <View key={item.q} style={[styles.faqItem, isOpen && styles.faqItemOpen]}>
                  <TouchableOpacity
                    style={styles.faqTrigger}
                    onPress={() => setOpenFaq(isOpen ? null : idx)}
                    activeOpacity={0.78}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: isOpen }}
                  >
                    <Text style={styles.faqQuestion}>{item.q}</Text>
                    <Feather
                      name={isOpen ? 'chevron-up' : 'chevron-down'}
                      size={18}
                      color={isDark ? '#D4AE72' : '#14532D'}
                    />
                  </TouchableOpacity>
                  {isOpen && <Text style={styles.faqAnswer}>{item.a}</Text>}
                </View>
              );
            })}
          </View>
        </View>

        {/* ── Consistent Portal Footer ── */}
        <View style={styles.footer}>
          <Text style={styles.footerText}>
            Eternal Rest · Jasaan  |  Municipality of Jasaan Cemetery Portal  |  Contact Us
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

const getStyles = (colors: any, isDark: boolean, isWide: boolean) => {
  const emerald = '#14532D';
  const sage = '#347B58';
  const brass = isDark ? '#D4AE72' : '#C59B5F';
  const brassText = isDark ? '#E4C58F' : '#8B652A';

  return StyleSheet.create({
    container: {
      flex: 1,
    },
    contentContainer: {
      paddingBottom: 38,
    },
    pageShell: {
      width: '100%',
      maxWidth: 1020,
      alignSelf: 'center',
    },

    /* ── Hero Header ── */
    pageHeader: {
      alignItems: 'center',
      paddingTop: 30,
      paddingHorizontal: 18,
      paddingBottom: 20,
    },
    eyebrow: {
      fontSize: 10,
      fontWeight: '700',
      letterSpacing: 2.2,
      color: brassText,
      textAlign: 'center',
      textTransform: 'uppercase',
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    pageTitle: {
      fontSize: isWide ? 32 : 26,
      fontWeight: '700',
      color: colors.text,
      textAlign: 'center',
      marginTop: 8,
      letterSpacing: 0.6,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    pageTitleEm: {
      color: isDark ? '#D4AE72' : sage,
      fontStyle: 'italic',
    },
    headerDivider: {
      width: 72,
      height: 2,
      backgroundColor: brass,
      marginTop: 12,
      marginBottom: 14,
      borderRadius: 1,
    },
    headerSubtitle: {
      fontSize: 13.5,
      lineHeight: 21,
      color: colors.textMuted,
      textAlign: 'center',
      maxWidth: 740,
    },
    subtitleStrong: {
      fontWeight: '700',
      color: colors.text,
    },

    /* Live Real-Time Status Strip */
    liveBanner: {
      marginTop: 18,
      width: '100%',
      maxWidth: 780,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.goldBorder,
      borderRadius: 14,
      paddingVertical: 12,
      paddingHorizontal: 14,
      alignItems: 'center',
      gap: 6,
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: isDark ? 0.22 : 0.05,
      shadowRadius: 10,
      elevation: 2,
    },
    livePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 4,
      paddingHorizontal: 11,
      borderRadius: 999,
    },
    liveDot: {
      width: 7,
      height: 7,
      borderRadius: 3.5,
    },
    livePillText: {
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.4,
    },
    liveClockText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.text,
      textAlign: 'center',
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    liveDetailText: {
      fontSize: 11.5,
      color: colors.textMuted,
      textAlign: 'center',
    },

    /* ── 4 Contact Info Cards ── */
    infoGrid: {
      paddingHorizontal: 16,
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 12,
      justifyContent: 'space-between',
    },
    infoCard: {
      width: isWide ? '48.8%' : '100%',
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
      borderRadius: 14,
      padding: 16,
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: isDark ? 0.2 : 0.04,
      shadowRadius: 10,
      elevation: 1,
    },
    infoCardTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 12,
    },
    infoIconWrap: {
      width: 38,
      height: 38,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.35)' : '#E8F3ED',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(212, 174, 114, 0.3)' : '#C4DFCF',
      alignItems: 'center',
      justifyContent: 'center',
    },
    infoTag: {
      paddingVertical: 3,
      paddingHorizontal: 9,
      borderRadius: 999,
      backgroundColor: colors.appBg,
      borderWidth: 1,
      borderColor: colors.divider,
    },
    infoTagText: {
      fontSize: 10,
      fontWeight: '700',
      color: colors.textMuted,
    },
    infoLabel: {
      fontSize: 10,
      fontWeight: '700',
      letterSpacing: 1,
      color: brassText,
    },
    infoValue: {
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
      color: colors.text,
      marginTop: 5,
    },
    infoValueLink: {
      fontSize: 15,
      fontWeight: '700',
      color: isDark ? '#D4AE72' : emerald,
      marginTop: 5,
    },
    infoSubNote: {
      fontSize: 11.5,
      lineHeight: 17,
      color: colors.textMuted,
      marginTop: 6,
    },
    infoActionsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 12,
    },
    infoActionLink: {
      fontSize: 12.5,
      fontWeight: '700',
      color: isDark ? '#D4AE72' : emerald,
      marginTop: 10,
    },
    copyBtn: {
      paddingVertical: 5,
      paddingHorizontal: 11,
      borderRadius: 8,
      backgroundColor: colors.appBg,
      borderWidth: 1,
      borderColor: colors.divider,
      marginTop: 10,
    },
    copyBtnText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: colors.text,
    },
    miniStatusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingVertical: 4,
      paddingHorizontal: 9,
      borderRadius: 999,
    },
    miniDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    miniStatusText: {
      fontSize: 10.5,
      fontWeight: '700',
    },

    /* ── 2-Column Main Row: Schedule + Map ── */
    mainGrid: {
      paddingHorizontal: 16,
      marginTop: 16,
      flexDirection: isWide ? 'row' : 'column',
      gap: 14,
    },
    panelCard: {
      flex: isWide ? 1 : undefined,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
      borderTopWidth: 2.5,
      borderTopColor: brass,
      borderRadius: 16,
      padding: 16,
      gap: 12,
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: isDark ? 0.22 : 0.05,
      shadowRadius: 12,
      elevation: 2,
    },
    panelHeader: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 10,
    },
    cardEyebrow: {
      fontSize: 9.5,
      fontWeight: '700',
      letterSpacing: 1.4,
      color: brassText,
      textTransform: 'uppercase',
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    panelTitle: {
      fontSize: 18,
      fontWeight: '700',
      color: colors.text,
      marginTop: 3,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    scheduleList: {
      borderWidth: 1,
      borderColor: colors.divider,
      borderRadius: 10,
      overflow: 'hidden',
    },
    scheduleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.divider,
      backgroundColor: colors.cardBg,
    },
    scheduleRowToday: {
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.35)' : '#EBF5EF',
    },
    scheduleRowWeekend: {
      opacity: 0.85,
    },
    scheduleDayWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    scheduleDay: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text,
    },
    todayTag: {
      paddingVertical: 2,
      paddingHorizontal: 7,
      borderRadius: 999,
      backgroundColor: emerald,
    },
    todayTagText: {
      fontSize: 9.5,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    scheduleHours: {
      fontSize: 12,
      fontWeight: '600',
      color: isDark ? '#86EFAC' : emerald,
    },
    scheduleHoursClosed: {
      color: colors.boneDim,
      fontWeight: '500',
    },
    scheduleFootNote: {
      fontSize: 11.5,
      lineHeight: 17,
      color: colors.textMuted,
    },

    /* Map & Visit Notes */
    directionsBtn: {
      paddingVertical: 6,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.4)' : '#E8F3ED',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(212, 174, 114, 0.4)' : '#C4DFCF',
    },
    directionsBtnText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: isDark ? '#D4AE72' : emerald,
    },
    mapFrameWrap: {
      width: '100%',
      height: 220,
      borderRadius: 12,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: colors.divider,
      backgroundColor: colors.appBg,
    },
    nativeMapCard: {
      borderRadius: 12,
      padding: 18,
      backgroundColor: isDark ? '#0D2317' : '#ECF5F0',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(212, 174, 114, 0.35)' : '#C4DFCF',
      alignItems: 'center',
      gap: 8,
    },
    nativeMapPinBadge: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: emerald,
      alignItems: 'center',
      justifyContent: 'center',
    },
    nativeMapTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text,
      textAlign: 'center',
    },
    nativeMapSub: {
      fontSize: 12,
      color: colors.textMuted,
      textAlign: 'center',
      lineHeight: 17,
    },
    nativeMapCta: {
      marginTop: 4,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 999,
      backgroundColor: emerald,
    },
    nativeMapCtaText: {
      color: '#FFFFFF',
      fontSize: 12,
      fontWeight: '700',
    },
    visitNotes: {
      gap: 8,
    },
    visitNoteItem: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
    },
    visitBullet: {
      fontSize: 14,
      color: brass,
      fontWeight: '700',
      lineHeight: 18,
    },
    visitNoteText: {
      flex: 1,
      fontSize: 12,
      lineHeight: 18,
      color: colors.textMuted,
    },
    visitNoteStrong: {
      fontWeight: '700',
      color: colors.text,
    },

    /* ── Quick Citizen Services ── */
    sectionBlock: {
      paddingHorizontal: 16,
      marginTop: 26,
    },
    sectionHeader: {
      alignItems: 'center',
      marginBottom: 14,
    },
    sectionTitle: {
      fontSize: 21,
      fontWeight: '700',
      color: colors.text,
      marginTop: 4,
      textAlign: 'center',
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    sectionTitleSpan: {
      color: isDark ? '#D4AE72' : sage,
    },
    servicesGrid: {
      flexDirection: isWide ? 'row' : 'column',
      gap: 12,
    },
    serviceCard: {
      flex: isWide ? 1 : undefined,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
      borderRadius: 14,
      padding: 16,
      gap: 8,
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: isDark ? 0.2 : 0.04,
      shadowRadius: 10,
      elevation: 1,
    },
    serviceCardTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    serviceIconWrap: {
      width: 38,
      height: 38,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.35)' : '#E8F3ED',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(212, 174, 114, 0.3)' : '#C4DFCF',
      alignItems: 'center',
      justifyContent: 'center',
    },
    serviceTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    serviceDesc: {
      fontSize: 12.5,
      lineHeight: 18,
      color: colors.textMuted,
    },

    /* ── FAQ Accordion ── */
    faqList: {
      gap: 10,
    },
    faqItem: {
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
      borderRadius: 12,
      paddingHorizontal: 15,
    },
    faqItemOpen: {
      borderColor: colors.goldBorder,
    },
    faqTrigger: {
      minHeight: 52,
      paddingVertical: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    faqQuestion: {
      flex: 1,
      fontSize: 13.5,
      fontWeight: '700',
      color: colors.text,
      lineHeight: 19,
    },
    faqAnswer: {
      fontSize: 12.5,
      lineHeight: 20,
      color: colors.textMuted,
      paddingBottom: 14,
    },

    /* ── Footer ── */
    footer: {
      marginTop: 28,
      paddingVertical: 18,
      paddingHorizontal: 16,
      borderTopWidth: 1,
      borderTopColor: colors.divider,
      alignItems: 'center',
    },
    footerText: {
      fontSize: 10,
      letterSpacing: 0.7,
      color: colors.boneDim,
      textAlign: 'center',
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
  });
};
