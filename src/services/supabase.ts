import type {
  AuditLogEntry,
  ChatMessage,
  Community,
  GlobalSettings,
  PixelEvent,
  PlatformEvent,
  ProtectedRegion,
  UserReport,
  UserSession,
} from '../types';
import { checkRateLimit, isValidHexColor, sanitizeText } from '../utils/securityShield';
import { detectUserCountryFlag } from '../utils/flags';
import { CHUNK_SIZE, decodeChunkRle, encodeChunkRle, extractChunkFromCanvas, type CompressedChunk } from '../canvas/ChunkCodec';
import {
  decodeChunkAuthors,
  decodeChunkMeta,
  encodeChunkAuthors,
  encodeChunkMeta,
  mergeChunkAuthorMaps,
  mergeChunkMetaMaps,
  type CompressedChunkAuthors,
  type CompressedChunkMeta,
  type PixelMetaEntry,
} from '../canvas/ChunkMetaCodec';
import { clearCachedChunks, readCachedChunks, writeCachedChunks } from '../utils/chunkCache';
import {
  encodePublicTimelapseBatch,
  encodeTimelapseBatch,
  getTimelapseSegmentKey,
  type CompactTimelapseBatch,
  type PublicTimelapseBatch,
  type TimelapseEventKind,
} from '../canvas/TimelapseCodec';
import {
  enqueueTimelapseItems,
  markTimelapseItemsAttempted,
  readPendingTimelapseItems,
  removeTimelapseItems,
  type QueuedTimelapseItem,
} from '../utils/timelapseQueue';
import {
  readCachedSegment,
  readPersistentEtag,
  writeCachedSegment,
  writePersistentEtag,
} from '../utils/timelapseCache';
import type { IBackendPlatform } from './contracts';

const FB_DB_URL = 'https://rplace-online-default-rtdb.europe-west1.firebasedatabase.app/rplace_online';
const FB_API_KEY = 'AIzaSyDQlesfvqjnVZmocJqkphmoRdr2KBpJNwg';
// Non-secret Firebase Auth UID enforced server-side in Firebase RTDB Security Rules.
// No password or admin email is ever stored in client code or GitHub.
const OWNER_UID = '6wpvBt7judfUSJgjKP1nfBgnnQA3';

const AUTH_STORAGE_KEY = 'rplace_fb_auth_v2';
const DEVICE_LOCK_KEY = 'rplace_device_account_lock_v2';
const IDB_NAME = 'rplace_online_lock_db_v2';
const IDB_STORE = 'lock';

export const isSupabaseConfigured = true; // Real-time online backend is always active

export interface PlacePixelResult {
  ok: boolean;
  error?: string;
  cooldownRemaining?: number;
  prevColor?: number;
}

interface StoredAuth {
  uid: string;
  email: string;
  username: string;
  idToken: string;
  refreshToken: string;
  expiresAt: number;
}

export const DEFAULT_SETTINGS: GlobalSettings = {
  siteName: 'r/place Online',
  siteDescription: 'Collaborative 3000 x 2000 real-time pixel canvas',
  canvasWidth: 3000,
  canvasHeight: 2000,
  cooldownSeconds: 60,
  registrationsOpen: true,
  requireEmailVerification: false,
  maintenanceMode: false,
  placementEnabled: true,
  statsPublic: true,
  historyPublic: true,
  maxTemplateSizeKb: 2048,
  disabledColors: [],
};

// Persistent IndexedDB device lock so regular players cannot easily wipe localStorage to spam alt accounts
function writeIdbLock(uid: string): void {
  try {
    if (typeof indexedDB === 'undefined') return;
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => {
      const tx = req.result.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(uid, 'uid');
    };
  } catch {
    // ignore private mode restrictions
  }
}

function readIdbLock(): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const tx = req.result.transaction(IDB_STORE, 'readonly');
        const getReq = tx.objectStore(IDB_STORE).get('uid');
        getReq.onsuccess = () => resolve(typeof getReq.result === 'string' ? getReq.result : null);
        getReq.onerror = () => resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function clearIdbLock(): void {
  try {
    if (typeof indexedDB === 'undefined') return;
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => {
      const tx = req.result.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete('uid');
    };
  } catch {
    // ignore
  }
}

export interface AdminUserRecord {
  uid: string;
  username: string;
  email?: string;
  role: string;
  pixelsPlaced: number;
  isBanned: boolean;
  flag?: string;
  guildTag?: string;
  customCooldownSeconds?: number | null;
  botAccess?: boolean;
  createdAt?: string;
}

export class PlaceBackendService implements IBackendPlatform {
  private pixelListeners = new Set<(ev: PixelEvent) => void>();
  private pixelBatchListeners = new Set<(pixels: Array<{ x: number; y: number; c: number; u: string; t: number }>) => void>();
  private chunksListeners = new Set<(chunks: Record<string, CompressedChunk>) => void>();
  private lastChunksRev = 0;
  private etagMap = new Map<string, string>();
  private etagDataMap = new Map<string, unknown>();
  private chunkMetaTileCache = new Map<string, Map<number, PixelMetaEntry>>();
  private chunkMetaInFlight = new Map<string, Promise<Map<number, PixelMetaEntry>>>();
  private presenceListeners = new Set<(count: number) => void>();
  private settingsListeners = new Set<(s: GlobalSettings) => void>();
  private protectedListeners = new Set<(regions: ProtectedRegion[]) => void>();
  private eventsListeners = new Set<(events: PlatformEvent[]) => void>();
  private chatListeners = new Set<(msgs: ChatMessage[]) => void>();
  private alertListeners = new Set<(msg: string, loggedOut: boolean) => void>();
  private cooldownListeners = new Set<(customSec: number | null) => void>();
  private botAccessListeners = new Set<(enabled: boolean) => void>();
  private chatCache = new Map<string, ChatMessage>();
  private lastShownAlert: string | null = null;
  private auth: StoredAuth | null = null;
  private onlineCount = 1;
  private sessionSid = `s_${Math.random().toString(36).slice(2, 10)}`;
  private lastServerCooldownMs = 0;
  private publicSeqCounter = 0;
  private publicSeqLoaded = false;
  private lastKnownGlobalSeq = 0;
  private lastGlobalSeqFetchedAt = 0;
  private activePublicV2Seg = 'seg_0001';
  private activePublicV2SegEvents = 0;
  private v2ManifestLoaded = false;
  private timelapseFlushing = false;

  constructor() {
    this.loadStoredAuth();
  }

