import type { CemeteryRoad, GravePlotPosition } from '../../../lib/cemetery-map';

export interface MapPoint {
  x: number;
  y: number;
}

export interface WalkingRoute {
  startConnectorPoints: MapPoint[];
  roadPoints: MapPoint[];
  gapPoints: MapPoint[];
  directions: string[];
}

export interface RouteObstacle {
  id: string;
  position: GravePlotPosition;
}

export interface WalkingRouteOptions {
  maxGapGridCells?: number;
}

export type WalkingRouteError =
  | 'no-roads'
  | 'grave-off-road'
  | 'roads-disconnected'
  | 'layout-too-complex'
  | 'no-clear-path';

interface RoadSegment {
  roadId: string;
  start: MapPoint;
  end: MapPoint;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  splits: number[];
}

interface Projection {
  point: MapPoint;
  distance: number;
  segment: RoadSegment;
  t: number;
}

interface RoadConnection {
  first: RoadSegment;
  firstT: number;
  second: RoadSegment;
  secondT: number;
}

interface QueueEntry {
  key: string;
  distance: number;
}

class MinPriorityQueue {
  private entries: QueueEntry[] = [];

  get size(): number {
    return this.entries.length;
  }

  push(entry: QueueEntry): void {
    this.entries.push(entry);
    let index = this.entries.length - 1;
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      const parent = this.entries[parentIndex];
      const current = this.entries[index];
      if (!parent || !current || parent.distance <= current.distance) break;
      this.entries[parentIndex] = current;
      this.entries[index] = parent;
      index = parentIndex;
    }
  }

  pop(): QueueEntry | undefined {
    const first = this.entries[0];
    const last = this.entries.pop();
    if (!first || !last || !this.entries.length) return first;
    this.entries[0] = last;
    let index = 0;
    while (true) {
      const leftIndex = index * 2 + 1;
      const rightIndex = leftIndex + 1;
      let smallestIndex = index;
      const smallest = this.entries[smallestIndex];
      const left = this.entries[leftIndex];
      const right = this.entries[rightIndex];
      if (left && smallest && left.distance < smallest.distance) smallestIndex = leftIndex;
      const currentSmallest = this.entries[smallestIndex];
      if (right && currentSmallest && right.distance < currentSmallest.distance) smallestIndex = rightIndex;
      if (smallestIndex === index) break;
      const current = this.entries[index];
      const next = this.entries[smallestIndex];
      if (!current || !next) break;
      this.entries[index] = next;
      this.entries[smallestIndex] = current;
      index = smallestIndex;
    }
    return first;
  }
}

const JUNCTION_TOLERANCE = 24;
const START_SNAP_DISTANCE = 48;
const GRAVE_SNAP_DISTANCE = 320;
const MAX_SEGMENT_PAIR_CHECKS = 500_000;
const MAX_GAP_GRID_CELLS = 250_000;
const GAP_CLEARANCE = 3;
const GAP_CENTERING_WEIGHT = 0.25;
const ROAD_ACCESS_SEARCH_DISTANCE = 128;
const ROAD_ACCESS_SAMPLE_SPACING = 32;
const MAX_GAP_ROUTE_CANDIDATES = 5;

function interpolate(segment: RoadSegment, t: number): MapPoint {
  return {
    x: segment.start.x + (segment.end.x - segment.start.x) * t,
    y: segment.start.y + (segment.end.y - segment.start.y) * t,
  };
}

function projectPoint(point: MapPoint, segment: RoadSegment): Projection {
  const dx = segment.end.x - segment.start.x;
  const dy = segment.end.y - segment.start.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared
    ? Math.max(0, Math.min(1, ((point.x - segment.start.x) * dx + (point.y - segment.start.y) * dy) / lengthSquared))
    : 0;
  const projected = interpolate(segment, t);
  return {
    point: projected,
    distance: Math.hypot(point.x - projected.x, point.y - projected.y),
    segment,
    t,
  };
}

function createSegments(roads: CemeteryRoad[]): RoadSegment[] {
  return roads.flatMap(road =>
    road.points.slice(1).flatMap((point, index) => {
      const start = road.points[index];
      if (!start || (start.x === point.x && start.y === point.y)) return [];
      return [{
        roadId: road.id,
        start,
        end: point,
        minX: Math.min(start.x, point.x),
        maxX: Math.max(start.x, point.x),
        minY: Math.min(start.y, point.y),
        maxY: Math.max(start.y, point.y),
        splits: [0, 1],
      }];
    }),
  );
}

