import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import { themeColors, Theme } from '../../App';

interface ScreenProps {
  baseUrl: string;
  onLocateGrave?: (graveData: any) => void;
  onNavigate?: (screen: 'inquiries' | 'mapping' | 'announcements') => void;
  theme?: Theme;
}

interface QuickActionItem {
  screen: 'mapping' | 'inquiries' | 'announcements';
  icon: keyof typeof Feather.glyphMap;
  title: string;
  subtitle: string;
}

interface ShowcaseSlide {
  id: string;
  tag: string;
  title: string;
  subtitle: string;
  src: string;
  alt: string;
  mediaType?: 'image' | 'gif' | 'video';
  fit: 'cover' | 'contain';
  highlight: string;
  enabled?: boolean;
}

interface ShowcaseConfigState {
  enabled: boolean;
  eyebrow: string;
  sectionTitle: string;
  sectionDescription: string;
  autoPlay: boolean;
  autoAdvanceSeconds: number;
  showExploreMapCta: boolean;
  slides: ShowcaseSlide[];
}

const QUICK_ACTIONS: QuickActionItem[] = [
  {
    screen: 'mapping',
    icon: 'map',
    title: 'Locate a Grave',
    subtitle: 'Interactive Cemetery Map',
  },
  {
    screen: 'inquiries',
    icon: 'message-square',
    title: 'Submit Inquiry',
    subtitle: 'Burial Assistance & Help',
  },
  {
    screen: 'announcements',
    icon: 'bell',
    title: 'Announcements',
    subtitle: 'Public Notices & Guidelines',
  },
];

const PORTAL_HIGHLIGHTS = [
  { value: '8 AM – 5 PM', label: 'Daily Visiting Hours' },
  { value: '100%', label: 'Digitized Mapping' },
  { value: '24 / 7', label: 'Public Portal' },
  { value: 'Jasaan', label: 'Municipal Cemetery' },
];

const DEFAULT_SHOWCASE_SLIDES: ShowcaseSlide[] = [
  {
    id: 'drone',
    tag: 'Aerial Drone Shot',
    title: 'Jasaan Municipal Cemetery',
    subtitle: 'Continuous aerial overview of the peaceful memorial grounds',
    src: '/cemetery-drone-showcase.gif',
    alt: 'Aerial drone view of Jasaan Municipal Cemetery grounds',
    mediaType: 'gif',
    fit: 'cover',
    highlight: 'Live Drone Flyover',
    enabled: true,
  },
  {
    id: 'grounds',
    tag: 'Grounds Overview',
    title: 'Lower & Upper Cemetery Sections',
    subtitle: 'Mapped pathways, landmarks, and memorial zones for easy navigation',
    src: '/public-cemetery-layout-cropped.png',
    alt: 'Overview of the public cemetery grounds layout',
    mediaType: 'image',
    fit: 'contain',
    highlight: 'Mapped Grounds',
    enabled: true,
  },
  {
    id: 'layout',
    tag: 'Plot Reference',
    title: 'Digitized Grave Plot Grid',
    subtitle: 'Organized block and lot references connected to the interactive locator',
    src: '/cemetery-layout-reference.png',
    alt: 'Reference layout of the cemetery grave plots',
    mediaType: 'image',
    fit: 'contain',
    highlight: 'Plot Directory',
    enabled: true,
  },
];

const DEFAULT_SHOWCASE_CONFIG: ShowcaseConfigState = {
  enabled: true,
  eyebrow: 'A PLACE OF REMEMBRANCE',
  sectionTitle: 'Cemetery Showcase',
  sectionDescription:
    'Experience an aerial tour of Jasaan Municipal Cemetery and explore its digitized grounds.',
  autoPlay: true,
  autoAdvanceSeconds: 7.5,
  showExploreMapCta: true,
  slides: DEFAULT_SHOWCASE_SLIDES,
};

function resolveShowcaseMediaUri(src: string, cleanBaseUrl: string): string {
  const trimmed = src.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const normalizedPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `${cleanBaseUrl}${normalizedPath}`;
}
const HERO_FLORAL_ASPECT_RATIO = 1376 / 768;
const HERO_FLORAL_IVORY = require('../../assets/memorial-hero-ivory.jpg');
const HERO_FLORAL_DARK = require('../../assets/memorial-hero-floral.jpg');

