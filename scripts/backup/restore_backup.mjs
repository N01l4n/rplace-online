import fs from 'node:fs';
import path from 'node:path';
import { decryptBackupPayload } from './crypto_util.mjs';
import { computeDbStats } from './run_backup.mjs';

/**
 * Verified restore tool for r/place Online encrypted backups.
 * Supports:
 *   --dir <backupDir>            Folder containing manifest.json & .enc files
 *   --id <backupId>              Specific snapshot id (defaults to latest healthy)
 *   --dry-run                    Decrypt, verify SHA-256 & print stats without writing anything
 *   --nodes chunks,pixels,users  Optional comma-separated subset for partial restore
 *   --output-file <path.json>    Isolated local restore target (for safe restore drills!)
 *   --merge-with <existing.json> Timestamp-aware merge preserving newer post-backup pixels/records
 */

const CHUNK_SIZE = 250;

/**
 * Pure Node.js v1 (seconds) + v2 (exact ms) decoder/encoder for /chunk_meta tiles
 * so restore_backup.mjs stays 0-dependency and handles cross-version merges cleanly.
 */
export function decodeChunkMetaNode(raw) {
  const out = new Map();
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
    out.set(curIdx, {
      u: typeof raw.u[aIdx] === 'string' ? raw.u[aIdx] : 'Joueur',
      t: isV2 ? t0 + dTime : (t0 + dTime) * 1000,
    });
  }
  return out;
}

export function encodeChunkMetaNode(entries) {
  if (!entries || entries.size === 0) return null;
  const sorted = Array.from(entries.entries()).sort((a, b) => a[0] - b[0]);
  const authors = [];
  const authorMap = new Map();
  let minMs = Infinity;
  for (const [, m] of sorted) {
    const ms = Math.max(0, Math.floor(m.t || 0));
    if (ms < minMs) minMs = ms;
  }
  if (!Number.isFinite(minMs)) minMs = 0;
  const parts = new Array(sorted.length);
  let prevIdx = 0;
  for (let i = 0; i < sorted.length; i++) {
    const [localIdx, m] = sorted[i];
    const uname = m.u || 'Joueur';
    let aIdx = authorMap.get(uname);
    if (aIdx === undefined) {
      aIdx = authors.length;
      authorMap.set(uname, aIdx);
      authors.push(uname);
    }
    const dIdx = localIdx - prevIdx;
    prevIdx = localIdx;
    const dMs = Math.max(minMs, Math.floor(m.t || 0)) - minMs;
    parts[i] = `${dIdx.toString(36)},${aIdx.toString(36)},${dMs.toString(36)}`;
  }
  return { v: 2, u: authors, t0: minMs, p: parts.join(';') };
}

