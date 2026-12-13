export interface GravePerson {
  id: string;
  name: string;
  birthDate: string;
  deathDate: string;
  photoDataUrl: string;
  memorialText?: string;
  layerIndex?: number;
}

export type GravePlotStatus = 'available' | 'occupied' | 'reserved' | 'maintenance';

export interface GravePlotPosition {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  thickness?: number;
  layer?: number;
  elevation?: number;
}

export interface GravePlot {
  id: string;
  label: string;
  name: string;
  restingCount: number | null;
  layerCount?: number;
  layerStatuses?: GravePlotStatus[];
  status: GravePlotStatus;
  position?: GravePlotPosition;
  referenceBlue?: boolean;
  people: GravePerson[];
}

export interface CemeteryRoadPoint {
  x: number;
  y: number;
}

export interface CemeteryRoad {
  id: string;
  points: CemeteryRoadPoint[];
  style: 'marked' | 'edge';
  width: number;
  surfaceOpacity?: number;
}

export const CEMETERY_LANDMARK_TYPES = [
  'parking',
  'gate',
  'chapel',
  'restroom',
  'other',
] as const;

export type CemeteryLandmarkType = typeof CEMETERY_LANDMARK_TYPES[number];

export const CEMETERY_LANDMARK_TYPE_LABELS: Record<CemeteryLandmarkType, string> = {
  parking: 'Parking',
  gate: 'Gate',
  chapel: 'Chapel',
  restroom: 'Restroom',
  other: 'Other location',
};

export interface CemeteryLandmark {
  id: string;
  type: CemeteryLandmarkType;
  name: string;
  x: number;
  y: number;
}

export interface CemeterySection {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  gridLabels?: string[] | Record<string, string>;
}

export const CEMETERY_SECTION_GRID_ROWS = 4;
export const CEMETERY_SECTION_GRID_COLUMNS = 4;
export const CEMETERY_SECTION_GRID_CELL_WIDTH = 35;
export const CEMETERY_SECTION_GRID_CELL_HEIGHT = 55;
export const CEMETERY_SECTION_GRID_CELL_MIN_SIZE = 35;
export const CEMETERY_SECTION_GRID_CELL_MAX_SIZE = 120;

export function getDefaultSectionGridLabels(
  _sectionIndex: number,
  columnCount = CEMETERY_SECTION_GRID_COLUMNS,
  rowCount = CEMETERY_SECTION_GRID_ROWS,
): string[] {
  return Array.from({ length: columnCount * rowCount }, () => '');
}

export function getLegacyDefaultSectionGridLabels(
  sectionIndex: number,
  columnCount = CEMETERY_SECTION_GRID_COLUMNS,
  rowCount = CEMETERY_SECTION_GRID_ROWS,
): string[] {
  let sectionNumber = Math.max(0, Math.floor(sectionIndex)) + 1;
  let prefix = '';
  while (sectionNumber > 0) {
    const letterIndex = (sectionNumber - 1) % 26;
    prefix = String.fromCharCode(65 + letterIndex) + prefix;
    sectionNumber = Math.floor((sectionNumber - 1) / 26);
  }

  return Array.from(
    { length: columnCount * rowCount },
    (_, index) => `${prefix}${index + 1}`,
  );
}

export function getCemeterySectionGridCellLabel(
  section: CemeterySection,
  sectionIndex: number,
  row: number,
  column: number,
  columnCount: number,
  rowCount: number,
): string {
  const defaultLabel = getDefaultSectionGridLabels(
    sectionIndex,
    columnCount,
    rowCount,
  )[row * columnCount + column] ?? '';

  if (Array.isArray(section.gridLabels)) {
    const legacyIndex = row * CEMETERY_SECTION_GRID_COLUMNS + column;
    if (
      row >= CEMETERY_SECTION_GRID_ROWS ||
      column >= CEMETERY_SECTION_GRID_COLUMNS
    ) return defaultLabel;
    const legacyLabel = section.gridLabels[legacyIndex];
    const legacyDefault = getLegacyDefaultSectionGridLabels(sectionIndex)[legacyIndex];
    return legacyLabel && legacyLabel !== legacyDefault ? legacyLabel : '';
  }

  return section.gridLabels?.[`${row}:${column}`] ?? defaultLabel;
}

