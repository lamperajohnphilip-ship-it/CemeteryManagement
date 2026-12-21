'use client';

/**
 * Lightweight client-side stale-while-revalidate cache for Admin Portal modules.
 * Allows instant module switching without blank loading flashes while keeping
 * data synchronized with PostgreSQL in the background and on every mutation.
 */

interface ClientCacheEntry<T> {
  data: T;
  updatedAt: number;
}

const cacheMap = new Map<string, ClientCacheEntry<unknown>>();

export function getAdminClientCache<T>(
  key: string,
  maxAgeMs: number = 120_000
): { data: T; isStale: boolean } | null {
  const entry = cacheMap.get(key) as ClientCacheEntry<T> | undefined;
  if (!entry) return null;
  const age = Date.now() - entry.updatedAt;
  return {
    data: entry.data,
    isStale: age > maxAgeMs,
  };
}

export function hasFreshAdminClientCache(
  key: string,
  maxAgeMs: number = 120_000
): boolean {
  const entry = cacheMap.get(key);
  if (!entry) return false;
  return Date.now() - entry.updatedAt <= maxAgeMs;
}

export function setAdminClientCache<T>(key: string, data: T): void {
  cacheMap.set(key, {
    data,
    updatedAt: Date.now(),
  });
}

export function invalidateAdminClientCache(...keys: string[]): void {
  if (keys.length === 0) {
    cacheMap.clear();
    return;
  }
  for (const key of keys) {
    if (key.endsWith('*')) {
      const prefix = key.slice(0, -1);
      for (const existingKey of Array.from(cacheMap.keys())) {
        if (existingKey.startsWith(prefix)) {
          cacheMap.delete(existingKey);
        }
      }
    } else {
      cacheMap.delete(key);
    }
  }
  // Notify the notification bell that admin data changed
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('eternalrest:notifications-refresh'));
  }
}
