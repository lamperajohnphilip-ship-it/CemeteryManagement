import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Image,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import Constants from 'expo-constants';
import { StatusBar } from 'expo-status-bar';
import { Feather } from '@expo/vector-icons';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  PORTAL_NAV_ITEMS,
  themeColors,
  type PortalScreen,
  type Theme,
  type ThemeColors,
} from '@repo/portal-shared';
export { themeColors, type Theme } from '@repo/portal-shared';

import AboutUs from './src/screens/AboutUs';
import Announcements from './src/screens/Announcements';
import ContactUs from './src/screens/ContactUs';
import Dashboard from './src/screens/Dashboard';
import GraveMapping from './src/screens/GraveMapping';
import Inquiries from './src/screens/Inquiries';

type ScreenType = PortalScreen;

function getBaseUrl(): string {
  if (
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
  ) {
    return `http://${window.location.hostname}:3000`;
  }

  const hostUri = Constants.expoConfig?.hostUri;
  if (hostUri) {
    return `http://${hostUri.split(':')[0]}:3000`;
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return window.location.origin;
  }

  return 'https://cemetery-management-web.vercel.app';
}

const BASE_URL = getBaseUrl();

const NAV_ITEMS: {
  screen: ScreenType;
  icon: keyof typeof Feather.glyphMap;
  label: string;
}[] = PORTAL_NAV_ITEMS;