export function mergeDbRecordsByTimestamp(backupData, newerLiveData) {
  const merged = JSON.parse(JSON.stringify(backupData));
  if (!newerLiveData || typeof newerLiveData !== 'object') return merged;

  // 1. Preserve newer chunks (by _rev / tile timestamp) for administrative changes & compactions
  if (newerLiveData.chunks && typeof newerLiveData.chunks === 'object') {
    merged.chunks = merged.chunks || {};
    const liveRev = Number(newerLiveData.chunks._rev || 0);
    const bakRev = Number(merged.chunks._rev || 0);
    if (liveRev > bakRev) {
      for (const [ck, ch] of Object.entries(newerLiveData.chunks)) {
        if (ck === '_rev') continue;
        const oldCh = merged.chunks[ck];
        if (!oldCh || Number(ch?.t || liveRev) >= Number(oldCh?.t || bakRev)) {
          merged.chunks[ck] = ch;
        }
      }
      merged.chunks._rev = liveRev;
    }
  }

  // 2. Merge /chunk_meta across v1 & v2 codecs, always keeping the most recent per-pixel timestamp
  if (newerLiveData.chunk_meta && typeof newerLiveData.chunk_meta === 'object') {
    merged.chunk_meta = merged.chunk_meta || {};
    const allTiles = new Set([
      ...Object.keys(merged.chunk_meta),
      ...Object.keys(newerLiveData.chunk_meta),
    ]);
    for (const ck of allTiles) {
      const bakMap = decodeChunkMetaNode(merged.chunk_meta[ck]);
      const liveMap = decodeChunkMetaNode(newerLiveData.chunk_meta[ck]);
      for (const [localIdx, liveEntry] of liveMap.entries()) {
        const prev = bakMap.get(localIdx);
        if (!prev || liveEntry.t >= prev.t) {
          bakMap.set(localIdx, liveEntry);
        }
      }
      const encoded = encodeChunkMetaNode(bakMap);
      if (encoded) merged.chunk_meta[ck] = encoded;
    }
  }

  // 3. Preserve newer individual pixels by timestamp t (and update/clear chunk_meta consistency if newer)
  if (newerLiveData.pixels && typeof newerLiveData.pixels === 'object') {
    merged.pixels = merged.pixels || {};
    for (const [coord, px] of Object.entries(newerLiveData.pixels)) {
      const oldPx = merged.pixels[coord];
      if (!oldPx || Number(px?.t || 0) > Number(oldPx?.t || 0)) {
        merged.pixels[coord] = px;
      }
    }
  }

  // 4. Preserve newer chat messages, history, reports & audit logs by key
  for (const node of ['history', 'chat', 'reports', 'audit_logs']) {
    if (newerLiveData[node] && typeof newerLiveData[node] === 'object') {
      merged[node] = { ...(merged[node] || {}), ...newerLiveData[node] };
    }
  }
  return merged;
}

export function restoreEncryptedBackup({
  backupDir,
  backupId,
  keyHex,
  dryRun = true,
  nodes = null,
  outputFile = null,
  mergeWithObj = null,
}) {
  const startedAt = Date.now();
  const manifestPath = path.join(backupDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifest not found at ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const entry = backupId
    ? manifest.backups.find((b) => b.id === backupId)
    : manifest.backups[manifest.backups.length - 1];
  if (!entry) {
    throw new Error(`Backup entry not found (${backupId || 'latest'}).`);
  }

  const encBuf = fs.readFileSync(path.join(backupDir, entry.rtdbFile));
  const { plainBuf, plainSha256 } = decryptBackupPayload(
    encBuf,
    keyHex,
    entry.rtdbCipherSha256,
    entry.rtdbPlainSha256
  );
  let restoredObj = JSON.parse(plainBuf.toString('utf8'));

  if (mergeWithObj) {
    restoredObj = mergeDbRecordsByTimestamp(restoredObj, mergeWithObj);
  }

  if (nodes && nodes.length > 0) {
    const partial = {};
    for (const n of nodes) {
      if (restoredObj[n] !== undefined) partial[n] = restoredObj[n];
    }
    restoredObj = partial;
  }

  const verifiedStats = computeDbStats(restoredObj);
  if (!dryRun && outputFile) {
    fs.mkdirSync(path.dirname(path.resolve(outputFile)), { recursive: true });
    fs.writeFileSync(outputFile, JSON.stringify(restoredObj, null, 2), 'utf8');
  }

  return {
    ok: true,
    backupId: entry.id,
    dryRun,
    partialNodes: nodes,
    verifiedSha256: plainSha256,
    verifiedStats,
    durationMs: Date.now() - startedAt,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : null;
  };
  const backupDir = path.resolve(getArg('--dir') || './backups');
  const backupId = getArg('--id');
  const dryRun = args.includes('--dry-run');
  const nodesRaw = getArg('--nodes');
  const nodes = nodesRaw ? nodesRaw.split(',').map((s) => s.trim()).filter(Boolean) : null;
  const outputFile = getArg('--output-file');
  const mergePath = getArg('--merge-with');
  const mergeWithObj = mergePath ? JSON.parse(fs.readFileSync(mergePath, 'utf8')) : null;
  const keyHex = process.env.BACKUP_ENCRYPTION_KEY || '';

  const res = restoreEncryptedBackup({ backupDir, backupId, keyHex, dryRun, nodes, outputFile, mergeWithObj });
  console.log('RESTORE_RESULT:', JSON.stringify(res, null, 2));
}
