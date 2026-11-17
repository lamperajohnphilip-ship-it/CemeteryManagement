'use client';

import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react';
import {
  getDefaultPlotPosition,
  MAP_HEIGHT,
  MAP_WIDTH,
} from '../../(admin)/admin/grave-mapping/mapGeometry';
import mapStyles from '../../(admin)/admin/grave-mapping/CemeteryVectorMap.module.css';
import type { PublicCemeteryMap, PublicGravePlot } from '../../../lib/cemetery-map';
import CemeteryMapCanvas from '../../../components/CemeteryMapCanvas';
import styles from './Map2DView.module.css';
import { findWalkingRoute, snapPointToRoad, type MapPoint, type RouteObstacle, type WalkingRoute, type WalkingRouteError } from './routeGuide';

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 5;

interface Map2DViewProps {
  map: PublicCemeteryMap;
  selectedPlotId: string | null;
  visiblePlotIds: Set<string>;
  isRouteGuideVisible: boolean;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  onSelectPlot: (plot: PublicGravePlot) => void;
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

function getDisplayPlotLabel(label: string): string {
  const trimmedLabel = label.trim();
  return /^\d+$/.test(trimmedLabel) ? `GRAVE ${trimmedLabel}` : trimmedLabel;
}

function getRouteErrorMessage(error: WalkingRouteError): string {
  switch (error) {
    case 'no-roads':
      return 'No walkable roads are mapped for this cemetery.';
    case 'start-off-road':
      return 'Choose a starting point on or close to a mapped road.';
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
  const routePoints = [...route.roadPoints, ...route.gapPoints.slice(1)];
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
  const personStackLayers = Math.max(0, (plot.layerCount ?? Math.max(1, plot.people.length)) - 1);
  const layerRise = personStackLayers * 4;
  const raisedPlotX = Math.max(0, position.x - layerRise);
  const raisedPlotY = Math.max(0, position.y - layerRise);
  return (
    <Fragment>
      <div className={mapStyles.plotFrame} style={plotFrameStyle}>
        <button
          type="button"
          className={styles.plotHitTarget}
          aria-label={`${getDisplayPlotLabel(plot.label)}, ${plot.status}${plot.people.length > 1 ? `, ${plot.people.length} people` : ''}`}
          aria-pressed={isSelected}
          title={`${getDisplayPlotLabel(plot.label)} · ${plot.status}`}
          style={{
            position: 'relative',
            zIndex: personStackLayers + 1,
            transform: `translate(${-layerRise}px, ${-layerRise}px)`,
          }}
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
              left: `${((raisedPlotX + position.width / 2) / mapWidth) * 100}%`,
              top: `${((raisedPlotY + position.height / 2) / mapHeight) * 100}%`,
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
              left: `${((raisedPlotX + position.width / 2) / mapWidth) * 100}%`,
              top: `${((raisedPlotY - 7 / zoom) / mapHeight) * 100}%`,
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
  isRouteGuideVisible,
  zoom,
  onZoomChange,
  onSelectPlot,
}: Map2DViewProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const mapContentRef = useRef<HTMLDivElement>(null);
  const panStartRef = useRef<PanStart | null>(null);
  const didPanRef = useRef(false);
  const pendingPanRef = useRef<PanPosition>({ x: 0, y: 0 });
  const pendingZoomRef = useRef(zoom);
  const pinchStartRef = useRef<PinchStart | null>(null);
  const pinchTransformRef = useRef<PinchTransform | null>(null);
  const touchPanStartRef = useRef<TouchPanStart | null>(null);
  const panFrameRef = useRef<number | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [pan, setPan] = useState<PanPosition>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [routeStart, setRouteStart] = useState<MapPoint | null>(null);
  const [isChoosingRouteStart, setIsChoosingRouteStart] = useState(false);
  const [routeSelectionError, setRouteSelectionError] = useState<string | null>(null);
  const mapWidth = Math.max(MAP_WIDTH, map.ground?.width ?? MAP_WIDTH);
  const mapHeight = Math.max(MAP_HEIGHT, map.ground?.height ?? MAP_HEIGHT);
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
    if (zoom >= minZoom) return;
    setPan({ x: 0, y: 0 });
    pendingPanRef.current = { x: 0, y: 0 };
    pinchStartRef.current = null;
    pinchTransformRef.current = null;
    onZoomChange(minZoom);
  }, [minZoom, onZoomChange, zoom]);

  useEffect(() => {
    setPan({ x: 0, y: 0 });
    pendingPanRef.current = { x: 0, y: 0 };
    pinchStartRef.current = null;
    pinchTransformRef.current = null;
    touchPanStartRef.current = null;
    setRouteStart(null);
    setIsChoosingRouteStart(false);
    setRouteSelectionError(null);
  }, [map.id]);

