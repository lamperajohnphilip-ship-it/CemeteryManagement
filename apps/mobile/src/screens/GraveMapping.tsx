import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Alert,
  Image,
  Modal,
  Keyboard,
  PanResponder,
  Platform,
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
import Svg, { Circle, Defs, G, LinearGradient, Path, Polyline, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { Feather } from '@expo/vector-icons';
import { Theme, themeColors } from '../../App';
import {
  findWalkingRoute,
  type MapPoint,
  type RouteObstacle,
  type WalkingRoute,
  type WalkingRouteError,
} from '../../../web/app/(user)/grave-mapping/routeGuide';
import { getDefaultPlotPosition, MAP_HEIGHT, MAP_WIDTH } from '../../../web/app/(admin)/admin/grave-mapping/mapGeometry';
import {
  CEMETERY_SECTION_GRID_CELL_HEIGHT,
  CEMETERY_SECTION_GRID_CELL_WIDTH,
  type CemeteryLandmark,
  getGraveLayerLabel,
  getCemeterySectionGridCellLabel,
  isPublicCemeteryMaps,
} from '../../../web/lib/cemetery-map';
import AsyncStorage from '@react-native-async-storage/async-storage';

type PlotStatus = 'available' | 'occupied' | 'reserved' | 'maintenance';

interface GravePerson {
  id: string;
  name: string;
  birthDate: string;
  deathDate: string;
  photoDataUrl?: string;
  memorialText?: string;
  layerIndex?: number;
}

interface Plot {
  id: string;
  label: string;
  status: PlotStatus;
  layerCount?: number;
  layerStatuses?: PlotStatus[];
  referenceBlue?: boolean;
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
  sectionGridCellWidth?: number;
  sectionGridCellHeight?: number;
  roads: { id: string; points: { x: number; y: number }[]; style: 'marked' | 'edge'; width: number }[];
  landmarks?: CemeteryLandmark[];
  sections?: {
    id: string;
    name: string;
    x: number;
    y: number;
    width: number;
    height: number;
    gridLabels?: string[] | Record<string, string>;
  }[];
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
const MAP_TAP_HIT_SLOP = 8;
const MAP_TAP_MOVE_THRESHOLD = 10;
const PUBLIC_MAP_CACHE_KEY = 'cemetery_public_maps';

interface MapTransform {
  zoom: number;
  x: number;
  y: number;
}

interface RouteStop {
  plotId: string;
  label: string;
  point: MapPoint;
}

interface RouteLeg {
  stop: RouteStop;
  route: WalkingRoute | null;
  error: WalkingRouteError | null;
}

interface CachedRoutePath {
  route: WalkingRoute | null;
  error: WalkingRouteError | null;
}

type RoutePickMode = 'start' | 'destination' | null;

function getRoutePlotLabel(label: string) {
  const trimmedLabel = label.trim();
  return /^\d+$/.test(trimmedLabel) ? `GRAVE ${trimmedLabel}` : trimmedLabel;
}

function getOrdinalDestinationLabel(index: number) {
  const position = index + 1;
  const suffix = position % 100 >= 11 && position % 100 <= 13
    ? 'TH'
    : position % 10 === 1
      ? 'ST'
      : position % 10 === 2
        ? 'ND'
        : position % 10 === 3
          ? 'RD'
          : 'TH';
  return `${position}${suffix} DESTINATION`;
}

function getRouteErrorMessage(error: WalkingRouteError) {
  switch (error) {
    case 'no-roads':
      return 'No walkable roads are mapped for this cemetery.';
    case 'grave-off-road':
      return 'No mapped road is close enough to this grave.';
    case 'roads-disconnected':
      return 'The mapped roads do not connect to this grave.';
    case 'layout-too-complex':
      return 'A route could not be calculated from this road layout.';
    case 'no-clear-path':
      return 'No clear gap connects the road to this grave.';
  }
}

function getMapSize(map: CemeteryMap) {
  return {
    width: Math.max(MAP_WIDTH, map.ground?.width ?? MAP_WIDTH),
    height: Math.max(MAP_HEIGHT, map.ground?.height ?? MAP_HEIGHT),
  };
}

function clampMapTransform(
  transform: MapTransform,
  viewportSize: { width: number; height: number },
): MapTransform {
  const width = Math.max(1, viewportSize.width);
  const height = Math.max(1, viewportSize.height);
  const maxX = Math.max(0, (width * transform.zoom - width) / 2);
  const maxY = Math.max(0, (height * transform.zoom - height) / 2);
  return {
    ...transform,
    x: Math.max(-maxX, Math.min(maxX, transform.x)),
    y: Math.max(-maxY, Math.min(maxY, transform.y)),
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

function formatPersonDate(value: string) {
  if (!value) return 'Not recorded';
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return value;
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function renderSectionGrid(map: CemeteryMap, gridVisible: boolean) {
  const cellWidth = Math.max(1, map.sectionGridCellWidth ?? CEMETERY_SECTION_GRID_CELL_WIDTH);
  const cellHeight = Math.max(1, map.sectionGridCellHeight ?? CEMETERY_SECTION_GRID_CELL_HEIGHT);

  return map.sections?.map((section, sectionIndex) => {
    const columns = Math.floor(section.width / cellWidth);
    const rows = Math.floor(section.height / cellHeight);
    const gridWidth = columns * cellWidth;
    const gridHeight = rows * cellHeight;
    const gridLines = [
      ...Array.from({ length: Math.max(0, columns - 1) }, (_, index) => {
        const x = section.x + (index + 1) * cellWidth;
        return `M ${x} ${section.y} V ${section.y + gridHeight}`;
      }),
      ...Array.from({ length: Math.max(0, rows - 1) }, (_, index) => {
        const y = section.y + (index + 1) * cellHeight;
        return `M ${section.x} ${y} H ${section.x + gridWidth}`;
      }),
    ].join(' ');
    const labelWidth = Math.min(
      Math.max(52, section.name.length * 7 + 12),
      Math.max(10, section.width - 12),
    );

    return (
      <G key={section.id}>
        <Rect
          x={section.x}
          y={section.y}
          width={section.width}
          height={section.height}
          fill={gridVisible ? 'rgba(224, 240, 205, 0.045)' : 'none'}
          stroke={gridVisible ? 'rgba(30, 75, 46, 0.88)' : 'rgba(255, 255, 255, 0.72)'}
          strokeWidth={0.75}
          vectorEffect="non-scaling-stroke"
        />
        {gridVisible && (
          <>
            {columns > 0 && rows > 0 ? (
              <>
                <Rect
                  x={section.x}
                  y={section.y}
                  width={gridWidth}
                  height={gridHeight}
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.9)"
                  strokeWidth={0.75}
                  vectorEffect="non-scaling-stroke"
                />
                {gridLines ? (
                  <Path
                    d={gridLines}
                    fill="none"
                    stroke="rgba(255, 255, 255, 0.9)"
                    strokeWidth={0.75}
                    strokeLinecap="square"
                    strokeLinejoin="miter"
                    vectorEffect="non-scaling-stroke"
                  />
                ) : null}
                {Array.from({ length: columns * rows }, (_, index) => {
                  const row = Math.floor(index / columns);
                  const column = index % columns;
                  const label = getCemeterySectionGridCellLabel(
                    section,
                    sectionIndex,
                    row,
                    column,
                    columns,
                    rows,
                  );
                  if (!label) return null;
                  const centerX = section.x + column * cellWidth + cellWidth / 2;
                  const centerY = section.y + row * cellHeight + cellHeight / 2;
                  return (
                    <G key={`${section.id}-${row}:${column}`}>
                      <SvgText
                        x={centerX}
                        y={centerY + 5}
                        fontSize={14}
                        fontWeight="800"
                        fill="#FFFFFF"
                        textAnchor="middle"
                      >
                        {label}
                      </SvgText>
                    </G>
                  );
                })}
              </>
            ) : null}
            <Rect
              x={section.x + (section.width - labelWidth) / 2}
              y={section.y + 4}
              width={labelWidth}
              height={18}
              rx={4}
              fill="rgba(255, 255, 255, 0.92)"
              stroke="rgba(38, 55, 42, 0.28)"
              strokeWidth={0.75}
            />
            <SvgText
              x={section.x + section.width / 2}
              y={section.y + 17}
              fontSize={11}
              fontWeight="700"
              fill="#26372A"
              textAnchor="middle"
            >
              {section.name}
            </SvgText>
          </>
        )}
      </G>
    );
  });
}

function MapPreview({ map, dark = false }: { map: CemeteryMap; dark?: boolean }) {
  const { width, height } = getMapSize(map);
  return (
    <Svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet">
      <Rect width={width} height={height} fill={dark ? 'transparent' : '#F1F4EE'} />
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
            fill={dark
              ? plot.people.length
                ? '#B9C9A7'
                : plot.status === 'reserved'
                  ? '#B9D1D2'
                  : plot.status === 'maintenance'
                    ? '#D9C58F'
                    : '#D6D6CB'
              : STATUS_COLORS[plot.status]}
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
  const [activeLabelPlotId, setActiveLabelPlotId] = useState<string | null>(null);
  const [selectedLayer, setSelectedLayer] = useState(0);
  const [routeGuideVisible, setRouteGuideVisible] = useState(false);
  const [routeStart, setRouteStart] = useState<MapPoint | null>(null);
  const [routeStartPlotId, setRouteStartPlotId] = useState<string | null>(null);
  const [routeStopPlotIds, setRouteStopPlotIds] = useState<string[]>([]);
  const [hasCustomRoutePlan, setHasCustomRoutePlan] = useState(false);
  const [routePickMode, setRoutePickMode] = useState<RoutePickMode>(null);
  const [routeStopSearchText, setRouteStopSearchText] = useState('');
  const [routeSelectionError, setRouteSelectionError] = useState('');
  const [sectionGridVisible, setSectionGridVisible] = useState(false);
  const [mapSearchOpen, setMapSearchOpen] = useState(false);
  const [mapFullscreen, setMapFullscreen] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<{ uri: string; title: string } | null>(null);
  const [mapSwitchingId, setMapSwitchingId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | PlotStatus>('all');
  const [mapSearch, setMapSearch] = useState('');
  const [plotSearch, setPlotSearch] = useState('');
  const [overviewFilter, setOverviewFilter] = useState<'all' | 'ready' | 'coming-soon'>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [offlineNotice, setOfflineNotice] = useState('');
  const [zoom, setZoom] = useState(1);
  const [mapPageHeight, setMapPageHeight] = useState(0);
  const [detailsContentHeight, setDetailsContentHeight] = useState(0);
  const [routeStartDragActive, setRouteStartDragActive] = useState(false);
  const [mapViewportSize, setMapViewportSize] = useState({ width: 0, height: 0 });
  const [mapViewportOrigin, setMapViewportOrigin] = useState({ x: 0, y: 0 });
  const mapViewportRef = useRef<View>(null);
  const measureMapViewportOrigin = useCallback(() => {
    mapViewportRef.current?.measureInWindow((x, y) => {
      setMapViewportOrigin((current) => (
        current.x === x && current.y === y ? current : { x, y }
      ));
    });
  }, []);
  const overviewEnter = useRef(new Animated.Value(0)).current;
  const mapCardEntrance = useRef(new Map<string, Animated.Value>()).current;
  const mapSwitchEnter = useRef(new Animated.Value(0)).current;
  const mapContentEnter = useRef(new Animated.Value(0)).current;
  const routeStartBeforePickingRef = useRef<MapPoint | null>(null);
  const routeStartPlotIdBeforePickingRef = useRef<string | null>(null);
  const firstRouteStartRef = useRef<MapPoint | null>(null);
  const firstRouteStartPlotIdRef = useRef<string | null>(null);
  const routePathCacheRef = useRef(new WeakMap<CemeteryMap, Map<string, CachedRoutePath>>());
  const [routeLegs, setRouteLegs] = useState<RouteLeg[]>([]);
  const [routeCalculating, setRouteCalculating] = useState(false);
  const draggingRouteStartRef = useRef(false);
  const mapTapCandidateRef = useRef<string | null>(null);
  const mapZoomValue = useRef(new Animated.Value(1)).current;
  const mapTranslateXValue = useRef(new Animated.Value(0)).current;
  const mapTranslateYValue = useRef(new Animated.Value(0)).current;
  const inverseMapZoomValue = useMemo(
    () => mapZoomValue.interpolate({
      inputRange: [1, 2.4],
      outputRange: [1, 1 / 2.4],
      extrapolate: 'clamp',
    }),
    [mapZoomValue],
  );
  const routeStartDragXValue = useRef(new Animated.Value(0)).current;
  const routeStartDragYValue = useRef(new Animated.Value(0)).current;
  const mapTransformRef = useRef<MapTransform>({ zoom: 1, x: 0, y: 0 });
  const mapGestureStart = useRef({
    zoom: 1,
    x: 0,
    y: 0,
    distance: 0,
    focalX: 0,
    focalY: 0,
    gestureDx: 0,
    gestureDy: 0,
  });
  const pendingMapTransformRef = useRef<MapTransform | null>(null);
  const gestureFrameRef = useRef<number | null>(null);
  const applyMapTransform = useCallback((transform: MapTransform) => {
    mapTransformRef.current = transform;
    mapZoomValue.setValue(transform.zoom);
    mapTranslateXValue.setValue(transform.x);
    mapTranslateYValue.setValue(transform.y);
  }, [mapTranslateXValue, mapTranslateYValue, mapZoomValue]);
  const flushMapGestureUpdate = useCallback(() => {
    if (gestureFrameRef.current !== null) cancelAnimationFrame(gestureFrameRef.current);
    gestureFrameRef.current = null;
    const pending = pendingMapTransformRef.current;
    if (pending) {
      applyMapTransform(pending);
      pendingMapTransformRef.current = null;
    }
    setZoom(mapTransformRef.current.zoom);
  }, [applyMapTransform]);
  const scheduleMapGestureUpdate = useCallback((transform: MapTransform) => {
    mapTransformRef.current = transform;
    pendingMapTransformRef.current = transform;
    if (gestureFrameRef.current === null) {
      gestureFrameRef.current = requestAnimationFrame(() => {
        gestureFrameRef.current = null;
        const pending = pendingMapTransformRef.current;
        if (pending) {
          applyMapTransform(pending);
          pendingMapTransformRef.current = null;
        }
      });
    }
  }, [applyMapTransform]);

  useEffect(() => () => {
    if (gestureFrameRef.current !== null) cancelAnimationFrame(gestureFrameRef.current);
  }, []);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    Animated.parallel([
      Animated.timing(mapZoomValue, { toValue: 1, duration: 0, useNativeDriver: true }),
      Animated.timing(mapTranslateXValue, { toValue: 0, duration: 0, useNativeDriver: true }),
      Animated.timing(mapTranslateYValue, { toValue: 0, duration: 0, useNativeDriver: true }),
    ]).start();
  }, [mapTranslateXValue, mapTranslateYValue, mapZoomValue]);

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
        if (!current) return '';
        return nextMaps.find((map) => map.id === current && map.publicationStatus !== 'creating')?.id ?? '';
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
          setSelectedMapId((current) => {
            if (!current) return '';
            return cachedMaps.find((map) => map.id === current && map.publicationStatus !== 'creating')?.id ?? '';
          });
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
    overviewEnter.setValue(0);
    Animated.timing(overviewEnter, {
      toValue: 1,
      duration: 520,
      useNativeDriver: true,
    }).start();
  }, [overviewEnter, selectedMapId]);

  useEffect(() => {
    setRouteGuideVisible(false);
    setRouteStart(null);
    setRouteStartPlotId(null);
    setRouteStopPlotIds([]);
    setHasCustomRoutePlan(false);
    setRoutePickMode(null);
    setRouteStopSearchText('');
    setRouteSelectionError('');
    routeStartBeforePickingRef.current = null;
    routeStartPlotIdBeforePickingRef.current = null;
    firstRouteStartRef.current = null;
    firstRouteStartPlotIdRef.current = null;
    if (!selectedMapId) return;
    mapContentEnter.setValue(0);
    Animated.timing(mapContentEnter, {
      toValue: 1,
      duration: 520,
      delay: 100,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) requestAnimationFrame(measureMapViewportOrigin);
    });
  }, [measureMapViewportOrigin, selectedMapId]);

  useEffect(() => {
    if (!selectedMapId) return;
    const frame = requestAnimationFrame(measureMapViewportOrigin);
    return () => cancelAnimationFrame(frame);
  }, [
    measureMapViewportOrigin,
    selectedMap?.ground?.height,
    selectedMap?.ground?.width,
    selectedMapId,
  ]);

  useEffect(() => {
    if (!selectedMap || !locateGraveData) return;
    const nameQuery = locateGraveData.name?.trim().toLowerCase() ?? '';
    const plotQuery = locateGraveData.plot?.trim().toLowerCase() ?? '';
    if (!nameQuery && !plotQuery) return;
    const match = selectedMap.plots.find((plot) =>
      Boolean(plotQuery && plot.label.toLowerCase().includes(plotQuery)) ||
      Boolean(nameQuery && plot.people.some((person) => person.name.toLowerCase().includes(nameQuery))),
    );
    if (match) {
      setSelectedPlotId(match.id);
      setActiveLabelPlotId(match.id);
    }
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
  const mapOverviewFilterCounts = useMemo(() => ({
    all: maps.length,
    ready: maps.filter((map) => map.publicationStatus !== 'creating').length,
    'coming-soon': maps.filter((map) => map.publicationStatus === 'creating').length,
  }), [maps]);

  const mapSize = useMemo(
    () => selectedMap ? getMapSize(selectedMap) : { width: 900, height: 760 },
    [selectedMap],
  );
  const changeMapZoom = useCallback((amount: number) => {
    const current = mapTransformRef.current;
    const nextZoom = Math.max(1, Math.min(2.4, Number((current.zoom + amount).toFixed(2))));
    const ratio = nextZoom / current.zoom;
    const transform = clampMapTransform(
      { zoom: nextZoom, x: current.x * ratio, y: current.y * ratio },
      mapViewportSize,
    );
    if (gestureFrameRef.current !== null) cancelAnimationFrame(gestureFrameRef.current);
    gestureFrameRef.current = null;
    pendingMapTransformRef.current = null;
    applyMapTransform(transform);
    setZoom(nextZoom);
  }, [applyMapTransform, mapViewportSize]);
  const selectedPlot = selectedMap?.plots.find((plot) => plot.id === selectedPlotId) ?? null;
  const activeLabelPlot = selectedMap?.plots.find((plot) => plot.id === activeLabelPlotId) ?? null;
  const showMapDetails = Boolean(selectedPlot && !routeGuideVisible);
  const selectedPlotIndex = selectedMap?.plots.findIndex((plot) => plot.id === selectedPlotId) ?? -1;
  const selectedPerson = selectedPlot?.people.find(
    (person, index) => (person.layerIndex ?? index) === selectedLayer,
  );
  const activeLayerPeople = selectedPlot
    ? selectedPlot.people.filter((person, index) =>
        (person.layerIndex ?? index) === selectedLayer,
      )
    : [];
  const layerCount = selectedPlot
    ? Math.max(selectedPlot.layerCount ?? 1, selectedPlot.layerStatuses?.length ?? 0, selectedPlot.people.length, 1)
    : 1;
  const routeStops = useMemo<RouteStop[]>(() => {
    const stopPlotIds = hasCustomRoutePlan
      ? routeStopPlotIds
      : routePickMode === 'destination'
        ? []
        : selectedPlot && selectedPlot.id !== routeStartPlotId
          ? [selectedPlot.id]
          : [];
    return stopPlotIds.flatMap((plotId) => {
      const plotIndex = selectedMap?.plots.findIndex((plot) => plot.id === plotId) ?? -1;
      const plot = selectedMap?.plots[plotIndex];
      if (!plot || !selectedMap) return [];
      const position = getPlotPosition(plot, plotIndex, selectedMap.id);
      return [{
        plotId,
        label: getRoutePlotLabel(plot.label),
        point: {
          x: position.x + position.width / 2,
          y: position.y + position.height / 2,
        },
      }];
    });
  }, [hasCustomRoutePlan, routePickMode, routeStartPlotId, routeStopPlotIds, selectedMap, selectedPlot]);
  const routeSearchResults = useMemo(() => {
    const query = routeStopSearchText.trim().toLocaleLowerCase();
    const labelQuery = query.replace(/^grave\s*/i, '').trim();
    if (!selectedMap || !labelQuery) return [];
    return selectedMap.plots
      .map((plot, index) => {
        const label = plot.label.trim().toLocaleLowerCase();
        const normalizedLabel = label.replace(/^grave\s*/i, '');
        const matchesPerson = plot.people.some((person) => person.name.toLocaleLowerCase().includes(query));
        const score = normalizedLabel === labelQuery
          ? 0
          : normalizedLabel.startsWith(labelQuery)
            ? 1
            : label.includes(query) || normalizedLabel.includes(labelQuery)
              ? 2
              : matchesPerson
                ? 3
                : Number.POSITIVE_INFINITY;
        return { plot, index, score };
      })
      .filter(({ plot, score }) => (
        Number.isFinite(score) &&
        plot.id !== routeStartPlotId &&
        !routeStopPlotIds.includes(plot.id)
      ))
      .sort((left, right) => left.score - right.score || left.index - right.index)
      .slice(0, 6)
      .map(({ plot }) => plot);
  }, [routeStartPlotId, routeStopPlotIds, routeStopSearchText, selectedMap]);
  const nearestGate = useMemo(() => {
    const destination = routeStops[0]?.point;
    if (!selectedMap || !destination) return null;
    const gates = selectedMap.landmarks?.filter((landmark) => landmark.type === 'gate') ?? [];
    if (!gates.length) return null;
    return gates.reduce((nearest, landmark) => (
      Math.hypot(landmark.x - destination.x, landmark.y - destination.y) <
      Math.hypot(nearest.x - destination.x, nearest.y - destination.y)
        ? landmark
        : nearest
    ));
  }, [routeStops, selectedMap]);
  const isUsingNearestGate = Boolean(
    nearestGate && routeStart && routeStart.x === nearestGate.x && routeStart.y === nearestGate.y,
  );
  const routeObstacles = useMemo<RouteObstacle[]>(
    () => selectedMap
      ? selectedMap.plots.map((plot, index) => ({
          id: plot.id,
          position: getPlotPosition(plot, index, selectedMap.id),
        }))
      : [],
    [selectedMap],
  );
  useEffect(() => {
    if (!selectedMap || !routeStart || routeStops.length === 0) {
      setRouteLegs([]);
      setRouteCalculating(false);
      return;
    }
    setRouteCalculating(true);
    let cancelled = false;
    const timer = setTimeout(() => {
      let cachedPaths = routePathCacheRef.current.get(selectedMap);
      if (!cachedPaths) {
        cachedPaths = new Map<string, CachedRoutePath>();
        routePathCacheRef.current.set(selectedMap, cachedPaths);
      }
      const legs: RouteLeg[] = [];
      let legStart = routeStart;
      for (const stop of routeStops) {
        const cacheKey = `${legStart.x},${legStart.y}:${stop.plotId}:${stop.point.x},${stop.point.y}`;
        let routePath = cachedPaths.get(cacheKey);
        if (!routePath) {
          const result = findWalkingRoute(
            selectedMap.roads,
            legStart,
            stop.point,
            routeObstacles,
            stop.plotId,
            mapSize,
            { maxGapGridCells: 20_000 },
          );
          routePath = result.route
            ? { route: result.route, error: null }
            : { route: null, error: result.error };
          if (cachedPaths.size >= 64) {
            const oldestKey = cachedPaths.keys().next().value;
            if (oldestKey !== undefined) cachedPaths.delete(oldestKey);
          }
          cachedPaths.set(cacheKey, routePath);
        }
        legs.push({ stop, ...routePath });
        if (!routePath.route) break;
        legStart = stop.point;
      }
      if (!cancelled) {
        setRouteLegs(legs);
        setRouteCalculating(false);
      }
    }, 140);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mapSize, routeObstacles, routeStart, routeStops, selectedMap]);
  const routeIssue = routeLegs.find((leg) => leg.error) ?? null;
  const routeStartPlot = selectedMap?.plots.find((plot) => plot.id === routeStartPlotId) ?? null;
  const isWalkingRouteReady = Boolean(
    routeStart &&
    routeStops.length > 0 &&
    routeLegs.length === routeStops.length &&
    routeLegs.every((leg) => leg.route),
  );
  const routeGuideHeading = routePickMode === 'destination'
    ? 'Choose destination'
    : routePickMode === 'start'
      ? 'Choose starting point'
      : 'Walking directions';
  const routePickingHint = routePickMode === 'destination'
    ? `Search by name or number, or tap a grave to add destination ${routeStopPlotIds.length + 1}. Close to cancel.`
    : 'Tap the map to place your starting point. Close to cancel.';
  const routeStartLabel = routeStart
    ? isUsingNearestGate
      ? nearestGate?.name || 'Mapped gate'
      : routeStartPlot
        ? getRoutePlotLabel(routeStartPlot.label)
        : 'Map point'
    : routePickMode === 'start'
      ? 'Tap anywhere on map'
      : 'Not set yet';
  const routeStatusLabel = routeCalculating
    ? 'CALCULATING ROUTE'
    : routePickMode === 'destination'
    ? 'PICK A DESTINATION'
    : routePickMode === 'start'
      ? 'PICK A START'
      : routeSelectionError || routeIssue
        ? 'ROUTE ISSUE'
        : isWalkingRouteReady
          ? 'ROUTE READY'
          : routeStart
            ? 'ADD DESTINATIONS'
            : 'START NEEDED';
  const routeStatusText = routeCalculating
    ? 'Calculating the walking path. You can continue using the map.'
    : routePickMode === 'destination'
    ? routeSelectionError || 'Tap a grave to add it as the next destination in your route.'
    : routePickMode === 'start'
      ? 'Tap or drag on the map to place your starting point.'
      : routeSelectionError ||
        (!routeStart
          ? nearestGate
            ? 'Set your starting point or begin from the nearest mapped gate.'
            : 'Set where you are on the map to get walking directions.'
          : !routeStops.length
            ? 'Add one or more graves as destinations to build your route.'
            : routeIssue?.error
              ? `Could not route to ${routeIssue.stop.label}: ${getRouteErrorMessage(routeIssue.error)}`
              : `Start at ${isUsingNearestGate ? nearestGate?.name || 'the mapped gate' : routeStartLabel}, then follow the route to stops ${routeStops.map((_, index) => index + 1).join(', ')} in order.`);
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

  const setRouteStartPoint = useCallback((point: MapPoint, plotId: string | null = null) => {
    setRouteStart(point);
    setRouteStartPlotId(plotId);
    if (!firstRouteStartRef.current) {
      firstRouteStartRef.current = point;
      firstRouteStartPlotIdRef.current = plotId;
    }
    routeStartBeforePickingRef.current = null;
    routeStartPlotIdBeforePickingRef.current = null;
    setRoutePickMode(null);
    setRouteSelectionError('');
  }, []);
  const setRouteStartFromPlot = useCallback((plot: Plot) => {
    if (!selectedMap) return;
    if (routeStopPlotIds.includes(plot.id)) {
      setRouteSelectionError('Remove this grave from the destination list before using it as the starting point.');
      return;
    }
    const plotIndex = selectedMap.plots.findIndex((entry) => entry.id === plot.id);
    if (plotIndex < 0) return;
    const position = getPlotPosition(plot, plotIndex, selectedMap.id);
    const point = {
      x: position.x + position.width / 2,
      y: position.y + position.height / 2,
    };
    firstRouteStartRef.current = point;
    firstRouteStartPlotIdRef.current = plot.id;
    setRouteStartPoint(point, plot.id);
  }, [routeStopPlotIds, selectedMap, setRouteStartPoint]);
  const addRouteStopFromPlot = useCallback((plot: Plot) => {
    setRouteStopSearchText('');
    if (plot.id === routeStartPlotId) {
      setRouteSelectionError('The starting grave cannot also be a destination.');
      setRoutePickMode(null);
      return;
    }
    if (routeStopPlotIds.includes(plot.id)) {
      setRouteSelectionError(`${getRoutePlotLabel(plot.label)} is already in the route.`);
      setRoutePickMode(null);
      return;
    }
    setRouteStopPlotIds((current) => [...current, plot.id]);
    setHasCustomRoutePlan(true);
    setRoutePickMode(null);
    setRouteSelectionError('');
  }, [routeStartPlotId, routeStopPlotIds]);
  const toggleRouteStartSelection = useCallback(() => {
    if (routePickMode === 'start') {
      setRouteStart(routeStartBeforePickingRef.current);
      setRouteStartPlotId(routeStartPlotIdBeforePickingRef.current);
      routeStartBeforePickingRef.current = null;
      routeStartPlotIdBeforePickingRef.current = null;
      setRoutePickMode(null);
    } else if (routeStart) {
      setRouteStart(null);
      setRouteStartPlotId(null);
      firstRouteStartRef.current = null;
      firstRouteStartPlotIdRef.current = null;
      setRoutePickMode(null);
    } else {
      routeStartBeforePickingRef.current = routeStart;
      routeStartPlotIdBeforePickingRef.current = routeStartPlotId;
      setRouteStart(null);
      setRouteStartPlotId(null);
      setRoutePickMode('start');
    }
    setRouteSelectionError('');
  }, [routePickMode, routeStart, routeStartPlotId]);
  const toggleRouteStopSelection = useCallback(() => {
    if (routePickMode === 'destination') {
      setRoutePickMode(null);
      setRouteSelectionError('');
      setRouteStopSearchText('');
      return;
    }
    setRoutePickMode('destination');
    setRouteStopSearchText('');
    setRouteSelectionError('');
  }, [routePickMode]);
  const removeRouteStop = useCallback((plotId: string) => {
    setRouteStopPlotIds((current) => current.filter((id) => id !== plotId));
    setHasCustomRoutePlan(true);
    setRouteSelectionError('');
  }, []);
  const useNearestGateAsStart = useCallback(() => {
    if (!nearestGate) return;
    const point = { x: nearestGate.x, y: nearestGate.y };
    firstRouteStartRef.current = point;
    firstRouteStartPlotIdRef.current = null;
    setRouteStartPoint(point);
  }, [nearestGate, setRouteStartPoint]);
  const resetRouteStart = useCallback(() => {
    if (!firstRouteStartRef.current) return;
    setRouteStart(firstRouteStartRef.current);
    setRouteStartPlotId(firstRouteStartPlotIdRef.current);
    routeStartBeforePickingRef.current = null;
    routeStartPlotIdBeforePickingRef.current = null;
    setRoutePickMode(null);
    setRouteSelectionError('');
  }, []);
  const closeRouteGuide = useCallback(() => {
    if (routePickMode === 'start') {
      setRouteStart(routeStartBeforePickingRef.current);
      setRouteStartPlotId(routeStartPlotIdBeforePickingRef.current);
    }
    routeStartBeforePickingRef.current = null;
    routeStartPlotIdBeforePickingRef.current = null;
    setRouteGuideVisible(false);
    setRoutePickMode(null);
    setRouteStopSearchText('');
    setRouteSelectionError('');
  }, [routePickMode]);
  const toggleRouteGuide = useCallback(() => {
    if (routeGuideVisible) {
      closeRouteGuide();
      return;
    }
    setRouteGuideVisible(true);
  }, [closeRouteGuide, routeGuideVisible]);
  const setRouteStartAtScreenPoint = useCallback((pageX: number, pageY: number) => {
    const transform = mapTransformRef.current;
    const localX = pageX - mapViewportOrigin.x;
    const localY = pageY - mapViewportOrigin.y;
    const mapX = ((localX - mapViewportSize.width / 2 - transform.x) / transform.zoom +
      mapViewportSize.width / 2) / Math.max(1, mapViewportSize.width) * mapSize.width;
    const mapY = ((localY - mapViewportSize.height / 2 - transform.y) / transform.zoom +
      mapViewportSize.height / 2) / Math.max(1, mapViewportSize.height) * mapSize.height;
    setRouteStartPoint({
      x: Math.max(0, Math.min(mapSize.width, mapX)),
      y: Math.max(0, Math.min(mapSize.height, mapY)),
    });
  }, [mapSize, mapViewportOrigin, mapViewportSize, setRouteStartPoint]);
  const selectSearchResult = useCallback((plot: Plot) => {
    if (routePickMode === 'destination') {
      addRouteStopFromPlot(plot);
      return;
    }
    if (routePickMode === 'start') {
      setRouteStartFromPlot(plot);
      return;
    }
    setSelectedPlotId(plot.id);
    setActiveLabelPlotId(plot.id);
    setSelectedLayer(0);
    setStatusFilter('all');
  }, [addRouteStopFromPlot, routePickMode, setRouteStartFromPlot]);

  const mapPanResponder = useMemo(() => {
    const coordinate = (
      touch: { pageX: number; pageY: number },
      axis: 'x' | 'y',
    ) => axis === 'x' ? touch.pageX - mapViewportOrigin.x : touch.pageY - mapViewportOrigin.y;
    const distanceBetween = (touches: readonly { pageX: number; pageY: number }[]) => {
      const first = touches[0];
      const second = touches[1];
      return first && second
        ? Math.hypot(second.pageX - first.pageX, second.pageY - first.pageY)
        : 0;
    };
    const touchCenter = (
      touches: readonly { pageX: number; pageY: number }[],
      axis: 'x' | 'y',
      fallback: number,
    ) => {
      const first = touches[0];
      const second = touches[1];
      return first && second
        ? (coordinate(first, axis) + coordinate(second, axis)) / 2
        : fallback;
    };
    const viewport = {
      width: Math.max(1, mapViewportSize.width),
      height: Math.max(1, mapViewportSize.height),
    };
    const isRouteStartTouch = (touch: { pageX: number; pageY: number }) => {
      if (!routeStart || routePickMode === 'destination') return false;
      const transform = mapTransformRef.current;
      const markerX = mapViewportOrigin.x +
        ((routeStart.x / mapSize.width * viewport.width - viewport.width / 2) * transform.zoom) +
        viewport.width / 2 + transform.x;
      const markerY = mapViewportOrigin.y +
        ((routeStart.y / mapSize.height * viewport.height - viewport.height / 2) * transform.zoom) +
        viewport.height / 2 + transform.y;
      return Math.hypot(touch.pageX - markerX, touch.pageY - markerY) <= 32;
    };
    const findPlotAtTouch = (touch: { pageX: number; pageY: number }) => {
      if (Platform.OS === 'web' || !selectedMap) return null;
      const transform = mapTransformRef.current;
      const screenX = touch.pageX - mapViewportOrigin.x;
      const screenY = touch.pageY - mapViewportOrigin.y;
      const mapX = (
        (screenX - viewport.width / 2 - transform.x) / transform.zoom + viewport.width / 2
      ) / viewport.width * mapSize.width;
      const mapY = (
        (screenY - viewport.height / 2 - transform.y) / transform.zoom + viewport.height / 2
      ) / viewport.height * mapSize.height;
      let nearestHit: Plot | null = null;
      let nearestDistanceSquared = MAP_TAP_HIT_SLOP * MAP_TAP_HIT_SLOP;
      const mapPointToScreen = (x: number, y: number) => ({
        x: (x / mapSize.width * viewport.width - viewport.width / 2) * transform.zoom +
          viewport.width / 2 + transform.x,
        y: (y / mapSize.height * viewport.height - viewport.height / 2) * transform.zoom +
          viewport.height / 2 + transform.y,
      });

      for (let index = selectedMap.plots.length - 1; index >= 0; index -= 1) {
        const plot = selectedMap.plots[index];
        if (!plot) continue;
        const position = getPlotPosition(plot, index, selectedMap.id);
        const centerX = position.x + position.width / 2;
        const centerY = position.y + position.height / 2;
        const radians = (position.rotation ?? 0) * Math.PI / 180;
        const dx = mapX - centerX;
        const dy = mapY - centerY;
        const plotX = centerX + dx * Math.cos(radians) + dy * Math.sin(radians);
        const plotY = centerY - dx * Math.sin(radians) + dy * Math.cos(radians);
        const left = position.x;
        const right = position.x + position.width;
        const top = position.y;
        const bottom = position.y + position.height;
        if (
          plotX >= left &&
          plotX <= right &&
          plotY >= top &&
          plotY <= bottom
        ) {
          return plot;
        }
        const corners = [
          { x: left, y: top },
          { x: right, y: top },
          { x: right, y: bottom },
          { x: left, y: bottom },
        ].map((point) => {
          const offsetX = point.x - centerX;
          const offsetY = point.y - centerY;
          return mapPointToScreen(
            centerX + offsetX * Math.cos(radians) - offsetY * Math.sin(radians),
            centerY + offsetX * Math.sin(radians) + offsetY * Math.cos(radians),
          );
        });
        let distanceSquared = Number.POSITIVE_INFINITY;
        for (let edgeIndex = 0; edgeIndex < corners.length; edgeIndex += 1) {
          const start = corners[edgeIndex];
          const end = corners[(edgeIndex + 1) % corners.length];
          if (!start || !end) continue;
          const edgeX = end.x - start.x;
          const edgeY = end.y - start.y;
          const edgeLengthSquared = edgeX * edgeX + edgeY * edgeY;
          const projection = edgeLengthSquared === 0
            ? 0
            : Math.max(0, Math.min(1, (
              (screenX - start.x) * edgeX + (screenY - start.y) * edgeY
            ) / edgeLengthSquared));
          const nearestX = start.x + projection * edgeX;
          const nearestY = start.y + projection * edgeY;
          const distanceX = screenX - nearestX;
          const distanceY = screenY - nearestY;
          distanceSquared = Math.min(
            distanceSquared,
            distanceX * distanceX + distanceY * distanceY,
          );
        }
        if (distanceSquared < nearestDistanceSquared) {
          nearestDistanceSquared = distanceSquared;
          nearestHit = plot;
        }
      }
      return nearestHit;
    };

    return PanResponder.create({
      onStartShouldSetPanResponder: (event) => {
        const touch = event.nativeEvent.touches[0];
        return routePickMode === 'start' ||
          event.nativeEvent.touches.length > 1 ||
          Boolean(touch && (isRouteStartTouch(touch) || findPlotAtTouch(touch)));
      },
      onMoveShouldSetPanResponder: (event, gesture) => (
        event.nativeEvent.touches.length > 1 ||
        Math.abs(gesture.dx) > 3 ||
        Math.abs(gesture.dy) > 3
      ),
      onMoveShouldSetPanResponderCapture: (event, gesture) => (
        event.nativeEvent.touches.length > 1 ||
        Math.abs(gesture.dx) > 3 ||
        Math.abs(gesture.dy) > 3
      ),
      onPanResponderGrant: (event, gesture) => {
        const touches = event.nativeEvent.touches;
        const firstTouch = touches[0];
        draggingRouteStartRef.current = routePickMode !== 'start' &&
          Boolean(firstTouch && isRouteStartTouch(firstTouch));
        mapTapCandidateRef.current = routePickMode === 'start' ||
          draggingRouteStartRef.current ||
          touches.length > 1 ||
          !firstTouch
          ? null
          : findPlotAtTouch(firstTouch)?.id ?? null;
        if (routePickMode === 'start' || draggingRouteStartRef.current) {
          setRouteStartDragActive(true);
          if (firstTouch) {
            routeStartDragXValue.setValue(firstTouch.pageX - mapViewportOrigin.x);
            routeStartDragYValue.setValue(firstTouch.pageY - mapViewportOrigin.y);
          }
        }
        const current = mapTransformRef.current;
        mapGestureStart.current = {
          ...current,
          distance: distanceBetween(touches),
          focalX: touchCenter(touches, 'x', viewport.width / 2),
          focalY: touchCenter(touches, 'y', viewport.height / 2),
          gestureDx: gesture.dx,
          gestureDy: gesture.dy,
        };
      },
      onPanResponderMove: (event, gesture) => {
        if (event.nativeEvent.touches.length > 1) mapTapCandidateRef.current = null;
        if (routePickMode === 'start' || draggingRouteStartRef.current) {
          const touch = event.nativeEvent.touches[0];
          if (touch) {
            routeStartDragXValue.setValue(touch.pageX - mapViewportOrigin.x);
            routeStartDragYValue.setValue(touch.pageY - mapViewportOrigin.y);
          }
          return;
        }
        const touches = event.nativeEvent.touches;
        const start = mapGestureStart.current;
        if (touches.length > 1 && start.distance <= 0) {
          mapGestureStart.current = {
            ...mapTransformRef.current,
            distance: distanceBetween(touches),
            focalX: touchCenter(touches, 'x', viewport.width / 2),
            focalY: touchCenter(touches, 'y', viewport.height / 2),
            gestureDx: gesture.dx,
            gestureDy: gesture.dy,
          };
          return;
        }

        if (touches.length > 1) {
          const centerX = touchCenter(touches, 'x', viewport.width / 2);
          const centerY = touchCenter(touches, 'y', viewport.height / 2);
          const nextZoom = Math.max(1, Math.min(2.4, start.zoom * distanceBetween(touches) / start.distance));
          const ratio = nextZoom / start.zoom;
          const transform = clampMapTransform({
            zoom: nextZoom,
            x: centerX - viewport.width / 2 - (start.focalX - viewport.width / 2 - start.x) * ratio,
            y: centerY - viewport.height / 2 - (start.focalY - viewport.height / 2 - start.y) * ratio,
          }, viewport);
          scheduleMapGestureUpdate(transform);
          return;
        }

        if (touches.length === 1 && start.distance > 0) {
          mapGestureStart.current = {
            ...mapTransformRef.current,
            distance: 0,
            focalX: 0,
            focalY: 0,
            gestureDx: gesture.dx,
            gestureDy: gesture.dy,
          };
          return;
        }

        scheduleMapGestureUpdate(clampMapTransform({
          zoom: start.zoom,
          x: start.x + gesture.dx - start.gestureDx,
          y: start.y + gesture.dy - start.gestureDy,
        }, viewport));
      },
      onPanResponderRelease: (event, gesture) => {
        if (routePickMode === 'start' || draggingRouteStartRef.current) {
          const touch = event.nativeEvent.changedTouches[0] ?? event.nativeEvent.touches[0];
          const pageX = touch?.pageX ?? (gesture.moveX !== 0 ? gesture.moveX : gesture.x0);
          const pageY = touch?.pageY ?? (gesture.moveY !== 0 ? gesture.moveY : gesture.y0);
          routeStartDragXValue.setValue(pageX - mapViewportOrigin.x);
          routeStartDragYValue.setValue(pageY - mapViewportOrigin.y);
          setRouteStartAtScreenPoint(pageX, pageY);
          setRouteStartDragActive(false);
        } else if (
          mapTapCandidateRef.current &&
          Math.hypot(gesture.dx, gesture.dy) <= MAP_TAP_MOVE_THRESHOLD
        ) {
          const tappedPlot = selectedMap?.plots.find(
            (plot) => plot.id === mapTapCandidateRef.current,
          );
          if (tappedPlot) selectSearchResult(tappedPlot);
        }
        mapTapCandidateRef.current = null;
        draggingRouteStartRef.current = false;
        flushMapGestureUpdate();
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderTerminate: () => {
        mapTapCandidateRef.current = null;
        draggingRouteStartRef.current = false;
        setRouteStartDragActive(false);
        flushMapGestureUpdate();
      },
    });
  }, [
    flushMapGestureUpdate,
    mapViewportOrigin.x,
    mapViewportOrigin.y,
    mapViewportSize,
    mapSize.height,
    mapSize.width,
    selectedMap,
    routePickMode,
    routeStartDragXValue,
    routeStartDragYValue,
    routeStart,
    scheduleMapGestureUpdate,
    selectSearchResult,
    setRouteStartAtScreenPoint,
  ]);

  const mapArtwork = useMemo(() => {
    if (!selectedMap) return null;
    return (
      <>
        <Defs>
          <LinearGradient id="cemetery-ground" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#829363" />
            <Stop offset="0.5" stopColor="#99A974" />
            <Stop offset="1" stopColor="#AAB78A" />
          </LinearGradient>
          <LinearGradient id="cemetery-plot" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#E7E8DF" />
            <Stop offset="0.62" stopColor="#CFD1C7" />
            <Stop offset="1" stopColor="#A7AA9D" />
          </LinearGradient>
        </Defs>
        <Rect width={mapSize.width} height={mapSize.height} fill="url(#cemetery-ground)" />
        {Array.from({ length: 60 }, (_, index) => {
          const x = ((index * 193 + 37) % 997) / 997 * mapSize.width;
          const y = ((index * 317 + 83) % 991) / 991 * mapSize.height;
          const radius = 4 + ((index * 29) % 24);
          const colors = ['#223E2B', '#557244', '#BCAD7A', '#30472F', '#8F9562'];
          return (
            <Circle
              key={`ground-${index}`}
              cx={x}
              cy={y}
              r={radius}
              fill={colors[index % colors.length]}
              opacity={0.08 + ((index * 13) % 13) / 100}
            />
          );
        })}
        <Polyline
          points={`30,112 30,${mapSize.height - 114} ${mapSize.width - 30},${mapSize.height - 114} ${mapSize.width - 30},112 46,96 ${mapSize.width - 46},96`}
          fill="none"
          stroke="#E2EBCA"
          strokeWidth={2}
          strokeDasharray="12 14"
          opacity={0.38}
        />
        {selectedMap.roads.map((road) => (
          <G key={road.id}>
            <Polyline
              points={road.points.map((point) => `${point.x},${point.y}`).join(' ')}
              fill="none"
              stroke={road.style === 'edge' ? '#5C584E' : '#777B77'}
              strokeWidth={road.width}
              strokeLinecap="square"
              strokeLinejoin="miter"
            />
            {road.style === 'marked' && (
              <Polyline
                points={road.points.map((point) => `${point.x},${point.y}`).join(' ')}
                fill="none"
                stroke="#DDD5AD"
                strokeWidth={Math.max(2, road.width * 0.3)}
                strokeDasharray="17 12"
                opacity={0.9}
              />
            )}
          </G>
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
                rx={1.5}
                fill={plot.referenceBlue ? '#C6D9D9' : 'url(#cemetery-plot)'}
                opacity={visible ? 1 : 0.2}
                stroke={selected ? '#14532D' : '#777A72'}
                strokeWidth={selected ? 4 : 1}
                onPress={() => selectSearchResult(plot)}
              />
            </G>
          );
        })}
        {renderSectionGrid(selectedMap, sectionGridVisible)}
        {selectedMap.landmarks?.map((landmark) => (
          <G key={landmark.id}>
            <Circle cx={landmark.x} cy={landmark.y} r={13} fill="#14532D" stroke="#FFFFFF" strokeWidth={2} />
            <SvgText x={landmark.x} y={landmark.y + 4} fontSize={11} fill="#FFFFFF" textAnchor="middle">
              {landmark.type === 'gate' ? 'G' : landmark.type === 'chapel' ? 'C' : landmark.type === 'parking' ? 'P' : '•'}
            </SvgText>
          </G>
        ))}
      </>
    );
  }, [
    mapSize.height,
    mapSize.width,
    sectionGridVisible,
    selectSearchResult,
    selectedMap,
    selectedPlotId,
    statusFilter,
  ]);

  const routeArtwork = useMemo(() => (
    <>
      {routeLegs.map((leg) => leg.route ? (
        <G key={`route-${leg.stop.plotId}`}>
          {[
            leg.route.startConnectorPoints,
            leg.route.roadPoints,
            leg.route.gapPoints,
          ].map((points, segmentIndex) => points.length > 1 ? (
            <G key={`${leg.stop.plotId}-${segmentIndex}`}>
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
                stroke="#F3BB43"
                strokeWidth={7}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </G>
          ) : null)}
        </G>
      ) : null)}
    </>
  ), [routeLegs]);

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
  const closeMapDetails = () => {
    setSelectedPlotId(null);
    closeRouteGuide();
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
        <Animated.View
          style={[
            styles.mapOverviewHeader,
            {
              opacity: overviewEnter,
              transform: [{
                translateY: overviewEnter.interpolate({
                  inputRange: [0, 1],
                  outputRange: [18, 0],
                }),
              }],
            },
          ]}
        >
          <View style={styles.mapOverviewIntro}>
            <Text style={styles.mapOverviewEyebrow}>PUBLIC CEMETERY MAPS</Text>
            <Text style={styles.mapOverviewTitle}>Find a location, with care.</Text>
            <Text style={styles.mapOverviewSubtitle}>
              Explore cemetery layouts, check plot availability, and find the right resting place.
            </Text>
          </View>
          <View style={styles.mapOverviewSummary}>
            <Text style={styles.mapOverviewSummaryLabel}>MAPS</Text>
            <Text style={styles.mapOverviewSummaryCount}>{maps.length}</Text>
            <Text style={styles.mapOverviewSummaryReady}>
              {maps.filter((map) => map.publicationStatus !== 'creating').length} ready to explore
            </Text>
          </View>
        </Animated.View>
        {offlineNotice ? <Text style={[styles.offlineNotice, { color: colors.textMuted }]}>{offlineNotice}</Text> : null}
        <View style={styles.mapOverviewSectionHeader}>
          <View>
            <Text style={[styles.mapOverviewSectionTitle, { color: colors.text }]}>Explore cemetery maps</Text>
            <Text style={[styles.mapOverviewSectionSubtitle, { color: colors.textMuted }]}>
              Select a layout to view its plots and grave details.
            </Text>
          </View>
          <Text style={[styles.mapOverviewCount, { color: colors.textMuted }]}>
            {availableMaps.length} {availableMaps.length === 1 ? 'cemetery map' : 'cemetery maps'}
          </Text>
        </View>
        <View style={styles.mapOverviewToolbar}>
          <View style={[styles.mapOverviewSearch, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
            <Feather name="search" size={16} color={colors.textMuted} />
            <TextInput
              style={[styles.mapOverviewSearchInput, { color: colors.text }]}
              value={mapSearch}
              onChangeText={setMapSearch}
              placeholder="Search cemetery maps"
              placeholderTextColor={colors.textDim}
              returnKeyType="search"
              clearButtonMode="while-editing"
            />
          </View>
        </View>
        <View style={styles.mapOverviewFilters}>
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
                { borderColor: colors.divider, backgroundColor: colors.cardBg },
                overviewFilter === value && { backgroundColor: colors.gold, borderColor: colors.gold },
              ]}
            >
              <NativeText style={{ color: overviewFilter === value ? colors.stone : colors.textMuted }}>
                {label}
              </NativeText>
              <View
                style={[
                  styles.mapOverviewFilterCount,
                  overviewFilter === value
                    ? { backgroundColor: 'rgba(255,255,255,0.18)' }
                    : { backgroundColor: colors.appBg },
                ]}
              >
                <NativeText
                  style={{ color: overviewFilter === value ? colors.stone : colors.textMuted, fontSize: 8, fontWeight: '700' }}
                >
                  {mapOverviewFilterCounts[value]}
                </NativeText>
              </View>
            </TouchableOpacity>
          ))}
        </View>
        {availableMaps.length ? availableMaps.map((map, index) => {
          const published = map.publicationStatus !== 'creating';
          const occupied = map.occupiedPlotCount ?? map.plots.filter((plot) => plot.status === 'occupied').length;
          const available = map.plots.filter((plot) => plot.status === 'available').length;
          const cardEntrance = mapCardEntrance.get(map.id) ?? new Animated.Value(0);
          if (!mapCardEntrance.has(map.id)) mapCardEntrance.set(map.id, cardEntrance);
          cardEntrance.setValue(0);
          Animated.timing(cardEntrance, {
            toValue: 1,
            duration: 480,
            delay: Math.min(index, 7) * 65,
            useNativeDriver: true,
          }).start();
          return (
            <Animated.View
              key={map.id}
              style={{
                opacity: cardEntrance,
                transform: [{
                  translateY: cardEntrance.interpolate({
                    inputRange: [0, 1],
                    outputRange: [18, 0],
                  }),
                }, {
                  scale: cardEntrance.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.99, 1],
                  }),
                }],
              }}
            >
            <TouchableOpacity
              key={map.id}
              activeOpacity={0.96}
              style={[
                styles.mapOverviewCard,
                { backgroundColor: colors.cardBg, borderColor: colors.divider },
                !published && styles.mapOverviewCardUnavailable,
              ]}
              disabled={!published}
              onPress={() => {
                setMapSwitchingId(map.id);
                Animated.parallel([
                  Animated.timing(cardEntrance, {
                    toValue: 0.975,
                    duration: 120,
                    useNativeDriver: true,
                  }),
                  Animated.timing(mapSwitchEnter, {
                    toValue: 0,
                    duration: 80,
                    useNativeDriver: true,
                  }),
                ]).start(() => {
                  setSelectedMapId(map.id);
                  setSelectedPlotId(null);
                  setActiveLabelPlotId(null);
                  setPlotSearch('');
                  setZoom(1);
                  applyMapTransform({ zoom: 1, x: 0, y: 0 });
                  mapSwitchEnter.setValue(0);
                  Animated.timing(mapSwitchEnter, {
                    toValue: 1,
                    duration: 420,
                    useNativeDriver: true,
                  }).start(() => setMapSwitchingId(null));
                });
              }}
            >
              <View style={styles.previewWrap}>
                <View style={styles.previewGridBackground}>
                  <Svg width="100%" height="100%">
                    {Array.from({ length: 13 }, (_, index) => (
                      <Path
                        key={`preview-grid-x-${index}`}
                        d={`M ${index * 30} 0 V 220`}
                        fill="none"
                        stroke="#F2ECCD"
                        strokeWidth={1}
                        opacity={0.12}
                      />
                    ))}
                    {Array.from({ length: 8 }, (_, index) => (
                      <Path
                        key={`preview-grid-y-${index}`}
                        d={`M 0 ${index * 30} H 360`}
                        fill="none"
                        stroke="#F2ECCD"
                        strokeWidth={1}
                        opacity={0.12}
                      />
                    ))}
                  </Svg>
                </View>
                <MapPreview map={map} dark />
                {!published ? (
                  <View style={styles.mapOverviewUnavailableOverlay}>
                    <View style={styles.mapOverviewUnavailableIcon}>
                      <Feather name="clock" size={18} color="#F3D982" />
                    </View>
                    <Text style={styles.mapOverviewUnavailableTitle}>AVAILABLE SOON</Text>
                    <Text style={styles.mapOverviewUnavailableSubtitle}>This map is being prepared</Text>
                  </View>
                ) : null}
              </View>
              {published ? (
                <View style={styles.mapOverviewPreviewStatus}>
                  <Text style={styles.mapOverviewPreviewStatusText}>READY TO EXPLORE</Text>
                </View>
              ) : null}
              <View style={styles.mapOverviewPreviewLabel}>
                <Text style={styles.mapOverviewPreviewLabelText}>CEMETERY LAYOUT</Text>
              </View>
              <View style={styles.mapCardBody}>
                <NativeText style={[styles.mapOverviewCardEyebrow, { color: colors.gold }]}>
                  MAP {String(index + 1).padStart(2, '0')}
                </NativeText>
                <NativeText style={[styles.mapName, { color: colors.text }]}>{map.name}</NativeText>
                <View style={styles.mapOverviewCardStats}>
                  <Text style={[styles.mapOverviewCardStat, { color: colors.textMuted }]}>
                    {map.plots.length} plots
                  </Text>
                  <Text style={[styles.mapOverviewCardStat, { color: colors.textMuted }]}>
                    {occupied} occupied
                  </Text>
                  <Text style={[styles.mapOverviewCardStat, { color: colors.textMuted }]}>
                    {available} available
                  </Text>
                </View>
                <View style={styles.mapOverviewCardAction}>
                  <NativeText style={[styles.mapAction, { color: colors.gold }]}>
                    {published ? 'Explore map' : 'Map in preparation'}
                  </NativeText>
                  {published ? <Feather name="arrow-right" size={16} color={colors.gold} /> : null}
                  {!published ? (
                    <Text style={[styles.mapOverviewComingSoonTag, { color: colors.textMuted }]}>SOON</Text>
                  ) : null}
                </View>
              </View>
            </TouchableOpacity>
            </Animated.View>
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

  const mapGestureSurfaceStyle = Platform.OS === 'web'
    ? { ...StyleSheet.absoluteFillObject, touchAction: 'none' as const }
    : StyleSheet.absoluteFillObject;
  const detailsSheetMaxHeight = mapPageHeight > 0 ? mapPageHeight * 0.94 : 560;
  const multipleResidents = activeLayerPeople.length > 1;
  const normalizedDetailsHeight = 520;
  const detailsSheetHeight = Math.min(
    detailsSheetMaxHeight,
    normalizedDetailsHeight,
  );
  const routeGuideMaxHeight = mapPageHeight > 0 ? mapPageHeight * 0.78 : 520;
  const routeStopListMaxHeight = mapPageHeight > 0 ? Math.min(190, mapPageHeight * 0.26) : 160;

  return (
    <Animated.View
      style={[
        styles.container,
        styles.mapPageContent,
        {
          backgroundColor: colors.appBg,
          opacity: mapSwitchEnter,
          transform: [{
            scale: mapSwitchEnter.interpolate({
              inputRange: [0, 1],
              outputRange: [0.985, 1],
            }),
          }],
        },
      ]}
      onLayout={(event) => setMapPageHeight(event.nativeEvent.layout.height)}
    >
      {!mapFullscreen && (
        <Animated.View
          style={[
            styles.mapHeader,
            {
              backgroundColor: colors.cardBg,
              borderColor: colors.divider,
              opacity: mapContentEnter,
              transform: [{
                translateY: mapContentEnter.interpolate({
                  inputRange: [0, 1],
                  outputRange: [-10, 0],
                }),
              }],
            },
          ]}
        >
          <View style={styles.mapHeaderCopy}>
            <NativeText style={[styles.mapHeaderEyebrow, { color: colors.gold }]}>MAP VIEW</NativeText>
            <NativeText style={[styles.mapHeaderTitle, { color: colors.text }]} numberOfLines={1}>
              {selectedMap.name}
            </NativeText>
            <NativeText style={[styles.mapHeaderSubtitle, { color: colors.textMuted }]}>
              Drag to pan · pinch to zoom
            </NativeText>
          </View>
          <TouchableOpacity
            accessibilityLabel={mapFullscreen ? 'Exit full screen map' : 'View map full screen'}
            style={[styles.mapIconButton, { borderColor: colors.goldBorder }]}
            onPress={() => setMapFullscreen((current) => !current)}
          >
            <Feather name={mapFullscreen ? 'minimize-2' : 'maximize'} size={17} color={colors.gold} />
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            style={[styles.selectMapButton, { backgroundColor: colors.gold }]}
            onPress={() => {
              setSelectedMapId('');
              setSelectedPlotId(null);
              setActiveLabelPlotId(null);
              setMapFullscreen(false);
            }}
          >
            <Feather name="map" size={14} color={colors.stone} />
            <NativeText style={[styles.selectMapText, { color: colors.stone }]}>SELECT MAP</NativeText>
          </TouchableOpacity>
        </Animated.View>
      )}
      {offlineNotice ? <Text style={[styles.offlineNotice, { color: colors.textMuted }]}>{offlineNotice}</Text> : null}

      <Animated.View
        style={[
          styles.mapViewport,
          mapFullscreen && styles.mapViewportFull,
          {
            backgroundColor: '#41583E',
            borderColor: colors.divider,
            opacity: mapContentEnter,
            transform: [{
              scale: mapContentEnter.interpolate({
                inputRange: [0, 1],
                outputRange: [0.985, 1],
              }),
            }, {
              translateY: mapContentEnter.interpolate({
                inputRange: [0, 1],
                outputRange: [12, 0],
              }),
            }],
          },
        ]}
        ref={mapViewportRef}
        {...mapPanResponder.panHandlers}
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          setMapViewportSize((current) => (
            current.width === width && current.height === height ? current : { width, height }
          ));
          measureMapViewportOrigin();
        }}
      >
        <Animated.View
          shouldRasterizeIOS
          renderToHardwareTextureAndroid
          style={[
            mapGestureSurfaceStyle,
            {
              transform: [
                { translateX: mapTranslateXValue },
                { translateY: mapTranslateYValue },
                { scale: mapZoomValue },
              ],
            },
          ]}
        >
          <Svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${mapSize.width} ${mapSize.height}`}
            preserveAspectRatio="none"
          >
            {mapArtwork}
          </Svg>
          {routeLegs.length > 0 ? (
            <Svg
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
              width="100%"
              height="100%"
              viewBox={`0 0 ${mapSize.width} ${mapSize.height}`}
              preserveAspectRatio="none"
            >
              {routeArtwork}
            </Svg>
          ) : null}
          {Platform.OS === 'web' ? selectedMap.plots.map((plot, index) => {
            const position = getPlotPosition(plot, index, selectedMap.id);
            const visible = statusFilter === 'all' || plot.status === statusFilter;
            if (!visible) return null;
            return (
              <TouchableOpacity
                key={`hit-${plot.id}`}
                activeOpacity={1}
                hitSlop={{ top: 6, right: 6, bottom: 6, left: 6 }}
                accessibilityRole="button"
                accessibilityLabel={getRoutePlotLabel(plot.label)}
                style={[
                  styles.graveHitTarget,
                  {
                    left: `${(position.x / mapSize.width) * 100}%`,
                    top: `${(position.y / mapSize.height) * 100}%`,
                    width: `${(position.width / mapSize.width) * 100}%`,
                    height: `${(position.height / mapSize.height) * 100}%`,
                    transform: [
                      { rotate: `${position.rotation ?? 0}deg` },
                    ],
                    zIndex: index + 1,
                  },
                ]}
                onPress={() => selectSearchResult(plot)}
              />
            );
          }) : null}
        </Animated.View>
        {activeLabelPlot && selectedMap && mapViewportSize.width > 0 && mapViewportSize.height > 0 ? (
          (() => {
            const activeLabelPlotIndex = selectedMap.plots.findIndex((plot) => plot.id === activeLabelPlot.id);
            const selectedPosition = getPlotPosition(activeLabelPlot, activeLabelPlotIndex, selectedMap.id);
            return (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.mapRouteMarkerLayer,
                  {
                    transform: [
                      { translateX: mapTranslateXValue },
                      { translateY: mapTranslateYValue },
                      { scale: mapZoomValue },
                    ],
                  },
                ]}
              >
                <Animated.View
                  style={[
                    styles.selectedPlotLabelLayer,
                    {
                      left: ((selectedPosition.x + selectedPosition.width / 2) / mapSize.width) * mapViewportSize.width,
                      top: (selectedPosition.y / mapSize.height) * mapViewportSize.height,
                      transform: [{ scale: inverseMapZoomValue }],
                    },
                  ]}
                >
                  <View style={styles.selectedPlotLabelDot} />
                  <Text style={styles.selectedPlotLabelText}>{getRoutePlotLabel(activeLabelPlot.label)}</Text>
                  <View style={styles.selectedPlotLabelTail} />
                </Animated.View>
              </Animated.View>
            );
          })()
        ) : null}
        {mapViewportSize.width > 0 && mapViewportSize.height > 0 && mapSize.width > 0 && mapSize.height > 0 && (routeStart || routeStops.length > 0) ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.mapRouteMarkerLayer,
              {
                transform: [
                  { translateX: mapTranslateXValue },
                  { translateY: mapTranslateYValue },
                  { scale: mapZoomValue },
                ],
              },
            ]}
          >
            {routeStart && !routeStartDragActive ? (
              <Animated.View
                style={[
                  styles.mapRouteStartMarker,
                  {
                    left: (routeStart.x / mapSize.width) * mapViewportSize.width,
                    top: (routeStart.y / mapSize.height) * mapViewportSize.height,
                    transform: [{ scale: inverseMapZoomValue }],
                  },
                ]}
              >
                <View style={styles.routeStartLabel}>
                  <Text style={styles.routeStartLabelText}>START</Text>
                </View>
                <Text style={styles.mapRouteMarkerText}>A</Text>
              </Animated.View>
            ) : null}
            {routeStops.map((stop, index) => (
              <Animated.View
                key={`route-stop-${stop.plotId}`}
                style={[
                  styles.mapRouteDestinationMarker,
                  {
                    left: (stop.point.x / mapSize.width) * mapViewportSize.width,
                    top: (stop.point.y / mapSize.height) * mapViewportSize.height,
                    transform: [{ scale: inverseMapZoomValue }],
                  },
                ]}
              >
                <Text style={styles.mapRouteMarkerText}>{index + 1}</Text>
              </Animated.View>
            ))}
          </Animated.View>
        ) : null}
        {routeStartDragActive ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.routeStartDragIndicator,
              {
                transform: [
                  { translateX: routeStartDragXValue },
                  { translateY: routeStartDragYValue },
                  {translateX: -14},
                  {translateY: -14},
                ],
              },
            ]}
          >
            <View style={styles.routeStartDragMarker}>
              <Text style={styles.routeStartDragMarkerText}>A</Text>
            </View>
            <View style={styles.routeStartDragHint}>
              <Text style={styles.routeStartDragHintText}>DRAGGING START</Text>
            </View>
          </Animated.View>
        ) : null}
        <View style={styles.mapOverlayTop}>
          <View style={styles.mapSearchArea}>
            {mapSearchOpen ? (
              <View style={[styles.mapSearchPanel, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
                <TextInput
                  style={[styles.mapSearchInput, { color: colors.text }]}
                  value={plotSearch}
                  onChangeText={setPlotSearch}
                  placeholder="Search grave number or name"
                  placeholderTextColor={colors.textDim}
                  autoFocus
                  returnKeyType="search"
                  onSubmitEditing={() => Keyboard.dismiss()}
                />
                <TouchableOpacity
                  accessibilityLabel="Search graves"
                  style={[styles.mapSearchSubmit, { backgroundColor: colors.gold }]}
                  onPress={() => {
                    if (!plotSearch.trim()) {
                      setMapSearchOpen(false);
                      return;
                    }
                    Keyboard.dismiss();
                    if (filteredPlots.length === 1 && filteredPlots[0]) {
                      selectSearchResult(filteredPlots[0].plot);
                      setMapSearchOpen(false);
                    }
                  }}
                >
                  <Feather name="search" size={17} color={colors.stone} />
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                accessibilityLabel="Search graves"
                style={[styles.mapFloatingButton, { backgroundColor: colors.gold }]}
                onPress={() => {
                  setMapSearchOpen(true);
                  setPlotSearch('');
                }}
              >
                <Feather name="search" size={17} color={colors.stone} />
              </TouchableOpacity>
            )}
            {mapSearchOpen && plotSearch.trim() ? (
              <View style={[styles.mapSearchResults, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
                <ScrollView style={styles.mapSearchResultsList} keyboardShouldPersistTaps="handled">
                  {filteredPlots.length ? filteredPlots.map(({ plot }) => (
                    <TouchableOpacity
                      key={plot.id}
                      style={[styles.searchResult, { borderBottomColor: colors.divider }]}
                      onPress={() => {
                        selectSearchResult(plot);
                        setMapSearchOpen(false);
                      }}
                    >
                      <View style={[styles.statusDot, { backgroundColor: STATUS_COLORS[plot.status] }]} />
                      <View style={styles.searchResultText}>
                        <NativeText style={[styles.searchResultTitle, { color: colors.text }]}>{plot.label}</NativeText>
                        <NativeText style={[styles.searchResultSubtitle, { color: colors.textMuted }]} numberOfLines={1}>
                          {plot.people.map((person) => person.name).join(', ') || plot.status}
                        </NativeText>
                      </View>
                    </TouchableOpacity>
                  )) : (
                    <NativeText style={[styles.noResults, { color: colors.textMuted }]}>No graves match your search.</NativeText>
                  )}
                </ScrollView>
              </View>
            ) : null}
          </View>
          <View style={styles.mapOverlayActions}>
            <TouchableOpacity
              accessibilityLabel={routeGuideVisible ? 'Hide walking guide' : 'Show walking guide'}
              style={[styles.mapFloatingButton, { backgroundColor: colors.gold }]}
              onPress={toggleRouteGuide}
            >
              <Feather name="map-pin" size={17} color={colors.stone} />
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityLabel={sectionGridVisible ? 'Hide section grid' : 'Show section grid'}
              style={[styles.mapFloatingButton, { backgroundColor: colors.gold }]}
              onPress={() => setSectionGridVisible((current) => !current)}
            >
              <Feather name="grid" size={17} color={colors.stone} />
            </TouchableOpacity>
            {mapFullscreen && (
              <TouchableOpacity
                accessibilityLabel="Exit full screen map"
                style={[styles.mapFloatingButton, { backgroundColor: colors.gold }]}
                onPress={() => setMapFullscreen(false)}
              >
                <Feather name="minimize-2" size={17} color={colors.stone} />
              </TouchableOpacity>
            )}
          </View>
        </View>
        <View style={[styles.mapZoomDock, { backgroundColor: colors.cardBg, borderColor: colors.divider }]}>
          <NativeText style={[styles.mapToolbarTitle, { color: colors.text }]}>
            {selectedMap.plots.length.toLocaleString()} plots
          </NativeText>
          <View style={styles.zoomControls}>
            <TouchableOpacity
              accessibilityLabel="Zoom out"
              disabled={zoom <= 1}
              style={[
                styles.zoomButton,
                { borderColor: colors.divider },
                zoom <= 1 && styles.zoomButtonDisabled,
              ]}
              onPress={() => changeMapZoom(-0.2)}
            >
              <Feather name="minus" size={15} color={zoom <= 1 ? colors.textDim : colors.text} />
            </TouchableOpacity>
            <NativeText style={[styles.zoomLabel, { color: colors.textMuted }]}>{Math.round(zoom * 100)}%</NativeText>
            <TouchableOpacity
              accessibilityLabel="Zoom in"
              style={[styles.zoomButton, { borderColor: colors.divider }]}
              onPress={() => changeMapZoom(0.2)}
            >
              <Feather name="plus" size={15} color={colors.text} />
            </TouchableOpacity>
          </View>
        </View>
      </Animated.View>

      {!mapFullscreen && (
        <Animated.View
          style={{
            opacity: mapContentEnter,
            transform: [{
              translateY: mapContentEnter.interpolate({
                inputRange: [0, 1],
                outputRange: [8, 0],
              }),
            }],
          }}
        >
        <ScrollView
          horizontal
          style={styles.mapStatusFilterScroll}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.mapStatusFilters}
        >
          {STATUS_FILTERS.map((filter) => {
            const active = statusFilter === filter.value;
            return (
              <TouchableOpacity
                key={filter.value}
                onPress={() => setStatusFilter(filter.value)}
                style={[
                  styles.mapStatusChip,
                  { borderColor: colors.divider, backgroundColor: colors.cardBg },
                  active && { backgroundColor: colors.gold, borderColor: colors.gold },
                ]}
              >
                {filter.value !== 'all' && (
                  <View style={[styles.statusDot, { backgroundColor: active ? colors.stone : STATUS_COLORS[filter.value] }]} />
                )}
                <NativeText style={{ color: active ? colors.stone : colors.textMuted }}>
                  {filter.label}
                </NativeText>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
        </Animated.View>
      )}

      {!mapFullscreen && !showMapDetails && !routeGuideVisible ? (
        <Text style={[styles.lastUpdated, { color: colors.textDim }]}>Map data refreshes automatically.</Text>
      ) : null}
      {showMapDetails ? (
        <>
          <TouchableOpacity
            accessibilityLabel="Close grave details"
            accessibilityRole="button"
            activeOpacity={1}
            style={styles.detailsBackdrop}
            onPress={closeMapDetails}
          />
          <View
            style={[
              styles.mapDetailsSheet,
              {
                height: detailsSheetHeight,
                maxHeight: detailsSheetMaxHeight,
                backgroundColor: colors.cardBg,
                borderColor: colors.goldBorder,
              },
            ]}
          >
            <View style={[styles.detailSheetHandle, { backgroundColor: colors.divider }]} />
            <View style={[styles.detailSheetHeader, { borderBottomColor: colors.divider }]}>
              <View style={styles.detailTitleGroup}>
                <Text style={[styles.cardEyebrow, { color: colors.gold }]}>GRAVE DETAILS</Text>
                <Text style={[styles.detailSheetTitle, { color: colors.text }]}>
                  {selectedPlot ? `Grave ${getGraveLayerLabel(selectedPlot.label, selectedLayer)}` : 'Visitor directions'}
                </Text>
              </View>
              <TouchableOpacity
                accessibilityLabel="Close grave details"
                style={[styles.detailSheetClose, { borderColor: colors.divider }]}
                onPress={closeMapDetails}
              >
                <Feather name="x" size={17} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            {selectedPlot ? (
              <View style={styles.detailActions}>
                <TouchableOpacity
                  accessibilityLabel="Share grave location"
                  style={[styles.sheetActionPrimary, { backgroundColor: colors.gold }]}
                  onPress={() => void sharePlot()}
                >
                  <Feather name="share-2" size={15} color={colors.stone} />
                  <Text style={[styles.sheetActionPrimaryText, { color: colors.stone }]}>Share location</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.sheetActionSecondary, { borderColor: colors.divider, backgroundColor: colors.appBg }]}
                  onPress={() => setRouteGuideVisible(true)}
                >
                  <Feather name="navigation" size={15} color={colors.gold} />
                  <Text style={[styles.sheetActionSecondaryText, { color: colors.text }]}>Walking directions</Text>
                </TouchableOpacity>
              </View>
            ) : null}
            {activeLayerPeople.length > 1 ? (
              <ScrollView
                style={styles.graveDetailsScroll}
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
              >
                {selectedPlot ? (
                  activeLayerPeople.length > 0 ? (
                <View style={styles.graveResidentList}>
                  {activeLayerPeople.map((resident, residentIndex) => (
                    <View
                      key={resident.id}
                      style={[styles.memorialCard, { backgroundColor: colors.appBg, borderColor: colors.divider }]}
                    >
                      {residentIndex === 0 ? (
                        <TouchableOpacity
                          activeOpacity={0.92}
                          accessibilityRole="button"
                          accessibilityLabel="View shared grave image full screen"
                          style={styles.memorialPhotoWrap}
                          onPress={() => setPhotoPreview({
                            uri: activeLayerPeople[0]?.photoDataUrl || `${baseUrl.replace(/\/$/, '')}/grave-default.jpg`,
                            title: getGraveLayerLabel(selectedPlot.label, selectedLayer),
                          })}
                        >
                          <Image
                            accessibilityLabel={`${resident.name || 'Memorial'} photo`}
                            source={{
                              uri: resident.photoDataUrl || `${baseUrl.replace(/\/$/, '')}/grave-default.jpg`,
                            }}
                            style={styles.memorialImage}
                            resizeMode="cover"
                          />
                          <View style={styles.photoCaption}>
                            <NativeText style={styles.photoCaptionText}>
                              {resident.photoDataUrl ? 'SHARED GRAVE IMAGE' : 'MEMORIAL'}
                            </NativeText>
                          </View>
                        </TouchableOpacity>
                      ) : null}
                      <View style={styles.memorialInfo}>
                        <Text style={[styles.memorialPlotLabel, { color: colors.gold }]}>
                          {activeLayerPeople.length > 1
                            ? `PERSON ${residentIndex + 1} · ${getGraveLayerLabel(selectedPlot.label, selectedLayer)}`
                            : getGraveLayerLabel(selectedPlot.label, selectedLayer)}
                        </Text>
                        <Text style={[styles.memorialEyebrow, { color: colors.textMuted }]}>IN LOVING MEMORY OF</Text>
                        <Text style={[styles.memorialPersonName, { color: colors.text }]}>
                          {resident.name || 'Name not recorded'}
                        </Text>
                        <View style={styles.personDates}>
                          <View style={[styles.personDateCell, { borderColor: colors.divider }]}>
                            <Text style={[styles.memorialEyebrow, { color: colors.textMuted }]}>BORN</Text>
                            <Text style={[styles.personDateValue, { color: colors.text }]}>
                              {formatPersonDate(resident.birthDate)}
                            </Text>
                          </View>
                          <View style={[styles.personDateCell, { borderColor: colors.divider }]}>
                            <Text style={[styles.memorialEyebrow, { color: colors.textMuted }]}>DIED</Text>
                            <Text style={[styles.personDateValue, { color: colors.text }]}>
                              {formatPersonDate(resident.deathDate)}
                            </Text>
                          </View>
                        </View>
                        {resident.memorialText?.trim() ? (
                          <Text style={[styles.memorialText, { color: colors.textMuted }]}>
                            {resident.memorialText}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  ))}
                </View>
              ) : (
                <View style={[styles.availabilityCard, { backgroundColor: colors.appBg, borderColor: colors.divider }]}>
                  <TouchableOpacity
                    activeOpacity={0.92}
                    accessibilityRole="button"
                    accessibilityLabel="View resident image full screen"
                    style={styles.memorialPhotoWrap}
                    onPress={() => setPhotoPreview({
                      uri: activeLayerPeople[0]?.photoDataUrl || `${baseUrl.replace(/\/$/, '')}/grave-default.jpg`,
                      title: getGraveLayerLabel(selectedPlot.label, selectedLayer),
                    })}
                  >
                    <Image
                      accessibilityLabel="Cemetery memorial"
                      source={{ uri: `${baseUrl.replace(/\/$/, '')}/grave-default.jpg` }}
                      style={styles.memorialImage}
                      resizeMode="cover"
                    />
                  </TouchableOpacity>
                  <View style={styles.memorialInfo}>
                    <Text style={[styles.memorialPlotLabel, { color: colors.gold }]}>
                      {getGraveLayerLabel(selectedPlot.label, selectedLayer)}
                    </Text>
                    <Text style={[styles.memorialEyebrow, { color: STATUS_COLORS[getPlotStatus(selectedPlot, selectedLayer)] }]}>
                      {getPlotStatus(selectedPlot, selectedLayer).toUpperCase()}
                    </Text>
                    <Text style={[styles.memorialPersonName, { color: colors.text }]}>
                      {getPlotStatus(selectedPlot, selectedLayer) === 'available'
                        ? 'This grave is available'
                        : getPlotStatus(selectedPlot, selectedLayer) === 'reserved'
                          ? 'This grave is reserved'
                          : getPlotStatus(selectedPlot, selectedLayer) === 'maintenance'
                            ? 'Temporarily unavailable'
                            : 'Resident details are not published'}
                    </Text>
                    {getPlotStatus(selectedPlot, selectedLayer) === 'available' ? (
                      <TouchableOpacity
                        style={[styles.inquireButton, { backgroundColor: colors.gold }]}
                        onPress={() => onInquire?.(
                          `${selectedMap.name} · Grave ${getGraveLayerLabel(selectedPlot.label, selectedLayer)}`,
                          `I would like to inquire about the availability of Grave ${getGraveLayerLabel(selectedPlot.label, selectedLayer)} in ${selectedMap.name}.`,
                        )}
                      >
                        <Text style={[styles.sheetActionPrimaryText, { color: colors.stone }]}>Inquire about plot</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>
              )
                ) : (
                  <Text style={[styles.intro, { color: colors.textMuted }]}>
                    Select a grave to see its details and walking directions.
                  </Text>
                )}
              </ScrollView>
            ) : (
              <View>
                {selectedPlot ? (
                  activeLayerPeople.length > 0 ? (
                    activeLayerPeople.map((resident) => (
                      <View
                        key={resident.id}
                        style={[styles.memorialCard, { backgroundColor: colors.appBg, borderColor: colors.divider }]}
                      >
                        <TouchableOpacity
                          activeOpacity={0.92}
                          accessibilityRole="button"
                          accessibilityLabel="View resident image full screen"
                          style={styles.memorialPhotoWrap}
                          onPress={() => setPhotoPreview({
                            uri: resident.photoDataUrl || `${baseUrl.replace(/\/$/, '')}/grave-default.jpg`,
                            title: getGraveLayerLabel(selectedPlot.label, selectedLayer),
                          })}
                        >
                          <Image
                            accessibilityLabel={`${resident.name || 'Memorial'} photo`}
                            source={{
                              uri: resident.photoDataUrl || `${baseUrl.replace(/\/$/, '')}/grave-default.jpg`,
                            }}
                            style={styles.memorialImage}
                            resizeMode="cover"
                          />
                          <View style={styles.photoCaption}>
                            <NativeText style={styles.photoCaptionText}>
                              {resident.photoDataUrl ? 'SHARED GRAVE IMAGE' : 'MEMORIAL'}
                            </NativeText>
                          </View>
                        </TouchableOpacity>
                        <View style={styles.memorialInfo}>
                          <Text style={[styles.memorialPlotLabel, { color: colors.gold }]}>
                            {getGraveLayerLabel(selectedPlot.label, selectedLayer)}
                          </Text>
                          <Text style={[styles.memorialEyebrow, { color: colors.textMuted }]}>IN LOVING MEMORY OF</Text>
                          <Text style={[styles.memorialPersonName, { color: colors.text }]}>
                            {resident.name || 'Name not recorded'}
                          </Text>
                          <View style={styles.personDates}>
                            <View style={[styles.personDateCell, { borderColor: colors.divider }]}>
                              <Text style={[styles.memorialEyebrow, { color: colors.textMuted }]}>BORN</Text>
                              <Text style={[styles.personDateValue, { color: colors.text }]}>
                                {formatPersonDate(resident.birthDate)}
                              </Text>
                            </View>
                            <View style={[styles.personDateCell, { borderColor: colors.divider }]}>
                              <Text style={[styles.memorialEyebrow, { color: colors.textMuted }]}>DIED</Text>
                              <Text style={[styles.personDateValue, { color: colors.text }]}>
                                {formatPersonDate(resident.deathDate)}
                              </Text>
                            </View>
                          </View>
                          {resident.memorialText?.trim() ? (
                            <Text style={[styles.memorialText, { color: colors.textMuted }]}>
                              {resident.memorialText}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    ))
                  ) : (
                    <View style={[styles.availabilityCard, { backgroundColor: colors.appBg, borderColor: colors.divider }]}>
                      <TouchableOpacity
                        activeOpacity={0.92}
                        accessibilityRole="button"
                        accessibilityLabel="View cemetery memorial image full screen"
                        style={styles.memorialPhotoWrap}
                        onPress={() => setPhotoPreview({
                          uri: `${baseUrl.replace(/\/$/, '')}/grave-default.jpg`,
                          title: getGraveLayerLabel(selectedPlot.label, selectedLayer),
                        })}
                      >
                        <Image
                          accessibilityLabel="Cemetery memorial"
                          source={{ uri: `${baseUrl.replace(/\/$/, '')}/grave-default.jpg` }}
                          style={styles.memorialImage}
                          resizeMode="cover"
                        />
                      </TouchableOpacity>
                      <View style={styles.memorialInfo}>
                        <Text style={[styles.memorialPlotLabel, { color: colors.gold }]}>
                          {getGraveLayerLabel(selectedPlot.label, selectedLayer)}
                        </Text>
                        <Text style={[styles.memorialEyebrow, { color: STATUS_COLORS[getPlotStatus(selectedPlot, selectedLayer)] }]}>
                          {getPlotStatus(selectedPlot, selectedLayer).toUpperCase()}
                        </Text>
                        <Text style={[styles.memorialPersonName, { color: colors.text }]}>
                          {getPlotStatus(selectedPlot, selectedLayer) === 'available'
                            ? 'This grave is available'
                            : getPlotStatus(selectedPlot, selectedLayer) === 'reserved'
                              ? 'This grave is reserved'
                              : getPlotStatus(selectedPlot, selectedLayer) === 'maintenance'
                                ? 'Temporarily unavailable'
                                : 'Resident details are not published'}
                        </Text>
                        {getPlotStatus(selectedPlot, selectedLayer) === 'available' ? (
                          <TouchableOpacity
                            style={[styles.inquireButton, { backgroundColor: colors.gold }]}
                            onPress={() => onInquire?.(
                              `${selectedMap.name} · Grave ${getGraveLayerLabel(selectedPlot.label, selectedLayer)}`,
                              `I would like to inquire about the availability of Grave ${getGraveLayerLabel(selectedPlot.label, selectedLayer)} in ${selectedMap.name}.`,
                            )}
                          >
                            <Text style={[styles.sheetActionPrimaryText, { color: colors.stone }]}>Inquire about plot</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    </View>
                  )
                ) : (
                  <Text style={[styles.intro, { color: colors.textMuted }]}>
                    Select a grave to see its details and walking directions.
                  </Text>
                )}
              </View>
            )}

            {selectedPlot && layerCount > 1 ? (
              <View style={styles.layerPagination}>
                <TouchableOpacity
                  accessibilityLabel="Previous grave layer"
                  disabled={selectedLayer <= 0}
                  onPress={() => setSelectedLayer((layer) => Math.max(0, layer - 1))}
                >
                  <Feather name="chevron-left" size={20} color={selectedLayer <= 0 ? colors.textDim : colors.gold} />
                </TouchableOpacity>
                <Text style={[styles.layerPaginationText, { color: colors.textMuted }]}>
                  {getGraveLayerLabel(selectedPlot.label, selectedLayer)} · {selectedLayer + 1} of {layerCount}
                </Text>
                <TouchableOpacity
                  accessibilityLabel="Next grave layer"
                  disabled={selectedLayer >= layerCount - 1}
                  onPress={() => setSelectedLayer((layer) => Math.min(layerCount - 1, layer + 1))}
                >
                  <Feather name="chevron-right" size={20} color={selectedLayer >= layerCount - 1 ? colors.textDim : colors.gold} />
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        </>
      ) : null}
      <Modal
        visible={Boolean(photoPreview)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setPhotoPreview(null)}
      >
        <View style={styles.photoPreviewOverlay}>
          <View style={styles.photoPreviewHeader}>
            <Text style={styles.photoPreviewTitle}>{photoPreview?.title ?? 'Grave image'}</Text>
          </View>
          {photoPreview ? (
            <View style={styles.photoPreviewImageWrap}>
              <Image
                accessibilityLabel="Full-size grave image"
                source={{ uri: photoPreview.uri }}
                style={styles.photoPreviewImage}
                resizeMode="contain"
              />
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close full-size image"
                style={styles.photoPreviewCloseInHeader}
                onPress={() => setPhotoPreview(null)}
              >
                <Feather name="x" size={20} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
      </Modal>
      {routeGuideVisible ? (
        <View
          pointerEvents="box-none"
          style={[
            styles.routeGuideLayer,
            routePickMode ? styles.routePickOverlayCompact : null,
          ]}
        >
          <ScrollView
            accessibilityLabel="Walking route guide"
            style={[
              styles.walkingGuidePanel,
              {
                maxHeight: routeGuideMaxHeight,
                backgroundColor: colors.cardBg,
                borderColor: colors.divider,
              },
            ]}
            contentContainerStyle={styles.walkingGuideContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.walkingGuideHeader}>
              <View style={styles.walkingGuideHeading}>
                <View style={[styles.walkingGuideIcon, { borderColor: colors.divider, backgroundColor: colors.appBg }]}>
                  <Feather name="map-pin" size={21} color={colors.gold} />
                </View>
                <View style={styles.walkingGuideTitleGroup}>
                  <Text style={[styles.routeEyebrow, { color: colors.textMuted }]}>VISITOR ROUTE</Text>
                  <Text style={[styles.walkingGuideTitle, { color: colors.text }]}>{routeGuideHeading}</Text>
                </View>
              </View>
              <TouchableOpacity
                accessibilityLabel={routePickMode ? 'Cancel map selection' : 'Close walking guide panel'}
                style={[styles.routeCloseButton, { borderColor: colors.divider, backgroundColor: colors.appBg }]}
                onPress={closeRouteGuide}
              >
                <Feather name="x" size={17} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            {routePickMode ? (
              <Text style={[styles.routePickingHint, { color: colors.textMuted }]}>{routePickingHint}</Text>
            ) : null}

            {routePickMode !== 'start' ? (
              <>
            {routePickMode === 'destination' ? (
              <View style={styles.routeStopSearch}>
                <View style={styles.routeStopSearchControls}>
                  <TextInput
                    accessibilityLabel="Search destinations by name or grave number"
                    style={[styles.routeStopSearchInput, { color: colors.text, borderColor: colors.divider, backgroundColor: colors.appBg }]}
                    value={routeStopSearchText}
                    onChangeText={(value) => {
                      setRouteStopSearchText(value);
                      setRouteSelectionError('');
                    }}
                    placeholder="Name or grave number"
                    placeholderTextColor={colors.textDim}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="search"
                    onSubmitEditing={() => {
                      const firstResult = routeSearchResults[0];
                      if (firstResult) {
                        Keyboard.dismiss();
                        addRouteStopFromPlot(firstResult);
                      }
                    }}
                  />
                  <TouchableOpacity
                    accessibilityLabel={routeSearchResults[0]
                      ? `Add ${getRoutePlotLabel(routeSearchResults[0].label)} as destination ${routeStopPlotIds.length + 1}`
                      : 'Search destinations'}
                    disabled={!routeSearchResults.length}
                    style={[
                      styles.routeStopSearchSubmit,
                      { backgroundColor: routeSearchResults.length ? colors.gold : colors.divider },
                    ]}
                    onPress={() => {
                      const firstResult = routeSearchResults[0];
                      if (firstResult) {
                        Keyboard.dismiss();
                        addRouteStopFromPlot(firstResult);
                      }
                    }}
                  >
                    <Feather name="plus" size={18} color={colors.stone} />
                  </TouchableOpacity>
                </View>
                {routeStopSearchText.trim() ? (
                  routeSearchResults.length ? (
                    <View style={[styles.routeStopSearchResults, { borderColor: colors.divider, backgroundColor: colors.appBg }]}>
                      {routeSearchResults.map((plot) => (
                        <TouchableOpacity
                          key={plot.id}
                          style={[styles.routeStopSearchResult, { borderBottomColor: colors.divider }]}
                          onPress={() => addRouteStopFromPlot(plot)}
                        >
                          <Text style={[styles.routeStopSearchResultTitle, { color: colors.text }]}>
                            {getRoutePlotLabel(plot.label)}
                          </Text>
                          <Text style={[styles.routeStopSearchResultSubtitle, { color: colors.textMuted }]}>
                            {plot.people.find((person) =>
                              person.name.toLocaleLowerCase().includes(routeStopSearchText.trim().toLocaleLowerCase()),
                            )?.name || plot.status}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  ) : (
                    <Text style={[styles.routeSearchEmpty, { borderColor: colors.divider, backgroundColor: colors.appBg, color: colors.textMuted }]}>
                      No unused graves match that name or number.
                    </Text>
                  )
                ) : null}
              </View>
            ) : null}

            <View style={[styles.routeJourney, { borderColor: colors.divider, backgroundColor: colors.appBg }]}>
              <View style={styles.routeEndpoint}>
                <View style={[styles.routeEndpointMarker, styles.routeOriginMarker]}>
                  <Text style={styles.routeEndpointMarkerText}>A</Text>
                </View>
                <View style={styles.routeEndpointText}>
                  <Text style={[styles.routeEndpointEyebrow, { color: colors.textMuted }]}>STARTING POINT</Text>
                  <Text style={[styles.routeEndpointValue, { color: colors.text }]} numberOfLines={1}>
                    {routeStartLabel}
                  </Text>
                </View>
              </View>
              <View style={[styles.routeJourneyConnector, { borderColor: colors.divider }]} />
              {routeStops.length ? (
                <ScrollView
                  accessibilityLabel="Route destinations"
                  style={[styles.routeStopList, { maxHeight: routeStopListMaxHeight }]}
                  nestedScrollEnabled
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator
                >
                  {routeStops.map((stop, index) => {
                    const leg = routeLegs[index];
                    const fromLabel = index > 0
                      ? routeStops[index - 1]?.label ?? 'previous stop'
                      : routeStartPlot
                        ? getRoutePlotLabel(routeStartPlot.label)
                        : isUsingNearestGate
                          ? nearestGate?.name || 'the gate'
                          : 'start';
                    return (
                      <View key={stop.plotId} style={[styles.routeStopRow, { borderTopColor: colors.divider }]}>
                        <View style={[styles.routeEndpointMarker, styles.routeDestinationMarker]}>
                          <Text style={styles.routeEndpointMarkerText}>{index + 1}</Text>
                        </View>
                        <View style={styles.routeEndpointText}>
                          <Text style={[styles.routeEndpointEyebrow, { color: colors.textMuted }]}>
                            {getOrdinalDestinationLabel(index)}
                          </Text>
                          <Text style={[styles.routeEndpointValue, { color: colors.text }]} numberOfLines={1}>
                            {stop.label}
                          </Text>
                          {leg?.route?.directions[0] ? (
                            <Text style={[styles.routeStopDirection, { color: colors.textMuted }]}>
                              From {fromLabel}: {leg.route.directions[0]}
                            </Text>
                          ) : null}
                          {leg?.error ? (
                            <Text style={styles.routeStopIssue}>No walking path to this grave</Text>
                          ) : null}
                        </View>
                        <TouchableOpacity
                          accessibilityLabel={`Remove ${stop.label} from the route`}
                          style={[styles.routeStopRemove, { borderColor: colors.divider }]}
                          onPress={() => removeRouteStop(stop.plotId)}
                        >
                          <Feather name="x" size={15} color={colors.textMuted} />
                        </TouchableOpacity>
                      </View>
                    );
                  })}
                </ScrollView>
              ) : (
                <Text style={[styles.routeNoStops, { color: colors.textMuted }]}>
                  Add one or more graves as destinations.
                </Text>
              )}
            </View>

            <View
              style={[
                styles.routeStatusCard,
                {
                    borderColor: isWalkingRouteReady || routePickMode ? colors.goldBorder : routeIssue || routeSelectionError ? '#F0D1C6' : colors.divider,
                    backgroundColor: isWalkingRouteReady ? '#EAF4EB' : routePickMode ? '#FFF7E6' : routeIssue || routeSelectionError ? '#FFF0EB' : colors.appBg,
                },
              ]}
            >
              <View
                style={[
                  styles.routeStatusIndicator,
                    { backgroundColor: isWalkingRouteReady ? '#1D6B43' : routePickMode ? '#94620A' : routeIssue || routeSelectionError ? '#A8462C' : colors.textMuted },
                ]}
              />
                <Text style={[styles.routeStatusLabel, { color: isWalkingRouteReady ? '#1D6B43' : routePickMode ? '#94620A' : routeIssue || routeSelectionError ? '#A8462C' : colors.textMuted }]}>
                {routeStatusLabel}
              </Text>
            </View>
            <Text style={[styles.routeStatus, { color: colors.textMuted }]}>{routeStatusText}</Text>

            <View style={styles.routeActions}>
              <TouchableOpacity
                accessibilityLabel={routeStart
                    ? 'Remove starting point'
                    : 'Set starting point'}
                style={[styles.routeStartButton, { backgroundColor: colors.gold }]}
                onPress={toggleRouteStartSelection}
              >
                <Text style={[styles.routeStartButtonText, { color: colors.stone }]}>
                  {routeStart ? 'Remove start' : 'Set start'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityLabel={routePickMode === 'destination'
                  ? 'Cancel destination selection'
                  : 'Add a grave as the next route destination'}
                style={[styles.routeGraveButton, { borderColor: colors.divider, backgroundColor: colors.appBg }]}
                onPress={toggleRouteStopSelection}
              >
                <Text style={[styles.routeGraveButtonText, { color: colors.text }]}>
                  {routePickMode === 'destination' ? 'Cancel' : 'Add destination'}
                </Text>
              </TouchableOpacity>
            </View>
            {routeStart ? (
              <TouchableOpacity
                accessibilityLabel="Reset starting point"
                style={[styles.routeResetButton, { borderColor: colors.divider, backgroundColor: colors.appBg }]}
                onPress={resetRouteStart}
              >
                <Feather name="rotate-ccw" size={15} color={colors.text} />
                <Text style={[styles.routeGraveButtonText, { color: colors.text }]}>Reset starting point</Text>
              </TouchableOpacity>
            ) : null}
            {nearestGate ? (
              <TouchableOpacity
                accessibilityLabel={`Start at nearest mapped gate${nearestGate.name ? `, ${nearestGate.name}` : ''}`}
                style={[
                  styles.routeResetButton,
                  { borderColor: colors.divider, backgroundColor: isUsingNearestGate ? '#EAF4EB' : colors.appBg },
                ]}
                onPress={useNearestGateAsStart}
              >
                <Feather name="home" size={15} color={colors.text} />
                <Text style={[styles.routeGraveButtonText, { color: colors.text }]}>
                  {nearestGate.name ? `Start at ${nearestGate.name}` : 'Start at nearest gate'}
                </Text>
              </TouchableOpacity>
            ) : null}
              </>
            ) : null}
          </ScrollView>
        </View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  mapSwitchOverlay: {
    position: 'absolute',
    top: 18,
    right: 18,
    zIndex: 30,
  },
  photoPreviewOverlay: {
    flex: 1,
    backgroundColor: 'rgba(5,12,8,0.96)',
  },
  photoPreviewHeader: {
    height: 58,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 16,
  },
  photoPreviewTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  photoPreviewCloseInHeader: {
    position: 'absolute',
    bottom: 18,
    left: '50%',
    marginLeft: -20,
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.38)',
    borderRadius: 20,
    backgroundColor: 'rgba(9,18,13,0.92)',
  },
  photoPreviewImageWrap: {
    flex: 1,
    width: '100%',
  },
  photoPreviewImage: {
    flex: 1,
    width: '100%',
  },
  pageContent: { padding: 16, paddingBottom: 42 },
  mapPageContent: { flex: 1, paddingHorizontal: 6, paddingTop: 6, paddingBottom: 8 },
  mapOverviewHeader: {
    minHeight: 184,
    flexDirection: 'row',
    borderRadius: 3,
    backgroundColor: '#193A2E',
    paddingHorizontal: 18,
    paddingVertical: 24,
    marginBottom: 20,
  },
  mapOverviewIntro: { flex: 1, justifyContent: 'center', minWidth: 0 },
  mapOverviewEyebrow: {
    alignSelf: 'flex-start',
    color: '#D4C790',
    fontSize: 8,
    lineHeight: 10,
    fontWeight: '800',
    letterSpacing: 1.7,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(212,199,144,0.45)',
    paddingBottom: 5,
    marginBottom: 10,
  },
  mapOverviewTitle: {
    color: '#F7F4EB',
    fontFamily: 'Georgia',
    fontSize: 28,
    lineHeight: 32,
    fontWeight: '700',
    marginBottom: 8,
  },
  mapOverviewSubtitle: {
    color: 'rgba(235,239,230,0.76)',
    fontSize: 12,
    lineHeight: 18,
  },
  mapOverviewSummary: {
    width: 78,
    alignSelf: 'stretch',
    justifyContent: 'center',
    alignItems: 'center',
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(212,199,144,0.16)',
    marginLeft: 10,
  },
  mapOverviewSummaryLabel: {
    color: '#D7B77E',
    fontSize: 8,
    letterSpacing: 1.8,
    fontWeight: '800',
  },
  mapOverviewSummaryCount: {
    color: '#F7F4EB',
    fontFamily: 'Georgia',
    fontSize: 42,
    lineHeight: 46,
  },
  mapOverviewSummaryReady: {
    color: 'rgba(235,239,230,0.72)',
    fontSize: 8,
    lineHeight: 12,
    textAlign: 'center',
  },
  mapOverviewSectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  mapOverviewSectionTitle: { fontSize: 18, lineHeight: 23, fontWeight: '600' },
  mapOverviewSectionSubtitle: { fontSize: 12, lineHeight: 17, marginTop: 3 },
  mapOverviewCount: { fontSize: 10, fontWeight: '600', letterSpacing: 0.4, paddingBottom: 1 },
  mapOverviewToolbar: { marginBottom: 12 },
  mapOverviewSearch: {
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 13,
  },
  mapOverviewSearchInput: {
    flex: 1,
    height: 40,
    fontSize: 13,
  },
  mapOverviewFilters: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  centerState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  stateText: { marginTop: 12, textAlign: 'center', fontSize: 14 },
  eyebrow: { fontSize: 10, fontWeight: '700', letterSpacing: 1.8, marginBottom: 8 },
  pageTitle: { fontSize: 26, lineHeight: 33, fontWeight: '600' },
  intro: { fontSize: 13, lineHeight: 20, marginTop: 8, marginBottom: 16 },
  offlineNotice: { fontSize: 10, lineHeight: 15, marginBottom: 8 },
  searchInput: { height: 46, borderWidth: 1, borderRadius: 8, paddingHorizontal: 13, fontSize: 13 },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 12 },
  chip: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: 18,
  },
  mapOverviewFilterCount: {
    minWidth: 19,
    height: 19,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  mapCard: { borderWidth: 1, borderRadius: 12, marginTop: 12, overflow: 'hidden' },
  mapOverviewCard: {
    position: 'relative',
    borderWidth: 1,
    borderRadius: 5,
    marginTop: 12,
    overflow: 'hidden',
    elevation: 0,
    shadowColor: 'transparent',
  },
  mapOverviewCardUnavailable: { opacity: 0.72 },
  previewWrap: {
    height: 220,
    backgroundColor: '#354638',
    overflow: 'hidden',
    padding: 10,
  },
  previewGridBackground: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  mapOverviewUnavailableOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: 'rgba(21,34,26,0.38)',
  },
  mapOverviewUnavailableIcon: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#D6BD69',
    borderRadius: 16,
    backgroundColor: '#354638',
  },
  mapOverviewUnavailableTitle: {
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(215,187,92,0.8)',
    color: '#F3D982',
    fontSize: 8,
    lineHeight: 12,
    fontWeight: '800',
    letterSpacing: 1.2,
    paddingHorizontal: 2,
    paddingVertical: 4,
  },
  mapOverviewUnavailableSubtitle: {
    color: 'rgba(255,255,255,0.78)',
    fontSize: 9,
    lineHeight: 12,
  },
  mapOverviewPreviewStatus: {
    position: 'absolute',
    top: 12,
    right: 12,
    borderLeftWidth: 2,
    borderLeftColor: '#D7BB5C',
    backgroundColor: 'rgba(24,55,39,0.92)',
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  mapOverviewPreviewStatusText: {
    color: '#FFFFFF',
    fontSize: 8,
    lineHeight: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  mapOverviewPreviewLabel: {
    position: 'absolute',
    top: 184,
    left: 13,
    borderLeftWidth: 2,
    borderLeftColor: '#D7BB5C',
    backgroundColor: 'rgba(18,38,26,0.72)',
    paddingHorizontal: 7,
    paddingVertical: 5,
  },
  mapOverviewPreviewLabelText: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 8,
    lineHeight: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  mapCardBody: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 16 },
  mapOverviewCardEyebrow: { fontSize: 8, lineHeight: 10, fontWeight: '800', letterSpacing: 1.2, marginBottom: 4 },
  cardEyebrow: { fontSize: 9, fontWeight: '700', letterSpacing: 1.5 },
  mapName: { fontFamily: 'Georgia', fontSize: 25, lineHeight: 32, fontWeight: '700', marginTop: 9 },
  mapStats: { fontSize: 11, marginTop: 7 },
  mapOverviewCardStats: {
    width: '100%',
    flexDirection: 'row',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#E5E7DF',
    marginTop: 15,
  },
  mapOverviewCardStat: {
    flex: 1,
    textAlign: 'center',
    fontSize: 9,
    lineHeight: 13,
    paddingVertical: 9,
  },
  mapOverviewCardAction: {
    minHeight: 42,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: '#E5E7DF',
    marginTop: 10,
    paddingTop: 12,
  },
  mapOverviewComingSoonTag: {
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(166,133,57,0.4)',
    fontSize: 8,
    lineHeight: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  mapAction: { fontSize: 12, fontWeight: '700' },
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
  mapHeader: {
    minHeight: 66,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  mapHeaderCopy: { flex: 1, minWidth: 0 },
  mapHeaderEyebrow: { fontSize: 8, fontWeight: '800', letterSpacing: 1.4 },
  mapHeaderTitle: { fontSize: 12, fontWeight: '700', marginTop: 2 },
  mapHeaderSubtitle: { fontSize: 8, marginTop: 2 },
  mapIconButton: {
    width: 36,
    height: 36,
    borderWidth: 1,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectMapButton: {
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 20,
    paddingHorizontal: 10,
  },
  selectMapText: { fontSize: 8, fontWeight: '800', letterSpacing: 0.3 },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  mapToolbarTitle: { fontSize: 12, fontWeight: '700' },
  zoomControls: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  zoomButton: { width: 30, height: 30, borderWidth: 1, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  zoomButtonDisabled: { opacity: 0.45 },
  zoomLabel: { fontSize: 10, minWidth: 36, textAlign: 'center' },
  mapViewport: {
    flex: 4,
    minHeight: 280,
    borderWidth: 1,
    overflow: 'hidden',
    marginTop: 8,
    position: 'relative',
  },
  mapViewportFull: { flex: 1, minHeight: 0, marginTop: 0 },
  detailsBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(15, 25, 19, 0.46)',
    zIndex: 10,
  },
  mapDetailsSheet: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 8,
    flexGrow: 0,
    flexShrink: 1,
    borderWidth: 1,
    borderRadius: 22,
    overflow: 'hidden',
    zIndex: 11,
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 16,
    elevation: 14,
    shadowColor: '#0A2014',
    shadowOpacity: 0.24,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: -3 },
  },
  mapDetailsSheetContent: { paddingHorizontal: 10, paddingTop: 10, paddingBottom: 16 },
  detailSheetHandle: { width: 38, height: 4, alignSelf: 'center', borderRadius: 3, marginBottom: 11 },
  detailSheetHeader: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 10,
    marginBottom: 12,
  },
  detailSheetClose: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 17,
  },
  detailSheetTitle: { fontSize: 17, fontWeight: '700', marginTop: 3 },
  detailActions: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  graveDetailsScroll: {
    maxHeight: 360,
  },
  sheetActionPrimary: {
    flex: 1,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 22,
    paddingHorizontal: 8,
  },
  sheetActionPrimaryText: { fontSize: 10, fontWeight: '700' },
  sheetActionSecondary: {
    flex: 1.15,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 8,
  },
  sheetActionSecondaryText: { fontSize: 10, fontWeight: '700' },
  memorialCard: { borderWidth: 1, borderRadius: 12, overflow: 'hidden' },
  availabilityCard: { borderWidth: 1, borderRadius: 12, overflow: 'hidden' },
  graveResidentList: { gap: 10 },
  memorialPhotoWrap: { height: 110, position: 'relative', overflow: 'hidden' },
  memorialImage: { width: '100%', height: '100%' },
  photoCaption: {
    position: 'absolute',
    left: 9,
    bottom: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(15, 25, 19, 0.72)',
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  photoCaptionText: { color: '#FFFFFF', fontSize: 8, fontWeight: '700', letterSpacing: 1 },
  memorialInfo: { padding: 14 },
  memorialPlotLabel: {
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: '#D5B875',
    borderRadius: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 12,
  },
  memorialEyebrow: { fontSize: 8, fontWeight: '700', letterSpacing: 1.3, textAlign: 'center', marginTop: 6 },
  memorialPersonName: { fontSize: 17, lineHeight: 23, fontWeight: '700', textAlign: 'center', marginTop: 4 },
  personDates: { flexDirection: 'row', gap: 9, marginTop: 13 },
  personDateCell: {
    flex: 1,
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 8,
  },
  personDateValue: { fontSize: 10, fontWeight: '600', textAlign: 'center', marginTop: 5 },
  inquireButton: { minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20, marginTop: 14 },
  layerPagination: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginTop: 8,
    marginBottom: 0,
  },
  layerPaginationText: { fontSize: 10, fontWeight: '600', minWidth: 100, textAlign: 'center' },
  mapOverlayTop: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  mapSearchArea: { flex: 1, minWidth: 0, marginRight: 8 },
  mapOverlayActions: { alignItems: 'center', gap: 8 },
  mapFloatingButton: {
    width: 38,
    height: 38,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
    shadowColor: '#0A2014',
    shadowOpacity: 0.22,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
  },
  mapRouteMarkerLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 4,
  },
  graveHitTarget: {
    position: 'absolute',
    backgroundColor: 'transparent',
  },
  selectedPlotLabelLayer: {
    position: 'absolute',
    zIndex: 5,
    marginLeft: -44,
    marginTop: -20,
    width: 88,
    minHeight: 20,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    justifyContent: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: '#E2C36C',
    borderRadius: 999,
    backgroundColor: '#1B493D',
    paddingHorizontal: 7,
    paddingVertical: 3,
    elevation: 3,
    shadowColor: '#122117',
    shadowOpacity: 0.32,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 2 },
  },
  selectedPlotLabelDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#F3D37D',
  },
  selectedPlotLabelText: {
    color: '#FFF7DB',
    fontSize: 8,
    lineHeight: 10,
    fontWeight: '800',
    letterSpacing: 0.75,
  },
  selectedPlotLabelTail: {
    position: 'absolute',
    bottom: -4,
    left: 40,
    width: 8,
    height: 8,
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#E2C36C',
    backgroundColor: '#1B493D',
    transform: [{ rotate: '45deg' }],
  },
  mapRouteStartMarker: {
    position: 'absolute',
    width: 28,
    height: 28,
    marginLeft: -14,
    marginTop: -14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    borderRadius: 14,
    backgroundColor: '#15513D',
    elevation: 5,
    shadowColor: '#0A2014',
    shadowOpacity: 0.35,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 2 },
  },
  routeStartLabel: {
    position: 'absolute',
    top: -18,
    left: 14,
    transform: [{ translateX: -18 }],
    minWidth: 36,
    height: 15,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#FFFFFF',
    borderRadius: 999,
    backgroundColor: '#1D5E4D',
    paddingHorizontal: 5,
  },
  routeStartLabelText: {
    color: '#FFFFFF',
    fontSize: 7,
    lineHeight: 9,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  mapRouteDestinationMarker: {
    position: 'absolute',
    width: 28,
    height: 28,
    marginLeft: -14,
    marginTop: -14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    borderRadius: 14,
    backgroundColor: '#C46B08',
    elevation: 5,
    shadowColor: '#0A2014',
    shadowOpacity: 0.35,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 2 },
  },
  mapRouteMarkerText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', textAlign: 'center' },
  routeStartDragIndicator: {
    position: 'absolute',
    left: 0,
    top: 0,
    zIndex: 6,
    alignItems: 'center',
  },
  routeStartDragMarker: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    borderRadius: 14,
    backgroundColor: '#1D5E4D',
    elevation: 5,
    shadowColor: '#F3BB43',
    shadowOpacity: 0.75,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 2 },
  },
  routeStartDragMarkerText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  routeStartDragHint: {
    marginTop: 4,
    borderRadius: 10,
    backgroundColor: '#173F30',
    paddingHorizontal: 7,
    paddingVertical: 4,
    elevation: 4,
  },
  routeStartDragHintText: { color: '#FFFFFF', fontSize: 7, fontWeight: '800', letterSpacing: 0.6 },
  mapSearchPanel: {
    width: '100%',
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 22,
    paddingLeft: 12,
    paddingRight: 3,
    overflow: 'hidden',
    elevation: 4,
  },
  mapSearchInput: {
    height: 38,
    minWidth: 0,
    flex: 1,
    borderWidth: 0,
    paddingHorizontal: 0,
    fontSize: 12,
    outlineWidth: 0,
  },
  mapSearchSubmit: {
    width: 34,
    height: 34,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapSearchResults: {
    maxHeight: 190,
    borderWidth: 1,
    borderRadius: 10,
    marginTop: 5,
    overflow: 'hidden',
    elevation: 4,
  },
  mapSearchResultsList: { maxHeight: 190, paddingHorizontal: 10 },
  mapZoomDock: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 10,
    padding: 5,
    elevation: 3,
  },
  mapStatusFilterScroll: { flexGrow: 0, flexShrink: 0 },
  mapStatusFilters: { alignItems: 'center', gap: 7, paddingVertical: 9, paddingHorizontal: 2 },
  mapStatusChip: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  routeGuideLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 20,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  routePickOverlayCompact: {
    justifyContent: 'flex-start',
    paddingTop: 12,
  },
  walkingGuidePanel: {
    width: '100%',
    maxWidth: 370,
    flexGrow: 0,
    flexShrink: 1,
    borderWidth: 1,
    borderRadius: 18,
    overflow: 'hidden',
    elevation: 4,
    shadowColor: '#16231B',
    shadowOpacity: 0.25,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
  walkingGuideContent: { gap: 9, padding: 14 },
  walkingGuideHeader: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  walkingGuideHeading: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  walkingGuideIcon: {
    width: 42,
    height: 42,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 14,
  },
  walkingGuideTitleGroup: { flex: 1, minWidth: 0 },
  routeEyebrow: { fontSize: 9, fontWeight: '800', letterSpacing: 1.1 },
  walkingGuideTitle: { fontSize: 16, fontWeight: '700', marginTop: 3 },
  routeCloseButton: {
    width: 34,
    height: 34,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 18,
  },
  routePickingHint: { fontSize: 10, lineHeight: 14 },
  routeStopSearch: { gap: 6 },
  routeStopSearchControls: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  routeStopSearchInput: {
    minWidth: 0,
    height: 40,
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 11,
    fontSize: 12,
  },
  routeStopSearchSubmit: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
  },
  routeStopSearchResults: { borderWidth: 1, borderRadius: 10, overflow: 'hidden' },
  routeStopSearchResult: {
    minHeight: 48,
    justifyContent: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  routeStopSearchResultTitle: { fontSize: 12, fontWeight: '700' },
  routeStopSearchResultSubtitle: { fontSize: 10, marginTop: 2 },
  routeSearchEmpty: { borderWidth: 1, borderRadius: 9, padding: 10, fontSize: 10 },
  routeJourney: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 8 },
  routeEndpoint: { minHeight: 34, flexDirection: 'row', alignItems: 'center', gap: 10 },
  routeEndpointMarker: {
    width: 29,
    height: 29,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: '#1D5E4D',
  },
  routeOriginMarker: { backgroundColor: '#1D5E4D' },
  routeDestinationMarker: { borderRadius: 16, backgroundColor: '#B7791F' },
  routeEndpointMarkerText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  routeEndpointText: { flex: 1, minWidth: 0, gap: 2 },
  routeEndpointEyebrow: { fontSize: 8, fontWeight: '800', letterSpacing: 0.9 },
  routeEndpointValue: { fontSize: 12, fontWeight: '700' },
  routeJourneyConnector: { height: 12, marginLeft: 14, borderLeftWidth: 1, borderStyle: 'dashed' },
  routeStopList: { gap: 0 },
  routeStopRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 6,
  },
  routeStopDirection: { fontSize: 10, lineHeight: 14, marginTop: 2 },
  routeStopIssue: { color: '#A8462C', fontSize: 10, lineHeight: 14, marginTop: 2 },
  routeStopRemove: {
    width: 28,
    height: 28,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 15,
    backgroundColor: '#FFFFFF',
  },
  routeNoStops: { fontSize: 11, lineHeight: 15, paddingVertical: 5 },
  routeStatusCard: {
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
  },
  routeStatusIndicator: { width: 7, height: 7, borderRadius: 4 },
  routeStatusLabel: { fontSize: 8, fontWeight: '800', letterSpacing: 1 },
  routeStatus: { fontSize: 10, lineHeight: 15 },
  routeActions: { flexDirection: 'row', gap: 8 },
  routeStartButton: {
    minHeight: 40,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    paddingHorizontal: 8,
  },
  routeStartButtonText: { fontSize: 11, fontWeight: '800' },
  routeGraveButton: {
    minHeight: 40,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 8,
  },
  routeGraveButtonText: { fontSize: 10, fontWeight: '700', textAlign: 'center' },
  routeResetButton: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 9,
  },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingVertical: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendText: { fontSize: 10 },
  detailHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  detailTitleGroup: { flex: 1 },
  memorialText: { fontSize: 13, lineHeight: 19, marginTop: 12, textAlign: 'center' },
  primaryButton: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 15, minHeight: 42, borderRadius: 7 },
  primaryButtonText: { fontSize: 11, fontWeight: '700' },
  lastUpdated: { textAlign: 'center', fontSize: 10, marginTop: 16 },
});
