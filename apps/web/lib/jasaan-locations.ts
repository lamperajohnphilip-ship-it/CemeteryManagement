import { prisma } from './prisma';

export const JASAAN_BARANGAY_PUROKS: ReadonlyArray<{
  name: string;
  puroks: readonly string[];
}> = [
  {
    name: 'Aplaya',
    puroks: [
      'Zone 1A',
      'Zone 1B',
      'Zone 2 (Baybay)',
      'Zone 2 (Upper)',
      'Zone 3',
      'Purok 1',
      'Purok 2',
      'Purok 3',
      'Purok 4',
      'Purok 5',
    ],
  },
  {
    name: 'Bobontugan',
    puroks: ['Purok 1', 'Purok 2', 'Purok 3', 'Purok 4', 'Purok 5', 'Purok 6', 'Purok 7'],
  },
  {
    name: 'Corrales',
    puroks: ['Purok 1', 'Purok 2', 'Purok 3', 'Purok 4', 'Purok 5', 'Purok 6'],
  },
  {
    name: 'Danao',
    puroks: ['Purok 1', 'Purok 2', 'Purok 3', 'Purok 4', 'Purok 5', 'Purok 6'],
  },
  {
    name: 'I. S. Cruz',
    puroks: ['Purok 1', 'Purok 2', 'Purok 3', 'Purok 4', 'Purok 5', 'Purok 6'],
  },
  {
    name: 'Jampason',
    puroks: [
      'Purok 1',
      'Purok 2',
      'Purok 3',
      'Purok 4',
      'Purok 5',
      'Purok 6 (Upper Jampason)',
      'Purok 7',
    ],
  },
  {
    name: 'Kimaya',
    puroks: [
      'Purok 1',
      'Purok 2',
      'Purok 3',
      'Purok 4',
      'Purok 5',
      'Purok Hayahag',
      'Purok Kabuhian',
      'Purok Kimama-on',
      'Purok Lusayon',
      'Purok Makugihon',
      'Purok Matinabangon',
      'San Pedro',
    ],
  },
  {
    name: 'Lower Jasaan',
    puroks: [
      'Purok 1',
      'Purok 2',
      'Purok 3',
      'Purok 4',
      'Purok 5',
      'Purok 6',
      'Purok 7',
      'Purok 8',
      'Purok 9',
      'Purok 10',
      'Purok 11 (Baybay)',
    ],
  },
  {
    name: 'Luz Banzon',
    puroks: ['Purok 1', 'Purok 2', 'Purok 3', 'Purok 4', 'Purok 5', 'Purok 6'],
  },
  {
    name: 'Natubo',
    puroks: [
      'Purok 1',
      'Purok 2',
      'Purok 3',
      'Purok 4',
      'Purok 5',
      'Purok 6',
      'Purok 7',
      'Purok 8',
      'Purok 9',
      'Purok 10',
      'Sitio Beverly',
    ],
  },
  {
    name: 'San Antonio',
    puroks: [
      'Purok 1',
      'Purok 2',
      'Purok 3',
      'Purok 4',
      'Purok 5',
      'Purok 6',
      'Purok 7',
      'Purok 8',
      'Purok 9 (Cogon)',
      'Purok 10',
    ],
  },
  {
    name: 'San Isidro',
    puroks: ['Purok 1', 'Purok 2', 'Purok 3', 'Purok 4', 'Purok 5', 'Purok 6'],
  },
  {
    name: 'San Nicolas',
    puroks: ['Purok 1', 'Purok 2', 'Purok 3', 'Purok 4', 'Purok 5', 'Purok Talidhay'],
  },
  {
    name: 'Solana',
    puroks: [
      'Purok 1 (Upper Solana)',
      'Purok 2',
      'Purok 3 (Upper Solana)',
      'Purok 4',
      'Purok 5',
      'Purok 6',
      'Purok 11 (Upper Solana)',
      'Purok Ban-ao',
      'Purok Cabulawan',
      'Purok Malinawon (Lower Solana)',
      'Riverside',
    ],
  },
  {
    name: 'Upper Jasaan',
    puroks: [
      'Purok 1',
      'Purok 2',
      'Purok 3',
      'Purok 4',
      'Purok 5',
      'Purok 6A',
      'Purok 6B',
      'Purok 7',
      'Purok 8',
      'Purok 9 (Del Fuente)',
    ],
  },
];

export const JASAAN_MUNICIPALITY_SUFFIX = 'Jasaan, Misamis Oriental';

export function formatJasaanAddress(purokName?: string | null, barangayName?: string | null): string {
  const parts = [
    purokName?.trim() || '',
    barangayName?.trim() || '',
    JASAAN_MUNICIPALITY_SUFFIX,
  ].filter(Boolean);
  return parts.join(', ');
}

export interface BarangayOption {
  id: number;
  name: string;
  status: string;
}

export interface PurokOption {
  id: number;
  barangayId: number;
  name: string;
  status: string;
}

function naturalComparePurok(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
}

/**
 * Idempotently seeds the 15 official Barangays of Jasaan, Misamis Oriental and their Puroks
 * only when the `barangays` table is empty. Safe across HMR and concurrent requests.
 */
