export type VerifiedImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

export interface ImageValidationResult {
  ok: boolean;
  mime?: VerifiedImageMime;
  error?: string;
}

const MAX_IMAGE_DIM = 4096;
const MAX_IMAGE_PIXELS = 16_777_216; // 4096 x 4096 decompression bomb ceiling

const DANGEROUS_EXT_RE = /\.(svg|svgz|html?|xhtml|js|mjs|cjs|ts|php|phtml|exe|dll|msi|bat|cmd|ps1|vbs|scr|sh|bash|zsh|zip|rar|7z|tar|gz|tgz|jar|war|apk|dmg|iso|pdf|xml|swf|hta|lnk)(\.|$)/i;
const ALLOWED_EXT_RE = /\.(png|jpe?g|webp)$/i;

const EMBEDDED_DANGER_MARKERS = [
  '<script',
  '</script',
  '<?php',
];

function startsWithBytes(bytes: Uint8Array, sig: number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

/**
 * Pure binary validator (usable in both browser and Node unit tests).
 * Checks magic bytes, rejects executables/archives/scripts/polyglots, and blocks PNG decompression bombs.
 */
export function validateImageBytes(
  bytes: Uint8Array,
  declaredMime?: string,
  fileName?: string
): ImageValidationResult {
  if (!bytes || bytes.length < 16) {
    return { ok: false, error: 'Fichier invalide ou trop petit pour être une image.' };
  }

  if (fileName) {
    if (DANGEROUS_EXT_RE.test(fileName)) {
      return { ok: false, error: 'Nom ou extension de fichier bloqué par sécurité.' };
    }
    if (fileName.includes('.') && !ALLOWED_EXT_RE.test(fileName)) {
      return { ok: false, error: 'Extension non autorisée (PNG, JPEG ou WebP uniquement).' };
    }
  }

  // Block known non-image / malicious binary headers explicitly
  if (
    startsWithBytes(bytes, [0x4d, 0x5a]) || // MZ (Windows PE/EXE/DLL)
    startsWithBytes(bytes, [0x7f, 0x45, 0x4c, 0x46]) || // ELF (Linux binary)
    startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) || // PK.. (ZIP / JAR / APK / DOCX)
    startsWithBytes(bytes, [0x52, 0x61, 0x72, 0x21]) || // Rar!
    startsWithBytes(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]) || // 7z
    startsWithBytes(bytes, [0x1f, 0x8b]) || // GZIP
    startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]) || // %PDF-
    startsWithBytes(bytes, [0x23, 0x21]) // #! shell script
  ) {
    return { ok: false, error: 'Fichier suspect rejeté (exécutable, archive ou script déguisé).' };
  }

  // Detect true format from binary magic bytes
  let detected: VerifiedImageMime | null = null;
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    // PNG must start with IHDR chunk at offset 12
    if (!startsWithBytes(bytes, [0x49, 0x48, 0x44, 0x52], 12) || bytes.length < 24) {
      return { ok: false, error: 'Fichier PNG corrompu ou falsifié (en-tête IHDR invalide).' };
    }
    const width = readUint32BE(bytes, 16);
    const height = readUint32BE(bytes, 20);
    if (width === 0 || height === 0 || width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM || width * height > MAX_IMAGE_PIXELS) {
      return { ok: false, error: `Dimensions PNG excessives (${width}×${height}, max ${MAX_IMAGE_DIM}×${MAX_IMAGE_DIM}).` };
    }
    detected = 'image/png';
  } else if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    detected = 'image/jpeg';
  } else if (
    startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46], 0) &&
    startsWithBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    detected = 'image/webp';
  }

  if (!detected) {
    return { ok: false, error: 'Signature binaire non reconnue : ce fichier n est pas un vrai PNG, JPEG ou WebP.' };
  }

  // Reject MIME spoofing when browser reports an incompatible MIME
  if (declaredMime && declaredMime !== '' && declaredMime !== detected) {
    const isJpegAlias = detected === 'image/jpeg' && declaredMime === 'image/jpg';
    if (!isJpegAlias) {
      return { ok: false, error: `Type de fichier falsifié détecté (${declaredMime} au lieu de ${detected}).` };
    }
  }

  // Scan contiguous ASCII runs in first 4 KB and last 4 KB for explicit script/PHP polyglot tags
  // (Never strip binary bytes, so compressed PNG IDAT / ChatGPT C2PA / XMP metadata never trigger false positives)
  const headSlice = bytes.subarray(0, Math.min(bytes.length, 4096));
  const tailStart = Math.max(0, bytes.length - 4096);
  const tailSlice = bytes.subarray(tailStart);

  const decodeContiguousAsciiLower = (arr: Uint8Array): string => {
    let out = '';
    for (let i = 0; i < arr.length; i++) {
      const c = arr[i];
      if (c >= 32 && c <= 126) {
        out += String.fromCharCode(c >= 65 && c <= 90 ? c + 32 : c);
      } else {
        out += '\0';
      }
    }
    return out;
  };

  const headText = decodeContiguousAsciiLower(headSlice);
  const tailText = tailStart > 0 ? decodeContiguousAsciiLower(tailSlice) : '';
  for (const marker of EMBEDDED_DANGER_MARKERS) {
    if (headText.includes(marker) || (tailText && tailText.includes(marker))) {
      return { ok: false, error: 'Script actif suspect détecté dans le fichier. Import bloqué.' };
    }
  }

  return { ok: true, mime: detected };
}

export async function validateImageFileStrict(file: File, maxBytes: number): Promise<ImageValidationResult> {
  if (!file || file.size <= 0) {
    return { ok: false, error: 'Fichier vide ou illisible.' };
  }
  if (file.size > maxBytes) {
    const maxKb = Math.round(maxBytes / 1024);
    return { ok: false, error: `Fichier trop lourd (max ${maxKb} Ko).` };
  }
  const buf = await file.arrayBuffer();
  return validateImageBytes(new Uint8Array(buf), file.type, file.name);
}

export function sanitizeTemplateName(rawName: string): string {
  const cleaned = rawName
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9À-ÿ _-]/g, '')
    .trim()
    .slice(0, 40);
  return cleaned || 'Template';
}

export function isSafeCanvasDataUrl(url: string): boolean {
  return typeof url === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(url);
}

export function assertSafeImageDimensions(width: number, height: number): void {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    width > MAX_IMAGE_DIM ||
    height > MAX_IMAGE_DIM ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    throw new Error(`Dimensions d image non autorisées (${width}×${height}, max ${MAX_IMAGE_DIM}×${MAX_IMAGE_DIM}).`);
  }
}
