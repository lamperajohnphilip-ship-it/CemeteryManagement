import { isPublicCemeteryMaps, type PublicCemeteryMap } from './cemetery-map';

const DATABASE_NAME = 'cemetery-public-map-cache';
const DATABASE_VERSION = 1;
const STORE_NAME = 'map-snapshots';
const CACHE_KEY = 'published-maps';

export interface CachedPublicCemeteryMaps {
  maps: PublicCemeteryMap[];
  updatedAt: string | null;
  cachedAt: string;
}

function isCachedPublicCemeteryMaps(value: unknown): value is CachedPublicCemeteryMaps {
  if (!value || typeof value !== 'object') return false;
  const cached = value as Record<string, unknown>;
  return (
    isPublicCemeteryMaps(cached.maps) &&
    (cached.updatedAt === null || typeof cached.updatedAt === 'string') &&
    typeof cached.cachedAt === 'string' &&
    Number.isFinite(Date.parse(cached.cachedAt))
  );
}

function openCacheDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Offline map storage is unavailable in this browser.'));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('Could not open offline map storage.'));
    };
  });
}

export async function readCachedPublicCemeteryMaps(): Promise<CachedPublicCemeteryMaps | null> {
  const database = await openCacheDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).get(CACHE_KEY);
      let cachedEntry: CachedPublicCemeteryMaps | null = null;
      request.onsuccess = () => {
        if (request.result === undefined) {
          return;
        }
        const result: unknown = request.result;
        if (!isCachedPublicCemeteryMaps(result)) {
          reject(new Error('The saved cemetery map has an unexpected format.'));
          return;
        }
        cachedEntry = result;
      };
      request.onerror = () => {
        reject(request.error ?? new Error('Could not read the saved cemetery map.'));
      };
      transaction.oncomplete = () => resolve(cachedEntry);
      transaction.onerror = () => {
        reject(transaction.error ?? new Error('Could not read the saved cemetery map.'));
      };
      transaction.onabort = () => {
        reject(transaction.error ?? new Error('Reading the saved cemetery map was interrupted.'));
      };
    });
  } finally {
    database.close();
  }
}

export async function writeCachedPublicCemeteryMaps(
  maps: PublicCemeteryMap[],
  updatedAt: string | null,
  cachedAt: string,
): Promise<void> {
  if (!isPublicCemeteryMaps(maps)) {
    throw new Error('Refusing to cache cemetery map data with an unexpected format.');
  }
  if (!Number.isFinite(Date.parse(cachedAt))) {
    throw new Error('Refusing to cache cemetery map data with an invalid timestamp.');
  }

  const database = await openCacheDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put({ maps, updatedAt, cachedAt }, CACHE_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => {
        reject(transaction.error ?? new Error('Could not save the offline cemetery map.'));
      };
      transaction.onabort = () => {
        reject(transaction.error ?? new Error('Saving the offline cemetery map was interrupted.'));
      };
    });
  } finally {
    database.close();
  }
}
