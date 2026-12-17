import { PrismaClient } from './generated/prisma-client';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  prismaRetryAttached?: boolean;
};

const TRANSIENT_PRISMA_CODES = new Set(['P1001', 'P1002', 'P1017', 'P2024']);

function isTransientConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  if (code && TRANSIENT_PRISMA_CODES.has(code)) return true;
  const msg = String((err as { message?: string }).message || '');
  return (
    msg.includes("Can't reach database server") ||
    msg.includes('Server has closed the connection') ||
    msg.includes('Timed out fetching a new connection') ||
    msg.includes('Connection reset')
  );
}

/**
 * Tunes Supabase PgBouncer connection pooling so parallel queries inside
 * `Promise.all` do not serialize behind `connection_limit=1`, while staying
 * gentle on Supabase pooler limits and resilient to transient network latency.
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

    if (desiredLimit > 0 && (currentLimit <= 1 || currentLimit > 8 || overrideLimit > 0)) {
      parsed.searchParams.set('connection_limit', String(desiredLimit));
    }
    const currentPoolTimeout = Number(parsed.searchParams.get('pool_timeout') || '0');
    if (currentPoolTimeout < 30) {
      parsed.searchParams.set('pool_timeout', '30');
    }
    const currentConnectTimeout = Number(parsed.searchParams.get('connect_timeout') || '0');
    if (currentConnectTimeout < 30) {
      parsed.searchParams.set('connect_timeout', '30');
    }
    return parsed.toString();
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

if (!globalForPrisma.prismaRetryAttached) {
  prisma.$use(async (params, next) => {
    const maxRetries = 2;
    let attempt = 0;
    while (true) {
      try {
        return await next(params);
      } catch (err) {
        if (attempt >= maxRetries || !isTransientConnectionError(err)) {
          throw err;
        }
        attempt++;
        const delayMs = attempt === 1 ? 350 : 900;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  });
  globalForPrisma.prismaRetryAttached = true;
}

globalForPrisma.prisma = prisma;
