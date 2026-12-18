import { NextResponse } from 'next/server';
import { Prisma } from '../../../../lib/generated/prisma-client';
import { requireAdmin } from '../../../../lib/auth';
import {
  isCemeteryMapPayload,
  isCemeteryMaps,
  getDefaultCemeteryRoads,
  normalizeLegacyCemeteryLandmarks,
  type CemeteryMap,
} from '../../../../lib/cemetery-map';
import { prisma } from '../../../../lib/prisma';
import { invalidateServerCache } from '../../../../lib/server-cache';

const CEMETERY_KEY = 'grave-mapping';
const MAX_HISTORY_ITEMS = 30;

function getNextUpdatedAt(current: Date): Date {
  return new Date(Math.max(Date.now(), current.getTime() + 1));
}

function isSaveRequest(
  value: unknown,
): value is { maps: unknown; expectedUpdatedAt: string | null } {
  if (!value || typeof value !== 'object') return false;
  const request = value as Record<string, unknown>;
  return (
    'maps' in request &&
    (request.expectedUpdatedAt === null ||
      typeof request.expectedUpdatedAt === 'string')
  );
}

function isRestoreRequest(
  value: unknown,
): value is { revisionId: string; expectedUpdatedAt: string } {
  if (!value || typeof value !== 'object') return false;
  const request = value as Record<string, unknown>;
  return (
    typeof request.revisionId === 'string' &&
    request.revisionId.length > 0 &&
    request.revisionId.length <= 120 &&
    typeof request.expectedUpdatedAt === 'string' &&
    Number.isFinite(Date.parse(request.expectedUpdatedAt))
  );
}

function toMapSnapshot(maps: CemeteryMap[]): Prisma.InputJsonValue {
  const mapsSnapshot: Prisma.InputJsonArray = maps.map(
    (map): Prisma.InputJsonValue => ({
      id: map.id,
      name: map.name,
      publicationStatus: map.publicationStatus ?? 'published',
      ...(map.ground
        ? { ground: { width: map.ground.width, height: map.ground.height } }
        : {}),
      roads: (map.roads ?? []).map(road => ({
        id: road.id,
        points: road.points.map(point => ({ x: point.x, y: point.y })),
        style: road.style,
        width: road.width,
        ...(road.surfaceOpacity === undefined ? {} : { surfaceOpacity: road.surfaceOpacity }),
      })),
      landmarks: (map.landmarks ?? []).map(landmark => ({
        id: landmark.id,
        type: landmark.type,
        name: landmark.name,
        x: landmark.x,
        y: landmark.y,
      })),
      sections: (map.sections ?? []).map(section => ({
        id: section.id,
        name: section.name,
        x: section.x,
        y: section.y,
        width: section.width,
        height: section.height,
        ...(section.gridLabels === undefined ? {} : { gridLabels: section.gridLabels }),
      })),
      ...(map.sectionGridCellWidth === undefined
        ? {}
        : { sectionGridCellWidth: map.sectionGridCellWidth }),
      ...(map.sectionGridCellHeight === undefined
        ? {}
        : { sectionGridCellHeight: map.sectionGridCellHeight }),
      plots: map.plots.map(
        (plot): Prisma.InputJsonValue => ({
        id: plot.id,
        label: plot.label,
        name: plot.name,
        restingCount: plot.restingCount,
        ...(plot.layerCount === undefined ? {} : { layerCount: plot.layerCount }),
        ...(plot.layerStatuses === undefined ? {} : { layerStatuses: plot.layerStatuses }),
        status: plot.status,
        referenceBlue: plot.referenceBlue ?? false,
        ...(plot.position
          ? {
              position: {
                x: plot.position.x,
                y: plot.position.y,
                width: plot.position.width,
                height: plot.position.height,
                ...(plot.position.rotation === undefined
                  ? {}
                  : { rotation: plot.position.rotation }),
              },
            }
          : {}),
        people: plot.people.map(
          (person): Prisma.InputJsonValue => ({
            id: person.id,
            name: person.name,
            birthDate: person.birthDate,
            deathDate: person.deathDate,
            photoDataUrl: person.photoDataUrl,
            memorialText: person.memorialText ?? '',
            ...(person.layerIndex === undefined ? {} : { layerIndex: person.layerIndex }),
          }),
        ),
      }),
    ),
    }),
  );
  return mapsSnapshot;
}

function normalizeRevisionMaps(maps: CemeteryMap[]): CemeteryMap[] {
  return maps.map(map => ({
    ...map,
    roads: map.roads ?? getDefaultCemeteryRoads(),
    plots: map.plots.map(plot => ({
      ...plot,
      status: plot.people.length
        ? 'occupied'
        : plot.status === 'reserved' || plot.status === 'maintenance'
          ? plot.status
          : 'available',
    })),
  }));
}

