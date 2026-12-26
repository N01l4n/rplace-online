import { CHUNK_SIZE } from './ChunkCodec';

export interface CompressedChunkMeta {
  /** v: 1 = seconds precision (v39.2 legacy), v: 2 = exact millisecond precision (v39.3+) */
  v: 1 | 2;
  /** Unique author names in this 250x250 tile */
  u: string[];
  /** Reference epoch timestamp (seconds if v === 1, milliseconds if v === 2) */
  t0: number;
  /**
   * Compact base-36 delta-encoded entries separated by ';'
   * Each entry: "<deltaLocalIdx>,<authorIdx>,<deltaTime>"
   * Sorted strictly by localIdx = dy * CHUNK_SIZE + dx (0..62499)
   */
  p: string;
}

export interface PixelMetaEntry {
  u: string;
  t: number; // exact milliseconds (0 when decoded from public /chunk_authors)
}

/**
 * Public, strictly timestamp-free per-tile author map (/chunk_authors/{cx}_{cy}).
 * Uses RLE runs of (deltaStart, authorIdx, runLen) in base-36 so large murals compress >100x smaller than /chunk_meta!
 */
export interface CompressedChunkAuthors {
  v: 1;
  /** Unique author names in this 250x250 tile */
  u: string[];
  /**
   * Compact base-36 RLE entries separated by ';'
   * Each entry: "<deltaStartIdx36>,<authorIdx36>" (run=1) or "<deltaStartIdx36>,<authorIdx36>,<runLen36>"
   * Strictly NO timestamps anywhere.
   */
  p: string;
}

export function encodeChunkAuthors(
  entries: Map<number, string | PixelMetaEntry>
): CompressedChunkAuthors | null {
  if (entries.size === 0) return null;
  const sorted = Array.from(entries.entries()).sort((a, b) => a[0] - b[0]);
  const authors: string[] = [];
  const authorIdxMap = new Map<string, number>();

  const parts: string[] = [];
  let prevEnd = 0;
  let i = 0;
  while (i < sorted.length) {
    const startIdx = sorted[i][0];
    const rawVal = sorted[i][1];
    const uname = (typeof rawVal === 'string' ? rawVal : rawVal.u) || 'Joueur';
    let aIdx = authorIdxMap.get(uname);
    if (aIdx === undefined) {
      aIdx = authors.length;
      authorIdxMap.set(uname, aIdx);
      authors.push(uname);
    }
    let run = 1;
    while (i + run < sorted.length) {
      const nextIdx = sorted[i + run][0];
      const nextRaw = sorted[i + run][1];
      const nextName = (typeof nextRaw === 'string' ? nextRaw : nextRaw.u) || 'Joueur';
      if (nextIdx !== startIdx + run || nextName !== uname) break;
      run++;
    }
    const dStart = startIdx - prevEnd;
    prevEnd = startIdx + run;
    if (run === 1) {
      parts.push(`${dStart.toString(36)},${aIdx.toString(36)}`);
    } else {
      parts.push(`${dStart.toString(36)},${aIdx.toString(36)},${run.toString(36)}`);
    }
    i += run;
  }

  return {
    v: 1,
    u: authors,
    p: parts.join(';'),
  };
}

export function decodeChunkAuthors(
  raw: CompressedChunkAuthors | null | undefined
): Map<number, string> {
  const out = new Map<number, string>();
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.u) || typeof raw.p !== 'string' || !raw.p) {
    return out;
  }
  const maxLocal = CHUNK_SIZE * CHUNK_SIZE;
  const parts = raw.p.split(';');
  let prevEnd = 0;
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg) continue;
    const c1 = seg.indexOf(',');
    if (c1 < 0) continue;
    const c2 = seg.indexOf(',', c1 + 1);
    const dStart = parseInt(seg.slice(0, c1), 36);
    const aIdx = parseInt(c2 < 0 ? seg.slice(c1 + 1) : seg.slice(c1 + 1, c2), 36);
    const run = c2 < 0 ? 1 : parseInt(seg.slice(c2 + 1), 36);
    if (Number.isNaN(dStart) || Number.isNaN(aIdx) || Number.isNaN(run) || run <= 0) continue;
    const startIdx = prevEnd + dStart;
    const author = typeof raw.u[aIdx] === 'string' ? raw.u[aIdx] : 'Joueur';
    const end = Math.min(maxLocal, startIdx + run);
    for (let k = Math.max(0, startIdx); k < end; k++) {
      out.set(k, author);
    }
    prevEnd = startIdx + run;
  }
  return out;
}