function findProjection(
  point: MapPoint,
  segments: RoadSegment[],
  maxDistance: number,
): Projection | null {
  let nearest: Projection | null = null;
  for (const segment of segments) {
    const projection = projectPoint(point, segment);
    if (!nearest || projection.distance < nearest.distance) nearest = projection;
  }
  return nearest && nearest.distance <= maxDistance ? nearest : null;
}

export function snapPointToRoad(
  roads: CemeteryRoad[],
  point: MapPoint,
): MapPoint | null {
  const projection = findProjection(point, createSegments(roads), START_SNAP_DISTANCE);
  return projection?.point ?? null;
}

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function segmentIntersection(
  first: RoadSegment,
  second: RoadSegment,
): { firstT: number; secondT: number } | null {
  const rx = first.end.x - first.start.x;
  const ry = first.end.y - first.start.y;
  const sx = second.end.x - second.start.x;
  const sy = second.end.y - second.start.y;
  const denominator = cross(rx, ry, sx, sy);
  if (Math.abs(denominator) < 1e-8) return null;

  const qpx = second.start.x - first.start.x;
  const qpy = second.start.y - first.start.y;
  const firstT = cross(qpx, qpy, sx, sy) / denominator;
  const secondT = cross(qpx, qpy, rx, ry) / denominator;
  if (firstT < 0 || firstT > 1 || secondT < 0 || secondT > 1) return null;
  return { firstT, secondT };
}

function closestPoints(
  first: RoadSegment,
  second: RoadSegment,
): { firstT: number; secondT: number; distance: number } {
  const candidates = [
    { firstT: 0, projection: projectPoint(first.start, second) },
    { firstT: 1, projection: projectPoint(first.end, second) },
  ].map(candidate => ({
    firstT: candidate.firstT,
    secondT: candidate.projection.t,
    distance: candidate.projection.distance,
  }));
  const startOnFirst = projectPoint(second.start, first);
  const endOnFirst = projectPoint(second.end, first);
  candidates.push(
    { firstT: startOnFirst.t, secondT: 0, distance: startOnFirst.distance },
    { firstT: endOnFirst.t, secondT: 1, distance: endOnFirst.distance },
  );
  return candidates.reduce((best, candidate) =>
    candidate.distance < best.distance ? candidate : best,
  );
}

function pointKey(point: MapPoint): string {
  return `${Math.round(point.x * 10)},${Math.round(point.y * 10)}`;
}

function simplifyRoute(points: MapPoint[]): MapPoint[] {
  const result: MapPoint[] = [];
  points.forEach(point => {
    const previous = result[result.length - 1];
    if (!previous) {
      result.push(point);
      return;
    }
    if (Math.hypot(point.x - previous.x, point.y - previous.y) < 1) return;
    const beforePrevious = result[result.length - 2];
    if (beforePrevious) {
      const firstX = previous.x - beforePrevious.x;
      const firstY = previous.y - beforePrevious.y;
      const secondX = point.x - previous.x;
      const secondY = point.y - previous.y;
      const nearlyCollinear =
        Math.abs(cross(firstX, firstY, secondX, secondY)) <=
        0.01 * Math.hypot(firstX, firstY) * Math.hypot(secondX, secondY);
      if (nearlyCollinear && firstX * secondX + firstY * secondY >= 0) {
        result[result.length - 1] = point;
        return;
      }
    }
    result.push(point);
  });
  return result;
}

function getPathDistance(points: MapPoint[]): number {
  return points.slice(1).reduce((distance, point, index) => {
    const previous = points[index];
    return previous
      ? distance + Math.hypot(point.x - previous.x, point.y - previous.y)
      : distance;
  }, 0);
}

function getDirections(points: MapPoint[]): string[] {
  const headings: string[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    if (!previous || !current) continue;
    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    if (Math.hypot(dx, dy) < 12) continue;
    const heading =
      Math.abs(dx) > Math.abs(dy)
        ? dx > 0 ? 'east' : 'west'
        : dy > 0 ? 'south' : 'north';
    if (headings[headings.length - 1] !== heading) headings.push(heading);
  }
  return headings.map((heading, index) =>
    index === 0
      ? `Start by following the road ${heading}.`
      : `At the next junction, continue ${heading}.`,
  );
}

