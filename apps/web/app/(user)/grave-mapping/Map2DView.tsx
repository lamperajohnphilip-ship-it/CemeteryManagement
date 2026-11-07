'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import {
  getDefaultPlotPosition,
  MAP_HEIGHT,
  MAP_WIDTH,
  roadPath,
} from '../../(admin)/admin/grave-mapping/mapGeometry';
import mapStyles from '../../(admin)/admin/grave-mapping/CemeteryVectorMap.module.css';
import type { PublicCemeteryMap, PublicGravePlot } from '../../../lib/cemetery-map';
import styles from './Map2DView.module.css';

const MIN_ZOOM = 1;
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
  const focusOffsetX = viewportSize.width
    ? Math.max(
        viewportSize.width * (1 - zoom),
        Math.min(0, viewportSize.width / 2 - centerX * viewportSize.width * zoom),
      )
    : 0;
  const focusOffsetY = viewportSize.height
    ? Math.max(
        viewportSize.height * (1 - zoom),
        Math.min(0, viewportSize.height / 2 - centerY * viewportSize.height * zoom),
      )
    : 0;
  const mapContentStyle: CSSProperties = {
    left: `${focusOffsetX + pan.x}px`,
    top: `${focusOffsetY + pan.y}px`,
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
    const minX = viewportSize.width * (1 - zoom);
    const minY = viewportSize.height * (1 - zoom);
    const nextX = focusOffsetX + start.pan.x + (event.clientX - start.clientX);
    const nextY = focusOffsetY + start.pan.y + (event.clientY - start.clientY);
    setPan({
      x: Math.max(minX, Math.min(0, nextX)) - focusOffsetX,
      y: Math.max(minY, Math.min(0, nextY)) - focusOffsetY,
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
    const nextFocusOffsetX = Math.max(
      viewportSize.width * (1 - nextZoom),
      Math.min(0, viewportSize.width / 2 - centerX * viewportSize.width * nextZoom),
    );
    const nextFocusOffsetY = Math.max(
      viewportSize.height * (1 - nextZoom),
      Math.min(0, viewportSize.height / 2 - centerY * viewportSize.height * nextZoom),
    );
    const minX = viewportSize.width * (1 - nextZoom);
    const minY = viewportSize.height * (1 - nextZoom);
    const nextLeft = Math.max(minX, Math.min(0, pointerX - mapX * nextZoom));
    const nextTop = Math.max(minY, Math.min(0, pointerY - mapY * nextZoom));

    setPan({
      x: nextLeft - nextFocusOffsetX,
      y: nextTop - nextFocusOffsetY,
    });
    onZoomChange(nextZoom);
  }, [centerX, centerY, focusOffsetX, focusOffsetY, onZoomChange, pan, viewportSize, zoom]);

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
                        <path className={mapStyles.roadBeds} d={roadPath(road.points)} strokeWidth={road.width} />
                        <path className={mapStyles.roadMarkings} d={roadPath(road.points)} strokeWidth={Math.max(2, road.width * 0.3)} />
                      </>
                    ) : (
                      <>
                        <path className={mapStyles.roadOutlines} d={roadPath(road.points)} strokeWidth={road.width} />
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

            return (
              <div key={plot.id} className={mapStyles.plotFrame} style={plotFrameStyle}>
                <button
                  type="button"
                  className={[
                    mapStyles.plot,
                    plot.referenceBlue ? mapStyles.bluePlot : '',
                    mapStyles[`plot_${plot.status}`],
                    isSelected ? mapStyles.selectedPlot : '',
                  ].filter(Boolean).join(' ')}
                  aria-label={`${getDisplayPlotLabel(plot.label)}, ${plot.status}`}
                  aria-pressed={isSelected}
                  title={`${getDisplayPlotLabel(plot.label)} · ${plot.status}`}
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
                {isSelected && (
                  <span
                    className={mapStyles.selectedPlotLabel}
                    style={{
                      bottom: 'calc(100% + 7px)',
                      left: '50%',
                      transform: 'translateX(-50%)',
                      zIndex: 8,
                    }}
                  >
                    {getDisplayPlotLabel(plot.label)}
                  </span>
                )}
              </div>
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
