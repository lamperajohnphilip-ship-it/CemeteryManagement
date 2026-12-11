'use client';

import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react';
import {
  getDefaultPlotPosition,
  MAP_HEIGHT,
  MAP_WIDTH,
} from '../../(admin)/admin/grave-mapping/mapGeometry';
import mapStyles from '../../(admin)/admin/grave-mapping/CemeteryVectorMap.module.css';
import {
  CEMETERY_SECTION_GRID_CELL_HEIGHT,
  CEMETERY_SECTION_GRID_CELL_WIDTH,
  getCemeterySectionGridCellLabel,
  type PublicCemeteryMap,
  type PublicGravePlot,
} from '../../../lib/cemetery-map';
import CemeteryMapCanvas from '../../../components/CemeteryMapCanvas';
import CemeteryLandmarkIcon from '../../../components/CemeteryLandmarkIcon';
import styles from './Map2DView.module.css';
import { findWalkingRoute, type MapPoint, type RouteObstacle, type WalkingRoute, type WalkingRouteError } from './routeGuide';

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 5;

interface Map2DViewProps {
  map: PublicCemeteryMap;
  selectedPlotId: string | null;
  visiblePlotIds: Set<string>;
  focusPlotId: string | null;
  isRouteGuideVisible: boolean;
  showSectionGridToggle: boolean;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  onSelectPlot: (plot: PublicGravePlot) => void;
  onCloseRouteGuide: () => void;
}

interface PanPosition {
  x: number;
  y: number;
}

interface PanStart {
  pointerId: number;
  clientX: number;
  clientY: number;
  pan: PanPosition;
}

interface PinchStart {
  distance: number;
  zoom: number;
  mapPoint: MapPoint;
}

interface PinchTransform {
  left: number;
  top: number;
  zoom: number;
}

interface TouchPanStart {
  clientX: number;
  clientY: number;
  pan: PanPosition;
  zoom: number;
}

interface PositionedPlotMarker {
  plot: PublicGravePlot;
  index: number;
  position: NonNullable<PublicGravePlot['position']>;
}

function getDisplayPlotLabel(label: string): string {
  const trimmedLabel = label.trim();
  return /^\d+$/.test(trimmedLabel) ? `GRAVE ${trimmedLabel}` : trimmedLabel;
}

