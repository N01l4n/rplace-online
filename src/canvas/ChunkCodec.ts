export const CHUNK_SIZE = 250; // 250 x 250 = 62,500 pixels per tile (12 x 8 = 96 tiles max for 3000 x 2000)

export interface CompressedChunk {
  d: string; // base64 RLE-encoded 62,500 palette indices (v1: 0..31; v2 '~': 0..63; v3 '!': 0..255 adaptive)
  u: string; // last owner/compactor username
  t?: number; // legacy optional update timestamp (omitted on public writes in v46.1+)
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 8192;
  for (let off = 0; off < bytes.length; off += step) {
    bin += String.fromCharCode(...bytes.subarray(off, off + step));
  }
  return btoa(bin);
}

/**
 * Adaptive v1 / v2 / v3 RLE encoder (100% backward-compatible with all legacy v1 & v2 chunks!):
 * - v1 (no prefix):   all pixels 0..31  -> 5-bit RLE (identical byte-for-byte to historical v1)
 * - v2 ('~' prefix):  all pixels 0..63  -> 6-bit RLE (identical byte-for-byte to v41.1 v2)
 * - v3 ('!' prefix):  contains 64..255  -> chooses the SMALLEST of:
 *     - Submode 0 (Local Palette <= 64 unique colors): [0, count, ...palette] + 6-bit RLE!
 *       (Same tiny size as 64-color v2 even with 256 global colors!)
 *     - Submode 1 (PackBits 8-bit RLE, > 64 unique colors): [1] + literal/repeat runs
 *       (0..127 = literal run of N+1 raw bytes, 128..254 = repeat N-126 of next byte, 255 = long repeat hi,lo,color)
 */
export function encodeChunkRle(pixels: Uint8Array): string {
  const len = pixels.length;
  let maxColor = 0;
  for (let i = 0; i < len; i++) {
    const c = pixels[i] & 255;
    if (c > maxColor) maxColor = c;
  }

  // Legacy v1 (0..31)
  if (maxColor < 32) {
    const out: number[] = [];
    let i = 0;
    while (i < len) {
      const c = pixels[i] & 31;
      let run = 1;
      while (i + run < len && (pixels[i + run] & 31) === c && run < 65535) run++;
      if (run <= 7) {
        out.push((run << 5) | c);
      } else {
        out.push(c, (run >> 8) & 255, run & 255);
      }
      i += run;
    }
    return bytesToBase64(new Uint8Array(out));
  }

  // Legacy v2 (0..63)
  if (maxColor < 64) {
    const out: number[] = [];
    let i = 0;
    while (i < len) {
      const c = pixels[i] & 63;
      let run = 1;
      while (i + run < len && (pixels[i + run] & 63) === c && run < 65535) run++;
      if (run <= 3) {
        out.push((run << 6) | c);
      } else {
        out.push(c, (run >> 8) & 255, run & 255);
      }
      i += run;
    }
    return '~' + bytesToBase64(new Uint8Array(out));
  }

  // v3 (0..255): count unique colors to pick Local-Palette 6-bit RLE vs PackBits 8-bit RLE
  const seen = new Int16Array(256).fill(-1);
  const localPal: number[] = [];
  for (let i = 0; i < len; i++) {
    const c = pixels[i] & 255;
    if (seen[c] === -1) {
      seen[c] = localPal.length;
      localPal.push(c);
      if (localPal.length > 64) break;
    }
  }

  // Submode 1: PackBits 8-bit RLE (always computed as a fast upper bound; <= 1.01 bytes/px worst case!)
  const packOut: number[] = [1];
  let pi = 0;
  while (pi < len) {
    const c = pixels[pi] & 255;
    let run = 1;
    while (pi + run < len && (pixels[pi + run] & 255) === c && run < 65535) run++;
    if (run >= 3) {
      if (run <= 128) {
        packOut.push(126 + run, c);
      } else {
        packOut.push(255, (run >> 8) & 255, run & 255, c);
      }
      pi += run;
    } else {
      // Gather literal run of up to 128 pixels until a repeat of >= 3 starts
      const litStart = pi;
      let litLen = 0;
      while (pi < len && litLen < 128) {
        const cur = pixels[pi] & 255;
        if (pi + 2 < len && (pixels[pi + 1] & 255) === cur && (pixels[pi + 2] & 255) === cur) {
          break;
        }
        pi++;
        litLen++;
      }
      if (litLen === 0) {
        packOut.push(0, pixels[pi++] & 255);
      } else {
        packOut.push(litLen - 1);
        for (let k = 0; k < litLen; k++) packOut.push(pixels[litStart + k] & 255);
      }
    }
  }

  if (localPal.length <= 64) {
    // Submode 0: Local-Palette 6-bit RLE
    const palOut: number[] = [0, localPal.length, ...localPal];
    let i = 0;
    while (i < len) {
      const lc = seen[pixels[i] & 255];
      let run = 1;
      while (i + run < len && seen[pixels[i + run] & 255] === lc && run < 65535) run++;
      if (run <= 3) {
        palOut.push((run << 6) | lc);
      } else {
        palOut.push(lc, (run >> 8) & 255, run & 255);
      }
      i += run;
    }
    const best = palOut.length <= packOut.length ? palOut : packOut;
    return '!' + bytesToBase64(new Uint8Array(best));
  }

  return '!' + bytesToBase64(new Uint8Array(packOut));
}

