'use client';

import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import {
  getDefaultPlotPosition,
  MAP_HEIGHT,
  MAP_WIDTH,
  roadPath,
} from '../../(admin)/admin/grave-mapping/mapGeometry';
import mapStyles from '../../(admin)/admin/grave-mapping/CemeteryVectorMap.module.css';
import type { PublicCemeteryMap, PublicGravePlot } from '../../../lib/cemetery-map';
import styles from './Map2DView.module.css';

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 5;

interface Map2DViewProps {
  map: PublicCemeteryMap;
  selectedPlotId: string | null;
  focusPlotId: string | null;
  focusRevision: number;
  visiblePlotIds: Set<string>;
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

export default function Map2DView({
  map,
  selectedPlotId,
  focusPlotId,
  focusRevision,
  visiblePlotIds,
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
  const mapWidth = Math.max(MAP_WIDTH, map.ground?.width ?? MAP_WIDTH);
  const mapHeight = Math.max(MAP_HEIGHT, map.ground?.height ?? MAP_HEIGHT);
  const focusPlot = map.plots.find(plot => plot.id === focusPlotId);
  const focusPosition = focusPlot?.position ??
    (focusPlot
      ? getDefaultPlotPosition(map.plots.indexOf(focusPlot), map.id === 'lower-cemetery')
      : null);
  const centerX = focusPosition
    ? (focusPosition.x + focusPosition.width / 2) / mapWidth
    : 0.5;
  const centerY = focusPosition
    ? (focusPosition.y + focusPosition.height / 2) / mapHeight
    : 0.5;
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
  }, [focusPlotId, focusRevision, map.id]);

  const startPanning = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target;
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
        className={`${styles.viewport} ${mapStyles.map} ${isPanning ? styles.panning : ''}`}
        role="group"
        aria-label={`${map.name} cemetery map`}
        onPointerDown={startPanning}
        onPointerMove={movePanning}
        onPointerUp={stopPanning}
        onPointerCancel={stopPanning}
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
                    top: `${(Math.max(0, raisedPlotY + position.height / 2 - 37 / zoom) / mapHeight) * 100}%`,
                    bottom: 'auto',
                    transform: `translate(-50%, -100%) scale(${1 / zoom})`,
                    transformOrigin: 'bottom center',
                    zIndex: 1000,
                  }}
                >
                  {getDisplayPlotLabel(plot.label)}
                </span>
              )}
              </Fragment>
            );
          })}
        </div>
        <div className={mapStyles.mapAttribution}>
          {map.name} · map based on site reference
        </div>
      </div>
    </div>
  );
}