function findGapPath(
  start: MapPoint,
  destination: MapPoint,
  roads: CemeteryRoad[],
  obstacles: RouteObstacle[],
  excludedPlotIds: ReadonlySet<string>,
  mapWidth: number,
  mapHeight: number,
  maxGapGridCells: number,
): MapPoint[] | null {
  const pathObstacles = obstacles.filter(obstacle => !excludedPlotIds.has(obstacle.id));

  for (const padding of [160, 320, 640]) {
    const minX = Math.max(0, Math.min(start.x, destination.x) - padding);
    const minY = Math.max(0, Math.min(start.y, destination.y) - padding);
    const maxX = Math.min(mapWidth, Math.max(start.x, destination.x) + padding);
    const maxY = Math.min(mapHeight, Math.max(start.y, destination.y) + padding);
    const area = Math.max(1, (maxX - minX) * (maxY - minY));
    const step = Math.max(1, Math.ceil(Math.sqrt(area / maxGapGridCells)));
    const columns = Math.floor((maxX - minX) / step) + 1;
    const rows = Math.floor((maxY - minY) / step) + 1;
    const cellCount = columns * rows;
    if (cellCount > maxGapGridCells) continue;

    const isBlocked = new Uint8Array(cellCount);
    for (const obstacle of pathObstacles) {
      const { x, y, width, height, rotation = 0 } = obstacle.position;
      const radians = (rotation * Math.PI) / 180;
      const cosine = Math.cos(radians);
      const sine = Math.sin(radians);
      const halfWidth = width / 2 + GAP_CLEARANCE;
      const halfHeight = height / 2 + GAP_CLEARANCE;
      const boundsWidth = Math.abs(cosine) * halfWidth + Math.abs(sine) * halfHeight;
      const boundsHeight = Math.abs(sine) * halfWidth + Math.abs(cosine) * halfHeight;
      const firstColumn = Math.max(0, Math.floor((x + width / 2 - boundsWidth - minX) / step));
      const lastColumn = Math.min(columns - 1, Math.ceil((x + width / 2 + boundsWidth - minX) / step));
      const firstRow = Math.max(0, Math.floor((y + height / 2 - boundsHeight - minY) / step));
      const lastRow = Math.min(rows - 1, Math.ceil((y + height / 2 + boundsHeight - minY) / step));

      for (let row = firstRow; row <= lastRow; row += 1) {
        for (let column = firstColumn; column <= lastColumn; column += 1) {
          const point = { x: minX + column * step, y: minY + row * step };
          const dx = point.x - (x + width / 2);
          const dy = point.y - (y + height / 2);
          const localX = dx * cosine + dy * sine;
          const localY = -dx * sine + dy * cosine;
          if (Math.abs(localX) <= halfWidth && Math.abs(localY) <= halfHeight) {
            isBlocked[row * columns + column] = 1;
          }
        }
      }
    }

    for (const road of roads) {
      const roadRadius = road.width / 2 + 2;
      for (let pointIndex = 1; pointIndex < road.points.length; pointIndex += 1) {
        const segmentStart = road.points[pointIndex - 1];
        const segmentEnd = road.points[pointIndex];
        if (!segmentStart || !segmentEnd) continue;
        const dx = segmentEnd.x - segmentStart.x;
        const dy = segmentEnd.y - segmentStart.y;
        const lengthSquared = dx * dx + dy * dy;
        const firstColumn = Math.max(0, Math.floor((Math.min(segmentStart.x, segmentEnd.x) - roadRadius - minX) / step));
        const lastColumn = Math.min(columns - 1, Math.ceil((Math.max(segmentStart.x, segmentEnd.x) + roadRadius - minX) / step));
        const firstRow = Math.max(0, Math.floor((Math.min(segmentStart.y, segmentEnd.y) - roadRadius - minY) / step));
        const lastRow = Math.min(rows - 1, Math.ceil((Math.max(segmentStart.y, segmentEnd.y) + roadRadius - minY) / step));

        for (let row = firstRow; row <= lastRow; row += 1) {
          for (let column = firstColumn; column <= lastColumn; column += 1) {
            const point = { x: minX + column * step, y: minY + row * step };
            const t = lengthSquared
              ? Math.max(0, Math.min(1, ((point.x - segmentStart.x) * dx + (point.y - segmentStart.y) * dy) / lengthSquared))
              : 0;
            const nearestX = segmentStart.x + dx * t;
            const nearestY = segmentStart.y + dy * t;
            if (Math.hypot(point.x - nearestX, point.y - nearestY) <= roadRadius) {
              isBlocked[row * columns + column] = 0;
            }
          }
        }
      }
    }

    const clearance = new Float32Array(cellCount);
    clearance.fill(Number.POSITIVE_INFINITY);
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const index = row * columns + column;
        if (isBlocked[index]) {
          clearance[index] = 0;
          continue;
        }
        let nearest = clearance[index] ?? Number.POSITIVE_INFINITY;
        if (row > 0) nearest = Math.min(nearest, (clearance[index - columns] ?? Number.POSITIVE_INFINITY) + 1);
        if (column > 0) nearest = Math.min(nearest, (clearance[index - 1] ?? Number.POSITIVE_INFINITY) + 1);
        if (row > 0 && column > 0) nearest = Math.min(nearest, (clearance[index - columns - 1] ?? Number.POSITIVE_INFINITY) + Math.SQRT2);
        if (row > 0 && column + 1 < columns) nearest = Math.min(nearest, (clearance[index - columns + 1] ?? Number.POSITIVE_INFINITY) + Math.SQRT2);
        clearance[index] = nearest;
      }
    }
    for (let row = rows - 1; row >= 0; row -= 1) {
      for (let column = columns - 1; column >= 0; column -= 1) {
        const index = row * columns + column;
        if (isBlocked[index]) continue;
        let nearest = clearance[index] ?? Number.POSITIVE_INFINITY;
        if (row + 1 < rows) nearest = Math.min(nearest, (clearance[index + columns] ?? Number.POSITIVE_INFINITY) + 1);
        if (column + 1 < columns) nearest = Math.min(nearest, (clearance[index + 1] ?? Number.POSITIVE_INFINITY) + 1);
        if (row + 1 < rows && column + 1 < columns) nearest = Math.min(nearest, (clearance[index + columns + 1] ?? Number.POSITIVE_INFINITY) + Math.SQRT2);
        if (row + 1 < rows && column > 0) nearest = Math.min(nearest, (clearance[index + columns - 1] ?? Number.POSITIVE_INFINITY) + Math.SQRT2);
        clearance[index] = nearest;
      }
    }

    const toCell = (point: MapPoint) => ({
      column: Math.max(0, Math.min(columns - 1, Math.round((point.x - minX) / step))),
      row: Math.max(0, Math.min(rows - 1, Math.round((point.y - minY) / step))),
    });
    const startCell = toCell(start);
    const destinationCell = toCell(destination);
    const startIndex = startCell.row * columns + startCell.column;
    const destinationIndex = destinationCell.row * columns + destinationCell.column;
    isBlocked[startIndex] = 0;
    isBlocked[destinationIndex] = 0;

    const cellPoint = (index: number): MapPoint => ({
      x: minX + (index % columns) * step,
      y: minY + Math.floor(index / columns) * step,
    });
    const heuristic = (index: number): number => {
      const columnDistance = Math.abs((index % columns) - destinationCell.column);
      const rowDistance = Math.abs(Math.floor(index / columns) - destinationCell.row);
      const diagonal = Math.min(columnDistance, rowDistance);
      return (columnDistance + rowDistance + (Math.SQRT2 - 2) * diagonal) * step;
    };
    const costs = new Map<number, number>([[startIndex, 0]]);
    const parents = new Map<number, number>();
    const pending = new MinPriorityQueue();
    pending.push({ key: String(startIndex), distance: heuristic(startIndex) });
    const moves = [
      [-1, -1], [0, -1], [1, -1],
      [-1, 0],              [1, 0],
      [-1, 1],  [0, 1],  [1, 1],
    ] as const;

    while (pending.size) {
      const current = pending.pop();
      if (!current) continue;
      const currentIndex = Number(current.key);
      const currentCost = costs.get(currentIndex);
      if (currentCost === undefined || current.distance > currentCost + heuristic(currentIndex) + 1e-6) continue;
      if (currentIndex === destinationIndex) break;

      const currentColumn = currentIndex % columns;
      const currentRow = Math.floor(currentIndex / columns);
      for (const [moveX, moveY] of moves) {
        const nextColumn = currentColumn + moveX;
        const nextRow = currentRow + moveY;
        if (nextColumn < 0 || nextColumn >= columns || nextRow < 0 || nextRow >= rows) continue;
        const nextIndex = nextRow * columns + nextColumn;
        if (isBlocked[nextIndex]) continue;
        if (
          moveX !== 0 &&
          moveY !== 0 &&
          (isBlocked[currentRow * columns + nextColumn] ||
            isBlocked[nextRow * columns + currentColumn])
        ) continue;

        const movementCost = step * (moveX !== 0 && moveY !== 0 ? Math.SQRT2 : 1);
        const availableClearance = (clearance[nextIndex] ?? Number.POSITIVE_INFINITY) * step;
        const centeringPenalty = Number.isFinite(availableClearance)
          ? (GAP_CENTERING_WEIGHT * movementCost) / (availableClearance + step)
          : 0;
        const nextCost = currentCost + movementCost + centeringPenalty;
        if (nextCost >= (costs.get(nextIndex) ?? Infinity)) continue;
        costs.set(nextIndex, nextCost);
        parents.set(nextIndex, currentIndex);
        pending.push({
          key: String(nextIndex),
          distance: nextCost + heuristic(nextIndex),
        });
      }
    }

    if (!costs.has(destinationIndex)) continue;
    const path = [destinationIndex];
    while (path[path.length - 1] !== startIndex) {
      const parent = parents.get(path[path.length - 1] ?? -1);
      if (parent === undefined) break;
      path.push(parent);
    }
    if (path[path.length - 1] !== startIndex) continue;
    path.reverse();
    return simplifyRoute([
      start,
      ...path.map(cellPoint),
      destination,
    ]);
  }
  return null;
}