export function normalizeLegacyCemeteryLandmarks(value: unknown): unknown {
  if (!Array.isArray(value)) return value;

  return value.map(mapValue => {
    if (!mapValue || typeof mapValue !== 'object') return mapValue;
    const map = mapValue as Record<string, unknown>;
    if (!Array.isArray(map.landmarks)) return mapValue;

    let changed = false;
    const landmarks = map.landmarks.map(landmarkValue => {
      if (!landmarkValue || typeof landmarkValue !== 'object') return landmarkValue;
      const landmark = landmarkValue as Record<string, unknown>;
      if (landmark.type !== 'entrance') return landmarkValue;

      changed = true;
      const defaultEntranceName =
        typeof landmark.name === 'string'
          ? /^entrance (\d+)$/i.exec(landmark.name)
          : null;
      return {
        ...landmark,
        type: 'gate',
        ...(defaultEntranceName ? { name: `Gate ${defaultEntranceName[1]}` } : {}),
      };
    });

    return changed ? { ...map, landmarks } : mapValue;
  });
}

export function getDefaultCemeteryRoads(): CemeteryRoad[] {
  const yScale = 844 / 768;
  const routes = [
    [[214, 184], [765, 184]],
    [[305, 264], [765, 264]],
    [[299, 469], [710, 469]],
    [[299, 537], [710, 537]],
    [[293, 452], [293, 604]],
    [[764, 145], [764, 721]],
    [[150, 604], [764, 604]],
    [[788, 445], [850, 445]],
    [[273, 672], [273, 722]],
    [[150, 738], [850, 738]],
  ] as const;

  return routes.map((route, index) => ({
    id: `default-road-${index + 1}`,
    points: route.map(([x, y]) => ({ x, y: y * yScale })),
    style: index === routes.length - 1 ? 'edge' : 'marked',
    width: index === routes.length - 1 ? 9 : 13,
  }));
}

export interface CemeteryMap {
  id: string;
  name: string;
  publicationStatus?: 'published' | 'creating';
  plots: GravePlot[];
  roads?: CemeteryRoad[];
  landmarks?: CemeteryLandmark[];
  sections?: CemeterySection[];
  sectionGridCellWidth?: number;
  sectionGridCellHeight?: number;
  ground?: {
    width: number;
    height: number;
  };
}

export interface PublicGravePlot {
  id: string;
  label: string;
  status: GravePlotStatus;
  layerCount?: number;
  layerStatuses?: GravePlotStatus[];
  position?: GravePlotPosition;
  referenceBlue?: boolean;
  people: PublicGravePerson[];
}

export interface PublicGravePerson {
  id: string;
  name: string;
  birthDate: string;
  deathDate: string;
  photoDataUrl: string;
  memorialText?: string;
  layerIndex?: number;
}

interface GraveLayerData {
  layerCount?: number;
  layerStatuses?: GravePlotStatus[];
  status: GravePlotStatus;
  people?: Array<{ layerIndex?: number }>;
}

export function getGraveLayerCount(plot: GraveLayerData): number {
  const highestAssignedLayer = (plot.people ?? []).reduce(
    (highest, person, index) => Math.max(highest, person.layerIndex ?? index),
    0,
  );
  return Math.max(
    1,
    plot.layerCount ?? 1,
    plot.layerStatuses?.length ?? 0,
    highestAssignedLayer + 1,
  );
}

export function getGraveLayerPerson<T extends { layerIndex?: number }>(
  plot: { people?: T[] },
  layerIndex: number,
): T | undefined {
  return plot.people?.find((person, index) => (person.layerIndex ?? index) === layerIndex);
}

export function getGraveLayerStatus(plot: GraveLayerData, layerIndex: number): GravePlotStatus {
  if (getGraveLayerPerson(plot, layerIndex)) return 'occupied';
  return plot.layerStatuses?.[layerIndex] ??
    (layerIndex === 0 && plot.status !== 'occupied' ? plot.status : 'available');
}