function getRouteErrorMessage(error: WalkingRouteError): string {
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

function getRouteStartRotation(route: WalkingRoute | null): number {
  if (!route) return 0;
  const routePoints = [
    ...route.startConnectorPoints,
    ...route.roadPoints.slice(1),
    ...route.gapPoints.slice(1),
  ];
  for (let index = 1; index < routePoints.length; index += 1) {
    const previous = routePoints[index - 1];
    const current = routePoints[index];
    if (!previous || !current) continue;
    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    if (Math.hypot(dx, dy) >= 12) return Math.atan2(dy, dx) * (180 / Math.PI) + 90;
  }
  return 0;
}

interface PublicPlotMarkerProps {
  plot: PublicGravePlot;
  index: number;
  mapWidth: number;
  mapHeight: number;
  isLowerCemetery: boolean;
  isSelected: boolean;
  isVisible: boolean;
  zoom: number;
  isChoosingRouteStart: boolean;
  didPanRef: { current: boolean };
  onSelectPlot: (plot: PublicGravePlot) => void;
}

const PublicPlotMarker = memo(function PublicPlotMarker({
  plot,
  index,
  mapWidth,
  mapHeight,
  isLowerCemetery,
  isSelected,
  isVisible,
  zoom,
  isChoosingRouteStart,
  didPanRef,
  onSelectPlot,
}: PublicPlotMarkerProps) {
  const position = plot.position ?? getDefaultPlotPosition(index, isLowerCemetery);
  const plotFrameStyle: CSSProperties = {
    left: `${(position.x / mapWidth) * 100}%`,
    top: `${(position.y / mapHeight) * 100}%`,
    width: `${(position.width / mapWidth) * 100}%`,
    height: `${(position.height / mapHeight) * 100}%`,
    opacity: isVisible ? 1 : 0.18,
    zIndex: index + 1,
    transform: `rotate(${position.rotation ?? 0}deg)`,
    transformOrigin: 'center',
  };
  return (
    <Fragment>
      <div className={mapStyles.plotFrame} data-public-plot-frame={plot.id} style={plotFrameStyle}>
        <button
          type="button"
          className={`${styles.plotHitTarget} ${isSelected ? styles.selectedPlotHitTarget : ''}`}
          aria-label={`${getDisplayPlotLabel(plot.label)}, ${plot.status}${plot.people.length > 1 ? `, ${plot.people.length} people` : ''}`}
          aria-pressed={isSelected}
          title={`${getDisplayPlotLabel(plot.label)} · ${plot.status}`}
          onClick={event => {
            if (isChoosingRouteStart) {
              event.preventDefault();
              return;
            }
            if (didPanRef.current) {
              event.preventDefault();
              event.stopPropagation();
              didPanRef.current = false;
              return;
            }
            onSelectPlot(plot);
          }}
        />
      </div>
      {isSelected && (
        <>
          <span
            className={styles.locationMarker}
            aria-hidden="true"
            style={{
              left: `${((position.x + position.width / 2) / mapWidth) * 100}%`,
              top: `${((position.y + position.height / 2) / mapHeight) * 100}%`,
              transform: `translate(-50%, -100%) scale(${1 / zoom})`,
            }}
          >
            <svg viewBox="0 0 48 64" focusable="false">
              <ellipse cx="24" cy="59" rx="18" ry="3" fill="none" stroke="#a91419" strokeWidth="2.5" opacity="0.9" />
              <g className={styles.locationPin}>
                <path d="M24 2C12.4 2 3 11.4 3 23c0 14 21 36 21 36s21-22 21-36C45 11.4 35.6 2 24 2Z" fill="#ed292f" stroke="#a91419" strokeWidth="2" />
                <path d="M24 5C14 5 6 13 6 23c0 2.5.8 5.3 2 8.2C9 19 14 9 25 6Z" fill="#ff6868" opacity="0.55" />
                <circle cx="24" cy="23" r="8.5" fill="#551114" />
                <circle cx="24" cy="23" r="6.5" fill="#151313" />
              </g>
            </svg>
          </span>
          <span
            className={mapStyles.selectedPlotLabel}
            style={{
              left: `${((position.x + position.width / 2) / mapWidth) * 100}%`,
              top: `${((position.y - 7 / zoom) / mapHeight) * 100}%`,
              bottom: 'auto',
              transform: `translate(-50%, -100%) scale(${1 / zoom})`,
              transformOrigin: 'bottom center',
              zIndex: 10004,
            }}
          >
            {getDisplayPlotLabel(plot.label)}
          </span>
        </>
      )}
    </Fragment>
  );
});

export default function Map2DView({
  map,
  selectedPlotId,
  visiblePlotIds,
  focusPlotId,
  isRouteGuideVisible,
  showSectionGridToggle,
  zoom,
  onZoomChange,
  onSelectPlot,
  onCloseRouteGuide,
}: Map2DViewProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const mapContentRef = useRef<HTMLDivElement>(null);
  const panStartRef = useRef<PanStart | null>(null);
  const didPanRef = useRef(false);
  const focusedSharedPlotRef = useRef<string | null>(null);
  const plotFramesHiddenRef = useRef(false);
  const previousFitRef = useRef<{
    mapId: string;
    mapWidth: number;
    mapHeight: number;
    viewportWidth: number;
    viewportHeight: number;
  } | null>(null);
  const pendingPanRef = useRef<PanPosition>({ x: 0, y: 0 });
  const pendingZoomRef = useRef(zoom);
  const pinchStartRef = useRef<PinchStart | null>(null);
  const pinchTransformRef = useRef<PinchTransform | null>(null);
  const touchPanStartRef = useRef<TouchPanStart | null>(null);
  const panFrameRef = useRef<number | null>(null);
  const routeStartDragPointerRef = useRef<number | null>(null);
  const routeStartBeforePickingRef = useRef<MapPoint | null>(null);
  const firstRouteStartRef = useRef<MapPoint | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [pan, setPan] = useState<PanPosition>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [routeStart, setRouteStart] = useState<MapPoint | null>(null);
  const [routeStartPreview, setRouteStartPreview] = useState<MapPoint | null>(null);
  const [isChoosingRouteStart, setIsChoosingRouteStart] = useState(false);
  const [routeSelectionError, setRouteSelectionError] = useState<string | null>(null);
  const [isSectionGridVisible, setIsSectionGridVisible] = useState(false);
  const mapWidth = Math.max(MAP_WIDTH, map.ground?.width ?? MAP_WIDTH);
  const mapHeight = Math.max(MAP_HEIGHT, map.ground?.height ?? MAP_HEIGHT);
  const sectionGridCellWidth = map.sectionGridCellWidth ?? CEMETERY_SECTION_GRID_CELL_WIDTH;
  const sectionGridCellHeight = map.sectionGridCellHeight ?? CEMETERY_SECTION_GRID_CELL_HEIGHT;
  const { width: viewportWidth, height: viewportHeight } = viewportSize;
  const minZoom = viewportSize.width && viewportSize.height
    ? Math.min(1, viewportSize.width / mapWidth, viewportSize.height / mapHeight)
    : MIN_ZOOM;
  const selectedPlotIndex = map.plots.findIndex(plot => plot.id === selectedPlotId);
  const selectedPlot = selectedPlotIndex >= 0 ? map.plots[selectedPlotIndex] : null;
  const routeDestination = useMemo(() => {
    if (!selectedPlot) return null;
    const position = selectedPlot.position ?? getDefaultPlotPosition(selectedPlotIndex, map.id === 'lower-cemetery');
    return {
      x: position.x + position.width / 2,
      y: position.y + position.height / 2,
    };
  }, [map.id, selectedPlot, selectedPlotIndex]);
  const routeObstacles = useMemo<RouteObstacle[]>(
    () => map.plots.map((plot, index) => ({
      id: plot.id,
      position: plot.position ?? getDefaultPlotPosition(index, map.id === 'lower-cemetery'),
    })),
    [map.id, map.plots],
  );
  const routeResult = useMemo(
    () => routeStart && routeDestination && selectedPlotId
      ? findWalkingRoute(
          map.roads,
          routeStart,
          routeDestination,
          routeObstacles,
          selectedPlotId,
          { width: mapWidth, height: mapHeight },
        )
      : null,
    [map.roads, mapHeight, mapWidth, routeDestination, routeObstacles, routeStart, selectedPlotId],
  );
  const walkingRoute = routeResult?.route ?? null;
  const routeStartRotation = getRouteStartRotation(walkingRoute);
  const centerX = 0.5;
  const centerY = 0.5;
  const contentWidth = mapWidth * zoom;
  const contentHeight = mapHeight * zoom;
  const minLeft = Math.min(0, viewportSize.width - contentWidth);
  const maxLeft = Math.max(0, viewportSize.width - contentWidth);
  const minTop = Math.min(0, viewportSize.height - contentHeight);
  const maxTop = Math.max(0, viewportSize.height - contentHeight);
  const focusOffsetX = viewportSize.width
    ? Math.max(minLeft, Math.min(maxLeft, viewportSize.width / 2 - centerX * contentWidth))
    : 0;
  const focusOffsetY = viewportSize.height
    ? Math.max(minTop, Math.min(maxTop, viewportSize.height / 2 - centerY * contentHeight))
    : 0;
  const mapContentStyle: CSSProperties = {
    left: `${focusOffsetX}px`,
    top: `${focusOffsetY}px`,
    width: `${mapWidth}px`,
    height: `${mapHeight}px`,
    transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
    transformOrigin: 'top left',
  };
  const positionedPlots = useMemo<PositionedPlotMarker[]>(
    () => map.plots.map((plot, index) => ({
      plot,
      index,
      position: plot.position ?? getDefaultPlotPosition(index, map.id === 'lower-cemetery'),
    })),
    [map.id, map.plots],
  );
  const visiblePlotMarkers = useMemo(() => {
    if (!viewportSize.width || !viewportSize.height) return positionedPlots;

    const visibleLeft = Math.max(0, (0 - focusOffsetX - pan.x) / zoom);
    const visibleTop = Math.max(0, (0 - focusOffsetY - pan.y) / zoom);
    const visibleRight = Math.min(mapWidth, (viewportSize.width - focusOffsetX - pan.x) / zoom);
    const visibleBottom = Math.min(mapHeight, (viewportSize.height - focusOffsetY - pan.y) / zoom);
    const overscanX = Math.min(mapWidth, (viewportSize.width / zoom) * 0.3);
    const overscanY = Math.min(mapHeight, (viewportSize.height / zoom) * 0.3);

    return positionedPlots.filter(({ plot, position }) =>
      plot.id === selectedPlotId ||
      (
        position.x <= visibleRight + overscanX &&
        position.x + position.width >= visibleLeft - overscanX &&
        position.y <= visibleBottom + overscanY &&
        position.y + position.height >= visibleTop - overscanY
      ),
    );
  }, [
    focusOffsetX,
    focusOffsetY,
    mapHeight,
    mapWidth,
    pan.x,
    pan.y,
    positionedPlots,
    selectedPlotId,
    viewportSize.height,
    viewportSize.width,
    zoom,
  ]);

  const hidePlotFramesForGesture = useCallback((hide: boolean) => {
    if (plotFramesHiddenRef.current === hide) return;
    const plotFrames = mapContentRef.current?.querySelectorAll<HTMLElement>('[data-public-plot-frame]');
    plotFrames?.forEach(frame => {
      frame.style.visibility = hide ? 'hidden' : '';
    });
    plotFramesHiddenRef.current = hide;
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(entries => {
      const entry = entries[0];
      if (!entry) return;
      setViewportSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!viewportWidth || !viewportHeight) return;
    const previousFit = previousFitRef.current;
    previousFitRef.current = {
      mapId: map.id,
      mapWidth,
      mapHeight,
      viewportWidth,
      viewportHeight,
    };
    if (previousFit &&
      previousFit.mapId === map.id &&
      previousFit.mapWidth === mapWidth &&
      previousFit.mapHeight === mapHeight &&
      previousFit.viewportWidth === viewportWidth &&
      previousFit.viewportHeight === viewportHeight
    ) return;

    const fittedPan = { x: 0, y: 0 };
    setPan(fittedPan);
    pendingPanRef.current = fittedPan;
    pendingZoomRef.current = minZoom;
    pinchStartRef.current = null;
    pinchTransformRef.current = null;
    onZoomChange(minZoom);
  }, [map.id, mapHeight, mapWidth, minZoom, onZoomChange, viewportHeight, viewportWidth]);

  useEffect(() => {
    if (!focusPlotId || !viewportSize.width || !viewportSize.height) return;
    const focusKey = `${map.id}:${focusPlotId}`;
    if (focusedSharedPlotRef.current === focusKey) return;

    const plotIndex = map.plots.findIndex(plot => plot.id === focusPlotId);
    const plot = map.plots[plotIndex];
    if (!plot) return;

    const position = plot.position ?? getDefaultPlotPosition(plotIndex, map.id === 'lower-cemetery');
    const plotCenterX = position.x + position.width / 2;
    const plotCenterY = position.y + position.height / 2;
    const left = Math.max(
      minLeft,
      Math.min(maxLeft, viewportSize.width / 2 - plotCenterX * zoom),
    );
    const top = Math.max(
      minTop,
      Math.min(maxTop, viewportSize.height / 2 - plotCenterY * zoom),
    );
    const nextPan = {
      x: left - focusOffsetX,
      y: top - focusOffsetY,
    };

    focusedSharedPlotRef.current = focusKey;
    pendingPanRef.current = nextPan;
    setPan(nextPan);
  }, [
    focusPlotId,
    focusOffsetX,
    focusOffsetY,
    map.id,
    map.plots,
    maxLeft,
    maxTop,
    minLeft,
    minTop,
    viewportSize.height,
    viewportSize.width,
    zoom,
  ]);

  useEffect(() => {
    if (zoom >= minZoom) return;
    setPan({ x: 0, y: 0 });
    pendingPanRef.current = { x: 0, y: 0 };
    pinchStartRef.current = null;
    pinchTransformRef.current = null;
    onZoomChange(minZoom);
  }, [minZoom, onZoomChange, zoom]);

  useEffect(() => {
    hidePlotFramesForGesture(false);
    setPan({ x: 0, y: 0 });
    pendingPanRef.current = { x: 0, y: 0 };
    pinchStartRef.current = null;
    pinchTransformRef.current = null;
    touchPanStartRef.current = null;
    setRouteStart(null);
    setRouteStartPreview(null);
    routeStartDragPointerRef.current = null;
    routeStartBeforePickingRef.current = null;
    firstRouteStartRef.current = null;
    setIsChoosingRouteStart(false);
    setRouteSelectionError(null);
  }, [hidePlotFramesForGesture, map.id]);

  useEffect(() => {
    if (isRouteGuideVisible) return;
    if (isChoosingRouteStart) {
      setRouteStart(routeStartBeforePickingRef.current);
      setRouteStartPreview(null);
      routeStartBeforePickingRef.current = null;
    }
    setIsChoosingRouteStart(false);
  }, [isChoosingRouteStart, isRouteGuideVisible]);

  useEffect(() => () => {
    hidePlotFramesForGesture(false);
  }, [hidePlotFramesForGesture]);

  useEffect(() => () => {
    if (panFrameRef.current !== null) window.cancelAnimationFrame(panFrameRef.current);
  }, []);

  useEffect(() => {
    if (pinchStartRef.current || panStartRef.current) return;
    pendingPanRef.current = pan;
    pendingZoomRef.current = zoom;
  }, [pan, zoom]);

  const startPanning = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return;
    const target = event.target;
    if (target instanceof Element && target.closest(`.${styles.routeStartMarker}`)) return;
    if (isChoosingRouteStart) {
      if (target instanceof Element && target.closest('[data-map-control]')) return;
      event.preventDefault();
      event.stopPropagation();
      didPanRef.current = false;
      return;
    }
    if (target instanceof Element && target.closest('[data-map-control]')) return;
    const isPlot = target instanceof Element && target.closest(`.${mapStyles.plot}`);
    if (event.button !== 0 || (target instanceof Element && target.closest('button') && !isPlot)) return;
    if (!isPlot) event.preventDefault();
    didPanRef.current = false;
    pendingPanRef.current = pan;
    panStartRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      pan,
    };
    setIsPanning(true);
  };

  const getRouteStartPoint = (clientX: number, clientY: number): MapPoint | null => {
    const bounds = viewportRef.current?.getBoundingClientRect();
    if (!bounds) return null;
    return {
      x: Math.max(0, Math.min(mapWidth, (clientX - bounds.left - focusOffsetX - pan.x) / zoom)),
      y: Math.max(0, Math.min(mapHeight, (clientY - bounds.top - focusOffsetY - pan.y) / zoom)),
    };
  };

  const startRouteStartDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!routeStart || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    routeStartDragPointerRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveRouteStart = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (routeStartDragPointerRef.current !== event.pointerId) return;
    const point = getRouteStartPoint(event.clientX, event.clientY);
    if (point) setRouteStartPreview(point);
  };

  const finishRouteStartDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (routeStartDragPointerRef.current !== event.pointerId) return;
    const point = getRouteStartPoint(event.clientX, event.clientY);
    if (point) {
      setRouteStart(point);
      if (!firstRouteStartRef.current) firstRouteStartRef.current = point;
    }
    setRouteStartPreview(null);
    routeStartDragPointerRef.current = null;
    routeStartBeforePickingRef.current = null;
    setIsChoosingRouteStart(false);
    setRouteSelectionError(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const toggleRouteStartSelection = () => {
    if (isChoosingRouteStart) {
      setRouteStart(routeStartBeforePickingRef.current);
      setIsChoosingRouteStart(false);
      setRouteStartPreview(null);
      routeStartBeforePickingRef.current = null;
    } else if (routeStart) {
      setRouteStart(null);
      setRouteStartPreview(null);
      routeStartBeforePickingRef.current = null;
      firstRouteStartRef.current = null;
    } else {
      routeStartBeforePickingRef.current = routeStart;
      setRouteStart(null);
      setRouteStartPreview(null);
      setIsChoosingRouteStart(true);
    }
    setRouteSelectionError(null);
  };

  const resetRouteStart = () => {
    if (!firstRouteStartRef.current) return;
    const defaultStart = firstRouteStartRef.current;
    routeStartBeforePickingRef.current = null;
    setRouteStart(defaultStart);
    setRouteStartPreview(null);
    setIsChoosingRouteStart(false);
    setRouteSelectionError(null);
  };

  const movePanning = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return;

    const start = panStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 4) return;
    hidePlotFramesForGesture(true);
    didPanRef.current = true;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const contentWidth = mapWidth * zoom;
    const contentHeight = mapHeight * zoom;
    const minX = Math.min(0, viewportSize.width - contentWidth);
    const maxX = Math.max(0, viewportSize.width - contentWidth);
    const minY = Math.min(0, viewportSize.height - contentHeight);
    const maxY = Math.max(0, viewportSize.height - contentHeight);
    const nextX = focusOffsetX + start.pan.x + (event.clientX - start.clientX);
    const nextY = focusOffsetY + start.pan.y + (event.clientY - start.clientY);
    const nextPan = {
      x: Math.max(minX, Math.min(maxX, nextX)) - focusOffsetX,
      y: Math.max(minY, Math.min(maxY, nextY)) - focusOffsetY,
    };
    pendingPanRef.current = nextPan;
    if (panFrameRef.current === null) {
      panFrameRef.current = window.requestAnimationFrame(() => {
        panFrameRef.current = null;
        if (mapContentRef.current) {
          mapContentRef.current.style.transform =
            `translate3d(${pendingPanRef.current.x}px, ${pendingPanRef.current.y}px, 0) scale(${zoom})`;
        }
      });
    }
  };

  const stopPanning = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return;

    if (isChoosingRouteStart) {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest('[data-map-control]')) {
        const point = getRouteStartPoint(event.clientX, event.clientY);
        if (point) {
          setRouteStart(point);
          if (!firstRouteStartRef.current) firstRouteStartRef.current = point;
          setRouteStartPreview(null);
          routeStartBeforePickingRef.current = null;
          setIsChoosingRouteStart(false);
          setRouteSelectionError(null);
        }
      }
      return;
    }

    if (!panStartRef.current || panStartRef.current.pointerId !== event.pointerId) return;
    panStartRef.current = null;
    if (panFrameRef.current !== null) {
      window.cancelAnimationFrame(panFrameRef.current);
      panFrameRef.current = null;
    }
    if (didPanRef.current) setPan(pendingPanRef.current);
    hidePlotFramesForGesture(false);
    setIsPanning(false);
    if (didPanRef.current) {
      window.setTimeout(() => {
        didPanRef.current = false;
      }, 0);
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const queueTouchTransform = (transform: PinchTransform) => {
    pinchTransformRef.current = transform;
    if (panFrameRef.current !== null) return;
    panFrameRef.current = window.requestAnimationFrame(() => {
      panFrameRef.current = null;
      const current = pinchTransformRef.current;
      if (!mapContentRef.current || !current) return;
      mapContentRef.current.style.transform =
        `translate3d(${current.left - focusOffsetX}px, ${current.top - focusOffsetY}px, 0) scale(${current.zoom})`;
    });
  };

  const startTouchGesture = (event: ReactTouchEvent<HTMLDivElement>) => {
    if (isChoosingRouteStart) return;
    const target = event.target;
    if (target instanceof Element && target.closest(`.${styles.routeStartMarker}`)) {
      event.preventDefault();
      return;
    }
    if (event.touches.length < 2 && target instanceof Element && target.closest('[data-map-control]')) return;

    if (event.touches.length >= 2) {
      const first = event.touches[0];
      const second = event.touches[1];
      const bounds = viewportRef.current?.getBoundingClientRect();
      if (!first || !second || !bounds) return;
      const currentZoom = pendingZoomRef.current;
      const midpointX = (first.clientX + second.clientX) / 2 - bounds.left;
      const midpointY = (first.clientY + second.clientY) / 2 - bounds.top;
      const left = focusOffsetX + pendingPanRef.current.x;
      const top = focusOffsetY + pendingPanRef.current.y;
      pinchStartRef.current = {
        distance: Math.max(1, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)),
        zoom: currentZoom,
        mapPoint: {
          x: (midpointX - left) / currentZoom,
          y: (midpointY - top) / currentZoom,
        },
      };
      pinchTransformRef.current = null;
      touchPanStartRef.current = null;
      didPanRef.current = true;
      return;
    }

    const touch = event.touches[0];
    if (!touch) return;
    touchPanStartRef.current = {
      clientX: touch.clientX,
      clientY: touch.clientY,
      pan: pendingPanRef.current,
      zoom: pendingZoomRef.current,
    };
  };

  const moveTouchGesture = (event: ReactTouchEvent<HTMLDivElement>) => {
    const bounds = viewportRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const pinchStart = pinchStartRef.current;

    if (pinchStart && event.touches.length >= 2) {
      hidePlotFramesForGesture(true);
      const first = event.touches[0];
      const second = event.touches[1];
      if (!first || !second) return;
      const midpointX = (first.clientX + second.clientX) / 2 - bounds.left;
      const midpointY = (first.clientY + second.clientY) / 2 - bounds.top;
      const nextZoom = Math.max(
        minZoom,
        Math.min(MAX_ZOOM, pinchStart.zoom * Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY) / pinchStart.distance),
      );
      const contentWidth = mapWidth * nextZoom;
      const contentHeight = mapHeight * nextZoom;
      const minX = Math.min(0, viewportSize.width - contentWidth);
      const maxX = Math.max(0, viewportSize.width - contentWidth);
      const minY = Math.min(0, viewportSize.height - contentHeight);
      const maxY = Math.max(0, viewportSize.height - contentHeight);
      const focusX = Math.max(minX, Math.min(maxX, viewportSize.width / 2 - centerX * contentWidth));
      const focusY = Math.max(minY, Math.min(maxY, viewportSize.height / 2 - centerY * contentHeight));
      const left = Math.max(minX, Math.min(maxX, midpointX - pinchStart.mapPoint.x * nextZoom));
      const top = Math.max(minY, Math.min(maxY, midpointY - pinchStart.mapPoint.y * nextZoom));
      pendingPanRef.current = { x: left - focusX, y: top - focusY };
      pendingZoomRef.current = nextZoom;
      didPanRef.current = true;
      queueTouchTransform({ left, top, zoom: nextZoom });
      return;
    }

    const start = touchPanStartRef.current;
    const touch = event.touches[0];
    if (!start || !touch || pinchStart) return;
    if (Math.hypot(touch.clientX - start.clientX, touch.clientY - start.clientY) < 4) return;
    hidePlotFramesForGesture(true);
    didPanRef.current = true;
    const contentWidth = mapWidth * start.zoom;
    const contentHeight = mapHeight * start.zoom;
    const minX = Math.min(0, viewportSize.width - contentWidth);
    const maxX = Math.max(0, viewportSize.width - contentWidth);
    const minY = Math.min(0, viewportSize.height - contentHeight);
    const maxY = Math.max(0, viewportSize.height - contentHeight);
    const focusX = Math.max(minX, Math.min(maxX, viewportSize.width / 2 - centerX * contentWidth));
    const focusY = Math.max(minY, Math.min(maxY, viewportSize.height / 2 - centerY * contentHeight));
    const left = Math.max(minX, Math.min(maxX, focusX + start.pan.x + touch.clientX - start.clientX));
    const top = Math.max(minY, Math.min(maxY, focusY + start.pan.y + touch.clientY - start.clientY));
    pendingPanRef.current = { x: left - focusX, y: top - focusY };
    queueTouchTransform({ left, top, zoom: start.zoom });
  };

  const stopTouchGesture = (event: ReactTouchEvent<HTMLDivElement>) => {
    if (isChoosingRouteStart) {
      const touch = event.changedTouches[0];
      const target = event.target;
      if (touch && (!(target instanceof Element) || !target.closest('[data-map-control]'))) {
        const point = getRouteStartPoint(touch.clientX, touch.clientY);
        if (point) {
          setRouteStart(point);
          if (!firstRouteStartRef.current) firstRouteStartRef.current = point;
          setRouteStartPreview(null);
          routeStartBeforePickingRef.current = null;
          setIsChoosingRouteStart(false);
          setRouteSelectionError(null);
        }
      }
      return;
    }

    const commitPan = () => {
      if (panFrameRef.current !== null) {
        window.cancelAnimationFrame(panFrameRef.current);
        panFrameRef.current = null;
      }
      if (didPanRef.current) setPan(pendingPanRef.current);
    };

    if (pinchStartRef.current) {
      commitPan();
      pinchStartRef.current = null;
      const transform = pinchTransformRef.current;
      pinchTransformRef.current = null;
      if (transform) {
        pendingZoomRef.current = transform.zoom;
        onZoomChange(transform.zoom);
      }
      const remainingTouch = event.touches[0];
      if (remainingTouch) {
        touchPanStartRef.current = {
          clientX: remainingTouch.clientX,
          clientY: remainingTouch.clientY,
          pan: pendingPanRef.current,
          zoom: pendingZoomRef.current,
        };
          return;
      }
    } else if (event.touches.length > 0) {
      return;
    } else {
      commitPan();
    }

    touchPanStartRef.current = null;
    hidePlotFramesForGesture(false);
    window.setTimeout(() => {
      didPanRef.current = false;
    }, 0);
  };

  const zoomAtPoint = useCallback((pointerX: number, pointerY: number, targetZoom: number) => {
    const nextZoom = Math.max(minZoom, Math.min(MAX_ZOOM, targetZoom));
    if (nextZoom === zoom || !viewportSize.width || !viewportSize.height) return;

    const mapX = (pointerX - focusOffsetX - pan.x) / zoom;
    const mapY = (pointerY - focusOffsetY - pan.y) / zoom;
    const nextContentWidth = mapWidth * nextZoom;
    const nextContentHeight = mapHeight * nextZoom;
    const minX = Math.min(0, viewportSize.width - nextContentWidth);
    const maxX = Math.max(0, viewportSize.width - nextContentWidth);
    const minY = Math.min(0, viewportSize.height - nextContentHeight);
    const maxY = Math.max(0, viewportSize.height - nextContentHeight);
    const nextFocusOffsetX = Math.max(
      minX,
      Math.min(maxX, viewportSize.width / 2 - centerX * nextContentWidth),
    );
    const nextFocusOffsetY = Math.max(
      minY,
      Math.min(maxY, viewportSize.height / 2 - centerY * nextContentHeight),
    );
    const nextLeft = Math.max(minX, Math.min(maxX, pointerX - mapX * nextZoom));
    const nextTop = Math.max(minY, Math.min(maxY, pointerY - mapY * nextZoom));

    setPan({
      x: nextLeft - nextFocusOffsetX,
      y: nextTop - nextFocusOffsetY,
    });
    onZoomChange(nextZoom);
  }, [centerX, centerY, focusOffsetX, focusOffsetY, mapHeight, mapWidth, minZoom, onZoomChange, pan, viewportSize, zoom]);

  const zoomAtPointer = useCallback((event: WheelEvent) => {
    event.preventDefault();
    const bounds = viewportRef.current?.getBoundingClientRect();
    if (!bounds) return;
    zoomAtPoint(
      event.clientX - bounds.left,
      event.clientY - bounds.top,
      zoom * (event.deltaY < 0 ? 1.18 : 1 / 1.18),
    );
  }, [zoom, zoomAtPoint]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.addEventListener('wheel', zoomAtPointer, { passive: false });
    return () => viewport.removeEventListener('wheel', zoomAtPointer);
  }, [zoomAtPointer]);

  return (
    <div className={styles.viewportShell}>
      <div
        ref={viewportRef}
        className={`${styles.viewport} ${mapStyles.map} ${isPanning ? styles.panning : ''} ${isChoosingRouteStart ? styles.routePicking : ''}`}
        role="group"
        aria-label={`${map.name} cemetery map`}
        onPointerDown={startPanning}
        onPointerMove={movePanning}
        onPointerUp={stopPanning}
        onPointerCancel={stopPanning}
        onTouchStart={startTouchGesture}
        onTouchMove={moveTouchGesture}
        onTouchEnd={stopTouchGesture}
        onTouchCancel={stopTouchGesture}
      >
        <div ref={mapContentRef} className={mapStyles.mapContent} style={mapContentStyle}>
          <CemeteryMapCanvas
            map={map}
            mapWidth={mapWidth}
            mapHeight={mapHeight}
            visiblePlotIds={visiblePlotIds}
            isSectionGridVisible={isSectionGridVisible}
          />

          <div className={styles.landmarkLayer} role="group" aria-label="Cemetery landmarks">
            {(map.landmarks ?? []).map(landmark => (
              <div
                key={landmark.id}
                className={styles.landmarkMarker}
                style={{
                  left: `${(landmark.x / mapWidth) * 100}%`,
                  top: `${(landmark.y / mapHeight) * 100}%`,
                  transform: `translate(-50%, -50%) scale(${1 / zoom})`,
                  transformOrigin: 'center',
                }}
                role="img"
                aria-label={`${landmark.name}, ${landmark.type}`}
                title={`${landmark.name} (${landmark.type})`}
              >
                <span className={styles.landmarkBadge} aria-hidden="true">
                  <CemeteryLandmarkIcon type={landmark.type} />
                </span>
              </div>
            ))}
          </div>

          {visiblePlotMarkers.map(({ plot, index }) => (
            <PublicPlotMarker
              key={plot.id}
              plot={plot}
              index={index}
              mapWidth={mapWidth}
              mapHeight={mapHeight}
              isLowerCemetery={map.id === 'lower-cemetery'}
              isSelected={selectedPlotId === plot.id}
              isVisible={visiblePlotIds.has(plot.id)}
              zoom={selectedPlotId === plot.id ? zoom : 1}
              isChoosingRouteStart={isChoosingRouteStart}
              didPanRef={didPanRef}
              onSelectPlot={onSelectPlot}
            />
          ))}
          {(map.sections ?? []).length > 0 && (
            <div
              className={mapStyles.sectionLayer}
              role="group"
              aria-label="Cemetery sections"
            >
              {(map.sections ?? []).map((section, sectionIndex) => {
                const columns = Math.floor(section.width / sectionGridCellWidth);
                const rows = Math.floor(section.height / sectionGridCellHeight);
                return (
                  <div
                    key={section.id}
                    className={`${mapStyles.sectionMarker} ${isSectionGridVisible ? mapStyles.sectionMarkerGridVisible : mapStyles.sectionMarkerCanvasBoundary}`}
                    style={{
                      left: `${(section.x / mapWidth) * 100}%`,
                      top: `${(section.y / mapHeight) * 100}%`,
                      width: `${(section.width / mapWidth) * 100}%`,
                      height: `${(section.height / mapHeight) * 100}%`,
                    }}
                    role="group"
                    aria-label={`Section ${section.name}`}
                  >
                    {isSectionGridVisible && (
                      <span className={mapStyles.sectionLabel}>{section.name}</span>
                    )}
                    {isSectionGridVisible && columns > 0 && rows > 0 && (
                      <div
                        className={mapStyles.sectionGrid}
                        role="group"
                        aria-label={`${section.name} grid`}
                        style={{
                          width: `${(columns * sectionGridCellWidth / section.width) * 100}%`,
                          height: `${(rows * sectionGridCellHeight / section.height) * 100}%`,
                          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
                        }}
                      >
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
                          return (
                            <div
                              key={`${section.id}-${row}:${column}`}
                              className={`${mapStyles.sectionGridCell} ${column === columns - 1 ? mapStyles.sectionGridCellLastColumn : ''} ${row === rows - 1 ? mapStyles.sectionGridCellLastRow : ''}`}
                            >
                              <span className={mapStyles.sectionGridCellLabel}>{label}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {walkingRoute && (
            <svg
              className={styles.routeOverlay}
              viewBox={`0 0 ${mapWidth} ${mapHeight}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {walkingRoute.startConnectorPoints.length > 1 && (
                <>
                  <polyline
                    className={styles.routeCasing}
                    points={walkingRoute.startConnectorPoints.map(point => `${point.x},${point.y}`).join(' ')}
                  />
                  <polyline
                    className={styles.routeConnector}
                    points={walkingRoute.startConnectorPoints.map(point => `${point.x},${point.y}`).join(' ')}
                  />
                </>
              )}
              {walkingRoute.roadPoints.length > 1 && (
                <>
                  <polyline
                    className={styles.routeCasing}
                    points={walkingRoute.roadPoints.map(point => `${point.x},${point.y}`).join(' ')}
                  />
                  <polyline
                    className={styles.routePath}
                    points={walkingRoute.roadPoints.map(point => `${point.x},${point.y}`).join(' ')}
                  />
                </>
              )}
              {walkingRoute.gapPoints.length > 1 && (
                <>
                  <polyline
                    className={styles.routeCasing}
                    points={walkingRoute.gapPoints.map(point => `${point.x},${point.y}`).join(' ')}
                  />
                  <polyline
                    className={styles.routeConnector}
                    points={walkingRoute.gapPoints.map(point => `${point.x},${point.y}`).join(' ')}
                  />
                </>
              )}
            </svg>
          )}
          {routeStart && (
            <button
              type="button"
              className={styles.routeStartMarker}
              aria-label={isChoosingRouteStart ? 'Drag to set walking route start' : 'Drag to move walking route starting point'}
              title={isChoosingRouteStart ? 'Drag to set walking route start' : 'Drag to move walking route starting point'}
              onPointerDown={startRouteStartDrag}
              onPointerMove={moveRouteStart}
              onPointerUp={finishRouteStartDrag}
              onPointerCancel={finishRouteStartDrag}
              style={{
                left: `${(routeStartPreview ?? routeStart).x / mapWidth * 100}%`,
                top: `${(routeStartPreview ?? routeStart).y / mapHeight * 100}%`,
                transform: `translate(-50%, -50%) scale(${1 / zoom})`,
              }}
            >
              <svg
                className={styles.routeStartIcon}
                viewBox="0 0 48 48"
                aria-hidden="true"
                focusable="false"
                style={{ transform: `rotate(${routeStartPreview ? 0 : routeStartRotation}deg)` }}
              >
                <path
                  d="M24 3 44 39c1.7 3-1.1 6.1-4.3 4.7L24 36 8.3 43.7C5.1 45.1 2.3 42 4 39L24 3Z"
                  fill="url(#routeStartGradient)"
                  stroke="#fff"
                  strokeWidth="3"
                  strokeLinejoin="round"
                />
                <path d="M24 5v30" stroke="#fed7aa" strokeWidth="1.5" opacity=".8" />
                <defs>
                  <linearGradient id="routeStartGradient" x1="13" y1="6" x2="37" y2="43" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#fb923c" />
                    <stop offset="1" stopColor="#c2410c" />
                  </linearGradient>
                </defs>
              </svg>
              <span className={styles.routeStartLabel} aria-hidden="true">START</span>
            </button>
          )}
        </div>
        {showSectionGridToggle && (
          <button
            type="button"
            className={styles.gridVisibilityToggle}
            data-map-control="true"
            aria-pressed={isSectionGridVisible}
            aria-label={isSectionGridVisible ? 'Hide section grid' : 'Show section grid'}
            title={isSectionGridVisible ? 'Hide section grid' : 'Show section grid'}
            onPointerDown={event => event.stopPropagation()}
            onClick={() => setIsSectionGridVisible(current => !current)}
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
              <rect x="2.5" y="2.5" width="15" height="15" rx="1" />
              <path d="M7.5 2.5v15m5-15v15m-10-10h15m-15 5h15" />
            </svg>
          </button>
        )}
        {isRouteGuideVisible && (
          <section
            className={styles.routeGuide}
            aria-label="Walking route guide"
            data-map-control
            onPointerDown={event => event.stopPropagation()}
          >
            <div className={styles.routeGuideHeader}>
              <div className={styles.routeGuideHeading}>
                <span className={styles.routeGuideIcon} aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none">
                    <path d="m1.5 22.5 4.2-13h8.1l4.2 13h-16.5Z" fill="currentColor" stroke="none" />
                    <path d="m8.1 11.2-.5 1.6m-.7 2.1-.5 1.6m-.7 2.1-.4 1.2m5.9-8.6.1 1.7m.1 2.1.1 1.7m.1 2.1.1 1.2" stroke="white" strokeLinecap="round" strokeWidth="1.2" />
                    <path d="M16 1.2a5.2 5.2 0 0 0-5.2 5.2c0 3.8 5.2 9.2 5.2 9.2s5.2-5.4 5.2-9.2A5.2 5.2 0 0 0 16 1.2Z" fill="currentColor" stroke="white" strokeWidth="1.2" />
                    <circle cx="16" cy="6.4" r="2.4" fill="white" stroke="none" />
                    <circle cx="16" cy="6.4" r="1.2" fill="currentColor" stroke="none" />
                  </svg>
                </span>
                <div>
                  <span className={styles.routeEyebrow}>VISITOR ROUTE</span>
                  <h2>Walking directions</h2>
                </div>
              </div>
              <button
                type="button"
                className={styles.routeCloseButton}
                aria-label="Close walking guide panel"
                title="Close walking guide panel"
                onClick={onCloseRouteGuide}
              >
                <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path d="m5 5 10 10M15 5 5 15" />
                </svg>
              </button>
            </div>
            <div className={styles.routeGuideContent}>
              <div className={styles.routeJourney} role="group" aria-label="Route start and destination">
                <div className={styles.routeEndpoint}>
                  <span className={`${styles.routeEndpointMarker} ${styles.routeOriginMarker}`} aria-hidden="true">A</span>
                  <div className={styles.routeEndpointText}>
                    <span>STARTING POINT</span>
                    <strong>{routeStart ? 'Custom map point' : isChoosingRouteStart ? 'Tap anywhere on map' : 'Not set yet'}</strong>
                  </div>
                </div>
                <span className={styles.routeJourneyConnector} aria-hidden="true" />
                <div className={styles.routeEndpoint}>
                  <span className={`${styles.routeEndpointMarker} ${styles.routeDestinationMarker}`} aria-hidden="true">B</span>
                  <div className={styles.routeEndpointText}>
                    <span>DESTINATION</span>
                    <strong>{selectedPlot ? getDisplayPlotLabel(selectedPlot.label) : 'Select a grave on map'}</strong>
                  </div>
                </div>
              </div>
              <div className={`${styles.routeStatusCard} ${walkingRoute ? styles.routeStatusReady : isChoosingRouteStart ? styles.routeStatusPicking : routeSelectionError || (routeResult && !routeResult.route) ? styles.routeStatusIssue : ''}`}>
                <span className={styles.routeStatusIndicator} aria-hidden="true" />
                <span className={styles.routeStatusLabel}>
                  {isChoosingRouteStart
                    ? 'PICK A START'
                    : routeSelectionError || (routeResult && !routeResult.route)
                      ? 'ROUTE ISSUE'
                      : walkingRoute
                        ? 'ROUTE READY'
                        : routeStart
                          ? 'ADD DESTINATION'
                          : 'START NEEDED'}
                </span>
              </div>
              <p className={styles.routeStatus} aria-live="polite">
                {isChoosingRouteStart
                  ? 'Tap or click anywhere on the map to place your starting point. You can drag the pin to fine-tune it.'
                  : routeSelectionError
                    ?? (!routeStart
                      ? 'Set where you are on the map to get walking directions.'
                      : !selectedPlot
                        ? 'Choose a grave to complete your route.'
                        : routeResult && !routeResult.route && routeResult.error
                          ? getRouteErrorMessage(routeResult.error)
                          : `Follow the highlighted path to ${getDisplayPlotLabel(selectedPlot.label)}.`)}
              </p>
              <div className={styles.routeActions}>
                <button
                  type="button"
                  className={styles.routeStartButton}
                  aria-pressed={isChoosingRouteStart}
                  aria-label={isChoosingRouteStart ? 'Cancel starting point selection' : routeStart ? 'Remove starting point' : 'Set starting point'}
                  onClick={toggleRouteStartSelection}
                >
                  <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    {routeStart ? (
                      <>
                        <path d="M10 17.5s5.5-4.2 5.5-9.2a5.5 5.5 0 1 0-11 0c0 5 5.5 9.2 5.5 9.2Z" />
                        <path d="M7.5 8.5h5" />
                      </>
                    ) : isChoosingRouteStart ? (
                      <path d="m6 6 8 8m0-8-8 8" />
                    ) : (
                      <>
                        <path d="M10 18s6-4.5 6-10a6 6 0 1 0-12 0c0 5.5 6 10 6 10Z" />
                        <circle cx="10" cy="8" r="2" />
                      </>
                    )}
                  </svg>
                  {isChoosingRouteStart ? 'Cancel' : routeStart ? 'Remove' : 'Set start'}
                </button>
                {routeStart && (
                  <button
                    type="button"
                    className={styles.routeResetButton}
                    aria-label="Reset starting point"
                    onClick={resetRouteStart}
                  >
                    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                      <path d="M16 8a6.5 6.5 0 0 0-11.2-3.5L3 6.5" />
                      <path d="M3 3.5v3h3" />
                      <path d="M4 12a6.5 6.5 0 0 0 11.2 3.5L17 13.5" />
                      <path d="M17 16.5v-3h-3" />
                    </svg>
                    Reset
                  </button>
                )}
              </div>
            </div>
          </section>
        )}
        <div className={mapStyles.mapAttribution}>
          {map.name} · map based on site reference
        </div>
      </div>
    </div>
  );
}