function BotanicalFloralDivider({
  isDark,
  width = 280,
}: {
  isDark: boolean;
  width?: number;
}) {
  const brass = isDark ? '#D4AE72' : '#C59B5F';
  const primary = isDark ? '#58B484' : '#14532D';
  const secondary = isDark ? '#3F8E65' : '#347B58';

  return (
    <Svg width={width} height={26} viewBox="0 0 420 40" fill="none">
      <Defs>
        <LinearGradient id="mobDivBrassL" x1="0" y1="20" x2="148" y2="20" gradientUnits="userSpaceOnUse">
          <Stop offset="0%" stopColor={brass} stopOpacity="0" />
          <Stop offset="100%" stopColor={brass} stopOpacity="0.85" />
        </LinearGradient>
        <LinearGradient id="mobDivBrassR" x1="272" y1="20" x2="420" y2="20" gradientUnits="userSpaceOnUse">
          <Stop offset="0%" stopColor={brass} stopOpacity="0.85" />
          <Stop offset="100%" stopColor={brass} stopOpacity="0" />
        </LinearGradient>
        <RadialGradient id="mobIvoryBlossomCore" cx="50%" cy="50%" r="50%">
          <Stop offset="0%" stopColor="#FFFFFF" />
          <Stop offset="65%" stopColor="#F5E4E8" />
          <Stop offset="100%" stopColor="#DFAAB8" />
        </RadialGradient>
      </Defs>

      <Line x1="6" y1="20" x2="144" y2="20" stroke="url(#mobDivBrassL)" strokeWidth="1.2" />
      <Line x1="276" y1="20" x2="414" y2="20" stroke="url(#mobDivBrassR)" strokeWidth="1.2" />

      {/* Left sage & emerald foliage */}
      <Path d="M182 20C170 13 158 13 148 19C158 25 170 25 182 20Z" fill={secondary} fillOpacity="0.85" />
      <Path d="M192 19C185 10 175 7 166 10C172 18 182 21 192 19Z" fill="#5B9A7A" fillOpacity="0.8" />
      <Path d="M190 21C183 30 173 33 164 30C170 22 180 19 190 21Z" fill={primary} fillOpacity="0.72" />
      <Ellipse cx="144" cy="19" rx="3.8" ry="2.6" fill={brass} fillOpacity="0.85" />
      <Circle cx="154" cy="12" r="2.2" fill="#E8C9D1" fillOpacity="0.95" />
      <Circle cx="156" cy="27" r="2" fill={brass} fillOpacity="0.75" />

      {/* Right sage & emerald foliage */}
      <Path d="M238 20C250 13 262 13 272 19C262 25 250 25 238 20Z" fill={secondary} fillOpacity="0.85" />
      <Path d="M228 19C235 10 245 7 254 10C248 18 238 21 228 19Z" fill="#5B9A7A" fillOpacity="0.8" />
      <Path d="M230 21C237 30 247 33 256 30C250 22 240 19 230 21Z" fill={primary} fillOpacity="0.72" />
      <Ellipse cx="276" cy="19" rx="3.8" ry="2.6" fill={brass} fillOpacity="0.85" />
      <Circle cx="266" cy="12" r="2.2" fill="#E8C9D1" fillOpacity="0.95" />
      <Circle cx="264" cy="27" r="2" fill={brass} fillOpacity="0.75" />

      {/* Center garden rose */}
      <G transform="translate(210, 20)">
        <Ellipse cx="0" cy="-8.5" rx="5.8" ry="8" fill="#FFFFFF" stroke="#E2E8E4" strokeWidth="0.7" />
        <Ellipse cx="0" cy="8.5" rx="5.8" ry="8" fill="#F6E2E7" stroke="#E4C4CC" strokeWidth="0.6" />
        <Ellipse cx="-8.5" cy="0" rx="8" ry="5.8" fill="#FFFFFF" stroke="#E2E8E4" strokeWidth="0.7" />
        <Ellipse cx="8.5" cy="0" rx="8" ry="5.8" fill="#F6E2E7" stroke="#E4C4CC" strokeWidth="0.6" />
        <Ellipse cx="-6" cy="-6" rx="4.5" ry="6.8" rotation={-45} origin="-6, -6" fill="#E8F3ED" fillOpacity="0.9" />
        <Ellipse cx="6" cy="-6" rx="4.5" ry="6.8" rotation={45} origin="6, -6" fill="#E8F3ED" fillOpacity="0.9" />
        <Ellipse cx="-6" cy="6" rx="4.5" ry="6.8" rotation={45} origin="-6, 6" fill="#F9F3EA" fillOpacity="0.95" />
        <Ellipse cx="6" cy="6" rx="4.5" ry="6.8" rotation={-45} origin="6, 6" fill="#F9F3EA" fillOpacity="0.95" />
        <Circle cx="0" cy="0" r="5.5" fill="url(#mobIvoryBlossomCore)" />
        <Circle cx="0" cy="0" r="2.3" fill={brass} />
      </G>
    </Svg>
  );
}