export function getGraveLayerLabel(label: string, layerIndex: number): string {
  return `${label}${layerIndex > 0 ? `.${layerIndex}` : ''}`;
}

export interface PublicCemeteryMap {
  id: string;
  name: string;
  publicationStatus?: 'published' | 'creating';
  occupiedPlotCount?: number;
  plots: PublicGravePlot[];
  roads: CemeteryRoad[];
  landmarks?: CemeteryLandmark[];
  sections?: CemeterySection[];
  sectionGridCellWidth?: number;
  sectionGridCellHeight?: number;
  ground?: CemeteryMap['ground'];
}

function isValidGridCellSize(value: unknown): boolean {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= CEMETERY_SECTION_GRID_CELL_MIN_SIZE &&
    value <= CEMETERY_SECTION_GRID_CELL_MAX_SIZE
  );
}

function isGravePerson(value: unknown): value is GravePerson {
  if (!value || typeof value !== 'object') return false;
  const person = value as Record<string, unknown>;
  return (
    typeof person.id === 'string' &&
    typeof person.name === 'string' &&
    typeof person.birthDate === 'string' &&
    typeof person.deathDate === 'string' &&
    typeof person.photoDataUrl === 'string' &&
    (person.layerIndex === undefined ||
      (Number.isInteger(person.layerIndex) && (person.layerIndex as number) >= 0 && (person.layerIndex as number) < 100)) &&
    (person.memorialText === undefined ||
      (typeof person.memorialText === 'string' && person.memorialText.length <= 240)) &&
    (person.photoDataUrl === '' ||
      /^data:image\/[a-zA-Z0-9.+-]+;base64,/.test(person.photoDataUrl))
  );
}

function hasUniqueGravePersonLayers(people: GravePerson[]): boolean {
  const layerIndexes = new Set<number>();
  return people.every((person, index) => {
    const layerIndex = person.layerIndex ?? index;
    if (layerIndexes.has(layerIndex)) return false;
    layerIndexes.add(layerIndex);
    return true;
  });
}

function isGravePlotPosition(value: unknown): value is GravePlotPosition {
  if (!value || typeof value !== 'object') return false;
  const position = value as Record<string, unknown>;
  return (
    typeof position.x === 'number' &&
    Number.isFinite(position.x) &&
    typeof position.y === 'number' &&
    Number.isFinite(position.y) &&
    typeof position.width === 'number' &&
    Number.isFinite(position.width) &&
    position.width > 0 &&
    typeof position.height === 'number' &&
    Number.isFinite(position.height) &&
    position.height > 0 &&
    (position.rotation === undefined ||
      (typeof position.rotation === 'number' && Number.isFinite(position.rotation))) &&
    (position.thickness === undefined ||
      (typeof position.thickness === 'number' && Number.isFinite(position.thickness) && position.thickness >= 0.1 && position.thickness <= 10)) &&
    (position.layer === undefined ||
      (typeof position.layer === 'number' && Number.isFinite(position.layer) && position.layer >= 1 && position.layer <= 10)) &&
    (position.elevation === undefined ||
      (typeof position.elevation === 'number' && Number.isFinite(position.elevation) && position.elevation >= 0)) &&
    position.x >= 0 &&
    position.y >= 0 &&
    position.x + position.width <= 4000 &&
    position.y + position.height <= 4000
  );
}