function unauthorizedResponse(error: unknown) {
  if (error instanceof Error && error.message.includes('Unauthorized')) {
    return NextResponse.json(
      { success: false, error: 'Administrator authentication required.' },
      { status: 401 },
    );
  }
  return null;
}

async function trimRevisionHistory(client: Prisma.TransactionClient | typeof prisma) {
  const staleRevisions = await client.cemeteryMapRevision.findMany({
    where: { cemetery: CEMETERY_KEY },
    orderBy: { createdAt: 'desc' },
    skip: MAX_HISTORY_ITEMS,
    select: { id: true },
  });
  if (staleRevisions.length) {
    await client.cemeteryMapRevision.deleteMany({
      where: { id: { in: staleRevisions.map(revision => revision.id) } },
    });
  }
}

export async function GET() {
  try {
    await requireAdmin();
    const [state, revisions] = await Promise.all([
      prisma.cemeteryMapState.findUnique({
        where: { cemetery: CEMETERY_KEY },
        select: { draftData: true, updatedAt: true },
      }),
      prisma.cemeteryMapRevision.findMany({
        where: { cemetery: CEMETERY_KEY },
        orderBy: { createdAt: 'desc' },
        take: MAX_HISTORY_ITEMS,
        select: { id: true, changedBy: true, createdAt: true },
      }),
    ]);
    const adminIds = [...new Set(revisions.map(revision => revision.changedBy))];
    const admins = adminIds.length
      ? await prisma.admin.findMany({
          where: { id: { in: adminIds } },
          select: { id: true, name: true, email: true },
        })
      : [];
    const adminById = new Map(admins.map(admin => [admin.id, admin]));
    const maps = normalizeLegacyCemeteryLandmarks(state?.draftData ?? null);

    return NextResponse.json({
      success: true,
      maps,
      updatedAt: state?.updatedAt.toISOString() ?? null,
      history: revisions.map(revision => ({
        id: revision.id,
        changedAt: revision.createdAt.toISOString(),
        changedBy:
          adminById.get(revision.changedBy)?.name ||
          adminById.get(revision.changedBy)?.email ||
          'Administrator',
      })),
    });
  } catch (error) {
    const response = unauthorizedResponse(error);
    if (response) return response;
    console.error('API Error loading shared cemetery maps:', error);
    return NextResponse.json(
      { success: false, error: 'Could not load shared cemetery maps.' },
      { status: 500 },
    );
  }
}

