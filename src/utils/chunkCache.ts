import type { CompressedChunk } from '../canvas/ChunkCodec';

const DB_NAME = 'rplace_chunk_cache_v1';
const STORE_NAME = 'chunks_snapshot';
const SNAPSHOT_KEY = 'latest';

export interface CachedChunksSnapshot {
  rev: number;
  chunks: Record<string, CompressedChunk>;
  savedAt: number;
}

function openCacheDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readCachedChunks(): Promise<CachedChunksSnapshot | null> {
  try {
    const db = await openCacheDb();
    if (!db) return null;
    return await new Promise<CachedChunksSnapshot | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(SNAPSHOT_KEY);
      req.onsuccess = () => {
        const val = req.result as CachedChunksSnapshot | undefined;
        if (val && typeof val.rev === 'number' && val.chunks && typeof val.chunks === 'object') {
          resolve(val);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function writeCachedChunks(rev: number, chunks: Record<string, CompressedChunk>): Promise<void> {
  try {
    const db = await openCacheDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ rev, chunks, savedAt: Date.now() }, SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Silent fallback when IndexedDB is restricted (e.g. private browsing)
  }
}

export async function clearCachedChunks(): Promise<void> {
  try {
    const db = await openCacheDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}
