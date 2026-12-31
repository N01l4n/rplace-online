/**
 * v47 Persistent IndexedDB Cache for immutable sealed Timelapse segments & ETag-backed nodes.
 * Guarantees 0-byte reloads on sealed Season 1 timelapse segments and HTTP 304 (0 bytes) on /history_public
 * and active segments across browser restarts, drastically cutting Firebase Spark bandwidth.
 */
const DB_NAME = 'rplace_v47_cache';
const STORE_SEGMENTS = 'segments';
const STORE_ETAGS = 'etags';

const memSegments = new Map<string, unknown>();
const memEtags = new Map<string, { etag: string; data: unknown }>();

function openCacheDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SEGMENTS)) {
          db.createObjectStore(STORE_SEGMENTS);
        }
        if (!db.objectStoreNames.contains(STORE_ETAGS)) {
          db.createObjectStore(STORE_ETAGS);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readCachedSegment<T = unknown>(segKey: string): Promise<T | null> {
  if (memSegments.has(segKey)) return memSegments.get(segKey) as T;
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_SEGMENTS, 'readonly');
      const req = tx.objectStore(STORE_SEGMENTS).get(segKey);
      req.onsuccess = () => {
        if (req.result !== undefined) {
          memSegments.set(segKey, req.result);
          resolve(req.result as T);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function writeCachedSegment(segKey: string, data: unknown): Promise<void> {
  memSegments.set(segKey, data);
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_SEGMENTS, 'readwrite');
      tx.objectStore(STORE_SEGMENTS).put(data, segKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function readPersistentEtag(
  key: string
): Promise<{ etag: string; data: unknown } | null> {
  if (memEtags.has(key)) return memEtags.get(key)!;
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_ETAGS, 'readonly');
      const req = tx.objectStore(STORE_ETAGS).get(key);
      req.onsuccess = () => {
        const val = req.result as { etag?: string; data?: unknown } | undefined;
        if (val && typeof val.etag === 'string' && val.data !== undefined) {
          const entry = { etag: val.etag, data: val.data };
          memEtags.set(key, entry);
          resolve(entry);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function writePersistentEtag(key: string, etag: string, data: unknown): Promise<void> {
  const entry = { etag, data };
  memEtags.set(key, entry);
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_ETAGS, 'readwrite');
      tx.objectStore(STORE_ETAGS).put(entry, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
