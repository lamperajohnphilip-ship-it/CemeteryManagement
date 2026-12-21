import React, { useState } from 'react';
import {
  Image as RNImage,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { themeColors, Theme } from '../../App';

interface ScreenProps {
  baseUrl: string;
  theme?: Theme;
}

interface DevCardProps {
  imageUri: string;
  name: string;
  role: string;
  desc: string;
  initials: string;
  theme: Theme;
  cardWidth: string;
}

const SYSTEM_FEATURES = [
  {
    title: 'Deceased Information',
    desc: 'Complete digital registry of all burial records with payment tracking and status updates.',
  },
  {
    title: 'Inquiry System',
    desc: 'Online booking for burial services, plot reservations, and records retrieval.',
  },
  {
    title: 'Payment Records',
    desc: 'Integrated payment tracking with status indicators (Paid, Partial, Not Yet Paid).',
  },
  {
    title: 'Grave Mapping',
    desc: 'Visual layout of cemetery plots for easy location and management.',
  },
  {
    title: 'Announcements',
    desc: 'Push notifications and announcements for families and visitors.',
  },
  {
    title: 'SMS Notifications',
    desc: 'Real-time SMS updates for inquiry confirmations and reminders.',
  },
];

function DeveloperCard({
  imageUri,
  name,
  role,
  desc,
  initials,
  theme,
  cardWidth,
}: DevCardProps) {
  const isDark = theme === 'dark';
  const colors = themeColors[theme];
  const styles = getStyles(colors, isDark, false);
  const [imgError, setImgError] = useState(false);

  return (
    <View style={[styles.developerCard, { width: cardWidth as any }]}>
      <View style={styles.developerImageContainer}>
        {!imgError ? (
          <RNImage
            source={{ uri: imageUri }}
            style={styles.developerImage}
            onError={() => setImgError(true)}
            resizeMode="cover"
          />
        ) : (
          <View style={styles.fallbackAvatar}>
            <Text style={styles.fallbackInitials}>{initials}</Text>
          </View>
        )}
      </View>
      <Text style={styles.developerName}>{name}</Text>
      <Text style={styles.developerRole}>{role}</Text>
      <Text style={styles.developerDesc}>{desc}</Text>
    </View>
  );
}

export default function AboutUs({ baseUrl, theme = 'light' }: ScreenProps) {
  const isDark = theme === 'dark';
  const colors = themeColors[theme];
  const { width: viewportWidth } = useWindowDimensions();
  const isWide = viewportWidth >= 680;
  const styles = getStyles(colors, isDark, isWide);
  const cleanBaseUrl = baseUrl.replace(/\/+$/, '');

  const developers = [
    {
      imageUri: `${cleanBaseUrl}/developers/jp.jpg`,
      name: 'John Philip Lampera',
      role: 'System Developer',
      desc: 'Full-stack developer specializing in cemetery management systems.',
      initials: 'JPL',
    },
    {
      imageUri: `${cleanBaseUrl}/developers/jehsel.jpg`,
      name: 'Jehsel B. Pasion',
      role: 'UI/UX Designer',
      desc: 'Creating intuitive and dignified user experiences for families.',
      initials: 'JBP',
    },
    {
      imageUri: `${cleanBaseUrl}/developers/lyndie.jpg`,
      name: 'Lyndie U. Valerio',
      role: 'Database Manager',
      desc: 'Ensuring data integrity and system reliability.',
      initials: 'LUV',
    },
    {
      imageUri: `${cleanBaseUrl}/developers/diane.jpg`,
      name: 'Gracel Diane Bioyo',
      role: 'Project Leader',
      desc: 'Coordinating development with community needs.',
      initials: 'GDB',
    },
  ];

  const devCardWidth = isWide ? '48.5%' : '100%';

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.appBg }]}
      contentContainerStyle={styles.contentContainer}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.pageShell}>
        {/* Header */}
        <View style={styles.aboutHeader}>
          <Text style={styles.aboutEyebrow}>ETERNAL REST — JASAAN</Text>
          <Text style={styles.aboutTitle}>
            ABOUT <Text style={styles.aboutTitleEm}>OUR</Text> SYSTEM
          </Text>
          <View style={styles.aboutDivider} />
        </View>

        {/* Description (Exact match with web app) */}
        <View style={styles.aboutDescription}>
          <Text style={styles.descriptionText}>
            The <Text style={styles.highlight}>Eternal Rest Cemetery Management System</Text> is a
            comprehensive digital platform designed to streamline and modernize the management of
            the Jasaan Municipal Cemetery. Operated under the{' '}
            <Text style={styles.highlight}>
              Municipal Economic Enterprises Development Office (MEEDO)
            </Text>{' '}
            of the Municipality of Jasaan, Misamis Oriental, our system provides an efficient,
            transparent, and accessible way for families and administrators to manage burial
            records, inquiries, payments, and cemetery information.
          </Text>
          <Text style={styles.descriptionText}>
            As the local government office overseeing key municipal economic enterprises—including
            the <Text style={styles.highlight}>Jasaan Municipal Cemetery</Text> and the{' '}
            <Text style={styles.highlight}>LGU Jasaan Water Supply System</Text> (the local
            government-managed water utility serving the municipality of Jasaan, Misamis
            Oriental)—MEEDO is committed to transparent, community-focused public service that
            preserves the dignity of remembrance while embracing modern technology.
          </Text>
        </View>

        {/* Mission / Vision Cards */}
        <View style={styles.missionVisionContainer}>
          <View style={styles.missionCard}>
            <Text style={styles.cardTitle}>Our Mission</Text>
            <Text style={styles.cardText}>
              To provide a seamless, dignified, and efficient cemetery management experience that
              honors the departed while serving the living with compassion, transparency, and
              respect.
            </Text>
          </View>

          <View style={styles.visionCard}>
            <Text style={styles.cardTitle}>Our Vision</Text>
            <Text style={styles.cardText}>
              To become the model for digital cemetery management in the Philippines, combining
              traditional values with modern technology to serve communities better.
            </Text>
          </View>
        </View>

        {/* System Features (3x2 on wide / 2x3 organized grid on mobile) */}
        <View style={styles.featuresSection}>
          <Text style={styles.sectionTitle}>
            SYSTEM <Text style={styles.sectionTitleSpan}>FEATURES</Text>
          </Text>
          <View style={styles.featuresGrid}>
            {SYSTEM_FEATURES.map((item) => (
              <View key={item.title} style={styles.featureItem}>
                <Text style={styles.featureTitle}>{item.title}</Text>
                <Text style={styles.featureDesc}>{item.desc}</Text>
              </View>
            ))}
          </View>
        </View>

        {/* Meet The Developers */}
        <View style={styles.developersSection}>
          <Text style={styles.developersTitle}>MEET THE DEVELOPERS</Text>
          <View style={styles.developersGrid}>
            {developers.map((dev) => (
              <DeveloperCard
                key={dev.name}
                {...dev}
                theme={theme}
                cardWidth={devCardWidth}
              />
            ))}
          </View>
        </View>

        {/* Footer */}
        <View style={styles.footer}>
          <Text style={styles.footerText}>
            Eternal Rest · Jasaan  |  Municipality of Jasaan Cemetery Portal  |  About Us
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
      paddingBottom: 36,
    },
    pageShell: {
      width: '100%',
      maxWidth: 960,
      alignSelf: 'center',
    },
    aboutHeader: {
      alignItems: 'center',
      paddingTop: 32,
      paddingHorizontal: 20,
      paddingBottom: 18,
    },
    aboutEyebrow: {
      fontSize: 10,
      letterSpacing: 3,
      fontWeight: '700',
      color: brassText,
      marginBottom: 8,
      textTransform: 'uppercase',
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    aboutTitle: {
      fontSize: isWide ? 32 : 26,
      color: colors.text,
      textAlign: 'center',
      fontWeight: '700',
      letterSpacing: 0.6,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    aboutTitleEm: {
      color: isDark ? '#D4AE72' : sage,
      fontStyle: 'italic',
    },
    aboutDivider: {
      width: 72,
      height: 2,
      backgroundColor: brass,
      marginTop: 14,
      borderRadius: 1,
    },
    aboutDescription: {
      paddingHorizontal: 20,
      paddingBottom: 22,
      gap: 14,
    },
    descriptionText: {
      fontSize: 14,
      lineHeight: 23,
      color: colors.textMuted,
      textAlign: 'center',
    },
    highlight: {
      color: isDark ? '#D4AE72' : emerald,
      fontWeight: '700',
    },
    missionVisionContainer: {
      paddingHorizontal: 18,
      flexDirection: isWide ? 'row' : 'column',
      gap: 14,
      marginBottom: 28,
    },
    missionCard: {
      flex: isWide ? 1 : undefined,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
      borderTopWidth: 2.5,
      borderTopColor: brass,
      borderRadius: 14,
      padding: 20,
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: isDark ? 0.22 : 0.05,
      shadowRadius: 12,
      elevation: 2,
    },
    visionCard: {
      flex: isWide ? 1 : undefined,
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
      borderTopWidth: 2.5,
      borderTopColor: isDark ? '#58B484' : emerald,
      borderRadius: 14,
      padding: 20,
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: isDark ? 0.22 : 0.05,
      shadowRadius: 12,
      elevation: 2,
    },
    cardTitle: {
      fontSize: 17,
      color: isDark ? '#D4AE72' : emerald,
      marginBottom: 8,
      fontWeight: '700',
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    cardText: {
      fontSize: 13.5,
      lineHeight: 21,
      color: colors.textMuted,
    },

    /* ── System Features (3 up / 3 below on wide, 2x3 on phone) ── */
    featuresSection: {
      paddingHorizontal: 18,
      marginBottom: 28,
    },
    sectionTitle: {
      fontSize: 20,
      color: colors.text,
      textAlign: 'center',
      marginBottom: 16,
      fontWeight: '700',
      letterSpacing: 0.6,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    sectionTitleSpan: {
      color: isDark ? '#D4AE72' : sage,
    },
    featuresGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      justifyContent: 'space-between',
    },
    featureItem: {
      width: isWide ? '32%' : '48.2%',
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
      borderRadius: 12,
      paddingVertical: 16,
      paddingHorizontal: 12,
      alignItems: 'center',
      justifyContent: 'flex-start',
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: isDark ? 0.18 : 0.04,
      shadowRadius: 8,
      elevation: 1,
    },
    featureTitle: {
      fontSize: 11,
      letterSpacing: 0.8,
      color: isDark ? '#D4AE72' : emerald,
      marginBottom: 6,
      fontWeight: '700',
      textAlign: 'center',
      textTransform: 'uppercase',
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    featureDesc: {
      fontSize: 12,
      color: colors.textMuted,
      lineHeight: 17,
      textAlign: 'center',
    },

    /* ── Developers Section ── */
    developersSection: {
      backgroundColor: colors.sectionBg,
      borderWidth: 1,
      borderColor: colors.goldBorder,
      borderRadius: 16,
      padding: 18,
      marginHorizontal: 18,
      marginBottom: 26,
    },
    developersTitle: {
      fontSize: 18,
      color: isDark ? '#D4AE72' : emerald,
      textAlign: 'center',
      marginBottom: 16,
      fontWeight: '700',
      letterSpacing: 0.8,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    developersGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 12,
      justifyContent: 'space-between',
    },
    developerCard: {
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
      borderRadius: 12,
      paddingVertical: 18,
      paddingHorizontal: 14,
      alignItems: 'center',
    },
    developerImageContainer: {
      width: 96,
      height: 96,
      borderRadius: 48,
      borderWidth: 2,
      borderColor: brass,
      padding: 3,
      marginBottom: 11,
      overflow: 'hidden',
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: colors.appBg,
    },
    developerImage: {
      width: '100%',
      height: '100%',
      borderRadius: 45,
    },
    fallbackAvatar: {
      width: '100%',
      height: '100%',
      borderRadius: 45,
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.35)' : '#E8F3ED',
      justifyContent: 'center',
      alignItems: 'center',
    },
    fallbackInitials: {
      fontSize: 18,
      color: isDark ? '#D4AE72' : emerald,
      fontWeight: '700',
    },
    developerName: {
      fontSize: 15,
      color: colors.text,
      marginBottom: 3,
      fontWeight: '700',
      textAlign: 'center',
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    developerRole: {
      fontSize: 9.5,
      letterSpacing: 1.1,
      color: brassText,
      marginBottom: 7,
      fontWeight: '700',
      textTransform: 'uppercase',
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    developerDesc: {
      fontSize: 12,
      color: colors.textMuted,
      lineHeight: 17,
      textAlign: 'center',
    },
    footer: {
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
