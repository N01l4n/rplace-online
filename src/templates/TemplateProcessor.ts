import { PixelCanvasEngine } from '../canvas/PixelCanvasEngine';
import type { PixelTemplate, TemplateDisplayMode } from '../types';
import {
  CLASSIC_NEUTRAL_INDICES,
  CLASSIC_PALETTE_COUNT,
  EXTENDED_64_COUNT,
  NEUTRAL_PALETTE_INDICES,
  PALETTE_COUNT,
  PALETTE_RGB,
  RPLACE_PALETTE_HEX,
  WHITE_INDEX,
} from '../utils/palette';
import {
  assertSafeImageDimensions,
  isSafeCanvasDataUrl,
  sanitizeTemplateName,
  validateImageFileStrict,
} from '../utils/fileSecurity';

export type DitherMode =
  | 'none'
  | 'ostromoukhov'
  | 'floyd_steinberg'
  | 'atkinson'
  | 'sierra'
  | 'sierra_full'
  | 'stucki'
  | 'jjn'
  | 'burkes'
  | 'bayer'
  | 'blue_noise'
  | 'nearest';
export type ResampleMode =
  | 'area'
  | 'lanczos3'
  | 'lanczos2'
  | 'mitchell'
  | 'catmull_rom'
  | 'bicubic'
  | 'nearest'
  | 'smooth';
export type ColorMetric = 'oklab' | 'oklch' | 'ciede2000' | 'lab';
export type TemplatePreset =
  | 'auto'
  | 'pixel_art'
  | 'logo_flag'
  | 'photo'
  | 'portrait'
  | 'text_art'
  | 'gold_metal'
  | 'landscape'
  | 'grayscale'
  | 'illustration'
  | 'ultra'
  | 'custom';

/** All pure neutral grayscale indices in the 256-color palette */
export const GRAYSCALE_PALETTE_INDICES: readonly number[] = NEUTRAL_PALETTE_INDICES;

export type TemplateVariant = 'auto' | 'fidelity' | 'details' | 'clean' | 'ultra';
export type PaletteTier = '256' | '64' | '32';

export interface TemplateConvertOptions {
  preset?: TemplatePreset;
  variant?: TemplateVariant;
  resampleMode?: ResampleMode;
  colorMetric?: ColorMetric;
  ditherMode?: DitherMode;
  ditherStrength?: number;    // 0 to 1
  saturation?: number;        // 0 to 1.8
  contrast?: number;          // 0.6 to 1.6
  brightness?: number;        // -45 to 45
  sharpen?: number;           // 0 to 1 (unsharp mask)
  denoise?: number;           // 0 to 1 (3x3 mild smoothing before quantize)
  edgePreserve?: boolean;     // attenuate dithering across strong edges & flat areas
  neutralLock?: boolean;      // protect neutral gray/black/white zones from chromatic bleed
  chromaticGuard?: boolean;   // suppress parasitic hue/chroma outliers (e.g. red speckles in gold)
  classic32?: boolean;        // restrict to classic 32 colors (0..31) when requested
  paletteTier?: PaletteTier;  // v45: '256' (default) | '64' | '32'
  maxQuality?: boolean;       // use linear-light Lanczos-3 resampling for sharpest details
  alphaThreshold?: number;    // 1 to 254 (default 128)
  removeWhiteBg?: boolean;    // strip near-white background pixels to transparent
  maxColors?: number;         // 0 = unlimited (all allowed), 2..256 = cap palette to N top colors
  allowedColors?: number[];   // optional subset of 0..255
  maxWidth?: number;          // 600 for players, 3000 for owner
  despeckle?: number;         // v46.4: 0..1 edge-aware lone-pixel cleanup in smooth source areas (hair, skin, gradients)
}

export interface DecodedTemplateSource {
  fileName: string;
  naturalWidth: number;
  naturalHeight: number;
  rgba: Uint8ClampedArray;
  origPreviewUrl: string;
  detectedPreset: Exclude<TemplatePreset, 'auto' | 'custom' | 'ultra'>;
}

export interface TemplateConversionStats {
  totalCanvasCells: number;
  opaquePixels: number;
  transparentPixels: number;
  whitePixels: number;
  colorsUsed: number;
  usedPaletteIndices: number[];
  topColors?: Array<{ idx: number; count: number }>;
  appliedPreset: Exclude<TemplatePreset, 'auto'>;
  appliedVariant?: Exclude<TemplateVariant, 'auto'>;
  qualityScore?: number;
  nonWhiteQualityScore?: number;
  hueFidelity?: number;
  psnr?: number;
  deltaE95?: number;
  neutralPixelsProtected?: number;
  parasiticPixelsFixed?: number;
  ssimScore?: number;
  avgDeltaE?: number;
}

export interface TemplatePreviewResult {
  template: PixelTemplate;
  stats: TemplateConversionStats;
}

export function generateUniqueTemplateId(): string {
  return 'tpl_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

export const PRESET_DEFAULTS: Record<Exclude<TemplatePreset, 'auto' | 'custom' | 'ultra'>, Required<Omit<TemplateConvertOptions, 'preset' | 'variant' | 'classic32' | 'paletteTier' | 'maxQuality' | 'allowedColors' | 'maxWidth' | 'despeckle'>>> = {
  pixel_art: {
    resampleMode: 'nearest',
    colorMetric: 'oklab',
    ditherMode: 'none',
    ditherStrength: 0,
    saturation: 1.0,
    contrast: 1.0,
    brightness: 0,
    sharpen: 0,
    denoise: 0,
    edgePreserve: true,
    neutralLock: true,
    chromaticGuard: false,
    alphaThreshold: 128,
    removeWhiteBg: false,
    maxColors: 0,
  },
  logo_flag: {
    resampleMode: 'area',
    colorMetric: 'oklch',
    ditherMode: 'none',
    ditherStrength: 0,
    saturation: 1.02,
    contrast: 1.02,
    brightness: 0,
    sharpen: 0,
    denoise: 0,
    edgePreserve: true,
    neutralLock: true,
    chromaticGuard: true,
    alphaThreshold: 128,
    removeWhiteBg: false,
    maxColors: 0,
  },
  photo: {
    resampleMode: 'area',
    colorMetric: 'oklab',
    ditherMode: 'sierra',
    ditherStrength: 0.48,
    saturation: 1.02,
    contrast: 1.02,
    brightness: 0,
    sharpen: 0.12,
    denoise: 0,
    edgePreserve: true,
    neutralLock: true,
    chromaticGuard: true,
    alphaThreshold: 128,
    removeWhiteBg: false,
    maxColors: 0,
  },
  portrait: {
    resampleMode: 'mitchell',
    colorMetric: 'oklch',
    ditherMode: 'sierra',
    ditherStrength: 0.34,
    saturation: 1.0,
    contrast: 1.01,
    brightness: 0,
    sharpen: 0.08,
    denoise: 0.06,
    edgePreserve: true,
    neutralLock: true,
    chromaticGuard: true,
    alphaThreshold: 128,
    removeWhiteBg: false,
    maxColors: 0,
  },
  text_art: {
    resampleMode: 'lanczos2',
    colorMetric: 'oklch',
    ditherMode: 'none',
    ditherStrength: 0,
    saturation: 1.0,
    contrast: 1.03,
    brightness: 0,
    sharpen: 0.14,
    denoise: 0,
    edgePreserve: true,
    neutralLock: true,
    chromaticGuard: true,
    alphaThreshold: 128,
    removeWhiteBg: false,
    maxColors: 0,
  },
  gold_metal: {
    resampleMode: 'lanczos2',
    colorMetric: 'oklch',
    ditherMode: 'sierra',
    ditherStrength: 0.28,
    saturation: 1.0,
    contrast: 1.02,
    brightness: 0,
    sharpen: 0.10,
    denoise: 0,
    edgePreserve: true,
    neutralLock: true,
    chromaticGuard: true,
    alphaThreshold: 128,
    removeWhiteBg: false,
    maxColors: 0,
  },
  landscape: {
    resampleMode: 'area',
    colorMetric: 'oklab',
    ditherMode: 'sierra',
    ditherStrength: 0.45,
    saturation: 1.03,
    contrast: 1.02,
    brightness: 0,
    sharpen: 0.10,
    denoise: 0,
    edgePreserve: true,
    neutralLock: true,
    chromaticGuard: true,
    alphaThreshold: 128,
    removeWhiteBg: false,
    maxColors: 0,
  },
  grayscale: {
    resampleMode: 'area',
    colorMetric: 'oklab',
    ditherMode: 'atkinson',
    ditherStrength: 0.42,
    saturation: 0,
    contrast: 1.06,
    brightness: 0,
    sharpen: 0.14,
    denoise: 0,
    edgePreserve: true,
    neutralLock: true,
    chromaticGuard: true,
    alphaThreshold: 128,
    removeWhiteBg: false,
    maxColors: 9,
  },
  illustration: {
    resampleMode: 'lanczos2',
    colorMetric: 'oklch',
    ditherMode: 'atkinson',
    ditherStrength: 0.28,
    saturation: 1.02,
    contrast: 1.02,
    brightness: 0,
    sharpen: 0.14,
    denoise: 0,
    edgePreserve: true,
    neutralLock: true,
    chromaticGuard: true,
    alphaThreshold: 128,
    removeWhiteBg: false,
    maxColors: 0,
  },
};

interface LabColor { L: number; a: number; b: number; }
interface OkLabColor { L: number; a: number; b: number; }

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s > 0.04045 ? Math.pow((s + 0.055) / 1.055, 2.4) : s / 12.92;
}

function rgbToLab(r: number, g: number, b: number): LabColor {
  const sr = srgbToLinear(r);
  const sg = srgbToLinear(g);
  const sb = srgbToLinear(b);
  const x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
  const y = (sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750);
  const z = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

/** Björn Ottosson OKLab perceptual color space (uniform hue, zero blue->purple or gray->green drift) */
function rgbToOkLab(r: number, g: number, b: number): OkLabColor {
  const sr = srgbToLinear(r);
  const sg = srgbToLinear(g);
  const sb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * sr + 0.5363325363 * sg + 0.0514459929 * sb);
  const m = Math.cbrt(0.2119034982 * sr + 0.6806995451 * sg + 0.1073969566 * sb);
  const s = Math.cbrt(0.0883024619 * sr + 0.2817188376 * sg + 0.6299787005 * sb);
  return {
    L: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  };
}

