import React, { useState, useEffect, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DASHBOARD_QUICK_ACTIONS, REMEMBRANCE_QUOTES } from '@repo/portal-shared';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Image,
  Modal,
  ActivityIndicator,
  Platform,
  Animated,
  Dimensions,
  RefreshControl,
} from 'react-native';
import { themeColors, Theme } from '../../App';

interface ScreenProps {
  baseUrl: string;
  onLocateGrave?: (graveData: any) => void;
  onNavigate?: (screen: 'inquiries' | 'mapping' | 'announcements') => void;
  theme?: Theme;
}

// Utility functions copied from web for consistency
const calculateAge = (birthDate: string, deathDate: string) => {
  if (!birthDate || !deathDate) return '-';
  try {
    const birth = new Date(birthDate);
    const death = new Date(deathDate);
    if (isNaN(birth.getTime()) || isNaN(death.getTime())) return '-';

    let age = death.getFullYear() - birth.getFullYear();
    const m = death.getMonth() - birth.getMonth();
    if (m < 0 || (m === 0 && death.getDate() < birth.getDate())) {
      age--;
    }
    return age;
  } catch (e) {
    return '-';
  }
};

const formatDate = (dateString: string) => {
  if (!dateString) return '-';
  try {
    const options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'long', day: 'numeric' };
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return dateString;
    return date.toLocaleDateString('en-US', options);
  } catch (e) {
    return dateString;
  }
};

const getGender = (record: any) => record.gender || record.sex || '-';
const getAge = (record: any) => record.age || calculateAge(record.birthDate || record.birthdate, record.deathDate || record.dateOfDeath);
const getBirthDate = (record: any) => record.birthDate || record.birthdate || record.dateOfBirth || '-';
const getDeathDate = (record: any) => record.deathDate || record.dateOfDeath || record.datePaid || '-';
const getCivilStatus = (record: any) => record.civilStatus || record.maritalStatus || record.status || '-';
const getNationality = (record: any) => record.nationality || record.citizenship || 'Filipino';
const getAddress = (record: any) => record.address || record.residence || '-';
const getPayor = (record: any) => record.payor || record.payer || record.payorName || '-';
const getContact = (record: any) => record.contact || record.phone || record.mobile || record.contactNo || '-';

const nameFunc = (record: any) => record.deceased || record.name || record.fullName || 'Unknown';

const SHOWCASE_SLIDES = [
  { image: 'public-cemetery-layout-cropped.png', alt: 'Overview of the public cemetery map', caption: 'Jasaan Public Cemetery' },
  { image: 'cemetery-layout-reference.png', alt: 'Reference layout of the cemetery grounds', caption: 'Cemetery Layout' },
  { image: 'cemetery-labeled-draft.png', alt: 'Labeled draft of cemetery grave plots', caption: 'Grave Plot Map' },
];
const TRIBUTE_STORAGE_KEYS = {
  candle: 'cemetery_candle_lit',
  flower: 'cemetery_flower_offered',
  dedication: 'cemetery_dedication_name',
};

