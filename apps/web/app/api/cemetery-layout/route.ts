import { NextResponse } from 'next/server';
import {
  getDefaultCemeteryRoads,
  isCemeteryMaps,
  normalizeLegacyCemeteryLandmarks,
  type PublicCemeteryMap,
} from '../../../lib/cemetery-map';
import { prisma } from '../../../lib/prisma';

const CEMETERY_KEY = 'grave-mapping';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const state = await prisma.cemeteryMapState.findUnique({
      where: { cemetery: CEMETERY_KEY },
      select: { draftData: true, updatedAt: true },
    });

    if (!state) {
      return NextResponse.json(
        { success: true, maps: [], updatedAt: null },
        { headers: { 'Cache-Control': 'no-store' } },
      );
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
        status: plot.people?.length
          ? 'occupied'
          : plot.status === 'reserved' || plot.status === 'maintenance'
            ? plot.status
            : 'available',
        layerCount: plot.layerCount,
        position: plot.position,
        referenceBlue: plot.referenceBlue,
        people: map.publicationStatus === 'creating'
          ? []
          : (plot.people ?? []).map(person => ({
              id: person.id,
              name: person.name,
              birthDate: person.birthDate,
              deathDate: person.deathDate,
              photoDataUrl: person.photoDataUrl,
              memorialText: person.memorialText,
            })),
      })),
    }));

    return NextResponse.json({
      success: true,
      maps,
      updatedAt: state.updatedAt.toISOString(),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('API Error loading public cemetery map:', error);
    return NextResponse.json(
      { success: false, error: 'Could not load the cemetery map.' },
      { status: 500 },
    );
  }
}