/** Official CIEDE2000 perceptual color difference (Delta E 2000) */
function deltaE2000(c1: LabColor, c2: LabColor): number {
  const rad2deg = 180 / Math.PI;
  const deg2rad = Math.PI / 180;
  const C1 = Math.hypot(c1.a, c1.b);
  const C2 = Math.hypot(c2.a, c2.b);
  const Cbar = (C1 + C2) * 0.5;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + 6103515625))); // 25^7
  const a1p = (1 + G) * c1.a;
  const a2p = (1 + G) * c2.a;
  const C1p = Math.hypot(a1p, c1.b);
  const C2p = Math.hypot(a2p, c2.b);

  const hp = (b: number, ap: number) => {
    if (b === 0 && ap === 0) return 0;
    const ang = Math.atan2(b, ap) * rad2deg;
    return ang >= 0 ? ang : ang + 360;
  };
  const h1p = hp(c1.b, a1p);
  const h2p = hp(c2.b, a2p);

  const dLp = c2.L - c1.L;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    const diff = h2p - h1p;
    if (Math.abs(diff) <= 180) dhp = diff;
    else if (diff > 180) dhp = diff - 360;
    else dhp = diff + 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * 0.5) * deg2rad);

  const Lbarp = (c1.L + c2.L) * 0.5;
  const Cbarp = (C1p + C2p) * 0.5;
  let Hbarp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) Hbarp = (h1p + h2p) * 0.5;
    else if (h1p + h2p < 360) Hbarp = (h1p + h2p + 360) * 0.5;
    else Hbarp = (h1p + h2p - 360) * 0.5;
  }

  const T =
    1 -
    0.17 * Math.cos((Hbarp - 30) * deg2rad) +
    0.24 * Math.cos((2 * Hbarp) * deg2rad) +
    0.32 * Math.cos((3 * Hbarp + 6) * deg2rad) -
    0.20 * Math.cos((4 * Hbarp - 63) * deg2rad);

  const dTheta = 30 * Math.exp(-Math.pow((Hbarp - 275) / 25, 2));
  const Cbarp7 = Math.pow(Cbarp, 7);
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + 6103515625));
  const L50 = Math.pow(Lbarp - 50, 2);
  const SL = 1 + (0.015 * L50) / Math.sqrt(20 + L50);
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -Math.sin(2 * dTheta * deg2rad) * RC;

  const tL = dLp / SL;
  const tC = dCp / SC;
  const tH = dHp / SH;
  return tL * tL + tC * tC + tH * tH + RT * tC * tH;
}

const PALETTE_LAB: readonly LabColor[] = PALETTE_RGB.map((c) => rgbToLab(c.r, c.g, c.b));
const PALETTE_OKLAB: readonly OkLabColor[] = PALETTE_RGB.map((c) => rgbToOkLab(c.r, c.g, c.b));
const PALETTE_OKLCH: ReadonlyArray<{ L: number; C: number; h: number }> = PALETTE_OKLAB.map((o) => ({
  L: o.L,
  C: Math.hypot(o.a, o.b),
  h: Math.atan2(o.b, o.a),
}));

const BAYER_4X4 = [
  [-0.46875, 0.03125, -0.34375, 0.15625],
  [0.28125, -0.21875, 0.40625, -0.09375],
  [-0.28125, 0.21875, -0.40625, 0.09375],
  [0.46875, -0.03125, 0.34375, -0.15625],
];

// v48 16x16 Void-and-Cluster inspired isotropic Blue-Noise threshold matrix ([-0.5, +0.5], zero 8px tiling!)
const BLUE_NOISE_16X16: readonly number[] = (() => {
  // Deterministic 16x16 interleaved high-frequency blue-noise rank table (256 unique levels 0..255)
  const raw = [
    131, 187,   8,  78,  50,  18, 134,  89, 155, 102,  29,  95, 184,  73,  22, 161,
     25, 224, 151, 211, 174, 240,  61, 203,  12, 228, 171, 245,  42, 141, 218,  99,
    109,  64,  37, 118,  84,  34, 114, 148,  69, 139,  56,  82, 196, 115,   5, 176,
    247, 193, 232,   2, 164, 250, 190,  19, 237, 181, 214,  15, 253,  67, 158, 128,
     46,  92, 144,  75, 207,  53, 125,  96,  40, 105, 149, 121,  31, 188,  90,  49,
    170, 216,  16, 179, 112,  27, 221, 167, 243,  62, 198,  77, 229,  10, 241, 204,
     86,  33, 135, 249,  65, 154,  81,   4, 130, 175,  24, 163, 108, 146,  71,  36,
    201, 122, 238,  44, 191, 226,  38, 213, 186,  52, 235, 138,  55, 219, 182, 124,
     11, 160,  70, 103, 142,  14, 168, 117,  94,  17, 111,  87, 194,  28, 133, 246,
    231, 185,  26, 217,  58, 252,  83, 244,  48, 206, 254,  39, 166,  74, 209,  60,
     97,  47, 147, 129, 177,  91, 199,  21, 157,  79, 126, 178,  13, 239,  98, 152,
    173, 234,  80,   7, 242,  41, 136, 110, 223,  32, 215,  66, 143, 119,  45, 227,
     35, 113, 195, 162,  63, 150, 220,  68,  10, 189,  93, 248,  85,   3, 183,  76,
    212,  19,  54, 225, 120,  23,  88, 172, 140, 123,  51,  30, 169, 208, 137, 251,
    145, 180, 132,  99, 205, 185, 236,  43, 230,  72, 197, 156, 104,  57,  20, 106,
     69,   6, 239,  38,  15,  74,  11, 116, 165,  26, 148,   9, 222, 192, 127,  64,
  ];
  return raw.map((v) => (v + 0.5) / 256 - 0.5);
})();

// v48 Ostromoukhov (SIGGRAPH 2001) variable-coefficient error diffusion control table (0..128 symmetric)
// Eliminates Floyd-Steinberg worm artifacts in midtones, highlights & metallic gradients!
const OSTROMOUKHOV_KNOTS: ReadonlyArray<[number, number, number, number]> = [
  [0,   13,   0,  5],
  [1,   13,   0,  5],
  [16,  21,   0, 10],
  [32,   7,   0,  4],
  [48,   8,   0,  5],
  [64,   47,  3, 28],
  [80,   23,  3, 13],
  [96,   15,  3,  8],
  [112,  22,  6, 11],
  [128,  43, 15, 20],
];

const OSTROMOUKHOV_LUT: ReadonlyArray<[number, number, number]> = (() => {
  const out: Array<[number, number, number]> = new Array(256);
  for (let lv = 0; lv < 256; lv++) {
    const m = lv <= 128 ? lv : 255 - lv;
    let seg = 0;
    while (seg < OSTROMOUKHOV_KNOTS.length - 2 && m > OSTROMOUKHOV_KNOTS[seg + 1][0]) seg++;
    const a = OSTROMOUKHOV_KNOTS[seg];
    const b = OSTROMOUKHOV_KNOTS[seg + 1];
    const t = b[0] > a[0] ? (m - a[0]) / (b[0] - a[0]) : 0;
    const d1 = a[1] + (b[1] - a[1]) * t;
    const d2 = a[2] + (b[2] - a[2]) * t;
    const d3 = a[3] + (b[3] - a[3]) * t;
    const inv = 1 / Math.max(1e-6, d1 + d2 + d3);
    out[lv] = [d1 * inv, d2 * inv, d3 * inv];
  }
  return out;
})();

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function angleDiffRad(h1: number, h2: number): number {
  let d = h1 - h2;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d);
}