export default function Dashboard({ baseUrl, onNavigate, theme = 'light' }: ScreenProps) {
  const isDark = theme === 'dark';
  const colors = themeColors[theme];
  const { width: viewportWidth } = useWindowDimensions();
  const isWide = viewportWidth >= 720;
  const styles = getStyles(colors, isDark, isWide);

  const [showcaseConfig, setShowcaseConfig] = useState<ShowcaseConfigState>(DEFAULT_SHOWCASE_CONFIG);
  const [activeIndex, setActiveIndex] = useState(0);
  const [autoPlay, setAutoPlay] = useState(DEFAULT_SHOWCASE_CONFIG.autoPlay);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [heroLayoutHeight, setHeroLayoutHeight] = useState(isWide ? 480 : 620);

  const slideFade = useRef(new Animated.Value(1)).current;
  const progressAnim = useRef(new Animated.Value(0)).current;
  const pulseDotAnim = useRef(new Animated.Value(1)).current;
  const floralSwayAnim = useRef(new Animated.Value(0)).current;

  const cleanBaseUrl = baseUrl.replace(/\/+$/, '');

  // Hydrate live admin-managed Cemetery Showcase configuration from /api/settings/public
  useEffect(() => {
    let active = true;
    fetch(`${cleanBaseUrl}/api/settings/public`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.showcaseConfig || typeof data.showcaseConfig !== 'object') return;
        const incoming = data.showcaseConfig as Partial<ShowcaseConfigState>;
        const incomingSlides = Array.isArray(incoming.slides)
          ? incoming.slides.filter(
            (s): s is ShowcaseSlide =>
              Boolean(s && typeof s.src === 'string' && s.src.trim() && s.enabled !== false)
          )
          : DEFAULT_SHOWCASE_SLIDES;
        const nextConfig: ShowcaseConfigState = {
          enabled: typeof incoming.enabled === 'boolean' ? incoming.enabled : true,
          eyebrow:
            typeof incoming.eyebrow === 'string' && incoming.eyebrow.trim()
              ? incoming.eyebrow.trim()
              : DEFAULT_SHOWCASE_CONFIG.eyebrow,
          sectionTitle:
            typeof incoming.sectionTitle === 'string' && incoming.sectionTitle.trim()
              ? incoming.sectionTitle.trim()
              : DEFAULT_SHOWCASE_CONFIG.sectionTitle,
          sectionDescription:
            typeof incoming.sectionDescription === 'string'
              ? incoming.sectionDescription.trim()
              : DEFAULT_SHOWCASE_CONFIG.sectionDescription,
          autoPlay: typeof incoming.autoPlay === 'boolean' ? incoming.autoPlay : true,
          autoAdvanceSeconds:
            typeof incoming.autoAdvanceSeconds === 'number' &&
              incoming.autoAdvanceSeconds >= 3 &&
              incoming.autoAdvanceSeconds <= 30
              ? incoming.autoAdvanceSeconds
              : DEFAULT_SHOWCASE_CONFIG.autoAdvanceSeconds,
          showExploreMapCta:
            typeof incoming.showExploreMapCta === 'boolean'
              ? incoming.showExploreMapCta
              : true,
          slides: incomingSlides,
        };
        setShowcaseConfig(nextConfig);
        setAutoPlay(nextConfig.autoPlay);
        setActiveIndex(0);
      })
      .catch(() => {
        // Keep defaults gracefully if offline
      });
    return () => {
      active = false;
    };
  }, [cleanBaseUrl]);

  const visibleSlides = showcaseConfig.slides.filter((s) => s.enabled !== false);
  const safeIndex = visibleSlides.length > 0 ? activeIndex % visibleSlides.length : 0;
  const activeSlide = visibleSlides[safeIndex] ?? visibleSlides[0] ?? DEFAULT_SHOWCASE_SLIDES[0]!;
  const autoAdvanceMs = Math.max(3000, Math.round(showcaseConfig.autoAdvanceSeconds * 1000));

  const goPrev = useCallback(() => {
    if (visibleSlides.length <= 1) return;
    setActiveIndex((prev) => (prev - 1 + visibleSlides.length) % visibleSlides.length);
  }, [visibleSlides.length]);

  const goNext = useCallback(() => {
    if (visibleSlides.length <= 1) return;
    setActiveIndex((prev) => (prev + 1) % visibleSlides.length);
  }, [visibleSlides.length]);

  // Subtle fade transition when changing slides
  useEffect(() => {
    slideFade.setValue(0.35);
    Animated.timing(slideFade, {
      toValue: 1,
      duration: 360,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [activeIndex, slideFade]);

  // Live green dot gentle pulse
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseDotAnim, {
          toValue: 0.45,
          duration: 900,
          useNativeDriver: true,
        }),
        Animated.timing(pulseDotAnim, {
          toValue: 1,
          duration: 900,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulseDotAnim]);

  // Gentle botanical framing sway matching web heroFloralLeft / heroFloralRight
  useEffect(() => {
    const swayLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(floralSwayAnim, {
          toValue: 1,
          duration: 6500,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(floralSwayAnim, {
          toValue: 0,
          duration: 6500,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    swayLoop.start();
    return () => swayLoop.stop();
  }, [floralSwayAnim]);

  // Animated progress bar + auto-advance tour
  useEffect(() => {
    progressAnim.stopAnimation();
    progressAnim.setValue(0);

    if (!showcaseConfig.enabled || !autoPlay || lightboxOpen || visibleSlides.length <= 1) {
      return;
    }

    const anim = Animated.timing(progressAnim, {
      toValue: 1,
      duration: autoAdvanceMs,
      easing: Easing.linear,
      useNativeDriver: false,
    });
    anim.start(({ finished }) => {
      if (finished) {
        setActiveIndex((prev) => (prev + 1) % visibleSlides.length);
      }
    });

    return () => anim.stop();
  }, [
    safeIndex,
    autoPlay,
    lightboxOpen,
    progressAnim,
    showcaseConfig.enabled,
    visibleSlides.length,
    autoAdvanceMs,
  ]);

  const progressWidth = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  const dividerWidth = Math.min(300, Math.max(220, viewportWidth - 64));
  const heroFloralSource = isDark ? HERO_FLORAL_DARK : HERO_FLORAL_IVORY;
  const heroFloralImageWidth = Math.max(
    Math.ceil(heroLayoutHeight * HERO_FLORAL_ASPECT_RATIO),
    viewportWidth
  );
  const leftFloralWidth = isWide
    ? Math.min(380, Math.max(220, Math.round(viewportWidth * 0.29)))
    : Math.min(148, Math.max(112, Math.round(viewportWidth * 0.34)));
  const rightFloralWidth = isWide
    ? Math.min(350, Math.max(200, Math.round(viewportWidth * 0.27)))
    : Math.min(138, Math.max(104, Math.round(viewportWidth * 0.32)));
  const leftFloralTranslateX = floralSwayAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 3],
  });
  const leftFloralTranslateY = floralSwayAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -4],
  });
  const rightFloralTranslateX = floralSwayAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -3],
  });
  const rightFloralTranslateY = floralSwayAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 4],
  });

  return (
    <View style={[styles.container, { backgroundColor: colors.appBg }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Top brass-emerald accent line */}
        <View style={styles.topLine} />

        {/* ============================================================
            HERO SECTION (Matches Web Home Layout & Botanical Background)
           ============================================================ */}
        <View
          style={styles.heroBackdropWrapper}
          onLayout={(event) => {
            const measuredHeight = Math.round(event.nativeEvent.layout.height);
            if (measuredHeight > 0 && Math.abs(measuredHeight - heroLayoutHeight) > 4) {
              setHeroLayoutHeight(measuredHeight);
            }
          }}
        >
          {/* Edge-Pinned Photorealistic Floral Framing (Matches Web /memorial-hero-ivory.jpg) */}
          <View style={styles.heroFloralLayer} pointerEvents="none">
            <Animated.View
              style={[
                styles.heroFloralLeft,
                {
                  width: leftFloralWidth,
                  opacity: isDark ? 0.34 : isWide ? 0.72 : 0.62,
                  transform: [
                    { translateX: leftFloralTranslateX },
                    { translateY: leftFloralTranslateY },
                  ],
                },
              ]}
            >
              <Image
                source={heroFloralSource}
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: heroFloralImageWidth,
                  height: heroLayoutHeight,
                }}
                resizeMode="cover"
              />
            </Animated.View>

            <Animated.View
              style={[
                styles.heroFloralRight,
                {
                  width: rightFloralWidth,
                  opacity: isDark ? 0.3 : isWide ? 0.68 : 0.58,
                  transform: [
                    { translateX: rightFloralTranslateX },
                    { translateY: rightFloralTranslateY },
                  ],
                },
              ]}
            >
              <Image
                source={heroFloralSource}
                style={{
                  position: 'absolute',
                  right: 0,
                  top: 0,
                  width: heroFloralImageWidth,
                  height: heroLayoutHeight,
                }}
                resizeMode="cover"
              />
            </Animated.View>

            {/* Soft Edge-to-Center Ivory/Dark Feather + Subtle Emerald & Brass Glow */}
            <Svg
              width="100%"
              height="100%"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              style={StyleSheet.absoluteFill}
            >
              <Defs>
                <LinearGradient id="mobHeroHorizontalFeather" x1="0%" y1="0%" x2="100%" y2="0%">
                  <Stop offset="0%" stopColor={colors.appBg} stopOpacity="0" />
                  <Stop offset={isWide ? '17%' : '14%'} stopColor={colors.appBg} stopOpacity="0.14" />
                  <Stop offset={isWide ? '31%' : '32%'} stopColor={colors.appBg} stopOpacity="0.88" />
                  <Stop offset="50%" stopColor={colors.appBg} stopOpacity="0.96" />
                  <Stop offset={isWide ? '69%' : '68%'} stopColor={colors.appBg} stopOpacity="0.88" />
                  <Stop offset={isWide ? '83%' : '86%'} stopColor={colors.appBg} stopOpacity="0.14" />
                  <Stop offset="100%" stopColor={colors.appBg} stopOpacity="0" />
                </LinearGradient>
                <LinearGradient id="mobHeroVerticalFeather" x1="0%" y1="0%" x2="0%" y2="100%">
                  <Stop offset="0%" stopColor={colors.appBg} stopOpacity="0.14" />
                  <Stop offset="8%" stopColor={colors.appBg} stopOpacity="0" />
                  <Stop offset="66%" stopColor={colors.appBg} stopOpacity="0" />
                  <Stop offset="84%" stopColor={colors.appBg} stopOpacity="0.62" />
                  <Stop offset="95%" stopColor={colors.appBg} stopOpacity="0.92" />
                  <Stop offset="100%" stopColor={colors.appBg} stopOpacity="1" />
                </LinearGradient>
                <RadialGradient id="mobHeroEmeraldGlow" cx="50%" cy="24%" rx="48%" ry="34%">
                  <Stop offset="0%" stopColor="#347B58" stopOpacity={isDark ? '0.14' : '0.07'} />
                  <Stop offset="100%" stopColor="#347B58" stopOpacity="0" />
                </RadialGradient>
                <RadialGradient id="mobHeroBrassGlow" cx="50%" cy="78%" rx="44%" ry="30%">
                  <Stop offset="0%" stopColor="#C59B5F" stopOpacity={isDark ? '0.1' : '0.06'} />
                  <Stop offset="100%" stopColor="#C59B5F" stopOpacity="0" />
                </RadialGradient>
              </Defs>
              <Rect x="0" y="0" width="100" height="100" fill="url(#mobHeroHorizontalFeather)" />
              <Rect x="0" y="0" width="100" height="100" fill="url(#mobHeroVerticalFeather)" />
              <Rect x="0" y="0" width="100" height="100" fill="url(#mobHeroEmeraldGlow)" />
              <Rect x="0" y="0" width="100" height="100" fill="url(#mobHeroBrassGlow)" />
            </Svg>
          </View>

          <View style={styles.heroSection}>
            {/* Eyebrow Branding Pill */}
            <View style={styles.heroEyebrowPill}>
              <Text style={styles.heroEyebrowText}>
                MUNICIPALITY OF JASAAN{' '}
                <Text style={styles.eyebrowSeparator}>·</Text>{' '}
                ETERNAL REST CEMETERY PORTAL
              </Text>
            </View>

            {/* Main Heading */}
            <Text style={styles.heroTitle}>
              Eternal <Text style={styles.heroTitleAccent}>Rest</Text>
            </Text>

            {/* Botanical Floral Divider */}
            <View style={styles.floralDividerWrap}>
              <BotanicalFloralDivider isDark={isDark} width={dividerWidth} />
            </View>

            {/* Subtitle & Tagline */}
            <Text style={styles.heroSubtitle}>
              Preserving memory. Honoring lives. Guiding families.
            </Text>
            <Text style={styles.heroTagline}>
              Proudly Serving Families with Dignity &amp; Respect
            </Text>
          </View>

          {/* Cemetery Showcase inside heroBackdropWrapper so floral framing extends seamlessly behind it */}
          {showcaseConfig.enabled && visibleSlides.length > 0 && (
            <View style={styles.showcaseSection}>
            {/* Cinema Showcase Card */}
            <View style={styles.cinemaCard}>
              {/* Main Media Viewer */}
              <View style={styles.viewer}>
                <Animated.View style={[styles.mediaStage, { opacity: slideFade }]}>
                  <Image
                    source={{ uri: resolveShowcaseMediaUri(activeSlide.src, cleanBaseUrl) }}
                    style={[
                      styles.viewerImage,
                      activeSlide.fit === 'contain' && styles.viewerImageContain,
                    ]}
                    resizeMode={activeSlide.fit}
                    accessibilityLabel={activeSlide.alt || activeSlide.title}
                  />
                </Animated.View>

                {/* Top Glass HUD */}
                <View style={styles.topOverlay}>
                  <View style={styles.liveBadge}>
                    <Animated.View style={[styles.liveBadgeDot, { opacity: pulseDotAnim }]} />
                    <Text style={styles.liveBadgeText}>{activeSlide.tag}</Text>
                  </View>

                  <View style={styles.topTools}>
                    {visibleSlides.length > 1 && (
                      <TouchableOpacity
                        style={styles.toolBtn}
                        onPress={() => setAutoPlay((v) => !v)}
                        activeOpacity={0.8}
                        accessibilityRole="button"
                        accessibilityLabel={autoPlay ? 'Pause auto tour' : 'Play auto tour'}
                      >
                        <Feather name={autoPlay ? 'pause' : 'play'} size={12} color="#F8FAF8" />
                        {isWide && (
                          <Text style={styles.toolBtnText}>
                            {autoPlay ? 'Auto Tour' : 'Paused'}
                          </Text>
                        )}
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity
                      style={styles.toolBtn}
                      onPress={() => setLightboxOpen(true)}
                      activeOpacity={0.8}
                      accessibilityRole="button"
                      accessibilityLabel="Expand showcase fullscreen"
                    >
                      <Feather name="maximize-2" size={12} color="#F8FAF8" />
                      {isWide && <Text style={styles.toolBtnText}>Expand</Text>}
                    </TouchableOpacity>
                  </View>
                </View>

                {/* Prev / Next Floating Glass Arrows */}
                {visibleSlides.length > 1 && (
                  <>
                    <TouchableOpacity
                      style={[styles.navArrow, styles.navPrev]}
                      onPress={goPrev}
                      activeOpacity={0.8}
                      accessibilityRole="button"
                      accessibilityLabel="Previous showcase view"
                    >
                      <Feather name="chevron-left" size={20} color="#FFFFFF" />
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.navArrow, styles.navNext]}
                      onPress={goNext}
                      activeOpacity={0.8}
                      accessibilityRole="button"
                      accessibilityLabel="Next showcase view"
                    >
                      <Feather name="chevron-right" size={20} color="#FFFFFF" />
                    </TouchableOpacity>
                  </>
                )}

                {/* Bottom Caption Overlay + Map CTA */}
                <View style={styles.captionBar}>
                  <View style={styles.captionCopy}>
                    <Text style={styles.captionIndex}>
                      {String(safeIndex + 1).padStart(2, '0')} / {String(visibleSlides.length).padStart(2, '0')}
                    </Text>
                    <Text style={styles.captionTitle} numberOfLines={1}>
                      {activeSlide.title}
                    </Text>
                    {activeSlide.subtitle ? (
                      <Text style={styles.captionSub} numberOfLines={2}>
                        {activeSlide.subtitle}
                      </Text>
                    ) : null}
                  </View>

                  {showcaseConfig.showExploreMapCta && (
                    <TouchableOpacity
                      style={styles.mapCtaBtn}
                      onPress={() => onNavigate?.('mapping')}
                      activeOpacity={0.85}
                      accessibilityRole="button"
                      accessibilityLabel="Explore Interactive Map"
                    >
                      <Text style={styles.mapCtaText}>Explore Interactive Map</Text>
                      <Feather name="arrow-right" size={13} color="#FFFFFF" />
                    </TouchableOpacity>
                  )}
                </View>

                {/* Animated Tour Progress Bar */}
                {visibleSlides.length > 1 && (
                  <View style={styles.progressTrack}>
                    <Animated.View style={[styles.progressFill, { width: progressWidth }]} />
                  </View>
                )}
              </View>

              {/* Interactive Filmstrip Selector Cards */}
              {visibleSlides.length > 1 && (
                <View style={styles.filmstrip}>
                  {visibleSlides.map((slide, index) => {
                    const isActive = index === safeIndex;
                    return (
                      <TouchableOpacity
                        key={slide.id}
                        style={[styles.thumbCard, isActive && styles.thumbCardActive]}
                        onPress={() => setActiveIndex(index)}
                        activeOpacity={0.82}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: isActive }}
                      >
                        <View style={styles.thumbPreview}>
                          <Image
                            source={{ uri: resolveShowcaseMediaUri(slide.src, cleanBaseUrl) }}
                            style={styles.thumbImg}
                            resizeMode="cover"
                            accessibilityLabel={slide.alt || slide.title}
                          />
                          {slide.mediaType === 'gif' && (
                            <View style={styles.gifChip}>
                              <Text style={styles.gifChipText}>GIF</Text>
                            </View>
                          )}
                        </View>
                        <View style={styles.thumbInfo}>
                          <Text style={styles.thumbNum} numberOfLines={1}>
                            {String(index + 1).padStart(2, '0')} · {slide.highlight}
                          </Text>
                          <Text style={styles.thumbTitle} numberOfLines={1}>
                            {slide.title}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>
          </View>
        )}
        </View>

        {/* Serene Botanical Transition Divider */}
        <View style={styles.sectionFloralBridge}>
          <BotanicalFloralDivider isDark={isDark} width={Math.min(260, dividerWidth)} />
        </View>

        {/* Quick Action Navigation Cards & 4 Portal Highlight Stat Cards */}
        <View style={styles.portalActionsSection}>
          <View style={styles.quickActionCards}>
            {QUICK_ACTIONS.map((action) => (
              <TouchableOpacity
                key={action.screen}
                style={styles.actionCard}
                onPress={() => onNavigate?.(action.screen)}
                activeOpacity={0.82}
                accessibilityRole="button"
                accessibilityLabel={action.title}
              >
                <View style={styles.actionCardIcon}>
                  <Feather
                    name={action.icon}
                    size={20}
                    color={isDark ? '#D4AE72' : '#14532D'}
                  />
                </View>
                <View style={styles.actionCardContent}>
                  <Text style={styles.actionCardTitle} numberOfLines={1}>
                    {action.title}
                  </Text>
                  <Text style={styles.actionCardSub} numberOfLines={1}>
                    {action.subtitle}
                  </Text>
                </View>
                <Feather
                  name="chevron-right"
                  size={17}
                  color={isDark ? '#D4AE72' : '#347B58'}
                />
              </TouchableOpacity>
            ))}
          </View>

          {/* 4 Portal Highlight Stat Cards */}
          <View style={styles.statsGrid} accessibilityLabel="Cemetery portal highlights">
            {PORTAL_HIGHLIGHTS.map((stat) => (
              <View key={stat.label} style={styles.statCard}>
                <Text style={styles.statValue}>{stat.value}</Text>
                <Text style={styles.statLabel}>{stat.label}</Text>
              </View>
            ))}
          </View>
        </View>
      </ScrollView>

      {/* Fullscreen Theater Lightbox Modal */}
      <Modal
        visible={lightboxOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setLightboxOpen(false)}
      >
        <View style={styles.lightboxBackdrop}>
          <View style={styles.lightboxInner}>
            <View style={styles.lightboxHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.lightboxTag}>{activeSlide.tag}</Text>
                <Text style={styles.lightboxTitle} numberOfLines={1}>
                  {activeSlide.title}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.lightboxClose}
                onPress={() => setLightboxOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="Close fullscreen showcase"
              >
                <Feather name="x" size={20} color="#FFFFFF" />
              </TouchableOpacity>
            </View>

            <View style={styles.lightboxStage}>
              <Image
                source={{ uri: resolveShowcaseMediaUri(activeSlide.src, cleanBaseUrl) }}
                style={styles.lightboxImg}
                resizeMode="contain"
                accessibilityLabel={activeSlide.alt || activeSlide.title}
              />
              {visibleSlides.length > 1 && (
                <>
                  <TouchableOpacity
                    style={[styles.navArrow, styles.navPrev]}
                    onPress={goPrev}
                    accessibilityRole="button"
                    accessibilityLabel="Previous view"
                  >
                    <Feather name="chevron-left" size={20} color="#FFFFFF" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.navArrow, styles.navNext]}
                    onPress={goNext}
                    accessibilityRole="button"
                    accessibilityLabel="Next view"
                  >
                    <Feather name="chevron-right" size={20} color="#FFFFFF" />
                  </TouchableOpacity>
                </>
              )}
            </View>

            <View style={styles.lightboxFooter}>
              <Text style={styles.lightboxSub} numberOfLines={2}>
                {activeSlide.subtitle}
              </Text>
              <Text style={styles.lightboxCounter}>
                {String(safeIndex + 1).padStart(2, '0')} / {String(visibleSlides.length).padStart(2, '0')}
              </Text>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const getStyles = (colors: any, isDark: boolean, isWide: boolean) => {
  const brass = isDark ? '#D4AE72' : '#C59B5F';
  const brassText = isDark ? '#E4C58F' : '#8B652A';
  const emerald = '#14532D';
  const sage = '#347B58';

  return StyleSheet.create({
    container: {
      flex: 1,
    },
    scrollContent: {
      flexGrow: 1,
      paddingBottom: 32,
    },
    topLine: {
      height: 2.5,
      backgroundColor: brass,
      opacity: 0.9,
    },

    /* ── Hero Section ── */
    heroBackdropWrapper: {
      position: 'relative',
      width: '100%',
      overflow: 'hidden',
      backgroundColor: colors.appBg,
    },
    heroFloralLayer: {
      ...StyleSheet.absoluteFillObject,
      overflow: 'hidden',
      zIndex: 0,
    },
    heroFloralLeft: {
      position: 'absolute',
      left: 0,
      top: 0,
      bottom: 0,
      overflow: 'hidden',
    },
    heroFloralRight: {
      position: 'absolute',
      right: 0,
      top: 10,
      bottom: 0,
      overflow: 'hidden',
    },
    heroSection: {
      position: 'relative',
      zIndex: 2,
      paddingTop: 26,
      paddingBottom: 18,
      paddingHorizontal: 18,
      alignItems: 'center',
      maxWidth: 960,
      width: '100%',
      alignSelf: 'center',
    },
    heroEyebrowPill: {
      paddingVertical: 7,
      paddingHorizontal: 14,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(17, 30, 23, 0.92)' : 'rgba(255, 255, 255, 0.94)',
      borderWidth: 1,
      borderColor: colors.divider,
      marginBottom: 14,
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: isDark ? 0.2 : 0.05,
      shadowRadius: 8,
      elevation: 2,
    },
    heroEyebrowText: {
      fontSize: 9,
      fontWeight: '600',
      letterSpacing: 1.4,
      color: isDark ? '#D4AE72' : emerald,
      textAlign: 'center',
      textTransform: 'uppercase',
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    eyebrowSeparator: {
      color: brass,
      fontWeight: '700',
    },
    heroTitle: {
      fontSize: isWide ? 44 : 34,
      lineHeight: isWide ? 52 : 40,
      fontWeight: '700',
      letterSpacing: 0.8,
      color: colors.text,
      textAlign: 'center',
      marginBottom: 4,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    heroTitleAccent: {
      color: isDark ? '#D4AE72' : sage,
    },
    floralDividerWrap: {
      marginVertical: 6,
      alignItems: 'center',
      justifyContent: 'center',
    },
    heroSubtitle: {
      fontSize: isWide ? 18 : 16,
      lineHeight: 24,
      fontStyle: 'italic',
      fontWeight: '500',
      color: colors.text,
      textAlign: 'center',
      marginTop: 2,
      marginBottom: 6,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    heroTagline: {
      fontSize: 9.5,
      letterSpacing: 1.3,
      textTransform: 'uppercase',
      color: colors.textMuted,
      textAlign: 'center',
      marginBottom: 4,
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },

    portalActionsSection: {
      paddingHorizontal: 18,
      paddingTop: 6,
      paddingBottom: 12,
      alignItems: 'center',
      maxWidth: 960,
      width: '100%',
      alignSelf: 'center',
    },

    /* ── Quick Action Navigation Cards ── */
    quickActionCards: {
      width: '100%',
      maxWidth: 880,
      flexDirection: isWide ? 'row' : 'column',
      gap: 10,
      marginBottom: 18,
    },
    actionCard: {
      flex: isWide ? 1 : undefined,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: isDark ? 'rgba(17, 30, 23, 0.92)' : 'rgba(255, 255, 255, 0.95)',
      borderWidth: 1,
      borderColor: colors.divider,
      borderRadius: 12,
      paddingVertical: 13,
      paddingHorizontal: 14,
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: isDark ? 0.22 : 0.05,
      shadowRadius: 10,
      elevation: 2,
    },
    actionCardIcon: {
      width: 44,
      height: 44,
      borderRadius: 11,
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.35)' : '#E8F3ED',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(212, 174, 114, 0.32)' : '#C4DFCF',
      alignItems: 'center',
      justifyContent: 'center',
    },
    actionCardContent: {
      flex: 1,
      minWidth: 0,
    },
    actionCardTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text,
      marginBottom: 2,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    actionCardSub: {
      fontSize: 9.5,
      letterSpacing: 0.7,
      textTransform: 'uppercase',
      color: colors.textMuted,
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },

    /* ── 4 Portal Highlight Stat Cards ── */
    statsGrid: {
      width: '100%',
      maxWidth: 880,
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      justifyContent: 'space-between',
    },
    statCard: {
      width: isWide ? '23.5%' : '48%',
      backgroundColor: isDark ? 'rgba(17, 30, 23, 0.92)' : 'rgba(255, 255, 255, 0.95)',
      borderWidth: 1,
      borderColor: colors.divider,
      borderRadius: 12,
      paddingVertical: 13,
      paddingHorizontal: 10,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: isDark ? 0.18 : 0.04,
      shadowRadius: 8,
      elevation: 1,
    },
    statValue: {
      fontSize: 16,
      fontWeight: '700',
      color: isDark ? '#D4AE72' : emerald,
      marginBottom: 3,
      textAlign: 'center',
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    statLabel: {
      fontSize: 9.5,
      fontWeight: '500',
      letterSpacing: 0.5,
      textTransform: 'uppercase',
      color: colors.textMuted,
      textAlign: 'center',
    },

    /* ── Serene Botanical Bridge ── */
    sectionFloralBridge: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
    },

    /* ── Cemetery Showcase Section ── */
    showcaseSection: {
      position: 'relative',
      zIndex: 2,
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 22,
      maxWidth: 960,
      width: '100%',
      alignSelf: 'center',
    },
    showcaseHeader: {
      alignItems: 'center',
      marginBottom: 14,
      paddingHorizontal: 8,
    },
    showcaseEyebrow: {
      fontSize: 10,
      fontWeight: '700',
      letterSpacing: 1.8,
      color: brassText,
      textTransform: 'uppercase',
      marginBottom: 5,
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    showcaseTitle: {
      fontSize: isWide ? 28 : 23,
      fontWeight: '700',
      color: colors.text,
      textAlign: 'center',
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    showcaseDescription: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.textMuted,
      textAlign: 'center',
      marginTop: 5,
      maxWidth: 520,
    },

    /* ── Cinema Card ── */
    cinemaCard: {
      backgroundColor: colors.cardBg,
      borderWidth: 1,
      borderColor: colors.divider,
      borderTopWidth: 2.5,
      borderTopColor: brass,
      borderRadius: 18,
      padding: 10,
      gap: 10,
      shadowColor: '#112A1E',
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: isDark ? 0.35 : 0.1,
      shadowRadius: 24,
      elevation: 4,
    },
    viewer: {
      position: 'relative',
      width: '100%',
      aspectRatio: isWide ? 16 / 9 : 4 / 3,
      borderRadius: 12,
      overflow: 'hidden',
      backgroundColor: '#0D2118',
    },
    mediaStage: {
      ...StyleSheet.absoluteFillObject,
    },
    viewerImage: {
      width: '100%',
      height: '100%',
    },
    viewerImageContain: {
      padding: 8,
    },

    /* Top HUD */
    topOverlay: {
      position: 'absolute',
      top: 10,
      left: 10,
      right: 10,
      zIndex: 3,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    liveBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 5,
      paddingHorizontal: 10,
      borderRadius: 999,
      backgroundColor: 'rgba(14, 35, 25, 0.82)',
      borderWidth: 1,
      borderColor: 'rgba(197, 155, 95, 0.45)',
    },
    liveBadgeDot: {
      width: 7,
      height: 7,
      borderRadius: 3.5,
      backgroundColor: '#4ADE80',
    },
    liveBadgeText: {
      color: '#F8FAF8',
      fontSize: 9.5,
      fontWeight: '700',
      letterSpacing: 1,
      textTransform: 'uppercase',
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    topTools: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    toolBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingVertical: 6,
      paddingHorizontal: 9,
      borderRadius: 999,
      backgroundColor: 'rgba(14, 35, 25, 0.78)',
      borderWidth: 1,
      borderColor: 'rgba(255, 255, 255, 0.24)',
    },
    toolBtnText: {
      color: '#F8FAF8',
      fontSize: 11,
      fontWeight: '600',
    },

    /* Floating Prev / Next Arrows */
    navArrow: {
      position: 'absolute',
      top: '44%',
      zIndex: 4,
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: 'rgba(14, 35, 25, 0.7)',
      borderWidth: 1,
      borderColor: 'rgba(255, 255, 255, 0.36)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    navPrev: {
      left: 10,
    },
    navNext: {
      right: 10,
    },

    /* Bottom Caption Bar */
    captionBar: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 3,
      paddingTop: 20,
      paddingBottom: 13,
      paddingHorizontal: 13,
      backgroundColor: 'rgba(10, 26, 18, 0.82)',
      flexDirection: isWide ? 'row' : 'column',
      alignItems: isWide ? 'flex-end' : 'stretch',
      justifyContent: 'space-between',
      gap: 10,
    },
    captionCopy: {
      flex: isWide ? 1 : undefined,
      gap: 2,
    },
    captionIndex: {
      color: '#E4C58F',
      fontSize: 9.5,
      fontWeight: '700',
      letterSpacing: 1.3,
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    captionTitle: {
      color: '#FFFFFF',
      fontSize: 16,
      fontWeight: '700',
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    captionSub: {
      color: 'rgba(232, 242, 236, 0.9)',
      fontSize: 11.5,
      lineHeight: 16,
    },
    mapCtaBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 9,
      paddingHorizontal: 14,
      borderRadius: 999,
      backgroundColor: emerald,
      borderWidth: 1,
      borderColor: 'rgba(197, 155, 95, 0.7)',
    },
    mapCtaText: {
      color: '#FFFFFF',
      fontSize: 12,
      fontWeight: '700',
    },

    /* Progress Track */
    progressTrack: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: 3,
      zIndex: 5,
      backgroundColor: 'rgba(255, 255, 255, 0.2)',
    },
    progressFill: {
      height: '100%',
      backgroundColor: '#4ADE80',
    },

    /* Interactive Filmstrip Cards */
    filmstrip: {
      flexDirection: isWide ? 'row' : 'column',
      gap: 8,
    },
    thumbCard: {
      flex: isWide ? 1 : undefined,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 8,
      borderRadius: 11,
      backgroundColor: colors.appBg,
      borderWidth: 1.5,
      borderColor: colors.divider,
    },
    thumbCardActive: {
      backgroundColor: isDark ? 'rgba(20, 83, 45, 0.28)' : 'rgba(20, 83, 45, 0.06)',
      borderColor: isDark ? '#D4AE72' : emerald,
    },
    thumbPreview: {
      position: 'relative',
      width: 72,
      height: 46,
      borderRadius: 7,
      overflow: 'hidden',
      backgroundColor: '#112A1E',
      borderWidth: 1,
      borderColor: 'rgba(17, 42, 30, 0.18)',
    },
    thumbImg: {
      width: '100%',
      height: '100%',
    },
    gifChip: {
      position: 'absolute',
      right: 4,
      bottom: 4,
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 4,
      backgroundColor: 'rgba(14, 35, 25, 0.88)',
    },
    gifChipText: {
      color: '#4ADE80',
      fontSize: 8,
      fontWeight: '700',
      letterSpacing: 0.6,
    },
    thumbInfo: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    thumbNum: {
      fontSize: 9,
      fontWeight: '700',
      letterSpacing: 0.7,
      textTransform: 'uppercase',
      color: brassText,
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    thumbTitle: {
      fontSize: 12.5,
      fontWeight: '700',
      color: colors.text,
    },

    /* ── Fullscreen Theater Lightbox Modal ── */
    lightboxBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(8, 19, 13, 0.94)',
      justifyContent: 'center',
      padding: 16,
    },
    lightboxInner: {
      width: '100%',
      maxWidth: 960,
      alignSelf: 'center',
      gap: 12,
    },
    lightboxHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    lightboxTag: {
      color: '#E4C58F',
      fontSize: 10,
      fontWeight: '700',
      letterSpacing: 1.4,
      textTransform: 'uppercase',
      ...Platform.select({
        ios: { fontFamily: 'Menlo' },
        android: { fontFamily: 'monospace' },
      }),
    },
    lightboxTitle: {
      color: '#FFFFFF',
      fontSize: 18,
      fontWeight: '700',
      marginTop: 2,
      ...Platform.select({
        ios: { fontFamily: 'Georgia' },
        android: { fontFamily: 'serif' },
      }),
    },
    lightboxClose: {
      width: 38,
      height: 38,
      borderRadius: 19,
      borderWidth: 1,
      borderColor: 'rgba(255, 255, 255, 0.32)',
      backgroundColor: 'rgba(255, 255, 255, 0.1)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    lightboxStage: {
      position: 'relative',
      width: '100%',
      aspectRatio: isWide ? 16 / 9 : 4 / 3,
      borderRadius: 14,
      overflow: 'hidden',
      backgroundColor: '#0B1C14',
      borderWidth: 1,
      borderColor: 'rgba(197, 155, 95, 0.4)',
    },
    lightboxImg: {
      width: '100%',
      height: '100%',
    },
    lightboxFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    lightboxSub: {
      flex: 1,
      color: 'rgba(232, 242, 236, 0.85)',
      fontSize: 12,
    },
    lightboxCounter: {
      color: '#E4C58F',
      fontSize: 11,
      fontWeight: '700',
    },
  });
};