export default function App() {
  const [activeScreen, setActiveScreen] = useState<ScreenType>('dashboard');
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [locateGraveData, setLocateGraveData] = useState<any>(null);
  const [inquiryPrefill, setInquiryPrefill] = useState<{ plot: string; notes: string } | null>(null);
  const [theme, setTheme] = useState<Theme>('light');
  const [themeReady, setThemeReady] = useState(false);
  const [systemLogo, setSystemLogo] = useState<string | null>(null);
  const [maintenanceMessage, setMaintenanceMessage] = useState('');
  const drawerAnimation = useRef(new Animated.Value(0)).current;
  const screenEnterAnimation = useRef(new Animated.Value(1)).current;
  const launchAnimation = useRef(new Animated.Value(0)).current;
  const launchFade = useRef(new Animated.Value(1)).current;
  const [launchVisible, setLaunchVisible] = useState(true);
  const colors: ThemeColors = themeColors[theme];

  useEffect(() => {
    const animation = Animated.sequence([
      Animated.timing(launchAnimation, {
        toValue: 1,
        duration: 650,
        useNativeDriver: true,
      }),
      Animated.delay(450),
      Animated.timing(launchFade, {
        toValue: 0,
        duration: 350,
        useNativeDriver: true,
      }),
    ]);
    animation.start(({ finished }) => {
      if (finished) setLaunchVisible(false);
    });
    return () => animation.stop();
  }, [launchAnimation, launchFade]);

  useEffect(() => {
    let active = true;
    fetch(`${BASE_URL}/api/settings/public`)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Could not load public settings (${response.status}).`);
        }
        return response.json();
      })
      .then((settings) => {
        if (!active) return;
        setSystemLogo(typeof settings.systemLogo === 'string' ? settings.systemLogo : null);
        setMaintenanceMessage(
          settings.maintenanceMode && typeof settings.maintenanceMessage === 'string'
            ? settings.maintenanceMessage
            : '',
        );
      })
      .catch((error) => console.error('Could not load public settings:', error));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem('cemetery_mobile_theme')
      .then((savedTheme) => {
        if (active && (savedTheme === 'light' || savedTheme === 'dark')) {
          setTheme(savedTheme);
        }
      })
      .catch((error) => console.error('Could not restore mobile theme:', error))
      .finally(() => {
        if (active) setThemeReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!themeReady) return;
    AsyncStorage.setItem('cemetery_mobile_theme', theme)
      .catch((error) => console.error('Could not save mobile theme:', error));
  }, [theme, themeReady]);

  useEffect(() => {
    screenEnterAnimation.setValue(0);
    Animated.timing(screenEnterAnimation, {
      toValue: 1,
      duration: 420,
      useNativeDriver: true,
    }).start();
  }, [activeScreen, screenEnterAnimation]);

  useEffect(() => {
    if (!drawerVisible) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeDrawer();
      return true;
    });
    return () => subscription.remove();
  }, [drawerVisible]);

  const openDrawer = () => {
    setDrawerVisible(true);
    Animated.timing(drawerAnimation, {
      toValue: 1,
      duration: 240,
      useNativeDriver: true,
    }).start();
  };

  const closeDrawer = () => {
    Animated.timing(drawerAnimation, {
      toValue: 0,
      duration: 200,
      useNativeDriver: true,
    }).start(() => setDrawerVisible(false));
  };

  const navigateTo = (screen: ScreenType) => {
    if (screen !== 'mapping') setLocateGraveData(null);
    if (screen !== 'inquiries') setInquiryPrefill(null);
    setActiveScreen(screen);
    closeDrawer();
  };

  const handleLocateGrave = (graveData: any) => {
    setLocateGraveData(graveData);
    setActiveScreen('mapping');
  };

  const handlePlotInquiry = (plot: string, notes: string) => {
    setInquiryPrefill({ plot, notes });
    setLocateGraveData(null);
    setActiveScreen('inquiries');
  };

  const renderActiveScreen = () => {
    const props = { baseUrl: BASE_URL, theme };
    switch (activeScreen) {
      case 'inquiries':
        return <Inquiries {...props} initialInquiry={inquiryPrefill} />;
      case 'mapping':
        return (
          <GraveMapping
            {...props}
            locateGraveData={locateGraveData}
            onInquire={handlePlotInquiry}
          />
        );
      case 'announcements':
        return <Announcements {...props} />;
      case 'about':
        return <AboutUs {...props} />;
      case 'contact':
        return <ContactUs {...props} onNavigate={navigateTo} />;
      default:
        return (
          <Dashboard
            {...props}
            onLocateGrave={handleLocateGrave}
            onNavigate={navigateTo}
          />
        );
    }
  };

  const screenTitle = NAV_ITEMS.find((item) => item.screen === activeScreen)?.label ?? 'HOME';
  const drawerTranslateX = drawerAnimation.interpolate({
    inputRange: [0, 1],
    outputRange: [-300, 0],
  });
  const overlayOpacity = drawerAnimation.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.52],
  });

  return (
    <SafeAreaProvider>
      <SafeAreaView
        edges={['left', 'right', 'bottom']}
        style={[styles.container, { backgroundColor: colors.appBg }]}
      >
        <SafeAreaView edges={['top']} style={{ backgroundColor: colors.navBg }}>
          <StatusBar style="light" backgroundColor={colors.navBg} />
          <View style={[styles.header, { backgroundColor: colors.navBg }]}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Open navigation menu"
              style={styles.menuButton}
              onPress={openDrawer}
            >
              <Feather name="menu" size={23} color="#FFFFFF" />
            </TouchableOpacity>
            <View style={styles.brand}>
              {systemLogo ? (
                <Image source={{ uri: systemLogo }} style={styles.logoImage} resizeMode="contain" />
              ) : (
                <Feather name="map-pin" size={18} color="#D4AE72" />
              )}
              <View>
                <Text style={styles.brandTitle}>ETERNAL REST</Text>
                <Text style={styles.brandSubtitle}>{screenTitle}</Text>
              </View>
            </View>
            <View style={styles.headerSpacer} />
          </View>
        </SafeAreaView>

        {maintenanceMessage ? (
          <View style={styles.maintenanceBanner}>
            <Feather name="alert-triangle" size={16} color="#9A743B" />
            <Text style={styles.maintenanceText}>{maintenanceMessage}</Text>
          </View>
        ) : null}

        <Animated.View
          style={[
            styles.content,
            {
              opacity: screenEnterAnimation,
              transform: [
                {
                  scale: screenEnterAnimation.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.992, 1],
                  }),
                },
              ],
            },
          ]}
        >
          {renderActiveScreen()}
        </Animated.View>

        {drawerVisible && (
          <>
            <TouchableWithoutFeedback onPress={closeDrawer}>
              <Animated.View
                style={[styles.overlay, { opacity: overlayOpacity, backgroundColor: '#030906' }]}
              />
            </TouchableWithoutFeedback>
            <Animated.View
              style={[
                styles.drawer,
                {
                  backgroundColor: colors.navBg,
                  transform: [{ translateX: drawerTranslateX }],
                },
              ]}
            >
              <SafeAreaView edges={['top']} style={{ backgroundColor: colors.navBg }}>
                <View style={[styles.drawerHeader, { borderBottomColor: colors.goldBorder }]}>
                  <View style={styles.drawerBrand}>
                    <Feather name="map-pin" size={18} color="#D4AE72" />
                    <View>
                      <Text style={styles.drawerTitle}>ETERNAL REST</Text>
                      <Text style={styles.drawerSubtitle}>Jasaan Cemetery Portal</Text>
                    </View>
                  </View>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Close navigation menu"
                    onPress={closeDrawer}
                  >
                    <Feather name="x" size={22} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>
              </SafeAreaView>
              <Text style={styles.menuLabel}>MENU</Text>
              <View style={styles.drawerItems}>
                {NAV_ITEMS.map((item) => {
                  const active = activeScreen === item.screen;
                  return (
                    <TouchableOpacity
                      key={item.screen}
                      accessibilityRole="button"
                      style={[
                        styles.drawerItem,
                        active && { backgroundColor: 'rgba(255,255,255,0.1)' },
                      ]}
                      onPress={() => navigateTo(item.screen)}
                    >
                      <Feather
                        name={item.icon}
                        size={18}
                        color={active ? '#D4AE72' : '#E6EFEA'}
                      />
                      <Text style={[styles.drawerItemText, active && styles.drawerItemTextActive]}>
                        {item.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <View style={[styles.drawerFooter, { borderTopColor: colors.goldBorder }]}>
                <Text style={styles.menuLabel}>APPEARANCE</Text>
                <View style={styles.themeRow}>
                  {(['light', 'dark'] as const).map((value) => (
                    <TouchableOpacity
                      key={value}
                      style={[
                        styles.themeButton,
                        theme === value && styles.themeButtonActive,
                      ]}
                      onPress={() => setTheme(value)}
                    >
                      <Feather
                        name={value === 'light' ? 'sun' : 'moon'}
                        size={14}
                        color={theme === value ? '#14532D' : '#E6EFEA'}
                      />
                      <Text
                        style={[
                          styles.themeButtonText,
                          theme === value && styles.themeButtonTextActive,
                        ]}
                      >
                        {value.toUpperCase()}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={styles.drawerFooterNote}>Municipality of Jasaan · MEEDO</Text>
              </View>
            </Animated.View>
          </>
        )}
      </SafeAreaView>

      {launchVisible ? (
        <Animated.View style={[styles.launchOverlay, { opacity: launchFade }]}>
          <Animated.View
            style={[
              styles.launchLogoFrame,
              {
                opacity: launchAnimation,
                transform: [
                  {
                    scale: launchAnimation.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.78, 1],
                    }),
                  },
                ],
              },
            ]}
          >
            <Image
              source={require('./assets/splash-icon.png')}
              style={styles.launchLogo}
              resizeMode="contain"
            />
          </Animated.View>
          <Animated.View
            style={{
              opacity: launchAnimation,
              transform: [{
                translateY: launchAnimation.interpolate({
                  inputRange: [0, 1],
                  outputRange: [12, 0],
                }),
              }],
            }}
          >
            <Text style={styles.launchTitle}>Cemetery Management</Text>
            <Text style={styles.launchSubtitle}>Jasaan Cemetery Portal</Text>
          </Animated.View>
        </Animated.View>
      ) : null}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(197,155,95,0.35)',
  },
  menuButton: {
    width: 42,
    height: 44,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  brand: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  logoImage: {
    width: 30,
    height: 30,
  },
  brandTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 1.8,
  },
  brandSubtitle: {
    color: '#E6EFEA',
    fontSize: 9,
    letterSpacing: 1.2,
    marginTop: 2,
  },
  headerSpacer: {
    width: 28,
  },
  maintenanceBanner: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    backgroundColor: '#F9F3EA',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  maintenanceText: {
    flex: 1,
    color: '#6B5129',
    fontSize: 12,
  },
  content: {
    flex: 1,
  },
  launchOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 200,
    elevation: 200,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    backgroundColor: '#123B2B',
  },
  launchLogoFrame: {
    width: 154,
    height: 154,
    marginBottom: 26,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 77,
    borderWidth: 3,
    borderColor: '#D4AE72',
    backgroundColor: '#FFFFFF',
  },
  launchLogo: {
    width: 136,
    height: 136,
    borderRadius: 68,
  },
  launchTitle: {
    color: '#FFFFFF',
    fontSize: 23,
    fontWeight: '700',
    letterSpacing: 0.4,
    textAlign: 'center',
  },
  launchSubtitle: {
    marginTop: 8,
    color: '#E6EFEA',
    fontSize: 12,
    letterSpacing: 1.2,
    textAlign: 'center',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 149,
  },
  drawer: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 300,
    zIndex: 150,
  },
  drawerHeader: {
    minHeight: 94,
    paddingHorizontal: 20,
    paddingVertical: 18,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  drawerBrand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  drawerTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 1.5,
  },
  drawerSubtitle: {
    color: '#E6EFEA',
    fontSize: 10,
    marginTop: 4,
  },
  menuLabel: {
    color: '#D4AE72',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.8,
    marginHorizontal: 20,
    marginTop: 20,
    marginBottom: 8,
  },
  drawerItems: {
    flex: 1,
    paddingHorizontal: 10,
  },
  drawerItem: {
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  drawerItemText: {
    color: '#E6EFEA',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1.1,
  },
  drawerItemTextActive: {
    color: '#FFFFFF',
  },
  drawerFooter: {
    borderTopWidth: 1,
    paddingBottom: 18,
  },
  themeRow: {
    flexDirection: 'row',
    gap: 8,
    marginHorizontal: 16,
  },
  themeButton: {
    flex: 1,
    minHeight: 38,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(230,239,234,0.2)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  themeButtonActive: {
    backgroundColor: '#FFFFFF',
    borderColor: '#FFFFFF',
  },
  themeButtonText: {
    color: '#E6EFEA',
    fontSize: 10,
    fontWeight: '700',
  },
  themeButtonTextActive: {
    color: '#14532D',
  },
  drawerFooterNote: {
    color: '#E6EFEA',
    fontSize: 9,
    textAlign: 'center',
    marginTop: 16,
  },
});