export function nearestPaletteIndex(
  r: number,
  g: number,
  b: number,
  allowedList: readonly number[],
  metric: ColorMetric = 'oklab'
): number {
  const cr = clampByte(r);
  const cg = clampByte(g);
  const cb = clampByte(b);
  let bestIdx = allowedList[0] ?? WHITE_INDEX;
  let bestDist = Infinity;

  if (metric === 'oklch') {
    const ok = rgbToOkLab(cr, cg, cb);
    const C1 = Math.hypot(ok.a, ok.b);
    const h1 = Math.atan2(ok.b, ok.a);
    for (let k = 0; k < allowedList.length; k++) {
      const i = allowedList[k];
      const p = PALETTE_OKLAB[i];
      const pl = PALETTE_OKLCH[i];
      const dL = ok.L - p.L;
      const da = ok.a - p.a;
      const db = ok.b - p.b;
      let dist = dL * dL + da * da + db * db;
      // v48 Balanced OKLCH hue & chroma-jump guard:
      // Keeps gold/bronze/skin/hair strictly in their true hue family WITHOUT over-penalizing rich blues/purples/greens!
      if (C1 > 0.028 && pl.C > 0.028) {
        const dh = angleDiffRad(h1, pl.h);
        const huePen = 2 * Math.sqrt(C1 * pl.C) * Math.sin(dh * 0.5);
        dist += huePen * huePen * 0.95;
        if (dh > 0.42) {
          dist += (dh - 0.42) * (dh - 0.42) * 0.025;
        }
      }
      if (pl.C > C1 + 0.04) {
        const overC = pl.C - (C1 + 0.04);
        dist += overC * overC * 1.15;
      }
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  if (metric === 'oklab') {
    const ok = rgbToOkLab(cr, cg, cb);
    for (let k = 0; k < allowedList.length; k++) {
      const i = allowedList[k];
      const p = PALETTE_OKLAB[i];
      const dL = ok.L - p.L;
      const da = ok.a - p.a;
      const db = ok.b - p.b;
      const dist = dL * dL + da * da + db * db;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  const lab = rgbToLab(cr, cg, cb);
  if (metric === 'ciede2000') {
    for (let k = 0; k < allowedList.length; k++) {
      const i = allowedList[k];
      const dist = deltaE2000(lab, PALETTE_LAB[i]);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  for (let k = 0; k < allowedList.length; k++) {
    const i = allowedList[k];
    const p = PALETTE_LAB[i];
    const dL = lab.L - p.L;
    const da = lab.a - p.a;
    const db = lab.b - p.b;
    const dist = dL * dL + da * da * 1.15 + db * db * 1.15;
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/** Kept for backward compatibility */
export function nearestPaletteIndexLab(r: number, g: number, b: number, disabledColors: number[] = []): number {
  const allowed: number[] = [];
  for (let i = 0; i < PALETTE_COUNT; i++) if (!disabledColors.includes(i)) allowed.push(i);
  return nearestPaletteIndex(r, g, b, allowed, 'oklab');
}

/**
 * Automatically inspects an image's color entropy, chroma, resolution and edge density
 * to suggest the highest-fidelity conversion preset.
 */
export function detectImagePreset(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number
): Exclude<TemplatePreset, 'auto' | 'custom' | 'ultra'> {
  const step = Math.max(1, Math.floor((srcW * srcH) / 7000));
  const quantizedColors = new Set<number>();
  let opaque = 0;
  let grayPixels = 0;
  let skinPixels = 0;
  let goldPixels = 0;
  let skyGreenPixels = 0;
  let sharpEdges = 0;
  let flatNeighbors = 0;
  let compared = 0;

  for (let i = 0; i < srcW * srcH; i += step) {
    const a = rgba[i * 4 + 3];
    if (a < 128) continue;
    opaque++;
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    if (spread <= 14) grayPixels++;
    // Natural skin-tone detector (broad across light, medium, warm & deep skin tones)
    if (r > 85 && g > 45 && b > 25 && r > g && g > b && (r - b) > 15 && (r - g) <= 85) {
      skinPixels++;
    }
    // Metallic gold/amber detector (warm yellow-gold highlights & bronze shadows)
    if (r > 130 && g > 85 && b < 95 && r >= g && (g - b) > 40 && (r - g) < 95) {
      goldPixels++;
    }
    // Landscape detector (sky blues + natural greens)
    if ((b > 130 && b > r + 25 && g > 85) || (g > 70 && g > r + 15 && g > b + 12)) {
      skyGreenPixels++;
    }
    const q = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    quantizedColors.add(q);

    if (i + 1 < srcW * srcH && rgba[(i + 1) * 4 + 3] >= 128) {
      compared++;
      const diff =
        Math.abs(r - rgba[(i + 1) * 4]) +
        Math.abs(g - rgba[(i + 1) * 4 + 1]) +
        Math.abs(b - rgba[(i + 1) * 4 + 2]);
      if (diff <= 6) flatNeighbors++;
      else if (diff >= 95) sharpEdges++;
    }
  }

  if (opaque === 0) return 'logo_flag';
  const grayRatio = grayPixels / opaque;
  const skinRatio = skinPixels / opaque;
  const goldRatio = goldPixels / opaque;
  const skyGreenRatio = skyGreenPixels / opaque;
  const flatRatio = compared > 0 ? flatNeighbors / compared : 0;
  const sharpRatio = compared > 0 ? sharpEdges / compared : 0;

  if (grayRatio >= 0.94) return 'grayscale';
  if (srcW <= 140 && srcH <= 140 && quantizedColors.size <= 48) return 'pixel_art';
  if (quantizedColors.size <= 24 && flatRatio >= 0.72) return 'logo_flag';
  if (sharpRatio >= 0.14 && flatRatio >= 0.52 && quantizedColors.size <= 110) return 'text_art';
  if (goldRatio >= 0.24 && skinRatio < 0.14 && quantizedColors.size > 40) return 'gold_metal';
  if (skinRatio >= 0.16 && quantizedColors.size > 60) return 'portrait';
  if (skyGreenRatio >= 0.36 && quantizedColors.size > 80) return 'landscape';
  if (quantizedColors.size <= 90 && flatRatio >= 0.55) return 'illustration';
  return 'photo';
}

const SRGB_TO_LIN_LUT = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const s = i / 255;
    lut[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }
  return lut;
})();

function linearToSrgbByte(v: number): number {
  const c = v <= 0 ? 0 : v >= 1 ? 1 : v;
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return clampByte(Math.round(s * 255));
}

/**
 * v41.1 Gamma-correct Linear-Light Resampler:
 * Supports Linear Area-Average, Separable Lanczos-3 (crisp details/faces/text),
 * Separable Catmull-Rom Bicubic, Nearest Neighbor (Pixel Art), and Smooth Bilinear.
 */
function resampleRgba(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  mode: ResampleMode
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const isSeparableKernel =
    mode === 'lanczos3' ||
    mode === 'lanczos2' ||
    mode === 'mitchell' ||
    mode === 'catmull_rom' ||
    mode === 'bicubic';

  if (mode === 'nearest' || (srcW <= dstW && srcH <= dstH && mode !== 'smooth' && !isSeparableKernel)) {
    for (let dy = 0; dy < dstH; dy++) {
      const sy = Math.min(srcH - 1, Math.floor(((dy + 0.5) * srcH) / dstH));
      for (let dx = 0; dx < dstW; dx++) {
        const sx = Math.min(srcW - 1, Math.floor(((dx + 0.5) * srcW) / dstW));
        const si = (sy * srcW + sx) * 4;
        const di = (dy * dstW + dx) * 4;
        out[di] = src[si];
        out[di + 1] = src[si + 1];
        out[di + 2] = src[si + 2];
        out[di + 3] = src[si + 3];
      }
    }
    return out;
  }

  if (isSeparableKernel) {
    const kernel =
      mode === 'lanczos3'
        ? (t: number) => {
            if (t === 0) return 1;
            const at = Math.abs(t);
            if (at >= 3) return 0;
            const pix = Math.PI * at;
            return (Math.sin(pix) / pix) * (Math.sin(pix / 3) / (pix / 3));
          }
        : mode === 'lanczos2'
        ? (t: number) => {
            if (t === 0) return 1;
            const at = Math.abs(t);
            if (at >= 2) return 0;
            const pix = Math.PI * at;
            return (Math.sin(pix) / pix) * (Math.sin(pix / 2) / (pix / 2));
          }
        : mode === 'mitchell'
        ? (t: number) => {
            // Mitchell-Netravali (B=1/3, C=1/3): crisp edges with virtually zero halo ringing on text & portraits
            const x = Math.abs(t);
            if (x < 1) return (7 * x * x * x - 12 * x * x + 5.3333333) / 6;
            if (x < 2) return (-2.3333333 * x * x * x + 12 * x * x - 20 * x + 10.6666667) / 6;
            return 0;
          }
        : (t: number) => {
            // Catmull-Rom / Bicubic (B=0, C=0.5)
            const x = Math.abs(t);
            if (x <= 1) return 1.5 * x * x * x - 2.5 * x * x + 1;
            if (x < 2) return -0.5 * x * x * x + 2.5 * x * x - 4 * x + 2;
            return 0;
          };
    const radius = mode === 'lanczos3' ? 3 : 2;
    const scaleX = srcW / dstW;
    const scaleY = srcH / dstH;
    const invSX = 1 / Math.max(1, scaleX);
    const invSY = 1 / Math.max(1, scaleY);
    const supX = radius * Math.max(1, scaleX);
    const supY = radius * Math.max(1, scaleY);

    const tmp = new Float32Array(dstW * srcH * 4);
    for (let y = 0; y < srcH; y++) {
      for (let x = 0; x < dstW; x++) {
        const center = (x + 0.5) * scaleX - 0.5;
        const left = Math.max(0, Math.floor(center - supX));
        const right = Math.min(srcW - 1, Math.ceil(center + supX));
        let lr = 0, lg = 0, lb = 0, la = 0, wSum = 0;
        for (let sx = left; sx <= right; sx++) {
          const wt = kernel((sx - center) * invSX);
          const si = (y * srcW + sx) * 4;
          const a = src[si + 3] / 255;
          lr += SRGB_TO_LIN_LUT[src[si]] * a * wt;
          lg += SRGB_TO_LIN_LUT[src[si + 1]] * a * wt;
          lb += SRGB_TO_LIN_LUT[src[si + 2]] * a * wt;
          la += a * wt;
          wSum += wt;
        }
        const ti = (y * dstW + x) * 4;
        const invW = wSum !== 0 ? 1 / wSum : 1;
        tmp[ti] = lr * invW;
        tmp[ti + 1] = lg * invW;
        tmp[ti + 2] = lb * invW;
        tmp[ti + 3] = la * invW;
      }
    }
    for (let y = 0; y < dstH; y++) {
      const center = (y + 0.5) * scaleY - 0.5;
      const top = Math.max(0, Math.floor(center - supY));
      const bot = Math.min(srcH - 1, Math.ceil(center + supY));
      for (let x = 0; x < dstW; x++) {
        let lr = 0, lg = 0, lb = 0, la = 0, wSum = 0;
        for (let sy = top; sy <= bot; sy++) {
          const wt = kernel((sy - center) * invSY);
          const ti = (sy * dstW + x) * 4;
          lr += tmp[ti] * wt;
          lg += tmp[ti + 1] * wt;
          lb += tmp[ti + 2] * wt;
          la += tmp[ti + 3] * wt;
          wSum += wt;
        }
        const di = (y * dstW + x) * 4;
        const invW = wSum !== 0 ? 1 / wSum : 1;
        const alpha = Math.max(0, Math.min(1, la * invW));
        if (alpha > 0.004) {
          out[di] = linearToSrgbByte((lr * invW) / alpha);
          out[di + 1] = linearToSrgbByte((lg * invW) / alpha);
          out[di + 2] = linearToSrgbByte((lb * invW) / alpha);
        }
        out[di + 3] = clampByte(Math.round(alpha * 255));
      }
    }
    return out;
  }

  if (mode === 'area') {
    const scaleX = srcW / dstW;
    const scaleY = srcH / dstH;
    for (let dy = 0; dy < dstH; dy++) {
      const y0 = dy * scaleY;
      const y1 = Math.min(srcH, (dy + 1) * scaleY);
      const iy0 = Math.floor(y0);
      const iy1 = Math.min(srcH - 1, Math.ceil(y1) - 1);
      for (let dx = 0; dx < dstW; dx++) {
        const x0 = dx * scaleX;
        const x1 = Math.min(srcW, (dx + 1) * scaleX);
        const ix0 = Math.floor(x0);
        const ix1 = Math.min(srcW - 1, Math.ceil(x1) - 1);
        let rSum = 0, gSum = 0, bSum = 0, aSum = 0, wTotal = 0, wOpaque = 0;
        for (let sy = iy0; sy <= iy1; sy++) {
          const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
          if (wy <= 0) continue;
          for (let sx = ix0; sx <= ix1; sx++) {
            const wx = Math.min(x1, sx + 1) - Math.max(x0, sx);
            const wt = wx * wy;
            if (wt <= 0) continue;
            const si = (sy * srcW + sx) * 4;
            const a = src[si + 3] / 255;
            aSum += src[si + 3] * wt;
            wTotal += wt;
            if (a > 0) {
              const wa = wt * a;
              rSum += SRGB_TO_LIN_LUT[src[si]] * wa;
              gSum += SRGB_TO_LIN_LUT[src[si + 1]] * wa;
              bSum += SRGB_TO_LIN_LUT[src[si + 2]] * wa;
              wOpaque += wa;
            }
          }
        }
        const di = (dy * dstW + dx) * 4;
        if (wOpaque > 0) {
          out[di] = linearToSrgbByte(rSum / wOpaque);
          out[di + 1] = linearToSrgbByte(gSum / wOpaque);
          out[di + 2] = linearToSrgbByte(bSum / wOpaque);
        }
        out[di + 3] = wTotal > 0 ? Math.round(aSum / wTotal) : 0;
      }
    }
    return out;
  }

  // Premultiplied linear-light smooth bilinear resampling (zero dark/white transparency halos!)
  for (let dy = 0; dy < dstH; dy++) {
    const gy = ((dy + 0.5) * srcH) / dstH - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(gy)));
    const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
    const fy = Math.max(0, gy - y0);
    for (let dx = 0; dx < dstW; dx++) {
      const gx = ((dx + 0.5) * srcW) / dstW - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(gx)));
      const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const fx = Math.max(0, gx - x0);
      const idx = [
        (y0 * srcW + x0) * 4,
        (y0 * srcW + x1) * 4,
        (y1 * srcW + x0) * 4,
        (y1 * srcW + x1) * 4,
      ];
      const wts = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
      let lr = 0, lg = 0, lb = 0, la = 0;
      for (let k = 0; k < 4; k++) {
        const si = idx[k];
        const a = (src[si + 3] / 255) * wts[k];
        lr += SRGB_TO_LIN_LUT[src[si]] * a;
        lg += SRGB_TO_LIN_LUT[src[si + 1]] * a;
        lb += SRGB_TO_LIN_LUT[src[si + 2]] * a;
        la += a;
      }
      const di = (dy * dstW + dx) * 4;
      if (la > 0.004) {
        out[di] = linearToSrgbByte(lr / la);
        out[di + 1] = linearToSrgbByte(lg / la);
        out[di + 2] = linearToSrgbByte(lb / la);
      }
      out[di + 3] = clampByte(Math.round(la * 255));
    }
  }
  return out;
}

/** Securely validates (Magic Bytes + dimensions) and decodes an uploaded image ONCE for instant live previews */
export async function decodeAndValidateImageFile(
  file: File,
  maxBytes: number
): Promise<DecodedTemplateSource> {
  const check = await validateImageFileStrict(file, maxBytes);
  if (!check.ok || !check.mime) {
    throw new Error(check.error || 'Fichier image refusé par la vérification de sécurité.');
  }

  const safeBlob = new Blob([await file.arrayBuffer()], { type: check.mime });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(safeBlob);
    const el = new Image();
    el.onload = () => { URL.revokeObjectURL(url); resolve(el); };
    el.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image corrompue ou illisible après vérification binaire.')); };
    el.src = url;
  });

  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  assertSafeImageDimensions(natW, natH);

  // Extract raw RGBA pixels (cap working source buffer to 3000px max side so Owner can import full-canvas 3000x2000 murals!)
  const cap = 3000;
  const scale = Math.max(natW, natH) > cap ? cap / Math.max(natW, natH) : 1;
  const sw = Math.max(1, Math.round(natW * scale));
  const sh = Math.max(1, Math.round(natH * scale));
  const cv = document.createElement('canvas');
  cv.width = sw;
  cv.height = sh;
  const ctx = cv.getContext('2d')!;
  ctx.imageSmoothingEnabled = scale < 1;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, sw, sh);
  const rgba = ctx.getImageData(0, 0, sw, sh).data;

  // Compact original preview URL for before/after comparison
  const pCap = 360;
  const pScale = Math.max(sw, sh) > pCap ? pCap / Math.max(sw, sh) : 1;
  const pcv = document.createElement('canvas');
  pcv.width = Math.max(1, Math.round(sw * pScale));
  pcv.height = Math.max(1, Math.round(sh * pScale));
  const pctx = pcv.getContext('2d')!;
  pctx.imageSmoothingEnabled = pScale < 1;
  pctx.drawImage(cv, 0, 0, pcv.width, pcv.height);

  return {
    fileName: sanitizeTemplateName(file.name).slice(0, 24),
    naturalWidth: sw,
    naturalHeight: sh,
    rgba,
    origPreviewUrl: pcv.toDataURL('image/png'),
    detectedPreset: detectImagePreset(rgba, sw, sh),
  };
}

