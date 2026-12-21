'use client';

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useDebouncedValue } from '../../../../lib/use-debounced-value';

const CemeteryVectorMap = dynamic(() => import('./CemeteryVectorMap'), {
  ssr: false,
  loading: () => (
    <div
      style={{
        minHeight: '520px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'var(--text-secondary)',
        fontSize: '0.9rem',
        background: 'var(--bg-surface)',
        borderRadius: '14px',
        border: '1px solid var(--border-color)',
      }}
    >
      Loading interactive cemetery map…
    </div>
  ),
});
import { LOWER_CEMETERY_MARKER_POSITIONS } from './lowerCemeteryMarkerPositions';
import { getDefaultPlotPosition, isDefaultBluePlot, MAP_HEIGHT, MAP_WIDTH } from './mapGeometry';
import {
  CEMETERY_LANDMARK_TYPE_LABELS,
  CEMETERY_SECTION_GRID_CELL_HEIGHT,
  CEMETERY_SECTION_GRID_CELL_WIDTH,
  getDefaultCemeteryRoads,
  getGraveLayerCount,
  getGraveLayerLabel,
  getGraveLayerPerson,
  getGraveLayerStatus,
  isCemeteryMaps,
  KEEP_EXISTING_PHOTO_SENTINEL,
  normalizeLegacyCemeteryLandmarks,
  type CemeteryLandmark,
  type CemeteryLandmarkType,
  type CemeteryMap,
  type CemeteryRoad,
  type CemeterySection,
  type GravePerson,
  type GravePlot,
  type GravePlotStatus,
} from '../../../../lib/cemetery-map';
import type { PlotPosition } from './mapGeometry';
import {
  HistoryClockIcon,
  MapPlotsGridIcon,
  MapPlusIcon,
  PlotAvailableIcon,
  PlotOccupiedIcon,
} from '../../../../components/AdminIcons';
import styles from './page.module.css';

const STORAGE_KEY = 'cemeteryAdminMaps';
const LOWER_CEMETERY_ID = 'lower-cemetery';
const MAX_MAP_UNDO_STEPS = 100;
const DEFAULT_GRAVE_IMAGE = '/grave-default.jpg';
const DEFAULT_MAP_GROUND_HEIGHT = 1244;

interface MapLayoutSnapshot {
  mapId: string;
  plots: GravePlot[];
  roads?: CemeteryRoad[];
  landmarks?: CemeteryLandmark[];
  sections?: CemeterySection[];
  sectionGridCellWidth?: number;
  sectionGridCellHeight?: number;
  ground?: CemeteryMap['ground'];
}

function createMapLayoutSnapshot(map: CemeteryMap): MapLayoutSnapshot {
  return {
    mapId: map.id,
    plots: map.plots,
    roads: map.roads,
    landmarks: map.landmarks,
    sections: map.sections,
    sectionGridCellWidth: map.sectionGridCellWidth,
    sectionGridCellHeight: map.sectionGridCellHeight,
    ground: map.ground,
  };
}

function areMapLayoutsEqual(left: CemeteryMap, right: CemeteryMap): boolean {
  return (
    left.plots.length === right.plots.length &&
    left.plots.every((plot, index) => {
      const nextPlot = right.plots[index];
      if (
        !nextPlot ||
        plot.id !== nextPlot.id ||
        plot.label !== nextPlot.label ||
        plot.referenceBlue !== nextPlot.referenceBlue ||
        plot.layerCount !== nextPlot.layerCount ||
        JSON.stringify(plot.layerStatuses) !== JSON.stringify(nextPlot.layerStatuses)
      ) return false;
      if (plot.position === nextPlot.position) return true;
      return Boolean(
        plot.position &&
        nextPlot.position &&
        plot.position.x === nextPlot.position.x &&
        plot.position.y === nextPlot.position.y &&
        plot.position.width === nextPlot.position.width &&
        plot.position.height === nextPlot.position.height,
      );
    }) &&
    JSON.stringify(left.roads) === JSON.stringify(right.roads) &&
    JSON.stringify(left.landmarks) === JSON.stringify(right.landmarks) &&
    JSON.stringify(left.sections) === JSON.stringify(right.sections) &&
    left.sectionGridCellWidth === right.sectionGridCellWidth &&
    left.sectionGridCellHeight === right.sectionGridCellHeight &&
    JSON.stringify(left.ground) === JSON.stringify(right.ground)
  );
}

function applyMapLayoutSnapshot(map: CemeteryMap, snapshot: MapLayoutSnapshot): CemeteryMap {
  const savedPlotIds = new Set(snapshot.plots.map(plot => plot.id));
  const currentPlots = new Map(map.plots.map(plot => [plot.id, plot]));
  const plots = snapshot.plots.map(savedPlot => {
    const currentPlot = currentPlots.get(savedPlot.id);
    return currentPlot
      ? {
        ...currentPlot,
        label: savedPlot.label,
        position: savedPlot.position,
        referenceBlue: savedPlot.referenceBlue,
        layerCount: savedPlot.layerCount,
        layerStatuses: savedPlot.layerStatuses,
      }
      : savedPlot;
  });
  const plotsWithResidentsAddedAfterSnapshot = map.plots.filter(
    plot => !savedPlotIds.has(plot.id) && plot.people.length > 0,
  );

  return {
    ...map,
    plots: [...plots, ...plotsWithResidentsAddedAfterSnapshot],
    roads: snapshot.roads,
    landmarks: snapshot.landmarks,
    sections: snapshot.sections,
    sectionGridCellWidth: snapshot.sectionGridCellWidth,
    sectionGridCellHeight: snapshot.sectionGridCellHeight,
    ground: snapshot.ground,
  };
}

const LOWER_CEMETERY: CemeteryMap = {
  id: LOWER_CEMETERY_ID,
  name: 'Lower Cemetery',
  publicationStatus: 'published',
  roads: getDefaultCemeteryRoads(),
  sectionGridCellWidth: CEMETERY_SECTION_GRID_CELL_WIDTH,
  sectionGridCellHeight: CEMETERY_SECTION_GRID_CELL_HEIGHT,
  plots: Array.from({ length: LOWER_CEMETERY_MARKER_POSITIONS.length }, (_, index) => {
    const label = String(index + 1).padStart(3, '0');
    return {
      id: label,
      label,
      name: '',
      restingCount: null,
      status: 'available',
      referenceBlue: isDefaultBluePlot(index, true),
      people: [],
    };
  }),
};

const DEFAULT_MAPS: CemeteryMap[] = [LOWER_CEMETERY];
const PLOT_STATUS_LABELS: Record<GravePlotStatus, string> = {
  available: 'Available',
  occupied: 'Occupied',
  reserved: 'Reserved',
  maintenance: 'Maintenance',
};
const PLOT_STATUS_OPTIONS: GravePlotStatus[] = [
  'available',
  'occupied',
  'reserved',
  'maintenance',
];

function isGravePlotStatus(value: string): value is GravePlotStatus {
  return PLOT_STATUS_OPTIONS.includes(value as GravePlotStatus);
}

interface SharedMapResponse {
  maps?: unknown;
  updatedAt?: string | null;
  history?: unknown;
  error?: string;
}

interface SharedMapRevision {
  id: string;
  changedAt: string;
  changedBy: string;
}

class SharedMapConflictError extends Error {}

function isSharedMapRevision(value: unknown): value is SharedMapRevision {
  if (!value || typeof value !== 'object') return false;
  const revision = value as Record<string, unknown>;
  return (
    typeof revision.id === 'string' &&
    typeof revision.changedAt === 'string' &&
    typeof revision.changedBy === 'string'
  );
}

function readSharedMapHistory(value: unknown): SharedMapRevision[] {
  if (!Array.isArray(value) || !value.every(isSharedMapRevision)) {
    throw new Error('Shared map revision history has an unexpected format.');
  }
  return value;
}

async function readSharedMapResponse(response: Response): Promise<SharedMapResponse> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    if (response.status === 413) {
      throw new Error('Map data exceeded the server upload size limit (HTTP 413).');
    }
    throw new Error(
      response.status
        ? `The shared map service returned an invalid response (HTTP ${response.status}).`
        : 'The shared map service returned an invalid response.',
    );
  }
  if (!payload || typeof payload !== 'object') {
    throw new Error('The shared map service returned an invalid response.');
  }

  const result = payload as SharedMapResponse;
  if (!response.ok) {
    if (response.status === 409) {
      throw new SharedMapConflictError(result.error || 'The shared map was updated elsewhere.');
    }
    throw new Error(result.error || 'Could not access shared cemetery maps.');
  }
  return result;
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