export async function ensureJasaanLocationsSeeded(): Promise<void> {
  const countRows = await prisma.$queryRaw<Array<{ count: bigint | number }>>`
    SELECT COUNT(*)::int AS count FROM "barangays"
  `;
  const existingCount = Number(countRows[0]?.count ?? 0);
  if (existingCount > 0) return;

  for (const item of JASAAN_BARANGAY_PUROKS) {
    const inserted = await prisma.$queryRaw<Array<{ id: number }>>`
      INSERT INTO "barangays" ("name", "status", "createdAt", "updatedAt")
      VALUES (${item.name}, 'active', NOW(), NOW())
      ON CONFLICT ("name") DO UPDATE SET "name" = EXCLUDED."name"
      RETURNING "id"
    `;
    const barangayId = inserted[0]?.id;
    if (!barangayId) continue;

    for (const purokName of item.puroks) {
      await prisma.$executeRaw`
        INSERT INTO "puroks" ("barangayId", "name", "status", "createdAt", "updatedAt")
        VALUES (${barangayId}, ${purokName}, 'active', NOW(), NOW())
        ON CONFLICT ("barangayId", "name") DO NOTHING
      `;
    }
  }
}

export async function listActiveBarangays(): Promise<BarangayOption[]> {
  await ensureJasaanLocationsSeeded();
  const rows = await prisma.$queryRaw<BarangayOption[]>`
    SELECT "id", "name", "status"
    FROM "barangays"
    WHERE "status" = 'active'
    ORDER BY "name" ASC
  `;
  return rows.map((r) => ({ id: Number(r.id), name: r.name, status: r.status }));
}

export async function listActivePuroksByBarangayId(barangayId: number): Promise<PurokOption[]> {
  await ensureJasaanLocationsSeeded();
  const rows = await prisma.$queryRaw<PurokOption[]>`
    SELECT p."id", p."barangayId", p."name", p."status"
    FROM "puroks" p
    INNER JOIN "barangays" b ON b."id" = p."barangayId"
    WHERE p."barangayId" = ${barangayId}
      AND p."status" = 'active'
      AND b."status" = 'active'
  `;
  return rows
    .map((r) => ({
      id: Number(r.id),
      barangayId: Number(r.barangayId),
      name: r.name,
      status: r.status,
    }))
    .sort((a, b) => naturalComparePurok(a.name, b.name));
}

export async function findActiveBarangayAndPurok(
  barangayId: number,
  purokId: number
): Promise<{
  barangay: { id: number; name: string } | null;
  purok: { id: number; barangayId: number; name: string } | null;
}> {
  const [bRows, pRows] = await Promise.all([
    prisma.$queryRaw<Array<{ id: number; name: string }>>`
      SELECT "id", "name" FROM "barangays" WHERE "id" = ${barangayId} AND "status" = 'active' LIMIT 1
    `,
    prisma.$queryRaw<Array<{ id: number; barangayId: number; name: string }>>`
      SELECT "id", "barangayId", "name" FROM "puroks" WHERE "id" = ${purokId} AND "status" = 'active' LIMIT 1
    `,
  ]);
  const b = bRows[0] ? { id: Number(bRows[0].id), name: bRows[0].name } : null;
  const p = pRows[0]
    ? { id: Number(pRows[0].id), barangayId: Number(pRows[0].barangayId), name: pRows[0].name }
    : null;
  return { barangay: b, purok: p };
}

export async function createBarangayRecord(
  cleanName: string
): Promise<{ conflict?: string; barangay?: BarangayOption }> {
  const existing = await prisma.$queryRaw<Array<{ id: number; name: string }>>`
    SELECT "id", "name" FROM "barangays" WHERE LOWER("name") = LOWER(${cleanName}) LIMIT 1
  `;
  if (existing[0]) {
    return { conflict: `Barangay "${existing[0].name}" already exists.` };
  }
  const inserted = await prisma.$queryRaw<BarangayOption[]>`
    INSERT INTO "barangays" ("name", "status", "createdAt", "updatedAt")
    VALUES (${cleanName}, 'active', NOW(), NOW())
    RETURNING "id", "name", "status"
  `;
  const row = inserted[0];
  return row ? { barangay: { id: Number(row.id), name: row.name, status: row.status } } : {};
}

export async function createPurokRecord(
  barangayId: number,
  cleanName: string
): Promise<{ notFound?: string; conflict?: string; purok?: PurokOption }> {
  const bRows = await prisma.$queryRaw<Array<{ id: number; name: string }>>`
    SELECT "id", "name" FROM "barangays" WHERE "id" = ${barangayId} LIMIT 1
  `;
  const barangay = bRows[0];
  if (!barangay) {
    return { notFound: 'Selected Barangay was not found.' };
  }

  const existing = await prisma.$queryRaw<Array<{ id: number; name: string }>>`
    SELECT "id", "name" FROM "puroks"
    WHERE "barangayId" = ${barangayId} AND LOWER("name") = LOWER(${cleanName})
    LIMIT 1
  `;
  if (existing[0]) {
    return { conflict: `"${existing[0].name}" already exists under ${barangay.name}.` };
  }

  const inserted = await prisma.$queryRaw<PurokOption[]>`
    INSERT INTO "puroks" ("barangayId", "name", "status", "createdAt", "updatedAt")
    VALUES (${barangayId}, ${cleanName}, 'active', NOW(), NOW())
    RETURNING "id", "barangayId", "name", "status"
  `;
  const row = inserted[0];
  return row
    ? {
        purok: {
          id: Number(row.id),
          barangayId: Number(row.barangayId),
          name: row.name,
          status: row.status,
        },
      }
    : {};
}