function getContainingObstacleIds(point: MapPoint, obstacles: RouteObstacle[]): Set<string> {
  return new Set(obstacles.flatMap(obstacle => {
    const { x, y, width, height, rotation = 0 } = obstacle.position;
    const radians = (rotation * Math.PI) / 180;
    const dx = point.x - (x + width / 2);
    const dy = point.y - (y + height / 2);
    const localX = dx * Math.cos(radians) + dy * Math.sin(radians);
    const localY = -dx * Math.sin(radians) + dy * Math.cos(radians);
    return Math.abs(localX) <= width / 2 && Math.abs(localY) <= height / 2
      ? [obstacle.id]
      : [];
  }));
}

function getDestinationObstacleIds(
  destination: MapPoint,
  destinationPlotId: string,
  obstacles: RouteObstacle[],
): Set<string> {
  const destinationIndex = obstacles.findIndex(obstacle => obstacle.id === destinationPlotId);
  // Plots render in array order; only overlapping plots beneath the destination are passable.
  const underlyingObstacles = destinationIndex < 0
    ? []
    : obstacles.slice(0, destinationIndex + 1);
  return new Set([
    ...getContainingObstacleIds(destination, underlyingObstacles),
    destinationPlotId,
  ]);
}

export function findWalkingRoute(
  roads: CemeteryRoad[],
  start: MapPoint,
  destination: MapPoint,
  obstacles: RouteObstacle[],
  destinationPlotId: string,
  mapSize: { width: number; height: number },
  options: WalkingRouteOptions = {},
): { route: WalkingRoute; error?: never } | { route?: never; error: WalkingRouteError } {
  const requestedGridCells = options.maxGapGridCells;
  const maxGapGridCells = requestedGridCells !== undefined && Number.isFinite(requestedGridCells)
    ? Math.max(1_000, Math.min(MAX_GAP_GRID_CELLS, Math.floor(requestedGridCells)))
    : MAX_GAP_GRID_CELLS;
  const segments = createSegments(roads);
  if (!segments.length) return { error: 'no-roads' };

  const directPathPoints = findGapPath(
    start,
    destination,
    roads,
    obstacles,
    new Set([
      ...getContainingObstacleIds(start, obstacles),
      ...getDestinationObstacleIds(destination, destinationPlotId, obstacles),
    ]),
    mapSize.width,
    mapSize.height,
    maxGapGridCells,
  );
  const directRoute: WalkingRoute | null = directPathPoints
    ? {
        startConnectorPoints: [start],
        roadPoints: [],
        gapPoints: directPathPoints,
        directions: getDirections(directPathPoints),
      }
    : null;
  const directDistance = directPathPoints ? getPathDistance(directPathPoints) : Infinity;

  const startProjection = findProjection(start, segments, Number.POSITIVE_INFINITY);
  if (!startProjection) {
    return directRoute ? { route: directRoute } : { error: 'roads-disconnected' };
  }
  const destinationProjection = findProjection(destination, segments, GRAVE_SNAP_DISTANCE);
  if (!destinationProjection) {
    return directRoute ? { route: directRoute } : { error: 'grave-off-road' };
  }

  const startConnectorPoints = startProjection.distance < 1
    ? [start]
    : findGapPath(
        start,
        startProjection.point,
        roads,
        obstacles,
        getContainingObstacleIds(start, obstacles),
        mapSize.width,
        mapSize.height,
        maxGapGridCells,
      );
  if (!startConnectorPoints) {
    return directRoute ? { route: directRoute } : { error: 'no-clear-path' };
  }
  const startConnectorDistance = getPathDistance(startConnectorPoints);

  startProjection.segment.splits.push(startProjection.t);
  const destinationAccessCandidates = new Map<string, Projection>();
  const addDestinationAccessCandidate = (t: number) => {
    const point = interpolate(destinationProjection.segment, t);
    const key = pointKey(point);
    if (destinationAccessCandidates.has(key)) return;
    destinationAccessCandidates.set(key, {
      ...destinationProjection,
      point,
      distance: Math.hypot(destination.x - point.x, destination.y - point.y),
      t,
    });
    destinationProjection.segment.splits.push(t);
  };
  addDestinationAccessCandidate(destinationProjection.t);
  const segmentLength = Math.hypot(
    destinationProjection.segment.end.x - destinationProjection.segment.start.x,
    destinationProjection.segment.end.y - destinationProjection.segment.start.y,
  );
  if (segmentLength > 0) {
    for (let distance = ROAD_ACCESS_SAMPLE_SPACING; distance <= ROAD_ACCESS_SEARCH_DISTANCE; distance += ROAD_ACCESS_SAMPLE_SPACING) {
      const offset = distance / segmentLength;
      addDestinationAccessCandidate(Math.max(0, Math.min(1, destinationProjection.t - offset)));
      addDestinationAccessCandidate(Math.max(0, Math.min(1, destinationProjection.t + offset)));
    }
  }
  const connections: RoadConnection[] = [];
  const sortedSegments = [...segments].sort((a, b) => a.minX - b.minX);
  let pairChecks = 0;

  for (let index = 0; index < sortedSegments.length; index += 1) {
    const first = sortedSegments[index];
    if (!first) continue;
    for (let nextIndex = index + 1; nextIndex < sortedSegments.length; nextIndex += 1) {
      const second = sortedSegments[nextIndex];
      if (!second || second.minX > first.maxX + JUNCTION_TOLERANCE) break;
      if (
        first.roadId === second.roadId ||
        second.minY > first.maxY + JUNCTION_TOLERANCE ||
        second.maxY < first.minY - JUNCTION_TOLERANCE
      ) continue;
      pairChecks += 1;
      if (pairChecks > MAX_SEGMENT_PAIR_CHECKS) return { error: 'layout-too-complex' };

      const intersection = segmentIntersection(first, second);
      const nearest = intersection ? null : closestPoints(first, second);
      if (nearest && nearest.distance > JUNCTION_TOLERANCE) continue;
      const firstT = intersection?.firstT ?? nearest?.firstT ?? 0;
      const secondT = intersection?.secondT ?? nearest?.secondT ?? 0;
      first.splits.push(firstT);
      second.splits.push(secondT);
      if (!intersection) {
        connections.push({ first, firstT, second, secondT });
      }
    }
  }

  const adjacency = new Map<string, Map<string, number>>();
  const pointsByKey = new Map<string, MapPoint>();
  const addEdge = (first: MapPoint, second: MapPoint) => {
    const firstKey = pointKey(first);
    const secondKey = pointKey(second);
    if (firstKey === secondKey) return;
    const distance = Math.hypot(second.x - first.x, second.y - first.y);
    if (!Number.isFinite(distance) || distance === 0) return;
    pointsByKey.set(firstKey, first);
    pointsByKey.set(secondKey, second);
    if (!adjacency.has(firstKey)) adjacency.set(firstKey, new Map());
    if (!adjacency.has(secondKey)) adjacency.set(secondKey, new Map());
    const firstEdges = adjacency.get(firstKey);
    const secondEdges = adjacency.get(secondKey);
    firstEdges?.set(secondKey, Math.min(firstEdges.get(secondKey) ?? Infinity, distance));
    secondEdges?.set(firstKey, Math.min(secondEdges.get(firstKey) ?? Infinity, distance));
  };

  for (const segment of segments) {
    const splitValues = [...new Set(segment.splits.map(value => Math.round(value * 1e8) / 1e8))]
      .sort((a, b) => a - b);
    for (let index = 1; index < splitValues.length; index += 1) {
      const firstT = splitValues[index - 1];
      const secondT = splitValues[index];
      if (firstT === undefined || secondT === undefined) continue;
      addEdge(interpolate(segment, firstT), interpolate(segment, secondT));
    }
  }
  connections.forEach(connection => {
    addEdge(
      interpolate(connection.first, connection.firstT),
      interpolate(connection.second, connection.secondT),
    );
  });

  const startKey = pointKey(startProjection.point);
  if (!pointsByKey.has(startKey)) {
    return { error: 'roads-disconnected' };
  }

  const distances = new Map<string, number>([[startKey, 0]]);
  const previous = new Map<string, string>();
  const pending = new MinPriorityQueue();
  pending.push({ key: startKey, distance: 0 });

  while (pending.size) {
    const current = pending.pop();
    if (!current || current.distance > (distances.get(current.key) ?? Infinity)) continue;
    adjacency.get(current.key)?.forEach((cost, neighbor) => {
      const nextDistance = current.distance + cost;
      if (nextDistance < (distances.get(neighbor) ?? Infinity)) {
        distances.set(neighbor, nextDistance);
        previous.set(neighbor, current.key);
        pending.push({ key: neighbor, distance: nextDistance });
      }
    });
  }

  const reachableCandidates = [...destinationAccessCandidates.entries()]
    .map(([key, projection]) => ({
      key,
      projection,
      roadDistance: distances.get(key),
    }))
    .filter((candidate): candidate is typeof candidate & { roadDistance: number } =>
      candidate.roadDistance !== undefined,
    )
    .sort((first, second) =>
      first.roadDistance + first.projection.distance - second.roadDistance - second.projection.distance,
    )
    .slice(0, MAX_GAP_ROUTE_CANDIDATES);
  if (!reachableCandidates.length) {
    return directRoute ? { route: directRoute } : { error: 'roads-disconnected' };
  }

  let bestRoute: { roadPoints: MapPoint[]; gapPoints: MapPoint[]; distance: number } | null = null;
  for (const candidate of reachableCandidates) {
    const routeKeys = [candidate.key];
    while (routeKeys[routeKeys.length - 1] !== startKey) {
      const parent = previous.get(routeKeys[routeKeys.length - 1] ?? '');
      if (!parent) break;
      routeKeys.push(parent);
    }
    if (routeKeys[routeKeys.length - 1] !== startKey) continue;
    routeKeys.reverse();
    const roadPoints = simplifyRoute(
      routeKeys.flatMap(key => {
        const point = pointsByKey.get(key);
        return point ? [point] : [];
      }),
    );
    const lastRoadPoint = roadPoints[roadPoints.length - 1];
    if (!lastRoadPoint) continue;
    const gapPoints = findGapPath(
      lastRoadPoint,
      destination,
      roads,
      obstacles,
      getDestinationObstacleIds(destination, destinationPlotId, obstacles),
      mapSize.width,
      mapSize.height,
      maxGapGridCells,
    );
    if (!gapPoints) continue;
    const distance = startConnectorDistance
      + candidate.roadDistance
      + getPathDistance(gapPoints);
    if (!bestRoute || distance < bestRoute.distance) {
      bestRoute = { roadPoints, gapPoints, distance };
    }
  }
  if (!bestRoute) return directRoute ? { route: directRoute } : { error: 'no-clear-path' };
  if (directRoute && directDistance < bestRoute.distance) {
    return { route: directRoute };
  }

  return {
    route: {
      startConnectorPoints,
      roadPoints: bestRoute.roadPoints,
      gapPoints: bestRoute.gapPoints,
      directions: getDirections([
        ...startConnectorPoints,
        ...bestRoute.roadPoints.slice(1),
        ...bestRoute.gapPoints.slice(1),
      ]),
    },
  };
}
