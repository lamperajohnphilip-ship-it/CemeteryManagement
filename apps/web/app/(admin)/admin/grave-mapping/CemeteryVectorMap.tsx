'use client';

import { Fragment, memo, useCallback, useEffect, useRef, useState, type CSSProperties, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent, type ReactNode } from 'react';
import styles from './CemeteryVectorMap.module.css';
import {
  getDefaultPlotPosition,
  MAP_HEIGHT,
  MAP_WIDTH,
  roadPath,
  type PlotPosition,
} from './mapGeometry';
import type {
  CemeteryLandmark,
  CemeteryLandmarkType,
  CemeteryRoad,
  CemeterySection,
  GravePlotStatus,
} from '../../../../lib/cemetery-map';
import {
  CEMETERY_SECTION_GRID_CELL_MAX_SIZE,
  CEMETERY_SECTION_GRID_CELL_MIN_SIZE,
  CEMETERY_SECTION_GRID_COLUMNS,
  CEMETERY_LANDMARK_TYPES,
  CEMETERY_LANDMARK_TYPE_LABELS,
  getCemeterySectionGridCellLabel,
  getLegacyDefaultSectionGridLabels,
  getGraveLayerCount,
} from '../../../../lib/cemetery-map';
import CemeteryLandmarkIcon from '../../../../components/CemeteryLandmarkIcon';
import { drawAerialGround } from '../../../../lib/cemetery-ground-texture';

export interface VectorPlot {
  id: string;
  label: string;
  name: string;
  restingCount: number | null;
  status: GravePlotStatus;
  position?: PlotPosition;
  referenceBlue?: boolean;
  layerCount?: number;
  layerStatuses?: GravePlotStatus[];
  peopleCount?: number;
  people?: Array<{ layerIndex?: number }>;
}

interface MapViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface DragStart {
  pointerId: number;
  clientX: number;
  clientY: number;
  viewBox: MapViewBox;
  moved: boolean;
}

interface PlotEditStart {
  pointerId: number;
  plotId: string;
  wasSelected: boolean;
  mode: 'move' | 'resize' | 'rotate';
  resizeCorner?: 'nw' | 'ne' | 'sw' | 'se';
  startPoint: { x: number; y: number };
  position: PlotPosition;
  latestPosition: PlotPosition;
  selectedPlotIds: string[];
  initialPositions: Record<string, PlotPosition>;
  latestPositions: Record<string, PlotPosition>;
  moved: boolean;
}

interface RoadPointEditStart {
  pointerId: number;
  roadId: string;
  pointIndex: number;
  initialPoint: CemeteryRoad['points'][number];
  latestRoads: CemeteryRoad[];
}

interface RoadMoveStart {
  pointerId: number;
  roadId: string;
  startPoint: { x: number; y: number };
  initialPoints: CemeteryRoad['points'];
  latestRoads: CemeteryRoad[];
  moved: boolean;
}

interface LandmarkMoveStart {
  pointerId: number;
  landmarkId: string;
  startPoint: { x: number; y: number };
  initialLandmark: CemeteryLandmark;
  latestPoint: { x: number; y: number };
}

interface SectionEditStart {
  pointerId: number;
  sectionId: string;
  wasSelected: boolean;
  mode: 'move' | 'resize';
  corner?: 'nw' | 'ne' | 'sw' | 'se';
  startPoint: { x: number; y: number };
  initialSection: CemeterySection;
  latestSection: CemeterySection;
  moved: boolean;
}

type RoadDirection = 'up' | 'right' | 'down' | 'left';

interface RecentRoadBranch {
  sourceRoadId: string;
  branchRoadId: string;
}

interface CemeteryVectorMapProps {
  cemeteryName: string;
  plots: VectorPlot[];
  roads: CemeteryRoad[];
  landmarks: CemeteryLandmark[];
  sections: CemeterySection[];
  visiblePlotIds: Set<string>;
  selectedPlotId: string | null;
  selectedPlotLabel: string | null;
  focusPlotRequest: { plotId: string; version: number } | null;
  isLowerCemetery: boolean;
  isEditing: boolean;
  hasDraftChanges: boolean;
  isSaveDecisionOpen: boolean;
  canUndo: boolean;
  canRedo: boolean;
  isAddingPlot: boolean;
  isAddingRoad: boolean;
  isAddingLandmark: boolean;
  isAddingSection: boolean;
  landmarkType: CemeteryLandmarkType;
  onSelectPlot: (plot: VectorPlot) => void;
  onClearPlotSelection: () => void;
  onRenamePlot: (plotId: string, label: string) => void;
  onPlotPositionChange: (plotId: string, position: PlotPosition) => void;
  onPlotLayerCountChange: (plotId: string, layerCount: number) => void;
  onPlotPositionsChange: (positions: Record<string, PlotPosition>) => void;
  onReorderPlot: (plotId: string, direction: 'front' | 'back') => void;
  onAddPlot: (position: PlotPosition) => void;
  onRoadsChange: (roads: CemeteryRoad[]) => void;
  onLandmarksChange: (landmarks: CemeteryLandmark[]) => void;
  onSectionsChange: (sections: CemeterySection[]) => void;
  sectionGridCellWidth: number;
  sectionGridCellHeight: number;
  onSectionGridCellSizeChange: (width: number, height: number) => void;
  onReorderRoad: (roadId: string, direction: 'front' | 'back') => void;
  onAddRoad: (
    start: { x: number; y: number },
    end: { x: number; y: number },
  ) => string | undefined;
  onAddLandmark: (type: CemeteryLandmarkType, point: { x: number; y: number }) => string | undefined;
  onAddSection: (point: { x: number; y: number }) => string | undefined;
  onDeleteSelectedPlots: (plotIds: string[]) => void;
  onToggleEditing: () => void;
  onSaveChanges: () => void;
  onDiscardChanges: () => void;
  onContinueEditing: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleAddingPlot: () => void;
  onToggleAddingRoad: () => void;
  onToggleAddingLandmark: () => void;
  onToggleAddingSection: () => void;
  onLandmarkTypeChange: (type: CemeteryLandmarkType) => void;
  onSelectTool: () => void;
  mapOverlay?: ReactNode;
  groundWidth?: number;
  groundHeight?: number;
  onResizeGround?: (direction: 'top' | 'right' | 'bottom' | 'left', amount: number) => void;
}

const MIN_PLOT_WIDTH = 8;
const MIN_PLOT_HEIGHT = 8;
const MAX_PLOT_LAYERS = 100;
const DEFAULT_NEW_PLOT_SIZE = { width: 24, height: 48 };
const MAP_DISPLAY_LAYERS = [
  { id: 'ground', label: 'Ground texture' },
  { id: 'roads', label: 'Roads' },
  { id: 'sections', label: 'Sections' },
  { id: 'landmarks', label: 'Landmarks' },
  { id: 'graves', label: 'Graves' },
] as const;
type MapDisplayLayer = typeof MAP_DISPLAY_LAYERS[number]['id'];

function getDisplayPlotLabel(label: string): string {
  const trimmedLabel = label.trim();
  return /^\d+$/.test(trimmedLabel) ? `GRAVE ${trimmedLabel}` : trimmedLabel;
}

function resizePlotPosition(
  position: PlotPosition,
  corner: 'nw' | 'ne' | 'sw' | 'se',
  dx: number,
  dy: number,
  mapWidth: number,
  mapHeight: number,
): PlotPosition {
  const radians = (position.rotation ?? 0) * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const localDx = dx * cos + dy * sin;
  const localDy = -dx * sin + dy * cos;
  const west = corner.includes('w');
  const north = corner.includes('n');
  const signX = west ? -1 : 1;
  const signY = north ? -1 : 1;
  const oppositeLocal = {
    x: signX * -position.width / 2,
    y: signY * -position.height / 2,
  };
  const newCornerLocal = {
    x: signX * position.width / 2 + localDx,
    y: signY * position.height / 2 + localDy,
  };
  const width = Math.max(
    MIN_PLOT_WIDTH,
    Math.min(mapWidth, Math.abs(signX * (newCornerLocal.x - oppositeLocal.x))),
  );
  const height = Math.max(
    MIN_PLOT_HEIGHT,
    Math.min(mapHeight, Math.abs(signY * (newCornerLocal.y - oppositeLocal.y))),
  );
  const centerLocal = {
    x: oppositeLocal.x + signX * width / 2,
    y: oppositeLocal.y + signY * height / 2,
  };
  const initialCenter = {
    x: position.x + position.width / 2,
    y: position.y + position.height / 2,
  };
  const newCenterWorld = {
    x: initialCenter.x + centerLocal.x * cos - centerLocal.y * sin,
    y: initialCenter.y + centerLocal.x * sin + centerLocal.y * cos,
  };

  return {
    ...position,
    x: Math.max(0, Math.min(mapWidth - width, newCenterWorld.x - width / 2)),
    y: Math.max(0, Math.min(mapHeight - height, newCenterWorld.y - height / 2)),
    width,
    height,
  };
}

function clampViewBox(
  viewBox: MapViewBox,
  maxWidth = MAP_WIDTH,
  maxHeight = MAP_HEIGHT,
): MapViewBox {
  const width = Math.min(maxWidth, viewBox.width);
  const height = Math.min(maxHeight, viewBox.height);
  return {
    ...viewBox,
    x: Math.max(0, Math.min(maxWidth - width, viewBox.x)),
    y: Math.max(0, Math.min(maxHeight - height, viewBox.y)),
    width,
    height,
  };
}

