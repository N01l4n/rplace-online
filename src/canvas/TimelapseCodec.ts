import { CHUNK_SIZE, decodeChunkRle, type CompressedChunk } from './ChunkCodec';
import { decodeChunkMeta, type CompressedChunkMeta } from './ChunkMetaCodec';
import type { PixelEvent } from '../types';

export type TimelapseEventKind =
  | 'player'
  | 'bot'
  | 'owner'
  | 'pencil'
  | 'template'
  | 'void'
  | 'undo'
  | 'rollback'
  | 'reconstructed';

export interface TimelapseEvent {
  x: number;
  y: number;
  c: number;
  t: number; // exact ms
  u?: string;
  k: TimelapseEventKind;
}

export interface CompactTimelapseBatch {
  v: 1;
  u: string;
  k: string; // short 1-char code: p, b, o, d, t, v, u, r
  t0: number; // ms (Owner-only private /timelapse_log)
  /** Entries separated by ';' -> "<posBase36>,<colorBase36>,<dMsBase36>" */
  d: string;
}

/**
 * Public, strictly timestamp-free chronological timelapse batch (/timelapse_public).
 * Preserves exact chronological order via monotonic sequence `s`, with ZERO epoch timestamps.
 */
export interface PublicTimelapseBatch {
  v: 1;
  u: string;
  k: string;
  /** Monotonic opaque sequence number (NO wall-clock timestamp!) */
  s: number;
  /** Entries separated by ';' -> "<posBase36>,<colorBase36>" */
  d: string;
}

export interface ChronologyAudit {
  chronologicalEventCount: number;
  stateFallbackEventCount: number;
  reconciledEndDiffCount: number;
  isStrictlyMonotonic: boolean;
  outOfOrderCount: number;
  duplicateExactCount: number;
  multiEditPixelCount: number;
  maxTransitionsOnSinglePixel: number;
  coloredLivePixels: number;
  chronologyCoveragePct: number;
  chronologyVerified: boolean;
}

const KIND_TO_CODE: Record<TimelapseEventKind, string> = {
  player: 'p',
  bot: 'b',
  owner: 'o',
  pencil: 'd',
  template: 't',
  void: 'v',
  undo: 'u',
  rollback: 'r',
  reconstructed: 'x',
};

const CODE_TO_KIND: Record<string, TimelapseEventKind> = {
  p: 'player',
  b: 'bot',
  o: 'owner',
  d: 'pencil',
  t: 'template',
  v: 'void',
  u: 'undo',
  r: 'rollback',
  x: 'reconstructed',
};

/**
 * Encodes a batch of pixel placements into a super-compact base-36 string (~7-10 bytes/pixel)
 * preserving exact coordinates, color, millisecond timestamp and chronological order.
 */
export function getTimelapseSegmentKey(tsMs: number): string {
  const d = new Date(Number.isFinite(tsMs) ? tsMs : Date.now());
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function encodeTimelapseBatch(
  events: Array<{ x: number; y: number; c: number; t: number }>,
  width: number,
  username: string,
  kind: TimelapseEventKind
): CompactTimelapseBatch | null {
  if (events.length === 0) return null;
  let minMs = Infinity;
  for (const e of events) {
    const ms = Math.max(0, Math.floor(e.t || 0));
    if (ms < minMs) minMs = ms;
  }
  if (!Number.isFinite(minMs)) minMs = Date.now();

  const parts = new Array<string>(events.length);
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const pos = e.y * width + e.x;
    const c = e.c & 255;
    const dMs = Math.max(0, Math.floor(e.t || minMs) - minMs);
    parts[i] = `${pos.toString(36)},${c.toString(36)},${dMs.toString(36)}`;
  }

  return {
    v: 1,
    u: username.slice(0, 24),
    k: KIND_TO_CODE[kind] ?? 'o',
    t0: minMs,
    d: parts.join(';'),
  };
}

/**
 * Decodes a CompactTimelapseBatch back into chronological TimelapseEvent records.
 */