export function mergeChunkAuthorMaps(
  existing: Map<number, string>,
  incoming: Map<number, string>
): Map<number, string> {
  const merged = new Map<number, string>(existing);
  for (const [localIdx, u] of incoming.entries()) {
    merged.set(localIdx, u);
  }
  return merged;
}

/**
 * Encodes per-pixel metadata for a single 250x250 tile into a lossless v2 format
 * preserving exact millisecond timestamps via dictionary + base-36 delta encoding.
 */
export function encodeChunkMeta(
  entries: Map<number, PixelMetaEntry>
): CompressedChunkMeta | null {
  if (entries.size === 0) return null;

  const sorted = Array.from(entries.entries()).sort((a, b) => a[0] - b[0]);
  const authors: string[] = [];
  const authorIdxMap = new Map<string, number>();

  let minMs = Infinity;
  for (const [, meta] of sorted) {
    const ms = Math.max(0, Math.floor(meta.t || 0));
    if (ms < minMs) minMs = ms;
  }
  if (!Number.isFinite(minMs)) minMs = 0;

  const parts: string[] = new Array(sorted.length);
  let prevIdx = 0;
  for (let i = 0; i < sorted.length; i++) {
    const [localIdx, meta] = sorted[i];
    const uname = meta.u || 'Joueur';
    let aIdx = authorIdxMap.get(uname);
    if (aIdx === undefined) {
      aIdx = authors.length;
      authorIdxMap.set(uname, aIdx);
      authors.push(uname);
    }
    const dIdx = localIdx - prevIdx;
    prevIdx = localIdx;
    const ms = Math.max(minMs, Math.floor(meta.t || 0));
    const dMs = ms - minMs;
    parts[i] = `${dIdx.toString(36)},${aIdx.toString(36)},${dMs.toString(36)}`;
  }

  return {
    v: 2,
    u: authors,
    t0: minMs,
    p: parts.join(';'),
  };
}

/**
 * Decodes both v1 (seconds, v39.2) and v2 (exact milliseconds, v39.3+) CompressedChunkMeta tiles
 * back into a Map<localIdx, { u, t }> where t is always in milliseconds.
 */
export function decodeChunkMeta(
  raw: CompressedChunkMeta | null | undefined
): Map<number, PixelMetaEntry> {
  const out = new Map<number, PixelMetaEntry>();
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.u) || typeof raw.p !== 'string' || !raw.p) {
    return out;
  }
  const isV2 = raw.v === 2;
  const t0 = typeof raw.t0 === 'number' && Number.isFinite(raw.t0) ? raw.t0 : 0;
  const maxLocal = CHUNK_SIZE * CHUNK_SIZE;
  const parts = raw.p.split(';');
  let curIdx = 0;

  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg) continue;
    const c1 = seg.indexOf(',');
    if (c1 < 0) continue;
    const c2 = seg.indexOf(',', c1 + 1);
    if (c2 < 0) continue;

    const dIdx = parseInt(seg.slice(0, c1), 36);
    const aIdx = parseInt(seg.slice(c1 + 1, c2), 36);
    const dTime = parseInt(seg.slice(c2 + 1), 36);
    if (Number.isNaN(dIdx) || Number.isNaN(aIdx) || Number.isNaN(dTime)) continue;

    curIdx += dIdx;
    if (curIdx < 0 || curIdx >= maxLocal) continue;
    const author = typeof raw.u[aIdx] === 'string' ? raw.u[aIdx] : 'Joueur';
    out.set(curIdx, {
      u: author,
      t: isV2 ? t0 + dTime : (t0 + dTime) * 1000,
    });
  }
  return out;
}

/**
 * Merges incoming per-pixel metadata into an existing tile map,
 * always keeping the most recent timestamp when both exist.
 */
export function mergeChunkMetaMaps(
  existing: Map<number, PixelMetaEntry>,
  incoming: Map<number, PixelMetaEntry>
): Map<number, PixelMetaEntry> {
  const merged = new Map<number, PixelMetaEntry>(existing);
  for (const [localIdx, nextMeta] of incoming.entries()) {
    const prev = merged.get(localIdx);
    if (!prev || nextMeta.t >= prev.t) {
      merged.set(localIdx, nextMeta);
    }
  }
  return merged;
}
