import { PrismaClient } from './generated/prisma-client';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  prismaRetryAttached?: boolean;
};

// Only retry genuine dropped/reset connections — never multiply P2024 pool timeouts into 90s retry storms
const TRANSIENT_PRISMA_CODES = new Set(['P1001', 'P1002', 'P1017']);

function isTransientConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  if (code === 'P2024') return false;
  const msg = String((err as { message?: string }).message || '');
  if (msg.includes('ECHECKOUTTIMEOUT') || msg.includes('Timed out fetching a new connection')) {
    return false;
  }
  if (code && TRANSIENT_PRISMA_CODES.has(code)) return true;
  return (
    msg.includes('Server has closed the connection') ||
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
    // Keep client pool compact (3) for Supabase Free Tier PgBouncer so local dev + Vercel
    // never exhaust Supabase's ~15-connection server-side pool (ECHECKOUTTIMEOUT).
    const desiredLimit = overrideLimit > 0 ? overrideLimit : isPgBouncer ? 3 : currentLimit;

    if (desiredLimit > 0 && (currentLimit <= 1 || currentLimit > 5 || overrideLimit > 0)) {
      parsed.searchParams.set('connection_limit', String(desiredLimit));
    }
    const currentPoolTimeout = Number(parsed.searchParams.get('pool_timeout') || '0');
    if (currentPoolTimeout <= 0 || currentPoolTimeout > 20) {
      parsed.searchParams.set('pool_timeout', '15');
    }
    const currentConnectTimeout = Number(parsed.searchParams.get('connect_timeout') || '0');
    if (currentConnectTimeout <= 0 || currentConnectTimeout > 20) {
      parsed.searchParams.set('connect_timeout', '15');
    }
    return parsed.toString();
  } catch {
    return raw;
  }
}

const datasourceUrl = buildOptimizedDatasourceUrl();

// In Next.js dev HMR, discard a stale cached PrismaClient if new schema models were added
const cachedClient = globalForPrisma.prisma;
const hasCurrentModels = Boolean(
  cachedClient &&
    typeof (cachedClient as unknown as Record<string, unknown>).barangay === 'object' &&
    typeof (cachedClient as unknown as Record<string, unknown>).purok === 'object'
);

if (cachedClient && !hasCurrentModels) {
  globalForPrisma.prismaRetryAttached = false;
  void cachedClient.$disconnect().catch(() => {});
}

export const prisma =
  hasCurrentModels && cachedClient
    ? cachedClient
    : new PrismaClient({
        ...(datasourceUrl ? { datasources: { db: { url: datasourceUrl } } } : {}),
        log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
      });

if (!globalForPrisma.prismaRetryAttached) {
  prisma.$use(async (params, next) => {
    const maxRetries = 1;
    let attempt = 0;
    while (true) {
      try {
        return await next(params);
      } catch (err) {
        if (attempt >= maxRetries || !isTransientConnectionError(err)) {
          throw err;
        }
        attempt++;
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    }
  });
  globalForPrisma.prismaRetryAttached = true;
}

globalForPrisma.prisma = prisma;