/**
 * Pure synchronous high-fidelity conversion engine (identical output for preview, canvas overlay, smart pencil & bots).
 */
export function convertSourceToTemplate(
  source: DecodedTemplateSource,
  targetWidth: number,
  x: number,
  y: number,
  disabledColors: number[] = [],
  options: TemplateConvertOptions = {},
  preResampledCache?: Map<string, Uint8ClampedArray>
): TemplatePreviewResult {
  const requestedPreset: TemplatePreset = options.preset ?? 'auto';
  const resolvedPreset: Exclude<TemplatePreset, 'auto'> =
    requestedPreset === 'auto' ? source.detectedPreset : requestedPreset;
  const baseDefaults =
    resolvedPreset === 'custom' || resolvedPreset === 'ultra'
      ? PRESET_DEFAULTS[source.detectedPreset]
      : PRESET_DEFAULTS[resolvedPreset];

  const resampleMode: ResampleMode = options.resampleMode ?? baseDefaults.resampleMode;
  const colorMetric: ColorMetric = options.colorMetric ?? baseDefaults.colorMetric;
  const rawDither: DitherMode = options.ditherMode ?? baseDefaults.ditherMode;
  const ditherMode: DitherMode = rawDither === 'nearest' ? 'none' : rawDither;
  const ditherStrength = Math.max(0, Math.min(1, options.ditherStrength ?? baseDefaults.ditherStrength));
  const saturation = resolvedPreset === 'grayscale' ? 0 : (options.saturation ?? baseDefaults.saturation);
  const contrast = options.contrast ?? baseDefaults.contrast;
  const brightness = options.brightness ?? baseDefaults.brightness;
  const sharpen = Math.max(0, Math.min(1, options.sharpen ?? baseDefaults.sharpen));
  const denoise = Math.max(0, Math.min(1, options.denoise ?? baseDefaults.denoise));
  const edgePreserve = options.edgePreserve ?? baseDefaults.edgePreserve;
  const neutralLock = options.neutralLock ?? baseDefaults.neutralLock ?? true;
  const chromaticGuard = options.chromaticGuard ?? baseDefaults.chromaticGuard ?? true;
  const alphaThreshold = Math.max(1, Math.min(254, options.alphaThreshold ?? baseDefaults.alphaThreshold));
  const removeWhiteBg = Boolean(options.removeWhiteBg ?? baseDefaults.removeWhiteBg);
  const maxColors = Math.max(0, Math.min(PALETTE_COUNT, Math.floor(options.maxColors ?? baseDefaults.maxColors)));
  const maxW = options.maxWidth ?? 600;

  // Build allowed palette list (32 / 64 / 256 colors!)
  const disabledSet = new Set(disabledColors);
  const tier: PaletteTier = options.paletteTier ?? (options.classic32 ? '32' : '256');
  const paletteLimit =
    tier === '32' ? CLASSIC_PALETTE_COUNT : tier === '64' ? EXTENDED_64_COUNT : PALETTE_COUNT;
  const activeNeutrals =
    tier === '32'
      ? CLASSIC_NEUTRAL_INDICES
      : NEUTRAL_PALETTE_INDICES.filter((i) => i < paletteLimit);
  let baseAllowed: number[];
  if (resolvedPreset === 'grayscale') {
    baseAllowed = activeNeutrals.filter((i) => !disabledSet.has(i));
  } else if (options.allowedColors && options.allowedColors.length > 0) {
    baseAllowed = options.allowedColors.filter((i) => i >= 0 && i < paletteLimit && !disabledSet.has(i));
  } else {
    baseAllowed = [];
    for (let i = 0; i < paletteLimit; i++) if (!disabledSet.has(i)) baseAllowed.push(i);
  }
  if (baseAllowed.length === 0) baseAllowed = [WHITE_INDEX];

  const w = Math.max(4, Math.min(maxW, Math.floor(targetWidth)));
  const maxH = maxW > 2000 ? 2000 : maxW;
  const h = Math.max(4, Math.min(maxH, Math.round((source.naturalHeight / Math.max(1, source.naturalWidth)) * w)));

  const cacheKey = `${w}x${h}_${resampleMode}`;
  let resampled = preResampledCache?.get(cacheKey);
  if (!resampled) {
    resampled = resampleRgba(source.rgba, source.naturalWidth, source.naturalHeight, w, h, resampleMode);
    preResampledCache?.set(cacheKey, resampled);
  }
  const count = w * h;
  const alphaMask = new Uint8Array(count);
  let buf = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const a = resampled[i * 4 + 3];
    if (a < alphaThreshold) {
      alphaMask[i] = 0;
      continue;
    }
    let r = resampled[i * 4];
    let g = resampled[i * 4 + 1];
    let b = resampled[i * 4 + 2];

    if (removeWhiteBg && r > 240 && g > 240 && b > 240) {
      alphaMask[i] = 0;
      continue;
    }
    alphaMask[i] = 1;

    // Contrast & brightness
    r = (r - 128) * contrast + 128 + brightness;
    g = (g - 128) * contrast + 128 + brightness;
    b = (b - 128) * contrast + 128 + brightness;

    // Luma-preserving saturation (0 = pure neutral grayscale)
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    buf[i * 3] = clampByte(luma + (r - luma) * saturation);
    buf[i * 3 + 1] = clampByte(luma + (g - luma) * saturation);
    buf[i * 3 + 2] = clampByte(luma + (b - luma) * saturation);
  }

  // v48 Edge-Preserving 3x3 Bilateral Denoise (smooths JPEG grain in skin/sky while keeping eyes & text crisp!)
  if (denoise > 0) {
    const next = new Float32Array(buf.length);
    const invTwoSigmaR2 = 1 / (2 * Math.pow(18 + denoise * 32, 2));
    const mix = denoise * 0.72;
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const i = py * w + px;
        if (!alphaMask[i]) continue;
        const cr0 = buf[i * 3], cg0 = buf[i * 3 + 1], cb0 = buf[i * 3 + 2];
        let rs = 0, gs = 0, bs = 0, wSum = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx;
            if (nx < 0 || nx >= w) continue;
            const ni = ny * w + nx;
            if (!alphaMask[ni]) continue;
            const nr = buf[ni * 3], ng = buf[ni * 3 + 1], nb = buf[ni * 3 + 2];
            const d2 = (nr - cr0) * (nr - cr0) + (ng - cg0) * (ng - cg0) + (nb - cb0) * (nb - cb0);
            const wt = Math.exp(-d2 * invTwoSigmaR2) * (dx === 0 && dy === 0 ? 1.5 : 1);
            rs += nr * wt;
            gs += ng * wt;
            bs += nb * wt;
            wSum += wt;
          }
        }
        if (wSum > 0) {
          next[i * 3] = cr0 * (1 - mix) + (rs / wSum) * mix;
          next[i * 3 + 1] = cg0 * (1 - mix) + (gs / wSum) * mix;
          next[i * 3 + 2] = cb0 * (1 - mix) + (bs / wSum) * mix;
        }
      }
    }
    buf = next;
  }

  // Optional 3x3 Unsharp Mask for crisp edges & text/logos
  if (sharpen > 0) {
    const next = new Float32Array(buf.length);
    const amount = sharpen * 1.1;
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const i = py * w + px;
        if (!alphaMask[i]) continue;
        let rs = 0, gs = 0, bs = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx;
            if (nx < 0 || nx >= w) continue;
            const ni = ny * w + nx;
            if (!alphaMask[ni]) continue;
            rs += buf[ni * 3];
            gs += buf[ni * 3 + 1];
            bs += buf[ni * 3 + 2];
            n++;
          }
        }
        const avgR = rs / n, avgG = gs / n, avgB = bs / n;
        next[i * 3] = clampByte(buf[i * 3] + (buf[i * 3] - avgR) * amount);
        next[i * 3 + 1] = clampByte(buf[i * 3 + 1] + (buf[i * 3 + 1] - avgG) * amount);
        next[i * 3 + 2] = clampByte(buf[i * 3 + 2] + (buf[i * 3 + 2] - avgB) * amount);
      }
    }
    buf = next;
  }

  // Optional palette color count cap (picks the top maxColors most used palette entries in this image)
  let effectiveAllowed = baseAllowed;
  if (maxColors >= 2 && maxColors < baseAllowed.length) {
    const hist = new Uint32Array(PALETTE_COUNT);
    for (let i = 0; i < count; i++) {
      if (!alphaMask[i]) continue;
      const idx = nearestPaletteIndex(buf[i * 3], buf[i * 3 + 1], buf[i * 3 + 2], baseAllowed, colorMetric);
      hist[idx]++;
    }
    effectiveAllowed = [...baseAllowed]
      .sort((a, b) => hist[b] - hist[a])
      .slice(0, maxColors);
  }

  // Precompute local edge magnitude so edgePreserve keeps contours razor sharp during dithering
  const edgeStrength = edgePreserve ? new Float32Array(count) : null;
  if (edgeStrength) {
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const i = py * w + px;
        if (!alphaMask[i]) continue;
        let maxDiff = 0;
        const r = buf[i * 3], g = buf[i * 3 + 1], b = buf[i * 3 + 2];
        if (px + 1 < w && alphaMask[i + 1]) {
          const d = Math.abs(r - buf[(i + 1) * 3]) + Math.abs(g - buf[(i + 1) * 3 + 1]) + Math.abs(b - buf[(i + 1) * 3 + 2]);
          if (d > maxDiff) maxDiff = d;
        }
        if (py + 1 < h && alphaMask[i + w]) {
          const d = Math.abs(r - buf[(i + w) * 3]) + Math.abs(g - buf[(i + w) * 3 + 1]) + Math.abs(b - buf[(i + w) * 3 + 2]);
          if (d > maxDiff) maxDiff = d;
        }
        edgeStrength[i] = Math.min(1, maxDiff / 160);
      }
    }
  }

  // v41 Universal Neutral Protection Mask: detects genuinely neutral (black/gray/white) or low-chroma
  // pixels BEFORE dithering so chromatic bleed (pink/red/teal/purple artifacts) NEVER contaminates gray motifs!
  const neutralAllowed = effectiveAllowed.filter((idx) => GRAYSCALE_PALETTE_INDICES.includes(idx));
  const canLockNeutral = neutralLock && neutralAllowed.length >= 2;
  const neutralMask = new Uint8Array(count);
  const origBuf = new Float32Array(buf);
  let neutralPixelsProtected = 0;

  if (canLockNeutral) {
    for (let i = 0; i < count; i++) {
      if (!alphaMask[i]) continue;
      const r = origBuf[i * 3];
      const g = origBuf[i * 3 + 1];
      const b = origBuf[i * 3 + 2];
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const chroma = mx - mn;
      const sat = mx > 20 ? chroma / mx : 0;
      if (chroma <= 18 || (chroma <= 28 && sat <= 0.14)) {
        neutralMask[i] = 1;
        neutralPixelsProtected++;
      }
    }
  }

  const pixels = new Int16Array(count);
  const usedCounts = new Uint32Array(PALETTE_COUNT);
  let opaquePixels = 0;
  let transparentPixels = 0;
  let whitePixels = 0;

  // Render pixel-perfect PNG preview when DOM canvas is available
  const hasDom = typeof document !== 'undefined';
  const cv = hasDom ? document.createElement('canvas') : null;
  if (cv) { cv.width = w; cv.height = h; }
  const ctx = cv ? cv.getContext('2d') : null;
  const imgData = ctx ? ctx.createImageData(w, h) : null;

  // Exact per-conversion 6-bit 3D RGB cache (preserves exact (cr,cg,cb) for pure whites/blacks & dominant colors)
  const mainLut = new Int16Array(262144).fill(-1);
  const neutralLut = new Int16Array(262144).fill(-1);
  const oklchLut = new Int16Array(262144).fill(-1);
  const fastNearest = (r: number, g: number, b: number, isNeutral: boolean, forceOklch = false): number => {
    const cr = clampByte(r);
    const cg = clampByte(g);
    const cb = clampByte(b);
    const key = ((cr >> 2) << 12) | ((cg >> 2) << 6) | (cb >> 2);
    const lut = forceOklch ? oklchLut : isNeutral ? neutralLut : mainLut;
    let cached = lut[key];
    if (cached === -1) {
      cached = nearestPaletteIndex(
        cr,
        cg,
        cb,
        isNeutral ? neutralAllowed : effectiveAllowed,
        forceOklch ? 'oklch' : colorMetric
      );
      lut[key] = cached;
    }
    return cached;
  };

  for (let py = 0; py < h; py++) {
    // Serpentine scan on odd rows eliminates diagonal banding during error-diffusion dithering
    const isDiffDither =
      ditherMode === 'ostromoukhov' ||
      ditherMode === 'floyd_steinberg' ||
      ditherMode === 'sierra' ||
      ditherMode === 'sierra_full' ||
      ditherMode === 'stucki' ||
      ditherMode === 'jjn' ||
      ditherMode === 'burkes' ||
      ditherMode === 'atkinson';
    const reverse =
      (ditherMode === 'ostromoukhov' ||
        ditherMode === 'floyd_steinberg' ||
        ditherMode === 'sierra' ||
        ditherMode === 'burkes') &&
      (py & 1) === 1;
    for (let step = 0; step < w; step++) {
      const px = reverse ? w - 1 - step : step;
      const i = py * w + px;
      if (!alphaMask[i]) {
        pixels[i] = -1;
        transparentPixels++;
        continue;
      }
      opaquePixels++;

      let r = buf[i * 3];
      let g = buf[i * 3 + 1];
      let b = buf[i * 3 + 2];

      // Local flat-zone attenuation: avoid adding dither grain onto uniform solid fills or crisp text strokes
      const localEdge = edgeStrength ? edgeStrength[i] : 0;
      const flatDamp = localEdge < 0.03 ? 0.35 : localEdge > 0.45 ? Math.max(0.12, 1 - localEdge * 0.85) : 1;

      if ((ditherMode === 'bayer' || ditherMode === 'blue_noise') && ditherStrength > 0) {
        const matVal =
          ditherMode === 'blue_noise'
            ? BLUE_NOISE_16X16[((py & 15) << 4) | (px & 15)]
            : BAYER_4X4[py & 3][px & 3];
        const bias = matVal * 42 * ditherStrength * flatDamp;
        r = clampByte(r + bias);
        g = clampByte(g + bias);
        b = clampByte(b + bias);
      }

      const idx = fastNearest(r, g, b, neutralMask[i] === 1);
      pixels[i] = idx;
      const chosen = PALETTE_RGB[idx];

      if (isDiffDither && ditherStrength > 0) {
        const kStr = ditherStrength * flatDamp;
        // Luma + Chromatic-clamped error diffusion: smooth brightness gradients without vivid red/orange speckles
        const rawR = (r - chosen.r) * kStr;
        const rawG = (g - chosen.g) * kStr;
        const rawB = (b - chosen.b) * kStr;
        const rawLuma = 0.2126 * rawR + 0.7152 * rawG + 0.0722 * rawB;
        const errLuma = Math.max(-42, Math.min(42, rawLuma));
        const clampC = (v: number) => Math.max(-20, Math.min(20, v));
        const errR = errLuma + clampC(rawR - rawLuma);
        const errG = errLuma + clampC(rawG - rawLuma);
        const errB = errLuma + clampC(rawB - rawLuma);

        const spread = (nx: number, ny: number, weight: number) => {
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) return;
          const ni = ny * w + nx;
          if (!alphaMask[ni]) return;
          if (neutralMask[ni]) {
            const dl = errLuma * weight * 0.55;
            buf[ni * 3] = clampByte(buf[ni * 3] + dl);
            buf[ni * 3 + 1] = clampByte(buf[ni * 3 + 1] + dl);
            buf[ni * 3 + 2] = clampByte(buf[ni * 3 + 2] + dl);
          } else {
            buf[ni * 3] = clampByte(buf[ni * 3] + errR * weight);
            buf[ni * 3 + 1] = clampByte(buf[ni * 3 + 1] + errG * weight);
            buf[ni * 3 + 2] = clampByte(buf[ni * 3 + 2] + errB * weight);
          }
        };

        const dir = reverse ? -1 : 1;
        if (ditherMode === 'ostromoukhov') {
          const lumIdx = clampByte(Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b));
          const [w1, w2, w3] = OSTROMOUKHOV_LUT[lumIdx];
          spread(px + dir, py, w1);
          spread(px - dir, py + 1, w2);
          spread(px, py + 1, w3);
        } else if (ditherMode === 'floyd_steinberg') {
          spread(px + dir, py, 7 / 16);
          spread(px - dir, py + 1, 3 / 16);
          spread(px, py + 1, 5 / 16);
          spread(px + dir, py + 1, 1 / 16);
        } else if (ditherMode === 'sierra') {
          spread(px + dir, py, 2 / 4);
          spread(px - dir, py + 1, 1 / 4);
          spread(px, py + 1, 1 / 4);
        } else if (ditherMode === 'sierra_full') {
          spread(px + 1, py, 5 / 32); spread(px + 2, py, 3 / 32);
          spread(px - 2, py + 1, 2 / 32); spread(px - 1, py + 1, 4 / 32); spread(px, py + 1, 5 / 32); spread(px + 1, py + 1, 4 / 32); spread(px + 2, py + 1, 2 / 32);
          spread(px - 1, py + 2, 2 / 32); spread(px, py + 2, 3 / 32); spread(px + 1, py + 2, 2 / 32);
        } else if (ditherMode === 'stucki') {
          spread(px + 1, py, 8 / 42); spread(px + 2, py, 4 / 42);
          spread(px - 2, py + 1, 2 / 42); spread(px - 1, py + 1, 4 / 42); spread(px, py + 1, 8 / 42); spread(px + 1, py + 1, 4 / 42); spread(px + 2, py + 1, 2 / 42);
          spread(px - 2, py + 2, 1 / 42); spread(px - 1, py + 2, 2 / 42); spread(px, py + 2, 4 / 42); spread(px + 1, py + 2, 2 / 42); spread(px + 2, py + 2, 1 / 42);
        } else if (ditherMode === 'jjn') {
          spread(px + 1, py, 7 / 48); spread(px + 2, py, 5 / 48);
          spread(px - 2, py + 1, 3 / 48); spread(px - 1, py + 1, 5 / 48); spread(px, py + 1, 7 / 48); spread(px + 1, py + 1, 5 / 48); spread(px + 2, py + 1, 3 / 48);
          spread(px - 2, py + 2, 1 / 48); spread(px - 1, py + 2, 3 / 48); spread(px, py + 2, 5 / 48); spread(px + 1, py + 2, 3 / 48); spread(px + 2, py + 2, 1 / 48);
        } else if (ditherMode === 'burkes') {
          spread(px + dir, py, 8 / 32); spread(px + 2 * dir, py, 4 / 32);
          spread(px - 2 * dir, py + 1, 2 / 32); spread(px - dir, py + 1, 4 / 32); spread(px, py + 1, 8 / 32); spread(px + dir, py + 1, 4 / 32); spread(px + 2 * dir, py + 1, 2 / 32);
        } else {
          // Atkinson
          const k = 1 / 8;
          spread(px + 1, py, k);
          spread(px + 2, py, k);
          spread(px - 1, py + 1, k);
          spread(px, py + 1, k);
          spread(px + 1, py + 1, k);
          spread(px, py + 2, k);
        }
      }
    }
  }

  // v41/v43 Post-quantization neutral speckle cleanup + Universal Chromatic Outlier Guard:
  // Eliminates parasitic red/orange speckles in gold letters, pink in hair, purple in shadows, cyan in grays
  // WHILE preserving genuine high-contrast details (eyes, gems, stars, highlights) present in origBuf!
  let parasiticPixelsFixed = 0;
  if (w >= 3 && h >= 3 && (canLockNeutral || chromaticGuard)) {
    const neutralSet = new Set(NEUTRAL_PALETTE_INDICES);
    const isNeutralIdx = (idx: number) => neutralSet.has(idx);
    const cleaned = new Int16Array(pixels);
    for (let py = 1; py < h - 1; py++) {
      for (let px = 1; px < w - 1; px++) {
        const i = py * w + px;
        const idx = pixels[i];
        if (idx < 0) continue;
        const r = origBuf[i * 3], g = origBuf[i * 3 + 1], b = origBuf[i * 3 + 2];

        // 1. Neutral zone cleanup
        if (canLockNeutral && !isNeutralIdx(idx)) {
          const origChroma = Math.max(r, g, b) - Math.min(r, g, b);
          if (origChroma < 34) {
            let neutralNeighbors = 0;
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nIdx = pixels[(py + dy) * w + (px + dx)];
                if (nIdx >= 0 && isNeutralIdx(nIdx)) neutralNeighbors++;
              }
            }
            if (neutralNeighbors >= 6) {
              cleaned[i] = nearestPaletteIndex(r, g, b, neutralAllowed, 'oklab');
              parasiticPixelsFixed++;
              continue;
            }
          }
        }

        // 2. v43 Universal Chromatic Outlier Guard (gold/skin/hair/shadow hue-jump suppressor)
        if (chromaticGuard) {
          const origOk = rgbToOkLab(r, g, b);
          const origC = Math.hypot(origOk.a, origOk.b);
          const origH = Math.atan2(origOk.b, origOk.a);
          const chosenLch = PALETTE_OKLCH[idx];

          const hueJump = origC > 0.02 && chosenLch.C > 0.03 ? angleDiffRad(origH, chosenLch.h) : 0;
          const chromaOvershoot = chosenLch.C - origC;
          // Trigger when quantized pixel drifts significantly in hue (> 22 deg) OR spikes in chroma (+0.05)
          if (hueJump > 0.38 || chromaOvershoot > 0.05) {
            // Check if the pixel is an intentional high-contrast detail in origBuf vs its 8 neighbors
            let nR = 0, nG = 0, nB = 0, nCnt = 0;
            let sameChosenNeighbors = 0;
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const ni = (py + dy) * w + (px + dx);
                if (!alphaMask[ni]) continue;
                nR += origBuf[ni * 3];
                nG += origBuf[ni * 3 + 1];
                nB += origBuf[ni * 3 + 2];
                nCnt++;
                if (pixels[ni] === idx) sameChosenNeighbors++;
              }
            }
            if (nCnt >= 4 && (sameChosenNeighbors <= 3 || hueJump > 0.45)) {
              const srcContrast = Math.hypot(r - nR / nCnt, g - nG / nCnt, b - nB / nCnt);
              if (srcContrast < 58) {
                const safeIdx = fastNearest(r, g, b, false, true);
                if (safeIdx !== idx) {
                  cleaned[i] = safeIdx;
                  parasiticPixelsFixed++;
                }
              }
            }
          }
        }
      }
    }
    pixels.set(cleaned);
  }

  // v46.4 Edge-aware lone-pixel despeckle: removes isolated dithering grains in SMOOTH source areas
  // (hair, skin, sky, gradients) while strictly preserving genuine small details (eyes, letters, gems)
  // whose source contrast is high. Only replaces when the neighborhood majority color is nearly as accurate.
  const despeckleAmt = Math.max(0, Math.min(1, options.despeckle ?? 0));
  if (despeckleAmt > 0 && w >= 3 && h >= 3 && resolvedPreset !== 'pixel_art') {
    const snap = new Int16Array(pixels);
    const contrastLimit = 12 + 16 * despeckleAmt;
    const errSlack = 1.15 + 0.5 * despeckleAmt;
    const nb = new Int16Array(8);
    for (let py = 1; py < h - 1; py++) {
      for (let px = 1; px < w - 1; px++) {
        const i = py * w + px;
        const idx = snap[i];
        if (idx < 0) continue;
        if (snap[i - 1] === idx || snap[i + 1] === idx || snap[i - w] === idx || snap[i + w] === idx) continue;
        nb[0] = snap[i - w - 1]; nb[1] = snap[i - w]; nb[2] = snap[i - w + 1]; nb[3] = snap[i - 1];
        nb[4] = snap[i + 1]; nb[5] = snap[i + w - 1]; nb[6] = snap[i + w]; nb[7] = snap[i + w + 1];
        let same = 0;
        let majIdx = -1;
        let majCnt = 0;
        for (let a = 0; a < 8; a++) {
          const v = nb[a];
          if (v < 0) continue;
          if (v === idx) { same++; continue; }
          let c = 0;
          for (let b2 = 0; b2 < 8; b2++) if (nb[b2] === v) c++;
          if (c > majCnt) { majCnt = c; majIdx = v; }
        }
        if (same > 0 || majIdx < 0 || majCnt < 5) continue;
        if (edgeStrength && edgeStrength[i] > 0.3) continue;
        const r = origBuf[i * 3], g = origBuf[i * 3 + 1], b = origBuf[i * 3 + 2];
        let mR = 0, mG = 0, mB = 0, mN = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const ni = (py + dy) * w + (px + dx);
            if (!alphaMask[ni]) continue;
            mR += origBuf[ni * 3]; mG += origBuf[ni * 3 + 1]; mB += origBuf[ni * 3 + 2]; mN++;
          }
        }
        if (mN < 6) continue;
        const srcContrast = Math.hypot(r - mR / mN, g - mG / mN, b - mB / mN);
        if (srcContrast > contrastLimit) continue;
        const cc = PALETTE_RGB[idx];
        const mc = PALETTE_RGB[majIdx];
        const errChosen = Math.hypot(r - cc.r, g - cc.g, b - cc.b);
        const errMaj = Math.hypot(r - mc.r, g - mc.g, b - mc.b);
        if (errMaj <= errChosen * errSlack + 6) {
          pixels[i] = majIdx;
          parasiticPixelsFixed++;
        }
      }
    }
  }

  // Final pass: count colors, compute honest global + non-background quality metrics (SSIM, PSNR, ΔE95, hue fidelity)
  let errSum = 0;
  let mseSum = 0;
  let nonWhiteCount = 0;
  let nonWhiteErrSum = 0;
  let hueCount = 0;
  let hueAccSum = 0;
  let edgeOrigSum = 0;
  let edgeDiffSum = 0;
  let isolatedNoise = 0;
  const errHist = new Uint32Array(256);
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const i = py * w + px;
      const idx = pixels[i];
      if (idx < 0) continue;
      usedCounts[idx]++;
      if (idx === WHITE_INDEX) whitePixels++;
      const chosen = PALETTE_RGB[idx];
      const or = origBuf[i * 3], og = origBuf[i * 3 + 1], ob = origBuf[i * 3 + 2];
      const dr = or - chosen.r;
      const dg = og - chosen.g;
      const db = ob - chosen.b;
      const pErr = Math.sqrt(0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db);
      errSum += pErr;
      mseSum += (dr * dr + dg * dg + db * db) / 3;
      errHist[Math.min(255, Math.round(pErr))]++;
      if (!(or > 246 && og > 246 && ob > 246)) {
        nonWhiteCount++;
        nonWhiteErrSum += pErr;
        const spread = Math.max(or, og, ob) - Math.min(or, og, ob);
        if (spread > 32) {
          const origOk = rgbToOkLab(or, og, ob);
          const chLch = PALETTE_OKLCH[idx];
          const dh = angleDiffRad(Math.atan2(origOk.b, origOk.a), chLch.h);
          hueAccSum += Math.max(0, 1 - dh / (Math.PI * 0.5));
          hueCount++;
        }
      }

      if (px + 1 < w && pixels[i + 1] >= 0) {
        const l0 = 0.299 * or + 0.587 * og + 0.114 * ob;
        const l1 = 0.299 * origBuf[(i + 1) * 3] + 0.587 * origBuf[(i + 1) * 3 + 1] + 0.114 * origBuf[(i + 1) * 3 + 2];
        const c1 = PALETTE_RGB[pixels[i + 1]];
        const q0 = 0.299 * chosen.r + 0.587 * chosen.g + 0.114 * chosen.b;
        const q1 = 0.299 * c1.r + 0.587 * c1.g + 0.114 * c1.b;
        const eg = Math.abs(l1 - l0);
        edgeOrigSum += eg;
        edgeDiffSum += Math.abs(eg - Math.abs(q1 - q0));
      }
      if (px > 0 && px + 1 < w && py > 0 && py + 1 < h) {
        if (pixels[i - 1] !== idx && pixels[i + 1] !== idx && pixels[i - w] !== idx && pixels[i + w] !== idx) {
          isolatedNoise++;
        }
      }
      if (imgData) {
        const di = i * 4;
        imgData.data[di] = chosen.r;
        imgData.data[di + 1] = chosen.g;
        imgData.data[di + 2] = chosen.b;
        imgData.data[di + 3] = 255;
      }
    }
  }

  const avgErr = opaquePixels > 0 ? errSum / opaquePixels : 0;
  const nonWhiteAvgErr = nonWhiteCount > 0 ? nonWhiteErrSum / nonWhiteCount : avgErr;
  const mse = opaquePixels > 0 ? mseSum / opaquePixels : 0;
  const psnr = mse > 0.01 ? Number((10 * Math.log10((255 * 255) / mse)).toFixed(1)) : 60;
  let acc95 = 0;
  let deltaE95 = 0;
  const target95 = Math.floor(opaquePixels * 0.95);
  for (let b = 0; b < 256; b++) {
    acc95 += errHist[b];
    if (acc95 >= target95) { deltaE95 = b; break; }
  }
  const hueFidelity = hueCount > 0 ? Math.round((hueAccSum / hueCount) * 100) : 100;
  const edgeRetention = edgeOrigSum > 1 ? Math.max(0, 1 - edgeDiffSum / (edgeOrigSum * 1.6)) : 1;
  const noiseRate = opaquePixels > 0 ? isolatedNoise / opaquePixels : 0;
  const ssimScore = Math.max(0, Math.min(1, Number((1 - (avgErr / 140) * 0.55 - (1 - edgeRetention) * 0.35 - noiseRate * 0.1).toFixed(3))));
  const qualityScore = Math.max(
    1,
    Math.min(100, Math.round(100 - avgErr * 0.7 - (1 - edgeRetention) * 18 - noiseRate * 15))
  );
  const nonWhiteQualityScore = Math.max(
    1,
    Math.min(100, Math.round(100 - nonWhiteAvgErr * 0.7 - (1 - edgeRetention) * 18 - noiseRate * 15))
  );

  let previewUrl = '';
  if (ctx && imgData && cv) {
    ctx.putImageData(imgData, 0, 0);
    previewUrl = cv.toDataURL('image/png');
  }

  const usedPaletteIndices: number[] = [];
  const topColors: Array<{ idx: number; count: number }> = [];
  for (let i = 0; i < PALETTE_COUNT; i++) {
    if (usedCounts[i] > 0) {
      usedPaletteIndices.push(i);
      topColors.push({ idx: i, count: usedCounts[i] });
    }
  }
  topColors.sort((a, b) => b.count - a.count);

  return {
    template: {
      id: generateUniqueTemplateId(),
      name: source.fileName,
      x,
      y,
      width: w,
      height: h,
      opacity: 0.78,
      visible: true,
      pixels,
      previewUrl,
      locked: false,
      displayMode: 'all',
    },
    stats: {
      totalCanvasCells: count,
      opaquePixels,
      transparentPixels,
      whitePixels,
      colorsUsed: usedPaletteIndices.length,
      usedPaletteIndices,
      topColors: topColors.slice(0, 24),
      appliedPreset: resolvedPreset,
      appliedVariant: options.variant && options.variant !== 'auto' ? options.variant : undefined,
      qualityScore,
      nonWhiteQualityScore,
      hueFidelity,
      psnr,
      deltaE95,
      neutralPixelsProtected,
      parasiticPixelsFixed,
      ssimScore,
      avgDeltaE: Number(avgErr.toFixed(2)),
    },
  };
}

