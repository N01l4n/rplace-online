import type { CompactTimelapseBatch, PublicTimelapseBatch } from '../canvas/TimelapseCodec';

export interface QueuedTimelapseItem {
  /** Deterministic idempotent key: ensures retries after a network drop never create duplicate batches */
  id: string;
  /** Private Owner-only segment (YYYY-MM) */
  seg: string;
  /** Public opaque segment (e.g. s1_01) with zero timestamps */
  pubSeg: string;
  privateBatch: CompactTimelapseBatch;
  publicBatch: PublicTimelapseBatch;
  createdAt: number;
  attempts: number;
}

const DB_NAME = 'rplace_tl_outbox_v1';
const STORE_NAME = 'batches';
const memoryFallback = new Map<string, QueuedTimelapseItem>();

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function enqueueTimelapseItems(items: QueuedTimelapseItem[]): Promise<void> {
  if (items.length === 0) return;
  for (const item of items) {
    memoryFallback.set(item.id, item);
  }
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function readPendingTimelapseItems(): Promise<QueuedTimelapseItem[]> {
  const db = await openDb();
  if (!db) {
    return Array.from(memoryFallback.values()).sort((a, b) => a.publicBatch.s - b.publicBatch.s);
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as QueuedTimelapseItem[]) : [];
        for (const item of list) memoryFallback.set(item.id, item);
        const merged = Array.from(memoryFallback.values()).sort(
          (a, b) => (a.publicBatch?.s ?? 0) - (b.publicBatch?.s ?? 0)
        );
        resolve(merged);
      };
      req.onerror = () => {
        resolve(Array.from(memoryFallback.values()).sort((a, b) => a.publicBatch.s - b.publicBatch.s));
      };
    } catch {
      resolve(Array.from(memoryFallback.values()).sort((a, b) => a.publicBatch.s - b.publicBatch.s));
    }
  });
}

export async function removeTimelapseItems(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (const id of ids) memoryFallback.delete(id);
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of ids) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function markTimelapseItemsAttempted(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openDb();
  for (const id of ids) {
    const cur = memoryFallback.get(id);
    if (cur) cur.attempts = (cur.attempts || 0) + 1;
  }
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of ids) {
        const cur = memoryFallback.get(id);
        if (cur) store.put(cur);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
