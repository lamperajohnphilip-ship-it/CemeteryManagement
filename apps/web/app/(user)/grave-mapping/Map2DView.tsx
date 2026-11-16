'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  getDefaultPlotPosition,
  MAP_HEIGHT,
  MAP_WIDTH,
  roadPath,
} from '../../(admin)/admin/grave-mapping/mapGeometry';
import mapStyles from '../../(admin)/admin/grave-mapping/CemeteryVectorMap.module.css';
import type { PublicCemeteryMap, PublicGravePlot } from '../../../lib/cemetery-map';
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
  const panStartRef = useRef<PanStart | null>(null);
  const didPanRef = useRef(false);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [pan, setPan] = useState<PanPosition>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [routeStart, setRouteStart] = useState<MapPoint | null>(null);
  const [isChoosingRouteStart, setIsChoosingRouteStart] = useState(false);
  const [routeSelectionError, setRouteSelectionError] = useState<string | null>(null);
  const mapWidth = Math.max(MAP_WIDTH, map.ground?.width ?? MAP_WIDTH);
  const mapHeight = Math.max(MAP_HEIGHT, map.ground?.height ?? MAP_HEIGHT);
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
    left: `${focusOffsetX + pan.x}px`,
    top: `${focusOffsetY + pan.y}px`,
    width: `${mapWidth}px`,
    height: `${mapHeight}px`,
    transform: `scale(${zoom})`,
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
    setPan({ x: 0, y: 0 });
    setRouteStart(null);
    setIsChoosingRouteStart(false);
    setRouteSelectionError(null);
  }, [map.id]);

  useEffect(() => {
    if (!isRouteGuideVisible) setIsChoosingRouteStart(false);
  }, [isRouteGuideVisible]);

  const startPanning = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target;
    if (isChoosingRouteStart) {
      return;
    }
    if (target instanceof Element && target.closest('[data-map-control]')) return;
    const isPlot = target instanceof Element && target.closest(`.${mapStyles.plot}`);
    if (event.button !== 0 || (target instanceof Element && target.closest('button') && !isPlot)) return;
    if (!isPlot) event.preventDefault();
    didPanRef.current = false;
    panStartRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      pan,
    };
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
    const start = panStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 4) return;
    didPanRef.current = true;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setIsPanning(true);
    const contentWidth = mapWidth * zoom;
    const contentHeight = mapHeight * zoom;
    const minX = Math.min(0, viewportSize.width - contentWidth);
    const maxX = Math.max(0, viewportSize.width - contentWidth);
    const minY = Math.min(0, viewportSize.height - contentHeight);
    const maxY = Math.max(0, viewportSize.height - contentHeight);
    const nextX = focusOffsetX + start.pan.x + (event.clientX - start.clientX);
    const nextY = focusOffsetY + start.pan.y + (event.clientY - start.clientY);
    setPan({
      x: Math.max(minX, Math.min(maxX, nextX)) - focusOffsetX,
      y: Math.max(minY, Math.min(maxY, nextY)) - focusOffsetY,
    });
  };

  const stopPanning = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panStartRef.current || panStartRef.current.pointerId !== event.pointerId) return;
    panStartRef.current = null;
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

  const zoomAtPointer = useCallback((event: WheelEvent) => {
    event.preventDefault();
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * (event.deltaY < 0 ? 1.18 : 1 / 1.18)));
    if (nextZoom === zoom || !viewportSize.width || !viewportSize.height) return;

    const bounds = viewportRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const pointerX = event.clientX - bounds.left;
    const pointerY = event.clientY - bounds.top;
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
  }, [centerX, centerY, focusOffsetX, focusOffsetY, mapHeight, mapWidth, onZoomChange, pan, viewportSize, zoom]);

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
        onClick={selectRouteStart}
      >
        <div className={mapStyles.mapContent} style={mapContentStyle}>
          <div className={mapStyles.mapGround} aria-hidden="true">
            <svg
              className={mapStyles.terrainDetails}
              viewBox={`0 0 ${mapWidth} ${mapHeight}`}
              preserveAspectRatio="none"
            >
              <g className={mapStyles.sectionMarkings}>
                <path d={`M30 112 V${mapHeight - 114} M${mapWidth - 30} 112 V${mapHeight - 114}`} />
                <path d={`M46 96 H${mapWidth - 46} M46 ${mapHeight - 96} H${mapWidth - 46}`} />
              </g>
              <g className={mapStyles.hillShade}>
                <ellipse cx="164" cy="126" rx="116" ry="34" />
                <ellipse cx={mapWidth - 154} cy="168" rx="92" ry="28" />
                <ellipse cx={mapWidth - 234} cy={mapHeight - 124} rx="128" ry="38" />
              </g>
            </svg>
            <svg
              className={mapStyles.roadNetwork}
              viewBox={`0 0 ${mapWidth} ${mapHeight}`}
              preserveAspectRatio="none"
              aria-label="Cemetery roads"
            >
              {map.roads.map(road => {
                const first = road.points[0];
                const last = road.points[road.points.length - 1];
                return (
                  <g key={road.id}>
                    {road.style === 'marked' ? (
                      <>
                        <path className={mapStyles.roadBeds} d={roadPath(road.points)} strokeWidth={road.width} strokeOpacity={road.surfaceOpacity ?? 1} />
                        <path className={mapStyles.roadMarkings} d={roadPath(road.points)} strokeWidth={Math.max(2, road.width * 0.3)} />
                      </>
                    ) : (
                      <>
                        <path className={mapStyles.roadOutlines} d={roadPath(road.points)} strokeWidth={road.width} strokeOpacity={road.surfaceOpacity ?? 1} />
                        <path className={mapStyles.roadEdges} d={roadPath(road.points)} strokeWidth={Math.max(2, road.width * 0.56)} />
                        {first && last && (
                          <text
                            className={mapStyles.roadLabel}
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
          </div>

          {map.plots.map((plot, index) => {
            const position = plot.position ?? getDefaultPlotPosition(index, map.id === 'lower-cemetery');
            const isSelected = selectedPlotId === plot.id;
            const isVisible = visiblePlotIds.has(plot.id);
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
            const stackLayerClassName = [
              mapStyles.plot,
              plot.referenceBlue ? mapStyles.bluePlot : '',
              mapStyles.personStackLayer,
            ].filter(Boolean).join(' ');

            return (
              <Fragment key={plot.id}>
              <div className={mapStyles.plotFrame} style={plotFrameStyle}>
                {Array.from({ length: personStackLayers }, (_, layerIndex) => {
                  const offset = layerIndex * 4;
                  return (
                    <span
                      key={`${plot.id}-person-layer-${layerIndex}`}
                      className={stackLayerClassName}
                      aria-hidden="true"
                      style={{
                        zIndex: layerIndex + 1,
                        transform: `translate(${-offset}px, ${-offset}px)`,
                      }}
                    />
                  );
                })}
                <button
                  type="button"
                  className={[
                    mapStyles.plot,
                    plot.referenceBlue ? mapStyles.bluePlot : '',
                    isSelected ? styles.publicSelectedPlot : '',
                  ].filter(Boolean).join(' ')}
                  aria-label={`${getDisplayPlotLabel(plot.label)}, ${plot.status}${plot.people.length > 1 ? `, ${plot.people.length} people` : ''}`}
                  aria-pressed={isSelected}
                  title={`${getDisplayPlotLabel(plot.label)} · ${plot.status}`}
                  style={{
                    position: 'relative',
                    zIndex: personStackLayers + 1,
                    transform: `translate(${-layerRise}px, ${-layerRise}px)`,
                    ...(isSelected
                      ? ({
                          borderColor: '#70551b',
                          filter: 'brightness(1.08)',
                          '--selection-ring-width': `${2 / zoom}px`,
                          '--selection-pulse-width': `${6 / zoom}px`,
                          '--selection-shadow-x': `${2 / zoom}px`,
                          '--selection-shadow-y': `${4 / zoom}px`,
                          '--selection-shadow-blur': `${8 / zoom}px`,
                        } as CSSProperties)
                      : {}),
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
                    <ellipse
                      cx="24"
                      cy="59"
                      rx="18"
                      ry="3"
                      fill="none"
                      stroke="#a91419"
                      strokeWidth="2.5"
                      opacity="0.9"
                    />
                    <g className={styles.locationPin}>
                      <path
                        d="M24 2C12.4 2 3 11.4 3 23c0 14 21 36 21 36s21-22 21-36C45 11.4 35.6 2 24 2Z"
                        fill="#ed292f"
                        stroke="#a91419"
                        strokeWidth="2"
                      />
                      <path
                        d="M24 5C14 5 6 13 6 23c0 2.5.8 5.3 2 8.2C9 19 14 9 25 6Z"
                        fill="#ff6868"
                        opacity="0.55"
                      />
                      <circle cx="24" cy="23" r="8.5" fill="#551114" />
                      <circle cx="24" cy="23" r="6.5" fill="#151313" />
                    </g>
                  </svg>
                </span>
              )}
              {isSelected && (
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
              )}
              </Fragment>
            );
          })}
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
