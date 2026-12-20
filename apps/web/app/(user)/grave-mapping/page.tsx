'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import Map2DView from './Map2DView';
import { getDefaultPlotPosition, MAP_HEIGHT, MAP_WIDTH } from '../../(admin)/admin/grave-mapping/mapGeometry';
import {
  getGraveLayerCount,
  getGraveLayerLabel,
  getGraveLayerStatus,
  isPublicCemeteryMaps,
  type GravePlotStatus,
  type PublicCemeteryMap,
  type PublicGravePlot,
} from '../../../lib/cemetery-map';
import {
  readCachedPublicCemeteryMaps,
  writeCachedPublicCemeteryMaps,
} from '../../../lib/public-cemetery-map-cache';
import mapStyles from '../../(admin)/admin/grave-mapping/page.module.css';
import styles from './page.module.css';

interface PublicMapResponse {
  success?: boolean;
  maps?: unknown;
  updatedAt?: string | null;
  error?: string;
}

type PlotStatusFilter = 'all' | GravePlotStatus;
type MapOverviewFilter = 'all' | 'ready' | 'coming-soon';

const plotStatusFilters: { value: PlotStatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'available', label: 'Available' },
  { value: 'occupied', label: 'Occupied' },
  { value: 'reserved', label: 'Reserved' },
  { value: 'maintenance', label: 'Maintenance' },
];

const mapOverviewFilters: { value: MapOverviewFilter; label: string }[] = [
  { value: 'all', label: 'All maps' },
  { value: 'ready', label: 'Ready to explore' },
  { value: 'coming-soon', label: 'Coming soon' },
];

async function loadPublicMaps(): Promise<{ maps: PublicCemeteryMap[]; updatedAt: string | null }> {
  const response = await fetch('/api/cemetery-layout', { cache: 'no-store' });
  let result: PublicMapResponse;
  try {
    result = await response.json() as PublicMapResponse;
  } catch {
    throw new Error('The map service returned an invalid response.');
  }
  if (!response.ok || !result.success) {
    throw new Error(result.error || 'Could not load the cemetery map.');
  }
  if (!isPublicCemeteryMaps(result.maps)) {
    throw new Error('The cemetery map data has an unexpected format.');
  }
  return {
    maps: result.maps,
    updatedAt: typeof result.updatedAt === 'string' ? result.updatedAt : null,
  };
}

function getDefaultPlotId(map: PublicCemeteryMap | undefined): string {
  return map?.plots.find(plot => plot.people.length > 0)?.id ?? map?.plots[0]?.id ?? '';
}

function isMapPublished(map: PublicCemeteryMap | undefined): map is PublicCemeteryMap {
  return Boolean(map && map.publicationStatus !== 'creating');
}

