import { LOWER_CEMETERY_MARKER_POSITIONS } from './lowerCemeteryMarkerPositions';
import type { CemeteryRoadPoint } from '../../../../lib/cemetery-map';

export const MAP_WIDTH = 914;
export const MAP_HEIGHT = 844;

const LOWER_CEMETERY_POSITION_SCALE = MAP_HEIGHT / 768;

export interface PlotPosition {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  thickness?: number;
  layer?: number;
  elevation?: number;
}

export function roadPath(points: CemeteryRoadPoint[]): string {
  return points.map((point, index) =>
    `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`,
  ).join(' ');
}

export function getDefaultPlotPosition(index: number, isLowerCemetery: boolean): PlotPosition {
  const marker = isLowerCemetery ? LOWER_CEMETERY_MARKER_POSITIONS[index] : undefined;
  if (marker) {
    const densityScale = 1.15;
    const width = marker.width * densityScale;
    const height = marker.height * LOWER_CEMETERY_POSITION_SCALE * densityScale;
    return {
      x: marker.x + (marker.width - width) / 2,
      y: marker.y * LOWER_CEMETERY_POSITION_SCALE +
        (marker.height * LOWER_CEMETERY_POSITION_SCALE - height) / 2,
      width,
      height,
    };
  }

  const columns = 15;
  return {
    x: 48 + (index % columns) * 41 + 16,
    y: (72 + Math.floor(index / columns) * 34 + 12.5) * LOWER_CEMETERY_POSITION_SCALE,
    width: 32,
    height: 25 * LOWER_CEMETERY_POSITION_SCALE,
  };
}

export function isDefaultBluePlot(index: number, isLowerCemetery: boolean): boolean {
  return isLowerCemetery && LOWER_CEMETERY_MARKER_POSITIONS[index]?.fill === 'blue';
}
