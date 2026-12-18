import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  Text as NativeText,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, { Circle, G, Polyline, Rect, Text as SvgText } from 'react-native-svg';
import { Feather } from '@expo/vector-icons';
import { Theme, themeColors } from '../../App';
import { findWalkingRoute } from '../../../web/app/(user)/grave-mapping/routeGuide';
import { getDefaultPlotPosition, MAP_HEIGHT, MAP_WIDTH } from '../../../web/app/(admin)/admin/grave-mapping/mapGeometry';
import { isPublicCemeteryMaps } from '../../../web/lib/cemetery-map';
import AsyncStorage from '@react-native-async-storage/async-storage';

type PlotStatus = 'available' | 'occupied' | 'reserved' | 'maintenance';

interface GravePerson {
  id: string;
  name: string;
  birthDate: string;
  deathDate: string;
  memorialText?: string;
  layerIndex?: number;
}

interface Plot {
  id: string;
  label: string;
  status: PlotStatus;
  layerCount?: number;
  layerStatuses?: PlotStatus[];
  position?: {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number;
  };
  people: GravePerson[];
}

interface CemeteryMap {
  id: string;
  name: string;
  publicationStatus?: 'published' | 'creating';
  occupiedPlotCount?: number;
  ground?: { width: number; height: number };
  roads: { id: string; points: { x: number; y: number }[]; style: 'marked' | 'edge'; width: number }[];
  landmarks?: { id: string; type: string; x: number; y: number }[];
  plots: Plot[];
}

interface ScreenProps {
  baseUrl: string;
  locateGraveData?: { name?: string; plot?: string };
  theme?: Theme;
  onInquire?: (plot: string, notes: string) => void;
}

const STATUS_LEGEND: { value: PlotStatus; label: string }[] = [
  { value: 'available', label: 'Available' },
  { value: 'occupied', label: 'Occupied' },
  { value: 'reserved', label: 'Reserved' },
  { value: 'maintenance', label: 'Maintenance' },
];

const STATUS_FILTERS: { value: 'all' | PlotStatus; label: string }[] = [
  { value: 'all', label: 'All plots' },
  ...STATUS_LEGEND,
];

const STATUS_COLORS: Record<PlotStatus, string> = {
  available: '#6E9A72',
  occupied: '#A6B99A',
  reserved: '#6B9DA1',
  maintenance: '#C59B5F',
};
const PUBLIC_MAP_CACHE_KEY = 'cemetery_public_maps';

function getMapSize(map: CemeteryMap) {
  return {
    width: Math.max(MAP_WIDTH, map.ground?.width ?? MAP_WIDTH),
    height: Math.max(MAP_HEIGHT, map.ground?.height ?? MAP_HEIGHT),
  };
}

function getPlotPosition(plot: Plot, index: number, mapId: string) {
  if (plot.position) return plot.position;
  return getDefaultPlotPosition(index, mapId === 'lower-cemetery');
}

function getPlotStatus(plot: Plot, layerIndex: number): PlotStatus {
  const person = plot.people.find((entry, index) => (entry.layerIndex ?? index) === layerIndex);
  if (person) return 'occupied';
  if (plot.layerStatuses?.[layerIndex]) return plot.layerStatuses[layerIndex];
  return layerIndex === 0 ? plot.status : 'available';
}

function MapPreview({ map }: { map: CemeteryMap }) {
  const { width, height } = getMapSize(map);
  return (
    <Svg width="100%" height={130} viewBox={`0 0 ${width} ${height}`}>
      <Rect width={width} height={height} fill="#F1F4EE" />
      {map.roads.map((road) => (
        <Polyline
          key={road.id}
          points={road.points.map((point) => `${point.x},${point.y}`).join(' ')}
          fill="none"
          stroke="#D8D1B3"
          strokeWidth={Math.max(road.width, 5)}
          strokeLinecap="round"
        />
      ))}
      {map.plots.slice(0, 180).map((plot, index) => {
        const position = getPlotPosition(plot, index, map.id);
        return (
          <Rect
            key={plot.id}
            x={position.x}
            y={position.y}
            width={position.width}
            height={position.height}
            rx={2}
            fill={STATUS_COLORS[plot.status]}
            transform={position.rotation
              ? `rotate(${position.rotation} ${position.x + position.width / 2} ${position.y + position.height / 2})`
              : undefined}
          />
        );
      })}
    </Svg>
  );
}

