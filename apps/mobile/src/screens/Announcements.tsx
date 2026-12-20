import React, { useState, useEffect } from 'react';
import {
  Animated,
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Platform,
  RefreshControl,
  useWindowDimensions,
} from 'react-native';
import RenderHTML from 'react-native-render-html';
import { themeColors, Theme } from '../../App';

interface ScreenProps {
  baseUrl: string;
  theme?: Theme;
}

interface Announcement {
  id: number;
  title: string;
  category: string;
  badge?: string | null;
  date: string;
  content: string;
  status?: string;
  visibility?: string;
  validFrom?: string | null;
  validUntil?: string | null;
}

export default function Announcements({ baseUrl, theme = 'dark' }: ScreenProps) {
  const colors = themeColors[theme];
  const styles = getStyles(colors);
  const { width } = useWindowDimensions();
  const [currentFilter, setCurrentFilter] = useState('all');
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [toastMsg, setToastMsg] = useState('');
  const [showToast, setShowToast] = useState(false);
  const emptyPulse = React.useRef(new Animated.Value(0)).current;
  const waitingBounce = React.useRef(new Animated.Value(0)).current;
  const spinnerRotation = React.useRef(new Animated.Value(0)).current;

  const triggerToast = (msg: string) => {
    setToastMsg(msg);
    setShowToast(true);
    setTimeout(() => {
      setShowToast(false);
    }, 2000);
  };

  const loadAnnouncements = async (incrementViews = false, showIndicator = true) => {
    try {
      if (showIndicator) setLoading(true);
      const response = await fetch(`${baseUrl}/api/announcements?incrementViews=${incrementViews}`);
      const data = await response.json();
      if (data.success && data.announcements) {
        setAnnouncements(data.announcements);
      }
    } catch (e) {
      console.error('Error fetching announcements on mobile:', e);
    } finally {
      if (showIndicator) setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadAnnouncements(false, false);
    setRefreshing(false);
  };

  useEffect(() => {
    loadAnnouncements(true, true);

    // 30-second polling for real-time synchronization
    const interval = setInterval(() => {
      loadAnnouncements(false, false);
    }, 30000);

    return () => clearInterval(interval);
  }, []);

  const formatDate = (dateString: string) => {
    if (!dateString) return '-';
    try {
      const options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'long', day: 'numeric' };
      return new Date(dateString).toLocaleDateString('en-US', options);
    } catch (e) {
      return dateString;
    }
  };

  const timeAgo = (dateString: string) => {
    try {
      const date = new Date(dateString);
      const now = new Date();
      const diffMs = now.getTime() - date.getTime();
      const diffMins = Math.floor(diffMs / 60000);
      const diffHours = Math.floor(diffMins / 60);
      const diffDays = Math.floor(diffHours / 24);

      if (diffMins < 1) return 'Just now';
      if (diffMins < 60) return `${diffMins} min${diffMins > 1 ? 's' : ''} ago`;
      if (diffHours < 24) return `${diffHours} hr${diffHours > 1 ? 's' : ''} ago`;
      if (diffDays < 7) return `${diffDays} day${diffDays > 1 ? 's' : ''} ago`;
      return formatDate(dateString);
    } catch (e) {
      return '';
    }
  };

  const normalizeCategory = (category: string) => {
    const value = category.toLowerCase().trim();
    if (value.startsWith('event')) return 'event';
    if (value.startsWith('holiday')) return 'holiday';
    if (value.startsWith('notice')) return 'notice';
    if (value.startsWith('maint')) return 'maintenance';
    if (value.startsWith('emerg')) return 'emergency';
    if (value.startsWith('general') || value.startsWith('info')) return 'general';
    return value || 'general';
  };

  const categoryLabel = (category: string) => {
    switch (category) {
      case 'all': return 'ALL POSTS';
      case 'event': return 'EVENTS';
      case 'notice': return 'NOTICES';
      case 'holiday': return 'HOLIDAYS';
      case 'maintenance': return 'MAINTENANCE';
      case 'emergency': return 'EMERGENCIES';
      case 'general': return 'GENERAL';
      default: return category.toUpperCase();
    }
  };

  const formatSchedule = (from?: string | null, until?: string | null) => {
    const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
    if (from && until) {
      return `${new Date(from).toLocaleDateString('en-US', options)} – ${new Date(until).toLocaleDateString('en-US', options)}`;
    }
    if (from) return `Starting ${new Date(from).toLocaleDateString('en-US', options)}`;
    if (until) return `Until ${new Date(until).toLocaleDateString('en-US', options)}`;
    return null;
  };

  const publicAnnouncements = announcements.filter(
    (announcement) => (announcement.status || 'active').toLowerCase() === 'active',
  );
  const categories = [
    'all',
    ...Array.from(new Set(publicAnnouncements.map((announcement) => normalizeCategory(announcement.category)))),
  ];

  const filteredAnnouncements = announcements.filter(a => {
    if ((a.status || 'active').toLowerCase() !== 'active') return false;
    return currentFilter === 'all' || normalizeCategory(a.category) === currentFilter;
  });

  useEffect(() => {
    if (loading || publicAnnouncements.length > 0) return;
    emptyPulse.setValue(0);
    waitingBounce.setValue(0);
    spinnerRotation.setValue(0);
    Animated.loop(
      Animated.timing(emptyPulse, {
        toValue: 1,
        duration: 2000,
        useNativeDriver: true,
      }),
    ).start();
    Animated.loop(
      Animated.sequence([
        Animated.timing(waitingBounce, { toValue: -10, duration: 1000, useNativeDriver: true }),
        Animated.timing(waitingBounce, { toValue: 0, duration: 1000, useNativeDriver: true }),
      ]),
    ).start();
    Animated.loop(
      Animated.timing(spinnerRotation, {
        toValue: 1,
        duration: 900,
        useNativeDriver: true,
      }),
    ).start();
  }, [loading, publicAnnouncements.length, emptyPulse, waitingBounce, spinnerRotation]);

  return (
    <View style={[styles.container, { backgroundColor: colors.appBg }]}>
      {/* Header Info */}
      <View style={[styles.annHeader, { borderBottomColor: colors.goldBorder }]}>
        <Text style={[styles.subhead, { color: colors.gold }]}>MUNICIPALITY OF JASAAN · CEMETERY OFFICE</Text>
        <Text style={[styles.title, { color: colors.text }]}>ANNOUNCEMENTS &amp; EVENTS</Text>
        <Text style={[styles.description, { color: colors.textMuted }]}>Official notices, scheduled events &amp; updates from the cemetery administration office</Text>
      </View>

      {/* Filter Tabs */}
      <View style={[styles.filterTabsWrap, { borderBottomColor: colors.divider }]}>
        <ScrollView horizontal={true} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterTabs}>
          {categories.map((filter) => (
            <TouchableOpacity
              key={filter}
              style={[
                styles.filterTab,
                { borderBottomColor: 'transparent' },
                currentFilter === filter && { borderBottomColor: colors.gold },
              ]}
              onPress={() => setCurrentFilter(filter)}
              activeOpacity={0.7}
            >
              <Text style={[styles.filterTabText, { color: colors.textMuted }, currentFilter === filter && { color: colors.text }]}>
                {categoryLabel(filter)} ({filter === 'all'
                  ? publicAnnouncements.length
                  : publicAnnouncements.filter((announcement) => normalizeCategory(announcement.category) === filter).length})
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {loading ? (
        <ActivityIndicator color={colors.gold} style={{ flex: 1 }} />
      ) : (
        <ScrollView 
          contentContainerStyle={styles.feedContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={[colors.gold]}
              tintColor={colors.gold}
            />
          }
        >
          {filteredAnnouncements.length === 0 ? (
            publicAnnouncements.length === 0 ? (
              <Animated.View
                style={[
                  styles.emptyState,
                  {
                    opacity: emptyPulse.interpolate({
                      inputRange: [0, 0.5, 1],
                      outputRange: [0.8, 1, 0.8],
                    }),
                  },
                ]}
              >
                <Animated.Text
                  style={[
                    styles.emptyIcon,
                    { transform: [{ translateY: waitingBounce }] },
                  ]}
                >
                  ⏳
                </Animated.Text>
                <Text style={[styles.emptyTitle, { color: colors.text }]}>No Announcements Yet</Text>
                <Text style={[styles.emptyText, { color: colors.textMuted }]}>
                  The cemetery office hasn&apos;t posted{'\n'}
                  any announcements.{'\n'}
                  Please check back later for updates.
                </Text>
                <View style={[styles.waitingBadge, { backgroundColor: colors.goldHover, borderColor: colors.goldBorder }]}>
                  <Animated.View
                    style={[
                      styles.waitingSpinner,
                      {
                        borderColor: colors.divider,
                        transform: [{
                          rotate: spinnerRotation.interpolate({
                            inputRange: [0, 1],
                            outputRange: ['0deg', '360deg'],
                          }),
                        }],
                      },
                    ]}
                  />
                  <Text style={[styles.waitingBadgeText, { color: colors.text }]}>
                    Waiting for admin to post announcements
                  </Text>
                </View>
              </Animated.View>
            ) : (
              <Animated.View style={[styles.emptyState, { opacity: emptyPulse }]}>
                <Animated.Text
                  style={[
                    styles.emptyIcon,
                    { transform: [{ translateY: waitingBounce }] },
                  ]}
                >
                  ⏳
                </Animated.Text>
                <Text style={[styles.emptyTitle, { color: colors.text }]}>No posts found in this category</Text>
                <Text style={[styles.emptyText, { color: colors.textMuted }]}>
                  There are currently no announcements matching this filter.{'\n'}
                  Please check All Posts.
                </Text>
                <TouchableOpacity
                  style={[styles.waitingBadge, { backgroundColor: 'transparent', borderColor: colors.goldBorder }]}
                  onPress={() => setCurrentFilter('all')}
                >
                  <Text style={[styles.waitingBadgeText, { color: colors.text }]}>← View all announcements</Text>
                </TouchableOpacity>
              </Animated.View>
            )
          ) : (
            filteredAnnouncements.map((ann) => (
              <View key={ann.id} style={[styles.annCard, { backgroundColor: colors.cardBg, borderColor: colors.goldBorder }]}>
                <View style={styles.cardHeader}>
                  <Text style={[styles.cardTitle, { color: colors.text }]}>{ann.title}</Text>
                  <View style={styles.cardMeta}>
                  <View style={[styles.badge, { backgroundColor: colors.gold }]}>
                    <Text style={[styles.badgeText, { color: colors.stone }]}>{ann.badge || categoryLabel(normalizeCategory(ann.category))}</Text>
                    </View>
                    <Text style={[styles.cardDate, { color: colors.textMuted }]}>📅 {formatDate(ann.date)}</Text>
                  </View>
                  {formatSchedule(ann.validFrom, ann.validUntil) ? (
                  <Text style={[styles.cardDate, { color: colors.textMuted, marginTop: 8 }]}>
                    🗓️ Schedule: {formatSchedule(ann.validFrom, ann.validUntil)}
                  </Text>
                  ) : null}
                </View>

                {/* Announcement Content */}
                <View style={styles.cardBody}>
                  <RenderHTML
                    contentWidth={Math.max(width - 72, 0)}
                    source={{ html: ann.content }}
                    baseStyle={{ color: colors.boneMuted, fontSize: 13, lineHeight: 20 }}
                    tagsStyles={{
                      p: { marginTop: 4, marginBottom: 8 },
                      ul: { marginTop: 4, marginBottom: 8 },
                      ol: { marginTop: 4, marginBottom: 8 },
                      h1: { color: colors.text, fontSize: 20 },
                      h2: { color: colors.text, fontSize: 17 },
                      h3: { color: colors.text, fontSize: 15 },
                    }}
                  />
                </View>

              </View>
            ))
          )}
        </ScrollView>
      )}

      {/* Floating Toast Notification */}
      {showToast && (
        <View style={styles.toast}>
          <Text style={styles.toastText}>{toastMsg}</Text>
        </View>
      )}
    </View>
  );
}

const getStyles = (colors: any) => StyleSheet.create({
  container: {
    flex: 1,
  },
  annHeader: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 16,
    alignItems: 'flex-start',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(201, 168, 76, 0.15)',
  },
  subhead: {
    fontSize: 8,
    letterSpacing: 1.8,
    color: colors.gold,
    textAlign: 'left',
    fontWeight: 'bold',
    marginBottom: 10,
  },
  title: {
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '400',
    color: colors.text,
    ...Platform.select({
      ios: { fontFamily: 'Cinzel' },
      android: { fontFamily: 'serif' },
    }),
  },
  description: {
    maxWidth: 700,
    fontSize: 13,
    lineHeight: 19,
    color: colors.boneMuted,
    textAlign: 'left',
    marginTop: 5,
  },
  filterTabsWrap: {
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  filterTabs: {
    paddingHorizontal: 12,
    gap: 0,
  },
  filterTab: {
    paddingVertical: 14,
    paddingHorizontal: 10,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
    marginRight: 4,
  },
  filterTabActive: {
    backgroundColor: colors.gold,
    borderColor: colors.gold,
  },
  filterTabText: {
    fontSize: 8,
    lineHeight: 10,
    fontWeight: '600',
    color: colors.boneDim,
    letterSpacing: 1.2,
  },
  filterTabTextActive: {
    color: colors.stone,
  },
  feedContent: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 40,
  },
  emptyState: {
    alignItems: 'center',
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 16,
    paddingHorizontal: 24,
    paddingVertical: 48,
    marginVertical: 24,
  },
  emptyIcon: {
    fontSize: 42,
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 20,
    lineHeight: 26,
    color: colors.gold,
    fontWeight: '400',
    textAlign: 'center',
    marginBottom: 12,
    ...Platform.select({
      ios: { fontFamily: 'Cinzel' },
      android: { fontFamily: 'serif' },
    }),
  },
  emptyText: {
    fontSize: 12,
    lineHeight: 21,
    color: colors.boneDim,
    textAlign: 'center',
    paddingHorizontal: 10,
    marginBottom: 18,
  },
  waitingBadge: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 30,
    paddingHorizontal: 16,
  },
  waitingBadgeText: {
    flexShrink: 1,
    fontSize: 10,
    lineHeight: 14,
    textAlign: 'center',
  },
  waitingSpinner: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderRightColor: 'transparent',
  },
  annCard: {
    backgroundColor: colors.cardBg,
    borderWidth: 1,
    borderColor: colors.goldBorder,
    borderRadius: 12,
    padding: 18,
    marginBottom: 20,
  },
  cardHeader: {
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 17,
    lineHeight: 23,
    color: colors.text,
    fontWeight: '400',
    ...Platform.select({
      ios: { fontFamily: 'Cinzel' },
      android: { fontFamily: 'serif' },
    }),
  },
  cardMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    gap: 12,
  },
  badge: {
    backgroundColor: colors.gold,
    borderRadius: 30,
    borderWidth: 1,
    borderColor: colors.goldBorder,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  badgeText: {
    fontSize: 9,
    fontWeight: 'bold',
    color: colors.stone,
  },
  cardDate: {
    fontSize: 11,
    color: colors.boneDim,
  },
  cardBody: {
    marginBottom: 0,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  toast: {
    position: 'absolute',
    bottom: 30,
    alignSelf: 'center',
    backgroundColor: 'rgba(201, 168, 76, 0.95)',
    paddingVertical: 8,
    paddingHorizontal: 20,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
    elevation: 5,
  },
  toastText: {
    color: colors.stone,
    fontSize: 12,
    fontWeight: 'bold',
  },
});