export async function PUT(request: Request) {
  let session;
  try {
    session = await requireAdmin();
  } catch (error) {
    const response = unauthorizedResponse(error);
    if (response) return response;
    console.error('API Error authenticating shared cemetery map update:', error);
    return NextResponse.json(
      { success: false, error: 'Could not authenticate cemetery map update.' },
      { status: 500 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: 'Request body must be valid JSON.' },
      { status: 400 },
    );
  }

  if (isRestoreRequest(body)) {
    try {
      const result = await prisma.$transaction(
        async transaction => {
          const current = await transaction.cemeteryMapState.findUnique({
            where: { cemetery: CEMETERY_KEY },
            select: { id: true, updatedAt: true },
          });
          if (
            !current ||
            current.updatedAt.getTime() !== Date.parse(body.expectedUpdatedAt)
          ) {
            return {
              kind: 'conflict' as const,
              updatedAt: current?.updatedAt ?? null,
            };
          }

          const revision = await transaction.cemeteryMapRevision.findFirst({
            where: {
              id: body.revisionId,
              cemetery: CEMETERY_KEY,
              stateId: current.id,
            },
            select: { snapshot: true },
          });
          if (!revision) return { kind: 'not-found' as const };
          const revisionMaps = normalizeLegacyCemeteryLandmarks(revision.snapshot);
          if (!isCemeteryMaps(revisionMaps)) {
            throw new Error('Stored cemetery revision has an invalid format.');
          }

          const snapshot = toMapSnapshot(normalizeRevisionMaps(revisionMaps));
          const nextUpdatedAt = getNextUpdatedAt(current.updatedAt);
          const updated = await transaction.cemeteryMapState.updateMany({
            where: { id: current.id, updatedAt: current.updatedAt },
            data: {
              draftData: snapshot,
              updatedBy: session.adminId,
              updatedAt: nextUpdatedAt,
            },
          });
          if (updated.count !== 1) {
            const latest = await transaction.cemeteryMapState.findUnique({
              where: { cemetery: CEMETERY_KEY },
              select: { updatedAt: true },
            });
            return {
              kind: 'conflict' as const,
              updatedAt: latest?.updatedAt ?? null,
            };
          }

          return {
            kind: 'saved' as const,
            stateId: current.id,
            updatedAt: nextUpdatedAt,
            snapshot,
          };
        },
        { maxWait: 10_000, timeout: 25_000 },
      );

      if (result.kind === 'conflict') {
        return NextResponse.json(
          {
            success: false,
            error: 'Shared maps changed in another session. Reload the latest data before restoring.',
            updatedAt: result.updatedAt?.toISOString() ?? null,
          },
          { status: 409 },
        );
      }
      if (result.kind === 'not-found') {
        return NextResponse.json(
          { success: false, error: 'That map revision is no longer available.' },
          { status: 404 },
        );
      }
      try {
        await prisma.cemeteryMapRevision.create({
          data: {
            cemetery: CEMETERY_KEY,
            stateId: result.stateId,
            snapshot: result.snapshot,
            changedBy: session.adminId,
          },
        });
        await trimRevisionHistory(prisma);
      } catch (revErr) {
        console.warn('Non-fatal warning saving restored cemetery revision history:', revErr);
      }
      invalidateServerCache('grave-map', 'overview');
      return NextResponse.json({
        success: true,
        updatedAt: result.updatedAt.toISOString(),
      });
    } catch (error) {
      console.error('API Error restoring shared cemetery maps:', error);
      return NextResponse.json(
        { success: false, error: 'Could not restore the selected cemetery map revision.' },
        { status: 500 },
      );
    }
  }

  if (
    !isSaveRequest(body) ||
    (body.expectedUpdatedAt !== null && !Number.isFinite(Date.parse(body.expectedUpdatedAt)))
  ) {
    return NextResponse.json(
      { success: false, error: 'Cemetery map data has an invalid format.' },
      { status: 400 },
    );
  }

  const maps = normalizeLegacyCemeteryLandmarks(body.maps);
  if (!isCemeteryMapPayload(maps)) {
    return NextResponse.json(
      { success: false, error: 'Cemetery map data has an invalid format.' },
      { status: 400 },
    );
  }

  const snapshot = toMapSnapshot(maps);
  try {
    const result = await prisma.$transaction(
      async transaction => {
        const current = await transaction.cemeteryMapState.findUnique({
          where: { cemetery: CEMETERY_KEY },
          select: { id: true, updatedAt: true },
        });

        if (body.expectedUpdatedAt === null) {
          if (current) return { conflict: true as const, updatedAt: current.updatedAt };
          const state = await transaction.cemeteryMapState.create({
            data: {
              cemetery: CEMETERY_KEY,
              draftData: snapshot,
              updatedBy: session.adminId,
            },
            select: { id: true, updatedAt: true },
          });
          return { conflict: false as const, state };
        }

        if (
          !current ||
          current.updatedAt.getTime() !== Date.parse(body.expectedUpdatedAt)
        ) {
          return { conflict: true as const, updatedAt: current?.updatedAt ?? null };
        }

        const nextUpdatedAt = getNextUpdatedAt(current.updatedAt);
        const updated = await transaction.cemeteryMapState.updateMany({
          where: {
            id: current.id,
            updatedAt: current.updatedAt,
          },
          data: {
            draftData: snapshot,
            updatedBy: session.adminId,
            updatedAt: nextUpdatedAt,
          },
        });
        if (updated.count !== 1) {
          const latest = await transaction.cemeteryMapState.findUnique({
            where: { cemetery: CEMETERY_KEY },
            select: { updatedAt: true },
          });
          return { conflict: true as const, updatedAt: latest?.updatedAt ?? null };
        }

        return {
          conflict: false as const,
          state: { id: current.id, updatedAt: nextUpdatedAt },
        };
      },
      { maxWait: 10_000, timeout: 25_000 },
    );

    if (result.conflict) {
      return NextResponse.json(
        {
          success: false,
          error: 'Shared maps changed in another session. Reload the latest data before saving.',
          updatedAt: result.updatedAt?.toISOString() ?? null,
        },
        { status: 409 },
      );
    }

    if (!result.state) {
      throw new Error('Shared cemetery map update did not return the saved state.');
    }

    // Save revision history outside the main state transaction so large multi-person/photo
    // payloads never cause a 5-second interactive transaction timeout (P2028).
    try {
      await prisma.cemeteryMapRevision.create({
        data: {
          cemetery: CEMETERY_KEY,
          stateId: result.state.id,
          snapshot,
          changedBy: session.adminId,
        },
      });
      await trimRevisionHistory(prisma);
    } catch (revErr) {
      console.warn('Non-fatal warning saving cemetery revision history:', revErr);
    }

    invalidateServerCache('grave-map', 'overview');
    return NextResponse.json({
      success: true,
      updatedAt: result.state.updatedAt.toISOString(),
    });
  } catch (error) {
    if (
      body.expectedUpdatedAt === null &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return NextResponse.json(
        {
          success: false,
          error: 'Shared maps were initialized by another session. Load the latest data.',
          updatedAt: null,
        },
        { status: 409 },
      );
    }
    console.error('API Error saving shared cemetery maps:', error);
    return NextResponse.json(
      { success: false, error: 'Could not save shared cemetery maps.' },
      { status: 500 },
    );
  }
}