export default function Dashboard({ baseUrl, onLocateGrave, onNavigate, theme = 'light' }: ScreenProps) {
  const colors = themeColors[theme];
  const styles = getStyles(colors);
  const [searchTerm, setSearchTerm] = useState('');
  const [deceasedRecords, setDeceasedRecords] = useState<any[]>([]);
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [showResults, setShowResults] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState<any | null>(null);
  const [activeQuoteIndex, setActiveQuoteIndex] = useState(0);
  const [candlesLit, setCandlesLit] = useState(384);
  const [hasLitCandle, setHasLitCandle] = useState(false);
  const [flowersOffered, setFlowersOffered] = useState(219);
  const [hasOfferedFlower, setHasOfferedFlower] = useState(false);
  const [dedication, setDedication] = useState('');
  const [dedicationInput, setDedicationInput] = useState('');
  const [dedicationOpen, setDedicationOpen] = useState(false);
  const [tributeMessage, setTributeMessage] = useState('');
  const [activeShowcaseIndex, setActiveShowcaseIndex] = useState(0);


  // Animation values
  const searchAnim = useRef(new Animated.Value(0)).current;

  const loadRecords = async (showIndicator = true) => {
    try {
      if (showIndicator) setLoading(true);
      const response = await fetch(`${baseUrl}/api/deceased`);
      const data = await response.json();
      if (data.success && data.records) {
        const dbRecords = data.records.map((r: any) => ({
          id: r.id,
          ref: r.REF_NO,
          payor: r.PAYORS_NAME,
          contact: r.CONTACT_NO,
          deceased: r.NAME_OF_DECEASED,
          address: r.ADDRESS,
          birthDate: r.DATE_OF_BIRTH ? (new Date(r.DATE_OF_BIRTH).toISOString().split('T')[0] || '') : '',
          deathDate: r.DATE_OF_DEATH ? (new Date(r.DATE_OF_DEATH).toISOString().split('T')[0] || '') : '',
          yearPaid: r.YEAR?.toString() || '',
          totalAmount: r.TOTAL_DUE,
          amountPaid: r.PAID,
          balance: r.BALANCE,
          paymentStatus: (r.STATUS || 'pending').toLowerCase(),
          remarks: r.REMARKS || '',
          gender: 'Male', // Default fallback
          civilStatus: 'Single',
          nationality: 'Filipino'
        }));
        setDeceasedRecords(dbRecords);
      }
    } catch (e) {
      console.error('Error fetching records in mobile app:', e);
    } finally {
      if (showIndicator) setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadRecords(false);
    setRefreshing(false);
  };

  useEffect(() => {
    loadRecords(true);

    // 30-second polling for real-time synchronization
    const interval = setInterval(() => {
      loadRecords(false);
    }, 30000);

    return () => {
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    let active = true;
    AsyncStorage.multiGet(Object.values(TRIBUTE_STORAGE_KEYS))
      .then((entries) => {
        if (!active) return;
        const saved = new Map(entries);
        setHasLitCandle(saved.get(TRIBUTE_STORAGE_KEYS.candle) === 'true');
        setHasOfferedFlower(saved.get(TRIBUTE_STORAGE_KEYS.flower) === 'true');
        setDedication(saved.get(TRIBUTE_STORAGE_KEYS.dedication) ?? '');
      })
      .catch((error) => console.error('Could not restore memorial tributes:', error));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setActiveQuoteIndex((index) => (index + 1) % REMEMBRANCE_QUOTES.length);
    }, 7000);
    return () => clearInterval(timer);
  }, []);

  const performSearch = (term: string) => {
    setSearchTerm(term);
    if (!term.trim()) {
      setShowResults(false);
      return;
    }

    const lowerTerm = term.toLowerCase().trim();
    const results = deceasedRecords.filter(record => {
      const deceasedName = (record.deceased || record.name || record.fullName || '').toLowerCase();
      const payorName = (record.payor || record.payer || '').toLowerCase();
      const ref = (record.ref || record.reference || record.id || '').toLowerCase();
      const plot = (record.remarks || record.plot || record.graveLocation || '').toLowerCase();

      return deceasedName.includes(lowerTerm) ||
        payorName.includes(lowerTerm) ||
        ref.includes(lowerTerm) ||
        plot.includes(lowerTerm);
    });

    setSearchResults(results);
    setShowResults(true);

    Animated.spring(searchAnim, {
      toValue: 1,
      useNativeDriver: true,
    }).start();
  };

  const getHighlightedText = (text: string, highlight: string) => {
    if (!highlight.trim()) return <Text style={[styles.resultName, { color: colors.text }]}>{text}</Text>;
    const regex = new RegExp(`(${highlight})`, 'gi');
    const parts = text.split(regex);
    return (
      <Text style={[styles.resultName, { color: colors.text }]} numberOfLines={1}>
        {parts.map((part, i) =>
          regex.test(part) ? (
            <Text key={i} style={{ backgroundColor: colors.goldBorder, color: colors.text }}>{part}</Text>
          ) : (
            <Text key={i}>{part}</Text>
          )
        )}
      </Text>
    );
  };

  const viewProfile = (record: any) => {
    setSelectedProfile(record);
    setShowResults(false);
  };

  const showTributeMessage = (message: string) => {
    setTributeMessage(message);
    setTimeout(() => setTributeMessage(''), 3500);
  };

  const lightCandle = () => {
    if (!hasLitCandle) {
      setHasLitCandle(true);
      setCandlesLit((count) => count + 1);
      void AsyncStorage.setItem(TRIBUTE_STORAGE_KEYS.candle, 'true')
        .catch((error) => console.error('Could not save candle tribute:', error));
      showTributeMessage('A candle has been lit in sacred remembrance.');
      return;
    }
    showTributeMessage('Your candle continues to burn warmly in peaceful memory.');
  };

  const offerFlower = () => {
    if (!hasOfferedFlower) {
      setHasOfferedFlower(true);
      setFlowersOffered((count) => count + 1);
      void AsyncStorage.setItem(TRIBUTE_STORAGE_KEYS.flower, 'true')
        .catch((error) => console.error('Could not save floral tribute:', error));
      showTributeMessage('A white rose has been placed in loving honor.');
      return;
    }
    showTributeMessage('Your floral tribute rests with dignity and peace.');
  };

  const saveDedication = () => {
    const name = dedicationInput.trim();
    if (!name) return;
    setDedication(name);
    setDedicationInput('');
    setDedicationOpen(false);
    void AsyncStorage.setItem(TRIBUTE_STORAGE_KEYS.dedication, name)
      .catch((error) => console.error('Could not save memorial dedication:', error));
    showTributeMessage(`Tribute dedicated with love for ${name}.`);
  };

  const clearDedication = () => {
    setDedication('');
    void AsyncStorage.removeItem(TRIBUTE_STORAGE_KEYS.dedication)
      .catch((error) => console.error('Could not clear memorial dedication:', error));
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.appBg }]}>
      <ScrollView 
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[colors.gold]}
            tintColor={colors.gold}
          />
        }
      >
        {/* Top brand line */}
        <View style={styles.topLine} />

        {/* Hero Section */}
        <View style={styles.heroSection}>
          <View style={styles.heroEyebrowPill}>
            <Text style={styles.heroEyebrow}>MUNICIPALITY OF JASAAN · ETERNAL REST CEMETERY PORTAL</Text>
          </View>
          <Text style={styles.heroTitle}>
            Eternal <Text style={styles.heroTitleGold}>Rest</Text>
          </Text>
          <View style={styles.heroOrnament} pointerEvents="none">
            <View style={styles.heroOrnamentLine} />
            <View style={styles.heroOrnamentDiamond}>
              <View style={styles.heroOrnamentDiamondInner} />
            </View>
            <View style={styles.heroOrnamentLine} />
          </View>
          <Text style={styles.heroSubtitle}>Preserving memory. Honoring lives. Guiding families.</Text>
          <Text style={styles.heroTagline}>Proudly Serving Families with Dignity &amp; Respect</Text>

          <View style={styles.quickActions}>
            {DASHBOARD_QUICK_ACTIONS.map((item) => (
              <TouchableOpacity
                key={item.screen}
                style={[styles.quickAction, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}
                onPress={() => onNavigate?.(item.screen)}
                activeOpacity={0.8}
              >
                <Text style={styles.quickActionIcon}>{item.mobileIcon}</Text>
                <View style={styles.quickActionCopy}>
                  <Text style={[styles.quickActionTitle, { color: colors.text }]}>{item.title}</Text>
                  <Text style={[styles.quickActionSubtitle, { color: colors.textMuted }]}>{item.subtitle}</Text>
                </View>
                <Text style={[styles.quickActionArrow, { color: colors.gold }]}>›</Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Search Wrap */}
          <View style={styles.searchWrap}>
            <View style={styles.searchLabelRow}>
              <View style={styles.searchDot} />
              <Text style={[styles.searchLabelText, { color: colors.gold }]}>Search Memorial Records:</Text>
              <Text style={[styles.searchLabelSub, { color: colors.textMuted }]}>
                locate records by deceased name, payor, or plot reference
              </Text>
            </View>
            <View style={[styles.searchBox, { backgroundColor: colors.inputBg, borderColor: colors.goldBorder }]}>
              <TextInput
                style={[styles.searchInput, { color: colors.text }]}
                placeholder="Search by name, lastname, plot..."
                placeholderTextColor={colors.boneDim}
                value={searchTerm}
                onChangeText={performSearch}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <TouchableOpacity
                style={[styles.searchBtn, { backgroundColor: colors.gold }]}
                onPress={() => performSearch(searchTerm)}
                activeOpacity={0.8}
              >
                <Text style={styles.searchBtnText}>🔍</Text>
              </TouchableOpacity>
            </View>

            {loading && (
              <ActivityIndicator color="#c9a84c" style={{ marginTop: 12 }} />
            )}

            {/* Autocomplete Search Results Overlay */}
            {showResults && (
              <View style={[styles.searchResultsContainer, { backgroundColor: colors.inputBg, borderColor: colors.goldBorder }]}>
                <View style={[styles.resultsHeader, { borderBottomColor: colors.divider }]}>
                  <Text style={[styles.resultsHeaderTitle, { color: colors.gold }]}>Search Results</Text>
                  <Text style={[styles.resultsCount, { color: colors.textMuted }]}>{searchResults.length} found</Text>
                </View>

                {searchResults.length === 0 ? (
                  <View style={styles.noResults}>
                    <Text style={[styles.noResultsText, { color: colors.textMuted }]}>No records found matching "{searchTerm}"</Text>
                  </View>
                ) : (
                  <ScrollView style={styles.resultsList} nestedScrollEnabled={true}>
                    {searchResults.map((record, index) => {
                      const gender = getGender(record);
                      const avatar = gender.toLowerCase() === 'male' ? '👨' :
                        (gender.toLowerCase() === 'female' ? '👩' : '⚰️');
                      const ref = record.ref || record.reference || record.id || 'No Ref';
                      const deathDate = record.deathDate || record.dateOfDeath || record.datePaid || '';

                      return (
                        <TouchableOpacity
                          key={index}
                          style={[styles.resultCard, { borderBottomColor: colors.divider }]}
                          onPress={() => viewProfile(record)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.resultAvatar}>{avatar}</Text>
                          <View style={styles.resultInfo}>
                            {getHighlightedText(nameFunc(record), searchTerm)}
                            <View style={styles.resultMeta}>
                              <Text style={[styles.resultMetaText, { color: colors.textMuted }]}>📋 {ref}</Text>
                              <Text style={[styles.resultMetaText, { color: colors.textMuted }]}>📅 {deathDate || 'Unknown'}</Text>
                            </View>
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                )}
              </View>
            )}
          </View>

          <Text style={[styles.taglineFooter, { color: colors.boneDim }]}>
            Search records by deceased name, family name, or plot reference.
          </Text>
        </View>

        <View style={styles.statsGrid} accessibilityLabel="Cemetery portal highlights">
          {[
            { value: deceasedRecords.length > 0 ? `${deceasedRecords.length.toLocaleString()}+` : '1,200+', label: 'Memorial Records' },
            { value: '100%', label: 'Digitized Mapping' },
            { value: '24 / 7', label: 'Public Portal' },
            { value: 'Jasaan', label: 'Municipal Cemetery' },
          ].map((item) => (
            <View
              key={item.label}
              style={[styles.statCard, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}
            >
              <Text style={[styles.statValue, { color: colors.gold }]}>{item.value}</Text>
              <Text style={[styles.statLabel, { color: colors.textMuted }]}>{item.label}</Text>
            </View>
          ))}
        </View>

        <View style={[styles.tributePavilion, { backgroundColor: colors.cardBg, borderColor: colors.goldBorder }]}>
          <Text style={[styles.tributeEyebrow, { color: colors.gold }]}>WORDS OF REMEMBRANCE &amp; SOLACE</Text>
          <View style={styles.quoteNavigation}>
            <TouchableOpacity
              style={[styles.quoteNavButton, { borderColor: colors.divider }]}
              onPress={() => setActiveQuoteIndex((index) => (index - 1 + REMEMBRANCE_QUOTES.length) % REMEMBRANCE_QUOTES.length)}
              accessibilityLabel="Previous remembrance quote"
            >
              <Text style={[styles.quoteNavText, { color: colors.gold }]}>‹</Text>
            </TouchableOpacity>
            <View style={styles.quoteContent}>
              <Text style={[styles.quoteText, { color: colors.text }]}>
                “{REMEMBRANCE_QUOTES[activeQuoteIndex]?.text}”
              </Text>
              <Text style={[styles.quoteAuthor, { color: colors.textMuted }]}>
                — {REMEMBRANCE_QUOTES[activeQuoteIndex]?.author}
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.quoteNavButton, { borderColor: colors.divider }]}
              onPress={() => setActiveQuoteIndex((index) => (index + 1) % REMEMBRANCE_QUOTES.length)}
              accessibilityLabel="Next remembrance quote"
            >
              <Text style={[styles.quoteNavText, { color: colors.gold }]}>›</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.quoteIndicators}>
            {REMEMBRANCE_QUOTES.map((quote, index) => (
              <TouchableOpacity
                key={quote.author}
                onPress={() => setActiveQuoteIndex(index)}
                style={[
                  styles.quoteIndicator,
                  { backgroundColor: index === activeQuoteIndex ? colors.gold : colors.divider },
                ]}
                accessibilityLabel={`Show remembrance quote ${index + 1}`}
              />
            ))}
          </View>
          {dedication ? (
            <TouchableOpacity
              style={[styles.dedicationRibbon, { backgroundColor: colors.goldHover }]}
              onPress={clearDedication}
            >
              <Text style={[styles.dedicationText, { color: colors.text }]}>
                🕯️ Dedicated with eternal love for: {dedication}  ×
              </Text>
            </TouchableOpacity>
          ) : null}
          <View style={styles.tributeActions}>
            <TouchableOpacity
              style={[styles.tributeButton, { borderColor: colors.goldBorder }]}
              onPress={lightCandle}
            >
              <Text style={styles.tributeIcon}>🕯️</Text>
              <Text style={[styles.tributeButtonText, { color: colors.text }]}>
                {hasLitCandle ? 'Candle Burning Warmly' : 'Light a Memorial Candle'}
              </Text>
              <Text style={[styles.tributeCount, { color: colors.gold }]}>{candlesLit.toLocaleString()}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tributeButton, { borderColor: colors.goldBorder }]}
              onPress={offerFlower}
            >
              <Text style={styles.tributeIcon}>🤍</Text>
              <Text style={[styles.tributeButtonText, { color: colors.text }]}>Offer a White Rose</Text>
              <Text style={[styles.tributeCount, { color: colors.gold }]}>{flowersOffered.toLocaleString()}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tributeButton, { borderColor: colors.goldBorder }]}
              onPress={() => {
                setDedicationInput(dedication);
                setDedicationOpen(true);
              }}
            >
              <Text style={styles.tributeIcon}>🕊️</Text>
              <Text style={[styles.tributeButtonText, { color: colors.text }]}>Dedicate a Tribute</Text>
              <Text style={[styles.tributeCount, { color: colors.gold }]}>+</Text>
            </TouchableOpacity>
          </View>
          {tributeMessage ? (
            <Text style={[styles.tributeMessage, { color: colors.gold }]}>{tributeMessage}</Text>
          ) : null}
        </View>

        <View style={styles.scrollCue}>
          <Text style={[styles.scrollCueText, { color: colors.gold }]}>MEMORIAL SHOWCASE &amp; VIDEO TOUR</Text>
          <View style={styles.scrollCueArrowWrap}>
            <View style={[styles.scrollCueChevron, { borderColor: colors.gold }]} />
          </View>
        </View>

        <View style={styles.showcaseFloralBridge}>
          <View style={styles.bridgeLine} />
          <View style={styles.bridgeDiamond}>
            <View style={styles.bridgeDiamondInner} />
          </View>
          <View style={styles.bridgeLine} />
        </View>

        <View style={[styles.showcaseSection, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
          <Text style={[styles.tributeEyebrow, { color: colors.gold }]}>A PLACE OF REMEMBRANCE</Text>
          <Text style={[styles.showcaseTitle, { color: colors.text }]}>Cemetery Showcase</Text>
          <Text style={[styles.showcaseDescription, { color: colors.textMuted }]}>
            Explore the cemetery grounds and grave plot map.
          </Text>
          <View style={styles.showcaseImageWrap}>
            <Image
              source={{ uri: `${baseUrl}/${SHOWCASE_SLIDES[activeShowcaseIndex]?.image}` }}
              style={styles.showcaseImage}
              resizeMode="cover"
              accessibilityLabel={SHOWCASE_SLIDES[activeShowcaseIndex]?.alt}
            />
            <View style={styles.showcaseCaption}>
              <Text style={styles.showcaseCaptionText}>{SHOWCASE_SLIDES[activeShowcaseIndex]?.caption}</Text>
            </View>
            <TouchableOpacity
              style={[styles.showcaseControl, styles.showcasePrevious]}
              onPress={() => setActiveShowcaseIndex((index) => (index - 1 + SHOWCASE_SLIDES.length) % SHOWCASE_SLIDES.length)}
              accessibilityLabel="Show previous cemetery image"
            >
              <Text style={styles.showcaseControlText}>‹</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.showcaseControl, styles.showcaseNext]}
              onPress={() => setActiveShowcaseIndex((index) => (index + 1) % SHOWCASE_SLIDES.length)}
              accessibilityLabel="Show next cemetery image"
            >
              <Text style={styles.showcaseControlText}>›</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.quoteIndicators}>
            {SHOWCASE_SLIDES.map((slide, index) => (
              <TouchableOpacity
                key={slide.image}
                onPress={() => setActiveShowcaseIndex(index)}
                style={[
                  styles.quoteIndicator,
                  { backgroundColor: index === activeShowcaseIndex ? colors.gold : colors.divider },
                ]}
                accessibilityLabel={`Show ${slide.caption}`}
              />
            ))}
          </View>
        </View>
      </ScrollView>

      <Modal
        visible={dedicationOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setDedicationOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.dedicationModal, { backgroundColor: colors.modalBg, borderColor: colors.goldBorder }]}>
            <Text style={[styles.dedicationTitle, { color: colors.text }]}>Dedicate a Memorial Tribute</Text>
            <Text style={[styles.dedicationHint, { color: colors.textMuted }]}>
              Enter the name of the person you wish to remember.
            </Text>
            <TextInput
              style={[styles.dedicationInput, { backgroundColor: colors.appBg, borderColor: colors.inputBorder, color: colors.text }]}
              placeholder="Name to remember"
              placeholderTextColor={colors.boneDim}
              value={dedicationInput}
              onChangeText={setDedicationInput}
              maxLength={100}
            />
            <View style={styles.dedicationModalActions}>
              <TouchableOpacity onPress={() => setDedicationOpen(false)}>
                <Text style={[styles.dedicationCancel, { color: colors.textMuted }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.dedicationSave, { backgroundColor: colors.gold }]}
                onPress={saveDedication}
                disabled={!dedicationInput.trim()}
              >
                <Text style={[styles.dedicationSaveText, { color: colors.stone }]}>Save Dedication</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Profile Details Modal */}
      {selectedProfile && (
        <Modal
          visible={true}
          transparent={true}
          animationType="fade"
          onRequestClose={() => setSelectedProfile(null)}
        >
          <View style={styles.modalOverlay}>
            <View style={[styles.profileCard, { backgroundColor: colors.modalBg, borderColor: colors.goldBorder }]}>
              <View style={[styles.profileHeader, { borderBottomColor: colors.divider }]}>
                <Text style={styles.profileAvatar}>
                  {getGender(selectedProfile).toLowerCase() === 'male' ? '👨' :
                    getGender(selectedProfile).toLowerCase() === 'female' ? '👩' : '⚰️'}
                </Text>
                <Text style={[styles.profileName, { color: colors.text }]}>{nameFunc(selectedProfile)}</Text>
                <Text style={[styles.profileRef, { color: colors.textMuted }]}>{selectedProfile.ref || selectedProfile.reference || selectedProfile.id || 'REF-000000'}</Text>
                <TouchableOpacity
                  style={styles.profileClose}
                  onPress={() => setSelectedProfile(null)}
                >
                  <Text style={[styles.closeText, { color: colors.textMuted }]}>&times;</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.profileBody}>
                <Text style={[styles.ripText, { color: colors.textDim }]}>Rest in Peace</Text>

                <View style={[styles.profileDetailRow, { borderBottomColor: colors.divider }]}>
                  <Text style={[styles.profileDetailLabel, { color: colors.textMuted }]}>Born</Text>
                  <Text style={[styles.profileDetailValue, { color: colors.text }]}>{formatDate(getBirthDate(selectedProfile))}</Text>
                </View>
                <View style={[styles.profileDetailRow, { borderBottomColor: colors.divider }]}>
                  <Text style={[styles.profileDetailLabel, { color: colors.textMuted }]}>Died</Text>
                  <Text style={[styles.profileDetailValue, { color: colors.text }]}>{formatDate(getDeathDate(selectedProfile))}</Text>
                </View>
                <View style={[styles.profileDetailRow, { borderBottomColor: colors.divider }]}>
                  <Text style={[styles.profileDetailLabel, { color: colors.textMuted }]}>Block / Lot</Text>
                  <Text style={[styles.profileDetailValue, { color: colors.gold }]}>
                    {selectedProfile.remarks || 'Standard Map Grid'}
                  </Text>
                </View>

                <View style={styles.profileActions}>
                  <TouchableOpacity
                    style={[styles.profileBtn, styles.profileBtnSecondary, { borderColor: colors.divider }]}
                    onPress={() => setSelectedProfile(null)}
                  >
                    <Text style={[styles.btnSecondaryText, { color: colors.text }]}>Close</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.profileBtn, styles.profileBtnPrimary]}
                    onPress={() => {
                      const locateData = {
                        name: nameFunc(selectedProfile),
                        plot: selectedProfile.remarks || 'A-1',
                        section: (selectedProfile.remarks && selectedProfile.remarks.charAt(0).toUpperCase()) || 'A',
                        born: getBirthDate(selectedProfile),
                        died: getDeathDate(selectedProfile),
                        age: getAge(selectedProfile),
                        cause: selectedProfile.cause || 'Natural Causes',
                        religion: selectedProfile.religion || 'Christian',
                        nationality: getNationality(selectedProfile),
                        kin: getPayor(selectedProfile),
                        contact: getContact(selectedProfile)
                      };
                      setSelectedProfile(null);
                      if (onLocateGrave) {
                        onLocateGrave(locateData);
                      }
                    }}
                  >
                    <Text style={styles.btnPrimaryText}>Locate Now</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </View>
        </Modal>
      )}

    </View>
  );
}

