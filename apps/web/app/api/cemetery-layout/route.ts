import { NextResponse } from 'next/server';
import {
  getDefaultCemeteryRoads,
  getGraveLayerCount,
  getGraveLayerStatus,
  isCemeteryMaps,
  normalizeLegacyCemeteryLandmarks,
  type PublicCemeteryMap,
} from '../../../lib/cemetery-map';
import { prisma } from '../../../lib/prisma';

const CEMETERY_KEY = 'grave-mapping';
const PUBLIC_RESPONSE_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
};

export const dynamic = 'force-dynamic';

function jsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: PUBLIC_RESPONSE_HEADERS });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: PUBLIC_RESPONSE_HEADERS });
}

export async function GET() {
  try {
    const state = await prisma.cemeteryMapState.findUnique({
      where: { cemetery: CEMETERY_KEY },
      select: { draftData: true, updatedAt: true },
    });

    if (!state) {
      return jsonResponse({ success: true, maps: [], updatedAt: null });
    }

    const mapsData = normalizeLegacyCemeteryLandmarks(state.draftData);
    if (!isCemeteryMaps(mapsData)) {
      throw new Error('Stored cemetery map data has an unexpected format.');
    }

    const maps: PublicCemeteryMap[] = mapsData.map(map => ({
      id: map.id,
      name: map.name,
      publicationStatus: map.publicationStatus ?? 'published',
      occupiedPlotCount: map.plots.filter(plot => (plot.people?.length ?? 0) > 0).length,
      ground: map.ground,
      roads: map.roads ?? getDefaultCemeteryRoads(),
      landmarks: map.landmarks ?? [],
      sections: map.sections ?? [],
      sectionGridCellWidth: map.sectionGridCellWidth,
      sectionGridCellHeight: map.sectionGridCellHeight,
      plots: map.plots.map(plot => ({
        id: plot.id,
        label: plot.label,
        status: getGraveLayerStatus(plot, 0),
        layerCount: getGraveLayerCount(plot),
        layerStatuses: Array.from(
          { length: getGraveLayerCount(plot) },
          (_, layerIndex) => getGraveLayerStatus(plot, layerIndex),
        ),
        position: plot.position,
        referenceBlue: plot.referenceBlue,
        people: map.publicationStatus === 'creating'
          ? []
          : (plot.people ?? []).map((person, index) => ({
              id: person.id,
              name: person.name,
              birthDate: person.birthDate,
              deathDate: person.deathDate,
              photoDataUrl: person.photoDataUrl,
              memorialText: person.memorialText,
              layerIndex: person.layerIndex ?? index,
            })),
      })),
    }));

    return jsonResponse({
      success: true,
      maps,
      updatedAt: state.updatedAt.toISOString(),
    });
  } catch (error) {
    console.error('API Error loading public cemetery map:', error);
    return jsonResponse({ success: false, error: 'Could not load the cemetery map.' }, 500);
  }
}
