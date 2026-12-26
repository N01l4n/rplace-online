import type { PixelTemplate } from '../types';

import { PALETTE_COUNT, PALETTE_MASK } from '../utils/palette';

export type BotStrategyId =
  | 'random'
  | 'linear_h'
  | 'linear_v'
  | 'diagonal'
  | 'circle_out'
  | 'circle_in'
  | 'spiral_out'
  | 'spiral_in'
  | 'serpentine'
  | 'by_color'
  | 'by_blocks'
  | 'outline_fill';

export const BOT_STRATEGIES: Array<{ id: BotStrategyId; label: string }> = [
  { id: 'random', label: '🎲 Aléatoire' },
  { id: 'linear_h', label: '➡️ Linéaire horizontal' },
  { id: 'linear_v', label: '⬇️ Linéaire vertical' },
  { id: 'diagonal', label: '↘️ Diagonale' },
  { id: 'circle_out', label: '🔵 Circulaire (centre → bords)' },
  { id: 'circle_in', label: '🎯 Circulaire (bords → centre)' },
  { id: 'spiral_out', label: '🌀 Spirale extérieure' },
  { id: 'spiral_in', label: '🌪️ Spirale intérieure' },
  { id: 'serpentine', label: '🐍 Serpentin' },
  { id: 'by_color', label: '🎨 Par couleur' },
  { id: 'by_blocks', label: '🧱 Par blocs (16×16)' },
  { id: 'outline_fill', label: '✏️ Contours puis remplissage' },
];

export const OWNER_BOT_POWERS = [8, 25, 50, 100, 200, 500, 1000] as const;
export type OwnerBotPower = (typeof OWNER_BOT_POWERS)[number];

/**
 * Computes a universal, deterministic traversal order of all non-transparent template pixel indices
 * (0 .. width*height - 1) for any template dimensions, aspect ratio, or transparency mask.
 * Cached per (template.id, strategy) so runtime bot ticks take < 0.5 ms even at 1,000 px/s!
 */
export function buildBotStrategyOrder(
  tpl: Pick<PixelTemplate, 'width' | 'height' | 'pixels'>,
  strategy: BotStrategyId
): Int32Array {
  const { width: w, height: h, pixels } = tpl;
  const valid: number[] = [];
  for (let i = 0; i < pixels.length; i++) {
    const c = pixels[i];
    if (c >= 0 && c < PALETTE_COUNT) valid.push(i);
  }
  const n = valid.length;
  if (n === 0 || strategy === 'linear_h') {
    return Int32Array.from(valid);
  }

  if (strategy === 'random') {
    // Unordered; actual selection picks uniformly at random from the active missing set
    return Int32Array.from(valid);
  }

  if (strategy === 'linear_v') {
    valid.sort((a, b) => {
      const ax = a % w;
      const bx = b % w;
      if (ax !== bx) return ax - bx;
      return Math.floor(a / w) - Math.floor(b / w);
    });
    return Int32Array.from(valid);
  }

  if (strategy === 'serpentine') {
    valid.sort((a, b) => {
      const ay = Math.floor(a / w);
      const by = Math.floor(b / w);
      if (ay !== by) return ay - by;
      const ax = a % w;
      const bx = b % w;
      return ay % 2 === 0 ? ax - bx : bx - ax;
    });
    return Int32Array.from(valid);
  }

  if (strategy === 'diagonal') {
    valid.sort((a, b) => {
      const ax = a % w;
      const ay = Math.floor(a / w);
      const bx = b % w;
      const by = Math.floor(b / w);
      const da = ax + ay;
      const db = bx + by;
      if (da !== db) return da - db;
      return ay - by;
    });
    return Int32Array.from(valid);
  }

  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;

  if (strategy === 'circle_out' || strategy === 'circle_in') {
    const sign = strategy === 'circle_out' ? 1 : -1;
    valid.sort((a, b) => {
      const ax = (a % w) - cx;
      const ay = Math.floor(a / w) - cy;
      const bx = (b % w) - cx;
      const by = Math.floor(b / w) - cy;
      const da = ax * ax + ay * ay;
      const db = bx * bx + by * by;
      if (da !== db) return (da - db) * sign;
      return (a - b) * sign;
    });
    return Int32Array.from(valid);
  }

  if (strategy === 'spiral_out' || strategy === 'spiral_in') {
    // True discrete outward spiral from center covering the entire bounding box
    const visited = new Uint8Array(w * h);
    const out: number[] = [];
    let x = Math.floor(cx);
    let y = Math.floor(cy);
    const dirs = [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ];
    let stepLen = 1;
    let dirIdx = 0;
    const maxSteps = Math.max(w, h) * 2 + 4;

    const visit = (px: number, py: number) => {
      if (px < 0 || py < 0 || px >= w || py >= h) return;
      const idx = py * w + px;
      if (visited[idx]) return;
      visited[idx] = 1;
      const c = pixels[idx];
      if (c >= 0 && c < PALETTE_COUNT) out.push(idx);
    };

    visit(x, y);
    for (let turn = 0; turn < maxSteps && out.length < n; turn++) {
      const [dx, dy] = dirs[dirIdx % 4];
      for (let s = 0; s < stepLen; s++) {
        x += dx;
        y += dy;
        visit(x, y);
      }
      dirIdx++;
      if (dirIdx % 2 === 0) stepLen++;
    }
    // Safety sweep for any remaining edge pixels on very elongated aspect ratios
    if (out.length < n) {
      for (const idx of valid) {
        if (!visited[idx]) out.push(idx);
      }
    }
    if (strategy === 'spiral_in') out.reverse();
    return Int32Array.from(out);
  }

  if (strategy === 'by_color') {
    const counts = new Int32Array(PALETTE_COUNT);
    for (const idx of valid) counts[pixels[idx] & PALETTE_MASK]++;
    valid.sort((a, b) => {
      const ca = pixels[a] & PALETTE_MASK;
      const cb = pixels[b] & PALETTE_MASK;
      if (ca !== cb) {
        const diff = counts[cb] - counts[ca];
        return diff !== 0 ? diff : ca - cb;
      }
      return a - b;
    });
    return Int32Array.from(valid);
  }

  if (strategy === 'by_blocks') {
    const B = 16;
    const bCols = Math.ceil(w / B);
    valid.sort((a, b) => {
      const ax = a % w;
      const ay = Math.floor(a / w);
      const bx = b % w;
      const by = Math.floor(b / w);
      const ba = Math.floor(ay / B) * bCols + Math.floor(ax / B);
      const bb = Math.floor(by / B) * bCols + Math.floor(bx / B);
      if (ba !== bb) return ba - bb;
      return a - b;
    });
    return Int32Array.from(valid);
  }

  // outline_fill: pixels on template boundary or adjacent to transparent/different color first, then interior
  const outline: number[] = [];
  const fill: number[] = [];
  for (const idx of valid) {
    const x = idx % w;
    const y = Math.floor(idx / w);
    const c = pixels[idx];
    const isEdge =
      x === 0 ||
      y === 0 ||
      x === w - 1 ||
      y === h - 1 ||
      pixels[idx - 1] !== c ||
      pixels[idx + 1] !== c ||
      pixels[idx - w] !== c ||
      pixels[idx + w] !== c;
    if (isEdge) outline.push(idx);
    else fill.push(idx);
  }
  const combined = new Int32Array(outline.length + fill.length);
  combined.set(outline, 0);
  combined.set(fill, outline.length);
  return combined;
}