function CemeteryVectorMapComponent({
  cemeteryName,
  plots,
  roads,
  landmarks,
  sections,
  visiblePlotIds,
  selectedPlotId,
  selectedPlotLabel,
  focusPlotRequest,
  isLowerCemetery,
  isEditing,
  hasDraftChanges,
  isSaveDecisionOpen,
  canUndo,
  canRedo,
  isAddingPlot,
  isAddingRoad,
  isAddingLandmark,
  isAddingSection,
  landmarkType,
  onSelectPlot,
  onClearPlotSelection,
  onRenamePlot,
  onPlotPositionChange,
  onPlotLayerCountChange,
  onPlotPositionsChange,
  onReorderPlot,
  onAddPlot,
  onRoadsChange,
  onLandmarksChange,
  onSectionsChange,
  sectionGridCellWidth,
  sectionGridCellHeight,
  onSectionGridCellSizeChange,
  onReorderRoad,
  onAddRoad,
  onAddLandmark,
  onAddSection,
  onDeleteSelectedPlots,
  onToggleEditing,
  onSaveChanges,
  onDiscardChanges,
  onContinueEditing,
  onUndo,
  onRedo,
  onToggleAddingPlot,
  onToggleAddingRoad,
  onToggleAddingLandmark,
  onToggleAddingSection,
  onLandmarkTypeChange,
  onSelectTool,
  mapOverlay,
  groundWidth = MAP_WIDTH,
  groundHeight = MAP_HEIGHT,
  onResizeGround,
}: CemeteryVectorMapProps) {
  const mapWidth = Math.max(MAP_WIDTH, groundWidth);
  const mapHeight = Math.max(MAP_HEIGHT, groundHeight);
  const canShrinkGround = (direction: 'top' | 'right' | 'bottom' | 'left') => {
    const shrink = 200;
    if (direction === 'right' && mapWidth <= MAP_WIDTH) return false;
    if (direction === 'bottom' && mapHeight <= MAP_HEIGHT) return false;
    if (direction === 'left' && mapWidth <= MAP_WIDTH) return false;
    if (direction === 'top' && mapHeight <= MAP_HEIGHT) return false;

    if (direction === 'right') {
      const nextWidth = Math.max(MAP_WIDTH, mapWidth - shrink);
      return plots.every(plot => !plot.position || plot.position.x + plot.position.width <= nextWidth)
        && roads.every(road => road.points.every(point => point.x <= nextWidth))
        && landmarks.every(landmark => landmark.x <= nextWidth)
        && sections.every(section => section.x + section.width <= nextWidth);
    }
    if (direction === 'bottom') {
      const nextHeight = Math.max(MAP_HEIGHT, mapHeight - shrink);
      return plots.every(plot => !plot.position || plot.position.y + plot.position.height <= nextHeight)
        && roads.every(road => road.points.every(point => point.y <= nextHeight))
        && landmarks.every(landmark => landmark.y <= nextHeight)
        && sections.every(section => section.y + section.height <= nextHeight);
    }
    if (direction === 'left') {
      return plots.every(plot => !plot.position || plot.position.x >= shrink)
        && roads.every(road => road.points.every(point => point.x >= shrink))
        && landmarks.every(landmark => landmark.x >= shrink)
        && sections.every(section => section.x >= shrink);
    }
    return plots.every(plot => !plot.position || plot.position.y >= shrink)
      && roads.every(road => road.points.every(point => point.y >= shrink))
      && landmarks.every(landmark => landmark.y >= shrink)
      && sections.every(section => section.y >= shrink);
  };
  const viewportRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const groundCanvasRef = useRef<HTMLCanvasElement>(null);
  const plotLabelInputRef = useRef<HTMLInputElement>(null);
  const skipPlotLabelBlurRef = useRef(false);
  const dragStartRef = useRef<DragStart | null>(null);
  const plotEditStartRef = useRef<PlotEditStart | null>(null);
  const suppressPlotClickRef = useRef(false);
  const roadPointEditRef = useRef<RoadPointEditStart | null>(null);
  const roadMoveRef = useRef<RoadMoveStart | null>(null);
  const landmarkMoveRef = useRef<LandmarkMoveStart | null>(null);
  const sectionEditStartRef = useRef<SectionEditStart | null>(null);
  const suppressSectionClickRef = useRef(false);
  const focusedPlotRequestVersionRef = useRef(0);
  const [previewPositions, setPreviewPositions] = useState<Record<string, PlotPosition>>({});
  const [selectedPlotIds, setSelectedPlotIds] = useState<Set<string>>(new Set());
  const [editingPlotLabelId, setEditingPlotLabelId] = useState<string | null>(null);
  const [plotLabelDraft, setPlotLabelDraft] = useState(selectedPlotLabel ?? '');
  const [plotLabelError, setPlotLabelError] = useState('');
  const [previewRoads, setPreviewRoads] = useState<CemeteryRoad[] | null>(null);
  const [selectedRoadId, setSelectedRoadId] = useState<string | null>(null);
  const [selectedLandmarkId, setSelectedLandmarkId] = useState<string | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [sectionNameDraft, setSectionNameDraft] = useState('');
  const [selectedGridCellKey, setSelectedGridCellKey] = useState<string | null>(null);
  const [gridLabelDraft, setGridLabelDraft] = useState('');
  const [previewLandmarks, setPreviewLandmarks] = useState<CemeteryLandmark[] | null>(null);
  const [previewSections, setPreviewSections] = useState<CemeterySection[] | null>(null);
  const [landmarkNameDraft, setLandmarkNameDraft] = useState('');
  const [selectedRoadPointIndex, setSelectedRoadPointIndex] = useState<number | null>(null);
  const [recentRoadBranch, setRecentRoadBranch] = useState<RecentRoadBranch | null>(null);
  const [roadPlacementStart, setRoadPlacementStart] = useState<{ x: number; y: number } | null>(null);
  const [roadPlacementDirection, setRoadPlacementDirection] = useState<RoadDirection | null>(null);
  const [placementPoint, setPlacementPoint] = useState<{ x: number; y: number } | null>(null);
  const [isResizingPlot, setIsResizingPlot] = useState(false);
  const [isGroundAdjusterOpen, setIsGroundAdjusterOpen] = useState(false);
  const [viewBox, setViewBox] = useState<MapViewBox>({
    x: 0,
    y: 0,
    width: mapWidth,
    height: mapHeight,
  });
  const [isSectionGridVisible, setIsSectionGridVisible] = useState(false);
  const [gridCellWidthDraft, setGridCellWidthDraft] = useState(String(sectionGridCellWidth));
  const [gridCellHeightDraft, setGridCellHeightDraft] = useState(String(sectionGridCellHeight));
  const [gridCellSizeError, setGridCellSizeError] = useState('');
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState('');
  const [graveReferenceFeedback, setGraveReferenceFeedback] = useState('');
  const graveReferenceFeedbackTimeoutRef = useRef<number | null>(null);
  const [isDisplayLayersOpen, setIsDisplayLayersOpen] = useState(false);
  const [isShortcutHelpOpen, setIsShortcutHelpOpen] = useState(false);
  const shortcutHelpTriggerRef = useRef<HTMLButtonElement>(null);
  const shortcutHelpPanelRef = useRef<HTMLElement>(null);
  const [mapDisplayLayers, setMapDisplayLayers] = useState<Record<MapDisplayLayer, boolean>>({
    ground: true,
    roads: true,
    sections: true,
    landmarks: true,
    graves: true,
  });
  const [isLayerMenuOpen, setIsLayerMenuOpen] = useState(false);
  const [layerMenuPosition, setLayerMenuPosition] = useState({ x: 0, y: 0 });
  const [plotWidthDraft, setPlotWidthDraft] = useState('');
  const [plotHeightDraft, setPlotHeightDraft] = useState('');
  const [plotLayerCountDraft, setPlotLayerCountDraft] = useState('');
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    kind: 'grave' | 'road';
    id: string;
  } | null>(null);

  useEffect(() => {
    const canvas = groundCanvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;

    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(mapWidth * pixelRatio);
    canvas.height = Math.round(mapHeight * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    drawAerialGround(context, mapWidth, mapHeight, cemeteryName);

    return () => {
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [cemeteryName, mapHeight, mapWidth]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const observer = new ResizeObserver(entries => {
      const entry = entries[0];
      if (!entry) return;
      const width = entry.contentRect.width;
      const height = entry.contentRect.height;
      if (!width || !height) return;
      setViewportSize({ width, height });
      setViewBox(current => clampViewBox({
        x: current.x + current.width / 2 - width / 2,
        y: current.y + current.height / 2 - height / 2,
        width,
        height,
      }, mapWidth, mapHeight));
    });
    observer.observe(map);
    return () => observer.disconnect();
  }, [mapHeight, mapWidth]);

  const resizeGround = (direction: 'top' | 'right' | 'bottom' | 'left', amount: number) => {
    if (!onResizeGround) return;
    const horizontal = direction === 'left' || direction === 'right';
    const currentSize = horizontal ? mapWidth : mapHeight;
    const minimumSize = horizontal ? MAP_WIDTH : MAP_HEIGHT;
    const nextSize = Math.max(minimumSize, Math.min(4000, currentSize + amount));
    const actualChange = nextSize - currentSize;
    if (!actualChange) return;

    if (direction === 'left') {
      setViewBox(current => clampViewBox({
        ...current,
        x: current.x + actualChange,
      }, nextSize, mapHeight));
    } else if (direction === 'top') {
      setViewBox(current => clampViewBox({
        ...current,
        y: current.y + actualChange,
      }, mapWidth, nextSize));
    }

    onResizeGround(direction, actualChange);
  };

  useEffect(() => {
    setViewBox(current =>
      clampViewBox(current, mapWidth, mapHeight),
    );
  }, [mapHeight, mapWidth]);

  useEffect(() => {
    if (
      !focusPlotRequest ||
      focusPlotRequest.version === focusedPlotRequestVersionRef.current
    ) return;
    const plotIndex = plots.findIndex(plot => plot.id === focusPlotRequest.plotId);
    if (plotIndex < 0) return;
    const plot = plots[plotIndex];
    if (!plot) return;
    const position = previewPositions[plot.id] ??
      plot.position ??
      getDefaultPlotPosition(plotIndex, isLowerCemetery);
    focusedPlotRequestVersionRef.current = focusPlotRequest.version;
    setViewBox(current => clampViewBox({
      ...current,
      x: position.x + position.width / 2 - current.width / 2,
      y: position.y + position.height / 2 - current.height / 2,
    }, mapWidth, mapHeight));
  }, [focusPlotRequest, isLowerCemetery, mapHeight, mapWidth, plots, previewPositions]);

  useEffect(() => {
    if (!isEditing) setIsGroundAdjusterOpen(false);
  }, [isEditing]);

  useEffect(() => () => {
    if (graveReferenceFeedbackTimeoutRef.current !== null) {
      window.clearTimeout(graveReferenceFeedbackTimeoutRef.current);
    }
  }, []);

  useEffect(() => {
    if (editingPlotLabelId) plotLabelInputRef.current?.focus();
  }, [editingPlotLabelId]);

  useEffect(() => {
    if (!contextMenu) return;
    const closeContextMenu = () => setContextMenu(null);
    const closeOnPointerDown = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof HTMLElement) || !event.target.closest('[role="menu"]')) {
        setContextMenu(null);
      }
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('resize', closeContextMenu);
    window.addEventListener('keydown', closeOnEscape);
    window.addEventListener('pointerdown', closeOnPointerDown);
    return () => {
      window.removeEventListener('resize', closeContextMenu);
      window.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('pointerdown', closeOnPointerDown);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!isLayerMenuOpen) return;
    const closeLayerMenu = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof HTMLElement) || !event.target.closest('[data-layer-menu]')) {
        setIsLayerMenuOpen(false);
      }
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setIsLayerMenuOpen(false);
    };
    window.addEventListener('pointerdown', closeLayerMenu);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('pointerdown', closeLayerMenu);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [isLayerMenuOpen]);

  useEffect(() => {
    if (!isDisplayLayersOpen) return;
    const closeDisplayLayers = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof HTMLElement) || !event.target.closest('[data-map-display]')) {
        setIsDisplayLayersOpen(false);
      }
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setIsDisplayLayersOpen(false);
    };
    window.addEventListener('pointerdown', closeDisplayLayers);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('pointerdown', closeDisplayLayers);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [isDisplayLayersOpen]);

  useEffect(() => {
    if (!isShortcutHelpOpen) return;
    shortcutHelpPanelRef.current?.focus();
    const closeShortcutHelp = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof HTMLElement) || !event.target.closest('[data-shortcut-help]')) {
        setIsShortcutHelpOpen(false);
      }
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsShortcutHelpOpen(false);
        shortcutHelpTriggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', closeShortcutHelp, true);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('pointerdown', closeShortcutHelp, true);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [isShortcutHelpOpen]);

  const getMapPoint = useCallback((clientX: number, clientY: number) => {
    const map = mapRef.current;
    if (!map) return null;

    const rect = map.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    return {
      x: viewBox.x + ((clientX - rect.left) / rect.width) * viewBox.width,
      y: viewBox.y + ((clientY - rect.top) / rect.height) * viewBox.height,
    };
  }, [viewBox]);

  const isAddingMapObject = isAddingPlot || isAddingRoad || isAddingLandmark || isAddingSection;

  useEffect(() => {
    if (!isEditing || isSaveDecisionOpen || !isAddingMapObject) {
      setPlacementPoint(null);
    }
  }, [isAddingMapObject, isEditing, isSaveDecisionOpen]);

  useEffect(() => {
    setPreviewPositions({});
  }, [plots]);

  useEffect(() => {
    setPreviewSections(null);
  }, [sections]);

  useEffect(() => {
    setPreviewRoads(null);
    if (!isAddingRoad) {
      setRoadPlacementStart(null);
      setRoadPlacementDirection(null);
    }
  }, [roads, isAddingRoad]);

  const selectRoad = (roadId: string, pointIndex: number | null = null) => {
    setSelectedRoadId(roadId);
    setSelectedLandmarkId(null);
    setSelectedRoadPointIndex(pointIndex);
    setRecentRoadBranch(current =>
      current && roadId !== current.sourceRoadId && roadId !== current.branchRoadId
        ? null
        : current,
    );
  };

  const handleRoadPointPointerDown = (
    event: PointerEvent<SVGCircleElement>,
    road: CemeteryRoad,
    pointIndex: number,
  ) => {
    if (
      !isEditing ||
      isSaveDecisionOpen ||
      isAddingPlot ||
      isAddingRoad ||
      isResizingPlot ||
      event.button !== 0
    ) return;
    const point = road.points[pointIndex];
    if (!point) return;
    event.preventDefault();
    event.stopPropagation();
    selectRoad(road.id, pointIndex);
    roadPointEditRef.current = {
      pointerId: event.pointerId,
      roadId: road.id,
      pointIndex,
      initialPoint: point,
      latestRoads: roads,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleRoadPointPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const edit = roadPointEditRef.current;
    if (!edit || edit.pointerId !== event.pointerId) {
      const move = roadMoveRef.current;
      if (!move || move.pointerId !== event.pointerId) return;
      const point = getMapPoint(event.clientX, event.clientY);
      if (!point) return;

      const dx = point.x - move.startPoint.x;
      const dy = point.y - move.startPoint.y;
      const minX = Math.min(...move.initialPoints.map(current => current.x));
      const maxX = Math.max(...move.initialPoints.map(current => current.x));
      const minY = Math.min(...move.initialPoints.map(current => current.y));
      const maxY = Math.max(...move.initialPoints.map(current => current.y));
      const allowedDx = Math.max(-minX, Math.min(mapWidth - maxX, dx));
      const allowedDy = Math.max(-minY, Math.min(mapHeight - maxY, dy));
      const latestRoads = roads.map(road =>
        road.id === move.roadId
          ? {
              ...road,
              points: move.initialPoints.map(current => ({
                x: current.x + allowedDx,
                y: current.y + allowedDy,
              })),
            }
          : road,
      );
      move.moved = move.moved || allowedDx !== 0 || allowedDy !== 0;
      move.latestRoads = latestRoads;
      setPreviewRoads(latestRoads);
      return;
    }
    const point = getMapPoint(event.clientX, event.clientY);
    if (!point) return;
    const latestRoads = roads.map(road =>
      road.id === edit.roadId
        ? {
            ...road,
            points: road.points.map((current, index) =>
              index === edit.pointIndex
                ? {
                    x: Math.max(0, Math.min(mapWidth, point.x)),
                    y: Math.max(0, Math.min(mapHeight, point.y)),
                  }
                : current,
            ),
          }
        : road,
    );
    edit.latestRoads = latestRoads;
    setPreviewRoads(latestRoads);
  };

  const handleRoadPointPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    const edit = roadPointEditRef.current;
    if (edit?.pointerId === event.pointerId) {
      roadPointEditRef.current = null;
      const finalPoint = edit.latestRoads
        .find(road => road.id === edit.roadId)
        ?.points[edit.pointIndex];
      if (
        finalPoint &&
        (finalPoint.x !== edit.initialPoint.x || finalPoint.y !== edit.initialPoint.y)
      ) {
        onRoadsChange(edit.latestRoads);
      }
      setPreviewRoads(null);
      return;
    }

    const move = roadMoveRef.current;
    if (!move || move.pointerId !== event.pointerId) return;
    roadMoveRef.current = null;
    if (move.moved) onRoadsChange(move.latestRoads);
    setPreviewRoads(null);
  };

  const handleRoadPointerDown = (
    event: PointerEvent<SVGPathElement>,
    road: CemeteryRoad,
  ) => {
    if (
      !isEditing ||
      isSaveDecisionOpen ||
      isAddingPlot ||
      isAddingRoad ||
      isResizingPlot ||
      event.button !== 0
    ) return;
    const point = getMapPoint(event.clientX, event.clientY);
    if (!point) return;

    event.preventDefault();
    event.stopPropagation();
    selectRoad(road.id);
    setSelectedPlotIds(new Set());
    roadMoveRef.current = {
      pointerId: event.pointerId,
      roadId: road.id,
      startPoint: point,
      initialPoints: road.points,
      latestRoads: roads,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const getRoadPlacementEnd = (point: { x: number; y: number }) => {
    if (!roadPlacementStart) return point;
    if (roadPlacementDirection === 'up' || roadPlacementDirection === 'down') {
      const distance = Math.max(12, Math.abs(point.y - roadPlacementStart.y));
      return {
        x: roadPlacementStart.x,
        y: roadPlacementDirection === 'up'
          ? Math.max(0, roadPlacementStart.y - distance)
          : Math.min(mapHeight, roadPlacementStart.y + distance),
      };
    }
    if (roadPlacementDirection === 'left' || roadPlacementDirection === 'right') {
      const distance = Math.max(12, Math.abs(point.x - roadPlacementStart.x));
      return {
        x: roadPlacementDirection === 'left'
          ? Math.max(0, roadPlacementStart.x - distance)
          : Math.min(mapWidth, roadPlacementStart.x + distance),
        y: roadPlacementStart.y,
      };
    }
    return point;
  };

  const handleRoadPlacement = (event: PointerEvent<HTMLDivElement>, drag: DragStart) => {
    if (!isAddingRoad || drag.moved) return;
    const point = getMapPoint(event.clientX, event.clientY);
    if (!point) return;
    const nextPoint = {
      x: Math.max(0, Math.min(mapWidth, point.x)),
      y: Math.max(0, Math.min(mapHeight, point.y)),
    };
    if (!roadPlacementStart) {
      setRoadPlacementStart(nextPoint);
    } else {
      const direction = roadPlacementDirection;
      const endPoint = getRoadPlacementEnd(nextPoint);

      const sourceRoadId = selectedRoadId;
      const sourcePointIndex = selectedRoadPointIndex;
      const newRoadId = onAddRoad(roadPlacementStart, endPoint);
      setRoadPlacementStart(null);
      if (direction) {
        if (newRoadId && sourceRoadId) {
          setRecentRoadBranch({
            sourceRoadId,
            branchRoadId: newRoadId,
          });
          window.requestAnimationFrame(() => {
            selectRoad(sourceRoadId, sourcePointIndex);
            setRecentRoadBranch({ sourceRoadId, branchRoadId: newRoadId });
          });
        }
        setRoadPlacementDirection(null);
        onToggleAddingRoad();
      }
    }
  };

  const startRoadFromSelectedPoint = (direction: RoadDirection) => {
    if (!selectedRoad || selectedRoadPointIndex === null || roads.length >= 200) return;
    const point = selectedRoad.points[selectedRoadPointIndex];
    if (!point) return;

    setRoadPlacementStart(point);
    setRoadPlacementDirection(direction);
    setIsResizingPlot(false);
    setIsGroundAdjusterOpen(false);
    onToggleAddingRoad();
  };

  const updateSelectedRoad = (updater: (road: CemeteryRoad) => CemeteryRoad) => {
    if (!selectedRoadId) return;
    onRoadsChange(roads.map(road => road.id === selectedRoadId ? updater(road) : road));
  };

  const addRoadBend = () => {
    if (!selectedRoadId) return;
    updateSelectedRoad(road => {
      const points = [...road.points];
      const last = points[points.length - 1];
      const previous = points[points.length - 2];
      if (!last || !previous) return road;
      points.splice(points.length - 1, 0, {
        x: (previous.x + last.x) / 2,
        y: (previous.y + last.y) / 2,
      });
      return { ...road, points };
    });
  };

  const displayedRoads = previewRoads ?? roads;
  const displayedLandmarks = previewLandmarks ?? landmarks;
  const displayedSections = previewSections ?? sections;
  const selectedRoad = roads.find(road => road.id === selectedRoadId);
  const selectedLandmark = landmarks.find(landmark => landmark.id === selectedLandmarkId);
  const selectedSection = sections.find(section => section.id === selectedSectionId);
  const selectedSectionIndex = selectedSection
    ? sections.findIndex(section => section.id === selectedSection.id)
    : -1;
  const selectedGridCoordinates = selectedGridCellKey?.split(':').map(Number);
  const selectedGridRow = selectedGridCoordinates?.[0];
  const selectedGridColumn = selectedGridCoordinates?.[1];
  const selectedGridColumns = selectedSection
    ? Math.floor(selectedSection.width / sectionGridCellWidth)
    : 0;
  const selectedGridRows = selectedSection
    ? Math.floor(selectedSection.height / sectionGridCellHeight)
    : 0;
  const selectedGridLabel =
    selectedSection &&
    selectedGridRow !== undefined &&
    selectedGridColumn !== undefined &&
    selectedGridRow < selectedGridRows &&
    selectedGridColumn < selectedGridColumns
      ? getCemeterySectionGridCellLabel(
          selectedSection,
          selectedSectionIndex,
          selectedGridRow,
          selectedGridColumn,
          selectedGridColumns,
          selectedGridRows,
        )
      : '';
  useEffect(() => {
    setLandmarkNameDraft(selectedLandmark?.name ?? '');
  }, [selectedLandmark?.id, selectedLandmark?.name]);
  useEffect(() => {
    setSectionNameDraft(selectedSection?.name ?? '');
  }, [selectedSection?.id, selectedSection?.name]);
  useEffect(() => {
    setGridCellWidthDraft(String(sectionGridCellWidth));
    setGridCellHeightDraft(String(sectionGridCellHeight));
    setGridCellSizeError('');
  }, [sectionGridCellHeight, sectionGridCellWidth]);
  useEffect(() => {
    if (!isEditing) setIsSectionGridVisible(false);
  }, [isEditing]);

  const commitGridCellSize = () => {
    const width = Number(gridCellWidthDraft);
    const height = Number(gridCellHeightDraft);
    if (
      !Number.isInteger(width) ||
      width < CEMETERY_SECTION_GRID_CELL_MIN_SIZE ||
      width > CEMETERY_SECTION_GRID_CELL_MAX_SIZE ||
      !Number.isInteger(height) ||
      height < CEMETERY_SECTION_GRID_CELL_MIN_SIZE ||
      height > CEMETERY_SECTION_GRID_CELL_MAX_SIZE
    ) {
      setGridCellWidthDraft(String(sectionGridCellWidth));
      setGridCellHeightDraft(String(sectionGridCellHeight));
      setGridCellSizeError(
        `Enter whole numbers from ${CEMETERY_SECTION_GRID_CELL_MIN_SIZE} to ${CEMETERY_SECTION_GRID_CELL_MAX_SIZE}.`,
      );
      return;
    }
    setGridCellSizeError('');
    if (width !== sectionGridCellWidth || height !== sectionGridCellHeight) {
      onSectionGridCellSizeChange(width, height);
    }
  };
  useEffect(() => {
    setGridLabelDraft(selectedGridLabel);
  }, [selectedGridLabel, selectedGridCellKey, selectedSection?.id]);
  const commitGridLabel = () => {
    if (
      !selectedSection ||
      selectedGridCellKey === null ||
      selectedGridRow === undefined ||
      selectedGridColumn === undefined
    ) return;
    const label = gridLabelDraft.trim();
    if (label === selectedGridLabel) return;
    const gridLabels: Record<string, string> = {};
    if (Array.isArray(selectedSection.gridLabels)) {
      const legacyDefaults = getLegacyDefaultSectionGridLabels(selectedSectionIndex);
      selectedSection.gridLabels.forEach((currentLabel, index) => {
        if (currentLabel !== legacyDefaults[index]) {
          gridLabels[
            `${Math.floor(index / CEMETERY_SECTION_GRID_COLUMNS)}:${index % CEMETERY_SECTION_GRID_COLUMNS}`
          ] = currentLabel;
        }
      });
    } else if (selectedSection.gridLabels) {
      Object.assign(gridLabels, selectedSection.gridLabels);
    }

    const labelKey = `${selectedGridRow}:${selectedGridColumn}`;
    if (!label) {
      delete gridLabels[labelKey];
    } else {
      gridLabels[labelKey] = label;
    }
    onSectionsChange(sections.map(section =>
      section.id === selectedSection.id ? { ...section, gridLabels } : section,
    ));
  };
  const selectedRoadIndex = selectedRoad
    ? roads.findIndex(road => road.id === selectedRoad.id)
    : -1;
  const selectedRoadCount = roads.length;
  const selectedPlotIndex = plots.findIndex(plot => plot.id === selectedPlotId);
  const selectedPlot = plots.find(plot => plot.id === selectedPlotId);
  const selectedPlots = selectedPlotIds.size
    ? plots.filter(plot => selectedPlotIds.has(plot.id))
    : selectedPlot ? [selectedPlot] : [];
  const deletableSelectedPlots = selectedPlots.filter(plot => !plot.peopleCount);
  const hasMultipleSelectedPlots = selectedPlots.length > 1;
  const selectedPlotPosition = selectedPlot
    ? previewPositions[selectedPlot.id] ??
      selectedPlot.position ??
      getDefaultPlotPosition(selectedPlotIndex, isLowerCemetery)
    : undefined;
  const selectedPlotWidth = selectedPlotPosition?.width;
  const selectedPlotHeight = selectedPlotPosition?.height;
  const selectedPlotLayerCount = selectedPlot
    ? getGraveLayerCount(selectedPlot)
    : undefined;
  const contextMenuRoad = contextMenu?.kind === 'road'
    ? roads.find(road => road.id === contextMenu.id)
    : undefined;
  const contextMenuRoadIndex = contextMenuRoad
    ? roads.findIndex(road => road.id === contextMenuRoad.id)
    : -1;
  const contextMenuRoadCount = roads.length;
  const contextMenuPlotIndex = contextMenu?.kind === 'grave'
    ? plots.findIndex(plot => plot.id === contextMenu.id)
    : -1;
  const contextMenuPlot = contextMenu?.kind === 'grave'
    ? plots[contextMenuPlotIndex]
    : undefined;

  useEffect(() => {
    setPlotWidthDraft(selectedPlotWidth === undefined ? '' : String(selectedPlotWidth));
    setPlotHeightDraft(selectedPlotHeight === undefined ? '' : String(selectedPlotHeight));
    setPlotLayerCountDraft(selectedPlotLayerCount === undefined ? '' : String(selectedPlotLayerCount));
  }, [selectedPlotHeight, selectedPlotId, selectedPlotLayerCount, selectedPlotWidth]);

  const commitPlotDimension = (dimension: 'width' | 'height', value: string) => {
    if (!selectedPlotId || !selectedPlotPosition) return;
    if (!value.trim()) {
      if (dimension === 'width') setPlotWidthDraft(String(selectedPlotPosition.width));
      else setPlotHeightDraft(String(selectedPlotPosition.height));
      return;
    }
    const parsedValue = Number(value);
    if (!Number.isFinite(parsedValue)) {
      if (dimension === 'width') setPlotWidthDraft(String(selectedPlotPosition.width));
      else setPlotHeightDraft(String(selectedPlotPosition.height));
      return;
    }

    const maxSize = dimension === 'width'
      ? mapWidth - selectedPlotPosition.x
      : mapHeight - selectedPlotPosition.y;
    const size = Math.max(MIN_PLOT_WIDTH, Math.min(maxSize, parsedValue));
    onPlotPositionChange(selectedPlotId, { ...selectedPlotPosition, [dimension]: size });
    if (dimension === 'width') setPlotWidthDraft(String(size));
    else setPlotHeightDraft(String(size));
  };

  const commitPlotLayerCount = (value: string) => {
    if (!selectedPlotId || selectedPlotLayerCount === undefined) return;
    const parsedValue = Number(value);
    if (!value.trim() || !Number.isFinite(parsedValue)) {
      setPlotLayerCountDraft(String(selectedPlotLayerCount));
      return;
    }

    const minimumOccupiedLayers = (selectedPlot?.people ?? []).reduce(
      (count, person, index) => Math.max(count, (person.layerIndex ?? index) + 1),
      1,
    );
    const minimumConfiguredLayers = (selectedPlot?.layerStatuses ?? []).reduce(
      (count, status, index) => status !== 'available' ? index + 1 : count,
      minimumOccupiedLayers,
    );
    const layerCount = Math.max(
      minimumConfiguredLayers,
      Math.min(MAX_PLOT_LAYERS, Math.max(1, Math.round(parsedValue))),
    );
    onPlotLayerCountChange(selectedPlotId, layerCount);
    setPlotLayerCountDraft(String(layerCount));
  };

  const cancelPlotLabelEdit = () => {
    skipPlotLabelBlurRef.current = true;
    setEditingPlotLabelId(null);
    setPlotLabelError('');
  };

  const handlePlotLabelBlur = (event: ReactFocusEvent<HTMLInputElement>) => {
    const nextFocus = event.relatedTarget;
    if (nextFocus instanceof Node && event.currentTarget.parentElement?.contains(nextFocus)) return;
    commitPlotLabel();
  };

  const commitPlotLabel = () => {
    if (skipPlotLabelBlurRef.current) {
      skipPlotLabelBlurRef.current = false;
      return;
    }
    const plotId = editingPlotLabelId;
    if (!plotId) return;
    const label = plotLabelDraft.trim();
    if (!label) {
      setPlotLabelError('Grave name cannot be empty.');
      return;
    }
    if (plots.some(
      plot => plot.id !== plotId && getDisplayPlotLabel(plot.label).toLowerCase() === label.toLowerCase(),
    )) {
      setPlotLabelError('This grave name is already in use.');
      return;
    }
    const currentPlot = plots.find(plot => plot.id === plotId);
    setPlotLabelError('');
    setEditingPlotLabelId(null);
    if (label !== (currentPlot ? getDisplayPlotLabel(currentPlot.label) : undefined)) {
      onRenamePlot(plotId, label);
    }
  };

  const handlePlotPointerDown = (
    event: PointerEvent<HTMLDivElement>,
    plot: VectorPlot,
    position: PlotPosition,
  ) => {
    suppressPlotClickRef.current = false;
    if (event.ctrlKey || event.metaKey) {
      if (!isEditing || isAddingPlot || isAddingRoad || isAddingLandmark || isResizingPlot || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      setSelectedPlotIds(current => {
        const next = new Set(current);
        if (next.has(plot.id)) next.delete(plot.id);
        else next.add(plot.id);
        if (next.size === 0) next.add(plot.id);
        return next;
      });
      setSelectedRoadId(null);
      setSelectedLandmarkId(null);
      setRecentRoadBranch(null);
      onSelectPlot(plot);
      return;
    }

    const isResizeHandle =
      event.target instanceof Element && Boolean(event.target.closest('[data-resize-handle]'));
    if (
      !isEditing ||
      isAddingPlot ||
      isAddingRoad ||
      isAddingLandmark ||
      (event.target instanceof Element && event.target.closest('[data-grave-label-control]')) ||
      (isResizeHandle && !isResizingPlot) ||
      event.button !== 0
    ) return;
    const startPoint = getMapPoint(event.clientX, event.clientY);
    if (!startPoint) return;

    event.preventDefault();
    event.stopPropagation();
    setSelectedLandmarkId(null);
    setSelectedRoadId(null);
    const target = event.target;
    const resizeCornerElement =
      target instanceof Element
        ? target.closest<HTMLElement>('[data-resize-corner]')
        : null;
    const resizeCorner = resizeCornerElement?.dataset.resizeCorner as
      | 'nw'
      | 'ne'
      | 'sw'
      | 'se'
      | undefined;
    const mode =
      target instanceof Element && target.closest('[data-resize-handle]')
        ? 'resize'
        : target instanceof Element && target.closest('[data-rotate-handle]')
          ? 'rotate'
        : 'move';
    const movingPlotIds = selectedPlotIds.has(plot.id)
      ? Array.from(selectedPlotIds)
      : [plot.id];
    if (!selectedPlotIds.has(plot.id)) {
      setSelectedPlotIds(new Set([plot.id]));
    }
    const initialPositions: Record<string, PlotPosition> = {};
    movingPlotIds.forEach(plotId => {
      const selectedPlot = plots.find(item => item.id === plotId);
      if (!selectedPlot) return;
      const selectedIndex = plots.findIndex(item => item.id === plotId);
      initialPositions[plotId] =
        previewPositions[plotId] ??
        selectedPlot.position ??
        getDefaultPlotPosition(selectedIndex, isLowerCemetery);
    });
    plotEditStartRef.current = {
      pointerId: event.pointerId,
      plotId: plot.id,
      wasSelected: selectedPlotId === plot.id,
      mode,
      resizeCorner,
      startPoint,
      position,
      latestPosition: position,
      selectedPlotIds: movingPlotIds,
      initialPositions,
      latestPositions: initialPositions,
      moved: false,
    };
    setSelectedRoadId(null);
    setRecentRoadBranch(null);
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelectPlot(plot);
  };

  const handlePlotPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const edit = plotEditStartRef.current;
    if (!edit || edit.pointerId !== event.pointerId) return;
    const point = getMapPoint(event.clientX, event.clientY);
    if (!point) return;

    const dx = point.x - edit.startPoint.x;
    const dy = point.y - edit.startPoint.y;
    const moved = Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5;
    if (moved) suppressPlotClickRef.current = true;
    let position: PlotPosition;
    if (edit.mode === 'move') {
      let allowedDx = dx;
      let allowedDy = dy;
      edit.selectedPlotIds.forEach(plotId => {
        const initial = edit.initialPositions[plotId];
        if (!initial) return;
        allowedDx = Math.max(-initial.x, Math.min(mapWidth - initial.width - initial.x, allowedDx));
        allowedDy = Math.max(-initial.y, Math.min(mapHeight - initial.height - initial.y, allowedDy));
      });
      const nextPositions: Record<string, PlotPosition> = {};
      edit.selectedPlotIds.forEach(plotId => {
        const initial = edit.initialPositions[plotId];
        if (!initial) return;
        nextPositions[plotId] = {
          ...initial,
          x: Math.max(0, Math.min(mapWidth - initial.width, initial.x + allowedDx)),
          y: Math.max(0, Math.min(mapHeight - initial.height, initial.y + allowedDy)),
        };
      });
      position = nextPositions[edit.plotId] ?? edit.position;
      edit.latestPositions = nextPositions;
      setPreviewPositions(current => ({ ...current, ...nextPositions }));
      edit.moved ||= moved;
      edit.latestPosition = position;
      return;
    } else if (edit.mode === 'rotate') {
      const centerX = edit.position.x + edit.position.width / 2;
      const centerY = edit.position.y + edit.position.height / 2;
      const startAngle = Math.atan2(edit.startPoint.y - centerY, edit.startPoint.x - centerX);
      const currentAngle = Math.atan2(point.y - centerY, point.x - centerX);
      const deltaDegrees = (currentAngle - startAngle) * 180 / Math.PI;
      const currentRotation = edit.position.rotation ?? 0;
      const rotation = (currentRotation + deltaDegrees + 360) % 360;
      position = {
        ...edit.position,
        rotation: Math.round(rotation / 90) * 90 % 360,
      };
    } else {
      const corner = edit.resizeCorner ?? 'se';
      const nextPositions: Record<string, PlotPosition> = {};
      edit.selectedPlotIds.forEach(plotId => {
        const initial = edit.initialPositions[plotId];
        if (!initial) return;
        nextPositions[plotId] = resizePlotPosition(
          initial,
          corner,
          dx,
          dy,
          mapWidth,
          mapHeight,
        );
      });
      position = nextPositions[edit.plotId] ?? edit.position;
      edit.latestPositions = nextPositions;
      edit.moved ||= moved;
      edit.latestPosition = position;
      setPreviewPositions(current => ({ ...current, ...nextPositions }));
      return;
    }

    edit.moved ||= moved;
    edit.latestPosition = position;
    setPreviewPositions(current => ({ ...current, [edit.plotId]: position }));
  };

  const handlePlotPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const edit = plotEditStartRef.current;
    if (!edit || edit.pointerId !== event.pointerId) return;
    plotEditStartRef.current = null;
    if (event.type === 'pointerup') {
      suppressPlotClickRef.current = true;
      if (!edit.moved && edit.wasSelected && edit.mode === 'move') {
        setSelectedPlotIds(new Set());
        onClearPlotSelection();
      }
    }
    if (edit.moved && edit.latestPosition) {
      if (edit.selectedPlotIds.length > 1 && (edit.mode === 'move' || edit.mode === 'resize')) {
        onPlotPositionsChange(edit.latestPositions);
      } else {
        onPlotPositionChange(edit.plotId, edit.latestPosition);
      }
    }
    setPreviewPositions(current => {
      const next = { ...current };
      edit.selectedPlotIds.forEach(plotId => delete next[plotId]);
      return next;
    });
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const openPlotContextMenu = (event: ReactMouseEvent<HTMLDivElement>, plot: VectorPlot) => {
    event.preventDefault();
    if (!isEditing || isSaveDecisionOpen || isAddingPlot || isAddingRoad || isResizingPlot) return;
    setSelectedRoadId(null);
    setRecentRoadBranch(null);
    onSelectPlot(plot);
    setContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 188)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 300)),
      kind: 'grave',
      id: plot.id,
    });
  };

  const openRoadContextMenu = (event: ReactMouseEvent<SVGPathElement>, road: CemeteryRoad) => {
    event.preventDefault();
    if (!isEditing || isSaveDecisionOpen || isAddingPlot || isAddingRoad || isResizingPlot) return;
    selectRoad(road.id);
    setContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 188)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 300)),
      kind: 'road',
      id: road.id,
    });
  };

  const closeContextMenu = () => setContextMenu(null);

  const showGraveReferenceFeedback = (message: string) => {
    if (graveReferenceFeedbackTimeoutRef.current !== null) {
      window.clearTimeout(graveReferenceFeedbackTimeoutRef.current);
    }
    setGraveReferenceFeedback(message);
    graveReferenceFeedbackTimeoutRef.current = window.setTimeout(() => {
      setGraveReferenceFeedback('');
      graveReferenceFeedbackTimeoutRef.current = null;
    }, 2600);
  };

  const copyContextPlotReference = async () => {
    if (!contextMenuPlot) return;
    const reference = `${cemeteryName} - Grave ${getDisplayPlotLabel(contextMenuPlot.label)}`;
    closeContextMenu();

    if (!navigator.clipboard?.writeText) {
      showGraveReferenceFeedback('Clipboard access is unavailable in this browser.');
      return;
    }

    try {
      await navigator.clipboard.writeText(reference);
      showGraveReferenceFeedback(`Copied ${reference}`);
    } catch {
      showGraveReferenceFeedback('Could not copy the grave reference. Check browser clipboard permissions.');
    }
  };

  const duplicateContextPlot = () => {
    if (!contextMenuPlot || contextMenuPlotIndex < 0) return;
    const position = contextMenuPlot.position ??
      getDefaultPlotPosition(contextMenuPlotIndex, isLowerCemetery);
    onAddPlot({
      ...position,
      x: Math.max(0, Math.min(mapWidth - position.width, position.x + 24)),
      y: Math.max(0, Math.min(mapHeight - position.height, position.y + 24)),
    });
    closeContextMenu();
  };

  const duplicateContextRoad = () => {
    if (!contextMenuRoad || roads.length >= 200) return;
    const minX = Math.min(...contextMenuRoad.points.map(point => point.x));
    const maxX = Math.max(...contextMenuRoad.points.map(point => point.x));
    const minY = Math.min(...contextMenuRoad.points.map(point => point.y));
    const maxY = Math.max(...contextMenuRoad.points.map(point => point.y));
    const offsetX = maxX + 24 <= mapWidth ? 24 : minX >= 24 ? -24 : 0;
    const offsetY = maxY + 24 <= mapHeight ? 24 : minY >= 24 ? -24 : 0;
    const duplicate: CemeteryRoad = {
      ...contextMenuRoad,
      id: `${contextMenuRoad.id}-copy-${crypto.randomUUID()}`,
      points: contextMenuRoad.points.map(point => ({
        x: point.x + offsetX,
        y: point.y + offsetY,
      })),
    };
    onRoadsChange([...roads, duplicate]);
    selectRoad(duplicate.id);
    closeContextMenu();
  };

  const handleMapKeyDown = (event: globalThis.KeyboardEvent | ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    if (
      !isEditing ||
      isSaveDecisionOpen ||
      isAddingPlot ||
      isAddingRoad ||
      isResizingPlot ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) return;

    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.closest('input, textarea, select, [contenteditable="true"], [data-shortcut-help]')) return;
    if (target.closest('[data-grave-label-control]')) return;

    const plotElement = target.closest<HTMLElement>('[data-map-plot]');
    const plotId = plotElement?.dataset.mapPlot ?? selectedPlotId;
    if (!plotId) return;

    const plotIndex = plots.findIndex(plot => plot.id === plotId);
    const plot = plots[plotIndex];
    if (!plot) return;

    event.preventDefault();
    onSelectPlot(plot);

    if (event.key === '[' || event.key === ']') {
      const step = 90;
      const delta = event.key === '[' ? -step : step;
      const position =
        previewPositions[plotId] ??
        plot.position ??
        getDefaultPlotPosition(plotIndex, isLowerCemetery);
      onPlotPositionChange(plotId, {
        ...position,
        rotation: ((position.rotation ?? 0) + delta + 360) % 360,
      });
      return;
    }

    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;

    const step = event.shiftKey ? 10 : 1;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    const movingPlotIds = selectedPlotIds.has(plotId)
      ? Array.from(selectedPlotIds)
      : [plotId];

    const positions: Record<string, PlotPosition> = {};
    movingPlotIds.forEach(movingPlotId => {
      const movingIndex = plots.findIndex(item => item.id === movingPlotId);
      const movingPlot = plots[movingIndex];
      if (!movingPlot) return;
      positions[movingPlotId] =
        previewPositions[movingPlotId] ??
        movingPlot.position ??
        getDefaultPlotPosition(movingIndex, isLowerCemetery);
    });

    let allowedDx = dx;
    let allowedDy = dy;
    Object.values(positions).forEach(position => {
      allowedDx = Math.max(-position.x, Math.min(mapWidth - position.width - position.x, allowedDx));
      allowedDy = Math.max(-position.y, Math.min(mapHeight - position.height - position.y, allowedDy));
    });

    const nextPositions: Record<string, PlotPosition> = {};
    Object.entries(positions).forEach(([movingPlotId, position]) => {
      const nextPosition = {
        ...position,
        x: Math.max(0, Math.min(mapWidth - position.width, position.x + allowedDx)),
        y: Math.max(0, Math.min(mapHeight - position.height, position.y + allowedDy)),
      };
      if (nextPosition.x !== position.x || nextPosition.y !== position.y) {
        nextPositions[movingPlotId] = nextPosition;
      }
    });

    if (Object.keys(nextPositions).length > 1) {
      onPlotPositionsChange(nextPositions);
    } else {
      const [movingPlotId, nextPosition] = Object.entries(nextPositions)[0] ?? [];
      if (movingPlotId && nextPosition) onPlotPositionChange(movingPlotId, nextPosition);
    }
  };

  useEffect(() => {
    window.addEventListener('keydown', handleMapKeyDown);
    return () => window.removeEventListener('keydown', handleMapKeyDown);
  });

  const zoomAt = useCallback((factor: number, anchor?: { x: number; y: number }) => {
    setViewBox(current => {
      const currentAnchor = anchor ?? {
        x: current.x + current.width / 2,
        y: current.y + current.height / 2,
      };
      const baseWidth = viewportSize.width || mapWidth;
      const baseHeight = viewportSize.height || mapHeight;
      const width = Math.min(mapWidth, Math.max(baseWidth / 5, current.width / factor));
      const height = Math.min(mapHeight, Math.max(baseHeight / 5, current.height / factor));
      const relativeX = (currentAnchor.x - current.x) / current.width;
      const relativeY = (currentAnchor.y - current.y) / current.height;
      return clampViewBox({
        x: currentAnchor.x - relativeX * width,
        y: currentAnchor.y - relativeY * height,
        width,
        height,
      }, mapWidth, mapHeight);
    });
  }, [mapHeight, mapWidth, viewportSize.height, viewportSize.width]);

  const resetView = useCallback(() => {
    const width = viewportSize.width || mapWidth;
    const height = viewportSize.height || mapHeight;
    setViewBox(clampViewBox({
      x: mapWidth / 2 - width / 2,
      y: mapHeight / 2 - height / 2,
      width,
      height,
    }, mapWidth, mapHeight));
  }, [mapHeight, mapWidth, viewportSize.height, viewportSize.width]);

  const selectSection = (sectionId: string, gridCellKey: string | null = null) => {
    setSelectedSectionId(sectionId);
    setSelectedGridCellKey(gridCellKey);
    setSelectedLandmarkId(null);
    setSelectedRoadId(null);
    setSelectedRoadPointIndex(null);
    setSelectedPlotIds(new Set());
    onClearPlotSelection();
  };

  const handleSectionPointerDown = (
    event: PointerEvent<HTMLDivElement>,
    section: CemeterySection,
  ) => {
    suppressSectionClickRef.current = false;
    if (!isEditing || isSaveDecisionOpen || isAddingSection || event.button !== 0) {
      event.stopPropagation();
      return;
    }
    const resizeTarget = event.target instanceof Element
      ? event.target.closest<HTMLElement>('[data-section-resize-corner]')
      : null;
    const corner = resizeTarget?.dataset.sectionResizeCorner as
      | 'nw' | 'ne' | 'sw' | 'se'
      | undefined;

    event.preventDefault();
    event.stopPropagation();
    selectSection(section.id);
    const point = getMapPoint(event.clientX, event.clientY);
    if (!point) return;

    sectionEditStartRef.current = {
      pointerId: event.pointerId,
      sectionId: section.id,
      wasSelected: selectedSectionId === section.id,
      mode: corner ? 'resize' : 'move',
      corner,
      startPoint: point,
      initialSection: section,
      latestSection: section,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleSectionPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const edit = sectionEditStartRef.current;
    if (!edit || edit.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const point = getMapPoint(event.clientX, event.clientY);
    if (!point) return;

    const initial = edit.initialSection;
    let nextSection = initial;

    if (edit.mode === 'move') {
      const dx = point.x - edit.startPoint.x;
      const dy = point.y - edit.startPoint.y;
      nextSection = {
        ...initial,
        x: Math.max(0, Math.min(mapWidth - initial.width, initial.x + dx)),
        y: Math.max(0, Math.min(mapHeight - initial.height, initial.y + dy)),
      };
      edit.moved = nextSection.x !== initial.x || nextSection.y !== initial.y;
    } else if (edit.corner) {
      const dx = point.x - edit.startPoint.x;
      const dy = point.y - edit.startPoint.y;
      const west = edit.corner.includes('w');
      const north = edit.corner.includes('n');
      const east = edit.corner.includes('e');
      const south = edit.corner.includes('s');
      let x = initial.x;
      let y = initial.y;
      let width = initial.width;
      let height = initial.height;
      if (west) {
        x = Math.max(0, Math.min(initial.x + initial.width - 40, initial.x + dx));
        width = initial.x + initial.width - x;
      }
      if (east) {
        width = Math.max(40, Math.min(mapWidth - initial.x, initial.width + dx));
      }
      if (north) {
        y = Math.max(0, Math.min(initial.y + initial.height - 40, initial.y + dy));
        height = initial.y + initial.height - y;
      }
      if (south) {
        height = Math.max(40, Math.min(mapHeight - initial.y, initial.height + dy));
      }
      nextSection = { ...initial, x, y, width, height };
      edit.moved = nextSection.x !== initial.x ||
        nextSection.y !== initial.y ||
        nextSection.width !== initial.width ||
        nextSection.height !== initial.height;
    }

    edit.latestSection = nextSection;
    setPreviewSections(sections.map(current =>
      current.id === edit.sectionId ? nextSection : current,
    ));
  };

  const handleSectionPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const edit = sectionEditStartRef.current;
    if (!edit || edit.pointerId !== event.pointerId) return;
    event.stopPropagation();
    sectionEditStartRef.current = null;
    if (event.type === 'pointerup') {
      suppressSectionClickRef.current = true;
      if (!edit.moved && edit.wasSelected && edit.mode === 'move') {
        setSelectedSectionId(null);
        setSelectedGridCellKey(null);
      }
    }
    setPreviewSections(null);
    if (edit.moved) {
      onSectionsChange(sections.map(section =>
        section.id === edit.sectionId ? edit.latestSection : section,
      ));
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleLandmarkPointerDown = (
    event: PointerEvent<HTMLButtonElement>,
    landmark: CemeteryLandmark,
  ) => {
    if (isAddingLandmark || !isEditing || isSaveDecisionOpen || event.button !== 0) {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setSelectedLandmarkId(landmark.id);
    setSelectedRoadId(null);
    const point = getMapPoint(event.clientX, event.clientY);
    if (!point) return;
    landmarkMoveRef.current = {
      pointerId: event.pointerId,
      landmarkId: landmark.id,
      startPoint: point,
      initialLandmark: landmark,
      latestPoint: { x: landmark.x, y: landmark.y },
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleLandmarkPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const move = landmarkMoveRef.current;
    if (!move || move.pointerId !== event.pointerId) return;
    const point = getMapPoint(event.clientX, event.clientY);
    if (!point) return;
    const landmark = {
      ...move.initialLandmark,
      x: Math.max(0, Math.min(mapWidth, move.initialLandmark.x + point.x - move.startPoint.x)),
      y: Math.max(0, Math.min(mapHeight, move.initialLandmark.y + point.y - move.startPoint.y)),
    };
    move.latestPoint = { x: landmark.x, y: landmark.y };
    setPreviewLandmarks(landmarks.map(current =>
      current.id === landmark.id ? landmark : current,
    ));
  };

  const handleLandmarkPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const move = landmarkMoveRef.current;
    if (!move || move.pointerId !== event.pointerId) return;
    landmarkMoveRef.current = null;
    setPreviewLandmarks(null);
    if (
      move.latestPoint.x !== move.initialLandmark.x ||
      move.latestPoint.y !== move.initialLandmark.y
    ) {
      onLandmarksChange(landmarks.map(landmark =>
        landmark.id === move.landmarkId
          ? { ...landmark, ...move.latestPoint }
          : landmark,
      ));
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target;
    if (
      !isAddingRoad &&
      !isAddingLandmark &&
      !isAddingSection &&
      target instanceof Element &&
      target.closest('[data-map-plot]')
    ) return;

    dragStartRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      viewBox,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDragging(true);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current;
    if (
      drag?.pointerId === event.pointerId &&
      (Math.abs(event.clientX - drag.clientX) > 4 ||
        Math.abs(event.clientY - drag.clientY) > 4)
    ) {
      drag.moved = true;
    }

    if (isEditing && !isSaveDecisionOpen && isAddingMapObject) {
      const point = getMapPoint(event.clientX, event.clientY);
      setPlacementPoint(
        point && point.x >= 0 && point.x <= mapWidth && point.y >= 0 && point.y <= mapHeight
          ? point
          : null,
      );
      return;
    }

    if (!drag || drag.pointerId !== event.pointerId) return;

    const rect = mapRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return;
    setViewBox(
      clampViewBox({
        ...drag.viewBox,
        x: drag.viewBox.x - ((event.clientX - drag.clientX) * drag.viewBox.width) / rect.width,
        y: drag.viewBox.y - ((event.clientY - drag.clientY) * drag.viewBox.height) / rect.height,
      }, mapWidth, mapHeight),
    );
  };

  const stopDragging = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    dragStartRef.current = null;
    setIsDragging(false);
    if (isAddingPlot && !drag.moved) {
      const point = getMapPoint(event.clientX, event.clientY);
      if (point) {
        const { width, height } = DEFAULT_NEW_PLOT_SIZE;
        onAddPlot({
          x: Math.max(0, Math.min(mapWidth - width, point.x - width / 2)),
          y: Math.max(0, Math.min(mapHeight - height, point.y - height / 2)),
          width,
          height,
        });
      }
    }
    if (isAddingLandmark && !drag.moved) {
      const point = getMapPoint(event.clientX, event.clientY);
      if (point) {
        const id = onAddLandmark(landmarkType, {
          x: Math.max(0, Math.min(mapWidth, point.x)),
          y: Math.max(0, Math.min(mapHeight, point.y)),
        });
        if (id) setSelectedLandmarkId(id);
      }
    }
    if (isAddingSection && !drag.moved) {
      const point = getMapPoint(event.clientX, event.clientY);
      if (point) {
        const id = onAddSection({
          x: Math.max(0, Math.min(mapWidth, point.x)),
          y: Math.max(0, Math.min(mapHeight, point.y)),
        });
        if (id) setSelectedSectionId(id);
      }
    }
    handleRoadPlacement(event, drag);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const toggleFullscreen = async () => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    try {
      if (document.fullscreenElement === viewport) {
        await document.exitFullscreen();
      } else {
        await viewport.requestFullscreen();
      }
      setFullscreenError('');
    } catch (error) {
      setFullscreenError(
        error instanceof Error ? `Could not change fullscreen mode: ${error.message}` : 'Could not change fullscreen mode.',
      );
    }
  };

  useEffect(() => {
    const updateFullscreen = () => {
      setIsFullscreen(document.fullscreenElement === viewportRef.current);
    };
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const point = getMapPoint(event.clientX, event.clientY);
      zoomAt(event.deltaY < 0 ? 1.18 : 1 / 1.18, point ?? undefined);
    };

    viewport.addEventListener('wheel', handleWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', handleWheel);
  }, [getMapPoint, zoomAt]);

  useEffect(() => {
    const handleMapShortcut = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (
          target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
          target.closest('[data-shortcut-help]')
        )
      ) {
        return;
      }

      const hasCommandModifier = event.ctrlKey || event.metaKey;
      if (isEditing && !isSaveDecisionOpen && hasCommandModifier && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey ? canRedo : canUndo) {
          if (event.shiftKey) onRedo();
          else onUndo();
        }
      } else if (isEditing && !isSaveDecisionOpen && hasCommandModifier && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        if (canRedo) onRedo();
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        zoomAt(1.25);
      } else if (event.key === '-') {
        event.preventDefault();
        zoomAt(0.8);
      } else if (event.key === '0') {
        event.preventDefault();
        resetView();
      }
    };

    window.addEventListener('keydown', handleMapShortcut);
    return () => window.removeEventListener('keydown', handleMapShortcut);
  }, [canRedo, canUndo, isEditing, isSaveDecisionOpen, onRedo, onUndo, resetView, zoomAt]);

  const zoomPercent = Math.round(((viewportSize.width || mapWidth) / viewBox.width) * 100);
  const scaleX = viewportSize.width ? viewportSize.width / viewBox.width : mapWidth / viewBox.width;
  const scaleY = viewportSize.height ? viewportSize.height / viewBox.height : mapHeight / viewBox.height;
  const mapContentStyle: CSSProperties = {
    left: `${Math.max(0, (viewportSize.width - mapWidth * scaleX) / 2) - viewBox.x * scaleX}px`,
    top: `${Math.max(0, (viewportSize.height - mapHeight * scaleY) / 2) - viewBox.y * scaleY}px`,
    width: `${mapWidth * scaleX}px`,
    height: `${mapHeight * scaleY}px`,
  };

  return (
    <div className={styles.viewportShell}>
      <div
        ref={viewportRef}
        className={`${styles.viewport} ${isDragging ? styles.dragging : ''} ${isFullscreen ? styles.fullscreen : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => setPlacementPoint(null)}
        onPointerUp={stopDragging}
        onPointerCancel={stopDragging}
      >
        <div
          ref={mapRef}
          className={`${styles.map} ${isAddingPlot ? styles.placingPlot : ''} ${isAddingLandmark ? styles.placingLandmark : ''} ${isAddingSection ? styles.placingSection : ''}`}
          role="group"
          aria-label={`${cemeteryName} cemetery map`}
          tabIndex={-1}
          onKeyDown={handleMapKeyDown}
        >
          <div className={styles.mapContent} style={mapContentStyle}>
            <div
              className={`${styles.mapGround} ${styles.mapLayerFade} ${!mapDisplayLayers.ground ? styles.mapLayerHidden : ''}`}
              aria-hidden="true"
            >
              <canvas ref={groundCanvasRef} className={styles.groundCanvas} />
              <svg
                className={styles.terrainDetails}
                viewBox={`0 0 ${mapWidth} ${mapHeight}`}
                preserveAspectRatio="none"
              >
                <g className={styles.sectionMarkings}>
                  <path d={`M30 112 V${mapHeight - 114} M${mapWidth - 30} 112 V${mapHeight - 114}`} />
                  <path d={`M46 96 H${mapWidth - 46} M46 ${mapHeight - 96} H${mapWidth - 46}`} />
                </g>
              </svg>
            </div>

            <svg
              className={`${styles.roadNetwork} ${styles.mapLayerFade} ${!mapDisplayLayers.roads ? styles.mapLayerHidden : ''}`}
              viewBox={`0 0 ${mapWidth} ${mapHeight}`}
              preserveAspectRatio="none"
              aria-hidden={!mapDisplayLayers.roads}
            >
              {displayedRoads.map(road => {
                const first = road.points[0];
                const last = road.points[road.points.length - 1];
                return (
                  <g key={road.id}>
                    {road.style === 'marked' ? (
                      <>
                        <path className={styles.roadBeds} d={roadPath(road.points)} strokeWidth={road.width} strokeOpacity={road.surfaceOpacity ?? 1} />
                        <path className={styles.roadMarkings} d={roadPath(road.points)} strokeWidth={Math.max(2, road.width * 0.3)} />
                      </>
                    ) : (
                      <>
                        <path className={styles.roadOutlines} d={roadPath(road.points)} strokeWidth={road.width} strokeOpacity={road.surfaceOpacity ?? 1} />
                        <path className={styles.roadEdges} d={roadPath(road.points)} strokeWidth={Math.max(2, road.width * 0.56)} />
                        {first && last && (
                          <text
                            className={styles.roadLabel}
                            x={(first.x + last.x) / 2}
                            y={Math.min(mapHeight - 4, (first.y + last.y) / 2 + 21)}
                          >
                            ROAD
                          </text>
                        )}
                      </>
                    )}
                  </g>
                );
              })}
            </svg>

            <div
              className={`${styles.sectionLayer} ${styles.mapLayerFade} ${!mapDisplayLayers.sections ? styles.mapLayerHidden : ''} ${!isSectionGridVisible && !isEditing ? styles.sectionLayerGridHidden : ''}`}
              aria-hidden={!mapDisplayLayers.sections}
              aria-label="Cemetery sections"
            >
              {displayedSections.map(section => {
                const sectionIndex = sections.findIndex(current => current.id === section.id);
                const gridColumns = Math.floor(
                  section.width / sectionGridCellWidth,
                );
                const gridRows = Math.floor(
                  section.height / sectionGridCellHeight,
                );
                return (
                  <div
                    key={section.id}
                    className={`${styles.sectionMarker} ${isSectionGridVisible ? styles.sectionMarkerGridVisible : isEditing ? styles.sectionMarkerEditBoundary : styles.sectionMarkerCanvasBoundary} ${selectedSectionId === section.id ? styles.sectionMarkerSelected : ''}`}
                    style={{
                      left: `${(section.x / mapWidth) * 100}%`,
                      top: `${(section.y / mapHeight) * 100}%`,
                      width: `${(section.width / mapWidth) * 100}%`,
                      height: `${(section.height / mapHeight) * 100}%`,
                    }}
                    role="group"
                    aria-label={`Section ${section.name}`}
                    data-map-section={section.id}
                    onPointerDown={event => handleSectionPointerDown(event, section)}
                    onPointerMove={handleSectionPointerMove}
                    onPointerUp={handleSectionPointerUp}
                    onPointerCancel={handleSectionPointerUp}
                    onClick={event => {
                      event.stopPropagation();
                      if (suppressSectionClickRef.current) {
                        suppressSectionClickRef.current = false;
                        return;
                      }
                      if (selectedSectionId === section.id) {
                        setSelectedSectionId(null);
                        setSelectedGridCellKey(null);
                        return;
                      }
                      selectSection(section.id);
                    }}
                  >
                    {(isSectionGridVisible || (isEditing && !isAddingSection)) && (
                      <span className={styles.sectionLabel}>{section.name}</span>
                    )}
                    {isSectionGridVisible && gridColumns > 0 && gridRows > 0 && (
                      <div
                        className={styles.sectionGrid}
                        role="group"
                        aria-label={`${section.name} grid`}
                        style={{
                          width: `${gridColumns * sectionGridCellWidth * scaleX}px`,
                          height: `${gridRows * sectionGridCellHeight * scaleY}px`,
                          gridTemplateColumns: `repeat(${gridColumns}, ${sectionGridCellWidth * scaleX}px)`,
                          gridTemplateRows: `repeat(${gridRows}, ${sectionGridCellHeight * scaleY}px)`,
                        }}
                      >
                        {Array.from({ length: gridColumns * gridRows }, (_, index) => {
                          const row = Math.floor(index / gridColumns);
                          const column = index % gridColumns;
                          const cellKey = `${row}:${column}`;
                          const label = getCemeterySectionGridCellLabel(
                            section,
                            sectionIndex,
                            row,
                            column,
                            gridColumns,
                            gridRows,
                          );
                          return (
                            <div
                              className={`${styles.sectionGridCell} ${isEditing ? styles.sectionGridCellEditable : ''} ${selectedSectionId === section.id && selectedGridCellKey === cellKey ? styles.sectionGridCellSelected : ''} ${column === gridColumns - 1 ? styles.sectionGridCellLastColumn : ''} ${row === gridRows - 1 ? styles.sectionGridCellLastRow : ''}`}
                              key={`${section.id}-${cellKey}`}
                              {...(isEditing
                                ? {
                                    role: 'button' as const,
                                      tabIndex: mapDisplayLayers.sections ? 0 : -1,
                                    'aria-label': label
                                      ? `Rename grid ${label} in ${section.name}`
                                      : `Add a label to row ${row + 1}, column ${column + 1} in ${section.name}`,
                                    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
                                      event.stopPropagation();
                                    },
                                    onClick: (event: ReactMouseEvent<HTMLDivElement>) => {
                                      event.stopPropagation();
                                      selectSection(section.id, cellKey);
                                    },
                                    onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => {
                                      if (event.key === 'Enter' || event.key === ' ') {
                                        event.preventDefault();
                                        selectSection(section.id, cellKey);
                                      }
                                    },
                                  }
                                : {})}
                            >
                              <span
                                className={`${styles.sectionGridCellLabel} ${isEditing ? styles.sectionGridCellLabelEditable : ''} ${selectedSectionId === section.id && selectedGridCellKey === cellKey ? styles.sectionGridCellLabelSelected : ''}`}
                              >
                                {label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {isEditing && selectedSectionId === section.id && !isAddingSection && (
                      <>
                        {(['nw', 'ne', 'sw', 'se'] as const).map(corner => (
                          <span
                            key={corner}
                            className={`${styles.sectionResizeHandle} ${styles[`sectionResize_${corner}`]}`}
                            data-section-resize-corner={corner}
                            aria-hidden="true"
                          />
                        ))}
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            <div
              className={`${styles.landmarkLayer} ${styles.mapLayerFade} ${!mapDisplayLayers.landmarks ? styles.mapLayerHidden : ''}`}
              aria-label="Cemetery landmarks"
              aria-hidden={!mapDisplayLayers.landmarks}
            >
              {displayedLandmarks.map(landmark => (
                <button
                  key={landmark.id}
                  type="button"
                  className={`${styles.landmarkMarker} ${selectedLandmarkId === landmark.id ? styles.landmarkMarkerSelected : ''}`}
                  disabled={!mapDisplayLayers.landmarks}
                  style={{
                    left: `${(landmark.x / mapWidth) * 100}%`,
                    top: `${(landmark.y / mapHeight) * 100}%`,
                    zIndex: selectedLandmarkId === landmark.id ? 1100 : 900,
                  }}
                  aria-label={`${landmark.name}, ${landmark.type}`}
                  title={`${landmark.name} (${landmark.type})`}
                  aria-pressed={selectedLandmarkId === landmark.id}
                  data-map-landmark
                  onPointerDown={event => handleLandmarkPointerDown(event, landmark)}
                  onPointerMove={handleLandmarkPointerMove}
                  onPointerUp={handleLandmarkPointerUp}
                  onPointerCancel={handleLandmarkPointerUp}
                  onClick={event => {
                    event.stopPropagation();
                    setSelectedLandmarkId(landmark.id);
                    setSelectedRoadId(null);
                  }}
                >
                  <span className={styles.landmarkBadge} aria-hidden="true">
                    <CemeteryLandmarkIcon type={landmark.type} />
                  </span>
                </button>
              ))}
            </div>

            {placementPoint && isEditing && !isSaveDecisionOpen && (
              <>
                {isAddingPlot && (() => {
                  const { width, height } = DEFAULT_NEW_PLOT_SIZE;
                  const x = Math.max(0, Math.min(mapWidth - width, placementPoint.x - width / 2));
                  const y = Math.max(0, Math.min(mapHeight - height, placementPoint.y - height / 2));
                  return (
                    <div
                      className={styles.placementPreviewPlot}
                      style={{
                        left: `${(x / mapWidth) * 100}%`,
                        top: `${(y / mapHeight) * 100}%`,
                        width: `${(width / mapWidth) * 100}%`,
                        height: `${(height / mapHeight) * 100}%`,
                      }}
                      aria-hidden="true"
                    />
                  );
                })()}
                {isAddingLandmark && (
                  <div
                    className={styles.placementPreviewLandmark}
                    style={{
                      left: `${(placementPoint.x / mapWidth) * 100}%`,
                      top: `${(placementPoint.y / mapHeight) * 100}%`,
                    }}
                    aria-hidden="true"
                  >
                    <CemeteryLandmarkIcon type={landmarkType} />
                  </div>
                )}
                {isAddingSection && (() => {
                  const width = 220;
                  const height = 140;
                  const x = Math.max(0, Math.min(mapWidth - width, placementPoint.x - width / 2));
                  const y = Math.max(0, Math.min(mapHeight - height, placementPoint.y - height / 2));
                  return (
                    <div
                      className={styles.placementPreviewSection}
                      style={{
                        left: `${(x / mapWidth) * 100}%`,
                        top: `${(y / mapHeight) * 100}%`,
                        width: `${(width / mapWidth) * 100}%`,
                        height: `${(height / mapHeight) * 100}%`,
                      }}
                      aria-hidden="true"
                    />
                  );
                })()}
                {isAddingRoad && (
                  <svg
                    className={styles.placementPreviewRoad}
                    viewBox={`0 0 ${mapWidth} ${mapHeight}`}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    {roadPlacementStart ? (
                      <path
                        d={roadPath([roadPlacementStart, getRoadPlacementEnd(placementPoint)])}
                        className={styles.placementPreviewRoadLine}
                      />
                    ) : (
                      <circle
                        cx={placementPoint.x}
                        cy={placementPoint.y}
                        r="7"
                        className={styles.placementPreviewRoadPoint}
                      />
                    )}
                  </svg>
                )}
              </>
            )}

            {mapDisplayLayers.roads && isEditing && !isSaveDecisionOpen && !isAddingPlot && !isAddingRoad && !isAddingLandmark && !isResizingPlot && (
              <svg
                className={styles.roadEditOverlay}
                viewBox={`0 0 ${mapWidth} ${mapHeight}`}
                preserveAspectRatio="none"
                aria-label="Road editor"
                onPointerMove={handleRoadPointPointerMove}
                onPointerUp={handleRoadPointPointerUp}
                onPointerCancel={handleRoadPointPointerUp}
              >
                {displayedRoads.map(road => (
                  <g key={road.id}>
                    {(selectedRoadId === road.id ||
                      recentRoadBranch?.sourceRoadId === road.id ||
                      recentRoadBranch?.branchRoadId === road.id) && (
                      <path className={styles.selectedRoadPath} d={roadPath(road.points)} />
                    )}
                    <path
                      className={styles.roadSelectPath}
                      d={roadPath(road.points)}
                      strokeWidth={Math.max(road.width, 16)}
                      role="button"
                      tabIndex={0}
                      aria-label={`Select and move road ${road.id}. Drag to move; drag points to reshape.`}
                      onContextMenu={event => openRoadContextMenu(event, road)}
                      onPointerDown={event => {
                        handleRoadPointerDown(event, road);
                      }}
                      onClick={() => {
                        selectRoad(road.id);
                      }}
                      onKeyDown={event => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          selectRoad(road.id);
                        }
                      }}
                    />
                    {selectedRoadId === road.id && road.points.map((point, index) => (
                      <circle
                        key={`${road.id}-${index}`}
                        className={`${styles.roadVertex} ${selectedRoadPointIndex === index ? styles.roadVertexSelected : ''}`}
                        cx={point.x}
                        cy={point.y}
                        r={6}
                        role="button"
                        tabIndex={0}
                        aria-label={`Road point ${index + 1}`}
                        aria-pressed={selectedRoadPointIndex === index}
                        onPointerDown={event => handleRoadPointPointerDown(event, road, index)}
                        onClick={event => {
                          event.stopPropagation();
                          selectRoad(road.id, index);
                        }}
                        onKeyDown={event => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            selectRoad(road.id, index);
                          }
                        }}
                      />
                    ))}
                  </g>
                ))}
              </svg>
            )}

            {plots.map((plot, index) => {
              const position =
                previewPositions[plot.id] ??
                plot.position ??
                getDefaultPlotPosition(index, isLowerCemetery);
              const selected = selectedPlotId === plot.id;
              const multiSelected = selectedPlotIds.has(plot.id);
              const isVisible = visiblePlotIds.has(plot.id);
              const plotFrameStyle: CSSProperties = {
                left: `${(position.x / mapWidth) * 100}%`,
                top: `${(position.y / mapHeight) * 100}%`,
                width: `${(position.width / mapWidth) * 100}%`,
                height: `${(position.height / mapHeight) * 100}%`,
                opacity: mapDisplayLayers.graves ? (isVisible ? 1 : 0.18) : 0,
                pointerEvents: mapDisplayLayers.graves ? undefined : 'none',
                zIndex: index + 1,
                transform: `rotate(${position.rotation ?? 0}deg)`,
                transformOrigin: 'center',
              };
              const labelStyle: CSSProperties = {
                left: `${((position.x + position.width / 2) / mapWidth) * 100}%`,
                top: `${(Math.max(0, position.y - 7) / mapHeight) * 100}%`,
                bottom: 'auto',
                transform: 'translate(-50%, -100%)',
                zIndex: 1000,
              };
              const plotClassName = [
                styles.plot,
                plot.referenceBlue ? styles.bluePlot : '',
                selected && !isEditing ? styles.selectedPlot : '',
                multiSelected && (!isEditing || selectedPlotIds.size > 1) ? styles.multiSelectedPlot : '',
              ].filter(Boolean).join(' ');
              return (
                <Fragment key={plot.id}>
                <div
                  className={`${styles.plotFrame} ${styles.mapLayerFade} ${isEditing ? styles.editablePlot : ''}`}
                  data-map-plot={plot.id}
                  style={plotFrameStyle}
                  aria-hidden={!mapDisplayLayers.graves}
                  onPointerDown={event => handlePlotPointerDown(event, plot, position)}
                  onPointerMove={handlePlotPointerMove}
                  onPointerUp={handlePlotPointerUp}
                  onPointerCancel={handlePlotPointerUp}
                  onContextMenu={event => openPlotContextMenu(event, plot)}
                >
                  <button
                    type="button"
                    className={plotClassName}
                    data-status={plot.status}
                    disabled={!mapDisplayLayers.graves}
                    aria-label={`${getDisplayPlotLabel(plot.label)}, ${plot.status}${plot.peopleCount && plot.peopleCount > 1 ? `, ${plot.peopleCount} people` : ''}${plot.name ? `, ${plot.name}` : ''}${plot.restingCount ? `, ${plot.restingCount} resting` : ''}`}
                    title={`${getDisplayPlotLabel(plot.label)} · ${plot.status}`}
                    aria-pressed={multiSelected || selected}
                    style={{
                      position: 'relative',
                      zIndex: 1,
                    }}
                    onClick={event => {
                      if (event.ctrlKey || event.metaKey) return;
                      if (suppressPlotClickRef.current) {
                        suppressPlotClickRef.current = false;
                        return;
                      }
                      if (selectedPlotId === plot.id) {
                        setSelectedPlotIds(new Set());
                        onClearPlotSelection();
                        return;
                      }
                      setSelectedPlotIds(new Set([plot.id]));
                      onSelectPlot(plot);
                    }}
                  />
                  {isEditing && !isResizingPlot && selected && (
                    <button
                      type="button"
                      className={styles.rotateHandle}
                      data-rotate-handle="true"
                      disabled={!mapDisplayLayers.graves}
                      aria-label={`Rotate ${getDisplayPlotLabel(plot.label)}`}
                      title="Drag or use [ and ] to rotate by 90 degrees"
                      style={{ top: '-24px' }}
                    />
                  )}
                  {isEditing && isResizingPlot && (selected || multiSelected) && (
                    <>
                      {(['nw', 'ne', 'sw', 'se'] as const).map(corner => (
                        <button
                          key={corner}
                          type="button"
                          className={`${styles.resizeHandle} ${styles[`resizeHandle_${corner}`]}`}
                          data-resize-handle="true"
                          data-resize-corner={corner}
                          disabled={!mapDisplayLayers.graves}
                          aria-label={
                            selectedPlotIds.size > 1
                              ? `Resize all ${selectedPlotIds.size} selected graves from ${corner.toUpperCase()} corner`
                              : `Resize ${getDisplayPlotLabel(plot.label)} from ${corner.toUpperCase()} corner`
                          }
                          title={
                            selectedPlotIds.size > 1
                              ? `Drag to resize all ${selectedPlotIds.size} selected graves`
                              : `Drag ${corner.toUpperCase()} corner to resize`
                          }
                        />
                      ))}
                    </>
                  )}
                </div>
                {selected && (
                  editingPlotLabelId === plot.id ? (
                    <>
                      <input
                        ref={plotLabelInputRef}
                        className={`${styles.inlinePlotLabelInput} ${!mapDisplayLayers.graves ? styles.mapLayerHidden : ''}`}
                        style={labelStyle}
                        value={plotLabelDraft}
                        maxLength={120}
                        disabled={!mapDisplayLayers.graves}
                        aria-hidden={!mapDisplayLayers.graves}
                        aria-label={`Grave name for ${getDisplayPlotLabel(plot.label)}`}
                        aria-invalid={Boolean(plotLabelError)}
                        aria-describedby={plotLabelError ? `grave-label-error-${plot.id}` : undefined}
                        data-grave-label-control="true"
                        onPointerDown={event => event.stopPropagation()}
                        onClick={event => event.stopPropagation()}
                        onChange={event => {
                          setPlotLabelDraft(event.target.value);
                          setPlotLabelError('');
                        }}
                        onBlur={handlePlotLabelBlur}
                        onKeyDown={event => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            commitPlotLabel();
                          } else if (event.key === 'Escape') {
                            cancelPlotLabelEdit();
                          }
                        }}
                        placeholder="Grave name or number"
                      />
                      {plotLabelError && (
                        <span
                          className={`${styles.inlinePlotLabelError} ${!mapDisplayLayers.graves ? styles.mapLayerHidden : ''}`}
                          id={`grave-label-error-${plot.id}`}
                          role="alert"
                          aria-hidden={!mapDisplayLayers.graves}
                          style={{ ...labelStyle, top: `${(Math.max(0, position.y - 39) / mapHeight) * 100}%` }}
                        >
                          {plotLabelError}
                        </span>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      className={`${styles.selectedPlotLabel} ${!mapDisplayLayers.graves ? styles.mapLayerHidden : ''}`}
                      style={labelStyle}
                      data-grave-label-control="true"
                      disabled={!mapDisplayLayers.graves}
                      aria-hidden={!mapDisplayLayers.graves}
                      aria-label={`${getDisplayPlotLabel(plot.label)}; double-click to edit name`}
                      title="Double-click to edit grave name"
                      onPointerDown={event => event.stopPropagation()}
                      onClick={event => event.stopPropagation()}
                      onDoubleClick={event => {
                        event.preventDefault();
                        event.stopPropagation();
                        if (isSaveDecisionOpen || isAddingPlot || isAddingRoad) return;
                        if (!isEditing) onToggleEditing();
                        setPlotLabelDraft(getDisplayPlotLabel(plot.label));
                        setPlotLabelError('');
                        setEditingPlotLabelId(plot.id);
                      }}
                    >
                      {getDisplayPlotLabel(plot.label)}
                    </button>
                  )
                )}
                </Fragment>
              );
            })}
          </div>
        </div>

        {mapOverlay}

        {isSaveDecisionOpen && (
          <div
            className={styles.saveDecisionBackdrop}
            aria-hidden="true"
            onPointerDown={event => event.stopPropagation()}
            onPointerMove={event => event.stopPropagation()}
            onPointerUp={event => event.stopPropagation()}
            onClick={event => event.stopPropagation()}
          />
        )}

        <div
          className={`${styles.editToolbar} ${isEditing ? styles.editToolbarEditing : ''} ${
            isSaveDecisionOpen ? styles.editToolbarDecision : ''
          }`}
          role={isSaveDecisionOpen ? 'dialog' : isEditing ? 'toolbar' : undefined}
          aria-modal={isSaveDecisionOpen || undefined}
          aria-labelledby={isSaveDecisionOpen ? 'save-decision-title' : undefined}
          aria-describedby={isSaveDecisionOpen ? 'save-decision-message' : undefined}
          aria-label={isEditing && !isSaveDecisionOpen ? 'Cemetery layout editing tools' : undefined}
          data-map-control="true"
          onPointerDown={event => event.stopPropagation()}
        >
          {!isEditing ? (
            <button
              type="button"
              className={`${styles.editModeButton} ${styles.openEditorButton}`}
              onClick={onToggleEditing}
              aria-pressed={false}
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                <path d="M4 13.8 13.9 3.9a1.5 1.5 0 0 1 2.2 0l.1.1a1.5 1.5 0 0 1 0 2.1l-9.9 10L3 17l.6-3.2Z" />
                <path d="m11.9 5.9 2.2 2.2M3.5 17h13" />
              </svg>
              Edit layout
            </button>
          ) : isSaveDecisionOpen ? (
            <div className={styles.decisionWorkspace}>
              <div className={`${styles.editorIdentity} ${styles.decisionIdentity}`}>
                <span
                  className={`${styles.decisionMark} ${!hasDraftChanges ? styles.decisionMarkReady : ''}`}
                  aria-hidden="true"
                />
                <div className={styles.decisionCopy}>
                  <span className={styles.editorEyebrow} id="save-decision-title">
                    {hasDraftChanges ? 'UNSAVED CHANGES' : 'NO PENDING CHANGES'}
                  </span>
                  <span className={styles.saveDecisionMessage} id="save-decision-message">
                    {hasDraftChanges ? 'Review this draft before leaving.' : 'Your layout is up to date.'}
                  </span>
                </div>
              </div>
              <div className={styles.saveDecision} role="group" aria-label="Unsaved map changes">
                <button
                  type="button"
                  className={`${styles.editModeButton} ${styles.discardChangesButton}`}
                  disabled={!hasDraftChanges}
                  onClick={onDiscardChanges}
                >
                  Discard
                </button>
                <button
                  type="button"
                  className={`${styles.editModeButton} ${styles.saveChangesButton}`}
                  disabled={!hasDraftChanges}
                  onClick={onSaveChanges}
                >
                  <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
                    <path d="m3.25 8.25 3 3 6.5-6.5" />
                  </svg>
                  Save changes
                </button>
                <button
                  type="button"
                  className={`${styles.editModeButton} ${styles.continueEditingButton}`}
                  onClick={onContinueEditing}
                >
                  Keep editing
                </button>
              </div>
            </div>
          ) : (
            <div className={styles.editorWorkspace}>
              <div className={styles.editorHeader}>
                <div className={styles.editorIdentity}>
                  <div className={styles.editorIdentityMeta}>
                    <span className={styles.editorEyebrow}>LAYOUT EDITOR</span>
                    <span
                      className={`${styles.draftStatus} ${hasDraftChanges ? styles.draftStatusChanged : ''}`}
                      aria-label={hasDraftChanges ? 'Unsaved draft' : 'Draft mode'}
                      title={hasDraftChanges ? 'Unsaved draft' : 'Draft mode'}
                    >
                      <i aria-hidden="true" />
                      {hasDraftChanges ? 'Unsaved draft' : 'Draft mode'}
                    </span>
                  </div>
                  <span className={styles.editorInstruction} role="status" aria-live="polite">
                    {isAddingPlot
                      ? 'Click the map to place a grave.'
                      : isAddingRoad
                        ? 'Click the map to draw a road.'
                        : isAddingLandmark
                          ? 'Click the map to place a landmark.'
                          : isAddingSection
                            ? 'Mark out a cemetery section on the map.'
                            : isResizingPlot
                              ? 'Drag a grave edge to resize it.'
                              : isGroundAdjusterOpen
                                ? 'Use the ground controls to adjust the map.'
                                : 'Select a grave to edit it, or choose a map tool.'}
                  </span>
                </div>
                <button
                  type="button"
                  className={`${styles.editModeButton} ${styles.finishEditingButton}`}
                  onClick={onToggleEditing}
                  aria-pressed
                  aria-label="Finish editing"
                  title={hasDraftChanges ? 'Review save or discard options' : 'Finish editing'}
                >
                  <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                    <path d="m4 10.5 4 4 8-9" />
                  </svg>
                </button>
              </div>
              <div className={styles.editorTools}>
                <div className={styles.toolPalette} role="group" aria-label="Layout tools">
                  <button
                    type="button"
                    className={styles.iconTool}
                    onClick={onUndo}
                    disabled={!canUndo}
                    aria-label="Undo map edit"
                    title="Undo (Ctrl/Cmd+Z)"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 14 4 9l5-5" /><path d="M4 9h9a7 7 0 0 1 0 14h-2" /></svg>
                  </button>
                  <button
                    type="button"
                    className={styles.iconTool}
                    onClick={onRedo}
                    disabled={!canRedo}
                    aria-label="Redo map edit"
                    title="Redo (Ctrl/Cmd+Shift+Z or Ctrl+Y)"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m15 14 5-5-5-5" /><path d="M20 9h-9a7 7 0 0 0 0 14h2" /></svg>
                  </button>
                  <span className={styles.paletteDivider} aria-hidden="true" />
                  <button
                    type="button"
                    className={`${styles.iconTool} ${!isAddingPlot && !isAddingRoad && !isAddingLandmark && !isResizingPlot && !isGroundAdjusterOpen ? styles.iconToolActive : ''}`}
                    onClick={() => {
                      setIsResizingPlot(false);
                      setIsGroundAdjusterOpen(false);
                      onSelectTool();
                    }}
                    aria-label="Select and move"
                    aria-pressed={!isAddingPlot && !isAddingRoad && !isAddingLandmark && !isResizingPlot && !isGroundAdjusterOpen}
                    title="Select and move (V); use arrow keys to nudge the selected grave, Shift+Arrow for 10px"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5 3 12 11-5 .6 2.4 5.2-2.4 1.1-2.5-5.2L6 19 5 3Z" /></svg>
                  </button>
                  <button
                    type="button"
                    className={`${styles.iconTool} ${styles.eraseTool} ${selectedRoad || selectedLandmark || deletableSelectedPlots.length ? styles.iconToolReady : ''}`}
                    onClick={() => {
                      if (selectedRoad) {
                        onRoadsChange(roads.filter(road => road.id !== selectedRoad.id));
                        setSelectedRoadId(null);
                        setRecentRoadBranch(null);
                      } else if (selectedLandmark) {
                        onLandmarksChange(landmarks.filter(landmark => landmark.id !== selectedLandmark.id));
                        setSelectedLandmarkId(null);
                      } else if (selectedSection) {
                        onSectionsChange(sections.filter(section => section.id !== selectedSection.id));
                        setSelectedSectionId(null);
                      } else if (deletableSelectedPlots.length) {
                        onDeleteSelectedPlots(deletableSelectedPlots.map(plot => plot.id));
                        setSelectedPlotIds(new Set());
                      }
                    }}
                    disabled={!selectedRoad && !selectedLandmark && !selectedSection && !deletableSelectedPlots.length}
                    aria-label={hasMultipleSelectedPlots ? `Delete ${deletableSelectedPlots.length} selected graves` : 'Erase selected item'}
                    title={
                      selectedRoad
                        ? 'Delete selected road'
                        : selectedLandmark
                          ? `Delete ${selectedLandmark.name}`
                        : selectedSection
                          ? `Delete ${selectedSection.name}`
                        : hasMultipleSelectedPlots
                          ? `Delete ${deletableSelectedPlots.length} selected empty graves`
                          : selectedPlotId
                            ? `Delete Grave ${selectedPlotLabel}`
                            : 'Select a grave or road to delete'
                    }
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <path d="M4 7h16" />
                      <path d="M10 11v6M14 11v6" />
                      <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
                      <path d="M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7" />
                    </svg>
                  </button>
                  <span className={styles.paletteDivider} aria-hidden="true" />
                  <button
                    type="button"
                    className={`${styles.iconTool} ${isAddingRoad ? styles.iconToolActive : ''}`}
                    onClick={() => {
                      setIsResizingPlot(false);
                      setIsGroundAdjusterOpen(false);
                      setSelectedRoadId(null);
                      setRecentRoadBranch(null);
                      setRoadPlacementStart(null);
                      onToggleAddingRoad();
                    }}
                    aria-pressed={isAddingRoad}
                    aria-label={isAddingRoad ? 'Cancel drawing road' : 'Draw road'}
                    title="Draw road (L)"
                    disabled={!isAddingRoad && roads.length >= 200}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <path d="M6 20 9.5 4M18 20 14.5 4" />
                      <path d="M12 6v2.5M12 11.2v2.6M12 16.5V19" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`${styles.iconTool} ${isAddingLandmark ? styles.iconToolActive : ''}`}
                    onClick={() => {
                      setIsResizingPlot(false);
                      setIsGroundAdjusterOpen(false);
                      setSelectedRoadId(null);
                      onToggleAddingLandmark();
                    }}
                    aria-pressed={isAddingLandmark}
                    aria-label={isAddingLandmark ? 'Cancel adding landmark' : 'Add landmark'}
                    title="Place landmark"
                    disabled={!isAddingLandmark && landmarks.length >= 500}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <path d="M12 21.5s6.8-6 6.8-12a6.8 6.8 0 1 0-13.6 0c0 6 6.8 12 6.8 12Z" />
                      <circle cx="12" cy="9.5" r="2.4" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`${styles.iconTool} ${isAddingSection ? styles.iconToolActive : ''}`}
                    onClick={() => {
                      setIsResizingPlot(false);
                      setIsGroundAdjusterOpen(false);
                      setSelectedRoadId(null);
                      setSelectedLandmarkId(null);
                      onToggleAddingSection();
                    }}
                    aria-pressed={isAddingSection}
                    aria-label={isAddingSection ? 'Cancel adding section' : 'Add section'}
                    title="Add cemetery section"
                    disabled={!isAddingSection && sections.length >= 100}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <rect x="4" y="4" width="16" height="16" rx="2" strokeDasharray="3.2 2.4" />
                      <path d="M12 4v16M4 12h16" strokeOpacity="0.6" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`${styles.iconTool} ${isSectionGridVisible ? styles.iconToolActive : ''}`}
                    onClick={() => setIsSectionGridVisible(current => !current)}
                    aria-pressed={isSectionGridVisible}
                    aria-label={isSectionGridVisible ? 'Hide section grid' : 'Show section grid'}
                    title={isSectionGridVisible ? 'Hide section grid' : 'Show section grid'}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <rect x="3" y="3" width="18" height="18" />
                      <path d="M9 3v18m6-18v18M3 9h18M3 15h18" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`${styles.iconTool} ${isAddingPlot ? styles.iconToolActive : ''}`}
                    onClick={() => {
                      setIsResizingPlot(false);
                      setIsGroundAdjusterOpen(false);
                      onToggleAddingPlot();
                    }}
                    aria-pressed={isAddingPlot}
                    aria-label={isAddingPlot ? 'Cancel adding grave' : 'Add grave'}
                    title="Add grave (R)"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <path d="M6 19.5V10a5 5 0 0 1 10 0v2" />
                      <path d="M4 19.5h10" />
                      <path d="M17.5 14v6M14.5 17h6" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`${styles.iconTool} ${isResizingPlot ? styles.iconToolActive : ''}`}
                    onClick={() => {
                      setSelectedRoadId(null);
                      setRecentRoadBranch(null);
                      setIsResizingPlot(true);
                      setIsGroundAdjusterOpen(false);
                      onSelectTool();
                    }}
                    aria-pressed={isResizingPlot}
                    aria-label="Resize grave"
                    title="Resize grave"
                    disabled={!selectedPlotId}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <path d="M15 4h5v5" />
                      <path d="M9 20H4v-5" />
                      <path d="M20 4 14 10" />
                      <path d="M4 20l6-6" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`${styles.iconTool} ${isGroundAdjusterOpen ? styles.iconToolActive : ''}`}
                    onClick={() => {
                      setIsResizingPlot(false);
                      setSelectedRoadId(null);
                      setRecentRoadBranch(null);
                      setIsGroundAdjusterOpen(current => !current);
                      onSelectTool();
                    }}
                    aria-pressed={isGroundAdjusterOpen}
                    aria-label="Adjust map ground"
                    title="Adjust map ground"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <path d="M12 3v4M12 17v4M3 12h4M17 12h4" />
                      <path d="m9.5 5.5 2.5-2.5 2.5 2.5M9.5 18.5 12 21l2.5-2.5M5.5 9.5 3 12l2.5 2.5M18.5 9.5 21 12l-2.5 2.5" />
                      <rect x="9" y="9" width="6" height="6" rx="1" />
                    </svg>
                  </button>
                  <span className={styles.paletteDivider} aria-hidden="true" />
                  <div className={styles.layerToolWrap} data-layer-menu>
                    <button
                      type="button"
                      className={`${styles.iconTool} ${isLayerMenuOpen ? styles.iconToolActive : ''}`}
                      onClick={event => {
                        const rect = event.currentTarget.getBoundingClientRect();
                        setLayerMenuPosition({
                          x: Math.max(8, Math.min(rect.right + 8, window.innerWidth - 188)),
                          y: Math.max(8, Math.min(rect.top, window.innerHeight - 210)),
                        });
                        setIsLayerMenuOpen(current => !current);
                      }}
                      aria-expanded={isLayerMenuOpen}
                      aria-haspopup="menu"
                      aria-label="Layer options"
                      title="Layer options"
                      disabled={!selectedRoad && selectedPlotIndex < 0}
                    >
                      <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 12 9 5 9-5M3 16l9 5 9-5" /></svg>
                    </button>
                  </div>
                </div>
                {isSectionGridVisible && (
                  <div className={`${styles.toolInspector} ${styles.gridCellSizeInspector}`} role="group" aria-label="Section grid cell size">
                    <span className={styles.toolInspectorLabel}>GRID CELL SIZE</span>
                    <label>
                      <span>Width</span>
                      <input
                        type="number"
                        min={CEMETERY_SECTION_GRID_CELL_MIN_SIZE}
                        max={CEMETERY_SECTION_GRID_CELL_MAX_SIZE}
                        step="1"
                        value={gridCellWidthDraft}
                        aria-label="Grid cell width in map units"
                        onChange={event => {
                          setGridCellWidthDraft(event.currentTarget.value);
                          setGridCellSizeError('');
                        }}
                        onBlur={commitGridCellSize}
                        onKeyDown={event => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                      />
                    </label>
                    <label>
                      <span>Height</span>
                      <input
                        type="number"
                        min={CEMETERY_SECTION_GRID_CELL_MIN_SIZE}
                        max={CEMETERY_SECTION_GRID_CELL_MAX_SIZE}
                        step="1"
                        value={gridCellHeightDraft}
                        aria-label="Grid cell height in map units"
                        onChange={event => {
                          setGridCellHeightDraft(event.currentTarget.value);
                          setGridCellSizeError('');
                        }}
                        onBlur={commitGridCellSize}
                        onKeyDown={event => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                      />
                    </label>
                    <span className={styles.inspectorHint}>Map units · {CEMETERY_SECTION_GRID_CELL_MIN_SIZE}–{CEMETERY_SECTION_GRID_CELL_MAX_SIZE}</span>
                    {gridCellSizeError && <span role="alert" className={styles.gridCellSizeError}>{gridCellSizeError}</span>}
                  </div>
                )}
                {isAddingLandmark && (
                  <div className={`${styles.toolInspector} ${styles.landmarkInspector}`}>
                    <label>
                      <span className={styles.toolInspectorLabel}>LANDMARK TYPE</span>
                      <select
                        value={landmarkType}
                        onChange={event => {
                          const type = CEMETERY_LANDMARK_TYPES.find(
                            option => option === event.currentTarget.value,
                          );
                          if (type) onLandmarkTypeChange(type);
                        }}
                        aria-label="Landmark category"
                      >
                        {CEMETERY_LANDMARK_TYPES.map(type => (
                          <option key={type} value={type}>{CEMETERY_LANDMARK_TYPE_LABELS[type]}</option>
                        ))}
                      </select>
                    </label>
                    <span className={styles.inspectorHint}>Click the map to place a marker.</span>
                  </div>
                )}
                {selectedRoad && !isAddingRoad && !isAddingPlot && !isAddingLandmark && !isResizingPlot && (
                  <div className={styles.toolInspector}>
                    <button
                      type="button"
                      className={styles.inspectorButton}
                      onClick={addRoadBend}
                      disabled={selectedRoad.points.length >= 100}
                      title="Add a control point to the selected road"
                    >
                      + Bend
                    </button>
                    <div className={styles.roadBranchGroup}>
                      <span className={styles.toolInspectorLabel}>
                        {selectedRoadPointIndex === null
                          ? 'SELECT A ROAD POINT'
                          : `CONNECT FROM POINT ${selectedRoadPointIndex + 1}`}
                      </span>
                      <span className={styles.inspectorHint}>
                        {selectedRoadPointIndex === null
                          ? 'Choose a yellow point, then a direction.'
                          : 'Choose a direction, then click the map to set the length.'}
                      </span>
                      <div className={styles.roadBranchCompass} role="group" aria-label="Add connecting road">
                        <button
                          type="button"
                          className={styles.roadBranchUp}
                          onClick={() => startRoadFromSelectedPoint('up')}
                          disabled={selectedRoadPointIndex === null || roads.length >= 200}
                          aria-label="Add connecting road upward"
                          title="Add connecting road upward"
                        >
                          <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M10 15V5M5.5 9.5 10 5l4.5 4.5" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          className={styles.roadBranchRight}
                          onClick={() => startRoadFromSelectedPoint('right')}
                          disabled={selectedRoadPointIndex === null || roads.length >= 200}
                          aria-label="Add connecting road to the right"
                          title="Add connecting road to the right"
                        >
                          <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M5 10h10M10.5 5.5 15 10l-4.5 4.5" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          className={styles.roadBranchDown}
                          onClick={() => startRoadFromSelectedPoint('down')}
                          disabled={selectedRoadPointIndex === null || roads.length >= 200}
                          aria-label="Add connecting road downward"
                          title="Add connecting road downward"
                        >
                          <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M10 5v10M5.5 10.5 10 15l4.5-4.5" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          className={styles.roadBranchLeft}
                          onClick={() => startRoadFromSelectedPoint('left')}
                          disabled={selectedRoadPointIndex === null || roads.length >= 200}
                          aria-label="Add connecting road to the left"
                          title="Add connecting road to the left"
                        >
                          <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M15 10H5M9.5 5.5 5 10l4.5 4.5" />
                          </svg>
                        </button>
                        <span className={styles.roadBranchCenter} aria-hidden="true">
                          <svg width="10" height="10" viewBox="0 0 12 12" fill="currentColor">
                            <circle cx="6" cy="6" r="3.5" />
                          </svg>
                        </span>
                      </div>
                    </div>
                    <div className={styles.widthControl} role="group" aria-label="Selected road width">
                      <button
                        type="button"
                        className={styles.widthButton}
                        onClick={() => updateSelectedRoad(road => ({ ...road, width: Math.max(4, road.width - 2) }))}
                        aria-label="Narrow selected road"
                      >−</button>
                      <span>{selectedRoad.width} px</span>
                      <button
                        type="button"
                        className={styles.widthButton}
                        onClick={() => updateSelectedRoad(road => ({ ...road, width: Math.min(60, road.width + 2) }))}
                        aria-label="Widen selected road"
                      >+</button>
                    </div>
                    <label className={styles.roadOpacityControl}>
                      <span className={styles.roadOpacityLabel}>
                        Dark surface
                        <output className={styles.roadOpacityValue}>
                          {Math.round((selectedRoad.surfaceOpacity ?? 1) * 100)}%
                        </output>
                      </span>
                      <input
                        className={styles.roadOpacitySlider}
                        type="range"
                        min="0"
                        max="100"
                        step="5"
                        value={Math.round((selectedRoad.surfaceOpacity ?? 1) * 100)}
                        aria-label="Selected road dark surface opacity"
                        onChange={event => {
                          const surfaceOpacity = event.currentTarget.valueAsNumber / 100;
                          updateSelectedRoad(road => ({ ...road, surfaceOpacity }));
                        }}
                      />
                    </label>
                  </div>
                )}
                {selectedSection && !selectedRoad && !selectedLandmark && !isAddingSection && !isAddingLandmark && !isAddingRoad && !isAddingPlot && !isResizingPlot && (
                  <div className={`${styles.toolInspector} ${styles.landmarkInspector}`}>
                    <label>
                      <span className={styles.toolInspectorLabel}>SECTION NAME</span>
                      <input
                        type="text"
                        value={sectionNameDraft}
                        aria-label="Section name"
                        maxLength={80}
                        onChange={event => setSectionNameDraft(event.currentTarget.value)}
                        onBlur={() => {
                          const name = sectionNameDraft.trim();
                          if (!name) {
                            setSectionNameDraft(selectedSection.name);
                            return;
                          }
                          if (name !== selectedSection.name) {
                            onSectionsChange(sections.map(section =>
                              section.id === selectedSection.id ? { ...section, name } : section,
                            ));
                          }
                        }}
                        onKeyDown={event => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                      />
                    </label>
                    <label>
                      <span className={styles.toolInspectorLabel}>GRID LABEL</span>
                      <input
                        type="text"
                        value={gridLabelDraft}
                        aria-label="Grid label"
                        placeholder={selectedGridCellKey === null ? 'Select a grid cell on the map' : 'Enter a label for this grid cell'}
                        maxLength={40}
                        disabled={selectedGridCellKey === null}
                        onChange={event => setGridLabelDraft(event.currentTarget.value)}
                        onBlur={commitGridLabel}
                        onKeyDown={event => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                          if (event.key === 'Escape') {
                            event.preventDefault();
                            setGridLabelDraft(selectedGridLabel);
                          }
                        }}
                      />
                    </label>
                    <span className={styles.inspectorHint}>
                      Cells are 35 x 55 map units. Select any cell to add or edit its label; larger sections fit more cells.
                    </span>
                  </div>
                )}
                {selectedLandmark && !selectedRoad && !isAddingLandmark && !isAddingRoad && !isAddingPlot && !isResizingPlot && (
                  <div className={`${styles.toolInspector} ${styles.landmarkInspector}`}>
                    <label>
                      <span className={styles.toolInspectorLabel}>LOCATION NAME</span>
                      <input
                        type="text"
                        value={landmarkNameDraft}
                        aria-label="Landmark name"
                        maxLength={80}
                        onChange={event => setLandmarkNameDraft(event.currentTarget.value)}
                        onBlur={() => {
                          const name = landmarkNameDraft.trim();
                          if (!name) {
                            setLandmarkNameDraft(selectedLandmark.name);
                            return;
                          }
                          if (name !== selectedLandmark.name) {
                            onLandmarksChange(landmarks.map(landmark =>
                              landmark.id === selectedLandmark.id ? { ...landmark, name } : landmark,
                            ));
                          }
                        }}
                        onKeyDown={event => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                      />
                    </label>
                    <span className={styles.inspectorHint}>Drag the marker to move it. Use Erase to remove it.</span>
                  </div>
                )}
                {selectedPlot && selectedPlotPosition && !selectedRoad && !selectedLandmark && !isAddingRoad && !isAddingPlot && !isAddingLandmark && !isResizingPlot && (
                  <div className={`${styles.toolInspector} ${styles.plotInspector}`}>
                    <div className={styles.plotInspectorHeader}>
                      <span>GRAVE SIZE</span>
                      <strong>{getDisplayPlotLabel(selectedPlot.label)}</strong>
                    </div>
                    <label className={styles.plotDimensionControl}>
                      <span>Width</span>
                      <input
                        type="number"
                        min={MIN_PLOT_WIDTH}
                        max={mapWidth - selectedPlotPosition.x}
                        step="any"
                        value={plotWidthDraft}
                        aria-label="Selected grave width"
                        onChange={event => setPlotWidthDraft(event.currentTarget.value)}
                        onBlur={event => commitPlotDimension('width', event.currentTarget.value)}
                        onKeyDown={event => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                      />
                    </label>
                    <label className={styles.plotDimensionControl}>
                      <span>Height</span>
                      <input
                        type="number"
                        min={MIN_PLOT_HEIGHT}
                        max={mapHeight - selectedPlotPosition.y}
                        step="any"
                        value={plotHeightDraft}
                        aria-label="Selected grave height"
                        onChange={event => setPlotHeightDraft(event.currentTarget.value)}
                        onBlur={event => commitPlotDimension('height', event.currentTarget.value)}
                        onKeyDown={event => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                      />
                    </label>
                    <label className={styles.plotDimensionControl}>
                      <span>Layers</span>
                      <input
                        type="number"
                        min="1"
                        max={MAX_PLOT_LAYERS}
                        step="1"
                        value={plotLayerCountDraft}
                        aria-label="Selected grave layer count"
                        onChange={event => setPlotLayerCountDraft(event.currentTarget.value)}
                        onBlur={event => commitPlotLayerCount(event.currentTarget.value)}
                        onKeyDown={event => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {isEditing && !isSaveDecisionOpen && isGroundAdjusterOpen && onResizeGround && (
          <div className={styles.groundAdjuster} data-map-control="true" aria-label="Map ground adjuster">
            <div className={styles.groundAdjusterHeader}>
              <span>Map ground</span>
              <strong>{Math.round(mapWidth)} × {Math.round(mapHeight)}</strong>
            </div>
            <div className={styles.groundAdjusterCompass}>
              <div className={styles.groundPreview} aria-hidden="true">
                <span />
              </div>
              <button className={styles.groundAdjustUp} type="button" onPointerDown={event => event.stopPropagation()} onClick={() => resizeGround('top', 200)} aria-label="Expand ground upward" title="Expand upward">
                <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M10 16V4M5 9l5-5 5 5" /></svg>
              </button>
              <button className={styles.groundShrinkUp} type="button" disabled={!canShrinkGround('top')} onPointerDown={event => event.stopPropagation()} onClick={() => resizeGround('top', -200)} aria-label="Decrease ground upward" title="Decrease upward">
                <span aria-hidden="true">−</span>
              </button>
              <button className={styles.groundAdjustRight} type="button" onPointerDown={event => event.stopPropagation()} onClick={() => resizeGround('right', 200)} aria-label="Expand ground right" title="Expand right">
                <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M4 10h12M11 5l5 5-5 5" /></svg>
              </button>
              <button className={styles.groundShrinkRight} type="button" disabled={!canShrinkGround('right')} onPointerDown={event => event.stopPropagation()} onClick={() => resizeGround('right', -200)} aria-label="Decrease ground right" title="Decrease right">
                <span aria-hidden="true">−</span>
              </button>
              <button className={styles.groundAdjustDown} type="button" onPointerDown={event => event.stopPropagation()} onClick={() => resizeGround('bottom', 200)} aria-label="Expand ground downward" title="Expand downward">
                <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M10 4v12M5 11l5 5 5-5" /></svg>
              </button>
              <button className={styles.groundShrinkDown} type="button" disabled={!canShrinkGround('bottom')} onPointerDown={event => event.stopPropagation()} onClick={() => resizeGround('bottom', -200)} aria-label="Decrease ground downward" title="Decrease downward">
                <span aria-hidden="true">−</span>
              </button>
              <button className={styles.groundAdjustLeft} type="button" onPointerDown={event => event.stopPropagation()} onClick={() => resizeGround('left', 200)} aria-label="Expand ground left" title="Expand left">
                <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M16 10H4M9 5l-5 5 5 5" /></svg>
              </button>
              <button className={styles.groundShrinkLeft} type="button" disabled={!canShrinkGround('left')} onPointerDown={event => event.stopPropagation()} onClick={() => resizeGround('left', -200)} aria-label="Decrease ground left" title="Decrease left">
                <span aria-hidden="true">−</span>
              </button>
            </div>
          </div>
        )}

        <div
          className={styles.mapDisplayControl}
          data-map-display
          data-map-control="true"
          onPointerDown={event => event.stopPropagation()}
        >
          <button
            type="button"
            className={`${styles.displayLayerTrigger} ${isDisplayLayersOpen ? styles.displayLayerTriggerActive : ''}`}
            onClick={() => setIsDisplayLayersOpen(current => !current)}
            aria-label="Map display layers"
            aria-expanded={isDisplayLayersOpen}
            aria-controls="map-display-layer-panel"
            title={`Map display layers (${Object.values(mapDisplayLayers).filter(Boolean).length} visible)`}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
              <path d="m12 3 9 5-9 5-9-5 9-5Z" />
              <path d="m3 12 9 5 9-5M3 16l9 5 9-5" />
            </svg>
          </button>
          {isDisplayLayersOpen && (
            <div
              id="map-display-layer-panel"
              className={styles.displayLayerPanel}
              role="group"
              aria-label="Map display layers"
            >
              <div className={styles.displayLayerHeader}>
                <span>MAP LAYERS</span>
                <button
                  type="button"
                  onClick={() => setMapDisplayLayers({
                    ground: true,
                    roads: true,
                    sections: true,
                    landmarks: true,
                    graves: true,
                  })}
                  disabled={Object.values(mapDisplayLayers).every(Boolean)}
                >
                  Show all
                </button>
              </div>
              {MAP_DISPLAY_LAYERS.map(layer => (
                <button
                  key={layer.id}
                  type="button"
                  className={`${styles.displayLayerOption} ${mapDisplayLayers[layer.id] ? styles.displayLayerOptionActive : ''}`}
                  onClick={() => setMapDisplayLayers(current => ({
                    ...current,
                    [layer.id]: !current[layer.id],
                  }))}
                  aria-pressed={mapDisplayLayers[layer.id]}
                >
                  <span className={styles.displayLayerCheck} aria-hidden="true">
                    {mapDisplayLayers[layer.id] ? '✓' : ''}
                  </span>
                  {layer.label}
                </button>
              ))}
              <p className={styles.displayLayerHint}>Toggle details to make the map easier to inspect.</p>
            </div>
          )}
        </div>

        <div className={styles.mapControls} data-map-control="true" aria-label="Map controls" onPointerDown={event => event.stopPropagation()}>
          <button type="button" className={styles.controlButton} onClick={() => zoomAt(1.25)} aria-label="Zoom in" title="Zoom in (+)">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
          <span className={styles.zoomLevel} aria-live="polite">{zoomPercent}%</span>
          <button type="button" className={styles.controlButton} onClick={() => zoomAt(0.8)} aria-label="Zoom out" title="Zoom out (-)">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden="true">
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
          <button type="button" className={styles.controlButton} onClick={resetView} aria-label="Reset map view" title="Fit to screen (0)">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="5" />
              <line x1="12" y1="2.5" x2="12" y2="6" />
              <line x1="12" y1="18" x2="12" y2="21.5" />
              <line x1="2.5" y1="12" x2="6" y2="12" />
              <line x1="18" y1="12" x2="21.5" y2="12" />
            </svg>
          </button>
          <button
            type="button"
            className={styles.controlButton}
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          >
            {isFullscreen ? (
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="4 14 10 14 10 20" />
                <polyline points="20 10 14 10 14 4" />
                <line x1="14" y1="10" x2="21" y2="3" />
                <line x1="3" y1="21" x2="10" y2="14" />
              </svg>
            ) : (
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="15 3 21 3 21 9" />
                <polyline points="9 21 3 21 3 15" />
                <line x1="21" y1="3" x2="14" y2="10" />
                <line x1="3" y1="21" x2="10" y2="14" />
              </svg>
            )}
          </button>
          <button
            ref={shortcutHelpTriggerRef}
            type="button"
            className={`${styles.controlButton} ${styles.shortcutHelpButton}`}
            data-shortcut-help
            onClick={() => setIsShortcutHelpOpen(current => !current)}
            aria-label="Show keyboard shortcuts"
            aria-expanded={isShortcutHelpOpen}
            aria-haspopup="dialog"
            aria-controls="map-shortcut-help-panel"
            title="Keyboard shortcuts"
          >
            ?
          </button>
        </div>
        {isShortcutHelpOpen && (
          <section
            ref={shortcutHelpPanelRef}
            id="map-shortcut-help-panel"
            className={styles.shortcutHelpPanel}
            data-shortcut-help
            role="dialog"
            aria-labelledby="map-shortcut-help-title"
            tabIndex={-1}
            onPointerDown={event => event.stopPropagation()}
          >
            <h2 id="map-shortcut-help-title">Keyboard shortcuts</h2>
            <dl className={styles.shortcutList}>
              <div><dt><kbd>+</kbd> / <kbd>=</kbd></dt><dd>Zoom in</dd></div>
              <div><dt><kbd>-</kbd></dt><dd>Zoom out</dd></div>
              <div><dt><kbd>0</kbd></dt><dd>Fit map to screen</dd></div>
              <div><dt><kbd>Ctrl/Cmd + Z</kbd></dt><dd>Undo while editing</dd></div>
              <div><dt><kbd>Ctrl/Cmd + Shift + Z</kbd> or <kbd>Ctrl/Cmd + Y</kbd></dt><dd>Redo while editing</dd></div>
              <div><dt><kbd>Arrow keys</kbd></dt><dd>Move selected grave by 1 unit</dd></div>
              <div><dt><kbd>Shift + Arrow</kbd></dt><dd>Move selected grave by 10 units</dd></div>
              <div><dt><kbd>[</kbd> / <kbd>]</kbd></dt><dd>Rotate selected grave by 90°</dd></div>
            </dl>
            <p>Movement and rotation shortcuts require edit mode and a selected grave.</p>
          </section>
        )}

        <div className={styles.mapAttribution}>Lower Cemetery · map based on site reference</div>
        {graveReferenceFeedback && (
          <div className={styles.mapActionFeedback} role="status">
            {graveReferenceFeedback}
          </div>
        )}
      </div>
      {isLayerMenuOpen && (
        <div
          className={styles.objectContextMenu}
          data-layer-menu
          role="menu"
          aria-label="Arrange selected object"
          style={{ left: layerMenuPosition.x, top: layerMenuPosition.y }}
          onPointerDown={event => event.stopPropagation()}
        >
          <span className={styles.contextMenuLabel}>ARRANGE</span>
          {selectedRoad ? (
            <>
              <button type="button" role="menuitem" onClick={() => { onReorderRoad(selectedRoad.id, 'back'); setIsLayerMenuOpen(false); }} disabled={selectedRoadIndex === 0}>Send to back</button>
              <button type="button" role="menuitem" onClick={() => { onReorderRoad(selectedRoad.id, 'front'); setIsLayerMenuOpen(false); }} disabled={selectedRoadIndex === selectedRoadCount - 1}>Bring to front</button>
            </>
          ) : (
            <>
              <button type="button" role="menuitem" onClick={() => { if (selectedPlotId) onReorderPlot(selectedPlotId, 'back'); setIsLayerMenuOpen(false); }} disabled={selectedPlotIndex === 0}>Send to back</button>
              <button type="button" role="menuitem" onClick={() => { if (selectedPlotId) onReorderPlot(selectedPlotId, 'front'); setIsLayerMenuOpen(false); }} disabled={selectedPlotIndex === plots.length - 1}>Bring to front</button>
            </>
          )}
        </div>
      )}
      {contextMenu && (
        <div
          className={styles.objectContextMenu}
          role="menu"
          aria-label="Arrange selected object"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={event => event.stopPropagation()}
        >
          <span className={styles.contextMenuLabel}>
            {contextMenu.kind === 'grave' ? 'GRAVE ACTIONS' : 'ROAD ACTIONS'}
          </span>
          {contextMenu.kind === 'grave' ? (
            <>
              <button type="button" role="menuitem" onClick={() => { void copyContextPlotReference(); }}>Copy grave reference</button>
              <button type="button" role="menuitem" onClick={duplicateContextPlot}>Duplicate grave</button>
              <button type="button" role="menuitem" onClick={() => { onReorderPlot(contextMenu.id, 'back'); closeContextMenu(); }} disabled={contextMenuPlotIndex === 0}>Send to back</button>
              <button type="button" role="menuitem" onClick={() => { onReorderPlot(contextMenu.id, 'front'); closeContextMenu(); }} disabled={contextMenuPlotIndex === plots.length - 1}>Bring to front</button>
              <span className={styles.contextMenuLabel}>ROTATE</span>
              <button type="button" role="menuitem" onClick={() => {
                const position = contextMenuPlot?.position ?? (contextMenuPlotIndex >= 0 ? getDefaultPlotPosition(contextMenuPlotIndex, isLowerCemetery) : null);
                if (contextMenuPlot && position) {
                  onPlotPositionChange(contextMenuPlot.id, { ...position, rotation: ((position.rotation ?? 0) - 90 + 360) % 360 });
                }
                closeContextMenu();
              }}>Rotate left 90°</button>
              <button type="button" role="menuitem" onClick={() => {
                const position = contextMenuPlot?.position ?? (contextMenuPlotIndex >= 0 ? getDefaultPlotPosition(contextMenuPlotIndex, isLowerCemetery) : null);
                if (contextMenuPlot && position) {
                  onPlotPositionChange(contextMenuPlot.id, { ...position, rotation: ((position.rotation ?? 0) + 90) % 360 });
                }
                closeContextMenu();
              }}>Rotate right 90°</button>
              <button type="button" role="menuitem" onClick={() => {
                const position = contextMenuPlot?.position ?? (contextMenuPlotIndex >= 0 ? getDefaultPlotPosition(contextMenuPlotIndex, isLowerCemetery) : null);
                if (contextMenuPlot && position) {
                  onPlotPositionChange(contextMenuPlot.id, { ...position, rotation: 0 });
                }
                closeContextMenu();
              }}>Reset rotation</button>
            </>
          ) : (
            <>
              <button type="button" role="menuitem" onClick={duplicateContextRoad} disabled={roads.length >= 200}>Duplicate road</button>
              <button type="button" role="menuitem" onClick={() => { onReorderRoad(contextMenu.id, 'back'); closeContextMenu(); }} disabled={contextMenuRoadIndex === 0}>Send to back</button>
              <button type="button" role="menuitem" onClick={() => { onReorderRoad(contextMenu.id, 'front'); closeContextMenu(); }} disabled={contextMenuRoadIndex === contextMenuRoadCount - 1}>Bring to front</button>
            </>
          )}
        </div>
      )}
      {fullscreenError && <p className={styles.mapError} role="alert">{fullscreenError}</p>}
    </div>
  );
}

const CemeteryVectorMap = memo(CemeteryVectorMapComponent);
export default CemeteryVectorMap;