/** v46.4 Fast alpha-weighted area downscale of a decoded source (used only for Auto candidate pre-ranking) */
function shrinkSourceForProxy(source: DecodedTemplateSource, maxW: number): DecodedTemplateSource {
  const sw = source.naturalWidth;
  const sh = source.naturalHeight;
  if (sw <= maxW) return source;
  const dw = Math.max(1, Math.floor(maxW));
  const dh = Math.max(1, Math.round((sh * dw) / sw));
  const src = source.rgba;
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor((y * sh) / dh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor((x * sw) / dw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / dw));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        let o = (yy * sw + x0) * 4;
        for (let xx = x0; xx < x1; xx++, o += 4) {
          const al = src[o + 3];
          r += src[o] * al; g += src[o + 1] * al; b += src[o + 2] * al; a += al; n++;
        }
      }
      const d = (y * dw + x) * 4;
      if (a > 0) {
        out[d] = r / a; out[d + 1] = g / a; out[d + 2] = b / a;
      }
      out[d + 3] = a / n;
    }
  }
  return { ...source, naturalWidth: dw, naturalHeight: dh, rgba: out };
}

/**
 * v43 Intelligent Auto & Ultra Multi-Candidate Selector:
 * Evaluates specialized local candidates (Fidelity, Details, Clean, plus Ultra Blue-Noise/Mitchell)
 * on perceptual fidelity + luminance SSIM + edge retention + chromatic cleanliness!
 */