function isCemeteryRoad(value: unknown): value is CemeteryRoad {
  if (!value || typeof value !== 'object') return false;
  const road = value as Record<string, unknown>;
  return (
    typeof road.id === 'string' &&
    road.id.length > 0 &&
    road.id.length <= 120 &&
    (road.style === 'marked' || road.style === 'edge') &&
    typeof road.width === 'number' &&
    Number.isFinite(road.width) &&
    road.width >= 4 &&
    road.width <= 60 &&
    (road.surfaceOpacity === undefined ||
      (typeof road.surfaceOpacity === 'number' &&
        Number.isFinite(road.surfaceOpacity) &&
        road.surfaceOpacity >= 0 &&
        road.surfaceOpacity <= 1)) &&
    Array.isArray(road.points) &&
    road.points.length >= 2 &&
    road.points.length <= 100 &&
    road.points.every(point => {
      if (!point || typeof point !== 'object') return false;
      const coordinates = point as Record<string, unknown>;
      return (
        typeof coordinates.x === 'number' &&
        Number.isFinite(coordinates.x) &&
        coordinates.x >= 0 &&
        coordinates.x <= 4000 &&
        typeof coordinates.y === 'number' &&
        Number.isFinite(coordinates.y) &&
        coordinates.y >= 0 &&
        coordinates.y <= 4000
      );
    })
  );
}

function isCemeteryLandmark(value: unknown): value is CemeteryLandmark {
  if (!value || typeof value !== 'object') return false;
  const landmark = value as Record<string, unknown>;
  return (
    typeof landmark.id === 'string' &&
    landmark.id.length > 0 &&
    landmark.id.length <= 120 &&
    typeof landmark.type === 'string' &&
    (CEMETERY_LANDMARK_TYPES as readonly string[]).includes(landmark.type) &&
    typeof landmark.name === 'string' &&
    landmark.name.trim().length > 0 &&
    landmark.name.length <= 120 &&
    typeof landmark.x === 'number' &&
    Number.isFinite(landmark.x) &&
    landmark.x >= 0 &&
    landmark.x <= 4000 &&
    typeof landmark.y === 'number' &&
    Number.isFinite(landmark.y) &&
    landmark.y >= 0 &&
    landmark.y <= 4000
  );
}

function isCemeterySection(value: unknown): value is CemeterySection {
  if (!value || typeof value !== 'object') return false;
  const section = value as Record<string, unknown>;
  const isValidGridLabels = (labels: unknown): boolean => {
    const isLabel = (label: unknown) =>
      typeof label === 'string' && label.trim().length > 0 && label.length <= 40;
    if (Array.isArray(labels)) {
      return labels.length === CEMETERY_SECTION_GRID_ROWS * CEMETERY_SECTION_GRID_COLUMNS &&
        labels.every(isLabel);
    }
    if (!labels || typeof labels !== 'object') return false;
    const entries = Object.entries(labels);
    return entries.length <= 14400 && entries.every(([key, label]) => {
      const coordinates = /^(\d{1,3}):(\d{1,3})$/.exec(key);
      return Boolean(
        coordinates &&
        Number(coordinates[1]) < 120 &&
        Number(coordinates[2]) < 120 &&
        isLabel(label),
      );
    });
  };
  return (
    typeof section.id === 'string' &&
    section.id.length > 0 &&
    section.id.length <= 120 &&
    typeof section.name === 'string' &&
    section.name.trim().length > 0 &&
    section.name.length <= 80 &&
    typeof section.x === 'number' &&
    Number.isFinite(section.x) &&
    section.x >= 0 &&
    section.x <= 4000 &&
    typeof section.y === 'number' &&
    Number.isFinite(section.y) &&
    section.y >= 0 &&
    section.y <= 4000 &&
    typeof section.width === 'number' &&
    Number.isFinite(section.width) &&
    section.width >= 40 &&
    section.width <= 4000 &&
    typeof section.height === 'number' &&
    Number.isFinite(section.height) &&
    section.height >= 40 &&
    section.height <= 4000 &&
    (section.gridLabels === undefined ||
      isValidGridLabels(section.gridLabels))
  );
}

