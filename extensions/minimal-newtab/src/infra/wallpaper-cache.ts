export interface WallpaperCacheRecord {
  blob: Blob;
  localDate: string;
  imageId: string;
  copyright: string;
}

export const WALLPAPER_DB_NAME = 'minimal-newtab';
export const WALLPAPER_DB_VERSION = 1;
export const WALLPAPER_STORE_NAME = 'wallpapers';
export const WALLPAPER_CACHE_KEY = 'daily';

function openWallpaperDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(WALLPAPER_DB_NAME, WALLPAPER_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(WALLPAPER_STORE_NAME)) {
        db.createObjectStore(WALLPAPER_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
    request.onblocked = () => reject(new Error('IndexedDB open blocked'));
  });
}

function isWallpaperRecord(value: unknown): value is WallpaperCacheRecord {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof Blob !== 'undefined' &&
    record.blob instanceof Blob &&
    record.blob.size > 0 &&
    typeof record.localDate === 'string' &&
    typeof record.imageId === 'string' &&
    typeof record.copyright === 'string'
  );
}

/** Read the cached wallpaper inside a single readonly IndexedDB transaction. */
export async function readWallpaperCache(): Promise<WallpaperCacheRecord | null> {
  const db = await openWallpaperDb();
  try {
    return await new Promise<WallpaperCacheRecord | null>((resolve, reject) => {
      const transaction = db.transaction(WALLPAPER_STORE_NAME, 'readonly');
      const request = transaction.objectStore(WALLPAPER_STORE_NAME).get(WALLPAPER_CACHE_KEY);
      request.onsuccess = () => {
        resolve(isWallpaperRecord(request.result) ? request.result : null);
      };
      request.onerror = () => reject(request.error ?? new Error('Failed to read wallpaper cache'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Wallpaper read transaction aborted'));
    });
  } finally {
    db.close();
  }
}

/** Persist the wallpaper cache record in a single readwrite transaction. */
export async function writeWallpaperCache(record: WallpaperCacheRecord): Promise<void> {
  const db = await openWallpaperDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(WALLPAPER_STORE_NAME, 'readwrite');
      transaction.objectStore(WALLPAPER_STORE_NAME).put(
        {
          blob: record.blob,
          localDate: record.localDate,
          imageId: record.imageId,
          copyright: record.copyright,
        },
        WALLPAPER_CACHE_KEY,
      );
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Failed to write wallpaper cache'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Wallpaper write transaction aborted'));
    });
  } finally {
    db.close();
  }
}
