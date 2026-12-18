import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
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

interface ContactInfo {
  systemName: string;
  contactNumber: string;
  officialEmail: string;
  officeAddress: string;
}

interface OfficeSchedule {
  dayIndex: number;
  dayName: string;
  timeText: string;
  isOpen: boolean;
  headline: string;
  detail: string;
  status: string;
}

const DEFAULT_CONTACT: ContactInfo = {
  systemName: 'Eternal Rest — Jasaan Municipal Cemetery',
  contactNumber: '+63 88 888 0000',
  officialEmail: 'cemetery@jasaan.gov.ph',
  officeAddress:
    'MEEDO (Municipal Economic Enterprises Development Office), Municipal Hall, Jasaan, Misamis Oriental',
};

const OFFICE_HOURS = [
  { day: 'Monday', hours: '8:00 AM – 5:00 PM', dayIndex: 1 },
  { day: 'Tuesday', hours: '8:00 AM – 5:00 PM', dayIndex: 2 },
  { day: 'Wednesday', hours: '8:00 AM – 5:00 PM', dayIndex: 3 },
  { day: 'Thursday', hours: '8:00 AM – 5:00 PM', dayIndex: 4 },
  { day: 'Friday', hours: '8:00 AM – 5:00 PM', dayIndex: 5 },
  { day: 'Saturday', hours: 'Closed (Weekend)', dayIndex: 6 },
  { day: 'Sunday', hours: 'Closed (Weekend)', dayIndex: 0 },
];

const FAQ_ITEMS = [
  {
    question: 'What are the cemetery office hours?',
    answer:
      'MEEDO operates Monday to Friday, 8:00 AM to 5:00 PM Philippine Time, and is closed on weekends and official holidays. The cemetery grounds remain accessible to visitors daily.',
  },
  {
    question: 'Can I submit a request outside office hours?',
    answer:
      'Yes. Submit an online inquiry at any time. Requests received after 5:00 PM or on weekends are queued for staff review on the next business day.',
  },
  {
    question: 'How do I submit a burial or transfer request?',
    answer:
      'Use the Inquiries module to submit a request. Verify your email, provide the required details, and upload a death certificate or choose to bring it to the office.',
  },
  {
    question: 'How can I locate a grave?',
    answer:
      'Search by deceased name or plot reference in Grave Mapping to view cemetery layouts and plot details.',
  },
];

function getOfficeSchedule(now: Date): OfficeSchedule {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const weekday = parts.find((part) => part.type === 'weekday')?.value ?? 'Mon';
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0') % 24;
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0');
  const dayIndex = ({ Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 } as const)[
    weekday as 'Sun' | 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'
  ] ?? 1;
  const timeText = `${new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(now)} PHT`;
  const minutesNow = hour * 60 + minute;
  const isWeekday = dayIndex >= 1 && dayIndex <= 5;

  if (isWeekday && minutesNow >= 480 && minutesNow < 1020) {
    const remaining = 1020 - minutesNow;
    const detail = `Closes today at 5:00 PM (${Math.floor(remaining / 60)}h ${remaining % 60}m remaining)`;
    return {
      dayIndex,
      dayName: OFFICE_HOURS.find((row) => row.dayIndex === dayIndex)?.day ?? 'Today',
      timeText,
      isOpen: true,
      headline: remaining <= 60 ? `Open · Closes in ${remaining} minutes` : 'Open Now · 8:00 AM – 5:00 PM',
      detail,
      status: remaining <= 60 ? 'Closing Soon' : 'Open Now',
    };
  }

  const isWeekend = !isWeekday;
  const nextOpen = isWeekend
    ? 'Opens Monday at 8:00 AM'
    : minutesNow < 480
      ? 'Opens today at 8:00 AM'
      : dayIndex === 5
        ? 'Opens Monday at 8:00 AM'
        : 'Opens tomorrow at 8:00 AM';
  return {
    dayIndex,
    dayName: OFFICE_HOURS.find((row) => row.dayIndex === dayIndex)?.day ?? 'Today',
    timeText,
    isOpen: false,
    headline: isWeekend ? 'Closed for the Weekend' : `Closed · ${nextOpen}`,
    detail: isWeekend ? 'Office is closed on Saturdays and Sundays.' : nextOpen,
    status: isWeekend ? 'Closed · Weekend' : 'Closed Now',
  };
}