function escapeCsvCell(value: string): string {
  const safeValue = /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safeValue.replace(/"/g, '""')}"`;
}

function restoreMapsWithLowerCemeteryPlots(maps: CemeteryMap[]): CemeteryMap[] {
  const normalizedMaps = maps.map(map => ({
    ...map,
    publicationStatus: map.publicationStatus ?? 'published',
    roads: map.roads ?? getDefaultCemeteryRoads(),
    plots: map.plots.map((plot, index) => {
      const people = Array.isArray(plot.people)
        ? plot.people
        : Array.from(
          { length: plot.restingCount ?? (plot.name ? 1 : 0) },
          (_, index): GravePerson => ({
            id: `${plot.id}-person-${index + 1}`,
            name: index === 0 ? plot.name : '',
            birthDate: '',
            deathDate: '',
            photoDataUrl: plot.people.find(current => current.photoDataUrl)?.photoDataUrl ?? '',
            memorialText: '',
          }),
        );
      const normalizedPeople = people.map((person, personIndex) => ({
        ...person,
        layerIndex: person.layerIndex ?? personIndex,
      }));
      const layerCount = getGraveLayerCount({
        ...plot,
        people: normalizedPeople,
      });
      const layerStatuses: GravePlotStatus[] = Array.from({ length: layerCount }, (_, layerIndex) => {
        if (getGraveLayerPerson({ people: normalizedPeople }, layerIndex)) return 'occupied';
        const savedStatus = plot.layerStatuses?.[layerIndex];
        if (savedStatus && savedStatus !== 'occupied') return savedStatus;
        if (layerIndex === 0 && !plot.layerStatuses && plot.status !== 'occupied') {
          return plot.status;
        }
        return 'available';
      });
      return {
        ...plot,
        people: normalizedPeople,
        layerCount,
        layerStatuses,
        status: layerStatuses[0] ?? 'available',
        position: plot.position ?? getDefaultPlotPosition(index, map.id === LOWER_CEMETERY_ID),
        referenceBlue:
          plot.referenceBlue ?? isDefaultBluePlot(index, map.id === LOWER_CEMETERY_ID),
      };
    }),
  }));
  const lowerMapIndex = normalizedMaps.findIndex(map => map.id === LOWER_CEMETERY_ID);
  if (lowerMapIndex < 0) {
    const lowerMap = {
      ...LOWER_CEMETERY,
      roads: LOWER_CEMETERY.roads ?? getDefaultCemeteryRoads(),
      plots: LOWER_CEMETERY.plots.map((plot, index) => ({
        ...plot,
        position: getDefaultPlotPosition(index, true),
        referenceBlue: plot.referenceBlue ?? isDefaultBluePlot(index, true),
      })),
    };
    return [lowerMap, ...normalizedMaps];
  }

  return normalizedMaps;
}

export default function GraveMappingPage() {
  const [maps, setMaps] = useState<CemeteryMap[]>(DEFAULT_MAPS);
  const [activeMapId, setActiveMapId] = useState(LOWER_CEMETERY_ID);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 180);
  const [searchError, setSearchError] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isMapEditing, setIsMapEditing] = useState(false);
  const [isMapPickerOpen, setIsMapPickerOpen] = useState(false);
  const [isSwitchingMap, setIsSwitchingMap] = useState(false);
  const mapSwitchTimerRef = useRef<number | null>(null);
  const [isSaveDecisionOpen, setIsSaveDecisionOpen] = useState(false);
  const [isAddingPlot, setIsAddingPlot] = useState(false);
  const [isAddingRoad, setIsAddingRoad] = useState(false);
  const [isAddingLandmark, setIsAddingLandmark] = useState(false);
  const [isAddingSection, setIsAddingSection] = useState(false);
  const [landmarkType, setLandmarkType] = useState<CemeteryLandmarkType>('gate');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const selectedGravePanelRef = useRef<HTMLElement>(null);
  const mapPickerTriggerRef = useRef<HTMLButtonElement>(null);
  const mapPickerCloseRef = useRef<HTMLButtonElement>(null);
  const mapPickerCurrentRef = useRef<HTMLButtonElement>(null);
  const mapPickerDialogRef = useRef<HTMLElement>(null);
  const [selectedPlotId, setSelectedPlotId] = useState<string | null>(null);
  const [selectedLayerIndex, setSelectedLayerIndex] = useState(0);
  const [availableGraveSearch, setAvailableGraveSearch] = useState('');
  const [graveStatusFilter, setGraveStatusFilter] = useState<'all' | GravePlotStatus>('all');
  const [focusPlotRequest, setFocusPlotRequest] = useState<{ plotId: string; version: number } | null>(null);
  const [personDraft, setPersonDraft] = useState<GravePerson | null>(null);
  const [graveDetailsDraft, setGraveDetailsDraft] = useState<{
    plotId: string;
    layerIndex: number;
    label: string;
    status: GravePlotStatus;
  } | null>(null);
  const [photoError, setPhotoError] = useState('');
  const photoUploadInputRef = useRef<HTMLInputElement>(null);
  const photoCaptureInputRef = useRef<HTMLInputElement>(null);
  const [photoPreview, setPhotoPreview] = useState<{ src: string; alt: string } | null>(null);
  const photoTriggerRef = useRef<HTMLButtonElement>(null);
  const photoPreviewCloseRef = useRef<HTMLButtonElement>(null);
  const [isAddingMap, setIsAddingMap] = useState(false);
  const [newMapName, setNewMapName] = useState('');
  const [isRenamingMap, setIsRenamingMap] = useState(false);
  const [renamedMapName, setRenamedMapName] = useState('');
  const [renamedPublicationStatus, setRenamedPublicationStatus] = useState<'published' | 'creating'>('published');
  const [storageReady, setStorageReady] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [isSharedMapConflictOpen, setIsSharedMapConflictOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'loading' | 'saved' | 'saving' | 'error'>('loading');
  const [history, setHistory] = useState<SharedMapRevision[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [activeViewTab, setActiveViewTab] = useState<'layout' | 'history'>('layout');
  const [historyPage, setHistoryPage] = useState(1);
  const historyPageSize = 6;
  const updatedAtRef = useRef<string | null>(null);
  const savedPhotosRef = useRef<Map<string, string>>(new Map());
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const editSnapshotRef = useRef<CemeteryMap[] | null>(null);
  const undoStackRef = useRef<MapLayoutSnapshot[]>([]);
  const redoStackRef = useRef<MapLayoutSnapshot[]>([]);
  const [undoRedoAvailability, setUndoRedoAvailability] = useState({
    canUndo: false,
    canRedo: false,
  });
  const saveBlockedRef = useRef(false);
  const skipFirstSaveRef = useRef(true);
  const skipNextSaveRef = useRef(false);
  const [restoringRevisionId, setRestoringRevisionId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');

  useEffect(() => () => {
    if (mapSwitchTimerRef.current !== null) window.clearTimeout(mapSwitchTimerRef.current);
  }, []);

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

  const activeMap = maps.find(map => map.id === activeMapId) ?? maps[0] ?? LOWER_CEMETERY;
  const selectedPlot = activeMap?.plots.find(plot => plot.id === selectedPlotId) ?? null;
  const selectedLayerCount = selectedPlot ? getGraveLayerCount(selectedPlot) : 1;
  const activeLayerIndex = Math.min(selectedLayerIndex, selectedLayerCount - 1);
  const activeLayerPerson = selectedPlot
    ? getGraveLayerPerson(selectedPlot, activeLayerIndex)
    : undefined;
  const activeLayerPeople = selectedPlot
    ? selectedPlot.people.filter((person, index) =>
      (person.layerIndex ?? index) === activeLayerIndex,
    )
    : [];
  const activeLayerStatus = selectedPlot
    ? getGraveLayerStatus(selectedPlot, activeLayerIndex)
    : 'available';
  const graveInventory = useMemo(() => {
    if (!activeMap) return [];
    const inventory: Array<{
      plot: GravePlot;
      layerIndex: number;
      label: string;
      status: GravePlotStatus;
    }> = [];
    for (const plot of activeMap.plots) {
      for (let layerIndex = 0; layerIndex < getGraveLayerCount(plot); layerIndex += 1) {
        inventory.push({
          plot,
          layerIndex,
          label: getGraveLayerLabel(plot.label, layerIndex),
          status: getGraveLayerStatus(plot, layerIndex),
        });
      }
    }
    return inventory.sort((left, right) =>
      left.label.localeCompare(right.label, undefined, { numeric: true, sensitivity: 'base' }),
    );
  }, [activeMap]);
  const availableGraves = useMemo(
    () => graveInventory.filter(grave => grave.status === 'available'),
    [graveInventory],
  );
  const filteredGraveInventory = useMemo(() => {
    const query = availableGraveSearch.trim().toLocaleLowerCase();
    return graveInventory.filter(grave =>
      (graveStatusFilter === 'all' || grave.status === graveStatusFilter) &&
      (!query ||
        grave.label.toLocaleLowerCase().includes(query) ||
        grave.plot.id.toLocaleLowerCase().includes(query)),
    );
  }, [availableGraveSearch, graveInventory, graveStatusFilter]);
  const hasDraftChanges =
    editSnapshotRef.current !== null &&
    JSON.stringify(maps) !== JSON.stringify(editSnapshotRef.current);

  const refreshUndoRedoAvailability = () => {
    setUndoRedoAvailability({
      canUndo: undoStackRef.current.length > 0,
      canRedo: redoStackRef.current.length > 0,
    });
  };

  const clearMapEditHistory = () => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    refreshUndoRedoAvailability();
  };

  const updateLayoutMaps = (updater: (current: CemeteryMap[]) => CemeteryMap[]) => {
    const nextMaps = updater(maps);
    if (nextMaps === maps) return;

    if (isMapEditing) {
      const currentMap = maps.find(map => map.id === activeMapId);
      const nextMap = nextMaps.find(map => map.id === activeMapId);
      if (
        currentMap &&
        nextMap &&
        !areMapLayoutsEqual(currentMap, nextMap)
      ) {
        undoStackRef.current.push(createMapLayoutSnapshot(currentMap));
        if (undoStackRef.current.length > MAX_MAP_UNDO_STEPS) undoStackRef.current.shift();
        redoStackRef.current = [];
        refreshUndoRedoAvailability();
      }
    }

    setMaps(nextMaps);
  };

  const resizeMapGround = (direction: 'top' | 'right' | 'bottom' | 'left', amount: number) => {
    updateLayoutMaps(current =>
      current.map(map => {
        if (map.id !== activeMapId) return map;
        const minGroundWidth = MAP_WIDTH;
        const minGroundHeight = DEFAULT_MAP_GROUND_HEIGHT;
        const ground = map.ground ?? { width: minGroundWidth, height: minGroundHeight };
        const nextGround = { ...ground };
        const shrinking = amount < 0;
        const expansion = Math.abs(amount);
        if (direction === 'left' || direction === 'right') {
          nextGround.width = shrinking
            ? Math.max(minGroundWidth, ground.width - expansion)
            : Math.min(4000, ground.width + expansion);
        }
        if (direction === 'top' || direction === 'bottom') {
          nextGround.height = shrinking
            ? Math.max(minGroundHeight, ground.height - expansion)
            : Math.min(4000, ground.height + expansion);
        }

        if (nextGround.width === ground.width && nextGround.height === ground.height) {
          return map;
        }

        const isLower = map.id === LOWER_CEMETERY_ID;
        const actualDeltaX = nextGround.width - ground.width;
        const actualDeltaY = nextGround.height - ground.height;

        let plots = map.plots.map((plot, index) => ({
          ...plot,
          position: plot.position ?? getDefaultPlotPosition(index, isLower),
        }));
        let roads = (map.roads ?? getDefaultCemeteryRoads()).map(road => ({
          ...road,
          points: road.points.map(point => ({ ...point })),
        }));
        let landmarks = (map.landmarks ?? []).map(landmark => ({ ...landmark }));
        let sections = (map.sections ?? []).map(section => ({ ...section }));

        if (!shrinking) {
          // Expanding left or top shifts all map elements right/down cleanly
          const shiftX = direction === 'left' ? actualDeltaX : 0;
          const shiftY = direction === 'top' ? actualDeltaY : 0;
          if (shiftX || shiftY) {
            plots = plots.map(plot => ({
              ...plot,
              position: {
                ...plot.position,
                x: plot.position.x + shiftX,
                y: plot.position.y + shiftY,
              },
            }));
            roads = roads.map(road => ({
              ...road,
              points: road.points.map(point => ({ x: point.x + shiftX, y: point.y + shiftY })),
            }));
            landmarks = landmarks.map(landmark => ({
              ...landmark,
              x: landmark.x + shiftX,
              y: landmark.y + shiftY,
            }));
            sections = sections.map(section => ({
              ...section,
              x: section.x + shiftX,
              y: section.y + shiftY,
            }));
          }
          return { ...map, ground: nextGround, plots, roads, landmarks, sections };
        }

        // Shrinking (clamped to minimum default 914 × 1244, never deletes any data):
        const margin = 12;
        if (direction === 'left' || direction === 'right') {
          let minX = Infinity;
          let maxX = 0;
          for (const plot of plots) {
            minX = Math.min(minX, plot.position.x);
            maxX = Math.max(maxX, plot.position.x + plot.position.width);
          }
          for (const section of sections) {
            minX = Math.min(minX, section.x);
            maxX = Math.max(maxX, section.x + section.width);
          }

          if (Number.isFinite(minX)) {
            if (direction === 'left') {
              // Trim available left margin without pushing elements below margin
              const safeShiftLeft = Math.min(Math.abs(actualDeltaX), Math.max(0, minX - margin));
              if (safeShiftLeft > 0) {
                plots = plots.map(p => ({ ...p, position: { ...p.position, x: p.position.x - safeShiftLeft } }));
                roads = roads.map(r => ({ ...r, points: r.points.map(pt => ({ ...pt, x: Math.max(0, pt.x - safeShiftLeft) })) }));
                landmarks = landmarks.map(l => ({ ...l, x: Math.max(0, l.x - safeShiftLeft) }));
                sections = sections.map(s => ({ ...s, x: Math.max(0, s.x - safeShiftLeft) }));
                minX -= safeShiftLeft;
                maxX -= safeShiftLeft;
              }
            }

            if (maxX > nextGround.width - margin) {
              const span = maxX - minX;
              const availableWidth = Math.max(100, nextGround.width - margin * 2);
              if (span <= availableWidth) {
                // Shift left just enough so everything stays inside without resizing any plot
                const shiftLeft = maxX - (nextGround.width - margin);
                plots = plots.map(p => ({ ...p, position: { ...p.position, x: Math.max(0, p.position.x - shiftLeft) } }));
                roads = roads.map(r => ({ ...r, points: r.points.map(pt => ({ ...pt, x: Math.max(0, Math.min(nextGround.width, pt.x - shiftLeft)) })) }));
                landmarks = landmarks.map(l => ({ ...l, x: Math.max(0, Math.min(nextGround.width, l.x - shiftLeft)) }));
                sections = sections.map(s => ({ ...s, x: Math.max(0, s.x - shiftLeft) }));
              } else {
                // Proportionally fit horizontal layout into [margin, nextGround.width - margin]
                const scaleX = availableWidth / span;
                const mapX = (x: number) => margin + (x - minX) * scaleX;
                plots = plots.map(p => ({
                  ...p,
                  position: {
                    ...p.position,
                    x: mapX(p.position.x),
                    width: Math.max(8, p.position.width * scaleX),
                  },
                }));
                roads = roads.map(r => ({
                  ...r,
                  points: r.points.map(pt => ({
                    ...pt,
                    x: Math.max(0, Math.min(nextGround.width, mapX(pt.x))),
                  })),
                }));
                landmarks = landmarks.map(l => ({
                  ...l,
                  x: Math.max(0, Math.min(nextGround.width, mapX(l.x))),
                }));
                sections = sections.map(s => ({
                  ...s,
                  x: mapX(s.x),
                  width: Math.max(20, s.width * scaleX),
                }));
              }
            }
          }

          // Clamp any remaining road/landmark points cleanly inside [0, nextGround.width]
          roads = roads.map(r => ({
            ...r,
            points: r.points.map(pt => ({ ...pt, x: Math.max(0, Math.min(nextGround.width, pt.x)) })),
          }));
          landmarks = landmarks.map(l => ({ ...l, x: Math.max(0, Math.min(nextGround.width, l.x)) }));
        }

        if (direction === 'top' || direction === 'bottom') {
          let minY = Infinity;
          let maxY = 0;
          for (const plot of plots) {
            minY = Math.min(minY, plot.position.y);
            maxY = Math.max(maxY, plot.position.y + plot.position.height);
          }
          for (const section of sections) {
            minY = Math.min(minY, section.y);
            maxY = Math.max(maxY, section.y + section.height);
          }

          if (Number.isFinite(minY)) {
            if (direction === 'top') {
              const safeShiftUp = Math.min(Math.abs(actualDeltaY), Math.max(0, minY - margin));
              if (safeShiftUp > 0) {
                plots = plots.map(p => ({ ...p, position: { ...p.position, y: p.position.y - safeShiftUp } }));
                roads = roads.map(r => ({ ...r, points: r.points.map(pt => ({ ...pt, y: Math.max(0, pt.y - safeShiftUp) })) }));
                landmarks = landmarks.map(l => ({ ...l, y: Math.max(0, l.y - safeShiftUp) }));
                sections = sections.map(s => ({ ...s, y: Math.max(0, s.y - safeShiftUp) }));
                minY -= safeShiftUp;
                maxY -= safeShiftUp;
              }
            }

            if (maxY > nextGround.height - margin) {
              const span = maxY - minY;
              const availableHeight = Math.max(100, nextGround.height - margin * 2);
              if (span <= availableHeight) {
                const shiftUp = maxY - (nextGround.height - margin);
                plots = plots.map(p => ({ ...p, position: { ...p.position, y: Math.max(0, p.position.y - shiftUp) } }));
                roads = roads.map(r => ({ ...r, points: r.points.map(pt => ({ ...pt, y: Math.max(0, Math.min(nextGround.height, pt.y - shiftUp)) })) }));
                landmarks = landmarks.map(l => ({ ...l, y: Math.max(0, Math.min(nextGround.height, l.y - shiftUp)) }));
                sections = sections.map(s => ({ ...s, y: Math.max(0, s.y - shiftUp) }));
              } else {
                const scaleY = availableHeight / span;
                const mapY = (y: number) => margin + (y - minY) * scaleY;
                plots = plots.map(p => ({
                  ...p,
                  position: {
                    ...p.position,
                    y: mapY(p.position.y),
                    height: Math.max(8, p.position.height * scaleY),
                  },
                }));
                roads = roads.map(r => ({
                  ...r,
                  points: r.points.map(pt => ({
                    ...pt,
                    y: Math.max(0, Math.min(nextGround.height, mapY(pt.y))),
                  })),
                }));
                landmarks = landmarks.map(l => ({
                  ...l,
                  y: Math.max(0, Math.min(nextGround.height, mapY(l.y))),
                }));
                sections = sections.map(s => ({
                  ...s,
                  y: mapY(s.y),
                  height: Math.max(20, s.height * scaleY),
                }));
              }
            }
          }

          roads = roads.map(r => ({
            ...r,
            points: r.points.map(pt => ({ ...pt, y: Math.max(0, Math.min(nextGround.height, pt.y)) })),
          }));
          landmarks = landmarks.map(l => ({ ...l, y: Math.max(0, Math.min(nextGround.height, l.y)) }));
        }

        return { ...map, ground: nextGround, plots, roads, landmarks, sections };
      }),
    );
  };

  const undoMapEdit = () => {
    const previousLayout = undoStackRef.current.pop();
    if (!previousLayout) return;

    const currentMap = maps.find(map => map.id === previousLayout.mapId);
    if (!currentMap) {
      refreshUndoRedoAvailability();
      return;
    }
    redoStackRef.current.push(createMapLayoutSnapshot(currentMap));
    const restoredLayout = applyMapLayoutSnapshot(currentMap, previousLayout);
    setMaps(current =>
      current.map(map => map.id === previousLayout.mapId ? restoredLayout : map),
    );
    if (previousLayout.mapId === activeMapId) {
      const restoredPlotIds = new Set(restoredLayout.plots.map(plot => plot.id));
      setSelectedPlotId(current => current && restoredPlotIds.has(current) ? current : null);
    }
    refreshUndoRedoAvailability();
  };

  const redoMapEdit = () => {
    const nextLayout = redoStackRef.current.pop();
    if (!nextLayout) return;

    const currentMap = maps.find(map => map.id === nextLayout.mapId);
    if (!currentMap) {
      refreshUndoRedoAvailability();
      return;
    }
    undoStackRef.current.push(createMapLayoutSnapshot(currentMap));
    const restoredLayout = applyMapLayoutSnapshot(currentMap, nextLayout);
    setMaps(current =>
      current.map(map => map.id === nextLayout.mapId ? restoredLayout : map),
    );
    if (nextLayout.mapId === activeMapId) {
      const restoredPlotIds = new Set(restoredLayout.plots.map(plot => plot.id));
      setSelectedPlotId(current => current && restoredPlotIds.has(current) ? current : null);
    }
    refreshUndoRedoAvailability();
  };

  useEffect(() => {
    if (isSearchOpen) searchInputRef.current?.focus();
  }, [isSearchOpen]);

  useEffect(() => {
    if (!photoPreview) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPhotoPreview(null);
        photoTriggerRef.current?.focus();
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        photoPreviewCloseRef.current?.focus();
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [photoPreview]);

  const closePhotoPreview = () => {
    setPhotoPreview(null);
    photoTriggerRef.current?.focus();
  };

  useEffect(() => {
    let cancelled = false;
    const loadSharedMaps = async () => {
      try {
        let response = await fetch('/api/admin/cemetery-layout', { cache: 'no-store' });
        let shared = await readSharedMapResponse(response);

        if (shared.maps === null) {
          let initialMaps = restoreMapsWithLowerCemeteryPlots(DEFAULT_MAPS);
          const savedMaps = localStorage.getItem(STORAGE_KEY);
          if (savedMaps) {
            const parsed = normalizeLegacyCemeteryLandmarks(JSON.parse(savedMaps));
            if (!isCemeteryMaps(parsed)) {
              throw new Error('Saved browser map data has an unexpected format.');
            }
            initialMaps = restoreMapsWithLowerCemeteryPlots(parsed);
          }

          response = await fetch('/api/admin/cemetery-layout', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ maps: initialMaps, expectedUpdatedAt: null }),
          });
          if (response.status !== 409) await readSharedMapResponse(response);
          response = await fetch('/api/admin/cemetery-layout', { cache: 'no-store' });
          shared = await readSharedMapResponse(response);
        }

        const sharedMaps = normalizeLegacyCemeteryLandmarks(shared.maps);
        if (!isCemeteryMaps(sharedMaps)) {
          throw new Error('Shared cemetery map data has an unexpected format.');
        }
        if (typeof shared.updatedAt !== 'string') {
          throw new Error('Shared cemetery map version is missing.');
        }

        const restoredMaps = restoreMapsWithLowerCemeteryPlots(sharedMaps);
        const restoredHistory = readSharedMapHistory(shared.history);
        if (cancelled) return;
        const photoSnapshot = new Map<string, string>();
        for (const m of restoredMaps) {
          for (const pl of m.plots) {
            for (const p of pl.people) {
              if (p.photoDataUrl) {
                photoSnapshot.set(`${m.id}::${pl.id}::${p.id}`, p.photoDataUrl);
              }
            }
          }
        }
        savedPhotosRef.current = photoSnapshot;
        updatedAtRef.current = shared.updatedAt;
        skipFirstSaveRef.current =
          JSON.stringify(restoredMaps) === JSON.stringify(sharedMaps);
        saveBlockedRef.current = false;
        setMaps(restoredMaps);
        setHistory(restoredHistory);
        setHistoryError('');
        setStorageError('');
        setSaveStatus('saved');
        setStorageReady(true);
      } catch (error) {
        if (cancelled) return;
        saveBlockedRef.current = true;
        setStorageError(
          error instanceof Error
            ? `Could not load shared map data: ${error.message}`
            : 'Could not load shared map data.',
        );
        setSaveStatus('error');
      }
    };

    void loadSharedMaps();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!storageReady || saveBlockedRef.current || isMapEditing) return;
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    if (skipFirstSaveRef.current) {
      skipFirstSaveRef.current = false;
      return;
    }

    const mapsSnapshot = maps;
    // Strip unchanged base64 photos so PUT payload stays compact (~120 KB) under Vercel's 4.5 MB limit
    const compactMapsPayload = mapsSnapshot.map(m => ({
      ...m,
      plots: m.plots.map(pl => ({
        ...pl,
        people: pl.people.map(p => {
          if (
            p.photoDataUrl &&
            p.photoDataUrl.startsWith('data:') &&
            savedPhotosRef.current.get(`${m.id}::${pl.id}::${p.id}`) === p.photoDataUrl
          ) {
            return { ...p, photoDataUrl: KEEP_EXISTING_PHOTO_SENTINEL };
          }
          return p;
        }),
      })),
    }));
    setSaveStatus('saving');
    saveQueueRef.current = saveQueueRef.current.then(async () => {
      if (saveBlockedRef.current) return;
      try {
        const response = await fetch('/api/admin/cemetery-layout', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            maps: compactMapsPayload,
            expectedUpdatedAt: updatedAtRef.current,
          }),
        });
        const result = await readSharedMapResponse(response);
        if (typeof result.updatedAt !== 'string') {
          throw new Error('The shared map service did not return a version.');
        }
        updatedAtRef.current = result.updatedAt;
        const nextSavedPhotos = new Map<string, string>();
        for (const m of mapsSnapshot) {
          for (const pl of m.plots) {
            for (const p of pl.people) {
              if (p.photoDataUrl) {
                nextSavedPhotos.set(`${m.id}::${pl.id}::${p.id}`, p.photoDataUrl);
              }
            }
          }
        }
        savedPhotosRef.current = nextSavedPhotos;
        setStorageError('');
        setSaveStatus('saved');
        if (Array.isArray(result.history)) {
          setHistory(readSharedMapHistory(result.history));
          setHistoryError('');
        } else {
          try {
            const historyResponse = await fetch('/api/admin/cemetery-layout', { cache: 'no-store' });
            const historyResult = await readSharedMapResponse(historyResponse);
            setHistory(readSharedMapHistory(historyResult.history));
            setHistoryError('');
          } catch (error) {
            setHistoryError(
              error instanceof Error
                ? `Could not refresh map history: ${error.message}`
                : 'Could not refresh map history.',
            );
          }
        }
      } catch (error) {
        saveBlockedRef.current = true;
        setSaveStatus('error');
        if (error instanceof SharedMapConflictError) {
          setIsSharedMapConflictOpen(true);
        } else {
          setStorageReady(false);
          setStorageError(
            error instanceof Error
              ? `Could not save shared map data: ${error.message}`
              : 'Could not save shared map data.',
          );
        }
      }
    });
  }, [isMapEditing, maps, storageReady]);

  const enterMapEditing = () => {
    clearMapEditHistory();
    editSnapshotRef.current = maps;
    setIsSaveDecisionOpen(false);
    setIsMapEditing(true);
  };

  const requestFinishMapEditing = () => {
    setIsAddingPlot(false);
    setIsAddingRoad(false);
    setIsAddingLandmark(false);
    setIsAddingSection(false);

    if (hasDraftChanges) {
      setIsSaveDecisionOpen(true);
      return;
    }

    editSnapshotRef.current = null;
    clearMapEditHistory();
    skipNextSaveRef.current = true;
    setIsSaveDecisionOpen(false);
    setIsMapEditing(false);
  };

  const saveMapEdits = () => {
    editSnapshotRef.current = null;
    clearMapEditHistory();
    setIsAddingPlot(false);
    setIsAddingRoad(false);
    setIsAddingLandmark(false);
    setIsAddingSection(false);
    setIsAddingSection(false);
    setIsSaveDecisionOpen(false);
    setIsMapEditing(false);
  };

  const discardMapEdits = () => {
    const snapshot = editSnapshotRef.current;
    if (!snapshot) return;
    if (!window.confirm('Discard all unsaved map changes?')) return;

    skipNextSaveRef.current = true;
    setMaps(snapshot);
    setSelectedPlotId(current =>
      snapshot.find(map => map.id === activeMapId)?.plots.some(plot => plot.id === current)
        ? current
        : null,
    );
    editSnapshotRef.current = null;
    clearMapEditHistory();
    setIsAddingPlot(false);
    setIsAddingRoad(false);
    setIsAddingLandmark(false);
    setIsSaveDecisionOpen(false);
    setIsMapEditing(false);
  };

  useEffect(() => {
    const firstMap = maps[0];
    if (!maps.some(map => map.id === activeMapId) && firstMap) {
      setActiveMapId(firstMap.id);
    }
  }, [activeMapId, maps]);

  const visiblePlots = useMemo(() => {
    if (!activeMap) return [];
    const normalizedSearch = debouncedSearch.trim().toLocaleLowerCase().replace(/^grave\s*/i, '');
    return activeMap.plots.filter(
      plot => {
        const layerLabelMatches = Array.from(
          { length: getGraveLayerCount(plot) },
          (_, layerIndex) => getGraveLayerLabel(plot.label, layerIndex).toLocaleLowerCase(),
        ).some(label => label.includes(normalizedSearch));
        return (
          !normalizedSearch ||
          layerLabelMatches ||
          plot.id.toLowerCase().includes(normalizedSearch) ||
          plot.people.some(person => person.name.toLowerCase().includes(normalizedSearch)) ||
          plot.name.toLowerCase().includes(normalizedSearch)
        );
      },
    );
  }, [activeMap, debouncedSearch]);
  const visiblePlotIds = useMemo(
    () => new Set(
      visiblePlots
        .filter(plot =>
          graveStatusFilter === 'all' ||
          Array.from(
            { length: getGraveLayerCount(plot) },
            (_, layerIndex) => getGraveLayerStatus(plot, layerIndex),
          ).includes(graveStatusFilter),
        )
        .map(plot => plot.id),
    ),
    [graveStatusFilter, visiblePlots],
  );

  const mapStats = useMemo(() => {
    const plots = activeMap?.plots ?? [];
    const layers = plots.flatMap(plot =>
      Array.from(
        { length: getGraveLayerCount(plot) },
        (_, layerIndex) => getGraveLayerStatus(plot, layerIndex),
      ),
    );
    return {
      total: layers.length,
      occupied: layers.filter(status => status === 'occupied').length,
      available: layers.filter(status => status === 'available').length,
      reserved: layers.filter(status => status === 'reserved').length,
      maintenance: layers.filter(status => status === 'maintenance').length,
    };
  }, [activeMap]);
  const occupiedRate = mapStats.total
    ? Math.round((mapStats.occupied / mapStats.total) * 100)
    : 0;
  const availableRate = mapStats.total
    ? Math.round((mapStats.available / mapStats.total) * 100)
    : 0;
  const historyTotalPages = Math.max(1, Math.ceil(history.length / historyPageSize));
  const safeHistoryPage = Math.min(historyPage, historyTotalPages);
  const historyStartIndex = (safeHistoryPage - 1) * historyPageSize;
  const visibleHistory = history.slice(historyStartIndex, historyStartIndex + historyPageSize);
  const historyPageNumbers = useMemo<(number | 'ellipsis')[]>(() => {
    if (historyTotalPages <= 5) {
      return Array.from({ length: historyTotalPages }, (_, index) => index + 1);
    }
    if (safeHistoryPage <= 3) return [1, 2, 3, 'ellipsis', historyTotalPages];
    if (safeHistoryPage >= historyTotalPages - 2) {
      return [1, 'ellipsis', historyTotalPages - 2, historyTotalPages - 1, historyTotalPages];
    }
    return [1, 'ellipsis', safeHistoryPage - 1, safeHistoryPage, safeHistoryPage + 1, 'ellipsis', historyTotalPages];
  }, [historyTotalPages, safeHistoryPage]);

  useEffect(() => {
    setHistoryPage(current => Math.min(current, historyTotalPages));
  }, [historyTotalPages]);

  const selectPlot = (plot: Pick<GravePlot, 'id'>) => {
    setSelectedPlotId(plot.id);
    setSelectedLayerIndex(0);
  };

  const clearPlotSelection = () => {
    setSelectedPlotId(null);
    setSelectedLayerIndex(0);
  };

  const filterGravesByStatus = (status: 'all' | GravePlotStatus) => {
    setGraveStatusFilter(status);
    if (selectedPlot) clearPlotSelection();
  };

  const focusAvailableGrave = (plot: GravePlot, layerIndex: number) => {
    setSelectedPlotId(plot.id);
    setSelectedLayerIndex(layerIndex);
    setFocusPlotRequest(current => ({
      plotId: plot.id,
      version: (current?.version ?? 0) + 1,
    }));
  };

  const focusNextAvailableGrave = () => {
    if (!availableGraves.length) return;
    const currentIndex = selectedPlot
      ? availableGraves.findIndex(
        grave => grave.plot.id === selectedPlot.id && grave.layerIndex === activeLayerIndex,
      )
      : -1;
    const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % availableGraves.length;
    const nextGrave = availableGraves[nextIndex];
    if (!nextGrave) return;
    setAvailableGraveSearch('');
    setGraveStatusFilter('available');
    setSearch('');
    setSearchError('');
    focusAvailableGrave(nextGrave.plot, nextGrave.layerIndex);
  };

  const exportGraveInventoryCsv = () => {
    if (!activeMap || !filteredGraveInventory.length) return;
    const rows = [
      ['Cemetery Map', 'Grave', 'Status'].map(escapeCsvCell).join(','),
      ...filteredGraveInventory.map(grave =>
        [activeMap.name, grave.label, PLOT_STATUS_LABELS[grave.status]]
          .map(escapeCsvCell)
          .join(','),
      ),
    ];
    const csv = `\uFEFF${rows.join('\r\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const mapSlug = activeMap.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cemetery-map';
    link.href = url;
    link.download = `${mapSlug}-grave-inventory-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const renamePlot = (plotId: string, label: string) => {
    updateLayoutMaps(current =>
      current.map(map =>
        map.id === activeMap.id
          ? {
            ...map,
            plots: map.plots.map(plot =>
              plot.id === plotId ? { ...plot, label } : plot,
            ),
          }
          : map,
      ),
    );
  };

  const updatePlotPosition = (plotId: string, position: PlotPosition) => {
    updateLayoutMaps(current =>
      current.map(map =>
        map.id === activeMap.id
          ? {
            ...map,
            plots: map.plots.map(plot =>
              plot.id === plotId ? { ...plot, position } : plot,
            ),
          }
          : map,
      ),
    );
  };

  const updatePlotLayerCount = (plotId: string, layerCount: number) => {
    updateLayoutMaps(current =>
      current.map(map =>
        map.id === activeMap.id
          ? {
            ...map,
            plots: map.plots.map(plot => {
              if (plot.id !== plotId) return plot;
              const minimumCount = plot.people.reduce(
                (count, person, index) =>
                  Math.max(count, (person.layerIndex ?? index) + 1),
                1,
              );
              const minimumConfiguredCount = (plot.layerStatuses ?? []).reduce(
                (count, status, index) =>
                  status !== 'available' ? index + 1 : count,
                minimumCount,
              );
              const nextCount = Math.max(layerCount, minimumConfiguredCount);
              const layerStatuses = Array.from(
                { length: nextCount },
                (_, index) => getGraveLayerStatus(plot, index),
              );
              return {
                ...plot,
                layerCount: nextCount,
                layerStatuses,
                status: layerStatuses[0] ?? 'available',
              };
            }),
          }
          : map,
      ),
    );
  };

  const updatePlotPositions = (positions: Record<string, PlotPosition>) => {
    updateLayoutMaps(current =>
      current.map(map =>
        map.id === activeMap.id
          ? {
            ...map,
            plots: map.plots.map(plot => {
              const position = positions[plot.id];
              return position ? { ...plot, position } : plot;
            }),
          }
          : map,
      ),
    );
  };

  const reorderPlot = (plotId: string, direction: 'front' | 'back') => {
    updateLayoutMaps(current =>
      current.map(map => {
        if (map.id !== activeMap.id) return map;

        const currentIndex = map.plots.findIndex(plot => plot.id === plotId);
        if (currentIndex < 0) return map;
        const plots = map.plots.map((plot, index) => ({
          ...plot,
          position: plot.position ?? getDefaultPlotPosition(index, map.id === LOWER_CEMETERY_ID),
        }));

        if (direction === 'back') {
          if (currentIndex === 0) return map;
          const [selectedPlot] = plots.splice(currentIndex, 1);
          if (!selectedPlot) return map;
          plots.unshift(selectedPlot);
        } else if (direction === 'front') {
          if (currentIndex === plots.length - 1) return map;
          const [selectedPlot] = plots.splice(currentIndex, 1);
          if (!selectedPlot) return map;
          plots.push(selectedPlot);
        }
        return { ...map, plots };
      }),
    );
  };

  const updateRoads = (roads: NonNullable<CemeteryMap['roads']>) => {
    updateLayoutMaps(current =>
      current.map(map => map.id === activeMap.id ? { ...map, roads } : map),
    );
  };

  const reorderRoad = (roadId: string, direction: 'front' | 'back') => {
    updateLayoutMaps(current =>
      current.map(map => {
        if (map.id !== activeMap.id) return map;
        const roads = map.roads ?? getDefaultCemeteryRoads();
        const currentIndex = roads.findIndex(road => road.id === roadId);
        if (currentIndex < 0) return map;
        const reorderedRoads = [...roads];

        if (direction === 'back') {
          if (currentIndex === 0) return map;
          const [selectedRoad] = reorderedRoads.splice(currentIndex, 1);
          if (!selectedRoad) return map;
          reorderedRoads.unshift(selectedRoad);
        } else if (direction === 'front') {
          if (currentIndex === reorderedRoads.length - 1) return map;
          const [selectedRoad] = reorderedRoads.splice(currentIndex, 1);
          if (!selectedRoad) return map;
          reorderedRoads.push(selectedRoad);
        }
        return { ...map, roads: reorderedRoads };
      }),
    );
  };

  const addRoad = (start: { x: number; y: number }, end: { x: number; y: number }) => {
    if ((activeMap.roads ?? []).length >= 200) return;
    const id = `${activeMap.id}-road-${crypto.randomUUID()}`;
    updateRoads([
      ...(activeMap.roads ?? []),
      {
        id,
        points: [start, end],
        style: 'marked',
        width: 13,
      },
    ]);
    return id;
  };

  const updateLandmarks = (landmarks: CemeteryLandmark[]) => {
    updateLayoutMaps(current =>
      current.map(map => map.id === activeMap.id ? { ...map, landmarks } : map),
    );
  };

  const addLandmark = (type: CemeteryLandmarkType, point: { x: number; y: number }) => {
    const landmarks = activeMap.landmarks ?? [];
    if (landmarks.length >= 500) return undefined;
    const id = `landmark-${crypto.randomUUID()}`;
    const typeLabel = CEMETERY_LANDMARK_TYPE_LABELS[type];
    let number = 1;
    while (landmarks.some(landmark => (
      landmark.type === type && landmark.name === `${typeLabel} ${number}`
    ))) {
      number += 1;
    }
    const name = `${typeLabel} ${number}`;

    updateLandmarks([...landmarks, { id, type, name, ...point }]);
    return id;
  };

  const updateSections = (sections: CemeterySection[]) => {
    updateLayoutMaps(current =>
      current.map(map => map.id === activeMap.id ? { ...map, sections } : map),
    );
  };

  const updateSectionGridCellSize = (width: number, height: number) => {
    updateLayoutMaps(current =>
      current.map(map =>
        map.id === activeMap.id
          ? { ...map, sectionGridCellWidth: width, sectionGridCellHeight: height }
          : map,
      ),
    );
  };

  const addSection = (point: { x: number; y: number }) => {
    const sections = activeMap.sections ?? [];
    if (sections.length >= 100) return undefined;
    const id = `section-${crypto.randomUUID()}`;
    let number = sections.length + 1;
    while (sections.some(section => section.name === `Section ${number}`)) number += 1;
    const width = 220;
    const height = 140;
    updateSections([
      ...sections,
      {
        id,
        name: `Section ${number}`,
        x: Math.max(0, Math.min((activeMap.ground?.width ?? 914) - width, point.x - width / 2)),
        y: Math.max(0, Math.min((activeMap.ground?.height ?? 844) - height, point.y - height / 2)),
        width,
        height,
      },
    ]);
    return id;
  };

  const addGraveAtPosition = (position: PlotPosition) => {
    const usedLabels = new Set(activeMap.plots.map(plot => plot.label));
    let number = 1;
    let label = String(number).padStart(3, '0');
    while (usedLabels.has(label)) {
      number += 1;
      label = String(number).padStart(3, '0');
    }

    const newPlot: GravePlot = {
      id: `${activeMap.id}-grave-${crypto.randomUUID()}`,
      label,
      name: '',
      restingCount: null,
      status: 'available',
      position,
      referenceBlue: false,
      people: [],
    };
    updateLayoutMaps(current =>
      current.map(map =>
        map.id === activeMap.id
          ? { ...map, plots: [...map.plots, newPlot] }
          : map,
      ),
    );
    setSelectedPlotId(newPlot.id);
    setIsAddingPlot(false);
    setSearch('');
  };

  const deleteEmptyGraves = (plotIds: string[]) => {
    const deletablePlotIds = new Set(
      activeMap.plots
        .filter(plot => plotIds.includes(plot.id) && plot.people.length === 0)
        .map(plot => plot.id),
    );
    if (!deletablePlotIds.size) return;
    updateLayoutMaps(current =>
      current.map(map =>
        map.id === activeMap.id
          ? {
            ...map,
            plots: map.plots.filter(currentPlot => !deletablePlotIds.has(currentPlot.id)),
          }
          : map,
      ),
    );
    setSelectedPlotId(null);
  };

  const openGraveDetailsEditor = (plot: GravePlot, layerIndex: number) => {
    if (getGraveLayerPerson(plot, layerIndex)) return;
    setSelectedPlotId(plot.id);
    setSelectedLayerIndex(layerIndex);
    setGraveDetailsDraft({
      plotId: plot.id,
      layerIndex,
      label: plot.label,
      status: getGraveLayerStatus(plot, layerIndex),
    });
    setPersonDraft({
      id: `${plot.id}-person-${Date.now()}`,
      name: '',
      birthDate: '',
      deathDate: '',
      photoDataUrl: '',
      memorialText: '',
      layerIndex,
    });
    setFormError('');
    setPhotoError('');
  };

  const saveEmptyGraveDetails = () => {
    if (!activeMap || !graveDetailsDraft) return;
    const label = graveDetailsDraft.label.trim();
    if (!label) {
      setFormError('Enter a grave label.');
      return;
    }

    const plot = activeMap.plots.find(current => current.id === graveDetailsDraft.plotId);
    if (!plot) {
      setFormError('This grave is no longer on the active map.');
      return;
    }
    if (getGraveLayerPerson(plot, graveDetailsDraft.layerIndex)) {
      setFormError('This grave now has a resident record. Close this form and edit the resident instead.');
      return;
    }

    setMaps(current =>
      current.map(map =>
        map.id === activeMap.id
          ? {
            ...map,
            plots: map.plots.map(currentPlot => {
              if (currentPlot.id !== plot.id) return currentPlot;
              const layerStatuses = Array.from(
                { length: getGraveLayerCount(currentPlot) },
                (_, index) => getGraveLayerStatus(currentPlot, index),
              );
              layerStatuses[graveDetailsDraft.layerIndex] = graveDetailsDraft.status;
              return {
                ...currentPlot,
                label,
                layerStatuses,
                status: layerStatuses[0] ?? 'available',
              };
            }),
          }
          : map,
      ),
    );
    setGraveDetailsDraft(null);
    setPersonDraft(null);
    setFormError('');
  };

  const deleteEmptyGraveLayer = (plot: GravePlot, layerIndex: number) => {
    const layerCount = getGraveLayerCount(plot);
    if (layerCount <= 1 || getGraveLayerPerson(plot, layerIndex) || !activeMap) return;
    const graveLabel = getGraveLayerLabel(plot.label, layerIndex);
    if (!window.confirm(`Delete empty Grave ${graveLabel} from this multi-layer grave?`)) return;

    const nextLayerCount = layerCount - 1;
    setMaps(current =>
      current.map(map =>
        map.id === activeMap.id
          ? {
            ...map,
            plots: map.plots.map(currentPlot => {
              if (currentPlot.id !== plot.id) return currentPlot;
              const layerStatuses = Array.from(
                { length: layerCount },
                (_, index) => getGraveLayerStatus(currentPlot, index),
              ).filter((_, index) => index !== layerIndex);
              const people = currentPlot.people.map((person, index) => {
                const personLayer = person.layerIndex ?? index;
                return {
                  ...person,
                  layerIndex: personLayer > layerIndex ? personLayer - 1 : personLayer,
                };
              });
              return {
                ...currentPlot,
                people,
                layerCount: nextLayerCount,
                layerStatuses,
                status: layerStatuses[0] ?? 'available',
                name: getGraveLayerPerson({ people }, 0)?.name ?? '',
                restingCount: people.length || null,
              };
            }),
          }
          : map,
      ),
    );
    setSelectedLayerIndex(Math.min(layerIndex, nextLayerCount - 1));
  };

  const restoreMapRevision = async (revision: SharedMapRevision) => {
    if (!window.confirm(
      `Restore the cemetery map saved on ${new Date(revision.changedAt).toLocaleString()} by ${revision.changedBy}? Current map data will be replaced.`,
    )) {
      return;
    }

    setRestoringRevisionId(revision.id);
    try {
      const response = await fetch('/api/admin/cemetery-layout', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          revisionId: revision.id,
          expectedUpdatedAt: updatedAtRef.current,
        }),
      });
      const result = await readSharedMapResponse(response);
      if (typeof result.updatedAt !== 'string') {
        throw new Error('The shared map service did not return a version.');
      }

      const currentResponse = await fetch('/api/admin/cemetery-layout', { cache: 'no-store' });
      const current = await readSharedMapResponse(currentResponse);
      const currentMaps = normalizeLegacyCemeteryLandmarks(current.maps);
      if (!isCemeteryMaps(currentMaps) || typeof current.updatedAt !== 'string') {
        throw new Error('Restored shared map data has an unexpected format.');
      }

      const restoredMaps = restoreMapsWithLowerCemeteryPlots(currentMaps);
      updatedAtRef.current = current.updatedAt;
      skipNextSaveRef.current = true;
      setMaps(restoredMaps);
      setHistory(readSharedMapHistory(current.history));
      setHistoryError('');
      setStorageError('');
      setSaveStatus('saved');
    } catch (error) {
      saveBlockedRef.current = true;
      setStorageReady(false);
      setSaveStatus('error');
      setStorageError(
        error instanceof Error
          ? `Could not restore the selected revision: ${error.message}`
          : 'Could not restore the selected revision.',
      );
    } finally {
      setRestoringRevisionId(null);
    }
  };

  const openPersonEditor = (plot: GravePlot, person?: GravePerson, targetLayerIndex?: number) => {
    setSelectedPlotId(plot.id);
    if (person) {
      const personIndex = plot.people.findIndex(current => current.id === person.id);
      setSelectedLayerIndex(Math.max(0, person.layerIndex ?? personIndex));
    }
    const layerIndex = person
      ? person.layerIndex ?? plot.people.findIndex(current => current.id === person.id)
      : targetLayerIndex ?? selectedLayerIndex;
    if (!person) setSelectedLayerIndex(layerIndex);
    setGraveDetailsDraft({
      plotId: plot.id,
      layerIndex,
      label: plot.label,
      status: 'occupied',
    });
    setPersonDraft(person ?? {
      id: `${plot.id}-person-${Date.now()}`,
      name: '',
      birthDate: '',
      deathDate: '',
      photoDataUrl: '',
      memorialText: '',
      layerIndex,
    });
    setFormError('');
    setPhotoError('');
  };

  const savePerson = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeMap || !selectedPlot || !personDraft) return;
    if (!personDraft.name.trim()) {
      if (graveDetailsDraft) {
        saveEmptyGraveDetails();
        return;
      }
      setFormError('Enter the person’s name.');
      return;
    }
    if (graveDetailsDraft && !graveDetailsDraft.label.trim()) {
      setFormError('Enter a grave label.');
      return;
    }

    const existingPerson = selectedPlot.people.find(person => person.id === personDraft.id);
    const layerIndex = personDraft.layerIndex ??
      (existingPerson
        ? existingPerson.layerIndex ?? selectedPlot.people.indexOf(existingPerson)
        : activeLayerIndex);
    setSelectedLayerIndex(layerIndex);
    setMaps(current =>
      current.map(map =>
        map.id === activeMap.id
          ? {
            ...map,
            plots: map.plots.map(plot =>
              plot.id === selectedPlot.id
                ? (() => {
                  const existingIndex = plot.people.findIndex(person => person.id === personDraft.id);
                  const people = [...plot.people];
                  const savedPerson = {
                    ...personDraft,
                    name: personDraft.name.trim(),
                    memorialText: personDraft.memorialText?.trim() ?? '',
                    layerIndex,
                  };
                  if (existingIndex < 0) people.push(savedPerson);
                  else people[existingIndex] = savedPerson;
                  const layerCount = Math.max(getGraveLayerCount(plot), layerIndex + 1);
                  const layerStatuses = Array.from(
                    { length: layerCount },
                    (_, index) => getGraveLayerStatus(plot, index),
                  );
                  layerStatuses[layerIndex] = 'occupied';
                  return {
                    ...plot,
                    ...(graveDetailsDraft?.plotId === plot.id
                      ? { label: graveDetailsDraft.label.trim() }
                      : {}),
                    people,
                    layerCount,
                    layerStatuses,
                    status: layerStatuses[0] ?? 'available',
                    name: getGraveLayerPerson({ people }, 0)?.name ?? '',
                    restingCount: people.length || null,
                  };
                })()
                : plot,
            ),
          }
          : map,
      ),
    );
    setPersonDraft(null);
    setGraveDetailsDraft(null);
    setFormError('');
  };

  const deletePerson = (plot: GravePlot, person: GravePerson) => {
    const deletedPersonIndex = plot.people.findIndex(currentPerson => currentPerson.id === person.id);
    const layerIndex = person.layerIndex ?? deletedPersonIndex;
    const graveLabel = getGraveLayerLabel(plot.label, layerIndex);
    if (!activeMap || !window.confirm(`Delete ${person.name}'s record from Grave ${graveLabel}?`)) return;
    setSelectedLayerIndex(layerIndex);
    setMaps(current =>
      current.map(map =>
        map.id === activeMap.id
          ? {
            ...map,
            plots: map.plots.map(currentPlot => {
              if (currentPlot.id !== plot.id) return currentPlot;
              const people = currentPlot.people.filter(currentPerson => currentPerson.id !== person.id);
              const layerStatuses = Array.from(
                { length: getGraveLayerCount(currentPlot) },
                (_, index) => getGraveLayerStatus(currentPlot, index),
              );
              layerStatuses[layerIndex] = 'available';
              return {
                ...currentPlot,
                people,
                layerStatuses,
                status: layerStatuses[0] ?? 'available',
                name: getGraveLayerPerson({ people }, 0)?.name ?? '',
                restingCount: people.length || null,
              };
            }),
          }
          : map,
      ),
    );
  };

  const uploadPersonPhoto = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';

    if (!file.type.startsWith('image/')) {
      setPhotoError('Choose an image file.');
      return;
    }
    if (file.size > 10_000_000) {
      setPhotoError('Choose an image smaller than 10 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setPhotoError('Could not read the selected image.');
        return;
      }
      const rawDataUrl = reader.result;
      // Compress uploaded photo cleanly (max 640px JPEG ~30-45KB) so map saves stay fast & under storage limits
      const img = new window.Image();
      img.onload = () => {
        try {
          const maxDim = 640;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const targetW = Math.max(1, Math.round((img.width || maxDim) * scale));
          const targetH = Math.max(1, Math.round((img.height || maxDim) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            setPersonDraft(current => current ? { ...current, photoDataUrl: rawDataUrl } : current);
            setPhotoError('');
            return;
          }
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          const compressed = canvas.toDataURL('image/jpeg', 0.76);
          const candidateDataUrl = compressed.length < rawDataUrl.length ? compressed : rawDataUrl;
          // Show instant preview, then upload to Vercel Blob so map JSON stays tiny (~120 KB)
          setPersonDraft(current => current ? { ...current, photoDataUrl: candidateDataUrl } : current);
          setPhotoError('');
          void fetch('/api/admin/grave-photos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dataUrl: candidateDataUrl }),
          })
            .then(async res => {
              const data = await res.json().catch(() => null);
              if (res.ok && data?.success && typeof data.url === 'string') {
                setPersonDraft(current =>
                  current && current.photoDataUrl === candidateDataUrl
                    ? { ...current, photoDataUrl: data.url }
                    : current,
                );
              }
            })
            .catch(() => {
              // Keep compressed base64 fallback seamlessly
            });
        } catch {
          setPersonDraft(current => current ? { ...current, photoDataUrl: rawDataUrl } : current);
          setPhotoError('');
        }
      };
      img.onerror = () => {
        setPersonDraft(current => current ? { ...current, photoDataUrl: rawDataUrl } : current);
        setPhotoError('');
      };
      img.src = rawDataUrl;
    };
    reader.onerror = () => setPhotoError('Could not read the selected image.');
    reader.readAsDataURL(file);
  };

  const addMap = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newMapName.trim();
    if (!name) {
      setFormError('Enter a cemetery name.');
      return;
    }

    const id = `cemetery-${Date.now()}`;
    const newMap: CemeteryMap = {
      id,
      name,
      publicationStatus: 'creating',
      plots: [],
      roads: getDefaultCemeteryRoads(),
      ground: { width: MAP_WIDTH, height: DEFAULT_MAP_GROUND_HEIGHT },
      sectionGridCellWidth: CEMETERY_SECTION_GRID_CELL_WIDTH,
      sectionGridCellHeight: CEMETERY_SECTION_GRID_CELL_HEIGHT,
    };
    setMaps(current => [...current, newMap]);
    setActiveMapId(id);
    setNewMapName('');
    setFormError('');
    setIsAddingMap(false);
  };

  const selectMap = (map: CemeteryMap) => {
    if (map.id === activeMap.id) {
      setIsMapPickerOpen(false);
      mapPickerTriggerRef.current?.focus();
      return;
    }
    setIsMapPickerOpen(false);
    setIsSwitchingMap(true);
    if (mapSwitchTimerRef.current !== null) window.clearTimeout(mapSwitchTimerRef.current);
    mapSwitchTimerRef.current = window.setTimeout(() => {
      setActiveMapId(map.id);
      setSelectedPlotId(null);
      setSelectedLayerIndex(0);
      setIsMapEditing(false);
      setIsAddingPlot(false);
      setIsAddingRoad(false);
      setIsAddingLandmark(false);
      setIsAddingSection(false);
      setPersonDraft(null);
      setSearch('');
      setSearchError('');
      setFormError('');
      setIsSwitchingMap(false);
      mapSwitchTimerRef.current = null;
      mapPickerTriggerRef.current?.focus();
    }, 420);
  };

  const renameMap = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = renamedMapName.trim();
    if (!name) {
      setFormError('Enter a cemetery name.');
      return;
    }

    setMaps(current =>
      current.map(map => map.id === activeMap.id
        ? { ...map, name, publicationStatus: renamedPublicationStatus }
        : map),
    );
    setIsRenamingMap(false);
    setRenamedMapName('');
    setRenamedPublicationStatus('published');
    setFormError('');
  };

  const findGrave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = search.trim().toLocaleLowerCase().replace(/^grave\s*/i, '');
    if (!query) {
      setSearchError('Enter a grave label or name to search.');
      return;
    }

    const subgraveMatch = /^(.+)\.(\d+)$/.exec(query);
    const matchedLayerIndex = subgraveMatch ? Number(subgraveMatch[2]) : 0;
    const baseQuery = subgraveMatch?.[1] ?? query;
    const match =
      visiblePlots.find(plot =>
        getGraveLayerLabel(plot.label, matchedLayerIndex).toLocaleLowerCase() === query,
      ) ??
      visiblePlots.find(plot =>
        plot.label.toLocaleLowerCase() === baseQuery || plot.id.toLocaleLowerCase() === query,
      ) ??
      visiblePlots.find(plot =>
        plot.people.some(person => person.name.toLocaleLowerCase() === query),
      ) ??
      visiblePlots.find(plot =>
        plot.label.toLocaleLowerCase().includes(query) ||
        plot.id.toLocaleLowerCase().includes(query) ||
        plot.name.toLocaleLowerCase().includes(query) ||
        plot.people.some(person => person.name.toLocaleLowerCase().includes(query)),
      );
    if (!match) {
      setSearchError('No graves match your search.');
      return;
    }
    setSearchError('');
    selectPlot(match);
    const matchedPersonIndex = match.people.findIndex(person =>
      person.name.toLocaleLowerCase().includes(query),
    );
    setSelectedLayerIndex(
      subgraveMatch ? matchedLayerIndex : Math.max(0, match.people[matchedPersonIndex]?.layerIndex ?? matchedPersonIndex),
    );
    setIsSearchOpen(false);
    selectedGravePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  if (!storageReady) {
    return (
      <main className={styles.page}>
        {storageError ? (
          <div className={styles.noticeError} role="alert">
            <p>{storageError}</p>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => window.location.reload()}
            >
              Reload shared data
            </button>
          </div>
        ) : (
          <p className={styles.storageStatus} role="status">Loading shared cemetery map…</p>
        )}
      </main>
    );
  }
  if (!activeMap) return null;

  const availableGraveInventory = (
    <div className={styles.availableGraveInventory}>
      <header className={styles.availableGraveInventoryHeader}>
        <div className={styles.availableGraveHeading}>
          <span className={styles.availableGraveEyebrow}>GRAVE INVENTORY</span>
          <h2>
            {graveStatusFilter === 'all'
              ? 'All graves'
              : `${PLOT_STATUS_LABELS[graveStatusFilter]} graves`}
          </h2>
          <p>Select a space to view it on the map or add a resident. Status filters also highlight matching plots.</p>
        </div>
        <div className={styles.availableGraveHeaderActions} role="group" aria-label="Inventory actions">
          <button
            type="button"
            className={styles.findAvailableGraveButton}
            onClick={focusNextAvailableGrave}
            disabled={!availableGraves.length}
            title="Focus the next available grave by label"
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
              <circle cx="8.5" cy="8.5" r="5.25" />
              <path d="m12.5 12.5 4 4M8.5 6v5M6 8.5h5" />
            </svg>
            Find next available
            <span>{availableGraves.length}</span>
          </button>
          <button
            type="button"
            className={styles.exportGraveInventoryButton}
            onClick={exportGraveInventoryCsv}
            disabled={!filteredGraveInventory.length}
            aria-label={`Export ${filteredGraveInventory.length} filtered grave spaces as CSV`}
            title={`Export ${filteredGraveInventory.length} filtered grave spaces as CSV`}
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
              <path d="M10 2.5v9m0 0 3.5-3.5M10 11.5 6.5 8" />
              <path d="M3.5 12.5v4h13v-4" />
            </svg>
            Export CSV
            <span>{filteredGraveInventory.length}</span>
          </button>
        </div>
      </header>
      <div className={styles.availableGraveToolbar}>
        <label className={styles.availableGraveSearch}>
          <span>Search inventory</span>
          <span className={styles.availableGraveSearchField}>
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
              <circle cx="8.75" cy="8.75" r="5.75" />
              <path d="m13 13 4 4" />
            </svg>
            <input
              type="search"
              value={availableGraveSearch}
              onChange={event => setAvailableGraveSearch(event.currentTarget.value)}
              placeholder="Search by grave number"
              aria-label="Search grave inventory"
            />
          </span>
        </label>
        {!selectedPlot && (
          <label className={`${styles.plotStatusControl} ${styles.availableGraveFilterControl}`}>
            <span>Status</span>
            <select
              className={styles.plotStatusSelect}
              value={graveStatusFilter}
              onChange={event => {
                const status = event.target.value;
                if (status === 'all' || isGravePlotStatus(status)) {
                  setGraveStatusFilter(status);
                }
              }}
              aria-label="Filter graves by status"
            >
              <option value="all">All</option>
              {PLOT_STATUS_OPTIONS.map(status => (
                <option key={status} value={status}>{PLOT_STATUS_LABELS[status]}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className={styles.availableGraveList} role="list" aria-label="Available grave spaces">
        {filteredGraveInventory.length ? filteredGraveInventory.map(grave => (
          <div
            className={`${styles.availableGraveItem} ${selectedPlotId === grave.plot.id && activeLayerIndex === grave.layerIndex
              ? styles.availableGraveItemSelected
              : ''
              }`}
            data-status={grave.status}
            key={`${grave.plot.id}:${grave.layerIndex}`}
            role="listitem"
          >
            <div className={styles.availableGraveItemInfo}>
              <div className={styles.availableGraveItemText}>
                <strong>Grave {grave.label}</strong>
                <span className={styles.availableGraveItemStatus}>
                  <i />
                  {PLOT_STATUS_LABELS[grave.status]}
                </span>
              </div>
            </div>
            <div className={styles.availableGraveActions}>
              <button
                type="button"
                className={styles.availableGraveViewButton}
                onClick={() => focusAvailableGrave(grave.plot, grave.layerIndex)}
                aria-pressed={selectedPlotId === grave.plot.id && activeLayerIndex === grave.layerIndex}
              >
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                  <path d="M3.5 5.25 7.25 3.5l5.5 2 3.75-1.75v11l-3.75 1.75-5.5-2L3.5 16.25v-11Z" />
                  <path d="M7.25 3.5v11m5.5-9v11" />
                </svg>
                View on map
              </button>
              {grave.status === 'available' && (
                <button
                  type="button"
                  className={styles.availableGraveAddButton}
                  onClick={() => openPersonEditor(grave.plot, undefined, grave.layerIndex)}
                >
                  <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                    <path d="M10 4v12M4 10h12" />
                  </svg>
                  Add person
                </button>
              )}
            </div>
          </div>
        )) : (
          <p className={styles.availableGraveEmpty}>
            {availableGraveSearch.trim() || graveStatusFilter !== 'all'
              ? 'No graves match the selected filters.'
              : 'No graves on this map.'}
          </p>
        )}
      </div>
    </div>
  );

  return (
    <main className={styles.page}>
      <div className={styles.overviewRow}>
        <div className={styles.overviewDetails}>
          <header className={styles.header}>
            <div>
              <span className={styles.headerEyebrow}>CEMETERY MAP</span>
              <div className={styles.titleRow}>
                <h1>{activeMap.name}</h1>
                <span
                  className={`${styles.publicationBadge} ${activeMap.publicationStatus === 'creating'
                    ? styles.publicationBadgeCreating
                    : styles.publicationBadgePublished
                    }`}
                >
                  <i aria-hidden="true" />
                  {activeMap.publicationStatus === 'creating' ? 'Creating' : 'Published'}
                </span>
              </div>
              <p>Manage grave locations and occupancy</p>
            </div>
            <div className={styles.headerActions} />
          </header>
          <div
            className={`${styles.storageStatus} ${saveStatus === 'error'
              ? styles.storageStatusError
              : saveStatus === 'saving' || isMapEditing
                ? styles.storageStatusPending
                : styles.storageStatusSaved
              }`}
            role="status"
            aria-live="polite"
          >
            <span className={styles.storageStatusIcon} aria-hidden="true">
              {saveStatus === 'error' ? '!' : saveStatus === 'saving' || isMapEditing ? '•' : '✓'}
            </span>
            <span>
              {isMapEditing
                ? hasDraftChanges
                  ? 'Unsaved changes'
                  : 'Edit mode'
                : saveStatus === 'saving'
                  ? 'Saving changes'
                  : saveStatus === 'error'
                    ? 'Changes could not be saved'
                    : 'All changes synced'}
            </span>
          </div>
        </div>

        <section className={styles.statsGrid} aria-label="Map summary">
          <div className={styles.summaryHeading}>
            <span>MAP SUMMARY</span>
            <strong><i aria-hidden="true" />{occupiedRate}% occupied</strong>
          </div>
          <div
            className={styles.summaryProgress}
            role="progressbar"
            aria-label="Occupied plots"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={occupiedRate}
          >
            <span style={{ width: `${occupiedRate}%` }} />
          </div>
          <div className={styles.summaryStatusFilters} role="group" aria-label="Filter map by grave status">
            <button
              type="button"
              className={`${styles.summaryStatusFilter} ${graveStatusFilter === 'reserved' ? styles.summaryStatusFilterActive : ''}`}
              onClick={() => filterGravesByStatus('reserved')}
              aria-pressed={graveStatusFilter === 'reserved'}
              aria-label={`Filter to reserved graves, ${mapStats.reserved} reserved`}
            >
              <i className={`${styles.summaryStatusDot} ${styles.summaryStatusDotReserved}`} aria-hidden="true" />
              Reserved
              <strong>{mapStats.reserved}</strong>
            </button>
            <button
              type="button"
              className={`${styles.summaryStatusFilter} ${graveStatusFilter === 'maintenance' ? styles.summaryStatusFilterActive : ''}`}
              onClick={() => filterGravesByStatus('maintenance')}
              aria-pressed={graveStatusFilter === 'maintenance'}
              aria-label={`Filter to graves under maintenance, ${mapStats.maintenance} under maintenance`}
            >
              <i className={`${styles.summaryStatusDot} ${styles.summaryStatusDotMaintenance}`} aria-hidden="true" />
              Maintenance
              <strong>{mapStats.maintenance}</strong>
            </button>
          </div>
          <button
            type="button"
            className={`${styles.statCard} ${graveStatusFilter === 'all' ? styles.statCardActive : ''}`}
            onClick={() => filterGravesByStatus('all')}
            aria-pressed={graveStatusFilter === 'all'}
            aria-label={`Show all grave statuses, ${mapStats.total} total plots`}
            title="Show all grave statuses in the inventory and on the map"
          >
            <span className={styles.statIcon} aria-hidden="true">
              <MapPlotsGridIcon size={19} />
            </span>
            <span className={styles.statCardDetails}>
              <span className={styles.statCardLabel}>Total plots</span>
              <strong>{mapStats.total}</strong>
              <small>Registered spaces</small>
            </span>
          </button>
          <button
            type="button"
            className={`${styles.statCard} ${graveStatusFilter === 'occupied' ? styles.statCardActive : ''}`}
            onClick={() => filterGravesByStatus('occupied')}
            aria-pressed={graveStatusFilter === 'occupied'}
            aria-label={`Filter to occupied graves, ${mapStats.occupied} occupied`}
            title="Highlight occupied graves in the inventory and on the map"
          >
            <span className={styles.statIcon} aria-hidden="true">
              <PlotOccupiedIcon size={19} />
            </span>
            <span className={styles.statCardDetails}>
              <span className={styles.statCardLabel}>Occupied</span>
              <strong>{mapStats.occupied}</strong>
              <small>{occupiedRate}% of total plots</small>
            </span>
          </button>
          <button
            type="button"
            className={`${styles.statCard} ${graveStatusFilter === 'available' ? styles.statCardActive : ''}`}
            onClick={() => filterGravesByStatus('available')}
            aria-pressed={graveStatusFilter === 'available'}
            aria-label={`Filter to available graves, ${mapStats.available} available`}
            title="Highlight available graves in the inventory and on the map"
          >
            <span className={styles.statIcon} aria-hidden="true">
              <PlotAvailableIcon size={19} />
            </span>
            <span className={styles.statCardDetails}>
              <span className={styles.statCardLabel}>Available</span>
              <strong>{mapStats.available}</strong>
              <small>{availableRate}% of total plots</small>
            </span>
          </button>
        </section>
      </div>

      <nav className={styles.viewTabs} role="tablist" aria-label="Cemetery map views">
        <button
          type="button"
          role="tab"
          aria-selected={activeViewTab === 'layout'}
          aria-controls="map-layout-panel"
          className={`${styles.viewTab} ${activeViewTab === 'layout' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveViewTab('layout')}
        >
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="m2.5 5 5-2 5 2 5-2v12l-5 2-5-2-5 2V5Z" />
            <path d="M7.5 3v12m5-10v12" />
          </svg>
          Map layout
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeViewTab === 'history'}
          aria-controls="map-history-panel"
          className={`${styles.viewTab} ${activeViewTab === 'history' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveViewTab('history')}
        >
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="M10 5v5l3.5 2" />
            <path d="M4.2 7A6.5 6.5 0 1 1 3.5 12" />
            <path d="M3 4v4h4" />
          </svg>
          Change history
          <span className={styles.viewTabCount}>{history.length}</span>
        </button>
        <button
          type="button"
          className={styles.viewAddMapButton}
          disabled={isMapEditing}
          onClick={() => {
            setFormError('');
            setPersonDraft(null);
            setIsAddingMap(true);
          }}
        >
          <span aria-hidden="true">＋</span>
          Add cemetery map
        </button>
      </nav>

      {activeViewTab === 'layout' && (
        <section
          id="map-layout-panel"
          role="tabpanel"
          className={styles.workspace}
        >
          <div className={styles.mapPanel}>
            <div className={styles.panelHeader}>
              <div className={styles.panelHeading}>
                <span className={styles.panelEyebrow}>MAP VIEW</span>
                <div className={styles.panelTitleRow}>
                  <h2>{activeMap.name}</h2>
                  <button
                    type="button"
                    className={styles.renameMapButton}
                    disabled={isMapEditing}
                    onClick={() => {
                      setRenamedMapName(activeMap.name);
                      setRenamedPublicationStatus(activeMap.publicationStatus ?? 'published');
                      setFormError('');
                      setIsRenamingMap(true);
                    }}
                    aria-label={`Edit ${activeMap.name}`}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M11.5 2.5a1.4 1.4 0 0 1 2 2L5 13l-3 1 1-3 8.5-8.5Z" />
                      <path d="m10.5 3.5 2 2" />
                    </svg>
                    Edit
                  </button>
                </div>
                <p>{activeMap.name} · Search a grave, then explore the floorplan.</p>
              </div>
              <button
                ref={mapPickerTriggerRef}
                type="button"
                className={styles.selectMapButton}
                disabled={isMapEditing}
                onClick={() => setIsMapPickerOpen(true)}
                aria-haspopup="dialog"
                aria-expanded={isMapPickerOpen}
              >
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                  <path d="m2.5 5 5-2 5 2 5-2v12l-5 2-5-2-5 2V5Z" />
                  <path d="M7.5 3v12m5-10v12" />
                </svg>
                SELECT MAP
              </button>
            </div>
            <CemeteryVectorMap
              key={activeMap.id}
              cemeteryName={activeMap.name}
              plots={activeMap.plots.map(plot => ({ ...plot, peopleCount: plot.people.length }))}
              roads={activeMap.roads ?? getDefaultCemeteryRoads()}
              landmarks={activeMap.landmarks ?? []}
              sections={activeMap.sections ?? []}
              sectionGridCellWidth={activeMap.sectionGridCellWidth ?? CEMETERY_SECTION_GRID_CELL_WIDTH}
              sectionGridCellHeight={activeMap.sectionGridCellHeight ?? CEMETERY_SECTION_GRID_CELL_HEIGHT}
              onSectionGridCellSizeChange={updateSectionGridCellSize}
              groundWidth={activeMap.ground?.width ?? MAP_WIDTH}
              groundHeight={activeMap.ground?.height ?? MAP_HEIGHT}
              onResizeGround={resizeMapGround}
              visiblePlotIds={visiblePlotIds}
              selectedPlotId={selectedPlotId}
              selectedPlotLabel={selectedPlot?.label ?? null}
              focusPlotRequest={focusPlotRequest}
              isLowerCemetery={activeMap.id === LOWER_CEMETERY_ID}
              isEditing={isMapEditing}
              hasDraftChanges={hasDraftChanges}
              isSaveDecisionOpen={isSaveDecisionOpen}
              canUndo={undoRedoAvailability.canUndo}
              canRedo={undoRedoAvailability.canRedo}
              isAddingPlot={isAddingPlot}
              isAddingRoad={isAddingRoad}
              isAddingLandmark={isAddingLandmark}
              isAddingSection={isAddingSection}
              landmarkType={landmarkType}
              onSelectPlot={selectPlot}
              onClearPlotSelection={clearPlotSelection}
              onRenamePlot={renamePlot}
              onPlotPositionChange={updatePlotPosition}
              onPlotLayerCountChange={updatePlotLayerCount}
              onPlotPositionsChange={updatePlotPositions}
              onReorderPlot={reorderPlot}
              onAddPlot={addGraveAtPosition}
              onRoadsChange={updateRoads}
              onLandmarksChange={updateLandmarks}
              onSectionsChange={updateSections}
              onReorderRoad={reorderRoad}
              onAddRoad={addRoad}
              onAddLandmark={addLandmark}
              onAddSection={addSection}
              onDeleteSelectedPlots={deleteEmptyGraves}
              onToggleEditing={isMapEditing ? requestFinishMapEditing : enterMapEditing}
              onSaveChanges={saveMapEdits}
              onDiscardChanges={discardMapEdits}
              onContinueEditing={() => setIsSaveDecisionOpen(false)}
              onUndo={undoMapEdit}
              onRedo={redoMapEdit}
              onToggleAddingPlot={() => {
                setIsAddingRoad(false);
                setIsAddingLandmark(false);
                setIsAddingSection(false);
                setIsAddingPlot(current => !current);
              }}
              onToggleAddingRoad={() => {
                setIsAddingPlot(false);
                setIsAddingLandmark(false);
                setIsAddingSection(false);
                setIsAddingRoad(current => !current);
              }}
              onToggleAddingLandmark={() => {
                setIsAddingPlot(false);
                setIsAddingRoad(false);
                setIsAddingSection(false);
                setIsAddingLandmark(current => !current);
              }}
              onToggleAddingSection={() => {
                setIsAddingPlot(false);
                setIsAddingRoad(false);
                setIsAddingLandmark(false);
                setIsAddingSection(current => !current);
              }}
              onLandmarkTypeChange={setLandmarkType}
              onSelectTool={() => {
                setIsAddingPlot(false);
                setIsAddingRoad(false);
                setIsAddingLandmark(false);
              }}
              mapOverlay={
                <div
                  className={styles.mapSearchOverlay}
                  data-map-control="true"
                  onPointerDown={event => event.stopPropagation()}
                >
                  <form
                    className={`${styles.mapSearch} ${isSearchOpen ? styles.mapSearchOpen : ''}`}
                    onSubmit={findGrave}
                    onKeyDown={event => {
                      if (event.key === 'Escape') {
                        setIsSearchOpen(false);
                        setSearchError('');
                      }
                    }}
                  >
                    {isSearchOpen && (
                      <input
                        ref={searchInputRef}
                        type="search"
                        value={search}
                        onChange={event => {
                          setSearch(event.target.value);
                          setSearchError('');
                        }}
                        placeholder="Search grave number or name"
                        aria-label="Search grave number or name"
                      />
                    )}
                    {isSearchOpen && search && (
                      <button
                        type="button"
                        className={styles.clearSearch}
                        onClick={() => {
                          setSearch('');
                          setSearchError('');
                          searchInputRef.current?.focus();
                        }}
                        aria-label="Clear search"
                      >
                        ×
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.findButton}
                      onClick={() => {
                        setIsSearchOpen(open => !open);
                        setSearchError('');
                      }}
                      aria-label={isSearchOpen ? 'Close grave search' : 'Open grave search'}
                      aria-expanded={isSearchOpen}
                      title={isSearchOpen ? 'Close grave search' : 'Search graves'}
                    >
                      <svg
                        className={styles.searchIcon}
                        aria-hidden="true"
                        viewBox="0 0 20 20"
                        fill="none"
                      >
                        <circle cx="8.75" cy="8.75" r="5.75" />
                        <path d="m13 13 4 4" />
                      </svg>
                    </button>
                  </form>
                  {searchError && <p className={styles.mapSearchError} role="status">{searchError}</p>}
                </div>
              }
            />
            <div className={styles.mapFooter}>
              <span><i className={`${styles.statusLegendDot} ${styles.statusLegendAvailable}`} /> Available</span>
              <span><i className={`${styles.statusLegendDot} ${styles.statusLegendOccupied}`} /> Occupied</span>
              <span><i className={`${styles.statusLegendDot} ${styles.statusLegendReserved}`} /> Reserved</span>
              <span><i className={`${styles.statusLegendDot} ${styles.statusLegendMaintenance}`} /> Maintenance</span>
              <span><i className={styles.selectedLegendDot} /> Selected location</span>
            </div>
          </div>

          <aside ref={selectedGravePanelRef} className={styles.plotPanel}>
            <section
              className={`${styles.selectedGrave} ${!selectedPlot ? styles.selectedGraveInventory : ''
                }`}
              aria-live="polite"
            >
              {selectedPlot ? (
                <>
                  <div className={styles.selectedGraveHeader}>
                    {activeLayerStatus !== 'available' && (
                      <button
                        type="button"
                        className={styles.availableGraveBrowseButton}
                        onClick={() => {
                          setGraveStatusFilter('available');
                          clearPlotSelection();
                        }}
                      >
                        Browse available ({availableGraves.length})
                      </button>
                    )}
                    {selectedPlot.people.length > 0 && (
                      <button
                        type="button"
                        className={styles.addPersonButton}
                        onClick={() => openPersonEditor(selectedPlot, undefined, activeLayerIndex)}
                      >
                        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                          <path d="M10 4v12M4 10h12" />
                        </svg>
                        Add another person
                      </button>
                    )}
                  </div>
                  {activeLayerPerson ? (
                    <>
                      <div className={styles.peopleList}>
                        <article className={styles.personCard} key={activeLayerPerson.id}>
                          <button
                            type="button"
                            className={styles.personPhotoButton}
                            onClick={event => {
                              photoTriggerRef.current = event.currentTarget;
                              setPhotoPreview({
                                src: activeLayerPerson.photoDataUrl || DEFAULT_GRAVE_IMAGE,
                                alt: activeLayerPerson.photoDataUrl
                                  ? `Photo of ${activeLayerPerson.name || 'resident'}`
                                  : `Default grave image for ${activeLayerPerson.name || 'resident'}`,
                              });
                            }}
                            aria-label={`View image for ${activeLayerPerson.name || 'resident'}`}
                            title="View full-size image"
                          >
                            <Image
                              className={`${styles.personPhoto} ${activeLayerPerson.photoDataUrl ? '' : styles.defaultPersonPhoto}`}
                              src={activeLayerPerson.photoDataUrl || DEFAULT_GRAVE_IMAGE}
                              alt=""
                              fill
                              sizes="(max-width: 800px) 40vw, 18vw"
                              unoptimized
                            />
                            <span className={styles.personPhotoLabel}>
                              {activeLayerPerson.photoDataUrl ? 'Resident photo' : 'Memorial image'}
                            </span>
                            <span className={styles.photoViewHint}>View photo</span>
                          </button>
                          <div className={styles.personInfo}>
                            <div className={styles.personDataHeading}>
                              <span className={styles.personGraveLabel}>
                                {getGraveLayerLabel(selectedPlot.label, activeLayerIndex)}
                              </span>
                              <span className={styles.memorialFixedText}>IN LOVING MEMORY OF</span>
                              <strong className={styles.memorialPersonName}>{activeLayerPerson.name || 'Name not entered'}</strong>
                            </div>
                            <div className={styles.personData}>
                              <span>
                                <small>Born</small>
                                <strong>{formatPersonDate(activeLayerPerson.birthDate)}</strong>
                              </span>
                              <span>
                                <small>Died</small>
                                <strong>{formatPersonDate(activeLayerPerson.deathDate)}</strong>
                              </span>
                            </div>
                            {activeLayerPerson.memorialText?.trim() && (
                              <div className={styles.memorialHeading}>
                                <p className={styles.memorialText}>{activeLayerPerson.memorialText.trim()}</p>
                              </div>
                            )}
                            <div className={styles.personActions}>
                              <button
                                type="button"
                                className={`${styles.personAction} ${styles.editAction}`}
                                onClick={() => openPersonEditor(selectedPlot, activeLayerPerson)}
                              >
                                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                                  <path d="m12.8 4.2 3 3M5 15l.7-3.4L13.5 3.8a1.8 1.8 0 0 1 2.6 2.6l-7.7 7.8L5 15Z" />
                                  <path d="M11 15h5" />
                                </svg>
                                Edit
                              </button>
                              <button
                                type="button"
                                className={`${styles.personAction} ${styles.deleteAction}`}
                                onClick={() => deletePerson(selectedPlot, activeLayerPerson)}
                              >
                                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                                  <path d="M4.5 6h11M8 6V4h4v2m2.5 0-.7 10H6.2L5.5 6m3 3v4m3-4v4" />
                                </svg>
                                Delete
                              </button>
                            </div>
                          </div>
                        </article>
                        {activeLayerPeople.slice(1).map((resident, residentIndex) => (
                          <article className={styles.personCard} key={resident.id}>
                            <div className={styles.personInfo}>
                              <div className={styles.personDataHeading}>
                                <span className={styles.personGraveLabel}>
                                  PERSON {residentIndex + 2} · {getGraveLayerLabel(selectedPlot.label, activeLayerIndex)}
                                </span>
                                <span className={styles.memorialFixedText}>IN LOVING MEMORY OF</span>
                                <strong className={styles.memorialPersonName}>{resident.name || 'Name not entered'}</strong>
                              </div>
                              <div className={styles.personData}>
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
                                <div className={styles.memorialHeading}>
                                  <p className={styles.memorialText}>{resident.memorialText.trim()}</p>
                                </div>
                              )}
                              <div className={styles.personActions}>
                                <button
                                  type="button"
                                  className={`${styles.personAction} ${styles.editAction}`}
                                  onClick={() => openPersonEditor(selectedPlot, resident)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className={`${styles.personAction} ${styles.deleteAction}`}
                                  onClick={() => deletePerson(selectedPlot, resident)}
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          </article>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div
                      className={`${styles.personCard} ${styles.emptyLayerCard}`}
                      data-status={activeLayerStatus}
                    >
                      <div className={styles.emptyLayerPhoto}>
                        <Image
                          className={styles.defaultPersonPhoto}
                          src={DEFAULT_GRAVE_IMAGE}
                          alt=""
                          fill
                          sizes="(max-width: 800px) 90vw, 28vw"
                          unoptimized
                        />
                        <span className={styles.personPhotoLabel}>Memorial image</span>
                      </div>
                      <div className={`${styles.personInfo} ${styles.emptyLayerContent}`}>
                        <span className={styles.personGraveLabel}>
                          {getGraveLayerLabel(selectedPlot.label, activeLayerIndex)}
                        </span>
                        <span className={styles.memorialFixedText}>
                          {PLOT_STATUS_LABELS[activeLayerStatus].toUpperCase()}
                        </span>
                        <p className={styles.emptyLayerDescription}>
                          {activeLayerStatus === 'available'
                            ? 'Ready for a resident record.'
                            : `No resident record. This layer is ${PLOT_STATUS_LABELS[activeLayerStatus].toLowerCase()}.`}
                        </p>
                        <div
                          className={`${styles.personActions} ${styles.emptyLayerActions} ${selectedLayerCount === 1 ? styles.emptyLayerActionsSingle : ''
                            }`}
                        >
                          <button
                            type="button"
                            className={`${styles.personAction} ${styles.editAction}`}
                            onClick={() => openGraveDetailsEditor(selectedPlot, activeLayerIndex)}
                          >
                            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                              <path d="m12.8 4.2 3 3M5 15l.7-3.4L13.5 3.8a1.8 1.8 0 0 1 2.6 2.6l-7.7 7.8L5 15Z" />
                              <path d="M11 15h5" />
                            </svg>
                            Edit
                          </button>
                          {selectedLayerCount > 1 && (
                            <button
                              type="button"
                              className={`${styles.personAction} ${styles.deleteAction}`}
                              onClick={() => deleteEmptyGraveLayer(selectedPlot, activeLayerIndex)}
                              title="Delete this empty layer"
                            >
                              <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                                <path d="M4.5 6h11M8 6V4h4v2m2.5 0-.7 10H6.2L5.5 6m3 3v4m3-4v4" />
                              </svg>
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                  {selectedLayerCount > 1 && (
                    <nav className={styles.residentPagination} aria-label="Grave layers">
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
                </>
              ) : (
                availableGraveInventory
              )}
            </section>
          </aside>
        </section>
      )}

      {activeViewTab === 'history' && (
        <section
          id="map-history-panel"
          role="tabpanel"
          className={styles.historyTabPanel}
          aria-labelledby="map-history-title"
        >
          <header className={styles.historyTabHeader}>
            <div>
              <span>REVISION CONTROL</span>
              <h2 id="map-history-title">Map change history</h2>
              <p>{history.length} saved revisions · up to 30 retained</p>
            </div>
          </header>
          {historyError && <p className={styles.historyError} role="status">{historyError}</p>}
          <ol className={styles.historyList} id="map-history-list">
            {visibleHistory.length ? visibleHistory.map((revision, pageIndex) => {
              const revisionIndex = historyStartIndex + pageIndex;
              return (
                <li
                  className={`${styles.historyItem} ${revisionIndex === 0 ? styles.historyItemCurrent : ''}`}
                  key={revision.id}
                >
                  <span className={styles.historySequence} aria-hidden="true">
                    {String(revisionIndex + 1).padStart(2, '0')}
                  </span>
                  <div className={styles.historyItemDetails}>
                    <span className={styles.historyStatus}>
                      {revisionIndex === 0 ? 'CURRENT VERSION' : 'SAVED REVISION'}
                    </span>
                    <strong>{activeMap.name}</strong>
                    <time dateTime={revision.changedAt}>
                      {new Date(revision.changedAt).toLocaleString()}
                    </time>
                    <span>Changed by {revision.changedBy}</span>
                  </div>
                  <button
                    type="button"
                    className={`${styles.secondaryButton} ${styles.historyRestoreButton}`}
                    disabled={revisionIndex === 0 || restoringRevisionId !== null || isMapEditing}
                    onClick={() => void restoreMapRevision(revision)}
                  >
                    {restoringRevisionId === revision.id
                      ? 'Restoring…'
                      : revisionIndex === 0
                        ? 'Current'
                        : 'Restore'}
                  </button>
                </li>
              );
            }) : (
              <li className={styles.historyEmpty}>No saved revisions yet.</li>
            )}
          </ol>
          {history.length > 0 && (
            <footer className={styles.historyPagination} aria-label="History pagination">
              <p>
                Showing <strong>{historyStartIndex + 1}</strong>–<strong>{Math.min(historyStartIndex + historyPageSize, history.length)}</strong> of <strong>{history.length}</strong>
              </p>
              <div className={styles.historyPaginationControls}>
                <button
                  type="button"
                  aria-label="Previous history page"
                  disabled={safeHistoryPage === 1}
                  onClick={() => setHistoryPage(current => Math.max(1, current - 1))}
                >
                  ‹
                </button>
                {historyPageNumbers.map((page, index) =>
                  page === 'ellipsis' ? (
                    <span key={`ellipsis-${index}`} aria-hidden="true">…</span>
                  ) : (
                    <button
                      type="button"
                      key={page}
                      className={page === safeHistoryPage ? styles.historyPageActive : ''}
                      aria-current={page === safeHistoryPage ? 'page' : undefined}
                      onClick={() => setHistoryPage(page)}
                    >
                      {page}
                    </button>
                  ),
                )}
                <button
                  type="button"
                  aria-label="Next history page"
                  disabled={safeHistoryPage === historyTotalPages}
                  onClick={() => setHistoryPage(current => Math.min(historyTotalPages, current + 1))}
                >
                  ›
                </button>
              </div>
            </footer>
          )}
        </section>
      )}

      {(personDraft && selectedPlot || isAddingMap || isRenamingMap) && (
        <div
          className={styles.modalBackdrop}
          onMouseDown={event => {
            if (event.target === event.currentTarget) {
              setPersonDraft(null);
              setGraveDetailsDraft(null);
              setIsAddingMap(false);
              setIsRenamingMap(false);
              setFormError('');
              setPhotoError('');
            }
          }}
        >
          <section
            className={`${styles.modal} ${personDraft && selectedPlot ? styles.residentModal : ''}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="map-modal-title"
          >
            {personDraft && selectedPlot ? (
              <form className={styles.residentForm} onSubmit={savePerson}>
                <div className={styles.residentModalHeader}>
                  <div>
                    <span className={styles.modalEyebrow}>
                      {selectedPlot.people.some(person => person.id === personDraft.id)
                        ? `RESIDENT RECORD · ${activeMap.name}`
                        : `RESIDENT RECORD · ${activeMap.name}`}
                    </span>
                    <h2 id="map-modal-title">
                      {selectedPlot.people.some(person => person.id === personDraft.id)
                        ? 'Edit resident'
                        : 'Add resident'}
                    </h2>
                    <span className={styles.residentModalPlot}>
                      Grave {getGraveLayerLabel(
                        graveDetailsDraft?.label ?? selectedPlot.label,
                        personDraft.layerIndex ?? activeLayerIndex,
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`${styles.closeButton} ${styles.residentCloseButton}`}
                    onClick={() => {
                      setPersonDraft(null);
                      setGraveDetailsDraft(null);
                    }}
                    aria-label="Close"
                  >
                    ×
                  </button>
                </div>
                <div className={styles.residentFormBody}>
                  {graveDetailsDraft ? (
                    <>
                      <div className={styles.graveDetailsFields}>
                        <div>
                          <label className={styles.fieldLabel} htmlFor="grave-label">Grave label</label>
                          <input
                            id="grave-label"
                            className={styles.textInput}
                            value={graveDetailsDraft.label}
                            onChange={event => setGraveDetailsDraft({
                              ...graveDetailsDraft,
                              label: event.target.value,
                            })}
                            maxLength={80}
                            required
                          />
                        </div>
                        <div>
                          <label className={styles.fieldLabel} htmlFor="grave-status">Status</label>
                          <select
                            id="grave-status"
                            className={`${styles.textInput} ${styles.residentStatusSelect}`}
                            value={personDraft.name.trim() || selectedPlot.people.length > 0
                              ? 'occupied'
                              : graveDetailsDraft.status}
                            disabled
                            onChange={event => {
                              if (isGravePlotStatus(event.target.value)) {
                                setGraveDetailsDraft({
                                  ...graveDetailsDraft,
                                  status: event.target.value,
                                });
                              }
                            }}
                          >
                            {PLOT_STATUS_OPTIONS.map(status => (
                              <option key={status} value={status}>{PLOT_STATUS_LABELS[status]}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <p className={styles.fieldHint}>Changing this label updates all layers of this grave.</p>
                      <p className={styles.fieldHint}>A grave with a resident record is always marked Occupied.</p>
                    </>
                  ) : null}
                  <label className={styles.fieldLabel} htmlFor="resident-name">
                    Full name
                  </label>
                  <input
                    id="resident-name"
                    className={styles.textInput}
                    value={personDraft.name}
                    onChange={event => setPersonDraft({ ...personDraft, name: event.target.value })}
                    placeholder="Enter full name"
                    maxLength={160}
                    required={!graveDetailsDraft}
                  />
                  <label className={styles.fieldLabel} htmlFor="resident-memorial">
                    <span>Message</span>
                    <span className={styles.optionalLabel}>Optional</span>
                  </label>
                  <textarea
                    id="resident-memorial"
                    className={`${styles.textInput} ${styles.residentTextarea}`}
                    value={personDraft.memorialText ?? ''}
                    onChange={event => setPersonDraft({ ...personDraft, memorialText: event.target.value })}
                    placeholder="Enter an optional family message"
                    maxLength={240}
                  />
                  <div className={styles.dateFields}>
                    <div>
                      <label className={styles.fieldLabel} htmlFor="resident-birth-date">Birth date</label>
                      <input
                        id="resident-birth-date"
                        className={styles.textInput}
                        type="date"
                        value={personDraft.birthDate}
                        onChange={event => setPersonDraft({ ...personDraft, birthDate: event.target.value })}
                      />
                    </div>
                    <div>
                      <label className={styles.fieldLabel} htmlFor="resident-death-date">Death date</label>
                      <input
                        id="resident-death-date"
                        className={styles.textInput}
                        type="date"
                        value={personDraft.deathDate}
                        onChange={event => setPersonDraft({ ...personDraft, deathDate: event.target.value })}
                      />
                    </div>
                  </div>
                  <div className={styles.residentPhotoField}>
                    <div className={styles.residentPhotoHeading}>
                      <span className={styles.fieldLabel}>Resident photo</span>
                      <span className={styles.optionalLabel}>Optional</span>
                    </div>
                    <input
                      ref={photoUploadInputRef}
                      className={styles.visuallyHiddenInput}
                      type="file"
                      accept="image/*"
                      onChange={uploadPersonPhoto}
                      tabIndex={-1}
                      aria-hidden="true"
                    />
                    <input
                      ref={photoCaptureInputRef}
                      className={styles.visuallyHiddenInput}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={uploadPersonPhoto}
                      tabIndex={-1}
                      aria-hidden="true"
                    />
                    <div className={styles.residentPhotoActions}>
                      <button
                        type="button"
                        className={styles.residentPhotoOption}
                        onClick={() => {
                          setPhotoError('');
                          photoUploadInputRef.current?.click();
                        }}
                      >
                        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                          <path d="M10 13V3m0 0L6.5 6.5M10 3l3.5 3.5M4 11v5h12v-5" />
                        </svg>
                        Upload photo
                      </button>
                      <button
                        type="button"
                        className={styles.residentPhotoOption}
                        onClick={() => {
                          setPhotoError('');
                          photoCaptureInputRef.current?.click();
                        }}
                      >
                        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                          <path d="M3 6h3l1.2-2h5.6L14 6h3v10H3V6Z" />
                          <circle cx="10" cy="11" r="3" />
                        </svg>
                        Take photo
                      </button>
                    </div>
                    {personDraft.photoDataUrl && (
                      <div className={`${styles.photoPreview} ${styles.residentPhotoPreview}`}>
                        <Image
                          src={personDraft.photoDataUrl}
                          alt="Resident photo preview"
                          width={72}
                          height={82}
                          unoptimized
                        />
                        <div>
                          <strong>Photo attached</strong>
                          <span>Ready to save with this resident record.</span>
                        </div>
                        <button
                          type="button"
                          className={styles.removePhotoButton}
                          onClick={() => setPersonDraft({ ...personDraft, photoDataUrl: '' })}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                    {photoError && <p className={styles.formError} role="alert">{photoError}</p>}
                    <p className={styles.fieldHint}>
                      Images up to 1 MB are saved with the shared grave record.
                    </p>
                  </div>
                  {formError && <p className={styles.formError} role="alert">{formError}</p>}
                </div>
                <div className={`${styles.modalActions} ${styles.residentModalActions}`}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => {
                      setPersonDraft(null);
                      setGraveDetailsDraft(null);
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className={styles.primaryButton}>
                    {graveDetailsDraft && !personDraft.name.trim()
                      ? 'Save changes'
                      : selectedPlot.people.some(person => person.id === personDraft.id)
                        ? 'Save changes'
                        : 'Save resident'}
                  </button>
                </div>
              </form>
            ) : isRenamingMap ? (
              <form className={styles.editMapForm} onSubmit={renameMap}>
                <div className={styles.modalHeader}>
                  <div>
                    <span className={styles.modalEyebrow}>CEMETERY MAPS</span>
                    <h2 id="map-modal-title">Edit map details</h2>
                  </div>
                  <button
                    type="button"
                    className={styles.closeButton}
                    onClick={() => {
                      setIsRenamingMap(false);
                      setRenamedPublicationStatus('published');
                      setFormError('');
                    }}
                    aria-label="Close edit map details"
                  >
                    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                      <path d="m5 5 10 10M15 5 5 15" />
                    </svg>
                  </button>
                </div>
                <div className={styles.editMapFields}>
                  <div>
                    <label className={styles.fieldLabel} htmlFor="renamed-map-name">
                      Cemetery name
                    </label>
                    <input
                      id="renamed-map-name"
                      className={styles.textInput}
                      value={renamedMapName}
                      onChange={event => setRenamedMapName(event.target.value)}
                      maxLength={80}
                      required
                      autoFocus
                    />
                  </div>
                  <fieldset className={styles.statusRadioGroup}>
                    <legend>Public status</legend>
                    <label className={renamedPublicationStatus === 'published' ? styles.statusRadioSelected : ''}>
                      <input
                        type="radio"
                        name="renamed-map-status"
                        value="published"
                        checked={renamedPublicationStatus === 'published'}
                        onChange={() => setRenamedPublicationStatus('published')}
                      />
                      <span className={styles.statusRadioMark} aria-hidden="true" />
                      <span>
                        <strong>Published</strong>
                        <small>Visible to the public</small>
                      </span>
                    </label>
                    <label className={renamedPublicationStatus === 'creating' ? styles.statusRadioSelected : ''}>
                      <input
                        type="radio"
                        name="renamed-map-status"
                        value="creating"
                        checked={renamedPublicationStatus === 'creating'}
                        onChange={() => setRenamedPublicationStatus('creating')}
                      />
                      <span className={styles.statusRadioMark} aria-hidden="true" />
                      <span>
                        <strong>Creating</strong>
                        <small>Keep this map private</small>
                      </span>
                    </label>
                  </fieldset>
                </div>
                {formError && <p className={styles.formError}>{formError}</p>}
                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => {
                      setIsRenamingMap(false);
                      setRenamedMapName('');
                      setRenamedPublicationStatus('published');
                      setFormError('');
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className={styles.primaryButton}>Save changes</button>
                </div>
              </form>
            ) : (
              <form onSubmit={addMap}>
                <div className={styles.modalHeader}>
                  <div>
                    <span className={styles.modalEyebrow}>CEMETERY MAPS</span>
                    <h2 id="map-modal-title">Add a cemetery</h2>
                  </div>
                  <button
                    type="button"
                    className={styles.closeButton}
                    onClick={() => setIsAddingMap(false)}
                    aria-label="Close"
                  >
                    ×
                  </button>
                </div>
                <label className={styles.fieldLabel} htmlFor="new-map-name">
                  Cemetery name
                </label>
                <input
                  id="new-map-name"
                  className={styles.textInput}
                  value={newMapName}
                  onChange={event => setNewMapName(event.target.value)}
                  placeholder="e.g. Upper Cemetery"
                  maxLength={80}
                  required
                />
                <p className={styles.fieldHint}>
                  A new code-drawn map will be created. Add grave labels as you confirm the layout.
                </p>
                {formError && <p className={styles.formError}>{formError}</p>}
                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => {
                      setIsAddingMap(false);
                      setNewMapName('');
                      setFormError('');
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className={styles.primaryButton}>Create map</button>
                </div>
              </form>
            )}
          </section>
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
              {maps.map(map => {
                const mapWidth = Math.max(MAP_WIDTH, map.ground?.width ?? MAP_WIDTH);
                const mapHeight = Math.max(MAP_HEIGHT, map.ground?.height ?? MAP_HEIGHT);
                const occupiedPlotCount = map.plots.filter(plot => plot.status === 'occupied').length;
                const isCurrentMap = map.id === activeMap.id;

                return (
                  <button
                    key={map.id}
                    ref={isCurrentMap ? mapPickerCurrentRef : null}
                    type="button"
                    className={`${styles.mapPickerOption} ${isCurrentMap ? styles.mapPickerOptionSelected : ''}`}
                    aria-pressed={isCurrentMap}
                    onClick={() => selectMap(map)}
                  >
                    <span className={styles.mapPickerPreview} aria-hidden="true">
                      <svg viewBox={`0 0 ${mapWidth} ${mapHeight}`} preserveAspectRatio="xMidYMid meet">
                        {(map.roads ?? getDefaultCemeteryRoads()).map(road => (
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
                            map.id === LOWER_CEMETERY_ID,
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
                      {isCurrentMap
                        ? 'CURRENT MAP'
                        : map.publicationStatus === 'creating'
                          ? 'CREATING'
                          : 'PUBLISHED'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}
      {isSwitchingMap && (
        <div className={styles.mapSwitchLoader} role="status" aria-live="polite" aria-label="Loading selected cemetery map">
          <div className={styles.mapSwitchLoaderCard}>
            <span className={styles.mapSwitchSpinner} aria-hidden="true" />
            <div>
              <strong>Loading cemetery map</strong>
              <span>Preparing the selected layout…</span>
            </div>
          </div>
        </div>
      )}
      {isSharedMapConflictOpen && (
        <div className={styles.modalBackdrop} role="presentation">
          <section
            className={`${styles.modal} ${styles.mapConflictModal}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="map-conflict-title"
            aria-describedby="map-conflict-message"
          >
            <span className={styles.mapConflictIcon} aria-hidden="true">i</span>
            <h2 id="map-conflict-title" className={styles.mapConflictTitle}>
              Map updated elsewhere
            </h2>
            <p id="map-conflict-message" className={styles.mapConflictMessage}>
              A newer version of this map was saved while you were editing. Your changes were not
              saved. Reload the latest map to continue, then reapply your edits if needed.
            </p>
            <div className={`${styles.modalActions} ${styles.mapConflictActions}`}>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => window.location.reload()}
                autoFocus
              >
                Reload latest map
              </button>
            </div>
          </section>
        </div>
      )}
      {photoPreview && (
        <div
          className={styles.photoPreviewBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="Full-size resident photo"
          onMouseDown={event => {
            if (event.target === event.currentTarget) closePhotoPreview();
          }}
        >
          <button
            type="button"
            className={styles.photoPreviewClose}
            ref={photoPreviewCloseRef}
            onClick={closePhotoPreview}
            aria-label="Close full-size photo"
            autoFocus
          >
            ×
          </button>
          <div className={styles.photoPreviewImage}>
            <Image
              src={photoPreview.src}
              alt={photoPreview.alt}
              fill
              sizes="90vw"
              unoptimized
              priority
            />
          </div>
          <p className={styles.photoPreviewCaption}>{photoPreview.alt}</p>
        </div>
      )}
    </main>
  );
}