export function isCemeteryMaps(value: unknown): value is CemeteryMap[] {
  return (
    Array.isArray(value) &&
    value.every(
      map =>
        map &&
        typeof map.id === 'string' &&
        typeof map.name === 'string' &&
        (map.publicationStatus === undefined ||
          map.publicationStatus === 'published' ||
          map.publicationStatus === 'creating') &&
        (map.ground === undefined ||
          (typeof map.ground === 'object' &&
            map.ground !== null &&
            typeof map.ground.width === 'number' &&
            Number.isFinite(map.ground.width) &&
            map.ground.width >= 914 &&
            map.ground.width <= 4000 &&
            typeof map.ground.height === 'number' &&
            Number.isFinite(map.ground.height) &&
            map.ground.height >= 844 &&
            map.ground.height <= 4000)) &&
        (map.roads === undefined ||
          (Array.isArray(map.roads) &&
            map.roads.length <= 200 &&
            map.roads.every(isCemeteryRoad))) &&
        (map.landmarks === undefined ||
          (Array.isArray(map.landmarks) &&
            map.landmarks.length <= 500 &&
            map.landmarks.every(isCemeteryLandmark))) &&
        (map.sections === undefined ||
          (Array.isArray(map.sections) &&
            map.sections.length <= 100 &&
            map.sections.every(isCemeterySection))) &&
        (map.sectionGridCellWidth === undefined ||
          isValidGridCellSize(map.sectionGridCellWidth)) &&
        (map.sectionGridCellHeight === undefined ||
          isValidGridCellSize(map.sectionGridCellHeight)) &&
        Array.isArray(map.plots) &&
        map.plots.every(
          (plot: Omit<GravePlot, 'people'> & { people?: unknown }) =>
            plot &&
            typeof plot.id === 'string' &&
            typeof plot.label === 'string' &&
            typeof plot.name === 'string' &&
            (plot.restingCount === null ||
              (Number.isInteger(plot.restingCount) && plot.restingCount >= 1)) &&
            (plot.layerCount === undefined ||
              (Number.isInteger(plot.layerCount) && plot.layerCount >= 1 && plot.layerCount <= 100)) &&
            (plot.layerStatuses === undefined ||
              (Array.isArray(plot.layerStatuses) &&
                plot.layerStatuses.length <= 100 &&
                plot.layerStatuses.every(status =>
                  status === 'available' ||
                  status === 'occupied' ||
                  status === 'reserved' ||
                  status === 'maintenance',
                ))) &&
            (plot.status === undefined ||
              plot.status === 'available' ||
              plot.status === 'occupied' ||
              plot.status === 'reserved' ||
              plot.status === 'maintenance') &&
            (plot.position === undefined || isGravePlotPosition(plot.position)) &&
            (plot.referenceBlue === undefined || typeof plot.referenceBlue === 'boolean') &&
            (plot.people === undefined ||
              (Array.isArray(plot.people) &&
                plot.people.every(isGravePerson) &&
                hasUniqueGravePersonLayers(plot.people))),
        ),
    )
  );
}