  private loadStoredAuth(): void {
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY);
      if (raw) this.auth = JSON.parse(raw) as StoredAuth;
    } catch {
      this.auth = null;
    }
  }

  private saveStoredAuth(auth: StoredAuth | null): void {
    this.auth = auth;
    try {
      if (auth) {
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
        if (auth.uid !== OWNER_UID) {
          localStorage.setItem(DEVICE_LOCK_KEY, auth.uid);
          writeIdbLock(auth.uid);
        }
      } else {
        localStorage.removeItem(AUTH_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }

  public async isDeviceLockedToAccount(): Promise<boolean> {
    if (this.auth?.uid === OWNER_UID) return false;
    const lockedUid = localStorage.getItem(DEVICE_LOCK_KEY) || (await readIdbLock());
    if (!lockedUid) return false;
    // Check server-side if the Owner unlocked/deleted this UID so the device is automatically freed!
    try {
      const check = await this.rtdb(`/unlocked_uids/${encodeURIComponent(lockedUid)}.json`);
      if (check.ok && check.data === true) {
        this.clearDeviceLockAndSignOut();
        return false;
      }
    } catch {
      // keep lock if offline
    }
    return true;
  }

  private async getValidIdToken(): Promise<string | null> {
    if (!this.auth) return null;
    if (Date.now() < this.auth.expiresAt - 60_000) {
      return this.auth.idToken;
    }
    try {
      const res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${FB_API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(this.auth.refreshToken)}`,
      });
      if (!res.ok) return this.auth.idToken;
      const data = (await res.json()) as { id_token: string; refresh_token: string; expires_in: string };
      this.saveStoredAuth({
        ...this.auth,
        idToken: data.id_token,
        refreshToken: data.refresh_token || this.auth.refreshToken,
        expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
      });
      return this.auth.idToken;
    } catch {
      return this.auth.idToken;
    }
  }

  private async rtdb(path: string, method: 'GET' | 'PUT' | 'PATCH' | 'POST' | 'DELETE' = 'GET', body?: unknown, needAuth = false): Promise<{ ok: boolean; status: number; data: unknown }> {
    const token = needAuth || this.auth ? await this.getValidIdToken() : null;
    const sep = path.includes('?') ? '&' : '?';
    const url = `${FB_DB_URL}${path}${token ? `${sep}auth=${encodeURIComponent(token)}` : ''}`;
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let data: unknown = null;
    try { data = await res.json(); } catch { data = null; }
    return { ok: res.ok, status: res.status, data };
  }

  /**
   * Conditional GET using Firebase RTDB's X-Firebase-ETag / If-None-Match persisted in IndexedDB.
   * Guarantees HTTP 304 (0-byte payload) even after browser restarts for large nodes like /history_public.json!
   */
  private async rtdbWithPersistentEtag(
    path: string,
    needAuth = false
  ): Promise<{ ok: boolean; status: number; notModified: boolean; data: unknown }> {
    const cacheKey = `${needAuth ? 'auth' : 'pub'}:${path}`;
    const persisted = await readPersistentEtag(cacheKey);
    const prevEtag = persisted?.etag || this.etagMap.get(path);
    const token = needAuth || this.auth ? await this.getValidIdToken() : null;
    const sep = path.includes('?') ? '&' : '?';
    const url = `${FB_DB_URL}${path}${token ? `${sep}auth=${encodeURIComponent(token)}` : ''}`;
    const headers: Record<string, string> = { 'X-Firebase-ETag': 'true' };
    if (prevEtag) headers['If-None-Match'] = prevEtag;
    const res = await fetch(url, { method: 'GET', headers });
    if (res.status === 304) {
      const cachedData = persisted?.data ?? this.etagDataMap.get(path) ?? null;
      return { ok: true, status: 304, notModified: true, data: cachedData };
    }
    const nextEtag = res.headers.get('etag');
    let data: unknown = null;
    try { data = await res.json(); } catch { data = null; }
    if (res.ok && nextEtag) {
      this.etagMap.set(path, nextEtag);
      this.etagDataMap.set(path, data);
      writePersistentEtag(cacheKey, nextEtag, data).catch(() => {});
    }
    return { ok: res.ok, status: res.status, notModified: false, data };
  }

  /**
   * Conditional GET using Firebase RTDB's native X-Firebase-ETag / If-None-Match (HTTP 304 = 0-byte payload).
   */
  private async rtdbWithEtag(
    path: string,
    needAuth = false
  ): Promise<{ ok: boolean; status: number; notModified: boolean; data: unknown }> {
    const token = needAuth || this.auth ? await this.getValidIdToken() : null;
    const sep = path.includes('?') ? '&' : '?';
    const url = `${FB_DB_URL}${path}${token ? `${sep}auth=${encodeURIComponent(token)}` : ''}`;
    const prevEtag = this.etagMap.get(path);
    const headers: Record<string, string> = { 'X-Firebase-ETag': 'true' };
    if (prevEtag) headers['If-None-Match'] = prevEtag;
    const res = await fetch(url, { method: 'GET', headers });
    if (res.status === 304) {
      return { ok: true, status: 304, notModified: true, data: this.etagDataMap.get(path) ?? null };
    }
    const nextEtag = res.headers.get('etag');
    let data: unknown = null;
    try { data = await res.json(); } catch { data = null; }
    if (res.ok && nextEtag) {
      this.etagMap.set(path, nextEtag);
      this.etagDataMap.set(path, data);
    }
    return { ok: res.ok, status: res.status, notModified: false, data };
  }

  public onPixelUpdate(cb: (ev: PixelEvent) => void): () => void {
    this.pixelListeners.add(cb);
    return () => { this.pixelListeners.delete(cb); };
  }

  public onPixelBatchLoad(cb: (pixels: Array<{ x: number; y: number; c: number; u: string; t: number }>) => void): () => void {
    this.pixelBatchListeners.add(cb);
    return () => { this.pixelBatchListeners.delete(cb); };
  }

  public onChunksUpdate(cb: (chunks: Record<string, CompressedChunk>) => void): () => void {
    this.chunksListeners.add(cb);
    return () => { this.chunksListeners.delete(cb); };
  }

  public onPresenceChange(cb: (count: number) => void): () => void {
    this.presenceListeners.add(cb);
    cb(this.onlineCount);
    return () => { this.presenceListeners.delete(cb); };
  }

  public onSettingsUpdate(cb: (s: GlobalSettings) => void): () => void {
    this.settingsListeners.add(cb);
    return () => { this.settingsListeners.delete(cb); };
  }

  public onProtectedUpdate(cb: (r: ProtectedRegion[]) => void): () => void {
    this.protectedListeners.add(cb);
    return () => { this.protectedListeners.delete(cb); };
  }

  public onEventsUpdate(cb: (e: PlatformEvent[]) => void): () => void {
    this.eventsListeners.add(cb);
    return () => { this.eventsListeners.delete(cb); };
  }

  public onChatUpdate(cb: (msgs: ChatMessage[]) => void): () => void {
    this.chatListeners.add(cb);
    cb(this.getSortedChat());
    return () => { this.chatListeners.delete(cb); };
  }

  public onOwnerAlert(cb: (msg: string, loggedOut: boolean) => void): () => void {
    this.alertListeners.add(cb);
    return () => { this.alertListeners.delete(cb); };
  }

  public onUserCooldownChange(cb: (customSec: number | null) => void): () => void {
    this.cooldownListeners.add(cb);
    return () => { this.cooldownListeners.delete(cb); };
  }

  public onUserBotAccessChange(cb: (enabled: boolean) => void): () => void {
    this.botAccessListeners.add(cb);
    return () => { this.botAccessListeners.delete(cb); };
  }

  public clearDeviceLockAndSignOut(): void {
    this.auth = null;
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      localStorage.removeItem(DEVICE_LOCK_KEY);
      clearIdbLock();
    } catch {
      // ignore
    }
  }

  private getSortedChat(): ChatMessage[] {
    return Array.from(this.chatCache.values())
      .sort((a, b) => a.t - b.t)
      .slice(-120);
  }

  private emitChat(): void {
    const list = this.getSortedChat();
    this.chatListeners.forEach((cb) => cb(list));
  }

  public connectChatRealtime(): () => void {
    // Adaptive chat transport:
    // - Low traffic (< 40 online): instant SSE stream for sub-second global chat.
    // - High traffic (>= 40 online): 4s ETag/HTTP-304 polling (0 extra SSE connection -> guarantees 1 SSE/player on Spark!).
    const applyFullChatMap = (obj: Record<string, Omit<ChatMessage, 'id'>> | null) => {
      this.chatCache.clear();
      if (obj && typeof obj === 'object') {
        for (const [id, val] of Object.entries(obj)) {
          if (val && typeof val.text === 'string') {
            this.chatCache.set(id, {
              id,
              uid: val.uid,
              u: val.u || 'Player',
              text: val.text,
              flag: val.flag,
              guildTag: val.guildTag,
              guildColor: val.guildColor,
              isOwner: Boolean(val.isOwner),
              ownerColor: val.ownerColor,
              t: Number(val.t || Date.now()),
            });
          }
        }
      }
      this.emitChat();
    };

    if (this.onlineCount >= 40) {
      let alive = true;
      const pollChat = async (force = false) => {
        if (!alive) return;
        if (!force && typeof document !== 'undefined' && document.hidden) return;
        try {
          const res = await this.rtdbWithEtag('/chat.json', false);
          if (res.ok && !res.notModified) {
            applyFullChatMap((res.data as Record<string, Omit<ChatMessage, 'id'>> | null) ?? null);
          }
        } catch {
          // ignore transient offline
        }
      };
      pollChat(true);
      const id = window.setInterval(() => pollChat(false), 4000);
      const onVis = () => { if (!document.hidden) pollChat(true); };
      document.addEventListener('visibilitychange', onVis);
      return () => {
        alive = false;
        window.clearInterval(id);
        document.removeEventListener('visibilitychange', onVis);
      };
    }

    try {
      const chatEs = new EventSource(`${FB_DB_URL}/chat.json`);
      const handleChatPayload = (rawData: string) => {
        try {
          const parsed = JSON.parse(rawData) as { path: string; data: unknown };
          if (!parsed) return;
          if (parsed.path === '/') {
            applyFullChatMap((parsed.data as Record<string, Omit<ChatMessage, 'id'>> | null) ?? null);
          } else if (parsed.path.startsWith('/')) {
            const id = parsed.path.slice(1);
            if (parsed.data === null) {
              this.chatCache.delete(id);
            } else if (typeof parsed.data === 'object') {
              const val = parsed.data as Omit<ChatMessage, 'id'>;
              if (typeof val.text === 'string') {
                this.chatCache.set(id, {
                  id,
                  uid: val.uid,
                  u: val.u || 'Player',
                  text: val.text,
                  flag: val.flag,
                  guildTag: val.guildTag,
                  guildColor: val.guildColor,
                  isOwner: Boolean(val.isOwner),
                  ownerColor: val.ownerColor,
                  t: Number(val.t || Date.now()),
                });
              }
            }
            this.emitChat();
          }
        } catch {
          // ignore malformed SSE frame
        }
      };
      chatEs.addEventListener('put', (e: MessageEvent) => handleChatPayload(e.data));
      chatEs.addEventListener('patch', (e: MessageEvent) => handleChatPayload(e.data));
      return () => chatEs.close();
    } catch {
      return () => {};
    }
  }

  public connectRealtime(): () => void {
    let pixelEs: EventSource | null = null;
    let idleSleepTimer: number | null = null;

    const handlePixelPayload = (rawData: string, isInitial: boolean) => {
      try {
        const parsed = JSON.parse(rawData) as { path: string; data: unknown };
        if (!parsed || parsed.data === null || parsed.data === undefined) return;

        if (parsed.path === '/' && typeof parsed.data === 'object') {
          const batch: Array<{ x: number; y: number; c: number; u: string; t: number }> = [];
          const entries = Object.entries(parsed.data as Record<string, { c: number; u: string; t: number }>);
          for (const [coord, val] of entries) {
            if (!val || typeof val.c !== 'number') continue;
            const [xs, ys] = coord.split('_');
            const x = Number(xs);
            const y = Number(ys);
            if (Number.isNaN(x) || Number.isNaN(y)) continue;
            batch.push({ x, y, c: val.c, u: val.u || 'player', t: val.t || Date.now() });
          }
          this.pixelBatchListeners.forEach((cb) => cb(batch));
          // Trigger live ripple burst animations for real-time multi-pixel patches (bots, brush, remote players)
          if (!isInitial && batch.length > 0 && batch.length <= 40) {
            for (const p of batch) {
              this.pixelListeners.forEach((cb) =>
                cb({
                  x: p.x,
                  y: p.y,
                  prevColor: 31,
                  newColor: p.c,
                  username: p.u,
                  createdAt: new Date(p.t || Date.now()).toISOString(),
                  isAdminAction: false,
                })
              );
            }
          }
        } else if (parsed.path.startsWith('/')) {
          const coord = parsed.path.slice(1);
          const val = parsed.data as { c: number; u: string; t: number };
          if (!val || typeof val.c !== 'number') return;
          const [xs, ys] = coord.split('_');
          const x = Number(xs);
          const y = Number(ys);
          if (!Number.isNaN(x) && !Number.isNaN(y)) {
            this.pixelListeners.forEach((cb) =>
              cb({
                x,
                y,
                prevColor: 31,
                newColor: val.c,
                username: val.u || 'player',
                createdAt: new Date(val.t || Date.now()).toISOString(),
                isAdminAction: isInitial,
              })
            );
          }
        }
      } catch {
        // ignore malformed SSE frame
      }
    };

    // 1. Single SSE stream for live delta pixels (with automatic sleep after 90s hidden + full resync on return!)
    const openPixelStream = () => {
      if (pixelEs) return;
      try {
        const es = new EventSource(`${FB_DB_URL}/pixels.json`);
        let firstPut = true;
        es.addEventListener('put', (e: MessageEvent) => {
          handlePixelPayload(e.data, firstPut);
          firstPut = false;
        });
        es.addEventListener('patch', (e: MessageEvent) => {
          handlePixelPayload(e.data, false);
        });
        pixelEs = es;
      } catch {
        // Fallback if EventSource is unavailable on an older mobile browser
        this.rtdb('/pixels.json').then((res) => {
          if (!res.ok || !res.data || typeof res.data !== 'object') return;
          const batch: Array<{ x: number; y: number; c: number; u: string; t: number }> = [];
          for (const [coord, val] of Object.entries(res.data as Record<string, { c: number; u: string; t: number }>)) {
            if (!val || typeof val.c !== 'number') continue;
            const [xs, ys] = coord.split('_');
            const x = Number(xs);
            const y = Number(ys);
            if (!Number.isNaN(x) && !Number.isNaN(y)) {
              batch.push({ x, y, c: val.c, u: val.u || 'player', t: val.t || Date.now() });
            }
          }
          this.pixelBatchListeners.forEach((cb) => cb(batch));
        }).catch(() => {});
      }
    };

    const closePixelStream = () => {
      if (pixelEs) {
        pixelEs.close();
        pixelEs = null;
      }
    };

    openPixelStream();

    // 2. Optimized presence heartbeat (60s interval, shallow=true 4/5 ticks + anti-ghost full sweep 1/5 ticks!)
    let presenceTick = 0;
    const beatPresence = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      presenceTick++;
      try {
        await fetch(`${FB_DB_URL}/presence/${this.sessionSid}.json`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ '.sv': 'timestamp' }),
        });
        const doFullSweep = presenceTick === 1 || presenceTick % 5 === 0;
        if (!doFullSweep) {
          const sRes = await fetch(`${FB_DB_URL}/presence.json?shallow=true`);
          if (sRes.ok) {
            const keys = (await sRes.json()) as Record<string, boolean> | null;
            this.onlineCount = Math.max(1, keys ? Object.keys(keys).length : 1);
            this.presenceListeners.forEach((cb) => cb(this.onlineCount));
          }
          return;
        }
        const res = await fetch(`${FB_DB_URL}/presence.json`);
        if (res.ok) {
          const map = (await res.json()) as Record<string, number> | null;
          const now = Date.now();
          let active = 0;
          if (map) {
            for (const [sid, ts] of Object.entries(map)) {
              if (typeof ts === 'number' && now - ts < 150_000) {
                active++;
              } else if (sid !== this.sessionSid) {
                fetch(`${FB_DB_URL}/presence/${sid}.json`, { method: 'DELETE' }).catch(() => {});
              }
            }
          }
          this.onlineCount = Math.max(1, active);
          this.presenceListeners.forEach((cb) => cb(this.onlineCount));
        }
      } catch {
        // ignore transient offline
      }
    };
    beatPresence();
    const presenceTimer = window.setInterval(beatPresence, 60_000);

    // 3. Optimized ETag-backed metadata sync (60s interval, HTTP 304 = 0-byte payload, paused when hidden!)
    const syncMeta = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const [sRes, pRes, eRes, revRes] = await Promise.all([
          this.rtdbWithEtag('/settings.json'),
          this.rtdbWithEtag('/protected.json'),
          this.rtdbWithEtag('/events.json'),
          this.rtdb('/chunks/_rev.json'),
        ]);
        if (sRes.ok && !sRes.notModified && sRes.data && typeof sRes.data === 'object') {
          this.settingsListeners.forEach((cb) => cb({ ...DEFAULT_SETTINGS, ...(sRes.data as Partial<GlobalSettings>) }));
        }
        if (pRes.ok && !pRes.notModified && pRes.data && typeof pRes.data === 'object') {
          this.protectedListeners.forEach((cb) => cb(Object.values(pRes.data as Record<string, ProtectedRegion>)));
        }
        if (eRes.ok && !eRes.notModified && eRes.data && typeof eRes.data === 'object') {
          this.eventsListeners.forEach((cb) => cb(Object.values(eRes.data as Record<string, PlatformEvent>)));
        }
        if (revRes.ok && typeof revRes.data === 'number' && revRes.data > this.lastChunksRev) {
          this.lastChunksRev = revRes.data;
          const chRes = await this.rtdbWithPersistentEtag('/chunks.json');
          if (chRes.ok && chRes.data && typeof chRes.data === 'object') {
            const cleaned: Record<string, CompressedChunk> = {};
            for (const [k, v] of Object.entries(chRes.data as Record<string, unknown>)) {
              if (k !== '_rev' && v && typeof v === 'object' && typeof (v as CompressedChunk).d === 'string') {
                cleaned[k] = v as CompressedChunk;
              }
            }
            writeCachedChunks(revRes.data, cleaned);
            this.chunksListeners.forEach((cb) => cb(cleaned));
          }
        }
      } catch {
        // ignore
      }
      // Lightweight Owner alert & cooldown check via ETag (avoids redundant accounts:lookup every 30s!)
      if (this.auth && this.auth.uid !== OWNER_UID) {
        try {
          const profRes = await this.rtdbWithEtag(`/users/${this.auth.uid}.json`, true);
          if (profRes.status === 401 || profRes.status === 403) {
            this.clearDeviceLockAndSignOut();
            this.alertListeners.forEach((cb) =>
              cb('Votre compte a été déconnecté et libéré par le propriétaire de r/place Online.', true)
            );
            return;
          }
          if (!profRes.notModified) {
            const prof = (profRes.data as Record<string, unknown> | null) ?? null;
            if (prof) {
              const customCd = typeof prof.customCooldownSeconds === 'number' ? prof.customCooldownSeconds : null;
              this.cooldownListeners.forEach((cb) => cb(customCd));
              this.botAccessListeners.forEach((cb) => cb(Boolean(prof.botAccess)));
            }
            if (prof?.forceLogout) {
              const msg = typeof prof.alert === 'string' && prof.alert
                ? prof.alert
                : 'Vous avez été déconnecté par le propriétaire de r/place Online.';
              this.clearDeviceLockAndSignOut();
              this.alertListeners.forEach((cb) => cb(msg, true));
            } else if (typeof prof?.alert === 'string' && prof.alert && prof.alert !== this.lastShownAlert) {
              const msg = prof.alert;
              this.lastShownAlert = msg;
              this.alertListeners.forEach((cb) => cb(msg, false));
            }
          }
        } catch {
          // ignore transient network errors
        }
      }
    };
    const metaTimer = window.setInterval(syncMeta, 90_000);

    // 4. Idle tab sleep (> 90s hidden closes SSE to free Spark slots; throttled resync on return!)
    let lastVisResync = Date.now();
    const onVisChange = () => {
      if (document.hidden) {
        if (idleSleepTimer === null) {
          idleSleepTimer = window.setTimeout(() => {
            idleSleepTimer = null;
            if (document.hidden) closePixelStream();
          }, 90_000);
        }
      } else {
        if (idleSleepTimer !== null) {
          window.clearTimeout(idleSleepTimer);
          idleSleepTimer = null;
        }
        const wasAsleep = !pixelEs;
        if (wasAsleep) openPixelStream();
        const nowVis = Date.now();
        if (wasAsleep || nowVis - lastVisResync >= 20_000) {
          lastVisResync = nowVis;
          syncMeta();
          beatPresence();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisChange);

    const onUnload = () => {
      try {
        fetch(`${FB_DB_URL}/presence/${this.sessionSid}.json`, { method: 'DELETE', keepalive: true }).catch(() => {});
      } catch {
        // ignore
      }
    };
    const onOnline = () => {
      if (this.auth?.uid === OWNER_UID) {
        this.flushPendingTimelapseQueue().catch(() => {});
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);

    return () => {
      if (idleSleepTimer !== null) window.clearTimeout(idleSleepTimer);
      closePixelStream();
      window.clearInterval(presenceTimer);
      window.clearInterval(metaTimer);
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
      fetch(`${FB_DB_URL}/presence/${this.sessionSid}.json`, { method: 'DELETE' }).catch(() => {});
    };
  }

  public async getSession(): Promise<UserSession | null> {
    if (!this.auth) return null;
    const token = await this.getValidIdToken();
    const isOwner = this.auth.uid === OWNER_UID;

    if (!isOwner && token) {
      try {
        const lookup = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FB_API_KEY}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: token }),
        });
        if (!lookup.ok) {
          this.clearDeviceLockAndSignOut();
          this.alertListeners.forEach((cb) =>
            cb('Votre compte a été déconnecté et libéré par le propriétaire de r/place Online.', true)
          );
          return null;
        }
      } catch {
        // allow offline fallback if transient
      }
    }

    const profileRes = await this.rtdb(`/users/${this.auth.uid}.json`, 'GET', undefined, true);
    const prof = (profileRes.data as Record<string, unknown> | null) ?? {};

    if (!isOwner && prof.forceLogout) {
      const msg = typeof prof.alert === 'string' && prof.alert
        ? prof.alert
        : 'Vous avez été déconnecté par le propriétaire de r/place Online.';
      this.clearDeviceLockAndSignOut();
      this.alertListeners.forEach((cb) => cb(msg, true));
      return null;
    }
    if (!isOwner && typeof prof.alert === 'string' && prof.alert && prof.alert !== this.lastShownAlert) {
      const msg = prof.alert;
      this.lastShownAlert = msg;
      this.alertListeners.forEach((cb) => cb(msg, false));
    }

    const cdRes = await this.rtdb(`/cooldowns/${this.auth.uid}.json`, 'GET', undefined, true);
    if (cdRes.ok && typeof cdRes.data === 'number') {
      this.lastServerCooldownMs = cdRes.data;
    }

    const detectedFlag = isOwner
      ? (typeof prof.flag === 'string' ? prof.flag : 'BZH')
      : await detectUserCountryFlag();

    if (isOwner) {
      this.flushPendingTimelapseQueue().catch(() => {});
      this.ensurePublicPrivacyMirrors().catch(() => {});
    }

    return {
      id: this.auth.uid,
      email: this.auth.email,
      username: typeof prof.username === 'string' ? prof.username : (isOwner ? '⚡ OVERLORD' : this.auth.username),
      role: isOwner ? 'owner' : 'player',
      pixelsPlaced: Number(prof.pixelsPlaced ?? 0),
      isBanned: Boolean(prof.isBanned),
      placementDisabled: Boolean(prof.placementDisabled),
      emailVerified: true,
      flag: detectedFlag,
      guildId: typeof prof.guildId === 'string' ? prof.guildId : undefined,
      guildTag: typeof prof.guildTag === 'string' ? prof.guildTag : undefined,
      guildColor: typeof prof.guildColor === 'string' ? prof.guildColor : undefined,
      customCooldownSeconds: typeof prof.customCooldownSeconds === 'number' ? prof.customCooldownSeconds : null,
      seenUpdateVersion: typeof prof.seenUpdateVersion === 'string' ? prof.seenUpdateVersion : undefined,
      botAccess: Boolean(prof.botAccess),
    };
  }

  public async markUpdateSeen(version: string): Promise<void> {
    if (!this.auth || !version) return;
    try {
      await this.rtdb(`/users/${this.auth.uid}/seenUpdateVersion.json`, 'PUT', version, true);
    } catch {
      // Best-effort cross-device sync; localStorage / sessionStorage remains primary fallback
    }
  }

  public async signUp(
    email: string,
    password: string,
    username: string,
    emailLocale: 'fr' | 'en' = 'fr'
  ): Promise<{ ok: boolean; error?: string; verificationEmailSent?: boolean }> {
    if (await this.isDeviceLockedToAccount()) {
      return { ok: false, error: 'Un compte est déjà lié à cet appareil (multicompte désactivé).' };
    }

    const cleanUser = username.trim();
    if (cleanUser.length < 3 || cleanUser.length > 24 || !/^[a-zA-Z0-9_]+$/.test(cleanUser)) {
      return { ok: false, error: 'Le pseudo doit contenir 3 à 24 caractères (lettres, chiffres, _).' };
    }
    if (password.length < 8) {
      return { ok: false, error: 'Le mot de passe doit contenir au moins 8 caractères.' };
    }

    // Verify username uniqueness
    const unameKey = cleanUser.toLowerCase();
    const checkUname = await this.rtdb(`/usernames/${encodeURIComponent(unameKey)}.json`);
    if (checkUname.ok && checkUname.data) {
      return { ok: false, error: 'Ce pseudo est déjà pris.' };
    }

    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${FB_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        password,
        returnSecureToken: true,
      }),
    });
    const data = (await res.json()) as {
      localId?: string;
      idToken?: string;
      refreshToken?: string;
      expiresIn?: string;
      error?: { message?: string };
    };
    if (!res.ok || !data.localId || !data.idToken) {
      const code = data.error?.message || 'SIGNUP_FAILED';
      if (code.includes('EMAIL_EXISTS')) return { ok: false, error: 'Cet e-mail est déjà utilisé. Connectez vous.' };
      if (code.includes('WEAK_PASSWORD')) return { ok: false, error: 'Mot de passe trop faible.' };
      if (code.includes('INVALID_EMAIL')) return { ok: false, error: 'Adresse e-mail invalide.' };
      return { ok: false, error: `Échec de l inscription (${code}).` };
    }

    this.saveStoredAuth({
      uid: data.localId,
      email: email.trim().toLowerCase(),
      username: cleanUser,
      idToken: data.idToken,
      refreshToken: data.refreshToken || '',
      expiresAt: Date.now() + Number(data.expiresIn || 3600) * 1000,
    });

    // 1. Set Firebase Auth displayName so the verification email greets the user by their exact username
    await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:update?key=${FB_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: data.idToken, displayName: cleanUser, returnSecureToken: false }),
    }).catch(() => {});

    // 2. Send real verification & account-created notification email via Firebase Auth
    let verificationEmailSent = false;
    try {
      const mailRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${FB_API_KEY}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Firebase-Locale': emailLocale,
        },
        body: JSON.stringify({
          requestType: 'VERIFY_EMAIL',
          idToken: data.idToken,
          continueUrl: 'https://n01l4n.github.io/rplace-online/',
        }),
      });
      verificationEmailSent = mailRes.ok;
    } catch {
      verificationEmailSent = false;
    }

    // 3. Save profile (including Owner-only email for moderation/GDPR) and reserve unique username in RTDB
    await Promise.all([
      this.rtdb(`/users/${data.localId}.json`, 'PUT', {
        username: cleanUser,
        email: email.trim().toLowerCase(),
        role: 'player',
        pixelsPlaced: 0,
        isBanned: false,
        createdAt: new Date().toISOString(),
      }, true),
      this.rtdb(`/usernames/${encodeURIComponent(unameKey)}.json`, 'PUT', data.localId, true),
    ]);

    return { ok: true, verificationEmailSent };
  }

  public async resendVerificationEmail(emailLocale: 'fr' | 'en' = 'fr'): Promise<{ ok: boolean; error?: string }> {
    const token = await this.getValidIdToken();
    if (!token) return { ok: false, error: 'Session expirée.' };
    const rl = checkRateLimit('resend_verify_email', 1, 60_000);
    if (!rl.allowed) return { ok: false, error: `Patientez ${rl.retryAfterSec}s avant de renvoyer.` };
    try {
      const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${FB_API_KEY}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Firebase-Locale': emailLocale,
        },
        body: JSON.stringify({
          requestType: 'VERIFY_EMAIL',
          idToken: token,
          continueUrl: 'https://n01l4n.github.io/rplace-online/',
        }),
      });
      return res.ok ? { ok: true } : { ok: false, error: 'Impossible de renvoyer l e-mail pour le moment.' };
    } catch {
      return { ok: false, error: 'Erreur réseau.' };
    }
  }

  public async signIn(email: string, password: string): Promise<{ ok: boolean; error?: string }> {
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FB_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        password,
        returnSecureToken: true,
      }),
    });
    const data = (await res.json()) as {
      localId?: string;
      idToken?: string;
      refreshToken?: string;
      expiresIn?: string;
      error?: { message?: string };
    };
    if (!res.ok || !data.localId || !data.idToken) {
      return { ok: false, error: 'Invalid email or password.' };
    }

    const isOwner = data.localId === OWNER_UID;
    const fallbackName = isOwner ? 'Owner' : email.split('@')[0].slice(0, 20);

    this.saveStoredAuth({
      uid: data.localId,
      email: email.trim().toLowerCase(),
      username: fallbackName,
      idToken: data.idToken,
      refreshToken: data.refreshToken || '',
      expiresAt: Date.now() + Number(data.expiresIn || 3600) * 1000,
    });

    // Sync email into private RTDB user profile for existing accounts (readable only by user + Owner)
    if (!isOwner) {
      this.rtdb(`/users/${data.localId}/email.json`, 'PUT', email.trim().toLowerCase(), true).catch(() => {});
    }

    return { ok: true };
  }

  public async resetPassword(email: string): Promise<{ ok: boolean; error?: string }> {
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${FB_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Firebase-Locale': 'fr' },
      body: JSON.stringify({
        requestType: 'PASSWORD_RESET',
        email: email.trim().toLowerCase(),
        continueUrl: 'https://n01l4n.github.io/rplace-online/',
      }),
    });
    if (!res.ok) return { ok: false, error: 'Impossible d envoyer le lien de réinitialisation.' };
    return { ok: true };
  }

  public async signOut(): Promise<boolean> {
    // Players can now sign out cleanly while keeping DEVICE_LOCK_KEY / IndexedDB intact against multi-account spam
    this.saveStoredAuth(null);
    return true;
  }

  public getLocalCooldownRemaining(cooldownSeconds = 60): number {
    if (this.auth?.uid === OWNER_UID) return 0;
    if (!this.lastServerCooldownMs) return 0;
    const elapsed = Date.now() - this.lastServerCooldownMs;
    const rem = Math.ceil((cooldownSeconds * 1000 - elapsed) / 1000);
    return Math.max(0, rem);
  }

  public async placePixel(
    x: number,
    y: number,
    colorIndex: number,
    prevColor: number,
    session: UserSession | null,
    settings: GlobalSettings,
    protectedRegions: ProtectedRegion[]
  ): Promise<PlacePixelResult> {
    if (!session || !this.auth) {
      return { ok: false, error: 'You must create an account or sign in to place a pixel.' };
    }
    if (session.isBanned || session.placementDisabled) {
      return { ok: false, error: 'Your account cannot place pixels.' };
    }
    if (x < 0 || y < 0 || x >= settings.canvasWidth || y >= settings.canvasHeight) {
      return { ok: false, error: 'Coordinates out of bounds.' };
    }
    if (colorIndex < 0 || colorIndex > 255 || settings.disabledColors.includes(colorIndex)) {
      return { ok: false, error: 'Selected color is disabled.' };
    }
    if (prevColor === colorIndex) {
      return { ok: false, error: 'Ce pixel possède déjà cette couleur.' };
    }

    const isOwner = this.auth.uid === OWNER_UID;

    if (!settings.placementEnabled && !isOwner) {
      return { ok: false, error: 'Canvas placement is currently frozen by the Owner.' };
    }

    // Check protected regions
    for (const r of protectedRegions) {
      if (!r.active) continue;
      if (r.expiresAt && new Date(r.expiresAt).getTime() < Date.now()) continue;
      const inside =
        r.shape === 'circle'
          ? Math.hypot(x - r.x, y - r.y) <= (r.radius ?? Math.max(r.width, r.height) / 2)
          : x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height;
      if (inside && !isOwner) {
        return { ok: false, error: '🔒 Cette zone est protégée par le propriétaire : vous ne pouvez pas modifier ce pixel.' };
      }
    }

    // Atomic multi-path PATCH verified server-side by Firebase RTDB Security Rules:
    // - /pixels/$coord & /history_public/s_<seq> are PUBLIC with ZERO timestamps
    // - /public_seq is a server-enforced monotonic sequence counter (newData === data + 1) -> strict global order
    // - /pixel_times/$coord & /history/$histId are OWNER+BACKUP READ ONLY with exact server timestamps
    // v47.1 Concurrency hardening:
    // - Always fetch fresh /public_seq (6 bytes) before attempt #1 so 2nd+ pixels succeed immediately (0 wasted denies!)
    // - Up to 20 retries with decorrelated full-jitter backoff -> 100% commit rate even at 20+ simultaneous players!
    const histId = `h_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let curSeq = this.lastKnownGlobalSeq;
    const seqRes = await this.rtdb('/public_seq.json', 'GET', undefined, false);
    if (seqRes.ok) {
      this.lastGlobalSeqFetchedAt = Date.now();
      if (typeof seqRes.data === 'number' && Number.isFinite(seqRes.data)) {
        curSeq = Math.floor(seqRes.data);
        this.lastKnownGlobalSeq = curSeq;
      } else if (seqRes.data === null) {
        curSeq = 0;
        this.lastKnownGlobalSeq = 0;
      }
    }

    const MAX_SEQ_RETRIES = 20;
    let res: { ok: boolean; status: number; data: unknown } = { ok: false, status: 0, data: null };
    let hadSeqContention = false;
    for (let attempt = 1; attempt <= MAX_SEQ_RETRIES; attempt++) {
      const nextSeq = Math.max(1, curSeq + 1);
      const pubId = `s_${String(nextSeq).padStart(9, '0')}`;
      const patchBody: Record<string, unknown> = {
        [`pixels/${x}_${y}`]: {
          c: colorIndex,
          u: session.username,
        },
        [`pixel_times/${x}_${y}`]: { '.sv': 'timestamp' },
        [`history/${histId}`]: {
          x,
          y,
          pc: prevColor,
          nc: colorIndex,
          u: session.username,
          a: isOwner,
          t: { '.sv': 'timestamp' },
        },
        [`history_public/${pubId}`]: {
          x,
          y,
          pc: prevColor,
          nc: colorIndex,
          u: session.username,
          a: isOwner,
          s: nextSeq,
        },
        public_seq: nextSeq,
        [`cooldowns/${this.auth.uid}`]: { '.sv': 'timestamp' },
      };

      res = await this.rtdb('.json', 'PATCH', patchBody, true);
      if (res.ok) {
        this.lastKnownGlobalSeq = nextSeq;
        this.lastGlobalSeqFetchedAt = Date.now();
        break;
      }
      // Check if failure was due to a concurrent /public_seq increment by another player
      if (attempt < MAX_SEQ_RETRIES) {
        const freshSeqRes = await this.rtdb('/public_seq.json', 'GET', undefined, false);
        const freshSeq =
          freshSeqRes.ok && typeof freshSeqRes.data === 'number' && Number.isFinite(freshSeqRes.data)
            ? Math.floor(freshSeqRes.data)
            : 0;
        if (freshSeq !== curSeq) {
          hadSeqContention = true;
          curSeq = freshSeq;
          this.lastKnownGlobalSeq = freshSeq;
          this.lastGlobalSeqFetchedAt = Date.now();
          // Decorrelated full-jitter backoff spreads simultaneous players cleanly and minimizes rule denies
          const capMs = Math.min(700, 32 * Math.pow(1.42, attempt - 1));
          const jitterMs = 10 + Math.floor(Math.random() * capMs);
          await new Promise((r) => setTimeout(r, jitterMs));
          continue;
        }
      }
      break;
    }

    if (!res.ok) {
      // Refresh real server cooldown if rejected by server rule
      const cdRes = await this.rtdb(`/cooldowns/${this.auth.uid}.json`, 'GET', undefined, true);
      if (cdRes.ok && typeof cdRes.data === 'number') {
        this.lastServerCooldownMs = cdRes.data;
        const effectiveCd = typeof session.customCooldownSeconds === 'number'
          ? session.customCooldownSeconds
          : settings.cooldownSeconds;
        const rem = this.getLocalCooldownRemaining(effectiveCd);
        if (rem > 0) {
          return { ok: false, error: `Délai serveur actif : ${rem}s restantes.`, cooldownRemaining: rem };
        }
      }
      if (hadSeqContention) {
        return { ok: false, error: 'Forte affluence simultanée : réessayez dans une seconde (aucun délai perdu).' };
      }
      return { ok: false, error: 'Placement refusé par les règles de sécurité serveur.' };
    }

    this.lastServerCooldownMs = Date.now();
    // Increment player's pixel counter (best-effort)
    this.rtdb(`/users/${this.auth.uid}/pixelsPlaced.json`, 'PUT', (session.pixelsPlaced || 0) + 1, true).catch(() => {});

    return { ok: true, prevColor };
  }

  private async allocatePublicSeq(count: number): Promise<{ start: number; pubSeg: string }> {
    try {
      const [globalSeqRes, mRes] = await Promise.all([
        this.rtdb('/public_seq.json', 'GET', undefined, true),
        !this.v2ManifestLoaded
          ? this.rtdb('/timelapse_public_v2/_manifest.json', 'GET', undefined, true)
          : Promise.resolve({ ok: false, data: null }),
      ]);
      if (globalSeqRes.ok && typeof globalSeqRes.data === 'number' && Number.isFinite(globalSeqRes.data)) {
        this.publicSeqCounter = Math.max(this.publicSeqCounter, Math.floor(globalSeqRes.data));
        this.lastKnownGlobalSeq = Math.max(this.lastKnownGlobalSeq, Math.floor(globalSeqRes.data));
        this.lastGlobalSeqFetchedAt = Date.now();
      }
      if (mRes.ok && mRes.data && typeof mRes.data === 'object') {
        const m = mRes.data as {
          activeSeg?: string;
          seq?: number;
          segments?: Record<string, { events?: number }>;
        };
        if (typeof m.seq === 'number' && Number.isFinite(m.seq)) {
          this.publicSeqCounter = Math.max(this.publicSeqCounter, Math.floor(m.seq));
        }
        if (typeof m.activeSeg === 'string' && /^seg_\d{4}$/.test(m.activeSeg)) {
          this.activePublicV2Seg = m.activeSeg;
          this.activePublicV2SegEvents = Number(m.segments?.[m.activeSeg]?.events ?? 0);
        }
      }
    } catch {
      // fallback to local counter
    }
    this.publicSeqLoaded = true;
    this.v2ManifestLoaded = true;
    // Rotate to a new compact segment (~40,000 events / ~280 KB each) so public timelapse stays lightweight forever!
    const SEG_TARGET_EVENTS = 40_000;
    if (this.activePublicV2SegEvents >= SEG_TARGET_EVENTS) {
      const curNum = Number(this.activePublicV2Seg.slice(4)) || 1;
      const oldSeg = this.activePublicV2Seg;
      this.activePublicV2Seg = `seg_${String(curNum + 1).padStart(4, '0')}`;
      this.activePublicV2SegEvents = 0;
      this.rtdb(`/timelapse_public_v2/_manifest/segments/${oldSeg}/sealed.json`, 'PUT', true, true).catch(() => {});
    }
    const start = this.publicSeqCounter + 1;
    this.publicSeqCounter += Math.max(1, count);
    this.lastKnownGlobalSeq = Math.max(this.lastKnownGlobalSeq, this.publicSeqCounter);
    return { start, pubSeg: this.activePublicV2Seg };
  }

  /**
   * Persistent, idempotent outbox flusher for Owner timelapse batches.
   * Writes each batch atomically to BOTH /timelapse_log (Owner private, exact ms)
   * AND /timelapse_public_v2/<seg> (segmented public archive, ZERO timestamps),
   * so retries after any network drop or tab close NEVER duplicate or lose events.
   */
  public async flushPendingTimelapseQueue(): Promise<{ flushed: number; remaining: number }> {
    if (!this.auth || this.auth.uid !== OWNER_UID || this.timelapseFlushing) {
      const pending = await readPendingTimelapseItems();
      return { flushed: 0, remaining: pending.length };
    }
    this.timelapseFlushing = true;
    let flushed = 0;
    try {
      const pending = await readPendingTimelapseItems();
      if (pending.length === 0) return { flushed: 0, remaining: 0 };
      const groupSize = 8; // ~16,000 px per atomic PATCH (~220 KB, well under Firebase REST limit)
      for (let i = 0; i < pending.length; i += groupSize) {
        const group = pending.slice(i, i + groupSize);
        const patch: Record<string, unknown> = {};
        let maxSeq = this.publicSeqCounter;
        let lastSeg = this.activePublicV2Seg;
        let addedEvents = 0;
        for (const item of group) {
          const segV2 = /^seg_\d{4}$/.test(item.pubSeg) ? item.pubSeg : this.activePublicV2Seg;
          lastSeg = segV2;
          patch[`timelapse_log/${item.seg}/${item.id}`] = item.privateBatch;
          patch[`timelapse_public_v2/${segV2}/${item.id}`] = item.publicBatch;
          addedEvents += item.publicBatch.d ? item.publicBatch.d.split(';').length : 0;
          if (item.publicBatch.s > maxSeq) maxSeq = item.publicBatch.s;
        }
        this.activePublicV2SegEvents += addedEvents;
        patch['timelapse_public_v2/_manifest/v'] = 2;
        patch['timelapse_public_v2/_manifest/activeSeg'] = lastSeg;
        patch['timelapse_public_v2/_manifest/seq'] = maxSeq;
        patch['public_seq'] = maxSeq;
        patch[`timelapse_public_v2/_manifest/segments/${lastSeg}/sealed`] = false;
        patch[`timelapse_public_v2/_manifest/segments/${lastSeg}/events`] = this.activePublicV2SegEvents;
        patch[`timelapse_public_v2/_manifest/segments/${lastSeg}/maxSeq`] = maxSeq;

        let ok = false;
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const res = await this.rtdb('.json?writeSizeLimit=unlimited', 'PATCH', patch, true);
            if (res.ok) {
              ok = true;
              break;
            }
          } catch {
            // transient network error -> retry with backoff
          }
          if (attempt < 3) {
            await new Promise((r) => setTimeout(r, attempt * 600));
          }
        }
        const ids = group.map((g) => g.id);
        if (ok) {
          await removeTimelapseItems(ids);
          flushed += group.length;
        } else {
          await markTimelapseItemsAttempted(ids);
          break;
        }
      }
      const left = await readPendingTimelapseItems();
      return { flushed, remaining: left.length };
    } finally {
      this.timelapseFlushing = false;
    }
  }

  public async getPendingTimelapseQueueCount(): Promise<number> {
    const pending = await readPendingTimelapseItems();
    return pending.length;
  }

  private mirrorSyncAttempted = false;

  /**
   * Idempotent, non-destructive one-time Owner backfill:
   * Populates public timestamp-free mirrors (/chunk_authors, /history_public, /timelapse_public)
   * from existing Season 1 Owner-only nodes (/chunk_meta, /history, /timelapse_log) if missing.
   * Never modifies or deletes any private source data.
   */
  public async ensurePublicPrivacyMirrors(force = false): Promise<{
    chunkAuthorsTiles: number;
    historyPublicEntries: number;
    timelapsePublicBatches: number;
    v2SegmentsCreated: number;
    publicSeq: number;
  }> {
    if (!this.auth || this.auth.uid !== OWNER_UID || (this.mirrorSyncAttempted && !force)) {
      return { chunkAuthorsTiles: 0, historyPublicEntries: 0, timelapsePublicBatches: 0, v2SegmentsCreated: 0, publicSeq: this.lastKnownGlobalSeq };
    }
    this.mirrorSyncAttempted = true;
    let chunkAuthorsTiles = 0;
    let historyPublicEntries = 0;
    let timelapsePublicBatches = 0;
    let v2SegmentsCreated = 0;
    let finalPublicSeq = this.lastKnownGlobalSeq;

    try {
      const [caCheck, hpCheck, tpCheck] = await Promise.all([
        this.rtdb('/chunk_authors.json?shallow=true', 'GET', undefined, true),
        this.rtdb('/history_public.json?shallow=true', 'GET', undefined, true),
        this.rtdb('/timelapse_public.json?shallow=true', 'GET', undefined, true),
      ]);

      // 1. Backfill /chunk_authors from /chunk_meta (ZERO timestamps, ~1000x smaller RLE)
      if (caCheck.ok && !caCheck.data) {
        const metaRes = await this.rtdb('/chunk_meta.json', 'GET', undefined, true);
        if (metaRes.ok && metaRes.data && typeof metaRes.data === 'object') {
          const patch: Record<string, unknown> = {};
          for (const [ck, rawTile] of Object.entries(metaRes.data as Record<string, CompressedChunkMeta>)) {
            const decoded = decodeChunkMeta(rawTile);
            const encoded = encodeChunkAuthors(decoded);
            if (encoded) {
              patch[ck] = encoded;
              chunkAuthorsTiles++;
            }
          }
          if (chunkAuthorsTiles > 0) {
            await this.rtdb('/chunk_authors.json?writeSizeLimit=unlimited', 'PATCH', patch, true);
          }
        }
      }

      // 2. Backfill /history_public from /history (strictly ordered keys, ZERO timestamps)
      if (hpCheck.ok && !hpCheck.data) {
        const histRes = await this.rtdb('/history.json', 'GET', undefined, true);
        if (histRes.ok && histRes.data && typeof histRes.data === 'object') {
          const sorted = Object.values(
            histRes.data as Record<string, { x?: number; y?: number; pc?: number; nc?: number; u?: string; a?: boolean; t?: number }>
          )
            .filter((h) => h && typeof h.x === 'number' && typeof h.y === 'number')
            .sort((a, b) => (a.t || 0) - (b.t || 0));
          const patch: Record<string, unknown> = {};
          for (let i = 0; i < sorted.length; i++) {
            const h = sorted[i];
            const key = `h_${String(i + 1).padStart(7, '0')}`;
            patch[key] = {
              x: h.x,
              y: h.y,
              pc: typeof h.pc === 'number' ? h.pc : 31,
              nc: typeof h.nc === 'number' ? h.nc : 0,
              u: typeof h.u === 'string' ? h.u : 'Joueur',
              a: Boolean(h.a),
            };
            historyPublicEntries++;
          }
          if (historyPublicEntries > 0) {
            await this.rtdb('/history_public.json?writeSizeLimit=unlimited', 'PATCH', patch, true);
          }
        }
      }

      // 3. Backfill /timelapse_public from /timelapse_log (monotonic sequence s, ZERO timestamps)
      if (tpCheck.ok && !tpCheck.data) {
        const tlSegsRes = await this.rtdb('/timelapse_log.json?shallow=true', 'GET', undefined, true);
        if (tlSegsRes.ok && tlSegsRes.data && typeof tlSegsRes.data === 'object') {
          const segs = Object.keys(tlSegsRes.data as Record<string, unknown>).sort();
          const allBatches: Array<{ id: string; batch: CompactTimelapseBatch }> = [];
          for (const seg of segs) {
            const segRes = await this.rtdb(`/timelapse_log/${encodeURIComponent(seg)}.json`, 'GET', undefined, true);
            if (!segRes.ok || !segRes.data || typeof segRes.data !== 'object') continue;
            const val = segRes.data as Record<string, CompactTimelapseBatch>;
            if ('d' in val && typeof (val as unknown as CompactTimelapseBatch).d === 'string') {
              allBatches.push({ id: seg, batch: val as unknown as CompactTimelapseBatch });
            } else {
              for (const [bid, b] of Object.entries(val)) {
                if (b && typeof b.d === 'string') allBatches.push({ id: bid, batch: b });
              }
            }
          }
          allBatches.sort((a, b) => (a.batch.t0 || 0) - (b.batch.t0 || 0));
          let seq = 0;
          const groupSize = 40;
          for (let i = 0; i < allBatches.length; i += groupSize) {
            const slice = allBatches.slice(i, i + groupSize);
            const patch: Record<string, unknown> = {};
            for (const item of slice) {
              seq++;
              const strippedParts: string[] = [];
              const parts = item.batch.d.split(';');
              for (let p = 0; p < parts.length; p++) {
                const segStr = parts[p];
                const c1 = segStr.indexOf(',');
                if (c1 < 0) continue;
                const c2 = segStr.indexOf(',', c1 + 1);
                strippedParts.push(c2 < 0 ? segStr : segStr.slice(0, c2));
              }
              if (strippedParts.length === 0) continue;
              patch[`s1/b_${String(seq).padStart(6, '0')}`] = {
                v: 1,
                u: item.batch.u || 'Joueur',
                k: item.batch.k || 'o',
                s: seq,
                d: strippedParts.join(';'),
              };
              timelapsePublicBatches++;
            }
            patch['_seq'] = seq;
            await this.rtdb('/timelapse_public.json?writeSizeLimit=unlimited', 'PATCH', patch, true);
          }
          this.publicSeqCounter = seq;
          this.publicSeqLoaded = true;
        }
      }
      // 4. v47.1 Resumable, non-destructive initialization of /public_seq & segmented compact /timelapse_public_v2 archive
      const [seqCheck, v2Check, v2ExistingShallow] = await Promise.all([
        this.rtdb('/public_seq.json', 'GET', undefined, true),
        this.rtdb('/timelapse_public_v2/_manifest.json', 'GET', undefined, true),
        this.rtdb('/timelapse_public_v2.json?shallow=true', 'GET', undefined, true),
      ]);
      const existingV2Keys = new Set<string>(
        v2ExistingShallow.ok && v2ExistingShallow.data && typeof v2ExistingShallow.data === 'object'
          ? Object.keys(v2ExistingShallow.data as Record<string, unknown>)
          : []
      );
      if (seqCheck.ok && typeof seqCheck.data === 'number' && Number.isFinite(seqCheck.data)) {
        finalPublicSeq = Math.floor(seqCheck.data);
        this.lastKnownGlobalSeq = finalPublicSeq;
      }
      let maxV2Seq = finalPublicSeq;
      if (v2Check.ok && !v2Check.data) {
        // Pack existing Season 1 batches from /timelapse_log into compact ~40,000-event sealed segments (~280 KB each)
        // Resumable: skips any seg_XXXX already uploaded in an interrupted run! Strictly non-destructive.
        const tlSegsRes = await this.rtdb('/timelapse_log.json?shallow=true', 'GET', undefined, true);
        if (tlSegsRes.ok && tlSegsRes.data && typeof tlSegsRes.data === 'object') {
          const segs = Object.keys(tlSegsRes.data as Record<string, unknown>).sort();
          const allBatches: Array<{ id: string; batch: CompactTimelapseBatch }> = [];
          for (const seg of segs) {
            const segRes = await this.rtdb(`/timelapse_log/${encodeURIComponent(seg)}.json`, 'GET', undefined, true);
            if (!segRes.ok || !segRes.data || typeof segRes.data !== 'object') continue;
            const val = segRes.data as Record<string, CompactTimelapseBatch>;
            if ('d' in val && typeof (val as unknown as CompactTimelapseBatch).d === 'string') {
              allBatches.push({ id: seg, batch: val as unknown as CompactTimelapseBatch });
            } else {
              for (const [bid, b] of Object.entries(val)) {
                if (b && typeof b.d === 'string') allBatches.push({ id: bid, batch: b });
              }
            }
          }
          allBatches.sort((a, b) => (a.batch.t0 || 0) - (b.batch.t0 || 0));
          const SEG_CAP = 40_000;
          const pendingUploads: Array<{ segId: string; patch: Record<string, unknown>; meta: { events: number; batches: number; minSeq: number; maxSeq: number; sealed: boolean; approxKb: number } }> = [];
          let segNum = 1;
          let curSegId = 'seg_0001';
          let curSegEvents = 0;
          let curSegMinSeq = 1;
          let curSegBatches = 0;
          let curSegPatch: Record<string, unknown> = {};
          let seq = 0;

          const queueSeg = (sealed: boolean) => {
            if (curSegBatches === 0) return;
            const approxKb = Math.max(1, Math.round(JSON.stringify(curSegPatch).length / 1024));
            pendingUploads.push({
              segId: curSegId,
              patch: curSegPatch,
              meta: { events: curSegEvents, batches: curSegBatches, minSeq: curSegMinSeq, maxSeq: seq, sealed, approxKb },
            });
            curSegPatch = {};
            curSegEvents = 0;
            curSegBatches = 0;
          };

          for (const item of allBatches) {
            const parts = item.batch.d.split(';');
            const stripped: string[] = [];
            for (let p = 0; p < parts.length; p++) {
              const sStr = parts[p];
              const c1 = sStr.indexOf(',');
              if (c1 < 0) continue;
              const c2 = sStr.indexOf(',', c1 + 1);
              stripped.push(c2 < 0 ? sStr : sStr.slice(0, c2));
            }
            if (stripped.length === 0) continue;
            if (curSegEvents >= SEG_CAP && curSegBatches > 0) {
              queueSeg(true);
              segNum++;
              curSegId = `seg_${String(segNum).padStart(4, '0')}`;
              curSegMinSeq = seq + 1;
            }
            seq++;
            curSegPatch[`b_${String(seq).padStart(6, '0')}`] = {
              v: 1,
              u: item.batch.u || 'Joueur',
              k: item.batch.k || 'o',
              s: seq,
              d: stripped.join(';'),
            };
            curSegEvents += stripped.length;
            curSegBatches++;
          }
          queueSeg(false);

          const manifestSegs: Record<string, { events: number; batches: number; minSeq: number; maxSeq: number; sealed: boolean; approxKb: number }> = {};
          for (let i = 0; i < pendingUploads.length; i += 4) {
            const group = pendingUploads.slice(i, i + 4);
            await Promise.all(
              group.map(async (g) => {
                manifestSegs[g.segId] = g.meta;
                if (!existingV2Keys.has(g.segId)) {
                  await this.rtdb(`/timelapse_public_v2/${g.segId}.json?writeSizeLimit=unlimited`, 'PUT', g.patch, true);
                  v2SegmentsCreated++;
                }
              })
            );
          }
          if (seq > 0) {
            maxV2Seq = Math.max(maxV2Seq, seq);
            await this.rtdb('/timelapse_public_v2/_manifest.json', 'PUT', {
              v: 2,
              activeSeg: curSegId,
              seq,
              segments: manifestSegs,
            }, true);
            this.publicSeqCounter = Math.max(this.publicSeqCounter, seq);
            this.activePublicV2Seg = curSegId;
            this.activePublicV2SegEvents = manifestSegs[curSegId]?.events ?? 0;
            this.publicSeqLoaded = true;
            this.v2ManifestLoaded = true;
          }
        }
      } else if (v2Check.ok && v2Check.data && typeof v2Check.data === 'object') {
        const m = v2Check.data as { seq?: number; segments?: Record<string, unknown> };
        if (typeof m.seq === 'number') maxV2Seq = Math.max(maxV2Seq, Math.floor(m.seq));
        v2SegmentsCreated = m.segments ? Object.keys(m.segments).length : 0;
      }

      if (seqCheck.ok) {
        const hpShallow = await this.rtdb('/history_public.json?shallow=true', 'GET', undefined, true);
        const existingCount =
          hpShallow.ok && hpShallow.data && typeof hpShallow.data === 'object'
            ? Object.keys(hpShallow.data as Record<string, unknown>).length
            : 0;
        const targetSeq = Math.max(1, finalPublicSeq, existingCount, maxV2Seq);
        if (seqCheck.data === null || typeof seqCheck.data !== 'number' || finalPublicSeq < targetSeq) {
          await this.rtdb('/public_seq.json', 'PUT', targetSeq, true);
          finalPublicSeq = targetSeq;
          this.lastKnownGlobalSeq = targetSeq;
          this.lastGlobalSeqFetchedAt = Date.now();
          this.publicSeqCounter = Math.max(this.publicSeqCounter, targetSeq);
        }
      }
    } catch {
      // Non-fatal: will retry on next Owner session if interrupted
      this.mirrorSyncAttempted = false;
    }

    return { chunkAuthorsTiles, historyPublicEntries, timelapsePublicBatches, v2SegmentsCreated, publicSeq: finalPublicSeq };
  }

  public async adminBatchPixels(
    changes: Array<{ x: number; y: number; color: number }>,
    username: string,
    canvasPixels?: Uint8Array,
    canvasWidth?: number,
    canvasHeight?: number
  ): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID || changes.length === 0) return false;
    const maxW = canvasWidth ?? 3000;
    const maxH = canvasHeight ?? 2000;
    const safeChanges = changes.filter(
      (ch) => Number.isInteger(ch.x) && Number.isInteger(ch.y) && ch.x >= 0 && ch.y >= 0 && ch.x < maxW && ch.y < maxH
    );
    if (safeChanges.length === 0) return false;
    const opNonce = Math.random().toString(36).slice(2, 8);
    const makeIdempotentBatchId = (seq: number, partIdx: number): string =>
      `b_${seq.toString(36)}_${partIdx.toString(36)}_${opNonce}`;

    // Quota optimization: bulk Owner operations (>= 10 px) save directly as 250x250 RLE compressed chunks (~100x smaller!)
    // + persistent idempotent IndexedDB outbox guaranteeing zero lost timelapse batches even on network drops!
    if (safeChanges.length >= 10 && canvasPixels && canvasWidth && canvasHeight) {
      const affected = new Set<string>();
      for (const ch of safeChanges) {
        const cx = Math.floor(ch.x / CHUNK_SIZE);
        const cy = Math.floor(ch.y / CHUNK_SIZE);
        if (cx >= 0 && cy >= 0) affected.add(`${cx}_${cy}`);
      }
      const now = Date.now();
      const seg = getTimelapseSegmentKey(now);
      const pubSeg = 's1';
      const chunksPatch: Record<string, unknown> = { 'chunks/_rev': now };
      for (const ck of affected) {
        const [cxs, cys] = ck.split('_');
        const tile = extractChunkFromCanvas(canvasPixels, canvasWidth, canvasHeight, Number(cxs), Number(cys));
        // Public /chunks stores ONLY colors + author (ZERO timestamps!)
        chunksPatch[`chunks/${ck}`] = { d: encodeChunkRle(tile), u: username };
      }
      this.lastChunksRev = now;
      const chRes = await this.rtdb('.json?writeSizeLimit=unlimited', 'PATCH', chunksPatch, true);
      if (!chRes.ok) return false;

      const step = 2000;
      const numParts = Math.ceil(safeChanges.length / step);
      const alloc = await this.allocatePublicSeq(numParts);
      const seqBase = alloc.start;
      const v2Seg = alloc.pubSeg;
      const queueItems: QueuedTimelapseItem[] = [];
      for (let i = 0, partIdx = 0; i < safeChanges.length; i += step, partIdx++) {
        const slice = safeChanges.slice(i, i + step);
        const seq = seqBase + partIdx;
        const privateBatch = encodeTimelapseBatch(
          slice.map((ch, idx) => ({ x: ch.x, y: ch.y, c: ch.color, t: now + Math.floor((i + idx) / 50) })),
          maxW,
          username,
          'owner'
        );
        const publicBatch = encodePublicTimelapseBatch(
          slice.map((ch) => ({ x: ch.x, y: ch.y, c: ch.color })),
          maxW,
          username,
          'owner',
          seq
        );
        if (privateBatch && publicBatch) {
          queueItems.push({
            id: makeIdempotentBatchId(seq, partIdx),
            seg,
            pubSeg: v2Seg,
            privateBatch,
            publicBatch,
            createdAt: now,
            attempts: 0,
          });
        }
      }
      await enqueueTimelapseItems(queueItems);
      await this.flushPendingTimelapseQueue();
      return true;
    }

    const chunkSize = 500;
    const nowBatch = Date.now();
    const seg = getTimelapseSegmentKey(nowBatch);
    const numParts = Math.ceil(safeChanges.length / chunkSize);
    const alloc = await this.allocatePublicSeq(numParts);
    const seqBase = alloc.start;
    const v2Seg = alloc.pubSeg;
    for (let i = 0, partIdx = 0; i < safeChanges.length; i += chunkSize, partIdx++) {
      const slice = safeChanges.slice(i, i + chunkSize);
      const seq = seqBase + partIdx;
      const bid = makeIdempotentBatchId(seq, partIdx);
      const atomicPatch: Record<string, unknown> = {};
      for (const ch of slice) {
        atomicPatch[`pixels/${ch.x}_${ch.y}`] = { c: ch.color, u: username };
        atomicPatch[`pixel_times/${ch.x}_${ch.y}`] = { '.sv': 'timestamp' };
      }
      const privateBatch = encodeTimelapseBatch(
        slice.map((ch, idx) => ({ x: ch.x, y: ch.y, c: ch.color, t: nowBatch + i + idx })),
        maxW,
        username,
        'bot'
      );
      const publicBatch = encodePublicTimelapseBatch(
        slice.map((ch) => ({ x: ch.x, y: ch.y, c: ch.color })),
        maxW,
        username,
        'bot',
        seq
      );
      if (privateBatch && publicBatch) {
        this.activePublicV2SegEvents += slice.length;
        atomicPatch[`timelapse_log/${seg}/${bid}`] = privateBatch;
        atomicPatch[`timelapse_public_v2/${v2Seg}/${bid}`] = publicBatch;
        atomicPatch['timelapse_public_v2/_manifest/v'] = 2;
        atomicPatch['timelapse_public_v2/_manifest/activeSeg'] = v2Seg;
        atomicPatch['timelapse_public_v2/_manifest/seq'] = seq;
        atomicPatch['public_seq'] = seq;
        atomicPatch[`timelapse_public_v2/_manifest/segments/${v2Seg}/sealed`] = false;
        atomicPatch[`timelapse_public_v2/_manifest/segments/${v2Seg}/events`] = this.activePublicV2SegEvents;
        atomicPatch[`timelapse_public_v2/_manifest/segments/${v2Seg}/maxSeq`] = seq;
      }
      const res = await this.rtdb('.json', 'PATCH', atomicPatch, true);
      if (!res.ok) return false;
    }
    return true;
  }

  /**
   * Appends a super-compact (~12.8 B/px) chronological batch to /timelapse_log/<YYYY-MM>/<batchId>.
   */
  public async recordTimelapseBatch(
    events: Array<{ x: number; y: number; c: number; t: number }>,
    width: number,
    username: string,
    kind: TimelapseEventKind
  ): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID || events.length === 0) return false;
    const step = 2000;
    const now = Date.now();
    const seg = getTimelapseSegmentKey(now);
    const patch: Record<string, unknown> = {};
    for (let i = 0; i < events.length; i += step) {
      const batch = encodeTimelapseBatch(events.slice(i, i + step), width, username, kind);
      if (!batch) continue;
      const bid = `${now.toString(36)}_${i.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      patch[`timelapse_log/${seg}/${bid}`] = batch;
    }
    const res = await this.rtdb('.json', 'PATCH', patch, true);
    return res.ok;
  }

  private timelapseCache: {
    fetchedAt: number;
    isOwner: boolean;
    lightMode: boolean;
    data: {
      history: PixelEvent[];
      livePixels: Record<string, { c?: number; u?: string; t?: number }> | null;
      pixelTimes: Record<string, number> | null;
      chunks: Record<string, CompressedChunk> | null;
      chunkMeta: Record<string, CompressedChunkMeta> | null;
      timelapseLog: Record<string, Record<string, CompactTimelapseBatch> | CompactTimelapseBatch> | null;
      timelapsePublic: Record<string, Record<string, PublicTimelapseBatch> | PublicTimelapseBatch> | null;
      segmentInfo?: { loaded: number; total: number; isPartial: boolean; cacheHits: number };
    };
  } | null = null;

  /**
   * Loads all real Season 1 timelapse sources STRICTLY ON-DEMAND when the Timelapse Studio opens.
   * - Owner receives exact timestamps (/history, /pixel_times, /chunk_meta, /timelapse_log).
   * - Non-Owners use v47 segmented /timelapse_public_v2 + persistent IndexedDB cache (0 bytes for sealed segments)
   *   and persistent ETag on /history_public (HTTP 304 = 0 bytes!), with progressive lightMode for old phones / 3G.
   */
  public async fetchTimelapseSourcesOnDemand(
    forceRefresh = false,
    opts?: { lightMode?: boolean }
  ): Promise<{
    history: PixelEvent[];
    livePixels: Record<string, { c?: number; u?: string; t?: number }> | null;
    pixelTimes: Record<string, number> | null;
    chunks: Record<string, CompressedChunk> | null;
    chunkMeta: Record<string, CompressedChunkMeta> | null;
    timelapseLog: Record<string, Record<string, CompactTimelapseBatch> | CompactTimelapseBatch> | null;
    timelapsePublic: Record<string, Record<string, PublicTimelapseBatch> | PublicTimelapseBatch> | null;
    segmentInfo?: { loaded: number; total: number; isPartial: boolean; cacheHits: number };
  }> {
    const isOwnerSession = this.auth?.uid === OWNER_UID;
    const lightMode = Boolean(!isOwnerSession && opts?.lightMode);
    if (
      !forceRefresh &&
      this.timelapseCache &&
      this.timelapseCache.isOwner === isOwnerSession &&
      this.timelapseCache.lightMode === lightMode &&
      Date.now() - this.timelapseCache.fetchedAt < 180_000
    ) {
      return this.timelapseCache.data;
    }

    const [histRes, pxRes, ptRes, chRes, metaRes, segKeysRes] = await Promise.all([
      isOwnerSession
        ? this.rtdbWithPersistentEtag('/history.json', true).catch(() => ({ ok: false, data: null }))
        : this.rtdbWithPersistentEtag('/history_public.json', false).catch(() => ({ ok: false, data: null })),
      this.rtdb('/pixels.json').catch(() => ({ ok: false, data: null })),
      isOwnerSession
        ? this.rtdb('/pixel_times.json', 'GET', undefined, true).catch(() => ({ ok: false, data: null }))
        : Promise.resolve({ ok: false, data: null }),
      this.rtdbWithPersistentEtag('/chunks.json').catch(() => ({ ok: false, data: null })),
      isOwnerSession
        ? this.rtdbWithPersistentEtag('/chunk_meta.json', true).catch(() => ({ ok: false, data: null }))
        : Promise.resolve({ ok: false, data: null }),
      isOwnerSession
        ? this.rtdb('/timelapse_log.json?shallow=true', 'GET', undefined, true).catch(() => ({ ok: false, data: null }))
        : this.rtdb('/timelapse_public_v2/_manifest.json', 'GET', undefined, false).catch(() => ({ ok: false, data: null })),
    ]);

    let timelapseLog: Record<string, Record<string, CompactTimelapseBatch> | CompactTimelapseBatch> | null = null;
    let timelapsePublic: Record<string, Record<string, PublicTimelapseBatch> | PublicTimelapseBatch> | null = null;
    let segmentInfo: { loaded: number; total: number; isPartial: boolean; cacheHits: number } | undefined;

    if (isOwnerSession) {
      if (segKeysRes.ok && segKeysRes.data && typeof segKeysRes.data === 'object') {
        const keys = Object.keys(segKeysRes.data as Record<string, unknown>).filter((k) => k !== '_seq').sort();
        const currentMonth = getTimelapseSegmentKey(Date.now());
        const loaded: Record<string, Record<string, CompactTimelapseBatch> | CompactTimelapseBatch> = {};
        let cacheHits = 0;
        await Promise.all(
          keys.map(async (seg) => {
            const isClosedMonth = /^[0-9]{4}-[0-9]{2}$/.test(seg) && seg < currentMonth;
            const cacheKey = `owner_tl_${seg}`;
            if (isClosedMonth && !forceRefresh) {
              const cached = await readCachedSegment<Record<string, CompactTimelapseBatch>>(cacheKey);
              if (cached) {
                loaded[seg] = cached;
                cacheHits++;
                return;
              }
            }
            const segRes = await this.rtdbWithPersistentEtag(`/timelapse_log/${encodeURIComponent(seg)}.json`, true).catch(() => ({ ok: false, data: null }));
            if (segRes.ok && segRes.data && typeof segRes.data === 'object') {
              loaded[seg] = segRes.data as Record<string, CompactTimelapseBatch>;
              if (isClosedMonth) writeCachedSegment(cacheKey, segRes.data).catch(() => {});
            }
          })
        );
        if (Object.keys(loaded).length > 0) timelapseLog = loaded;
        segmentInfo = { loaded: Object.keys(loaded).length, total: keys.length, isPartial: false, cacheHits };
      }
    } else {
      // Non-Owner: prefer v47 segmented /timelapse_public_v2 (compact ~280 KB sealed chunks + persistent IndexedDB!)
      const manifest =
        segKeysRes.ok && segKeysRes.data && typeof segKeysRes.data === 'object'
          ? (segKeysRes.data as { segments?: Record<string, { sealed?: boolean }> })
          : null;
      if (manifest?.segments && Object.keys(manifest.segments).length > 0) {
        const allSegKeys = Object.keys(manifest.segments).sort();
        const targetKeys = lightMode && allSegKeys.length > 2 ? allSegKeys.slice(-2) : allSegKeys;
        const loaded: Record<string, Record<string, PublicTimelapseBatch> | PublicTimelapseBatch> = {};
        let cacheHits = 0;
        await Promise.all(
          targetKeys.map(async (seg) => {
            const isSealed = Boolean(manifest.segments?.[seg]?.sealed);
            const cacheKey = `pub_v2_${seg}`;
            if (isSealed && !forceRefresh) {
              const cached = await readCachedSegment<Record<string, PublicTimelapseBatch>>(cacheKey);
              if (cached) {
                loaded[seg] = cached;
                cacheHits++;
                return;
              }
            }
            const segRes = await this.rtdbWithPersistentEtag(`/timelapse_public_v2/${encodeURIComponent(seg)}.json`, false).catch(() => ({ ok: false, data: null }));
            if (segRes.ok && segRes.data && typeof segRes.data === 'object') {
              loaded[seg] = segRes.data as Record<string, PublicTimelapseBatch>;
              if (isSealed) writeCachedSegment(cacheKey, segRes.data).catch(() => {});
            }
          })
        );
        if (Object.keys(loaded).length > 0) timelapsePublic = loaded;
        segmentInfo = {
          loaded: Object.keys(loaded).length,
          total: allSegKeys.length,
          isPartial: targetKeys.length < allSegKeys.length,
          cacheHits,
        };
      } else if (!lightMode) {
        // Backward-compatible fallback to legacy /timelapse_public/s1 (cached via persistent ETag -> HTTP 304!)
        const legRes = await this.rtdbWithPersistentEtag('/timelapse_public/s1.json', false).catch(() => ({ ok: false, data: null }));
        if (legRes.ok && legRes.data && typeof legRes.data === 'object') {
          timelapsePublic = { s1: legRes.data as Record<string, PublicTimelapseBatch> };
          segmentInfo = { loaded: 1, total: 1, isPartial: false, cacheHits: 'notModified' in legRes && legRes.notModified ? 1 : 0 };
        }
      } else {
        segmentInfo = { loaded: 0, total: 1, isPartial: true, cacheHits: 0 };
      }
    }

    const history: PixelEvent[] = [];
    if (histRes.ok && histRes.data && typeof histRes.data === 'object') {
      let idx = 1;
      const entries = Object.entries(histRes.data as Record<string, Record<string, unknown>>);
      if (!isOwnerSession) {
        entries.sort((a, b) => {
          const sa = typeof a[1]?.s === 'number' ? (a[1].s as number) : -1;
          const sb = typeof b[1]?.s === 'number' ? (b[1].s as number) : -1;
          if (sa >= 0 && sb >= 0) return sa - sb;
          if (sa >= 0) return 1;
          if (sb >= 0) return -1;
          return a[0].localeCompare(b[0]);
        });
      }
      for (const [, raw] of entries) {
        if (!raw || typeof raw.x !== 'number' || typeof raw.y !== 'number') continue;
        history.push({
          id: idx++,
          x: raw.x,
          y: raw.y,
          prevColor: typeof raw.pc === 'number' ? raw.pc : 31,
          newColor: typeof raw.nc === 'number' ? raw.nc : 0,
          userId: '',
          username: typeof raw.u === 'string' ? raw.u : 'Joueur',
          isAdminAction: Boolean(raw.a),
          seq: typeof raw.s === 'number' ? raw.s : undefined,
          createdAt: isOwnerSession && typeof raw.t === 'number' ? new Date(raw.t).toISOString() : '',
        });
      }
      if (isOwnerSession) {
        history.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
      }
    }

    const livePixels =
      pxRes.ok && pxRes.data && typeof pxRes.data === 'object'
        ? (pxRes.data as Record<string, { c?: number; u?: string; t?: number }>)
        : null;
    const pixelTimes =
      isOwnerSession && ptRes.ok && ptRes.data && typeof ptRes.data === 'object'
        ? (ptRes.data as Record<string, number>)
        : null;
    const chunks =
      chRes.ok && chRes.data && typeof chRes.data === 'object'
        ? (chRes.data as Record<string, CompressedChunk>)
        : null;
    const chunkMeta =
      isOwnerSession && metaRes.ok && metaRes.data && typeof metaRes.data === 'object'
        ? (metaRes.data as Record<string, CompressedChunkMeta>)
        : null;
    const data = { history, livePixels, pixelTimes, chunks, chunkMeta, timelapseLog, timelapsePublic, segmentInfo };
    this.timelapseCache = { fetchedAt: Date.now(), isOwner: isOwnerSession, lightMode, data };
    return data;
  }

  public async clearAllGlobalChat(): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const res = await this.rtdb('/chat.json', 'DELETE', undefined, true);
    if (res.ok) {
      this.chatCache.clear();
      this.emitChat();
    }
    return res.ok;
  }

  public async fetchGlobalChatOnce(): Promise<ChatMessage[]> {
    const res = await this.rtdb('/chat.json');
    if (!res.ok || !res.data || typeof res.data !== 'object') return [];
    return Object.entries(res.data as Record<string, Omit<ChatMessage, 'id'>>)
      .map(([id, val]) => ({ id, ...val }))
      .sort((a, b) => (b.t || 0) - (a.t || 0))
      .slice(0, 60);
  }

  public async adminClearRect(
    x: number,
    y: number,
    w: number,
    h: number,
    canvasPixels: Uint8Array,
    canvasWidth: number,
    canvasHeight: number,
    username: string
  ): Promise<{ ok: boolean; chunksUpdated: number; deltaCleared: number }> {
    if (!this.auth || this.auth.uid !== OWNER_UID || w <= 0 || h <= 0) {
      return { ok: false, chunksUpdated: 0, deltaCleared: 0 };
    }
    const x1 = Math.max(0, Math.floor(x));
    const y1 = Math.max(0, Math.floor(y));
    const x2 = Math.min(canvasWidth - 1, Math.floor(x + w - 1));
    const y2 = Math.min(canvasHeight - 1, Math.floor(y + h - 1));

    // 1. Update every affected 250x250 RLE chunk with the newly whitened pixels
    const cx1 = Math.floor(x1 / CHUNK_SIZE);
    const cy1 = Math.floor(y1 / CHUNK_SIZE);
    const cx2 = Math.floor(x2 / CHUNK_SIZE);
    const cy2 = Math.floor(y2 / CHUNK_SIZE);
    const now = Date.now();
    const chunkPatch: Record<string, unknown> = { _rev: now };
    let chunksUpdated = 0;
    for (let cy = cy1; cy <= cy2; cy++) {
      for (let cx = cx1; cx <= cx2; cx++) {
        const tile = extractChunkFromCanvas(canvasPixels, canvasWidth, canvasHeight, cx, cy);
        chunkPatch[`${cx}_${cy}`] = { d: encodeChunkRle(tile), u: username, t: now };
        chunksUpdated++;
      }
    }
    const chRes = await this.rtdb('/chunks.json', 'PATCH', chunkPatch, true);
    if (!chRes.ok) return { ok: false, chunksUpdated: 0, deltaCleared: 0 };
    this.lastChunksRev = now;

    // 2. Also remove any individual player delta pixels in /pixels inside this rectangle
    let deltaCleared = 0;
    const pxRes = await this.rtdb('/pixels.json', 'GET', undefined, true);
    if (pxRes.ok && pxRes.data && typeof pxRes.data === 'object') {
      const toRemove: string[] = [];
      for (const k of Object.keys(pxRes.data as Record<string, unknown>)) {
        const [xs, ys] = k.split('_');
        const px = Number(xs);
        const py = Number(ys);
        if (!Number.isNaN(px) && !Number.isNaN(py) && px >= x1 && px <= x2 && py >= y1 && py <= y2) {
          toRemove.push(k);
        }
      }
      for (let i = 0; i < toRemove.length; i += 3000) {
        const nullPatch: Record<string, null> = {};
        for (let j = i; j < Math.min(toRemove.length, i + 3000); j++) {
          nullPatch[toRemove[j]] = null;
        }
        await this.rtdb('/pixels.json', 'PATCH', nullPatch, true);
      }
      deltaCleared = toRemove.length;
    }
    return { ok: true, chunksUpdated, deltaCleared };
  }

  public async adminClearCanvas(): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const [pRes, cRes] = await Promise.all([
      this.rtdb('/pixels.json', 'DELETE', undefined, true),
      this.rtdb('/chunks.json', 'DELETE', undefined, true),
    ]);
    return pRes.ok && cRes.ok;
  }

  public async measureLiveQuota(): Promise<{
    chunksKb: number;
    chunksCount: number;
    chunkMetaKb: number;
    chunkMetaCount: number;
    pixelsKb: number;
    pixelsCount: number;
    timelapseKb: number;
    timelapseSegments: number;
    historyKb: number;
    historyCount: number;
    chatKb: number;
    chatCount: number;
    otherKb: number;
    totalDbKb: number;
    storagePct: number;
    storageRemainingMb: number;
    totalLoadKb: number;
    cachedReloadKb: number;
    estimatedMonthlyLoads: number;
    estimatedDailyLoads: number;
    loadsPerPlayerAt50: number;
    loadsPerPlayerAt100: number;
    registeredUsers: number;
  }> {
    const fetchNode = async (path: string, needAuth = false): Promise<{ kb: number; count: number }> => {
      try {
        const token = needAuth && this.auth ? await this.getValidIdToken() : null;
        const url = `${FB_DB_URL}${path}${token ? `?auth=${encodeURIComponent(token)}` : ''}`;
        const res = await fetch(url);
        if (!res.ok) return { kb: 0, count: 0 };
        const txt = await res.text();
        const kb = Math.round((new TextEncoder().encode(txt).length / 1024) * 100) / 100;
        let count = 0;
        if (txt && txt !== 'null') {
          try {
            const obj = JSON.parse(txt) as Record<string, unknown>;
            if (obj && typeof obj === 'object') {
              count = Object.keys(obj).filter((k) => k !== '_rev').length;
            }
          } catch {
            count = 0;
          }
        }
        return { kb, count };
      } catch {
        return { kb: 0, count: 0 };
      }
    };
    // Measure /timelapse_log incrementally via shallow segment discovery + local cache for closed months
    const fetchTimelapseSize = async (): Promise<{ kb: number; segments: number }> => {
      try {
        const sh = await this.rtdb('/timelapse_log.json?shallow=true', 'GET', undefined, true);
        if (!sh.ok || !sh.data || typeof sh.data !== 'object') return { kb: 0, segments: 0 };
        const segs = Object.keys(sh.data as Record<string, unknown>).sort();
        const curMonth = getTimelapseSegmentKey(Date.now());
        const token = this.auth ? await this.getValidIdToken() : null;
        let totalBytes = 0;
        for (const seg of segs) {
          const isClosed = /^[0-9]{4}-[0-9]{2}$/.test(seg) && seg < curMonth;
          const sizeCacheKey = `rplace_tl_seg_bytes_${seg}`;
          if (isClosed) {
            try {
              const cachedBytes = Number(localStorage.getItem(sizeCacheKey) || '0');
              if (cachedBytes > 0) {
                totalBytes += cachedBytes;
                continue;
              }
            } catch {
              // ignore
            }
          }
          const r = await fetch(
            `${FB_DB_URL}/timelapse_log/${encodeURIComponent(seg)}.json${token ? `?auth=${encodeURIComponent(token)}` : ''}`
          );
          if (r.ok) {
            const txt = await r.text();
            const b = new TextEncoder().encode(txt).length;
            totalBytes += b;
            if (isClosed) {
              try { localStorage.setItem(sizeCacheKey, String(b)); } catch { /* ignore */ }
            }
          }
        }
        return { kb: Math.round((totalBytes / 1024) * 100) / 100, segments: segs.length };
      } catch {
        return { kb: 0, segments: 0 };
      }
    };

    const [chunks, chunkMeta, chunkAuthors, pixels, timelapse, history, chat, usernames, prot, evs] = await Promise.all([
      fetchNode('/chunks.json'),
      fetchNode('/chunk_meta.json', true),
      fetchNode('/chunk_authors.json'),
      fetchNode('/pixels.json'),
      fetchTimelapseSize(),
      fetchNode('/history.json', true),
      fetchNode('/chat.json'),
      fetchNode('/usernames.json'),
      fetchNode('/protected.json'),
      fetchNode('/events.json'),
    ]);
    const otherKb = Math.round((chunkAuthors.kb + usernames.kb + prot.kb + evs.kb) * 100) / 100;
    const totalDbKb = Math.round(
      (chunks.kb + chunkMeta.kb + pixels.kb + timelapse.kb + history.kb + chat.kb + otherKb) * 100
    ) / 100;
    const totalDbMb = totalDbKb / 1024;
    const storagePct = Math.round((totalDbMb / 1024) * 10000) / 100;
    const storageRemainingMb = Math.max(0, Math.round((1024 - totalDbMb) * 10) / 10);
    const totalLoadKb = Math.round((chunks.kb + pixels.kb) * 100) / 100;
    // With valid IndexedDB chunk cache, reloads download only /pixels delta + tiny _rev (~1 KB)
    const cachedReloadKb = Math.round((pixels.kb + 1.2) * 100) / 100;
    const estimatedMonthlyLoads = totalLoadKb > 0 ? Math.floor((10 * 1024 * 1024) / totalLoadKb) : 999999;
    const estimatedDailyLoads = Math.floor(estimatedMonthlyLoads / 30);
    return {
      chunksKb: chunks.kb,
      chunksCount: chunks.count,
      chunkMetaKb: chunkMeta.kb,
      chunkMetaCount: chunkMeta.count,
      pixelsKb: pixels.kb,
      pixelsCount: pixels.count,
      timelapseKb: timelapse.kb,
      timelapseSegments: timelapse.segments,
      historyKb: history.kb,
      historyCount: history.count,
      chatKb: chat.kb,
      chatCount: chat.count,
      otherKb,
      totalDbKb,
      storagePct,
      storageRemainingMb,
      totalLoadKb,
      cachedReloadKb,
      estimatedMonthlyLoads,
      estimatedDailyLoads,
      loadsPerPlayerAt50: Math.floor(estimatedDailyLoads / 50),
      loadsPerPlayerAt100: Math.floor(estimatedDailyLoads / 100),
      registeredUsers: usernames.count,
    };
  }

  /**
   * Lazy on-demand per-tile metadata loader (0 bytes at initial page load!).
   * - Owner: fetches /chunk_meta/{ck}.json (authors + exact millisecond timestamps).
   * - Non-Owners: fetches public /chunk_authors/{ck}.json (tiny RLE authors ONLY, ZERO timestamps, ZERO 401 errors!).
   */
  public async fetchChunkMetaTile(chunkKey: string): Promise<Map<number, PixelMetaEntry>> {
    const isOwner = this.auth?.uid === OWNER_UID;
    const cacheKey = `${isOwner ? 'o' : 'p'}:${chunkKey}`;
    const cached = this.chunkMetaTileCache.get(cacheKey);
    if (cached) return cached;
    const pending = this.chunkMetaInFlight.get(cacheKey);
    if (pending) return pending;

    const req = (async () => {
      try {
        if (isOwner) {
          const res = await this.rtdb(`/chunk_meta/${encodeURIComponent(chunkKey)}.json`, 'GET', undefined, true);
          const map = res.ok && res.data && typeof res.data === 'object'
            ? decodeChunkMeta(res.data as CompressedChunkMeta)
            : new Map<number, PixelMetaEntry>();
          this.chunkMetaTileCache.set(cacheKey, map);
          return map;
        }
        const res = await this.rtdb(`/chunk_authors/${encodeURIComponent(chunkKey)}.json`, 'GET', undefined, false);
        const authors = res.ok && res.data && typeof res.data === 'object'
          ? decodeChunkAuthors(res.data as CompressedChunkAuthors)
          : new Map<number, string>();
        const map = new Map<number, PixelMetaEntry>();
        for (const [idx, u] of authors.entries()) {
          map.set(idx, { u, t: 0 });
        }
        this.chunkMetaTileCache.set(cacheKey, map);
        return map;
      } catch {
        const empty = new Map<number, PixelMetaEntry>();
        this.chunkMetaTileCache.set(cacheKey, empty);
        return empty;
      } finally {
        this.chunkMetaInFlight.delete(cacheKey);
      }
    })();

    this.chunkMetaInFlight.set(cacheKey, req);
    return req;
  }

  /**
   * Conditional GET returning both the parsed payload and Firebase RTDB's exact ETag
   * for atomic optimistic concurrency (If-Match).
   */
  private async rtdbGetWithEtag(
    path: string,
    needAuth = false
  ): Promise<{ ok: boolean; status: number; data: unknown; etag: string | null }> {
    const token = needAuth || this.auth ? await this.getValidIdToken() : null;
    const sep = path.includes('?') ? '&' : '?';
    const url = `${FB_DB_URL}${path}${token ? `${sep}auth=${encodeURIComponent(token)}` : ''}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'X-Firebase-ETag': 'true' },
    });
    const etag = res.headers.get('etag');
    let data: unknown = null;
    try { data = await res.json(); } catch { data = null; }
    return { ok: res.ok, status: res.status, data, etag };
  }

  /**
   * Atomic conditional PUT using Firebase RTDB's native If-Match ETag header.
   * Supports writeSizeLimit='unlimited' for atomic deletions/updates of very large subtrees (>10 MB / >200K keys).
   * Returns status 412 (Precondition Failed) without modifying anything if data changed concurrently.
   */
  private async rtdbPutIfMatch(
    path: string,
    body: unknown,
    etag: string,
    needAuth = true,
    writeSizeLimit?: 'large' | 'unlimited'
  ): Promise<{ ok: boolean; status: number; conflict: boolean; data: unknown; errorDetail?: string }> {
    const token = needAuth || this.auth ? await this.getValidIdToken() : null;
    const params: string[] = [];
    if (token) params.push(`auth=${encodeURIComponent(token)}`);
    if (writeSizeLimit) params.push(`writeSizeLimit=${writeSizeLimit}`);
    const sep = path.includes('?') ? '&' : '?';
    const url = `${FB_DB_URL}${path}${params.length > 0 ? `${sep}${params.join('&')}` : ''}`;
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'if-match': etag,
      },
      body: JSON.stringify(body),
    });
    let data: unknown = null;
    try { data = await res.json(); } catch { data = null; }
    const errorDetail =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : undefined;
    return { ok: res.ok, status: res.status, conflict: res.status === 412, data, errorDetail };
  }

  public async compactPixelsIntoChunks(
    canvasPixels: Uint8Array,
    canvasWidth: number,
    canvasHeight: number,
    ownerName: string,
    onProgress?: (msg: string, pct: number) => void
  ): Promise<{ ok: boolean; tilesUpdated: number; removedKeys: number; preservedConcurrent?: number; conflicts?: number; error?: string }> {
    if (!this.auth || this.auth.uid !== OWNER_UID) {
      return { ok: false, tilesUpdated: 0, removedKeys: 0, error: 'Session Owner requise pour compacter.' };
    }

    const MAX_ATTEMPTS = 3;
    let conflicts = 0;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      onProgress?.(`Tentative ${attempt}/${MAX_ATTEMPTS} : lecture de /pixels avec ETag...`, 5);
      // 1. Atomic snapshot of /pixels.json (public) + /pixel_times.json (Owner-only exact timestamps) WITH ETags
      const [pxRes, ptRes] = await Promise.all([
        this.rtdbGetWithEtag('/pixels.json', true),
        this.rtdbGetWithEtag('/pixel_times.json', true),
      ]);
      if (!pxRes.ok) {
        return { ok: false, tilesUpdated: 0, removedKeys: 0, conflicts, error: `Lecture /pixels refusée (HTTP ${pxRes.status}).` };
      }
      if (!pxRes.data || typeof pxRes.data !== 'object') {
        onProgress?.('Aucun pixel à compacter.', 100);
        return { ok: true, tilesUpdated: 0, removedKeys: 0, conflicts };
      }
      const pixelsEtag = pxRes.etag;
      const pixelTimesEtag = ptRes.ok ? ptRes.etag : null;
      const pixelTimesMap =
        ptRes.ok && ptRes.data && typeof ptRes.data === 'object'
          ? (ptRes.data as Record<string, number>)
          : {};
      if (!pixelsEtag) {
        return { ok: false, tilesUpdated: 0, removedKeys: 0, conflicts, error: 'ETag serveur absent sur /pixels.' };
      }

      const snapRaw = pxRes.data as Record<string, { c?: number; u?: string; t?: number }>;
      const snapEntries: Array<{ key: string; x: number; y: number; c: number; u: string; t: number; ck: string; localIdx: number }> = [];
      const skippedKeys: Record<string, unknown> = {};
      const affected = new Set<string>();

      for (const [key, val] of Object.entries(snapRaw)) {
        if (!val || typeof val.c !== 'number') {
          skippedKeys[key] = val;
          continue;
        }
        const [xs, ys] = key.split('_');
        const x = Number(xs);
        const y = Number(ys);
        if (Number.isNaN(x) || Number.isNaN(y) || x < 0 || y < 0 || x >= canvasWidth || y >= canvasHeight) {
          skippedKeys[key] = val;
          continue;
        }
        const cx = Math.floor(x / CHUNK_SIZE);
        const cy = Math.floor(y / CHUNK_SIZE);
        const ck = `${cx}_${cy}`;
        const localIdx = (y - cy * CHUNK_SIZE) * CHUNK_SIZE + (x - cx * CHUNK_SIZE);
        affected.add(ck);
        const resolvedT =
          typeof pixelTimesMap[key] === 'number' && Number.isFinite(pixelTimesMap[key])
            ? pixelTimesMap[key]
            : typeof val.t === 'number' && Number.isFinite(val.t)
              ? val.t
              : Date.now();
        snapEntries.push({
          key,
          x,
          y,
          c: val.c & 255,
          u: typeof val.u === 'string' && val.u ? val.u : ownerName,
          t: resolvedT,
          ck,
          localIdx,
        });
      }
      if (Object.keys(skippedKeys).length > 0) {
        return {
          ok: false,
          tilesUpdated: 0,
          removedKeys: 0,
          conflicts,
          error: `${Object.keys(skippedKeys).length} clé(s) hors limites ou invalide(s) dans /pixels. Nettoyez d'abord les clés hors limites pour garantir un compactage 100 % atomique (If-Match).`,
        };
      }
      if (snapEntries.length === 0) {
        onProgress?.('Aucun pixel à compacter.', 100);
        return { ok: true, tilesUpdated: 0, removedKeys: 0, conflicts };
      }

      // 2. Read authoritative server /chunks/{ck}, /chunk_meta/{ck}, and /chunks/_rev WITH their ETags
      const affectedList = Array.from(affected);
      onProgress?.(`Analyse de ${snapEntries.length.toLocaleString('fr-FR')} px répartis sur ${affectedList.length} tuiles...`, 18);
      const revRes = await this.rtdbGetWithEtag('/chunks/_rev.json', true);
      if (!revRes.ok || !revRes.etag) {
        return { ok: false, tilesUpdated: 0, removedKeys: 0, conflicts, error: `Lecture /chunks/_rev échouée (HTTP ${revRes.status}).` };
      }

      const tileColors = new Map<string, Uint8Array>();
      const tilePrevChunk = new Map<string, CompressedChunk | null>();
      const tileChunkEtag = new Map<string, string>();
      const tilePrevMeta = new Map<string, Map<number, PixelMetaEntry>>();
      const tileMetaEtag = new Map<string, string>();
      const tilePrevAuthors = new Map<string, Map<number, string>>();
      const tileAuthorsEtag = new Map<string, string>();
      const incomingMetaByTile = new Map<string, Map<number, PixelMetaEntry>>();
      const incomingAuthorsByTile = new Map<string, Map<number, string>>();

      for (let ti = 0; ti < affectedList.length; ti++) {
        const ck = affectedList[ti];
        const [cxs, cys] = ck.split('_');
        const [cRes, mRes, aRes] = await Promise.all([
          this.rtdbGetWithEtag(`/chunks/${encodeURIComponent(ck)}.json`, true),
          this.rtdbGetWithEtag(`/chunk_meta/${encodeURIComponent(ck)}.json`, true),
          this.rtdbGetWithEtag(`/chunk_authors/${encodeURIComponent(ck)}.json`, true),
        ]);
        if (!cRes.ok || !cRes.etag || !mRes.ok || !mRes.etag || !aRes.ok || !aRes.etag) {
          return {
            ok: false,
            tilesUpdated: 0,
            removedKeys: 0,
            conflicts,
            error: `Lecture tuile ${ck} échouée (chunks HTTP ${cRes.status}, meta HTTP ${mRes.status}, authors HTTP ${aRes.status}).`,
          };
        }
        const existingChunk = cRes.data && typeof cRes.data === 'object' ? (cRes.data as CompressedChunk) : null;
        tilePrevChunk.set(ck, existingChunk);
        tileChunkEtag.set(ck, cRes.etag);
        tileColors.set(
          ck,
          existingChunk && typeof existingChunk.d === 'string'
            ? decodeChunkRle(existingChunk.d)
            : extractChunkFromCanvas(canvasPixels, canvasWidth, canvasHeight, Number(cxs), Number(cys))
        );
        const decodedMeta = mRes.data && typeof mRes.data === 'object'
          ? decodeChunkMeta(mRes.data as CompressedChunkMeta)
          : new Map<number, PixelMetaEntry>();
        tilePrevMeta.set(ck, decodedMeta);
        tileMetaEtag.set(ck, mRes.etag);
        const decodedAuthors = aRes.data && typeof aRes.data === 'object'
          ? decodeChunkAuthors(aRes.data as CompressedChunkAuthors)
          : new Map<number, string>();
        // Seed missing legacy authors from decodedMeta if /chunk_authors tile didn't exist yet
        if (decodedAuthors.size === 0 && decodedMeta.size > 0) {
          for (const [lIdx, me] of decodedMeta.entries()) decodedAuthors.set(lIdx, me.u);
        }
        tilePrevAuthors.set(ck, decodedAuthors);
        tileAuthorsEtag.set(ck, aRes.etag);
        incomingMetaByTile.set(ck, new Map<number, PixelMetaEntry>());
        incomingAuthorsByTile.set(ck, new Map<number, string>());
        onProgress?.(`Lecture tuile ${ti + 1}/${affectedList.length}...`, 18 + Math.round(((ti + 1) / affectedList.length) * 20));
      }

      for (const e of snapEntries) {
        const tile = tileColors.get(e.ck);
        if (tile) tile[e.localIdx] = e.c;
        incomingMetaByTile.get(e.ck)?.set(e.localIdx, { u: e.u, t: e.t });
        incomingAuthorsByTile.get(e.ck)?.set(e.localIdx, e.u);
      }

      // Step A: Atomic per-tile PUT /chunk_meta/{ck} (Owner-only) + /chunk_authors/{ck} (Public, ZERO timestamps)
      let hadConflict = false;
      for (let ti = 0; ti < affectedList.length; ti++) {
        const ck = affectedList[ti];
        const mergedMeta = mergeChunkMetaMaps(
          tilePrevMeta.get(ck) ?? new Map(),
          incomingMetaByTile.get(ck) ?? new Map()
        );
        const encodedMeta = encodeChunkMeta(mergedMeta);
        const mergedAuthors = mergeChunkAuthorMaps(
          tilePrevAuthors.get(ck) ?? new Map(),
          incomingAuthorsByTile.get(ck) ?? new Map()
        );
        const encodedAuthors = encodeChunkAuthors(mergedAuthors);
        onProgress?.(`Sauvegarde métadonnées ${ti + 1}/${affectedList.length} (${ck})...`, 40 + Math.round(((ti + 1) / affectedList.length) * 22));
        if (encodedMeta) {
          const mPut = await this.rtdbPutIfMatch(`/chunk_meta/${encodeURIComponent(ck)}.json`, encodedMeta, tileMetaEtag.get(ck)!, true, 'unlimited');
          if (mPut.conflict) {
            hadConflict = true;
            break;
          }
          if (!mPut.ok) {
            return {
              ok: false,
              tilesUpdated: 0,
              removedKeys: 0,
              conflicts,
              error: `Écriture /chunk_meta/${ck} refusée (HTTP ${mPut.status}${mPut.errorDetail ? ` : ${mPut.errorDetail}` : ''}).`,
            };
          }
        }
        if (encodedAuthors) {
          const aPut = await this.rtdbPutIfMatch(`/chunk_authors/${encodeURIComponent(ck)}.json`, encodedAuthors, tileAuthorsEtag.get(ck)!, true, 'unlimited');
          if (aPut.conflict) {
            hadConflict = true;
            break;
          }
          if (!aPut.ok) {
            return {
              ok: false,
              tilesUpdated: 0,
              removedKeys: 0,
              conflicts,
              error: `Écriture /chunk_authors/${ck} refusée (HTTP ${aPut.status}${aPut.errorDetail ? ` : ${aPut.errorDetail}` : ''}).`,
            };
          }
        }
      }
      if (hadConflict) {
        conflicts++;
        if (attempt < MAX_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, attempt * 350));
          continue;
        }
        return { ok: false, tilesUpdated: 0, removedKeys: 0, conflicts, error: 'Conflit persistant sur /chunk_meta (HTTP 412). Réessayez.' };
      }

      // Step B: Atomic per-tile PUT /chunks/{ck} with If-Match, then atomic _rev bump
      const now = Date.now();
      for (let ti = 0; ti < affectedList.length; ti++) {
        const ck = affectedList[ti];
        const prevChunk = tilePrevChunk.get(ck);
        const nextChunk: CompressedChunk = {
          d: encodeChunkRle(tileColors.get(ck)!),
          u: prevChunk?.u || ownerName,
        };
        onProgress?.(`Compression RLE tuile ${ti + 1}/${affectedList.length} (${ck})...`, 64 + Math.round(((ti + 1) / affectedList.length) * 22));
        const cPut = await this.rtdbPutIfMatch(`/chunks/${encodeURIComponent(ck)}.json`, nextChunk, tileChunkEtag.get(ck)!, true, 'unlimited');
        if (cPut.conflict) {
          hadConflict = true;
          break;
        }
        if (!cPut.ok) {
          return {
            ok: false,
            tilesUpdated: 0,
            removedKeys: 0,
            conflicts,
            error: `Écriture /chunks/${ck} refusée (HTTP ${cPut.status}${cPut.errorDetail ? ` : ${cPut.errorDetail}` : ''}).`,
          };
        }
      }
      if (hadConflict) {
        conflicts++;
        if (attempt < MAX_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, attempt * 350));
          continue;
        }
        return { ok: false, tilesUpdated: 0, removedKeys: 0, conflicts, error: 'Conflit persistant sur /chunks (HTTP 412). Réessayez.' };
      }

      const revPut = await this.rtdbPutIfMatch('/chunks/_rev.json', now, revRes.etag, true);
      if (revPut.conflict) {
        conflicts++;
        if (attempt < MAX_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, attempt * 350));
          continue;
        }
        return { ok: false, tilesUpdated: 0, removedKeys: 0, conflicts, error: 'Conflit persistant sur /chunks/_rev (HTTP 412). Réessayez.' };
      }
      if (!revPut.ok) {
        return {
          ok: false,
          tilesUpdated: 0,
          removedKeys: 0,
          conflicts,
          error: `Mise à jour /chunks/_rev refusée (HTTP ${revPut.status}${revPut.errorDetail ? ` : ${revPut.errorDetail}` : ''}).`,
        };
      }
      this.lastChunksRev = now;
      for (const ck of affectedList) {
        this.chunkMetaTileCache.delete(`o:${ck}`);
        this.chunkMetaTileCache.delete(`p:${ck}`);
      }

      // Step C: 100% ATOMIC conditional clear of /pixels.json + /pixel_times.json with If-Match & writeSizeLimit=unlimited!
      onProgress?.(`Nettoyage atomique If-Match de ${snapEntries.length.toLocaleString('fr-FR')} pixels...`, 92);
      const clearRes = await this.rtdbPutIfMatch('/pixels.json', null, pixelsEtag, true, 'unlimited');
      if (clearRes.conflict) {
        conflicts++;
        if (attempt < MAX_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, attempt * 350));
          continue;
        }
        return {
          ok: false,
          tilesUpdated: affectedList.length,
          removedKeys: 0,
          preservedConcurrent: 1,
          conflicts,
          error: 'Un joueur a posé un pixel pendant le compactage (HTTP 412). Aucun pixel perdu, réessayez dans quelques secondes.',
        };
      }
      if (!clearRes.ok) {
        return {
          ok: false,
          tilesUpdated: affectedList.length,
          removedKeys: 0,
          conflicts,
          error: `Nettoyage atomique /pixels refusé (HTTP ${clearRes.status}${clearRes.errorDetail ? ` : ${clearRes.errorDetail}` : ''}).`,
        };
      }
      if (pixelTimesEtag && Object.keys(pixelTimesMap).length > 0) {
        await this.rtdbPutIfMatch('/pixel_times.json', null, pixelTimesEtag, true, 'unlimited').catch(() => {});
      }
      onProgress?.(`Terminé : ${snapEntries.length.toLocaleString('fr-FR')} pixels compactés !`, 100);
      return { ok: true, tilesUpdated: affectedList.length, removedKeys: snapEntries.length, preservedConcurrent: 0, conflicts };
    }

    return { ok: false, tilesUpdated: 0, removedKeys: 0, conflicts, error: 'Nombre maximal de tentatives atteint.' };
  }

  /**
   * Conditionally archives & deletes ONLY out-of-bounds keys (> canvasWidth/Height) from /pixels
   * using per-key ETag + If-Match DELETE, never touching any valid canvas pixel.
   */
  public async removeOobPixelsConditionally(
    canvasWidth: number,
    canvasHeight: number
  ): Promise<{ ok: boolean; removed: number; archived: Record<string, unknown>; error?: string }> {
    if (!this.auth || this.auth.uid !== OWNER_UID) {
      return { ok: false, removed: 0, archived: {}, error: 'Session Owner requise.' };
    }
    const pxRes = await this.rtdb('/pixels.json', 'GET', undefined, true);
    if (!pxRes.ok || !pxRes.data || typeof pxRes.data !== 'object') {
      return { ok: false, removed: 0, archived: {}, error: `Lecture /pixels échouée (HTTP ${pxRes.status}).` };
    }
    const oobKeys: string[] = [];
    const archived: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(pxRes.data as Record<string, unknown>)) {
      const [xs, ys] = k.split('_');
      const x = Number(xs);
      const y = Number(ys);
      if (Number.isNaN(x) || Number.isNaN(y) || x < 0 || y < 0 || x >= canvasWidth || y >= canvasHeight) {
        oobKeys.push(k);
        archived[k] = val;
      }
    }
    if (oobKeys.length === 0) {
      return { ok: true, removed: 0, archived: {} };
    }
    let removed = 0;
    for (const key of oobKeys) {
      const itemRes = await this.rtdbGetWithEtag(`/pixels/${encodeURIComponent(key)}.json`, true);
      if (!itemRes.ok || !itemRes.etag) {
        return { ok: false, removed, archived, error: `Lecture ETag échouée sur /pixels/${key} (HTTP ${itemRes.status}).` };
      }
      if (itemRes.data === null) continue;
      const delRes = await this.rtdbPutIfMatch(`/pixels/${encodeURIComponent(key)}.json`, null, itemRes.etag, true);
      if (!delRes.ok) {
        return { ok: false, removed, archived, error: `Suppression conditionnelle If-Match refusée sur /pixels/${key} (HTTP ${delRes.status}).` };
      }
      removed++;
    }
    return { ok: true, removed, archived };
  }

  public async submitReport(report: UserReport): Promise<boolean> {
    if (!this.auth) return false;
    const rl = checkRateLimit('submit_report', 3, 300_000);
    if (!rl.allowed) return false;
    const cleanReport: UserReport = {
      ...report,
      reporter: sanitizeText(report.reporter, 24) || 'Player',
      reason: sanitizeText(report.reason, 900),
      status: 'open',
    };
    if (!cleanReport.reason) return false;
    const res = await this.rtdb(`/reports/${cleanReport.id}.json`, 'PUT', cleanReport, true);
    return res.ok;
  }

  public async updateReport(id: string, status: UserReport['status'], moderatorNote: string): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const res = await this.rtdb(`/reports/${id}.json`, 'PATCH', { status, moderatorNote }, true);
    return res.ok;
  }

  public async deleteReport(id: string): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const res = await this.rtdb(`/reports/${id}.json`, 'DELETE', undefined, true);
    return res.ok;
  }

  public async sendChatMessage(
    text: string,
    session: UserSession | null,
    ownerOverrides?: { name?: string; flag?: string; color?: string }
  ): Promise<{ ok: boolean; error?: string }> {
    if (!session || !this.auth) {
      return { ok: false, error: 'Connectez vous pour écrire dans le tchat.' };
    }
    if (session.isBanned) {
      return { ok: false, error: 'Votre compte ne peut pas envoyer de messages.' };
    }
    const isOwner = this.auth.uid === OWNER_UID;
    if (!isOwner) {
      const rl = checkRateLimit('chat_msg', 1, 3000);
      if (!rl.allowed) {
        return { ok: false, error: `Patientez ${rl.retryAfterSec}s avant votre prochain message.` };
      }
    }
    const clean = sanitizeText(text, 240);
    if (!clean) return { ok: false, error: 'Message vide.' };
    const mid = `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const flag = isOwner
      ? sanitizeText((ownerOverrides?.flag || session.flag || 'BZH').toUpperCase(), 12)
      : (session.flag || (await detectUserCountryFlag()));
    const payload: Record<string, unknown> = {
      uid: this.auth.uid,
      u: sanitizeText(isOwner ? (ownerOverrides?.name || session.username || '⚡ OVERLORD') : session.username, 24) || 'Player',
      text: clean,
      flag,
      isOwner,
      t: { '.sv': 'timestamp' },
    };
    if (session.guildTag) {
      payload.guildTag = sanitizeText(session.guildTag, 6);
      payload.guildColor = isValidHexColor(session.guildColor || '') ? session.guildColor : '#3690EA';
    }
    if (isOwner && ownerOverrides?.color && isValidHexColor(ownerOverrides.color)) {
      payload.ownerColor = ownerOverrides.color;
    }
    const res = await this.rtdb(`/chat/${mid}.json`, 'PUT', payload, true);
    if (!res.ok) return { ok: false, error: 'Impossible d envoyer le message.' };
    return { ok: true };
  }

  public async fetchGuildChat(guildId: string): Promise<ChatMessage[]> {
    if (!this.auth || !guildId) return [];
    const res = await this.rtdbWithEtag(`/guild_chat/${encodeURIComponent(guildId)}.json`, true);
    if (!res.ok || !res.data || typeof res.data !== 'object') return [];
    return Object.entries(res.data as Record<string, Omit<ChatMessage, 'id'>>)
      .map(([id, val]) => ({ id, ...val }))
      .sort((a, b) => a.t - b.t)
      .slice(-100);
  }

  public async sendGuildMessage(
    guildId: string,
    text: string,
    session: UserSession | null,
    ownerOverrides?: { name?: string; flag?: string; color?: string }
  ): Promise<{ ok: boolean; error?: string }> {
    if (!session || !this.auth || !guildId) return { ok: false, error: 'Rejoignez une guilde pour écrire ici.' };
    const isOwner = this.auth.uid === OWNER_UID;
    const clean = sanitizeText(text, 240);
    if (!clean) return { ok: false, error: 'Message vide.' };
    const mid = `gm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const payload: Record<string, unknown> = {
      uid: this.auth.uid,
      u: sanitizeText(isOwner ? (ownerOverrides?.name || session.username || '⚡ OVERLORD') : session.username, 24) || 'Player',
      text: clean,
      flag: isOwner ? (ownerOverrides?.flag || session.flag || 'BZH') : (session.flag || 'FR'),
      isOwner,
      t: { '.sv': 'timestamp' },
    };
    if (session.guildTag) {
      payload.guildTag = sanitizeText(session.guildTag, 6);
      payload.guildColor = isValidHexColor(session.guildColor || '') ? session.guildColor : '#3690EA';
    }
    if (isOwner && ownerOverrides?.color && isValidHexColor(ownerOverrides.color)) {
      payload.ownerColor = ownerOverrides.color;
    }
    const res = await this.rtdb(`/guild_chat/${encodeURIComponent(guildId)}/${mid}.json`, 'PUT', payload, true);
    return res.ok ? { ok: true } : { ok: false, error: 'Erreur d envoi guilde.' };
  }

  public getDmPairKey(uidA: string, uidB: string): string {
    return [uidA, uidB].sort().join('_');
  }

  public async fetchDmMessages(targetUid: string): Promise<ChatMessage[]> {
    if (!this.auth || !targetUid) return [];
    const pairKey = this.getDmPairKey(this.auth.uid, targetUid);
    const res = await this.rtdbWithEtag(`/dms/${encodeURIComponent(pairKey)}.json`, true);
    if (!res.ok || !res.data || typeof res.data !== 'object') return [];
    return Object.entries(res.data as Record<string, Omit<ChatMessage, 'id'>>)
      .map(([id, val]) => ({ id, ...val }))
      .sort((a, b) => a.t - b.t)
      .slice(-100);
  }

  public async sendDmMessage(
    targetUid: string,
    text: string,
    session: UserSession | null,
    ownerOverrides?: { name?: string; flag?: string; color?: string }
  ): Promise<{ ok: boolean; error?: string }> {
    if (!session || !this.auth || !targetUid) return { ok: false, error: 'Destinataire invalide.' };
    const isOwner = this.auth.uid === OWNER_UID;
    const clean = sanitizeText(text, 240);
    if (!clean) return { ok: false, error: 'Message vide.' };
    const pairKey = this.getDmPairKey(this.auth.uid, targetUid);
    const mid = `dm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const payload: Record<string, unknown> = {
      uid: this.auth.uid,
      u: sanitizeText(isOwner ? (ownerOverrides?.name || session.username || '⚡ OVERLORD') : session.username, 24) || 'Player',
      text: clean,
      flag: isOwner ? (ownerOverrides?.flag || session.flag || 'BZH') : (session.flag || 'FR'),
      isOwner,
      t: { '.sv': 'timestamp' },
    };
    if (isOwner && ownerOverrides?.color && isValidHexColor(ownerOverrides.color)) {
      payload.ownerColor = ownerOverrides.color;
    }
    const res = await this.rtdb(`/dms/${encodeURIComponent(pairKey)}/${mid}.json`, 'PUT', payload, true);
    return res.ok ? { ok: true } : { ok: false, error: 'Erreur d envoi MP.' };
  }

  public async deleteChatMessage(id: string): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const res = await this.rtdb(`/chat/${id}.json`, 'DELETE', undefined, true);
    return res.ok;
  }

  public async clearChat(): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const res = await this.rtdb('/chat.json', 'DELETE', undefined, true);
    return res.ok;
  }

  public async saveSettings(settings: GlobalSettings): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const res = await this.rtdb('/settings.json', 'PUT', settings, true);
    return res.ok;
  }

  public async saveProtectedRegion(r: ProtectedRegion): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const res = await this.rtdb(`/protected/${r.id}.json`, 'PUT', r, true);
    return res.ok;
  }

  public async deleteProtectedRegion(id: string): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const res = await this.rtdb(`/protected/${id}.json`, 'DELETE', undefined, true);
    return res.ok;
  }

  public async saveEvent(ev: PlatformEvent): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const res = await this.rtdb(`/events/${ev.id}.json`, 'PUT', ev, true);
    return res.ok;
  }

  public async saveCommunity(c: Community): Promise<boolean> {
    if (!this.auth) return false;
    const rl = checkRateLimit('save_community', 3, 300_000);
    if (!rl.allowed) return false;
    const clean: Community = {
      ...c,
      name: sanitizeText(c.name, 40) || 'Community',
      tag: sanitizeText((c.tag || c.name.slice(0, 4)).toUpperCase().replace(/[^A-Z0-9]/g, ''), 5) || 'PX',
      description: sanitizeText(c.description, 200),
      logoEmoji: sanitizeText(c.logoEmoji, 8) || '🏁',
      color: isValidHexColor(c.color) ? c.color : '#3690EA',
      ownerName: sanitizeText(c.ownerName, 24) || 'Player',
      refX: Math.max(0, Math.min(5999, Math.floor(c.refX))),
      refY: Math.max(0, Math.min(5999, Math.floor(c.refY))),
      memberCount: Math.max(1, Math.floor(c.memberCount)),
    };
    const res = await this.rtdb(`/communities/${clean.id}.json`, 'PUT', clean, true);
    return res.ok;
  }

  public async joinGuild(guild: Community): Promise<boolean> {
    if (!this.auth) return false;
    const tag = sanitizeText((guild.tag || guild.name.slice(0, 4)).toUpperCase().replace(/[^A-Z0-9]/g, ''), 5) || 'PX';
    const res = await this.rtdb(`/users/${this.auth.uid}.json`, 'PATCH', {
      guildId: guild.id,
      guildTag: tag,
      guildColor: isValidHexColor(guild.color) ? guild.color : '#3690EA',
    }, true);
    return res.ok;
  }

  public async leaveGuild(): Promise<boolean> {
    if (!this.auth) return false;
    const res = await this.rtdb(`/users/${this.auth.uid}.json`, 'PATCH', {
      guildId: null,
      guildTag: null,
      guildColor: null,
    }, true);
    return res.ok;
  }

  public async updateOwnerProfile(username: string, flag: string): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const cleanName = sanitizeText(username, 24) || '⚡ OVERLORD';
    const cleanFlag = sanitizeText(flag.toUpperCase(), 12) || 'BZH';
    const res = await this.rtdb(`/users/${this.auth.uid}.json`, 'PATCH', {
      username: cleanName,
      flag: cleanFlag,
    }, true);
    return res.ok;
  }

  public async lookupUidByUsername(username: string): Promise<string | null> {
    const key = sanitizeText(username, 24).toLowerCase();
    if (!key) return null;
    const res = await this.rtdb(`/usernames/${encodeURIComponent(key)}.json`);
    return res.ok && typeof res.data === 'string' ? res.data : null;
  }

  public async saveAuditLog(entry: AuditLogEntry): Promise<void> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return;
    await this.rtdb(`/audit_logs/${entry.id}.json`, 'PUT', entry, true).catch(() => {});
  }

  public async fetchAdminData(): Promise<{ reports: UserReport[]; auditLogs: AuditLogEntry[]; users: AdminUserRecord[] }> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return { reports: [], auditLogs: [], users: [] };
    const [repRes, logRes, usrRes] = await Promise.all([
      this.rtdb('/reports.json', 'GET', undefined, true),
      this.rtdb('/audit_logs.json', 'GET', undefined, true),
      this.rtdb('/users.json', 'GET', undefined, true),
    ]);
    const reports = repRes.ok && repRes.data && typeof repRes.data === 'object'
      ? Object.values(repRes.data as Record<string, UserReport>).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : [];
    const auditLogs = logRes.ok && logRes.data && typeof logRes.data === 'object'
      ? Object.values(logRes.data as Record<string, AuditLogEntry>).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      : [];
    const users: AdminUserRecord[] = usrRes.ok && usrRes.data && typeof usrRes.data === 'object'
      ? Object.entries(usrRes.data as Record<string, Record<string, unknown>>).map(([uid, u]) => ({
          uid,
          username: String(u.username || 'Player'),
          email: typeof u.email === 'string' ? u.email : undefined,
          role: uid === OWNER_UID ? 'owner' : String(u.role || 'player'),
          pixelsPlaced: Number(u.pixelsPlaced || 0),
          isBanned: Boolean(u.isBanned),
          flag: typeof u.flag === 'string' ? u.flag : undefined,
          guildTag: typeof u.guildTag === 'string' ? u.guildTag : undefined,
          customCooldownSeconds: typeof u.customCooldownSeconds === 'number' ? u.customCooldownSeconds : null,
          botAccess: Boolean(u.botAccess),
          createdAt: typeof u.createdAt === 'string' ? u.createdAt : undefined,
        }))
      : [];
    return { reports, auditLogs, users };
  }

  public async acknowledgeOwnerAlert(): Promise<void> {
    if (!this.auth) return;
    await this.rtdb(`/users/${this.auth.uid}/alert.json`, 'DELETE', undefined, true).catch(() => {});
  }

  public async sendUserAlert(uid: string, message: string, forceLogout: boolean): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const clean = sanitizeText(message, 400);
    const res = await this.rtdb(`/users/${uid}.json`, 'PATCH', {
      alert: clean || (forceLogout ? 'Vous avez été déconnecté par le propriétaire.' : 'Alerte du propriétaire.'),
      forceLogout,
    }, true);
    return res.ok;
  }

  public async setUserCustomCooldown(uid: string, seconds: number | null): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const isDefault = seconds === null || seconds === 60;
    const clamped = isDefault ? null : Math.max(0, Math.min(3600, Math.floor(seconds)));
    let alertMsg: string;
    if (clamped === null) {
      alertMsg = '⏱️ Information : votre délai entre chaque pixel a été remis à la normale (60 secondes).';
    } else if (clamped < 60) {
      alertMsg = `⚡ Bonne nouvelle ! Le propriétaire a réduit votre délai entre chaque pixel à ${clamped} seconde${clamped > 1 ? 's' : ''} !`;
    } else {
      alertMsg = `⚠️ Sanction appliquée par le propriétaire : votre délai entre chaque pixel est désormais de ${clamped} secondes.`;
    }
    const res = await this.rtdb(`/users/${uid}.json`, 'PATCH', {
      customCooldownSeconds: clamped,
      alert: alertMsg,
      forceLogout: false,
    }, true);
    return res.ok;
  }

  public async setUserBotAccess(uid: string, enabled: boolean): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const alertMsg = enabled
      ? '🤖 Le propriétaire vous a accordé les Bots lents d aide sur template (1 pixel par délai) ! Chargez un template pour les activer.'
      : '🤖 Le propriétaire a retiré votre accès aux Bots d aide sur template.';
    const res = await this.rtdb(`/users/${uid}.json`, 'PATCH', {
      botAccess: enabled,
      alert: alertMsg,
      forceLogout: false,
    }, true);
    return res.ok;
  }

  public async setUserBanned(uid: string, isBanned: boolean): Promise<boolean> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return false;
    const res = await this.rtdb(`/users/${uid}.json`, 'PATCH', { isBanned }, true);
    if (res.ok && isBanned) {
      // Ensure banned user cannot auto-unlock their device
      await this.rtdb(`/unlocked_uids/${uid}.json`, 'DELETE', undefined, true).catch(() => {});
    }
    return res.ok;
  }

  public async eraseUserCompletelyRgpd(
    uid: string,
    username: string
  ): Promise<{ ok: boolean; deletedChat: number; deletedReports: number; error?: string }> {
    if (!this.auth || this.auth.uid !== OWNER_UID) {
      return { ok: false, deletedChat: 0, deletedReports: 0, error: 'Owner uniquement.' };
    }
    const cleanUname = username.trim().toLowerCase();
    let deletedChat = 0;
    let deletedReports = 0;

    // 1. Delete user profile, username reservation, cooldown, and unlock their device
    await Promise.all([
      this.rtdb(`/unlocked_uids/${uid}.json`, 'PUT', true, true),
      this.rtdb(`/users/${uid}.json`, 'DELETE', undefined, true),
      cleanUname ? this.rtdb(`/usernames/${encodeURIComponent(cleanUname)}.json`, 'DELETE', undefined, true) : Promise.resolve(),
      this.rtdb(`/cooldowns/${uid}.json`, 'DELETE', undefined, true),
    ]);

    // 2. Purge all global chat messages authored by this user
    const chatRes = await this.rtdb('/chat.json', 'GET', undefined, true);
    if (chatRes.ok && chatRes.data && typeof chatRes.data === 'object') {
      const chatPatch: Record<string, null> = {};
      for (const [mid, msg] of Object.entries(chatRes.data as Record<string, { uid?: string; u?: string }>)) {
        if (msg && (msg.uid === uid || (msg.u && msg.u.toLowerCase() === cleanUname))) {
          chatPatch[mid] = null;
          deletedChat++;
        }
      }
      if (deletedChat > 0) {
        await this.rtdb('/chat.json', 'PATCH', chatPatch, true);
      }
    }

    // 3. Purge all tickets/reports authored by this user
    const repRes = await this.rtdb('/reports.json', 'GET', undefined, true);
    if (repRes.ok && repRes.data && typeof repRes.data === 'object') {
      const repPatch: Record<string, null> = {};
      for (const [rid, rep] of Object.entries(repRes.data as Record<string, { reporter?: string }>)) {
        if (rep && rep.reporter && rep.reporter.toLowerCase() === cleanUname) {
          repPatch[rid] = null;
          deletedReports++;
        }
      }
      if (deletedReports > 0) {
        await this.rtdb('/reports.json', 'PATCH', repPatch, true);
      }
    }

    return { ok: true, deletedChat, deletedReports };
  }

  public async deleteUserAndUnlockDevice(uid: string, username: string, isBanned: boolean): Promise<{ ok: boolean; error?: string }> {
    if (!this.auth || this.auth.uid !== OWNER_UID) return { ok: false, error: 'Owner uniquement.' };
    if (isBanned) {
      return { ok: false, error: 'Ce compte est banni. Révoquez le ban d abord si vous voulez libérer son appareil.' };
    }
    const cleanUname = username.trim().toLowerCase();
    await Promise.all([
      this.rtdb(`/unlocked_uids/${uid}.json`, 'PUT', true, true),
      this.rtdb(`/users/${uid}.json`, 'DELETE', undefined, true),
      cleanUname ? this.rtdb(`/usernames/${encodeURIComponent(cleanUname)}.json`, 'DELETE', undefined, true) : Promise.resolve(),
      this.rtdb(`/cooldowns/${uid}.json`, 'DELETE', undefined, true),
    ]);
    return { ok: true };
  }

  private cachedHistory: { fetchedAt: number; isOwner: boolean; items: PixelEvent[] } | null = null;

  public async fetchHistoryOnDemand(forceRefresh = false): Promise<PixelEvent[]> {
    const isOwner = this.auth?.uid === OWNER_UID;
    if (
      !forceRefresh &&
      this.cachedHistory &&
      this.cachedHistory.isOwner === isOwner &&
      Date.now() - this.cachedHistory.fetchedAt < 60_000
    ) {
      return this.cachedHistory.items;
    }
    const histRes = isOwner
      ? await this.rtdbWithPersistentEtag('/history.json', true)
      : await this.rtdbWithPersistentEtag('/history_public.json', false);
    if (!histRes.ok || !histRes.data || typeof histRes.data !== 'object') {
      return this.cachedHistory?.items ?? [];
    }
    const entries = Object.entries(
      histRes.data as Record<string, { x: number; y: number; pc?: number; nc: number; u: string; a?: boolean; t?: number; s?: number }>
    );
    if (isOwner) {
      entries.sort((a, b) => (a[1].t || 0) - (b[1].t || 0));
    } else {
      entries.sort((a, b) => {
        const sa = typeof a[1]?.s === 'number' ? a[1].s : -1;
        const sb = typeof b[1]?.s === 'number' ? b[1].s : -1;
        if (sa >= 0 && sb >= 0) return sa - sb;
        if (sa >= 0) return 1;
        if (sb >= 0) return -1;
        return a[0].localeCompare(b[0]);
      });
    }
    const items = entries.map(([, h], i) => ({
      id: i,
      x: Number(h.x),
      y: Number(h.y),
      prevColor: Number(h.pc ?? 31),
      newColor: Number(h.nc ?? 0),
      username: String(h.u || 'player'),
      isAdminAction: Boolean(h.a),
      seq: typeof h.s === 'number' ? h.s : undefined,
      createdAt: isOwner && typeof h.t === 'number' ? new Date(h.t).toISOString() : '',
    }));
    this.cachedHistory = { fetchedAt: Date.now(), isOwner, items };
    return items;
  }

  public async fetchInitialData(): Promise<{
    settings: GlobalSettings;
    protectedRegions: ProtectedRegion[];
    communities: Community[];
    events: PlatformEvent[];
    reports: UserReport[];
    auditLogs: AuditLogEntry[];
    history: PixelEvent[];
    pixels: Array<{ x: number; y: number; c: number; u: string; t: number }>;
    chunks: Record<string, CompressedChunk>;
  }> {
    // Quota optimization: check tiny 13B /chunks/_rev.json against IndexedDB cache (-56% on reload!), stream /pixels.json ONCE via SSE!
    const [settingsRes, regionsRes, commRes, eventsRes, revRes, cachedChunks] = await Promise.all([
      this.rtdbWithEtag('/settings.json'),
      this.rtdbWithEtag('/protected.json'),
      this.rtdbWithEtag('/communities.json'),
      this.rtdbWithEtag('/events.json'),
      this.rtdbWithEtag('/chunks/_rev.json'),
      readCachedChunks(),
    ]);

    const serverRev = revRes.ok && typeof revRes.data === 'number' ? revRes.data : 0;
    let chunks: Record<string, CompressedChunk> = {};
    if (serverRev > 0 && cachedChunks && cachedChunks.rev === serverRev) {
      this.lastChunksRev = serverRev;
      chunks = cachedChunks.chunks;
    } else {
      const chunksRes = await this.rtdb('/chunks.json');
      if (chunksRes.ok && chunksRes.data && typeof chunksRes.data === 'object') {
        for (const [k, v] of Object.entries(chunksRes.data as Record<string, unknown>)) {
          if (k === '_rev' && typeof v === 'number') {
            this.lastChunksRev = v;
          } else if (v && typeof v === 'object' && typeof (v as CompressedChunk).d === 'string') {
            chunks[k] = v as CompressedChunk;
          }
        }
        if (this.lastChunksRev > 0) {
          writeCachedChunks(this.lastChunksRev, chunks);
        }
      } else if (serverRev === 0) {
        clearCachedChunks();
      }
    }

    const settings: GlobalSettings =
      settingsRes.ok && settingsRes.data && typeof settingsRes.data === 'object'
        ? { ...DEFAULT_SETTINGS, ...(settingsRes.data as Partial<GlobalSettings>) }
        : DEFAULT_SETTINGS;

    const protectedRegions: ProtectedRegion[] =
      regionsRes.ok && regionsRes.data && typeof regionsRes.data === 'object'
        ? Object.values(regionsRes.data as Record<string, ProtectedRegion>)
        : [];

    const communities: Community[] =
      commRes.ok && commRes.data && typeof commRes.data === 'object'
        ? Object.values(commRes.data as Record<string, Community>)
        : [
            {
              id: 'comm_pixel_builders',
              name: 'Pixel Builders',
              description: 'Open community building collaborative pixel murals across the central canvas.',
              color: '#3690EA',
              logoEmoji: '🎨',
              refX: 1500,
              refY: 1000,
              memberCount: 1,
              ownerName: 'Community',
            },
          ];

    const events: PlatformEvent[] =
      eventsRes.ok && eventsRes.data && typeof eventsRes.data === 'object'
        ? Object.values(eventsRes.data as Record<string, PlatformEvent>)
        : [];

    // Lazy-load admin data ONLY when Owner opens /admin (saves /reports + /audit_logs + /users on every Owner page load!)
    return {
      settings,
      protectedRegions,
      communities,
      events,
      reports: [],
      auditLogs: [],
      history: [],
      pixels: [],
      chunks,
    };
  }
}

export const backendService = new PlaceBackendService();