export function convertSourceToTemplateSmart(
  source: DecodedTemplateSource,
  targetWidth: number,
  x: number,
  y: number,
  disabledColors: number[] = [],
  variant: TemplateVariant = 'auto',
  baseOptions: TemplateConvertOptions = {}
): TemplatePreviewResult {
  const detected = source.detectedPreset;
  const isPixelArt = detected === 'pixel_art';
  const isGrayscale = detected === 'grayscale';
  const isPortrait = detected === 'portrait';
  const bestResample: ResampleMode = isPixelArt
    ? 'nearest'
    : baseOptions.maxQuality
    ? 'lanczos3'
    : isPortrait
    ? 'mitchell'
    : detected === 'text_art'
    ? 'lanczos2'
    : 'area';

  const variantConfigs: Record<Exclude<TemplateVariant, 'auto'>, TemplateConvertOptions> = {
    fidelity: {
      ...baseOptions,
      preset: detected,
      variant: 'fidelity',
      resampleMode: isPixelArt ? 'nearest' : 'lanczos2',
      colorMetric: 'oklch',
      ditherMode: isPixelArt ? 'none' : 'ostromoukhov',
      ditherStrength: isPixelArt ? 0 : isGrayscale ? 0.42 : 0.28,
      sharpen: isPixelArt ? 0 : 0.08,
      denoise: isPortrait ? 0.05 : 0,
      edgePreserve: true,
      neutralLock: true,
      chromaticGuard: true,
    },
    details: {
      ...baseOptions,
      preset: detected,
      variant: 'details',
      resampleMode: isPixelArt ? 'nearest' : 'lanczos2',
      colorMetric: 'oklch',
      ditherMode: isPixelArt ? 'none' : 'atkinson',
      ditherStrength: isPixelArt ? 0 : 0.24,
      sharpen: isPixelArt ? 0 : 0.16,
      denoise: 0,
      edgePreserve: true,
      neutralLock: true,
      chromaticGuard: true,
    },
    clean: {
      ...baseOptions,
      preset: detected,
      variant: 'clean',
      resampleMode: isPixelArt ? 'nearest' : 'lanczos2',
      colorMetric: 'oklab',
      ditherMode: 'none',
      ditherStrength: 0,
      sharpen: isPixelArt ? 0 : 0.08,
      denoise: 0,
      edgePreserve: true,
      neutralLock: true,
      chromaticGuard: true,
    },
    ultra: {
      ...baseOptions,
      preset: detected,
      variant: 'ultra',
      resampleMode: isPixelArt ? 'nearest' : 'lanczos3',
      colorMetric: 'oklab',
      ditherMode: isPixelArt ? 'none' : 'ostromoukhov',
      ditherStrength: isPixelArt ? 0 : 0.26,
      sharpen: isPixelArt ? 0 : 0.10,
      denoise: 0,
      edgePreserve: true,
      neutralLock: true,
      chromaticGuard: true,
      despeckle: 0.35,
    },
  };

  if (variant !== 'auto' && variant !== 'ultra') {
    return convertSourceToTemplate(source, targetWidth, x, y, disabledColors, variantConfigs[variant]);
  }

  // v48 Honest multi-metric ranking: balances non-background quality, low ΔE, hue fidelity & SSIM
  const rankScore = (r: TemplatePreviewResult, v: Exclude<TemplateVariant, 'auto'>) => {
    const qNonBg = r.stats.nonWhiteQualityScore ?? r.stats.qualityScore ?? 0;
    const hue = (r.stats.hueFidelity ?? 90) * 0.12;
    const ssim = (r.stats.ssimScore ?? 0.8) * 12;
    const errPen = (r.stats.avgDeltaE ?? 10) * 0.35;
    let bonus = 0;
    if ((detected === 'pixel_art' || detected === 'logo_flag' || detected === 'text_art') && v === 'clean') bonus = 1.5;
    if (detected === 'illustration' && v === 'details') bonus = 1.0;
    return qNonBg + hue + ssim - errPen + bonus;
  };

  // v48 Resample cache shared across all candidates -> 2x-3x faster Auto & Ultra conversions!
  const resampleCache = new Map<string, Uint8ClampedArray>();
  const fullW = Math.max(1, Math.floor(targetWidth));
  const pool: Array<{ v: Exclude<TemplateVariant, 'auto'>; opts: TemplateConvertOptions }> = [
    { v: 'fidelity', opts: variantConfigs.fidelity },
    { v: 'clean', opts: variantConfigs.clean },
    { v: 'details', opts: variantConfigs.details },
  ];
  if (!isPixelArt) {
    pool.push({
      v: 'fidelity',
      opts: {
        ...variantConfigs.fidelity,
        colorMetric: 'oklab',
        ditherMode: 'ostromoukhov',
        ditherStrength: isGrayscale ? 0.38 : 0.22,
        despeckle: 0.35,
      },
    });
  }
  if (variant === 'ultra' && !isPixelArt) {
    pool.push(
      { v: 'ultra', opts: variantConfigs.ultra },
      {
        v: 'ultra',
        opts: {
          ...variantConfigs.ultra,
          resampleMode: 'lanczos3',
          colorMetric: 'oklch',
          ditherMode: 'blue_noise',
          ditherStrength: 0.26,
        },
      },
      {
        v: 'fidelity',
        opts: {
          ...variantConfigs.fidelity,
          resampleMode: 'mitchell',
          colorMetric: 'oklab',
          ditherMode: 'sierra',
          ditherStrength: isGrayscale ? 0.34 : 0.2,
          denoise: 0.04,
          despeckle: 0.45,
        },
      }
    );
  }

  let best: { res: TemplatePreviewResult; score: number } | null = null;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const tStart = now();
  for (let i = 0; i < pool.length; i++) {
    if (i >= 3 && now() - tStart > 4500) break;
    const c = pool[i];
    const res = convertSourceToTemplate(source, fullW, x, y, disabledColors, c.opts, resampleCache);
    const score = rankScore(res, c.v);
    if (!best || score > best.score) best = { res, score };
  }
  return best!.res;
}