export default function ContactUs({ baseUrl, theme = 'light', onNavigate }: ScreenProps) {
  const colors = themeColors[theme];
  const [office, setOffice] = useState(DEFAULT_CONTACT);
  const [schedule, setSchedule] = useState(() => getOfficeSchedule(new Date()));
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [copied, setCopied] = useState<'phone' | 'email' | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadContactInfo = useCallback(async () => {
    const response = await fetch(`${baseUrl}/api/settings/public`, { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`Could not load contact details (${response.status}).`);
    }
    const settings = await response.json();
    setOffice({
      systemName: settings.systemName?.trim() || DEFAULT_CONTACT.systemName,
      contactNumber: settings.contactNumber?.trim() || DEFAULT_CONTACT.contactNumber,
      officialEmail: settings.officialEmail?.trim() || DEFAULT_CONTACT.officialEmail,
      officeAddress: settings.officeAddress?.trim() || DEFAULT_CONTACT.officeAddress,
    });
  }, [baseUrl]);

  useEffect(() => {
    loadContactInfo().catch((error) => console.error('Could not load contact details:', error));
    const timer = setInterval(() => setSchedule(getOfficeSchedule(new Date())), 1000);
    return () => clearInterval(timer);
  }, [loadContactInfo]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await loadContactInfo();
    } catch (error) {
      Alert.alert(
        'Unable to refresh',
        error instanceof Error ? error.message : 'Please try again.',
      );
    } finally {
      setRefreshing(false);
    }
  };

  const copyValue = async (value: string, field: 'phone' | 'email') => {
    try {
      await Clipboard.setStringAsync(value);
      setCopied(field);
      setTimeout(() => setCopied(null), 2000);
    } catch (error) {
      Alert.alert(
        'Unable to copy',
        error instanceof Error ? error.message : 'Clipboard access failed.',
      );
    }
  };

  const openLink = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch (error) {
      Alert.alert(
        'Unable to open link',
        error instanceof Error ? error.message : 'No app is available to open this link.',
      );
    }
  };

  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(office.officeAddress)}`;
  const phoneUrl = `tel:${office.contactNumber.replace(/[^0-9+]/g, '')}`;
  const emailUrl = `mailto:${office.officialEmail}`;

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.appBg }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.gold} />
      }
    >
      <View style={styles.pageHeader}>
        <Text style={[styles.eyebrow, { color: colors.gold }]}>ETERNAL REST — MUNICIPALITY OF JASAAN</Text>
        <Text style={[styles.title, { color: colors.text }]}>CONTACT OUR OFFICE</Text>
        <Text style={[styles.subtitle, { color: colors.textMuted }]}>
          Connect with MEEDO for burial assistance, plot records, rental payments, or visitor guidance.
        </Text>
        <View style={[styles.liveBanner, { backgroundColor: colors.cardBg, borderColor: colors.goldBorder }]}>
          <View
            style={[
              styles.statusDot,
              { backgroundColor: schedule.isOpen ? '#347B58' : '#9A743B' },
            ]}
          />
          <View style={styles.liveCopy}>
            <Text style={[styles.statusText, { color: colors.text }]}>{schedule.status}</Text>
            <Text style={[styles.liveDetail, { color: colors.textMuted }]}>{schedule.detail}</Text>
          </View>
          <Text style={[styles.liveTime, { color: colors.textDim }]}>{schedule.timeText}</Text>
        </View>
      </View>

      <View style={styles.infoGrid}>
        <View style={[styles.infoCard, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
          <View style={[styles.iconWrap, { backgroundColor: colors.goldHover }]}>
            <Feather name="map-pin" size={18} color={colors.gold} />
          </View>
          <Text style={[styles.cardLabel, { color: colors.textDim }]}>OFFICE LOCATION</Text>
          <Text style={[styles.cardValue, { color: colors.text }]}>{office.officeAddress}</Text>
          <TouchableOpacity onPress={() => openLink(mapsUrl)}>
            <Text style={[styles.actionText, { color: colors.gold }]}>Open in Google Maps ↗</Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.infoCard, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
          <View style={[styles.iconWrap, { backgroundColor: colors.goldHover }]}>
            <Feather name="phone" size={18} color={colors.gold} />
          </View>
          <Text style={[styles.cardLabel, { color: colors.textDim }]}>PHONE & INQUIRIES</Text>
          <Text style={[styles.cardValue, { color: colors.text }]}>{office.contactNumber}</Text>
          <View style={styles.actionRow}>
            <TouchableOpacity onPress={() => openLink(phoneUrl)}>
              <Text style={[styles.actionText, { color: colors.gold }]}>Call Office</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => copyValue(office.contactNumber, 'phone')}>
              <Text style={[styles.actionText, { color: colors.gold }]}>
                {copied === 'phone' ? '✓ Copied' : 'Copy'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={[styles.infoCard, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
          <View style={[styles.iconWrap, { backgroundColor: colors.goldHover }]}>
            <Feather name="mail" size={18} color={colors.gold} />
          </View>
          <Text style={[styles.cardLabel, { color: colors.textDim }]}>OFFICIAL EMAIL</Text>
          <Text style={[styles.cardValue, { color: colors.text }]}>{office.officialEmail}</Text>
          <View style={styles.actionRow}>
            <TouchableOpacity onPress={() => openLink(emailUrl)}>
              <Text style={[styles.actionText, { color: colors.gold }]}>Send Email</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => copyValue(office.officialEmail, 'email')}>
              <Text style={[styles.actionText, { color: colors.gold }]}>
                {copied === 'email' ? '✓ Copied' : 'Copy'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={[styles.infoCard, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
          <View style={[styles.iconWrap, { backgroundColor: colors.goldHover }]}>
            <Feather name="clock" size={18} color={colors.gold} />
          </View>
          <Text style={[styles.cardLabel, { color: colors.textDim }]}>OFFICE HOURS (PHT)</Text>
          <Text style={[styles.cardValue, { color: colors.text }]}>{schedule.headline}</Text>
          <Text style={[styles.secondary, { color: colors.textMuted }]}>{schedule.detail}</Text>
        </View>
      </View>

      <View style={[styles.sectionCard, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
        <Text style={[styles.sectionEyebrow, { color: colors.gold }]}>REAL-TIME SCHEDULE (PHT)</Text>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>Opening & Closing Hours</Text>
        {OFFICE_HOURS.map((row) => (
          <View
            key={row.day}
            style={[
              styles.scheduleRow,
              { borderBottomColor: colors.divider },
              schedule.dayIndex === row.dayIndex && { backgroundColor: colors.goldHover },
            ]}
          >
            <Text style={[styles.scheduleDay, { color: colors.text }]}>
              {row.day}{schedule.dayIndex === row.dayIndex ? ' · Today' : ''}
            </Text>
            <Text style={[styles.scheduleHours, { color: colors.textMuted }]}>{row.hours}</Text>
          </View>
        ))}
        <Text style={[styles.secondary, { color: colors.textMuted }]}>
          Cemetery grounds remain open for family visits daily. The administrative office is closed on weekends and holidays.
        </Text>
      </View>

      <View style={[styles.sectionCard, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
        <Text style={[styles.sectionEyebrow, { color: colors.gold }]}>SELF-SERVICE PORTAL</Text>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>Quick Citizen Services</Text>
        {[
          { icon: 'file-text' as const, label: 'Submit Formal Inquiry', screen: 'inquiries' as const },
          { icon: 'map' as const, label: 'Interactive Grave Mapping', screen: 'mapping' as const },
          { icon: 'bell' as const, label: 'Public Announcements', screen: 'announcements' as const },
        ].map((item) => (
          <TouchableOpacity
            key={item.screen}
            style={[styles.serviceRow, { borderColor: colors.divider }]}
            onPress={() => onNavigate?.(item.screen)}
          >
            <Feather name={item.icon} size={18} color={colors.gold} />
            <Text style={[styles.serviceText, { color: colors.text }]}>{item.label}</Text>
            <Feather name="arrow-up-right" size={16} color={colors.textDim} />
          </TouchableOpacity>
        ))}
      </View>

      <View style={[styles.sectionCard, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
        <Text style={[styles.sectionEyebrow, { color: colors.gold }]}>HELP CENTER</Text>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>Frequently Asked Questions</Text>
        {FAQ_ITEMS.map((item, index) => {
          const expanded = openFaq === index;
          return (
            <View key={item.question} style={[styles.faqItem, { borderBottomColor: colors.divider }]}>
              <TouchableOpacity
                style={styles.faqTrigger}
                onPress={() => setOpenFaq(expanded ? null : index)}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
              >
                <Text style={[styles.faqQuestion, { color: colors.text }]}>{item.question}</Text>
                <Feather name={expanded ? 'minus' : 'plus'} size={18} color={colors.gold} />
              </TouchableOpacity>
              {expanded && (
                <Text style={[styles.faqAnswer, { color: colors.textMuted }]}>{item.answer}</Text>
              )}
            </View>
          );
        })}
      </View>

      <Text style={[styles.footer, { color: colors.textDim }]}>
        {office.systemName} · Municipality of Jasaan
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 32 },
  pageHeader: { padding: 20, paddingTop: 28 },
  eyebrow: { fontSize: 10, fontWeight: '700', letterSpacing: 1.4, textAlign: 'center' },
  title: { fontSize: 25, fontWeight: '600', textAlign: 'center', marginTop: 10 },
  subtitle: { fontSize: 13, lineHeight: 20, textAlign: 'center', marginTop: 10 },
  liveBanner: { flexDirection: 'row', alignItems: 'center', gap: 9, borderWidth: 1, borderRadius: 10, padding: 12, marginTop: 18 },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  liveCopy: { flex: 1 },
  statusText: { fontSize: 12, fontWeight: '700' },
  liveDetail: { fontSize: 10, marginTop: 3 },
  liveTime: { fontSize: 9, maxWidth: 100, textAlign: 'right' },
  infoGrid: { paddingHorizontal: 16, gap: 12 },
  infoCard: { borderWidth: 1, borderRadius: 10, padding: 16 },
  iconWrap: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  cardLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  cardValue: { fontSize: 14, lineHeight: 20, fontWeight: '600', marginTop: 7 },
  actionText: { fontSize: 12, fontWeight: '700', marginTop: 12 },
  actionRow: { flexDirection: 'row', justifyContent: 'space-between' },
  secondary: { fontSize: 12, lineHeight: 18, marginTop: 10 },
  sectionCard: { borderWidth: 1, borderRadius: 10, marginHorizontal: 16, marginTop: 16, padding: 16 },
  sectionEyebrow: { fontSize: 9, fontWeight: '700', letterSpacing: 1.4 },
  sectionTitle: { fontSize: 19, fontWeight: '600', marginTop: 6, marginBottom: 12 },
  scheduleRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 11, paddingHorizontal: 8, borderBottomWidth: 1 },
  scheduleDay: { fontSize: 12, fontWeight: '600' },
  scheduleHours: { fontSize: 11 },
  serviceRow: { minHeight: 48, borderTopWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  serviceText: { flex: 1, fontSize: 13, fontWeight: '600' },
  faqItem: { borderBottomWidth: 1 },
  faqTrigger: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 12 },
  faqQuestion: { flex: 1, fontSize: 13, fontWeight: '600', lineHeight: 19 },
  faqAnswer: { fontSize: 12, lineHeight: 19, paddingBottom: 14, paddingRight: 20 },
  footer: { fontSize: 10, textAlign: 'center', marginTop: 22, paddingHorizontal: 20 },
});