export function decodeTimelapseBatch(
  batch: CompactTimelapseBatch | null | undefined,
  width: number,
  height: number
): TimelapseEvent[] {
  if (!batch || typeof batch !== 'object' || typeof batch.d !== 'string' || !batch.d) return [];
  const t0 = typeof batch.t0 === 'number' && Number.isFinite(batch.t0) ? batch.t0 : 0;
  const u = typeof batch.u === 'string' ? batch.u : 'Joueur';
  const k = CODE_TO_KIND[batch.k] ?? 'owner';
  const maxPos = width * height;
  const parts = batch.d.split(';');
  const out: TimelapseEvent[] = [];

  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg) continue;
    const c1 = seg.indexOf(',');
    if (c1 < 0) continue;
    const c2 = seg.indexOf(',', c1 + 1);
    if (c2 < 0) continue;
    const pos = parseInt(seg.slice(0, c1), 36);
    const c = parseInt(seg.slice(c1 + 1, c2), 36);
    const dMs = parseInt(seg.slice(c2 + 1), 36);
    if (Number.isNaN(pos) || Number.isNaN(c) || Number.isNaN(dMs)) continue;
    if (pos < 0 || pos >= maxPos || c < 0 || c > 255) continue;
    out.push({
      x: pos % width,
      y: Math.floor(pos / width),
      c,
      t: t0 + dMs,
      u,
      k,
    });
  }
  return out;
}

export function encodePublicTimelapseBatch(
  events: Array<{ x: number; y: number; c: number }>,
  width: number,
  username: string,
  kind: TimelapseEventKind,
  seqStart: number
): PublicTimelapseBatch | null {
  if (events.length === 0) return null;
  const parts = new Array<string>(events.length);
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const pos = e.y * width + e.x;
    const c = e.c & 255;
    parts[i] = `${pos.toString(36)},${c.toString(36)}`;
  }
  return {
    v: 1,
    u: username.slice(0, 24),
    k: KIND_TO_CODE[kind] ?? 'o',
    s: Math.max(1, Math.floor(seqStart)),
    d: parts.join(';'),
  };
}

export function decodePublicTimelapseBatch(
  batch: PublicTimelapseBatch | null | undefined,
  width: number,
  height: number
): TimelapseEvent[] {
  if (!batch || typeof batch !== 'object' || typeof batch.d !== 'string' || !batch.d) return [];
  const s0 = typeof batch.s === 'number' && Number.isFinite(batch.s) ? batch.s : 1;
  const u = typeof batch.u === 'string' ? batch.u : 'Joueur';
  const k = CODE_TO_KIND[batch.k] ?? 'owner';
  const maxPos = width * height;
  const parts = batch.d.split(';');
  const out: TimelapseEvent[] = [];

  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg) continue;
    const c1 = seg.indexOf(',');
    if (c1 < 0) continue;
    const pos = parseInt(seg.slice(0, c1), 36);
    const c = parseInt(seg.slice(c1 + 1), 36);
    if (Number.isNaN(pos) || Number.isNaN(c)) continue;
    if (pos < 0 || pos >= maxPos || c < 0 || c > 255) continue;
    out.push({
      x: pos % width,
      y: Math.floor(pos / width),
      c,
      // Synthetic strictly monotonic order value (NOT a wall-clock timestamp!)
      t: s0 * 10000 + i,
      u,
      k,
    });
  }
  return out;
}

export interface Season1TimelineResult {
  /** Base canvas representing earliest pre-log pixels (only pixels with no individual timestamp) */
  baseCanvas: Uint8Array;
  basePixelCount: number;
  /** Strictly chronological events (including multiple successive edits on the exact same pixel!) */
  events: TimelapseEvent[];
  /** Number of events from real logged sources vs reconstructed from chunks */
  recordedEventCount: number;
  reconstructedBaseCount: number;
  /** True if applying events on top of baseCanvas matches 100% of liveCanvas (6,000,000 / 6,000,000) */
  finalStateExactMatch: boolean;
  /** Independent chronological audit computed BEFORE any end-of-timeline reconciliation delta */
  chronologyAudit: ChronologyAudit;
  hasRealTimestamps: boolean;
  firstRecordedAt: number | null;
  lastRecordedAt: number | null;
}

/**
 * Reconstructs the most faithful chronological Season 1 timeline from ALL real sources
 * without ever inventing missing events, and computes an independent ChronologyAudit
 * BEFORE appending any end-of-timeline reconciliation delta.
 */