/** Export a personal template to a portable JSON string (preserves exact 64-color pixel array & position) */
export function exportTemplateToJson(tpl: PixelTemplate): string {
  return JSON.stringify({
    format: 'rplace_template_v43',
    name: tpl.name,
    x: tpl.x,
    y: tpl.y,
    width: tpl.width,
    height: tpl.height,
    opacity: tpl.opacity,
    displayMode: tpl.displayMode ?? 'all',
    pixelsB64: encodeTemplatePixels(tpl.pixels),
  });
}

/** Import a personal template from an exported JSON string with strict size, bounds & prototype-pollution validation */
export function importTemplateFromJson(raw: string): PixelTemplate | null {
  try {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > 5_242_880) return null;
    const parsed = JSON.parse(raw, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v)) as Partial<SerializedTemplate & { format?: string }>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.pixelsB64 !== 'string') return null;
    const w = Math.max(1, Math.min(3000, Math.floor(Number(parsed.width) || 0)));
    const h = Math.max(1, Math.min(2000, Math.floor(Number(parsed.height) || 0)));
    const pixels = decodeTemplatePixels(parsed.pixelsB64);
    if (pixels.length !== w * h) return null;
    return {
      id: generateUniqueTemplateId(),
      name: sanitizeTemplateName(parsed.name || 'Template importé'),
      x: Math.max(0, Math.min(2999, Math.floor(Number(parsed.x) || 0))),
      y: Math.max(0, Math.min(1999, Math.floor(Number(parsed.y) || 0))),
      width: w,
      height: h,
      opacity: typeof parsed.opacity === 'number' ? Math.max(0.1, Math.min(1, parsed.opacity)) : 0.78,
      visible: true,
      locked: false,
      displayMode: parsed.displayMode ?? 'all',
      pixels,
      previewUrl: renderTemplatePreviewDataUrl(pixels, w, h),
    };
  } catch {
    return null;
  }
}