const getStyles = (colors: any) => StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  topLine: {
    height: 3,
    backgroundColor: colors.gold,
  },
  heroSection: {
    minHeight: 250,
    paddingVertical: 34,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroEyebrowPill: {
    width: '100%',
    maxWidth: 330,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.78)',
    borderWidth: 1,
    borderColor: 'rgba(212,174,114,0.18)',
    paddingHorizontal: 14,
    marginBottom: 14,
  },
  heroOrnament: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 14,
  },
  heroOrnamentLine: {
    width: 42,
    height: 1,
    backgroundColor: colors.gold,
    opacity: 0.42,
  },
  heroOrnamentDiamond: {
    width: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.gold,
    transform: [{ rotate: '45deg' }],
  },
  heroOrnamentDiamondInner: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: colors.gold,
  },
  heroEyebrow: {
    fontSize: 8,
    letterSpacing: 1.8,
    color: colors.gold,
    textAlign: 'center',
    textTransform: 'uppercase',
    ...Platform.select({
      ios: { fontFamily: 'DM Mono' },
      android: { fontFamily: 'monospace' },
    }),
  },
  heroTitle: {
    fontSize: 30,
    lineHeight: 36,
    color: colors.text,
    fontWeight: '700',
    marginTop: 0,
    textAlign: 'center',
    ...Platform.select({
      ios: { fontFamily: 'Cinzel' },
      android: { fontFamily: 'serif' },
    }),
  },
  heroTitleGold: {
    color: colors.gold,
  },
  heroSubtitle: {
    fontSize: 13,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 20,
    marginTop: 10,
    marginBottom: 6,
  },
  heroTagline: {
    fontSize: 8,
    color: colors.boneDim,
    letterSpacing: 1.3,
    textTransform: 'uppercase',
    textAlign: 'center',
    marginBottom: 22,
  },
  quickActions: {
    width: '100%',
    flexDirection: 'row',
    gap: 7,
    marginBottom: 22,
  },
  quickAction: {
    minHeight: 118,
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 6,
    paddingVertical: 12,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  quickActionIcon: {
    width: 46,
    height: 46,
    borderRadius: 12,
    textAlign: 'center',
    textAlignVertical: 'center',
    overflow: 'hidden',
    backgroundColor: colors.goldHover,
    borderWidth: 1,
    borderColor: colors.goldBorder,
    fontSize: 20,
    lineHeight: 44,
  },
  quickActionCopy: {
    width: '100%',
    alignItems: 'center',
  },
  quickActionTitle: {
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center',
  },
  quickActionSubtitle: {
    fontSize: 7,
    lineHeight: 10,
    marginTop: 2,
    textAlign: 'center',
    textTransform: 'uppercase',
  },
  quickActionArrow: {
    display: 'none',
  },
  searchWrap: {
    width: '100%',
    maxWidth: 500,
    marginBottom: 22,
    zIndex: 2,
  },
  searchLabelRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 8,
  },
  searchDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.gold,
  },
  searchLabelText: {
    fontSize: 11,
    fontWeight: '700',
  },
  searchLabelSub: {
    fontSize: 8,
  },
  searchBox: {
    flexDirection: 'row',
    borderWidth: 1.5,
    borderRadius: 12,
    overflow: 'hidden',
  },
  searchInput: {
    flex: 1,
    height: 58,
    paddingHorizontal: 16,
    fontSize: 14,
  },
  searchBtn: {
    width: 76,
    height: 58,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtnText: {
    fontSize: 16,
  },
  searchResultsContainer: {
    borderWidth: 1,
    borderRadius: 8,
    marginTop: 8,
    maxHeight: 250,
    padding: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
    elevation: 6,
  },
  resultsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(232, 224, 208, 0.1)',
    paddingBottom: 8,
    marginBottom: 8,
  },
  resultsHeaderTitle: {
    color: colors.gold,
    fontSize: 12,
    fontWeight: 'bold',
  },
  resultsCount: {
    color: colors.boneMuted,
    fontSize: 11,
  },
  noResults: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  noResultsText: {
    color: colors.boneMuted,
    fontSize: 13,
  },
  resultsList: {
    flexGrow: 0,
  },
  resultCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(232, 224, 208, 0.05)',
  },
  resultAvatar: {
    fontSize: 22,
    marginRight: 12,
  },
  resultInfo: {
    flex: 1,
  },
  resultName: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  resultMeta: {
    flexDirection: 'row',
    marginTop: 2,
  },
  resultMetaText: {
    color: colors.boneDim,
    fontSize: 11,
    marginRight: 16,
  },
  taglineFooter: {
    fontSize: 12,
    color: colors.boneDim,
    textAlign: 'center',
    marginTop: 20,
    fontStyle: 'italic',
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 9,
    marginHorizontal: 18,
    marginBottom: 18,
  },
  statCard: {
    width: '47%',
    minHeight: 72,
    borderWidth: 1,
    borderRadius: 9,
    padding: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statValue: {
    fontSize: 17,
    fontWeight: '700',
  },
  statLabel: {
    fontSize: 9,
    textAlign: 'center',
    marginTop: 4,
  },
  tributePavilion: {
    marginHorizontal: 18,
    marginBottom: 28,
    padding: 18,
    borderWidth: 1,
    borderRadius: 12,
  },
  tributeEyebrow: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.2,
    textAlign: 'center',
    marginBottom: 14,
  },
  quoteNavigation: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  quoteNavButton: {
    width: 34,
    height: 34,
    borderWidth: 1,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quoteNavText: {
    fontSize: 23,
    lineHeight: 26,
  },
  quoteContent: {
    flex: 1,
    alignItems: 'center',
  },
  quoteText: {
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    fontStyle: 'italic',
  },
  quoteAuthor: {
    fontSize: 10,
    marginTop: 8,
  },
  quoteIndicators: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 7,
    marginVertical: 13,
  },
  quoteIndicator: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  dedicationRibbon: {
    padding: 10,
    borderRadius: 7,
    marginBottom: 10,
  },
  dedicationText: {
    fontSize: 11,
    textAlign: 'center',
  },
  tributeActions: {
    gap: 8,
  },
  tributeButton: {
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tributeIcon: {
    fontSize: 17,
  },
  tributeButtonText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '600',
  },
  tributeCount: {
    fontSize: 11,
    fontWeight: '700',
  },
  tributeMessage: {
    fontSize: 11,
    textAlign: 'center',
    marginTop: 12,
  },
  dedicationModal: {
    width: '100%',
    maxWidth: 380,
    borderWidth: 1,
    borderRadius: 12,
    padding: 20,
  },
  dedicationTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  dedicationHint: {
    fontSize: 12,
    lineHeight: 18,
    marginTop: 7,
    marginBottom: 14,
  },
  dedicationInput: {
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 12,
  },
  dedicationModalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 18,
    marginTop: 16,
  },
  dedicationCancel: {
    fontSize: 12,
    fontWeight: '600',
  },
  dedicationSave: {
    minHeight: 40,
    borderRadius: 7,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dedicationSaveText: {
    fontSize: 11,
    fontWeight: '700',
  },
  showcaseSection: {
    marginHorizontal: 16,
    marginBottom: 30,
    padding: 20,
    borderWidth: 1,
    borderRadius: 14,
    alignItems: 'center',
  },
  scrollCue: {
    alignSelf: 'center',
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 999,
    borderColor: 'rgba(212,174,114,0.34)',
    backgroundColor: 'rgba(255,255,255,0.78)',
    paddingHorizontal: 14,
    marginTop: 4,
  },
  scrollCueText: {
    fontSize: 8,
    lineHeight: 10,
    letterSpacing: 1.2,
  },
  scrollCueArrowWrap: {
    width: 12,
    height: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollCueChevron: {
    width: 7,
    height: 7,
    borderRightWidth: 1.5,
    borderBottomWidth: 1.5,
    transform: [{ rotate: '45deg' }, { translateY: -2 }],
  },
  showcaseFloralBridge: {
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginVertical: 4,
  },
  bridgeLine: {
    width: 70,
    height: 1,
    backgroundColor: 'rgba(52,123,88,0.45)',
  },
  bridgeDiamond: {
    width: 12,
    height: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#6D9A7E',
    transform: [{ rotate: '45deg' }],
  },
  bridgeDiamondInner: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#6D9A7E',
  },
  showcaseTitle: {
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '700',
    textAlign: 'center',
  },
  showcaseDescription: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 14,
  },
  showcaseImageWrap: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: 14,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  showcaseImage: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
  },
  showcaseCaption: {
    backgroundColor: 'rgba(0,0,0,0.58)',
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  showcaseCaptionText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  showcaseControl: {
    position: 'absolute',
    top: '42%',
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.55)',
    backgroundColor: 'rgba(20,83,45,0.82)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  showcasePrevious: {
    left: 8,
  },
  showcaseNext: {
    right: 8,
  },
  showcaseControlText: {
    color: '#FFFFFF',
    fontSize: 25,
    lineHeight: 28,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    backgroundColor: 'rgba(0,0,0,0.58)',
  },
  profileCard: {
    borderWidth: 1,
    borderRadius: 12,
    width: '100%',
    maxWidth: 380,
    overflow: 'hidden',
  },
  profileHeader: {
    alignItems: 'center',
    paddingTop: 30,
    paddingBottom: 15,
    position: 'relative',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(201, 168, 76, 0.1)',
  },
  profileAvatar: {
    fontSize: 50,
    marginBottom: 10,
  },
  profileName: {
    fontSize: 20,
    fontWeight: 'bold',
    color: colors.text,
    textAlign: 'center',
    paddingHorizontal: 20,
    ...Platform.select({
      ios: { fontFamily: 'Cinzel' },
      android: { fontFamily: 'serif' },
    }),
  },
  profileRef: {
    fontSize: 11,
    color: colors.boneDim,
    marginTop: 4,
    letterSpacing: 1.5,
    ...Platform.select({
      ios: { fontFamily: 'DM Mono' },
      android: { fontFamily: 'monospace' },
    }),
  },
  profileClose: {
    position: 'absolute',
    top: 15,
    right: 20,
    padding: 5,
  },
  closeText: {
    fontSize: 24,
    color: colors.boneMuted,
  },
  profileBody: {
    padding: 24,
  },
  ripText: {
    textAlign: 'center',
    fontSize: 13,
    color: colors.textMuted,
    fontStyle: 'italic',
    marginBottom: 20,
  },
  profileDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(232, 224, 208, 0.05)',
  },
  profileDetailLabel: {
    color: colors.boneMuted,
    fontSize: 13,
  },
  profileDetailValue: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '500',
  },
  profileActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 30,
    gap: 12,
  },
  profileBtn: {
    flex: 1,
    height: 44,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileBtnSecondary: {
    backgroundColor: 'transparent',
    borderWidth: 1,
  },
  profileBtnPrimary: {
    // backgroundColor set inline via theme
  },
  btnSecondaryText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  btnPrimaryText: {
    color: colors.stone,
    fontSize: 13,
    fontWeight: '700',
  },
  ratingTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: colors.gold,
    textAlign: 'center',
    ...Platform.select({
      ios: { fontFamily: 'Cinzel' },
      android: { fontFamily: 'serif' },
    }),
  },
  ratingSubtitle: {
    color: colors.boneMuted,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 20,
  },
  ratingStars: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 20,
  },
  starBtn: {
    padding: 6,
  },
  starEmoji: {
    fontSize: 28,
    opacity: 0.35,
  },
  starEmojiFilled: {
    opacity: 1,
  },
  ratingComment: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 6,
    padding: 12,
    fontSize: 13,
    textAlignVertical: 'top',
    height: 70,
    marginBottom: 10,
  },
});
