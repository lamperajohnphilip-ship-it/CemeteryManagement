import { PrismaClient } from './generated/prisma-client';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Tunes Supabase PgBouncer connection pooling so parallel queries inside
 * `Promise.all` do not serialize behind `connection_limit=1`.
 */
function buildOptimizedDatasourceUrl(): string | undefined {
  const raw = process.env.DATABASE_URL;
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    const isPgBouncer =
      parsed.searchParams.get('pgbouncer') === 'true' ||
      parsed.port === '6543' ||
      parsed.hostname.includes('pooler.');
    const currentLimit = Number(parsed.searchParams.get('connection_limit') || '0');
    const overrideLimit = Number(process.env.PRISMA_CONNECTION_LIMIT || '0');
    const desiredLimit = overrideLimit > 0 ? overrideLimit : isPgBouncer ? 5 : currentLimit;

    if (desiredLimit > 0 && (currentLimit === 1 || overrideLimit > 0)) {
      parsed.searchParams.set('connection_limit', String(desiredLimit));
      if (!parsed.searchParams.get('pool_timeout')) {
        parsed.searchParams.set('pool_timeout', '20');
      }
      return parsed.toString();
    }
    return raw;
  } catch {
    return raw;
  }
}

const datasourceUrl = buildOptimizedDatasourceUrl();

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(datasourceUrl ? { datasources: { db: { url: datasourceUrl } } } : {}),
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

globalForPrisma.prisma = prisma;