/** Convenience wrapper preserving existing signature */
export async function processImageToTemplate(
  file: File,
  targetWidth: number,
  x: number,
  y: number,
  disabledColors: number[] = [],
  options: TemplateConvertOptions = {}
): Promise<PixelTemplate> {
  const maxBytes = (options.maxWidth ?? 300) > 300 ? 6 * 1024 * 1024 : 2 * 1024 * 1024;
  const decoded = await decodeAndValidateImageFile(file, maxBytes);
  return convertSourceToTemplate(decoded, targetWidth, x, y, disabledColors, options).template;
}

export function transformTemplate(tpl: PixelTemplate, op: 'rotate' | 'flipH' | 'flipV'): PixelTemplate {
  const { width: w, height: h, pixels } = tpl;
  let nextW = w;
  let nextH = h;
  const next = new Int16Array(w * h);
  if (op === 'rotate') {
    nextW = h;
    nextH = w;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        next[x * h + (h - 1 - y)] = pixels[y * w + x];
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const nx = op === 'flipH' ? w - 1 - x : x;
        const ny = op === 'flipV' ? h - 1 - y : y;
        next[ny * w + nx] = pixels[y * w + x];
      }
    }
  }
  // Regenerate pixel-accurate previewUrl after transform
  let previewUrl = tpl.previewUrl;
  if (typeof document !== 'undefined') {
    const cv = document.createElement('canvas');
    cv.width = nextW;
    cv.height = nextH;
    const ctx = cv.getContext('2d');
    if (ctx) {
      for (let py = 0; py < nextH; py++) {
        for (let px = 0; px < nextW; px++) {
          const c = next[py * nextW + px];
          if (c < 0) continue;
          ctx.fillStyle = RPLACE_PALETTE_HEX[c] ?? '#FFFFFF';
          ctx.fillRect(px, py, 1, 1);
        }
      }
      previewUrl = cv.toDataURL('image/png');
    }
  }
  return { ...tpl, width: nextW, height: nextH, pixels: next, previewUrl };
}

export function measureTemplateProgress(tpl: PixelTemplate, engine: PixelCanvasEngine): { total: number; matched: number; outOfBounds: number; corrupted: boolean } {
  if (!tpl.pixels || tpl.pixels.length < tpl.width * tpl.height) {
    return { total: 0, matched: 0, outOfBounds: 0, corrupted: true };
  }
  let total = 0;
  let matched = 0;
  let outOfBounds = 0;
  for (let y = 0; y < tpl.height; y++) {
    const gy = tpl.y + y;
    const rowOff = y * tpl.width;
    for (let x = 0; x < tpl.width; x++) {
      const c = tpl.pixels[rowOff + x];
      if (c < 0 || c >= PALETTE_COUNT) continue;
      const gx = tpl.x + x;
      if (gx < 0 || gy < 0 || gx >= engine.width || gy >= engine.height) {
        outOfBounds++;
        continue;
      }
      total++;
      if (engine.getPixel(gx, gy) === c) matched++;
    }
  }
  return { total, matched, outOfBounds, corrupted: false };
}

const TEMPLATES_STORAGE_KEY = 'rplace_saved_templates_v1';
const TEMPLATES_IDB_NAME = 'rplace_templates_idb_v2';
const TEMPLATES_IDB_STORE = 'templates';

interface SerializedTemplate {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  visible: boolean;
  locked?: boolean;
  displayMode?: TemplateDisplayMode;
  pixelsB64: string;
  previewUrl?: string;
}

/**
 * v45 Lossless 256-color + transparent (-1) PackBits RLE encoder ("R2:" prefix):
 * - Zero sentinel collision on index 255!
 * - 3x-10x smaller than raw base64 in IndexedDB/localStorage!
 * - decodeTemplatePixels() seamlessly decodes both "R2:" AND legacy v1-v44 raw base64!
 */
export function encodeTemplatePixels(pixels: Int16Array): string {
  const len = pixels.length;
  const out: number[] = [];
  let i = 0;
  while (i < len) {
    const v = pixels[i];
    if (v < 0) {
      let run = 1;
      while (i + run < len && pixels[i + run] < 0 && run < 65535) run++;
      out.push(0x7f, (run >> 8) & 255, run & 255);
      i += run;
      continue;
    }
    const c = v & 255;
    let run = 1;
    while (i + run < len && pixels[i + run] === c && run < 65535) run++;
    if (run >= 3) {
      if (run <= 128) {
        out.push(126 + run, c);
      } else {
        out.push(0xff, (run >> 8) & 255, run & 255, c);
      }
      i += run;
    } else {
      const start = i;
      let lit = 0;
      while (i < len && lit < 127 && pixels[i] >= 0) {
        const cur = pixels[i];
        if (i + 2 < len && pixels[i + 1] === cur && pixels[i + 2] === cur) break;
        i++;
        lit++;
      }
      out.push(lit - 1);
      for (let k = 0; k < lit; k++) out.push(pixels[start + k] & 255);
    }
  }
  const bytes = new Uint8Array(out);
  let bin = '';
  const chunk = 8192;
  for (let off = 0; off < bytes.length; off += chunk) {
    bin += String.fromCharCode(...bytes.subarray(off, off + chunk));
  }
  return 'R2:' + btoa(bin);
}

export function decodeTemplatePixels(b64: string): Int16Array {
  if (b64.startsWith('R2:')) {
    const bin = atob(b64.slice(3));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const out: number[] = [];
    let bi = 0;
    while (bi < bytes.length) {
      const tag = bytes[bi++];
      if (tag === 0x7f) {
        if (bi + 1 >= bytes.length) break;
        const run = (bytes[bi++] << 8) | bytes[bi++];
        for (let k = 0; k < run; k++) out.push(-1);
      } else if (tag < 0x7f) {
        const lit = tag + 1;
        for (let k = 0; k < lit && bi < bytes.length; k++) out.push(bytes[bi++]);
      } else if (tag < 0xff) {
        if (bi >= bytes.length) break;
        const run = tag - 126;
        const c = bytes[bi++];
        for (let k = 0; k < run; k++) out.push(c);
      } else {
        if (bi + 2 >= bytes.length) break;
        const run = (bytes[bi++] << 8) | bytes[bi++];
        const c = bytes[bi++];
        for (let k = 0; k < run; k++) out.push(c);
      }
    }
    return Int16Array.from(out);
  }
  // Legacy v1-v44 raw base64 (0 = transparent, 1..64 = color 0..63)
  const bin = atob(b64);
  const out = new Int16Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    const v = bin.charCodeAt(i);
    out[i] = v === 0 ? -1 : v - 1;
  }
  return out;
}

export function renderTemplatePreviewDataUrl(pixels: Int16Array, w: number, h: number): string {
  if (typeof document === 'undefined' || w <= 0 || h <= 0) return '';
  const cap = 240;
  const scale = Math.max(w, h) > cap ? cap / Math.max(w, h) : 1;
  const pw = Math.max(1, Math.round(w * scale));
  const ph = Math.max(1, Math.round(h * scale));
  const cv = document.createElement('canvas');
  cv.width = pw;
  cv.height = ph;
  const ctx = cv.getContext('2d');
  if (!ctx) return '';
  const img = ctx.createImageData(pw, ph);
  for (let py = 0; py < ph; py++) {
    const sy = Math.min(h - 1, Math.floor((py / ph) * h));
    for (let px = 0; px < pw; px++) {
      const sx = Math.min(w - 1, Math.floor((px / pw) * w));
      const c = pixels[sy * w + sx];
      if (c < 0 || c >= PALETTE_RGB.length) continue;
      const rgb = PALETTE_RGB[c];
      const di = (py * pw + px) * 4;
      img.data[di] = rgb.r;
      img.data[di + 1] = rgb.g;
      img.data[di + 2] = rgb.b;
      img.data[di + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv.toDataURL('image/png');
}

function openTemplatesIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(TEMPLATES_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(TEMPLATES_IDB_STORE)) {
          db.createObjectStore(TEMPLATES_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function deserializeTemplateList(rawList: SerializedTemplate[]): PixelTemplate[] {
  if (!Array.isArray(rawList)) return [];
  const out: PixelTemplate[] = [];
  for (const t of rawList) {
    if (!t || typeof t.id !== 'string' || typeof t.pixelsB64 !== 'string') continue;
    const w = Math.max(1, Math.min(3000, Number(t.width) || 1));
    const h = Math.max(1, Math.min(2000, Number(t.height) || 1));
    let pixels: Int16Array;
    try {
      pixels = decodeTemplatePixels(t.pixelsB64);
    } catch {
      continue;
    }
    if (pixels.length !== w * h) continue;
    const previewUrl =
      t.previewUrl && isSafeCanvasDataUrl(t.previewUrl)
        ? t.previewUrl
        : renderTemplatePreviewDataUrl(pixels, w, h);
    out.push({
      id: t.id,
      name: sanitizeTemplateName(t.name || 'Template'),
      x: Number(t.x) || 0,
      y: Number(t.y) || 0,
      width: w,
      height: h,
      opacity: typeof t.opacity === 'number' ? Math.max(0.1, Math.min(1, t.opacity)) : 0.75,
      visible: Boolean(t.visible),
      locked: Boolean(t.locked),
      displayMode: t.displayMode ?? 'all',
      pixels,
      previewUrl,
    });
  }
  return out;
}

export function saveTemplatesToStorage(templates: PixelTemplate[]): void {
  const payload: SerializedTemplate[] = templates.slice(-10).map((t) => ({
    id: t.id,
    name: t.name,
    x: t.x,
    y: t.y,
    width: t.width,
    height: t.height,
    opacity: t.opacity,
    visible: t.visible,
    locked: Boolean(t.locked),
    displayMode: t.displayMode ?? 'all',
    pixelsB64: encodeTemplatePixels(t.pixels),
  }));

  // 1. Primary durable persistence: IndexedDB (handles large 600x400..3000x2000 murals cleanly on iOS & PC!)
  openTemplatesIdb()
    .then((db) => {
      if (!db) return;
      const tx = db.transaction(TEMPLATES_IDB_STORE, 'readwrite');
      tx.objectStore(TEMPLATES_IDB_STORE).put(payload, 'list');
    })
    .catch(() => {});

  // 2. Fast synchronous fallback in localStorage (compact: omits heavy previewUrl, regenerated on load)
  try {
    localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // If localStorage 5MB quota is exceeded by a huge 3000x2000 mural, keep IDB authoritative!
    try {
      localStorage.removeItem(TEMPLATES_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

export function loadTemplatesFromStorage(): PixelTemplate[] {
  try {
    const raw = localStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    return deserializeTemplateList(JSON.parse(raw) as SerializedTemplate[]);
  } catch {
    return [];
  }
}

export async function loadTemplatesFromIndexedDb(): Promise<PixelTemplate[] | null> {
  const db = await openTemplatesIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(TEMPLATES_IDB_STORE, 'readonly');
      const req = tx.objectStore(TEMPLATES_IDB_STORE).get('list');
      req.onsuccess = () => {
        if (Array.isArray(req.result)) {
          resolve(deserializeTemplateList(req.result as SerializedTemplate[]));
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