export default function GraveMapping({
  baseUrl,
  locateGraveData,
  theme = 'light',
  onInquire,
}: ScreenProps) {
  const colors = themeColors[theme];
  const [maps, setMaps] = useState<CemeteryMap[]>([]);
  const [selectedMapId, setSelectedMapId] = useState('');
  const [selectedPlotId, setSelectedPlotId] = useState<string | null>(null);
  const [selectedLayer, setSelectedLayer] = useState(0);
  const [routeGuideVisible, setRouteGuideVisible] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | PlotStatus>('all');
  const [mapSearch, setMapSearch] = useState('');
  const [plotSearch, setPlotSearch] = useState('');
  const [overviewFilter, setOverviewFilter] = useState<'all' | 'ready' | 'coming-soon'>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [offlineNotice, setOfflineNotice] = useState('');
  const [zoom, setZoom] = useState(1);

  const loadMaps = useCallback(async (showLoader = false) => {
    if (showLoader) setLoading(true);
    try {
      const response = await fetch(`${baseUrl}/api/cemetery-layout`, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok || !result.success || !Array.isArray(result.maps)) {
        throw new Error(result.error || 'Could not load the cemetery map.');
      }
      const nextMaps = result.maps as CemeteryMap[];
      setMaps(nextMaps);
      setError('');
      setOfflineNotice('');
      setSelectedMapId((current) => {
        const currentMap = nextMaps.find((map) => map.id === current && map.publicationStatus !== 'creating');
        return currentMap?.id ?? nextMaps.find((map) => map.publicationStatus !== 'creating')?.id ?? '';
      });
      try {
        await AsyncStorage.setItem(PUBLIC_MAP_CACHE_KEY, JSON.stringify({
          maps: nextMaps,
          updatedAt: typeof result.updatedAt === 'string' ? result.updatedAt : null,
          cachedAt: new Date().toISOString(),
        }));
      } catch (cacheError) {
        console.error('Could not save an offline copy of the cemetery map:', cacheError);
        setOfflineNotice('Map refreshed, but an offline copy could not be saved.');
      }
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : 'Could not load the cemetery map.';
      try {
        const cachedText = await AsyncStorage.getItem(PUBLIC_MAP_CACHE_KEY);
        if (cachedText) {
          const cached: unknown = JSON.parse(cachedText);
          if (
            typeof cached !== 'object' ||
            cached === null ||
            !('maps' in cached) ||
            !isPublicCemeteryMaps(cached.maps)
          ) {
            throw new Error('The saved cemetery map has an unexpected format.');
          }
          const cachedMaps = cached.maps;
          setMaps(cachedMaps);
          setSelectedMapId((current) => (
            cachedMaps.find((map) => map.id === current && map.publicationStatus !== 'creating')?.id ??
            cachedMaps.find((map) => map.publicationStatus !== 'creating')?.id ??
            ''
          ));
          const cachedAt = 'cachedAt' in cached && typeof cached.cachedAt === 'string'
            ? new Date(cached.cachedAt)
            : null;
          setOfflineNotice(
            cachedAt && !Number.isNaN(cachedAt.getTime())
              ? `Offline copy · saved ${cachedAt.toLocaleString()}`
              : 'Showing a saved offline map.',
          );
          setError('');
          return;
        }
      } catch (cacheError) {
        console.error('Could not read the saved cemetery map:', cacheError);
      }
      setError(message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [baseUrl]);

  useEffect(() => {
    void loadMaps(true);
    const timer = setInterval(() => void loadMaps(), 15000);
    return () => clearInterval(timer);
  }, [loadMaps]);

  const selectedMap = maps.find((map) => map.id === selectedMapId) ?? null;

  useEffect(() => {
    if (!selectedMap || !locateGraveData) return;
    const nameQuery = locateGraveData.name?.trim().toLowerCase() ?? '';
    const plotQuery = locateGraveData.plot?.trim().toLowerCase() ?? '';
    if (!nameQuery && !plotQuery) return;
    const match = selectedMap.plots.find((plot) =>
      Boolean(plotQuery && plot.label.toLowerCase().includes(plotQuery)) ||
      Boolean(nameQuery && plot.people.some((person) => person.name.toLowerCase().includes(nameQuery))),
    );
    if (match) setSelectedPlotId(match.id);
  }, [locateGraveData, selectedMap]);

  const availableMaps = useMemo(() => {
    const query = mapSearch.trim().toLowerCase();
    return maps.filter((map) => {
      const isPublished = map.publicationStatus !== 'creating';
      const matchesStatus = overviewFilter === 'all' ||
        (overviewFilter === 'ready' && isPublished) ||
        (overviewFilter === 'coming-soon' && !isPublished);
      return matchesStatus && (!query || map.name.toLowerCase().includes(query));
    });
  }, [maps, mapSearch, overviewFilter]);

  const mapSize = selectedMap ? getMapSize(selectedMap) : { width: 900, height: 760 };
  const selectedPlot = selectedMap?.plots.find((plot) => plot.id === selectedPlotId) ?? null;
  const selectedPlotIndex = selectedMap?.plots.findIndex((plot) => plot.id === selectedPlotId) ?? -1;
  const selectedPlotPosition = selectedMap && selectedPlot && selectedPlotIndex >= 0
    ? getPlotPosition(selectedPlot, selectedPlotIndex, selectedMap.id)
    : null;
  const selectedPerson = selectedPlot?.people.find(
    (person, index) => (person.layerIndex ?? index) === selectedLayer,
  );
  const layerCount = selectedPlot
    ? Math.max(selectedPlot.layerCount ?? 1, selectedPlot.layerStatuses?.length ?? 0, selectedPlot.people.length, 1)
    : 1;
  const routeGuide = useMemo(() => {
    if (!selectedMap || !selectedPlot || !selectedPlotPosition) return null;
    const gates = selectedMap.landmarks?.filter((landmark) => landmark.type === 'gate') ?? [];
    if (!gates.length) return { error: 'This map does not have a published gate location.' };
    const destination = {
      x: selectedPlotPosition.x + selectedPlotPosition.width / 2,
      y: selectedPlotPosition.y + selectedPlotPosition.height / 2,
    };
    const start = gates.reduce((nearest, gate) => (
      Math.hypot(gate.x - destination.x, gate.y - destination.y) <
      Math.hypot(nearest.x - destination.x, nearest.y - destination.y)
        ? gate
        : nearest
    ));
    const obstacles = selectedMap.plots.map((plot, index) => ({
      id: plot.id,
      position: getPlotPosition(plot, index, selectedMap.id),
    }));
    return findWalkingRoute(
      selectedMap.roads,
      { x: start.x, y: start.y },
      destination,
      obstacles,
      selectedPlot.id,
      mapSize,
    );
  }, [mapSize, selectedMap, selectedPlot, selectedPlotPosition]);
  const filteredPlots = useMemo(() => {
    if (!selectedMap) return [];
    const query = plotSearch.trim().toLowerCase().replace(/^grave\s*/i, '');
    const matches = selectedMap.plots
      .map((plot, index) => ({ plot, index }))
      .filter(({ plot }) => statusFilter === 'all' || plot.status === statusFilter)
      .filter(({ plot }) => !query ||
        plot.label.toLowerCase().includes(query) ||
        plot.id.toLowerCase().includes(query) ||
        plot.people.some((person) => person.name.toLowerCase().includes(query)));
    return query ? matches.slice(0, 12) : matches;
  }, [plotSearch, selectedMap, statusFilter]);

  const selectSearchResult = (plot: Plot) => {
    setSelectedPlotId(plot.id);
    setSelectedLayer(0);
    setStatusFilter('all');
  };

  const sharePlot = async () => {
    if (!selectedMap || !selectedPlot) return;
    const url = `${baseUrl}/grave-mapping?map=${encodeURIComponent(selectedMap.id)}&grave=${encodeURIComponent(selectedPlot.id)}&layer=${selectedLayer}`;
    try {
      await Share.share({
        title: `${selectedPlot.label} · ${selectedMap.name}`,
        message: `View ${selectedPlot.label} on the ${selectedMap.name} cemetery map: ${url}`,
      });
    } catch (shareError) {
      Alert.alert(
        'Could not share location',
        shareError instanceof Error ? shareError.message : 'Please try again.',
      );
    }
  };

  if (loading) {
    return (
      <View style={[styles.centerState, { backgroundColor: colors.appBg }]}>
        <ActivityIndicator size="large" color={colors.gold} />
        <NativeText style={[styles.stateText, { color: colors.textMuted }]}>Loading cemetery maps…</NativeText>
      </View>
    );
  }

  if (error && maps.length === 0) {
    return (
      <View style={[styles.centerState, { backgroundColor: colors.appBg }]}>
        <Feather name="alert-circle" size={28} color="#B91C1C" />
        <NativeText style={[styles.stateText, { color: colors.text }]}>{error}</NativeText>
        <TouchableOpacity style={[styles.primaryButton, { backgroundColor: colors.gold }]} onPress={() => void loadMaps(true)}>
          <NativeText style={[styles.primaryButtonText, { color: colors.stone }]}>Retry</NativeText>
        </TouchableOpacity>
      </View>
    );
  }

  if (!selectedMap) {
    return (
      <ScrollView
        style={[styles.container, { backgroundColor: colors.appBg }]}
        contentContainerStyle={styles.pageContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadMaps();
            }}
            tintColor={colors.gold}
          />
        }
      >
        <Text style={[styles.eyebrow, { color: colors.gold }]}>PUBLIC CEMETERY MAPS</Text>
        <Text style={[styles.pageTitle, { color: colors.text }]}>Find a location, with care.</Text>
        <Text style={[styles.intro, { color: colors.textMuted }]}>
          Explore cemetery layouts, check plot availability, and find the right resting place.
        </Text>
        {offlineNotice ? <Text style={[styles.offlineNotice, { color: colors.textMuted }]}>{offlineNotice}</Text> : null}
        <TextInput
          style={[styles.searchInput, { color: colors.text, backgroundColor: colors.cardBg, borderColor: colors.divider }]}
          value={mapSearch}
          onChangeText={setMapSearch}
          placeholder="Search cemetery maps"
          placeholderTextColor={colors.textDim}
        />
        <View style={styles.filterRow}>
          {([
            ['all', 'All maps'],
            ['ready', 'Ready'],
            ['coming-soon', 'Coming soon'],
          ] as const).map(([value, label]) => (
            <TouchableOpacity
              key={value}
              onPress={() => setOverviewFilter(value)}
              style={[
                styles.chip,
                { borderColor: colors.divider },
                overviewFilter === value && { backgroundColor: colors.gold, borderColor: colors.gold },
              ]}
            >
              <NativeText style={{ color: overviewFilter === value ? colors.stone : colors.textMuted }}>
                {label}
              </NativeText>
            </TouchableOpacity>
          ))}
        </View>
        {availableMaps.length ? availableMaps.map((map) => {
          const published = map.publicationStatus !== 'creating';
          const occupied = map.occupiedPlotCount ?? map.plots.filter((plot) => plot.status === 'occupied').length;
          const available = map.plots.filter((plot) => plot.status === 'available').length;
          return (
            <TouchableOpacity
              key={map.id}
              style={[styles.mapCard, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}
              disabled={!published}
              onPress={() => {
                setSelectedMapId(map.id);
                setSelectedPlotId(null);
                setPlotSearch('');
                setZoom(1);
              }}
            >
              <View style={styles.previewWrap}><MapPreview map={map} /></View>
              <View style={styles.mapCardBody}>
                <NativeText style={[styles.cardEyebrow, { color: colors.gold }]}>
                  {published ? 'READY TO EXPLORE' : 'AVAILABLE SOON'}
                </NativeText>
                <NativeText style={[styles.mapName, { color: colors.text }]}>{map.name}</NativeText>
                <NativeText style={[styles.mapStats, { color: colors.textMuted }]}>
                  {map.plots.length} plots · {occupied} occupied · {available} available
                </NativeText>
                <NativeText style={[styles.mapAction, { color: colors.gold }]}>
                  {published ? 'Explore map  →' : 'Map in preparation'}
                </NativeText>
              </View>
            </TouchableOpacity>
          );
        }) : (
          <View style={[styles.emptyState, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
            <Feather name="map" size={30} color={colors.gold} />
            <NativeText style={[styles.mapName, { color: colors.text }]}>
              {maps.length ? 'No matching maps' : 'No cemetery maps yet'}
            </NativeText>
            <NativeText style={[styles.intro, { color: colors.textMuted }]}>
              {maps.length ? 'Try another search or availability filter.' : 'Public maps will appear when they are ready to explore.'}
            </NativeText>
          </View>
        )}
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.appBg }]}
      contentContainerStyle={styles.pageContent}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void loadMaps();
          }}
          tintColor={colors.gold}
        />
      }
    >
      <TouchableOpacity
        style={styles.backButton}
        onPress={() => {
          setSelectedMapId('');
          setSelectedPlotId(null);
        }}
      >
        <Feather name="arrow-left" size={17} color={colors.gold} />
        <NativeText style={[styles.backText, { color: colors.gold }]}>All cemetery maps</NativeText>
      </TouchableOpacity>
      <Text style={[styles.eyebrow, { color: colors.gold }]}>CEMETERY LAYOUT</Text>
      <Text style={[styles.pageTitle, { color: colors.text }]}>{selectedMap.name}</Text>
      <Text style={[styles.intro, { color: colors.textMuted }]}>
        Search a grave or select a plot to view its details.
      </Text>
      {offlineNotice ? <Text style={[styles.offlineNotice, { color: colors.textMuted }]}>{offlineNotice}</Text> : null}

      <View style={styles.searchRow}>
        <TextInput
          style={[styles.searchInput, styles.plotSearchInput, { color: colors.text, backgroundColor: colors.cardBg, borderColor: colors.divider }]}
          value={plotSearch}
          onChangeText={setPlotSearch}
          placeholder="Search grave number or resident"
          placeholderTextColor={colors.textDim}
          returnKeyType="search"
        />
        {plotSearch ? (
          <TouchableOpacity onPress={() => setPlotSearch('')} style={styles.clearButton}>
            <Feather name="x" size={18} color={colors.textMuted} />
          </TouchableOpacity>
        ) : null}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
        {STATUS_FILTERS.map((filter) => (
          <TouchableOpacity
            key={filter.value}
            onPress={() => setStatusFilter(filter.value)}
            style={[
              styles.chip,
              { borderColor: colors.divider },
              statusFilter === filter.value && { backgroundColor: colors.gold, borderColor: colors.gold },
            ]}
          >
            <NativeText style={{ color: statusFilter === filter.value ? colors.stone : colors.textMuted }}>
              {filter.label}
            </NativeText>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {plotSearch.trim() ? (
        <View style={[styles.searchResults, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
          {filteredPlots.length ? filteredPlots.map(({ plot }) => (
            <TouchableOpacity
              key={plot.id}
              style={[styles.searchResult, { borderBottomColor: colors.divider }]}
              onPress={() => selectSearchResult(plot)}
            >
              <View style={[styles.statusDot, { backgroundColor: STATUS_COLORS[plot.status] }]} />
              <View style={styles.searchResultText}>
                <NativeText style={[styles.searchResultTitle, { color: colors.text }]}>{plot.label}</NativeText>
                <NativeText style={[styles.searchResultSubtitle, { color: colors.textMuted }]}>
                  {plot.people.map((person) => person.name).join(', ') || plot.status}
                </NativeText>
              </View>
              <Feather name="chevron-right" size={18} color={colors.textDim} />
            </TouchableOpacity>
          )) : (
            <NativeText style={[styles.noResults, { color: colors.textMuted }]}>No graves match your search.</NativeText>
          )}
        </View>
      ) : null}

      <View style={[styles.mapToolbar, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
        <NativeText style={[styles.mapToolbarTitle, { color: colors.text }]}>
          {selectedMap.plots.length.toLocaleString()} plots
        </NativeText>
        <View style={styles.zoomControls}>
          <TouchableOpacity
            accessibilityLabel="Zoom out"
            style={[styles.zoomButton, { borderColor: colors.divider }]}
            onPress={() => setZoom((value) => Math.max(0.5, Number((value - 0.25).toFixed(2))))}
          >
            <Feather name="minus" size={16} color={colors.text} />
          </TouchableOpacity>
          <NativeText style={[styles.zoomLabel, { color: colors.textMuted }]}>{Math.round(zoom * 100)}%</NativeText>
          <TouchableOpacity
            accessibilityLabel="Zoom in"
            style={[styles.zoomButton, { borderColor: colors.divider }]}
            onPress={() => setZoom((value) => Math.min(2.5, Number((value + 0.25).toFixed(2))))}
          >
            <Feather name="plus" size={16} color={colors.text} />
          </TouchableOpacity>
        </View>
      </View>

      <View style={[styles.mapViewport, { backgroundColor: '#F1F4EE', borderColor: colors.divider }]}>
        <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator>
          <ScrollView nestedScrollEnabled showsVerticalScrollIndicator>
            <Svg width={mapSize.width * zoom} height={mapSize.height * zoom} viewBox={`0 0 ${mapSize.width} ${mapSize.height}`}>
              <Rect width={mapSize.width} height={mapSize.height} fill="#F1F4EE" />
              {selectedMap.roads.map((road) => (
                <Polyline
                  key={road.id}
                  points={road.points.map((point) => `${point.x},${point.y}`).join(' ')}
                  fill="none"
                  stroke={road.style === 'edge' ? '#9CA68F' : '#D8D1B3'}
                  strokeWidth={road.width}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
              {selectedMap.plots.map((plot, index) => {
                const position = getPlotPosition(plot, index, selectedMap.id);
                const visible = statusFilter === 'all' || plot.status === statusFilter;
                const selected = selectedPlotId === plot.id;
                return (
                  <G
                    key={plot.id}
                    rotation={position.rotation ?? 0}
                    origin={`${position.x + position.width / 2}, ${position.y + position.height / 2}`}
                  >
                    <Rect
                      x={position.x}
                      y={position.y}
                      width={position.width}
                      height={position.height}
                      rx={2}
                      fill={STATUS_COLORS[plot.status]}
                      opacity={visible ? 1 : 0.16}
                      stroke={selected ? '#14532D' : '#FFFFFF'}
                      strokeWidth={selected ? 4 : 1}
                      onPress={() => selectSearchResult(plot)}
                    />
                    {position.width > 40 && (
                      <SvgText
                        x={position.x + position.width / 2}
                        y={position.y + position.height / 2 + 3}
                        fontSize={Math.min(11, position.height * 0.4)}
                        fill="#26372C"
                        textAnchor="middle"
                        onPress={() => selectSearchResult(plot)}
                      >
                        {plot.label}
                      </SvgText>
                    )}
                  </G>
                );
              })}
              {selectedMap.landmarks?.map((landmark) => (
                <G key={landmark.id}>
                  <Circle cx={landmark.x} cy={landmark.y} r={13} fill="#14532D" />
                  <SvgText x={landmark.x} y={landmark.y + 4} fontSize={11} fill="#FFFFFF" textAnchor="middle">
                    {landmark.type === 'gate' ? 'G' : landmark.type === 'chapel' ? 'C' : landmark.type === 'parking' ? 'P' : '•'}
                  </SvgText>
                </G>
              ))}
              {routeGuideVisible && routeGuide && 'route' in routeGuide && routeGuide.route ? (
                <G>
                  {[
                    routeGuide.route.startConnectorPoints,
                    routeGuide.route.roadPoints,
                    routeGuide.route.gapPoints,
                  ].filter((points) => points.length > 1).map((points, index) => (
                    <G key={index}>
                      <Polyline
                        points={points.map((point) => `${point.x},${point.y}`).join(' ')}
                        fill="none"
                        stroke="#FFFFFF"
                        strokeWidth={12}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <Polyline
                        points={points.map((point) => `${point.x},${point.y}`).join(' ')}
                        fill="none"
                        stroke="#166534"
                        strokeWidth={7}
                        strokeDasharray={index === 1 ? undefined : '8 6'}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </G>
                  ))}
                </G>
              ) : null}
            </Svg>
          </ScrollView>
        </ScrollView>
      </View>

      <View style={styles.legend}>
        {STATUS_LEGEND.map((filter) => (
          <View key={filter.value} style={styles.legendItem}>
            <View style={[styles.statusDot, { backgroundColor: STATUS_COLORS[filter.value] }]} />
            <NativeText style={[styles.legendText, { color: colors.textMuted }]}>{filter.label}</NativeText>
          </View>
        ))}
      </View>

      {routeGuideVisible && selectedPlot ? (
        <View style={[styles.routeCard, { backgroundColor: colors.cardBg, borderColor: colors.goldBorder }]}>
          <View style={styles.detailHeader}>
            <Text style={[styles.cardEyebrow, { color: colors.gold }]}>VISITOR ROUTE</Text>
            <TouchableOpacity onPress={() => setRouteGuideVisible(false)} accessibilityLabel="Hide walking guide">
              <Feather name="x" size={20} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
          {routeGuide && 'route' in routeGuide && routeGuide.route ? (
            routeGuide.route.directions.map((direction, index) => (
              <Text key={`${index}-${direction}`} style={[styles.routeDirection, { color: colors.text }]}>
                {index + 1}. {direction}
              </Text>
            ))
          ) : (
            <Text style={[styles.intro, { color: colors.textMuted }]}>
              {routeGuide && 'error' in routeGuide
                ? routeGuide.error
                : 'Select a grave to calculate walking directions from the nearest cemetery gate.'}
            </Text>
          )}
        </View>
      ) : null}

      {selectedPlot ? (
        <View style={[styles.detailCard, { backgroundColor: colors.cardBg, borderColor: colors.goldBorder }]}>
          <View style={styles.detailHeader}>
            <View style={styles.detailTitleGroup}>
              <Text style={[styles.cardEyebrow, { color: colors.gold }]}>PLOT DETAILS</Text>
              <Text style={[styles.detailTitle, { color: colors.text }]}>{selectedPlot.label}</Text>
            </View>
            <TouchableOpacity onPress={() => setSelectedPlotId(null)} accessibilityLabel="Close plot details">
              <Feather name="x" size={20} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
          {layerCount > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.layerRow}>
              {Array.from({ length: layerCount }, (_, index) => (
                <TouchableOpacity
                  key={index}
                  onPress={() => setSelectedLayer(index)}
                  style={[
                    styles.layerButton,
                    { borderColor: colors.divider },
                    selectedLayer === index && { backgroundColor: colors.gold, borderColor: colors.gold },
                  ]}
                >
                  <Text style={{ color: selectedLayer === index ? colors.stone : colors.text }}>
                    {selectedPlot.label}{index > 0 ? `.${index}` : ''}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null}
          <View style={styles.detailRow}>
            <Text style={[styles.detailLabel, { color: colors.textMuted }]}>STATUS</Text>
            <Text style={[styles.detailValue, { color: STATUS_COLORS[getPlotStatus(selectedPlot, selectedLayer)] }]}>
              {getPlotStatus(selectedPlot, selectedLayer).toUpperCase()}
            </Text>
          </View>
          {selectedPerson ? (
            <>
              <View style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: colors.textMuted }]}>RESIDENT</Text>
                <Text style={[styles.detailValue, { color: colors.text }]}>{selectedPerson.name}</Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: colors.textMuted }]}>BORN</Text>
                <Text style={[styles.detailValue, { color: colors.text }]}>{selectedPerson.birthDate || 'Not recorded'}</Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: colors.textMuted }]}>DIED</Text>
                <Text style={[styles.detailValue, { color: colors.text }]}>{selectedPerson.deathDate || 'Not recorded'}</Text>
              </View>
              {selectedPerson.memorialText ? (
                <Text style={[styles.memorialText, { color: colors.textMuted }]}>{selectedPerson.memorialText}</Text>
              ) : null}
            </>
          ) : (
            <Text style={[styles.intro, { color: colors.textMuted }]}>No resident information is published for this plot.</Text>
          )}
          <View style={styles.detailActions}>
            <TouchableOpacity
              style={[styles.secondaryButton, { borderColor: colors.divider }]}
              onPress={() => void sharePlot()}
            >
              <Feather name="share-2" size={15} color={colors.gold} />
              <Text style={[styles.secondaryButtonText, { color: colors.gold }]}>Share</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.secondaryButton, { borderColor: colors.divider }]}
              onPress={() => setRouteGuideVisible(true)}
            >
              <Feather name="navigation" size={15} color={colors.gold} />
              <Text style={[styles.secondaryButtonText, { color: colors.gold }]}>Directions</Text>
            </TouchableOpacity>
            {getPlotStatus(selectedPlot, selectedLayer) === 'available' ? (
              <TouchableOpacity
                style={[styles.primaryButton, { backgroundColor: colors.gold }]}
                onPress={() => onInquire?.(
                  `${selectedMap.name} · Grave ${selectedPlot.label}${selectedLayer ? `.${selectedLayer}` : ''}`,
                  `I would like to inquire about the availability of Grave ${selectedPlot.label} in ${selectedMap.name}.`,
                )}
              >
                <Text style={[styles.primaryButtonText, { color: colors.stone }]}>Inquire about plot</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : null}
      <Text style={[styles.lastUpdated, { color: colors.textDim }]}>Map data refreshes automatically.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  pageContent: { padding: 18, paddingBottom: 42 },
  centerState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  stateText: { marginTop: 12, textAlign: 'center', fontSize: 14 },
  eyebrow: { fontSize: 10, fontWeight: '700', letterSpacing: 1.8, marginBottom: 8 },
  pageTitle: { fontSize: 26, lineHeight: 33, fontWeight: '600' },
  intro: { fontSize: 13, lineHeight: 20, marginTop: 8, marginBottom: 16 },
  offlineNotice: { fontSize: 10, lineHeight: 15, marginBottom: 8 },
  searchInput: { height: 46, borderWidth: 1, borderRadius: 8, paddingHorizontal: 13, fontSize: 13 },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 12 },
  chip: { paddingVertical: 8, paddingHorizontal: 12, borderWidth: 1, borderRadius: 18 },
  mapCard: { borderWidth: 1, borderRadius: 12, marginTop: 12, overflow: 'hidden' },
  previewWrap: { height: 130, backgroundColor: '#F1F4EE' },
  mapCardBody: { padding: 16 },
  cardEyebrow: { fontSize: 9, fontWeight: '700', letterSpacing: 1.5 },
  mapName: { fontSize: 18, fontWeight: '600', marginTop: 5 },
  mapStats: { fontSize: 11, marginTop: 7 },
  mapAction: { fontSize: 12, fontWeight: '700', marginTop: 12 },
  emptyState: { alignItems: 'center', padding: 24, borderWidth: 1, borderRadius: 12, marginTop: 16 },
  backButton: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  backText: { fontSize: 12, fontWeight: '700' },
  searchRow: { flexDirection: 'row', alignItems: 'center' },
  plotSearchInput: { flex: 1 },
  clearButton: { position: 'absolute', right: 12, padding: 8 },
  searchResults: { borderWidth: 1, borderRadius: 8, marginTop: 8, paddingHorizontal: 12 },
  searchResult: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1 },
  searchResultText: { flex: 1 },
  searchResultTitle: { fontSize: 13, fontWeight: '700' },
  searchResultSubtitle: { fontSize: 10, marginTop: 3 },
  noResults: { paddingVertical: 14, fontSize: 12 },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  mapToolbar: { marginTop: 8, padding: 10, borderWidth: 1, borderRadius: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  mapToolbarTitle: { fontSize: 12, fontWeight: '700' },
  zoomControls: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  zoomButton: { width: 30, height: 30, borderWidth: 1, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  zoomLabel: { fontSize: 10, minWidth: 36, textAlign: 'center' },
  mapViewport: { height: 420, borderWidth: 1, overflow: 'hidden', borderRadius: 8, marginTop: 8 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingVertical: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendText: { fontSize: 10 },
  routeCard: { borderWidth: 1, borderRadius: 10, padding: 14, marginTop: 8 },
  routeDirection: { fontSize: 12, lineHeight: 19, marginBottom: 7 },
  detailCard: { borderWidth: 1, borderRadius: 10, padding: 16, marginTop: 8 },
  detailHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  detailTitleGroup: { flex: 1 },
  detailTitle: { fontSize: 20, fontWeight: '600', marginTop: 4 },
  layerRow: { gap: 8, paddingBottom: 10 },
  layerButton: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 7 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#E2E8E4' },
  detailLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  detailValue: { fontSize: 12, fontWeight: '600', textAlign: 'right', flexShrink: 1 },
  memorialText: { fontSize: 12, lineHeight: 18, marginTop: 12 },
  detailActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16 },
  secondaryButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 14, height: 42, borderWidth: 1, borderRadius: 7 },
  secondaryButtonText: { fontSize: 11, fontWeight: '700' },
  primaryButton: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 15, minHeight: 42, borderRadius: 7 },
  primaryButtonText: { fontSize: 11, fontWeight: '700' },
  lastUpdated: { textAlign: 'center', fontSize: 10, marginTop: 16 },
});