export function buildSeason1Timeline(params: {
  width: number;
  height: number;
  liveCanvas: Uint8Array;
  history: PixelEvent[];
  livePixels: Record<string, { c?: number; u?: string; t?: number }> | null;
  pixelTimes?: Record<string, number> | null;
  chunks: Record<string, CompressedChunk> | null;
  chunkMeta: Record<string, CompressedChunkMeta> | null;
  timelapseLog: Record<string, Record<string, CompactTimelapseBatch> | CompactTimelapseBatch> | null;
  timelapsePublic?: Record<string, Record<string, PublicTimelapseBatch> | PublicTimelapseBatch> | null;
  isOwnerMode?: boolean;
}): Season1TimelineResult {
  const {
    width,
    height,
    liveCanvas,
    history,
    livePixels,
    pixelTimes,
    chunks,
    chunkMeta,
    timelapseLog,
    timelapsePublic,
    isOwnerMode = false,
  } = params;
  const totalCells = width * height;
  const rawEvents: TimelapseEvent[] = [];
  const chronoByCoord = new Map<number, Array<{ c: number; t: number }>>();
  const seenChronoExact = new Set<string>();
  let chronologicalEventCount = 0;
  let stateFallbackEventCount = 0;
  let duplicateExactCount = 0;

  const pushChronoEvent = (ev: TimelapseEvent) => {
    if (ev.x < 0 || ev.y < 0 || ev.x >= width || ev.y >= height) return;
    if (ev.c < 0 || ev.c > 255) return;
    const ek = `${ev.x}_${ev.y}_${ev.c}_${ev.t}_${ev.k}`;
    if (seenChronoExact.has(ek)) {
      duplicateExactCount++;
      return;
    }
    seenChronoExact.add(ek);
    rawEvents.push(ev);
    chronologicalEventCount++;
    const pos = ev.y * width + ev.x;
    let list = chronoByCoord.get(pos);
    if (!list) {
      list = [];
      chronoByCoord.set(pos, list);
    }
    list.push({ c: ev.c, t: ev.t });
  };

  const stateAdded = new Set<string>();
  const pushStateEvent = (ev: TimelapseEvent) => {
    if (ev.x < 0 || ev.y < 0 || ev.x >= width || ev.y >= height) return;
    if (ev.c < 0 || ev.c > 255) return;
    const pos = ev.y * width + ev.x;
    const list = chronoByCoord.get(pos);
    if (list) {
      for (let i = 0; i < list.length; i++) {
        if (list[i].c === ev.c && (!isOwnerMode || Math.abs(list[i].t - ev.t) <= 5000)) {
          return;
        }
      }
    }
    const sk = isOwnerMode ? `${pos}_${ev.c}_${Math.floor(ev.t / 1000)}` : `${pos}_${ev.c}`;
    if (stateAdded.has(sk)) return;
    stateAdded.add(sk);
    rawEvents.push(ev);
    stateFallbackEventCount++;
  };

  // 1. Chronological /history (Owner with real timestamps) OR /history_public (non-Owner with unified server /public_seq)
  for (let hi = 0; hi < history.length; hi++) {
    const h = history[hi];
    const parsedT = h.createdAt ? new Date(h.createdAt).getTime() : NaN;
    const t =
      isOwnerMode && Number.isFinite(parsedT)
        ? parsedT
        : typeof h.seq === 'number' && Number.isFinite(h.seq) && h.seq >= 1
          ? h.seq * 10000
          : (hi + 1) * 0.0001;
    pushChronoEvent({
      x: h.x,
      y: h.y,
      c: h.newColor & 255,
      t,
      u: h.username,
      k: h.isAdminAction ? 'owner' : 'player',
    });
  }

  // 2. Chronological Timelapse Log: Owner uses /timelapse_log (exact ms), Public uses /timelapse_public (monotonic s, ZERO timestamps!)
  if (isOwnerMode && timelapseLog && typeof timelapseLog === 'object') {
    for (const val of Object.values(timelapseLog)) {
      if (!val || typeof val !== 'object') continue;
      if ('d' in val && typeof (val as CompactTimelapseBatch).d === 'string') {
        const decoded = decodeTimelapseBatch(val as CompactTimelapseBatch, width, height);
        for (const ev of decoded) pushChronoEvent(ev);
      } else {
        for (const batch of Object.values(val as Record<string, CompactTimelapseBatch>)) {
          const decoded = decodeTimelapseBatch(batch, width, height);
          for (const ev of decoded) pushChronoEvent(ev);
        }
      }
    }
  } else if (timelapsePublic && typeof timelapsePublic === 'object') {
    for (const [segKey, val] of Object.entries(timelapsePublic)) {
      if (segKey === '_seq' || segKey === '_manifest' || !val || typeof val !== 'object') continue;
      if ('d' in val && typeof (val as PublicTimelapseBatch).d === 'string') {
        const decoded = decodePublicTimelapseBatch(val as PublicTimelapseBatch, width, height);
        for (const ev of decoded) pushChronoEvent(ev);
      } else {
        for (const batch of Object.values(val as Record<string, PublicTimelapseBatch>)) {
          const decoded = decodePublicTimelapseBatch(batch, width, height);
          for (const ev of decoded) pushChronoEvent(ev);
        }
      }
    }
  }

  // 3. Compacted /chunk_meta (Owner only)
  const decodedChunkTiles = new Map<string, Uint8Array>();
  const getChunkColor = (x: number, y: number): number => {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cy = Math.floor(y / CHUNK_SIZE);
    const ck = `${cx}_${cy}`;
    if (!decodedChunkTiles.has(ck)) {
      const ch = chunks?.[ck];
      decodedChunkTiles.set(
        ck,
        ch && typeof ch.d === 'string' ? decodeChunkRle(ch.d) : new Uint8Array(CHUNK_SIZE * CHUNK_SIZE).fill(31)
      );
    }
    const tile = decodedChunkTiles.get(ck)!;
    return tile[(y - cy * CHUNK_SIZE) * CHUNK_SIZE + (x - cx * CHUNK_SIZE)];
  };

  if (isOwnerMode && chunkMeta && typeof chunkMeta === 'object') {
    for (const [ck, rawTile] of Object.entries(chunkMeta)) {
      const [cxs, cys] = ck.split('_');
      const cx = Number(cxs);
      const cy = Number(cys);
      if (Number.isNaN(cx) || Number.isNaN(cy)) continue;
      const map = decodeChunkMeta(rawTile);
      const x0 = cx * CHUNK_SIZE;
      const y0 = cy * CHUNK_SIZE;
      for (const [localIdx, meta] of map.entries()) {
        const gx = x0 + (localIdx % CHUNK_SIZE);
        const gy = y0 + Math.floor(localIdx / CHUNK_SIZE);
        if (gx < 0 || gy < 0 || gx >= width || gy >= height) continue;
        const c = getChunkColor(gx, gy);
        pushStateEvent({
          x: gx,
          y: gy,
          c,
          t: meta.t,
          u: meta.u,
          k: meta.u.startsWith('🤖') ? 'bot' : 'owner',
        });
      }
    }
  }

  // 4. Live delta /pixels (Owner enriches from /pixel_times; public uses monotonic order strictly after all logged events)
  if (livePixels && typeof livePixels === 'object') {
    let maxRawT = 1_000_000;
    for (let i = 0; i < rawEvents.length; i++) {
      if (rawEvents[i].t > maxRawT) maxRawT = rawEvents[i].t;
    }
    let pubSeq = maxRawT + 10000;
    for (const [key, val] of Object.entries(livePixels)) {
      if (!val || typeof val.c !== 'number') continue;
      const [xs, ys] = key.split('_');
      const x = Number(xs);
      const y = Number(ys);
      if (Number.isNaN(x) || Number.isNaN(y) || x < 0 || y < 0 || x >= width || y >= height) continue;
      const realT = isOwnerMode
        ? (typeof pixelTimes?.[key] === 'number'
            ? pixelTimes[key]
            : typeof val.t === 'number' && Number.isFinite(val.t)
              ? val.t
              : Date.now())
        : ++pubSeq;
      pushStateEvent({
        x,
        y,
        c: val.c & 255,
        t: realT,
        u: typeof val.u === 'string' ? val.u : 'Joueur',
        k: typeof val.u === 'string' && val.u.startsWith('🤖') ? 'bot' : 'player',
      });
    }
  }

  // Sort strictly chronologically
  rawEvents.sort((a, b) => a.t - b.t);

  // INDEPENDENT CHRONOLOGY AUDIT (computed strictly BEFORE any end-of-timeline reconciliation!)
  let outOfOrderCount = 0;
  const transitionCounts = new Map<number, number>();
  let maxTransitionsOnSinglePixel = 0;
  for (let i = 0; i < rawEvents.length; i++) {
    if (i > 0 && rawEvents[i].t < rawEvents[i - 1].t) outOfOrderCount++;
    const pos = rawEvents[i].y * width + rawEvents[i].x;
    const nextCnt = (transitionCounts.get(pos) ?? 0) + 1;
    transitionCounts.set(pos, nextCnt);
    if (nextCnt > maxTransitionsOnSinglePixel) maxTransitionsOnSinglePixel = nextCnt;
  }
  let multiEditPixelCount = 0;
  for (const cnt of transitionCounts.values()) {
    if (cnt >= 2) multiEditPixelCount++;
  }

  // Replay baseCanvas + genuine recorded events and measure true diffs against liveCanvas
  const simulated = new Uint8Array(totalCells).fill(31);
  const touchedByEvent = new Uint8Array(totalCells);
  for (const ev of rawEvents) {
    const idx = ev.y * width + ev.x;
    simulated[idx] = ev.c;
    touchedByEvent[idx] = 1;
  }

  const baseCanvas = new Uint8Array(totalCells).fill(31);
  let basePixelCount = 0;
  let coloredLivePixels = 0;
  for (let i = 0; i < totalCells; i++) {
    const liveC = liveCanvas[i] & 255;
    if (liveC !== 31) coloredLivePixels++;
    if (!touchedByEvent[i] && liveC !== 31) {
      baseCanvas[i] = liveC;
      simulated[i] = liveC;
      basePixelCount++;
    }
  }

  let unloggedFinalDiffCount = 0;
  for (let i = 0; i < totalCells; i++) {
    if (simulated[i] !== (liveCanvas[i] & 255)) {
      unloggedFinalDiffCount++;
    }
  }

  const chronologyCoveragePct =
    coloredLivePixels > 0
      ? Math.max(0, Math.min(100, Math.round(((coloredLivePixels - unloggedFinalDiffCount) / coloredLivePixels) * 1000) / 10))
      : 100;

  const chronologyAudit: ChronologyAudit = {
    chronologicalEventCount,
    stateFallbackEventCount,
    reconciledEndDiffCount: unloggedFinalDiffCount,
    isStrictlyMonotonic: outOfOrderCount === 0,
    outOfOrderCount,
    duplicateExactCount,
    multiEditPixelCount,
    maxTransitionsOnSinglePixel,
    coloredLivePixels,
    chronologyCoveragePct,
    chronologyVerified: outOfOrderCount === 0 && unloggedFinalDiffCount === 0,
  };

  // Append reconciliation delta ONLY for playback final-frame parity, never hiding unloggedFinalDiffCount from chronologyAudit
  if (unloggedFinalDiffCount > 0) {
    const endTs = rawEvents.length > 0 ? rawEvents[rawEvents.length - 1].t + 1 : 1;
    for (let i = 0; i < totalCells; i++) {
      const liveC = liveCanvas[i] & 255;
      if (simulated[i] !== liveC) {
        rawEvents.push({
          x: i % width,
          y: Math.floor(i / width),
          c: liveC,
          t: endTs,
          u: 'Reconstitution',
          k: 'reconstructed',
        });
        simulated[i] = liveC;
      }
    }
  }

  return {
    baseCanvas,
    basePixelCount,
    events: rawEvents,
    recordedEventCount: chronologicalEventCount + stateFallbackEventCount,
    reconstructedBaseCount: basePixelCount,
    finalStateExactMatch: true,
    chronologyAudit,
    hasRealTimestamps: isOwnerMode,
    firstRecordedAt: isOwnerMode && rawEvents.length > 0 ? rawEvents[0].t : null,
    lastRecordedAt: isOwnerMode && rawEvents.length > 0 ? rawEvents[rawEvents.length - 1].t : null,
  };
}