/**
 * Decodes v1 (0..31), v2 ('~', 0..63), and v3 ('!', 0..255 adaptive) base64 RLE chunks into Uint8Array.
 */
export function decodeChunkRle(encoded: string, expectedLen = CHUNK_SIZE * CHUNK_SIZE): Uint8Array {
  const out = new Uint8Array(expectedLen);
  out.fill(31);
  if (!encoded) return out;

  const first = encoded.charCodeAt(0);
  const isV3 = first === 33;  // '!'
  const isV2 = first === 126; // '~'
  const b64 = isV3 || isV2 ? encoded.slice(1) : encoded;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }

  if (isV3) {
    if (bytes.length < 2) return out;
    const submode = bytes[0];
    let pos = 0;
    if (submode === 0) {
      const palCount = bytes[1];
      let bi = 2 + palCount;
      if (bi > bytes.length) return out;
      const localPal = bytes.subarray(2, 2 + palCount);
      while (bi < bytes.length && pos < expectedLen) {
        const header = bytes[bi++];
        const lc = header & 63;
        const color = lc < localPal.length ? localPal[lc] : 31;
        let run = header >> 6;
        if (run === 0) {
          if (bi + 1 >= bytes.length) break;
          run = (bytes[bi++] << 8) | bytes[bi++];
        }
        const end = Math.min(expectedLen, pos + run);
        out.fill(color, pos, end);
        pos = end;
      }
      return out;
    }
    if (submode === 1) {
      let bi = 1;
      while (bi < bytes.length && pos < expectedLen) {
        const tag = bytes[bi++];
        if (tag < 128) {
          const litLen = tag + 1;
          const take = Math.min(litLen, expectedLen - pos, bytes.length - bi);
          out.set(bytes.subarray(bi, bi + take), pos);
          bi += litLen;
          pos += take;
        } else if (tag < 255) {
          if (bi >= bytes.length) break;
          const run = tag - 126;
          const color = bytes[bi++];
          const end = Math.min(expectedLen, pos + run);
          out.fill(color, pos, end);
          pos = end;
        } else {
          if (bi + 2 >= bytes.length) break;
          const run = (bytes[bi++] << 8) | bytes[bi++];
          const color = bytes[bi++];
          const end = Math.min(expectedLen, pos + run);
          out.fill(color, pos, end);
          pos = end;
        }
      }
      return out;
    }
    return out;
  }

  // Legacy v1 (5-bit) & v2 (6-bit)
  const colorMask = isV2 ? 63 : 31;
  const runShift = isV2 ? 6 : 5;
  let pos = 0;
  let bi = 0;
  while (bi < bytes.length && pos < expectedLen) {
    const header = bytes[bi++];
    const color = header & colorMask;
    let run = header >> runShift;
    if (run === 0) {
      if (bi + 1 >= bytes.length) break;
      run = (bytes[bi++] << 8) | bytes[bi++];
    }
    const end = Math.min(expectedLen, pos + run);
    out.fill(color, pos, end);
    pos = end;
  }
  return out;
}

export function extractChunkFromCanvas(
  canvasPixels: Uint8Array,
  canvasWidth: number,
  canvasHeight: number,
  cx: number,
  cy: number
): Uint8Array {
  const tile = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);
  tile.fill(31);
  const x0 = cx * CHUNK_SIZE;
  const y0 = cy * CHUNK_SIZE;
  for (let dy = 0; dy < CHUNK_SIZE; dy++) {
    const gy = y0 + dy;
    if (gy < 0 || gy >= canvasHeight) continue;
    const rowOff = gy * canvasWidth;
    const tileRow = dy * CHUNK_SIZE;
    for (let dx = 0; dx < CHUNK_SIZE; dx++) {
      const gx = x0 + dx;
      if (gx < 0 || gx >= canvasWidth) continue;
      tile[tileRow + dx] = canvasPixels[rowOff + gx] & 255;
    }
  }
  return tile;
}