  useEffect(() => {
    if (!isRouteGuideVisible) setIsChoosingRouteStart(false);
  }, [isRouteGuideVisible]);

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
    if (isChoosingRouteStart) {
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

  const selectRouteStart = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!isChoosingRouteStart || didPanRef.current) return;
    const target = event.target;
    if (target instanceof Element && (target.closest('button') || target.closest('[data-map-control]'))) return;
    const bounds = viewportRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const point = {
      x: (event.clientX - bounds.left - focusOffsetX - pan.x) / zoom,
      y: (event.clientY - bounds.top - focusOffsetY - pan.y) / zoom,
    };
    const snappedPoint = snapPointToRoad(map.roads, point);
    if (!snappedPoint) {
      setRouteSelectionError('Tap directly on or close to a road to set your starting point.');
      return;
    }
    setRouteStart(snappedPoint);
    setIsChoosingRouteStart(false);
    setRouteSelectionError(null);
  };

  const toggleRouteStartSelection = () => {
    setIsChoosingRouteStart(current => !current);
    setRouteSelectionError(null);
  };

  const movePanning = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return;

    const start = panStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 4) return;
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

    if (!panStartRef.current || panStartRef.current.pointerId !== event.pointerId) return;
    panStartRef.current = null;
    if (panFrameRef.current !== null) {
      window.cancelAnimationFrame(panFrameRef.current);
      panFrameRef.current = null;
    }
    if (didPanRef.current) setPan(pendingPanRef.current);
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
        onClick={selectRouteStart}
      >
        <div ref={mapContentRef} className={mapStyles.mapContent} style={mapContentStyle}>
          <CemeteryMapCanvas
            map={map}
            mapWidth={mapWidth}
            mapHeight={mapHeight}
            selectedPlotId={selectedPlotId}
            visiblePlotIds={visiblePlotIds}
          />

          {map.plots.map((plot, index) => (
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
          {walkingRoute && (
            <svg
              className={styles.routeOverlay}
              viewBox={`0 0 ${mapWidth} ${mapHeight}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {walkingRoute.roadPoints.length > 1 && (
                <polyline
                  className={styles.routePath}
                  points={walkingRoute.roadPoints.map(point => `${point.x},${point.y}`).join(' ')}
                />
              )}
              {walkingRoute.gapPoints.length > 1 && (
                <polyline
                  className={styles.routeConnector}
                  points={walkingRoute.gapPoints.map(point => `${point.x},${point.y}`).join(' ')}
                />
              )}
            </svg>
          )}
          {routeStart && (
            <span
              className={styles.routeStartMarker}
              aria-label="Walking route start"
              style={{
                left: `${(walkingRoute?.roadPoints[0]?.x ?? routeStart.x) / mapWidth * 100}%`,
                top: `${(walkingRoute?.roadPoints[0]?.y ?? routeStart.y) / mapHeight * 100}%`,
                transform: `translate(-50%, -50%) rotate(${routeStartRotation}deg) scale(${1 / zoom})`,
              }}
            >
              <svg
                className={styles.routeStartIcon}
                viewBox="0 0 48 48"
                aria-hidden="true"
                focusable="false"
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
            </span>
          )}
        </div>
        {isRouteGuideVisible && (
          <section
            className={styles.routeGuide}
            aria-label="Walking route guide"
            data-map-control
            onPointerDown={event => event.stopPropagation()}
          >
            <div className={styles.routeGuideHeader}>
              <div>
                <span className={styles.routeEyebrow}>VISITOR ROUTE</span>
                <h2>Walking guide</h2>
              </div>
              <button
                type="button"
                className={styles.routeStartButton}
                aria-pressed={isChoosingRouteStart}
                onClick={toggleRouteStartSelection}
              >
                {isChoosingRouteStart ? 'Cancel' : routeStart ? 'Change start' : 'Choose start'}
              </button>
            </div>
            <p className={styles.routeStatus} aria-live="polite">
              {isChoosingRouteStart
                ? 'Click a road on the map to set your starting point.'
                : routeSelectionError
                  ?? (!routeStart
                    ? 'Choose any mapped road as your starting point.'
                    : !selectedPlot
                      ? 'Select a grave to see its route.'
                      : routeResult && !routeResult.route && routeResult.error
                        ? getRouteErrorMessage(routeResult.error)
                        : `Route to ${getDisplayPlotLabel(selectedPlot.label)} is highlighted.`)}
            </p>
            {walkingRoute?.directions.length ? (
              <ol className={styles.routeDirections}>
                {walkingRoute.directions.map((direction, index) => (
                  <li key={`${index}-${direction}`}>{direction}</li>
                ))}
              </ol>
            ) : null}
          </section>
        )}
        <div className={mapStyles.mapAttribution}>
          {map.name} · map based on site reference
        </div>
      </div>
    </div>
  );
}