function CemeteryMapThumbnail({ map }: { map: PublicCemeteryMap }) {
  const mapWidth = Math.max(MAP_WIDTH, map.ground?.width ?? MAP_WIDTH);
  const mapHeight = Math.max(MAP_HEIGHT, map.ground?.height ?? MAP_HEIGHT);

  return (
    <svg viewBox={`0 0 ${mapWidth} ${mapHeight}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {map.roads.map(road => (
        <polyline
          key={road.id}
          points={road.points.map(point => `${point.x},${point.y}`).join(' ')}
          fill="none"
          stroke="#d8d1b3"
          strokeWidth={Math.max(road.width, 5)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {map.plots.map((plot, index) => {
        const position = plot.position ?? getDefaultPlotPosition(
          index,
          map.id === 'lower-cemetery',
        );

        return (
          <rect
            key={plot.id}
            x={position.x}
            y={position.y}
            width={position.width}
            height={position.height}
            rx="2"
            fill={plot.people.length
              ? '#b9c9a7'
              : plot.status === 'reserved'
                ? '#b9d1d2'
                : plot.status === 'maintenance'
                  ? '#d9c58f'
                  : '#d6d6cb'}
            transform={position.rotation
              ? `rotate(${position.rotation} ${position.x + position.width / 2} ${position.y + position.height / 2})`
              : undefined}
          />
        );
      })}
    </svg>
  );
}

function getGraveSearchMatchScore(plot: PublicGravePlot, query: string): number {
  const label = plot.label.toLocaleLowerCase();
  const id = plot.id.toLocaleLowerCase();
  const names = plot.people.map(person => person.name.toLocaleLowerCase());
  const subgraveMatch = /^(.+)\.(\d+)$/.exec(query);
  const matchesLayer = Boolean(
    subgraveMatch &&
    subgraveMatch[1] === label &&
    Number(subgraveMatch[2]) < getGraveLayerCount(plot),
  );
  if (
    !label.includes(query) &&
    !id.includes(query) &&
    !names.some(name => name.includes(query)) &&
    !matchesLayer
  ) {
    return Number.POSITIVE_INFINITY;
  }
  if (matchesLayer) return 0;
  if (label === query) return 0;
  if (label.startsWith(query)) return 1;
  if (names.some(name => name.startsWith(query))) return 2;
  if (label.includes(query) || names.some(name => name.includes(query))) return 3;
  return 4;
}

function formatPersonDate(value: string): string {
  if (!value) return 'Not recorded';
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return value;
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export default function MappingPage() {
  const [maps, setMaps] = useState<PublicCemeteryMap[]>([]);
  const [selectedMapId, setSelectedMapId] = useState('');
  const [isOverviewOpen, setIsOverviewOpen] = useState(true);
  const [overviewSearchText, setOverviewSearchText] = useState('');
  const [overviewFilter, setOverviewFilter] = useState<MapOverviewFilter>('all');
  const [selectedPlotId, setSelectedPlotId] = useState<string | null>(null);
  const [selectedLayerIndex, setSelectedLayerIndex] = useState(0);
  const [statusFilter, setStatusFilter] = useState<PlotStatusFilter>('all');
  const [searchText, setSearchText] = useState('');
  const [searchError, setSearchError] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(0);
  const [isRouteGuideVisible, setIsRouteGuideVisible] = useState(false);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [isMapFullscreen, setIsMapFullscreen] = useState(false);
  const [isMapPickerOpen, setIsMapPickerOpen] = useState(false);
  const [isSwitchingMap, setIsSwitchingMap] = useState(false);
  const [switchingMap, setSwitchingMap] = useState<PublicCemeteryMap | null>(null);
  const mapSwitchTimerRef = useRef<number | null>(null);
  const [shareFeedback, setShareFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [sharedLocationPlotId, setSharedLocationPlotId] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [isUsingCachedData, setIsUsingCachedData] = useState(false);
  const [cacheWarning, setCacheWarning] = useState('');
  const loadedVersionRef = useRef<{ loaded: boolean; updatedAt: string | null }>({
    loaded: false,
    updatedAt: null,
  });
  const cacheWriteNeededRef = useRef(true);
  const sharedLocationHandledRef = useRef(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  const [photoPreview, setPhotoPreview] = useState<{
    src: string;
    alt: string;
    width: number;
    height: number;
  } | null>(null);
  const searchSuggestionsId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchFormRef = useRef<HTMLFormElement>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const mapPickerTriggerRef = useRef<HTMLButtonElement>(null);
  const mapPickerCloseRef = useRef<HTMLButtonElement>(null);
  const mapPickerCurrentRef = useRef<HTMLButtonElement>(null);
  const mapOverviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const mapPickerDialogRef = useRef<HTMLElement>(null);

  const applyMapData = useCallback((nextMaps: PublicCemeteryMap[], nextUpdatedAt: string | null) => {
    const currentMap = nextMaps.find(map => map.id === selectedMapId);
    const nextMap = isMapPublished(currentMap)
      ? currentMap
      : nextMaps.find(isMapPublished);
    setMaps(nextMaps);
    setSelectedMapId(nextMap?.id ?? '');
    setSelectedPlotId(current =>
      nextMap?.plots.some(plot => plot.id === current) ? current : getDefaultPlotId(nextMap) || null,
    );
    loadedVersionRef.current = { loaded: true, updatedAt: nextUpdatedAt };
    setUpdatedAt(nextUpdatedAt);
    setIsLoading(false);
  }, [selectedMapId]);

  const refreshMaps = useCallback(async () => {
    if (!loadedVersionRef.current.loaded) {
      try {
        const cached = await readCachedPublicCemeteryMaps();
        if (cached) {
          applyMapData(cached.maps, cached.updatedAt);
          setLastSyncedAt(cached.cachedAt);
          setIsUsingCachedData(true);
          setError('');
          cacheWriteNeededRef.current = false;
        }
      } catch (cacheReadError) {
        console.error('Could not read the cached public cemetery map:', cacheReadError);
        setCacheWarning('Offline map storage could not be read. A connection may be needed on your next visit.');
      }
    }

    try {
      const result = await loadPublicMaps();
      const syncedAt = new Date().toISOString();
      const hasNewMapVersion =
        !loadedVersionRef.current.loaded ||
        loadedVersionRef.current.updatedAt !== result.updatedAt;
      const shouldCacheMaps = cacheWriteNeededRef.current || hasNewMapVersion;
      if (hasNewMapVersion) {
        applyMapData(result.maps, result.updatedAt);
      }
      setUpdatedAt(result.updatedAt);
      setLastSyncedAt(syncedAt);
      setIsOnline(true);
      setIsUsingCachedData(false);
      setError('');
      setIsLoading(false);

      if (shouldCacheMaps) {
        try {
          await writeCachedPublicCemeteryMaps(result.maps, result.updatedAt, syncedAt);
          cacheWriteNeededRef.current = false;
          setCacheWarning('');
        } catch (cacheWriteError) {
          cacheWriteNeededRef.current = false;
          console.error('Could not save the public cemetery map for offline use:', cacheWriteError);
          setCacheWarning('Could not save an offline copy. A connection may be needed on your next visit.');
        }
      }
    } catch (loadError) {
      if (loadedVersionRef.current.loaded) {
        setIsUsingCachedData(true);
        setError('');
      } else {
        setError(
          navigator.onLine
            ? loadError instanceof Error ? loadError.message : 'Could not load the cemetery map.'
            : 'You are offline and no saved cemetery map is available on this device.',
        );
      }
      setIsLoading(false);
    }
  }, [applyMapData]);

  useEffect(() => () => {
    if (mapSwitchTimerRef.current !== null) window.clearTimeout(mapSwitchTimerRef.current);
  }, []);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    void refreshMaps();
    const timer = window.setInterval(() => {
      if (navigator.onLine) void refreshMaps();
    }, 15000);
    const handleFocus = () => {
      if (navigator.onLine) void refreshMaps();
    };
    const handleOnline = () => {
      setIsOnline(true);
      setIsUsingCachedData(true);
      cacheWriteNeededRef.current = true;
      void refreshMaps();
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [refreshMaps]);

  useEffect(() => {
    if (isLoading || sharedLocationHandledRef.current) return;
    sharedLocationHandledRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const mapId = params.get('map');
    const plotId = params.get('grave');
    const requestedLayerIndex = Number(params.get('layer') ?? 0);
    if (!mapId && !plotId) return;
    setIsOverviewOpen(false);

    const sharedMap = maps.find(map => map.id === mapId && isMapPublished(map));
    const sharedPlot = sharedMap?.plots.find(plot => plot.id === plotId);
    if (!sharedMap || !sharedPlot) {
      setSearchError('This shared grave location could not be found.');
      return;
    }

    setSelectedMapId(sharedMap.id);
    setSelectedPlotId(sharedPlot.id);
    setSelectedLayerIndex(
      Number.isInteger(requestedLayerIndex) &&
      requestedLayerIndex >= 0 &&
      requestedLayerIndex < getGraveLayerCount(sharedPlot)
        ? requestedLayerIndex
        : 0,
    );
    setSharedLocationPlotId(sharedPlot.id);
    setIsDetailsOpen(true);
  }, [isLoading, maps]);

  useEffect(() => {
    if (isSearchOpen) searchInputRef.current?.focus();
  }, [isSearchOpen]);

  useEffect(() => {
    if (!isMapPickerOpen) return;
    if (mapPickerCurrentRef.current) mapPickerCurrentRef.current.focus();
    else mapPickerCloseRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMapPickerOpen(false);
        mapPickerTriggerRef.current?.focus();
        return;
      }
      if (event.key === 'Tab') {
        const focusableElements = mapPickerDialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled])',
        );
        if (!focusableElements?.length) return;
        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];
        if (!firstElement || !lastElement) return;
        if (event.shiftKey && document.activeElement === firstElement) {
          event.preventDefault();
          lastElement.focus();
        } else if (!event.shiftKey && document.activeElement === lastElement) {
          event.preventDefault();
          firstElement.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMapPickerOpen]);

  useEffect(() => {
    if (!isMapFullscreen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsMapFullscreen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMapFullscreen]);

  const selectedMap = maps.find(map => map.id === selectedMapId) ?? null;
  const searchQuery = searchText.trim().toLocaleLowerCase().replace(/^grave\s*/i, '');
  const graveSuggestions = useMemo(() => {
    if (!selectedMap || !searchQuery) return [];
    return selectedMap.plots
      .map((plot, index) => ({
        plot,
        index,
        score: getGraveSearchMatchScore(plot, searchQuery),
      }))
      .filter(suggestion => Number.isFinite(suggestion.score))
      .sort((left, right) => left.score - right.score || left.index - right.index)
      .slice(0, 6)
      .map(suggestion => suggestion.plot);
  }, [searchQuery, selectedMap]);
  const shouldShowGraveSuggestions = isSearchOpen && Boolean(searchQuery) && !searchError;
  const currentActiveSuggestionIndex = Math.min(
    activeSuggestionIndex,
    Math.max(0, graveSuggestions.length - 1),
  );
  const isMapStale = !isOnline || isUsingCachedData;
  const freshnessMessage = isMapStale
    ? `${isOnline ? 'Saved map' : 'Offline'} | Information may be out of date${
        lastSyncedAt ? ` | Last synced ${new Date(lastSyncedAt).toLocaleString()}` : ''
      }${cacheWarning ? ` | ${cacheWarning}` : ''}`
    : cacheWarning;
  const selectedPlot = selectedMap?.plots.find(plot => plot.id === selectedPlotId) ?? null;
  const selectedLayerCount = selectedPlot ? getGraveLayerCount(selectedPlot) : 1;
  const activeLayerIndex = Math.min(selectedLayerIndex, selectedLayerCount - 1);
  const activeLayerPeople = selectedPlot
    ? selectedPlot.people.filter((person, index) =>
        (person.layerIndex ?? index) === activeLayerIndex,
      )
    : [];
  const activeLayerStatus = selectedPlot
    ? getGraveLayerStatus(selectedPlot, activeLayerIndex)
    : 'available';
  const plotStatusCounts = useMemo(() => {
    const counts: Record<GravePlotStatus, number> = {
      available: 0,
      occupied: 0,
      reserved: 0,
      maintenance: 0,
    };
    selectedMap?.plots.forEach(plot => {
      counts[plot.status] += 1;
    });
    return counts;
  }, [selectedMap]);
  const inquiryHref = useMemo(() => {
    if (!selectedMap || !selectedPlot) return '/inquiries';
    const graveLabel = /^\d+$/.test(selectedPlot.label.trim())
      ? `Grave ${getGraveLayerLabel(selectedPlot.label.trim(), activeLayerIndex)}`
      : getGraveLayerLabel(selectedPlot.label, activeLayerIndex);
    const params = new URLSearchParams({
      plot: `${selectedMap.name} · ${graveLabel}`,
      notes: `I would like to inquire about the availability of ${graveLabel} in ${selectedMap.name}.`,
    });
    return `/inquiries?${params.toString()}`;
  }, [activeLayerIndex, selectedMap, selectedPlot]);
  const visiblePlotIds = useMemo(() => new Set(
    (selectedMap?.plots ?? [])
      .filter(plot => statusFilter === 'all' || plot.status === statusFilter)
      .map(plot => plot.id),
  ), [selectedMap, statusFilter]);
  const mapOverviewFilterCounts = useMemo(() => {
    const ready = maps.filter(map => isMapPublished(map)).length;
    return {
      all: maps.length,
      ready,
      'coming-soon': maps.length - ready,
    };
  }, [maps]);
  const filteredOverviewMaps = useMemo(() => {
    const normalizedSearch = overviewSearchText.trim().toLocaleLowerCase();
    return maps.filter(map => {
      const matchesSearch = !normalizedSearch ||
        map.name.toLocaleLowerCase().includes(normalizedSearch);
      const matchesAvailability = overviewFilter === 'all' ||
        (overviewFilter === 'ready' && isMapPublished(map)) ||
        (overviewFilter === 'coming-soon' && !isMapPublished(map));
      return matchesSearch && matchesAvailability;
    });
  }, [maps, overviewFilter, overviewSearchText]);
  const selectMap = (map: PublicCemeteryMap) => {
    if (!isMapPublished(map)) return;
    if (map.id === selectedMapId && !isOverviewOpen) {
      setIsMapPickerOpen(false);
      setIsDetailsOpen(false);
      window.requestAnimationFrame(() => mapPickerTriggerRef.current?.focus());
      return;
    }
    setIsMapPickerOpen(false);
    setSwitchingMap(map);
    setIsSwitchingMap(true);
    if (mapSwitchTimerRef.current !== null) window.clearTimeout(mapSwitchTimerRef.current);
    mapSwitchTimerRef.current = window.setTimeout(() => {
      setIsOverviewOpen(false);
      setIsMapFullscreen(false);
      setSelectedMapId(map.id);
      setSelectedPlotId(getDefaultPlotId(map) || null);
      setSelectedLayerIndex(0);
      setStatusFilter('all');
      setSharedLocationPlotId(null);
      setShareFeedback(null);
      setSearchError('');
      setZoom(1);
      setIsDetailsOpen(false);
      setIsSwitchingMap(false);
      setSwitchingMap(null);
      mapSwitchTimerRef.current = null;
      mapPickerTriggerRef.current?.focus();
    }, 420);
  };

  const showMapOverview = () => {
    const pageUrl = new URL(window.location.href);
    ['map', 'grave', 'layer', 'locate'].forEach(param => {
      pageUrl.searchParams.delete(param);
    });
    window.history.replaceState(
      window.history.state,
      '',
      `${pageUrl.pathname}${pageUrl.search}${pageUrl.hash}`,
    );
    setIsOverviewOpen(true);
    setIsMapFullscreen(false);
    setIsDetailsOpen(false);
    setIsMapPickerOpen(false);
    setIsSearchOpen(false);
    setIsRouteGuideVisible(false);
    setSharedLocationPlotId(null);
    setSearchError('');
    setShareFeedback(null);
    window.requestAnimationFrame(() => mapOverviewHeadingRef.current?.focus());
  };

  const toggleMapFullscreen = () => {
    const nextIsFullscreen = !isMapFullscreen;
    setIsMapFullscreen(nextIsFullscreen);
    if (nextIsFullscreen) {
      setIsDetailsOpen(false);
      setIsMapPickerOpen(false);
      setIsSearchOpen(false);
      setSearchError('');
    }
  };

  const openWalkingDirections = () => {
    setIsDetailsOpen(false);
    setIsSearchOpen(false);
    setSearchError('');
    setIsRouteGuideVisible(true);
    window.requestAnimationFrame(() => {
      document.getElementById('public-walking-route-guide')?.focus();
    });
  };

  const selectGraveSuggestion = (plot: PublicGravePlot) => {
    const subgraveMatch = /^(.+)\.(\d+)$/.exec(searchQuery);
    const requestedLayerIndex = subgraveMatch &&
      subgraveMatch[1] === plot.label.toLocaleLowerCase()
      ? Number(subgraveMatch[2])
      : null;
    const matchedPersonIndex = plot.people.findIndex(person =>
      person.name.toLocaleLowerCase().includes(searchQuery),
    );
    const matchedPerson = matchedPersonIndex >= 0 ? plot.people[matchedPersonIndex] : undefined;
    setSelectedPlotId(plot.id);
    setStatusFilter('all');
    setSelectedLayerIndex(
      requestedLayerIndex !== null && requestedLayerIndex < getGraveLayerCount(plot)
        ? requestedLayerIndex
        : Math.max(0, matchedPerson?.layerIndex ?? matchedPersonIndex),
    );
    setSharedLocationPlotId(null);
    setShareFeedback(null);
    setIsDetailsOpen(true);
    setSearchError('');
    setIsSearchOpen(false);
  };

  const searchGraves = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!searchQuery) {
      setSearchError('Enter a grave number or resident name to search.');
      return;
    }

    const match = graveSuggestions[0];
    if (!match) {
      setSearchError('No graves match your search.');
      return;
    }
    selectGraveSuggestion(match);
  };

  const shareSelectedGrave = async () => {
    if (!selectedMap || !selectedPlot) return;

    const graveLabel = /^\d+$/.test(selectedPlot.label.trim())
      ? `Grave ${getGraveLayerLabel(selectedPlot.label.trim(), activeLayerIndex)}`
      : getGraveLayerLabel(selectedPlot.label, activeLayerIndex);
    const shareUrl = new URL(window.location.href);
    shareUrl.searchParams.delete('locate');
    shareUrl.searchParams.set('map', selectedMap.id);
    shareUrl.searchParams.set('grave', selectedPlot.id);
    shareUrl.searchParams.set('layer', String(activeLayerIndex));
    setShareFeedback(null);

    try {
      if (navigator.share) {
        await navigator.share({
          title: `${graveLabel} · ${selectedMap.name}`,
          text: `View this grave location on the ${selectedMap.name} map.`,
          url: shareUrl.toString(),
        });
        setShareFeedback({ type: 'success', message: 'Grave location shared.' });
        return;
      }

      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl.toString());
        setShareFeedback({ type: 'success', message: 'Grave location link copied.' });
        return;
      }

      setShareFeedback({
        type: 'error',
        message: 'Sharing is not available in this browser.',
      });
    } catch (shareError) {
      if (shareError instanceof Error && shareError.name === 'AbortError') return;
      setShareFeedback({
        type: 'error',
        message: 'Could not share the grave location. Please try again.',
      });
    }
  };

  const closeGraveDetails = () => {
    setIsDetailsOpen(false);
    window.requestAnimationFrame(() => searchTriggerRef.current?.focus());
  };

  const selectPlot = useCallback((plot: PublicGravePlot) => {
    setSelectedPlotId(plot.id);
    setSelectedLayerIndex(0);
    setSharedLocationPlotId(null);
    setShareFeedback(null);
    setIsSearchOpen(false);
    setSearchError('');
    setIsDetailsOpen(true);
  }, []);

  return (
    <main className={styles.page}>
      {isLoading ? (
        <div className={styles.statusMessage} role="status">Loading cemetery map…</div>
      ) : error ? (
        <div className={styles.statusMessage} role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void refreshMaps()}>Retry</button>
        </div>
      ) : isOverviewOpen ? (
        <section className={styles.mapOverview} aria-labelledby="map-overview-title">
          <header className={styles.mapOverviewHeader}>
            <div className={styles.mapOverviewIntro}>
              <span className={styles.panelEyebrow}>PUBLIC CEMETERY MAPS</span>
              <h1 ref={mapOverviewHeadingRef} id="map-overview-title" tabIndex={-1}>
                Find a location, with care.
              </h1>
              <p>
                Explore cemetery layouts, check plot availability, and find the right resting place.
              </p>
            </div>
            <div className={styles.mapOverviewSummary} aria-label={`${maps.length} cemetery maps`}>
              <span>MAPS</span>
              <strong>{maps.length}</strong>
              <small>{mapOverviewFilterCounts.ready} ready to explore</small>
            </div>
          </header>

          {maps.length > 0 ? (
            <>
              <div className={styles.mapOverviewSectionHeader}>
                <div>
                  <h2>Explore cemetery maps</h2>
                  <p>Select a layout to view its plots and grave details.</p>
                </div>
                <span>
                  {filteredOverviewMaps.length === maps.length
                    ? `${maps.length} ${maps.length === 1 ? 'cemetery map' : 'cemetery maps'}`
                    : `${filteredOverviewMaps.length} of ${maps.length} maps`}
                </span>
              </div>
              <div className={styles.mapOverviewToolbar}>
                <div className={styles.mapOverviewSearch}>
                  <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                    <circle cx="8.8" cy="8.8" r="5.8" />
                    <path d="m13.2 13.2 4 4" />
                  </svg>
                  <input
                    type="search"
                    value={overviewSearchText}
                    onChange={event => setOverviewSearchText(event.target.value)}
                    aria-label="Search cemetery maps by name"
                    placeholder="Search cemetery maps"
                  />
                  {overviewSearchText && (
                    <button
                      type="button"
                      aria-label="Clear map search"
                      onClick={() => setOverviewSearchText('')}
                    >
                      ×
                    </button>
                  )}
                </div>
                <div className={styles.mapOverviewFilters} role="group" aria-label="Filter maps by availability">
                  {mapOverviewFilters.map(filter => (
                    <button
                      key={filter.value}
                      type="button"
                      className={`${styles.mapOverviewFilter} ${overviewFilter === filter.value ? styles.mapOverviewFilterActive : ''}`}
                      aria-pressed={overviewFilter === filter.value}
                      onClick={() => setOverviewFilter(filter.value)}
                    >
                      <span>{filter.label}</span>
                      <small>{mapOverviewFilterCounts[filter.value]}</small>
                    </button>
                  ))}
                </div>
              </div>
              {filteredOverviewMaps.length > 0 ? (
                <div className={styles.mapOverviewGrid}>
                  {filteredOverviewMaps.map((map, index) => {
                  const isPublished = isMapPublished(map);
                  const occupiedPlotCount = map.occupiedPlotCount ??
                    map.plots.filter(plot => plot.status === 'occupied').length;
                  const availablePlotCount = map.plots.filter(plot => plot.status === 'available').length;
                  const isSelecting = switchingMap?.id === map.id;

                  return (
                    <button
                      key={map.id}
                      type="button"
                      className={`${styles.mapOverviewCard} ${isSelecting ? styles.mapOverviewCardSelecting : ''} ${!isPublished ? styles.mapOverviewCardUnavailable : ''}`}
                      style={{ animationDelay: `${Math.min(index, 7) * 65}ms` }}
                      disabled={!isPublished}
                      aria-busy={isSelecting}
                      aria-label={`${map.name}, ${isPublished ? 'ready to explore' : 'available soon'}`}
                      onClick={() => selectMap(map)}
                    >
                      <span className={styles.mapOverviewPreview}>
                        <CemeteryMapThumbnail map={map} />
                        <span className={styles.mapOverviewPreviewLabel}>CEMETERY LAYOUT</span>
                        {isPublished ? (
                          <span className={styles.mapOverviewAvailability}>READY TO EXPLORE</span>
                        ) : (
                          <span className={styles.mapOverviewUnavailableOverlay} aria-hidden="true">
                            <span className={styles.mapOverviewUnavailableIcon}>
                              <svg viewBox="0 0 24 24" fill="none">
                                <circle cx="12" cy="12" r="9" />
                                <path d="M12 6.5V12l4 2.5" />
                                <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
                              </svg>
                            </span>
                            <strong>AVAILABLE SOON</strong>
                            <small>This map is being prepared</small>
                          </span>
                        )}
                      </span>
                      <span className={styles.mapOverviewCardContent}>
                        <span className={styles.mapOverviewCardEyebrow}>
                          MAP {String(index + 1).padStart(2, '0')}
                        </span>
                        <strong className={styles.mapOverviewCardTitle}>{map.name}</strong>
                        <span className={styles.mapOverviewCardStats}>
                          <span>{map.plots.length.toLocaleString()} plots</span>
                          <span>{occupiedPlotCount.toLocaleString()} occupied</span>
                          <span>{availablePlotCount.toLocaleString()} available</span>
                        </span>
                        <span className={styles.mapOverviewCardAction}>
                          {isPublished ? 'Explore map' : (
                            <span className={styles.mapOverviewComingSoonAction}>
                              <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
                                <circle cx="8" cy="8" r="6" />
                                <path d="M8 4.5V8l2.2 1.4" />
                              </svg>
                              Map in preparation
                            </span>
                          )}
                          {isPublished && (
                            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                              <path d="M3.5 10h13m-5-5 5 5-5 5" />
                            </svg>
                          )}
                          {!isPublished && (
                            <span className={styles.mapOverviewComingSoonTag}>SOON</span>
                          )}
                        </span>
                      </span>
                    </button>
                    );
                  })}
                  </div>
                ) : (
                  <div className={styles.mapOverviewFilteredEmpty} role="status">
                    <span className={styles.mapOverviewFilteredEmptyIcon} aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none">
                        <circle cx="10.5" cy="10.5" r="6.5" />
                        <path d="m15.5 15.5 5 5" />
                      </svg>
                    </span>
                    <div>
                      <strong>No matching maps</strong>
                      <p>Try a different name or availability filter.</p>
                    </div>
                    <button
                      type="button"
                      className={styles.mapOverviewClearFilters}
                      onClick={() => {
                        setOverviewSearchText('');
                        setOverviewFilter('all');
                      }}
                    >
                      Clear filters
                    </button>
                  </div>
                )}
            </>
          ) : (
            <div className={styles.mapOverviewEmpty}>
              <span className={styles.mapOverviewEmptyIcon} aria-hidden="true">
                <svg viewBox="0 0 32 32" fill="none">
                  <path d="m4 8 8-3 8 3 8-3v19l-8 3-8-3-8 3V8Z" />
                  <path d="M12 5v19m8-16v19" />
                  <circle cx="16" cy="14" r="2.5" />
                </svg>
              </span>
              <h2>No cemetery maps yet</h2>
              <p>Public maps will appear here when they are ready to explore.</p>
            </div>
          )}
        </section>
      ) : selectedMap ? (
        <div className={`${styles.workspace} ${!isDetailsOpen ? styles.detailsClosedWorkspace : ''}`}>
          <section
            className={`${styles.mapPanel} ${isMapFullscreen ? styles.fullscreenMapPanel : ''}`}
            aria-label={`${selectedMap.name} map`}
          >
            <header className={styles.panelHeader}>
              <div className={styles.panelHeading}>
                <span className={styles.panelEyebrow}>MAP VIEW</span>
                <h1>{selectedMap.name}</h1>
                <p>Search a grave, then explore the floorplan.</p>
              </div>
              <div className={styles.mapHeaderActions}>
                <button
                  type="button"
                  className={styles.fullscreenButton}
                  onClick={toggleMapFullscreen}
                  aria-label={isMapFullscreen ? 'Exit full screen map' : 'View map full screen'}
                  aria-pressed={isMapFullscreen}
                  title={isMapFullscreen ? 'Exit full screen map' : 'View map full screen'}
                >
                  <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                    {isMapFullscreen ? (
                      <path d="M7 3v4H3m14 0h-4V3M3 13h4v4m10-4h-4v4" />
                    ) : (
                      <path d="M3 7V3h4m10 4V3h-4M3 13v4h4m10-4v4h-4" />
                    )}
                  </svg>
                </button>
                <button
                  ref={mapPickerTriggerRef}
                  type="button"
                  className={styles.selectMapButton}
                  onClick={showMapOverview}
                  aria-label="Choose a cemetery map"
                  title="Choose a cemetery map"
                >
                  <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                    <path d="m2.5 5 5-2 5 2 5-2v12l-5 2-5-2-5 2V5Z" />
                    <path d="M7.5 3v12m5-10v12" />
                  </svg>
                  SELECT MAP
                </button>
              </div>
            </header>

            <div
              className={styles.mapBody}
              style={{
                aspectRatio: isMapFullscreen
                  ? 'auto'
                  : `${Math.max(MAP_WIDTH, selectedMap.ground?.width ?? MAP_WIDTH)} / ${Math.max(MAP_HEIGHT, selectedMap.ground?.height ?? MAP_HEIGHT)}`,
              }}
            >
              <Map2DView
                map={selectedMap}
                selectedPlotId={selectedPlotId}
                visiblePlotIds={visiblePlotIds}
                focusPlotId={sharedLocationPlotId}
                isRouteGuideVisible={isRouteGuideVisible && !isDetailsOpen && !isMapPickerOpen && !isSearchOpen}
                showSectionGridToggle={!isDetailsOpen && !isMapPickerOpen}
                zoom={zoom}
                onZoomChange={setZoom}
                onSelectPlot={selectPlot}
                onCloseRouteGuide={() => setIsRouteGuideVisible(false)}
              />
              {!isDetailsOpen && !isMapPickerOpen && (
                <div
                  className={styles.mapSearchOverlay}
                  data-map-control="true"
                  onPointerDown={event => event.stopPropagation()}
                >
                  <form
                    ref={searchFormRef}
                    className={`${styles.mapSearch} ${isSearchOpen ? styles.mapSearchOpen : ''}`}
                    onSubmit={searchGraves}
                    onKeyDown={event => {
                      if (event.key === 'Escape') {
                        setIsSearchOpen(false);
                        setSearchError('');
                        return;
                      }
                      if (event.target !== searchInputRef.current) return;
                      if (event.key === 'ArrowDown' && graveSuggestions.length > 0) {
                        event.preventDefault();
                        setActiveSuggestionIndex(index => (index + 1) % graveSuggestions.length);
                      } else if (event.key === 'ArrowUp' && graveSuggestions.length > 0) {
                        event.preventDefault();
                        setActiveSuggestionIndex(index =>
                          (index - 1 + graveSuggestions.length) % graveSuggestions.length,
                        );
                      } else if (event.key === 'Enter' && graveSuggestions.length > 0) {
                        const activeSuggestion =
                          graveSuggestions[currentActiveSuggestionIndex] ?? graveSuggestions[0];
                        if (activeSuggestion) {
                          event.preventDefault();
                          selectGraveSuggestion(activeSuggestion);
                        }
                      }
                    }}
                    role="search"
                  >
                    {isSearchOpen && (
                      <input
                        ref={searchInputRef}
                        type="search"
                        value={searchText}
                        role="combobox"
                        aria-autocomplete="list"
                        aria-expanded={shouldShowGraveSuggestions && graveSuggestions.length > 0}
                        aria-controls={
                          shouldShowGraveSuggestions && graveSuggestions.length > 0
                            ? searchSuggestionsId
                            : undefined
                        }
                        aria-activedescendant={
                          shouldShowGraveSuggestions && graveSuggestions.length > 0
                            ? `${searchSuggestionsId}-option-${currentActiveSuggestionIndex}`
                            : undefined
                        }
                        onChange={event => {
                          setSearchText(event.target.value);
                          setSearchError('');
                          setActiveSuggestionIndex(0);
                        }}
                        placeholder="Search grave number or name"
                        aria-label="Search grave number or name"
                      />
                    )}
                    {isSearchOpen && searchText && (
                      <button
                        type="button"
                        className={styles.clearSearch}
                        onClick={() => {
                          setSearchText('');
                          setSearchError('');
                          setActiveSuggestionIndex(0);
                          searchInputRef.current?.focus();
                        }}
                        aria-label="Clear search"
                      >
                        ×
                      </button>
                    )}
                    <button
                      ref={searchTriggerRef}
                      type="button"
                      className={styles.findButton}
                      onClick={() => {
                        if (isSearchOpen && searchText.trim()) {
                          searchFormRef.current?.requestSubmit();
                          return;
                        }
                        if (!isSearchOpen) setIsRouteGuideVisible(false);
                        setIsSearchOpen(open => !open);
                        setSearchError('');
                      }}
                      aria-label={
                        isSearchOpen
                          ? searchText.trim() ? 'Search graves' : 'Close grave search'
                          : 'Open grave search'
                      }
                      aria-expanded={isSearchOpen}
                      title={
                        isSearchOpen
                          ? searchText.trim() ? 'Search graves' : 'Close grave search'
                          : 'Search graves'
                      }
                    >
                      <svg className={styles.searchIcon} aria-hidden="true" viewBox="0 0 20 20" fill="none">
                        <circle cx="8.75" cy="8.75" r="5.75" />
                        <path d="m13 13 4 4" />
                      </svg>
                    </button>
                    {shouldShowGraveSuggestions && (
                      graveSuggestions.length > 0 ? (
                        <div
                          id={searchSuggestionsId}
                          className={styles.graveSearchSuggestions}
                          role="listbox"
                          aria-label="Matching graves"
                        >
                          {graveSuggestions.map((plot, index) => {
                            const matchingPeople = plot.people.filter(person =>
                              person.name.toLocaleLowerCase().includes(searchQuery),
                            );
                            const displayedPeople = (matchingPeople.length > 0
                              ? matchingPeople
                              : plot.people
                            ).map(person => person.name).filter(Boolean);
                            return (
                              <button
                                key={plot.id}
                                id={`${searchSuggestionsId}-option-${index}`}
                                type="button"
                                role="option"
                                tabIndex={-1}
                                aria-selected={index === currentActiveSuggestionIndex}
                                className={styles.graveSearchSuggestion}
                                onClick={() => selectGraveSuggestion(plot)}
                              >
                                <span className={styles.graveSearchSuggestionLabel}>
                                  {plot.label || 'Unlabeled grave'}
                                </span>
                                <span className={styles.graveSearchSuggestionName}>
                                  {displayedPeople.join(', ') || 'No resident name recorded'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className={styles.graveSearchNoResults} role="status">
                            No matching graves found.
                        </div>
                      )
                    )}
                  </form>
                  {searchError && <p className={styles.mapSearchError} role="status">{searchError}</p>}
                </div>
              )}
              {!isDetailsOpen && !isMapPickerOpen && (
                <button
                  type="button"
                  className={styles.routeToggleButton}
                  data-map-control="true"
                  aria-label={isRouteGuideVisible ? 'Hide walking guide' : 'Show walking guide'}
                  aria-pressed={isRouteGuideVisible}
                  title={isRouteGuideVisible ? 'Hide walking guide' : 'Show walking guide'}
                  onPointerDown={event => event.stopPropagation()}
                  onClick={() => {
                    setIsSearchOpen(false);
                    setIsRouteGuideVisible(visible => !visible);
                  }}
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
                    <path d="m1.5 22.5 4.2-13h8.1l4.2 13h-16.5Z" fill="currentColor" stroke="none" />
                    <path d="m8.1 11.2-.5 1.6m-.7 2.1-.5 1.6m-.7 2.1-.4 1.2m5.9-8.6.1 1.7m.1 2.1.1 1.7m.1 2.1.1 1.2" stroke="#17130a" strokeLinecap="round" strokeWidth="1.2" />
                    <path d="M16 1.2a5.2 5.2 0 0 0-5.2 5.2c0 3.8 5.2 9.2 5.2 9.2s5.2-5.4 5.2-9.2A5.2 5.2 0 0 0 16 1.2Z" fill="currentColor" stroke="#17130a" strokeWidth="1.2" />
                    <circle cx="16" cy="6.4" r="2.4" fill="#17130a" stroke="none" />
                    <circle cx="16" cy="6.4" r="1.2" fill="currentColor" stroke="none" />
                  </svg>
                </button>
              )}

            </div>

            <footer className={styles.mapFooter}>
              <div className={styles.mapStatusFilters} role="group" aria-label="Highlight graves by status">
                {plotStatusFilters.map(filter => {
                  const count = filter.value === 'all'
                    ? selectedMap.plots.length
                    : plotStatusCounts[filter.value];
                  return (
                    <button
                      key={filter.value}
                      type="button"
                      className={`${styles.statusFilterChip} ${statusFilter === filter.value ? styles.statusFilterActive : ''}`}
                      aria-pressed={statusFilter === filter.value}
                      aria-label={`Highlight ${filter.value === 'all' ? 'all' : filter.label.toLocaleLowerCase()} graves, ${count} total`}
                      title={`Highlight ${filter.value === 'all' ? 'all' : filter.label.toLocaleLowerCase()} graves`}
                      onClick={() => setStatusFilter(filter.value)}
                    >
                      <i className={styles.statusFilterDot} data-status={filter.value} aria-hidden="true" />
                      <span>{filter.label}</span>
                      <span className={styles.statusFilterCount}>{count}</span>
                    </button>
                  );
                })}
              </div>
              <span className={styles.mapFooterSelected}>
                <i className={styles.selectedLegendDot} /> Selected location
              </span>
              {freshnessMessage && (
                <span className={styles.mapFreshnessNotice} role="status">
                  {freshnessMessage}
                </span>
              )}
            </footer>
          </section>

          {isDetailsOpen && (
            <div
              className={`${styles.mobileDetailsBackdrop} ${isMapFullscreen ? styles.fullscreenDetailsBackdrop : ''}`}
              aria-hidden="true"
              onClick={closeGraveDetails}
            />
          )}
          <aside
            className={`${styles.plotPanel} ${!isDetailsOpen ? styles.detailsClosed : ''} ${
              isDetailsOpen ? styles.mobileDetailsOpen : styles.mobileDetailsClosed
            } ${isMapFullscreen && isDetailsOpen ? styles.fullscreenDetailsPanel : ''}`}
            aria-labelledby="grave-details-heading"
            onKeyDown={event => {
              if (event.key === 'Escape') closeGraveDetails();
            }}
          >
            <button
              type="button"
              className={styles.closeDetailsButton}
              onClick={closeGraveDetails}
              aria-label="Hide grave details"
              title="Hide grave details"
            >
              ×
            </button>
            <h2 className={styles.detailsPanelHeading} id="grave-details-heading">
              <span>GRAVE DETAILS</span>
              <strong aria-live="polite">
                {selectedPlot
                  ? /^\d+$/.test(selectedPlot.label.trim())
                    ? `Grave ${getGraveLayerLabel(selectedPlot.label.trim(), activeLayerIndex)}`
                    : getGraveLayerLabel(selectedPlot.label, activeLayerIndex)
                  : 'Choose a grave'}
              </strong>
            </h2>
            {selectedPlot && (
              <div className={styles.shareGraveActions}>
                <button
                  type="button"
                  className={styles.shareGraveButton}
                  onClick={() => void shareSelectedGrave()}
                  aria-label={`Share location for ${
                    /^\d+$/.test(selectedPlot.label.trim())
                      ? `Grave ${getGraveLayerLabel(selectedPlot.label.trim(), activeLayerIndex)}`
                      : getGraveLayerLabel(selectedPlot.label, activeLayerIndex)
                  }`}
                >
                  <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                    <circle cx="15" cy="4" r="2.25" />
                    <circle cx="5" cy="10" r="2.25" />
                    <circle cx="15" cy="16" r="2.25" />
                    <path d="m7 9 5.8-4M7 11l5.8 4" />
                  </svg>
                  Share location
                </button>
                <button
                  type="button"
                  className={styles.walkingDirectionsButton}
                  onClick={openWalkingDirections}
                  aria-label="Open walking directions to selected grave"
                >
                  <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                    <circle cx="4" cy="16" r="1.5" />
                    <circle cx="16" cy="4" r="1.5" />
                    <path d="m5.5 15 3.8-4 3.3 1.8L14.5 5.5" />
                  </svg>
                  Walking directions
                </button>
                {shareFeedback && (
                  <p
                    className={`${styles.shareGraveFeedback} ${shareFeedback.type === 'error' ? styles.shareGraveFeedbackError : ''}`}
                    role={shareFeedback.type === 'error' ? 'alert' : 'status'}
                  >
                    {shareFeedback.message}
                  </p>
                )}
              </div>
            )}
            {selectedPlot ? (
              <>
                <div className={styles.peopleList}>
                  {activeLayerPeople.length > 0 ? (
                    activeLayerPeople.map((resident, residentIndex) => (
                    <article className={mapStyles.personCard} key={resident.id}>
                      {residentIndex === 0 ? (
                        <button
                          type="button"
                          className={mapStyles.personPhotoButton}
                          onClick={event => {
                            const image = event.currentTarget.querySelector<HTMLImageElement>('img');
                            setPhotoPreview({
                              src: resident.photoDataUrl || '/grave-default.jpg',
                              alt: resident.name
                                ? `Memorial image for ${resident.name}`
                                : 'Memorial image',
                              width: image?.naturalWidth || 612,
                              height: image?.naturalHeight || 408,
                            });
                          }}
                          aria-label={`View memorial image for ${resident.name || 'resident'}`}
                        >
                          <Image
                            className={`${mapStyles.personPhoto} ${resident.photoDataUrl ? '' : mapStyles.defaultPersonPhoto}`}
                            src={resident.photoDataUrl || '/grave-default.jpg'}
                            alt={resident.name
                              ? `Memorial image for ${resident.name}`
                              : 'Memorial image'}
                            fill
                            sizes="(max-width: 800px) 90vw, 28vw"
                            unoptimized
                            loading={activeLayerIndex === 0 ? 'eager' : 'lazy'}
                          />
                          <span className={mapStyles.personPhotoLabel}>
                            {resident.photoDataUrl ? 'Shared grave image' : 'Memorial image'}
                          </span>
                          <span className={mapStyles.photoViewHint}>View photo</span>
                        </button>
                      ) : null}
                      <div className={mapStyles.personInfo}>
                        <div className={mapStyles.personDataHeading}>
                          <span className={mapStyles.personGraveLabel}>
                            {activeLayerPeople.length > 1
                              ? `PERSON ${residentIndex + 1} · ${getGraveLayerLabel(selectedPlot.label, activeLayerIndex)}`
                              : getGraveLayerLabel(selectedPlot.label, activeLayerIndex)}
                          </span>
                          <span className={mapStyles.memorialFixedText}>IN LOVING MEMORY OF</span>
                          <strong className={mapStyles.memorialPersonName}>
                            {resident.name || 'Name not entered'}
                          </strong>
                        </div>
                        <div className={mapStyles.personData}>
                          <span>
                            <small>Born</small>
                            <strong>{formatPersonDate(resident.birthDate)}</strong>
                          </span>
                          <span>
                            <small>Died</small>
                            <strong>{formatPersonDate(resident.deathDate)}</strong>
                          </span>
                        </div>
                        {resident.memorialText?.trim() && (
                          <div className={mapStyles.memorialHeading}>
                            <p className={mapStyles.memorialText}>
                              {resident.memorialText.trim()}
                            </p>
                          </div>
                        )}
                      </div>
                    </article>
                    ))
                  ) : (
                    <section
                      className={styles.availabilityCard}
                      data-status={activeLayerStatus}
                      aria-label={`Grave ${getGraveLayerLabel(selectedPlot.label, activeLayerIndex)} status`}
                    >
                      <button
                        type="button"
                        className={styles.availabilityPhoto}
                        aria-label="View full-size cemetery image"
                        onClick={event => {
                          const image = event.currentTarget.querySelector<HTMLImageElement>('img');
                          setPhotoPreview({
                            src: '/grave-default.jpg',
                            alt: 'Illustrated cemetery grounds with grave markers',
                            width: image?.naturalWidth || 612,
                            height: image?.naturalHeight || 408,
                          });
                        }}
                      >
                        <Image
                          src="/grave-default.jpg"
                          alt="Illustrated cemetery grounds with grave markers"
                          fill
                          sizes="(max-width: 800px) 90vw, 28vw"
                        />
                        <span className={styles.availabilityPhotoCaption}>CEMETERY GROUNDS</span>
                      </button>
                      <div className={styles.availabilityBody}>
                        <div className={styles.availabilityHeader}>
                          <span className={styles.availabilityIcon} aria-hidden="true">
                            {activeLayerStatus === 'available'
                              ? '✓'
                              : activeLayerStatus === 'reserved'
                                ? '!'
                                : '—'}
                          </span>
                          <div>
                            <span className={styles.availabilityEyebrow}>
                              {activeLayerStatus === 'available'
                                ? 'AVAILABLE'
                                : activeLayerStatus === 'reserved'
                                  ? 'RESERVED'
                                  : 'TEMPORARILY UNAVAILABLE'}
                            </span>
                            <h2>
                              {activeLayerStatus === 'available'
                                ? `Grave ${getGraveLayerLabel(selectedPlot.label, activeLayerIndex)} is available`
                                : activeLayerStatus === 'reserved'
                                  ? `Grave ${getGraveLayerLabel(selectedPlot.label, activeLayerIndex)} is reserved`
                                  : `Grave ${getGraveLayerLabel(selectedPlot.label, activeLayerIndex)} is under maintenance`}
                            </h2>
                          </div>
                        </div>
                        <p className={styles.availabilityDescription}>
                          {activeLayerStatus === 'available'
                            ? 'No resident is currently recorded here. Contact the cemetery office to ask about availability and next steps.'
                            : activeLayerStatus === 'reserved'
                              ? 'No resident is currently recorded here, but this grave is reserved. Contact the cemetery office to confirm its status.'
                              : 'No resident is currently recorded here, and this grave is marked for maintenance.'}
                        </p>
                        <Link
                          href={inquiryHref}
                          className={styles.inquireGraveButton}
                          aria-label={`Inquire about Grave ${getGraveLayerLabel(selectedPlot.label, activeLayerIndex)} in ${selectedMap?.name ?? 'the cemetery'}`}
                        >
                          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                            <path d="M3 4.5h14v9H9l-4.5 3v-3H3v-9Z" />
                            <path d="M6.5 8h7M6.5 10.5h4" />
                          </svg>
                          Inquire about this grave
                        </Link>
                        <p className={styles.availabilityFootnote}>
                          The inquiry form will include this map and grave number.
                        </p>
                      </div>
                    </section>
                  )}
                  {selectedLayerCount > 1 && (
                    <nav className={styles.personPagination} aria-label="Grave resident details">
                      <button
                        type="button"
                        onClick={() => setSelectedLayerIndex(Math.max(0, activeLayerIndex - 1))}
                        disabled={activeLayerIndex === 0}
                        aria-label="Previous grave layer"
                      >
                        ‹
                      </button>
                      <span aria-live="polite">
                        Grave {getGraveLayerLabel(selectedPlot.label, activeLayerIndex)} · {activeLayerIndex + 1} of {selectedLayerCount}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedLayerIndex(Math.min(selectedLayerCount - 1, activeLayerIndex + 1))}
                        disabled={activeLayerIndex >= selectedLayerCount - 1}
                        aria-label="Next grave layer"
                      >
                        ›
                      </button>
                    </nav>
                  )}
                </div>
              </>
            ) : (
              <p className={styles.emptyPeople}>Select a grave on the map or search by grave number or resident name.</p>
            )}
            <div className={styles.panelConnection}>
              <i className={isMapStale ? styles.panelConnectionOfflineDot : undefined} />
              {isMapStale
                ? freshnessMessage
                : updatedAt
                  ? `Connected · updated ${new Date(updatedAt).toLocaleString()}`
                  : 'Connected to admin map'}
            </div>
          </aside>
        </div>
      ) : (
        <div className={styles.statusMessage}>
          <span>
            {maps.length
              ? 'Cemetery maps are being prepared. Please check back soon.'
              : 'No cemetery map has been saved by an administrator yet.'}
          </span>
          {maps.length > 0 && (
            <button
              ref={mapPickerTriggerRef}
              type="button"
              onClick={() => setIsMapPickerOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={isMapPickerOpen}
            >
              Select a map
            </button>
          )}
        </div>
      )}
      {isMapPickerOpen && (
        <div
          className={styles.mapPickerBackdrop}
          role="presentation"
          onMouseDown={event => {
            if (event.target === event.currentTarget) {
              setIsMapPickerOpen(false);
              mapPickerTriggerRef.current?.focus();
            }
          }}
        >
          <section
            ref={mapPickerDialogRef}
            className={styles.mapPickerDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="map-picker-title"
          >
            <header className={styles.mapPickerDialogHeader}>
              <div>
                <span className={styles.panelEyebrow}>CEMETERY MAPS</span>
                <h2 id="map-picker-title">Select a map</h2>
              </div>
              <button
                ref={mapPickerCloseRef}
                type="button"
                className={styles.mapPickerClose}
                onClick={() => {
                  setIsMapPickerOpen(false);
                  mapPickerTriggerRef.current?.focus();
                }}
                aria-label="Close map selection"
              >
                ×
              </button>
            </header>
            <div className={styles.mapPickerList}>
              {maps.map((map, index) => {
                const occupiedPlotCount = map.occupiedPlotCount ??
                  map.plots.filter(plot => plot.status === 'occupied').length;
                const isCurrentMap = map.id === selectedMapId;
                const isPublished = isMapPublished(map);

                return (
                  <button
                    key={map.id}
                    ref={isCurrentMap && isPublished ? mapPickerCurrentRef : null}
                    type="button"
                    className={`${styles.mapPickerOption} ${isCurrentMap ? styles.mapPickerOptionSelected : ''} ${!isPublished ? styles.mapPickerOptionUnavailable : ''}`}
                    style={{ animationDelay: `${Math.min(index, 7) * 45}ms` }}
                    aria-pressed={isCurrentMap}
                    aria-disabled={!isPublished}
                    disabled={!isPublished}
                    onClick={() => selectMap(map)}
                  >
                    <span className={styles.mapPickerPreview} aria-hidden="true">
                      <CemeteryMapThumbnail map={map} />
                    </span>
                    <span className={styles.mapPickerDetails}>
                      <span className={styles.mapPickerName}>{map.name}</span>
                      <small>
                        {map.plots.length} {map.plots.length === 1 ? 'plot' : 'plots'}
                        <span aria-hidden="true"> · </span>
                        {occupiedPlotCount} occupied
                      </small>
                    </span>
                    <span className={styles.mapPickerState}>
                      {isCurrentMap ? (
                        <span>CURRENT MAP</span>
                      ) : !isPublished ? (
                        <span className={styles.mapPickerUnavailableLabel}>AVAILABLE SOON</span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}
      {isSwitchingMap && (
        <div
          className={styles.mapSwitchLoader}
          role="status"
          aria-live="polite"
          aria-label={switchingMap ? `Opening ${switchingMap.name}` : 'Loading selected cemetery map'}
        >
          <div className={styles.mapSwitchLoaderCard}>
            <span className={styles.mapSwitchPreview} aria-hidden="true">
              {switchingMap && <CemeteryMapThumbnail map={switchingMap} />}
              <small>MAP</small>
            </span>
            <div className={styles.mapSwitchLoaderCopy}>
              <span className={styles.mapSwitchLoaderEyebrow}>OPENING CEMETERY MAP</span>
              <strong>{switchingMap?.name ?? 'Loading cemetery map'}</strong>
              <span>Preparing the selected layout…</span>
              <span className={styles.mapSwitchProgress} aria-hidden="true"><i /></span>
            </div>
            <span className={styles.mapSwitchSpinner} aria-hidden="true" />
          </div>
        </div>
      )}
      {photoPreview && (
        <div className={styles.photoPreviewBackdrop} role="presentation" onClick={() => setPhotoPreview(null)}>
          <div className={styles.photoPreviewImage} onClick={event => event.stopPropagation()}>
            <Image
              src={photoPreview.src}
              alt={photoPreview.alt}
              width={photoPreview.width}
              height={photoPreview.height}
              sizes="92vw"
              unoptimized
              style={{
                width: 'auto',
                height: 'auto',
                objectFit: 'contain',
              }}
            />
            <button
              type="button"
              className={styles.photoPreviewClose}
              aria-label="Close image preview"
              onClick={() => setPhotoPreview(null)}
            >
              <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="m5 5 10 10M15 5 5 15" />
              </svg>
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