export function isPublicCemeteryMaps(value: unknown): value is PublicCemeteryMap[] {
  return (
    Array.isArray(value) &&
    value.length <= 100 &&
    value.every(
      map =>
        map &&
        typeof map.id === 'string' &&
        map.id.length > 0 &&
        map.id.length <= 120 &&
        typeof map.name === 'string' &&
        map.name.length > 0 &&
        map.name.length <= 120 &&
        (map.publicationStatus === undefined ||
          map.publicationStatus === 'published' ||
          map.publicationStatus === 'creating') &&
        (map.occupiedPlotCount === undefined ||
          (Number.isInteger(map.occupiedPlotCount) &&
            map.occupiedPlotCount >= 0 &&
            Array.isArray(map.plots) &&
            map.occupiedPlotCount <= map.plots.length)) &&
        (map.ground === undefined ||
          (typeof map.ground === 'object' &&
            map.ground !== null &&
            typeof map.ground.width === 'number' &&
            Number.isFinite(map.ground.width) &&
            map.ground.width >= 914 &&
            map.ground.width <= 4000 &&
            typeof map.ground.height === 'number' &&
            Number.isFinite(map.ground.height) &&
            map.ground.height >= 844 &&
            map.ground.height <= 4000)) &&
        Array.isArray(map.roads) &&
        map.roads.length <= 200 &&
        map.roads.every(isCemeteryRoad) &&
        (map.landmarks === undefined ||
          (Array.isArray(map.landmarks) &&
            map.landmarks.length <= 500 &&
            map.landmarks.every(isCemeteryLandmark))) &&
        (map.sections === undefined ||
          (Array.isArray(map.sections) &&
            map.sections.length <= 100 &&
            map.sections.every(isCemeterySection))) &&
        (map.sectionGridCellWidth === undefined ||
          isValidGridCellSize(map.sectionGridCellWidth)) &&
        (map.sectionGridCellHeight === undefined ||
          isValidGridCellSize(map.sectionGridCellHeight)) &&
        Array.isArray(map.plots) &&
        map.plots.length <= 10000 &&
        map.plots.every(
          (plot: PublicGravePlot) =>
            plot &&
            typeof plot.id === 'string' &&
            plot.id.length > 0 &&
            plot.id.length <= 120 &&
            typeof plot.label === 'string' &&
            plot.label.length <= 120 &&
            (plot.status === 'available' ||
              plot.status === 'occupied' ||
              plot.status === 'reserved' ||
              plot.status === 'maintenance') &&
            (plot.layerCount === undefined ||
              (Number.isInteger(plot.layerCount) && plot.layerCount >= 1 && plot.layerCount <= 100)) &&
            (plot.layerStatuses === undefined ||
              (Array.isArray(plot.layerStatuses) &&
                plot.layerStatuses.length <= 100 &&
                plot.layerStatuses.every(status =>
                  status === 'available' ||
                  status === 'occupied' ||
                  status === 'reserved' ||
                  status === 'maintenance',
                ))) &&
            (plot.position === undefined || isGravePlotPosition(plot.position)) &&
            (plot.referenceBlue === undefined || typeof plot.referenceBlue === 'boolean') &&
            Array.isArray(plot.people) &&
            plot.people.length <= 100 &&
            plot.people.every(
              person =>
                person &&
                typeof person.id === 'string' &&
                person.id.length > 0 &&
                person.id.length <= 120 &&
                typeof person.name === 'string' &&
                person.name.length <= 160 &&
                typeof person.birthDate === 'string' &&
                person.birthDate.length <= 32 &&
                (person.layerIndex === undefined ||
                  (Number.isInteger(person.layerIndex) && person.layerIndex >= 0 && person.layerIndex < 100)) &&
                typeof person.deathDate === 'string' &&
                person.deathDate.length <= 32 &&
                typeof person.photoDataUrl === 'string' &&
                person.photoDataUrl.length <= 1_400_000 &&
                (person.photoDataUrl === '' ||
                  /^data:image\/[a-zA-Z0-9.+-]+;base64,/.test(person.photoDataUrl)) &&
                (person.memorialText === undefined ||
                  (typeof person.memorialText === 'string' && person.memorialText.length <= 240)),
            ) &&
            hasUniqueGravePersonLayers(plot.people),
        ),
    )
  );
}

export function isCemeteryMapPayload(value: unknown): value is CemeteryMap[] {
  return (
    isCemeteryMaps(value) &&
    value.length <= 100 &&
    value.every(
      map =>
        map.id.length > 0 &&
        map.id.length <= 120 &&
        map.name.length > 0 &&
        map.name.length <= 120 &&
        Array.isArray(map.roads) &&
        map.roads.length <= 200 &&
        map.roads.every(road => isCemeteryRoad(road) && road.id.length <= 120) &&
        map.plots.length <= 10000 &&
        map.plots.every(
          plot =>
            plot.id.length > 0 &&
            plot.id.length <= 120 &&
            plot.label.length <= 120 &&
            (plot.status === 'available' ||
              plot.status === 'occupied' ||
              plot.status === 'reserved' ||
              plot.status === 'maintenance') &&
            isGravePlotPosition(plot.position) &&
            Array.isArray(plot.people) &&
            plot.people.length <= 100 &&
            plot.people.every(
              person =>
                person.id.length > 0 &&
                person.id.length <= 120 &&
                person.name.length <= 160 &&
                person.birthDate.length <= 32 &&
                person.deathDate.length <= 32 &&
                person.photoDataUrl.length <= 1_400_000,
            ),
        ),
    )
  );
}