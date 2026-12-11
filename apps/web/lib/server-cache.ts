/**
 * Lightweight, process-scoped server cache with tag-based invalidation
 * and in-flight request coalescing.
 *
 * Eliminates redundant database round-trips across rapid admin navigations
 * while guaranteeing immediate freshness whenever records are mutated.
 */

export type CacheTag =
  | 'overview'
  | 'deceased'
  | 'payments'
  | 'payors'
  | 'inquiries'
  | 'sms'
  | 'notifications'
  | 'settings'
  | 'announcements'
  | 'feedback'
  | 'grave-map';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  tags: CacheTag[];
}

interface GlobalServerCacheStore {
  entries: Map<string, CacheEntry<unknown>>;
  inFlight: Map<string, Promise<unknown>>;
}

const globalForCache = globalThis as unknown as {
  __eternalRestServerCache?: GlobalServerCacheStore;
};

const store: GlobalServerCacheStore =
  globalForCache.__eternalRestServerCache ?? {
    entries: new Map(),
    inFlight: new Map(),
  };

globalForCache.__eternalRestServerCache = store;

/**
 * Returns a cached value if fresh, coalesces concurrent identical fetches,
 * or computes and caches a new value with the specified TTL and tags.
 */
export async function getOrSetServerCache<T>(
  key: string,
  ttlMs: number,
  tags: CacheTag[],
  loader: () => Promise<T>
): Promise<T> {
  const now = Date.now();
  const cached = store.entries.get(key) as CacheEntry<T> | undefined;
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const pending = store.inFlight.get(key) as Promise<T> | undefined;
  if (pending) {
    return pending;
  }

  const promise = loader()
    .then((result) => {
      store.entries.set(key, {
        value: result,
        expiresAt: Date.now() + ttlMs,
        tags,
      });
      return result;
    })
    .finally(() => {
      store.inFlight.delete(key);
    });

  store.inFlight.set(key, promise);
  return promise;
}

/**
 * Immediately invalidates all cached entries matching any of the given tags.
 * Call after any create, update, archive, restore, verify, or delete mutation.
 */
export function invalidateServerCache(...tags: CacheTag[]): void {
  if (tags.length === 0) return;
  const tagSet = new Set(tags);
  for (const [key, entry] of store.entries.entries()) {
    if (entry.tags.some((t) => tagSet.has(t))) {
      store.entries.delete(key);
    }
  }
}

export function clearAllServerCache(): void {
  store.entries.clear();
}
