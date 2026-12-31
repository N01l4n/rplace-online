import { PixelTemplate, ProtectedRegion } from '../types';
import { PALETTE_U32, RPLACE_PALETTE_HEX, WHITE_INDEX } from '../utils/palette';

export interface PixelChange {
  x: number;
  y: number;
  prevColor: number;
  newColor: number;
}

export interface CompactUndoEntry {
  indices: Int32Array;
  prevColors: Uint8Array;
  newColors: Uint8Array;
}

export interface RectSelection {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class PixelCanvasEngine {
  public width: number;
  public height: number;
  public pixels: Uint8Array;
  public offscreen: HTMLCanvasElement | null = null;
  private offCtx: CanvasRenderingContext2D | null = null;
  private imgData: ImageData | null = null;
  private u32: Uint32Array | null = null;

  // Viewport camera (canvas coordinates at screen center)
  public camX: number;
  public camY: number;
  public zoom = 6;
  public minZoom = 0.25;
  public maxZoom = 48;

  public selectedX: number;
  public selectedY: number;
  public showGrid = true;
  public showProtected = false;
  public darkMode = true;
  public ecoMode = false;
  public ultraLightMode = false;
  public fps = 60;

  // Compact typed binary Undo / Redo stacks (6 bytes/px instead of ~80 bytes/px JS objects -> ~13x less RAM!)
  public undoStack: CompactUndoEntry[] = [];
  public redoStack: CompactUndoEntry[] = [];
  private readonly maxUndoOps = 40;
  private readonly maxUndoTotalPixels = 2_000_000; // ~12 MB RAM ceiling across all 40 ops
  public clipboard: { w: number; h: number; data: Uint8Array } | null = null;
  public selection: RectSelection | null = null;
  public placementEffects: Array<{ x: number; y: number; colorIdx: number; startedAt: number }> = [];

  private dirtyRect: { x0: number; y0: number; x1: number; y1: number } | null = null;
  private pixelRevision = 0;
  private templateOffscreenCache = new Map<
    string,
    {
      pixelsRef: Int16Array;
      mode: string;
      x: number;
      y: number;
      rev: number;
      builtAt: number;
      canvas: HTMLCanvasElement;
    }
  >();

  public pruneTemplateCache(activeIds: Set<string>): void {
    for (const id of this.templateOffscreenCache.keys()) {
      if (!activeIds.has(id)) {
        const entry = this.templateOffscreenCache.get(id);
        if (entry) {
          entry.canvas.width = 0;
          entry.canvas.height = 0;
        }
        this.templateOffscreenCache.delete(id);
      }
    }
  }

  constructor(width = 3000, height = 2000) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8Array(width * height);
    this.pixels.fill(WHITE_INDEX);

    if (typeof document !== 'undefined') {
      this.offscreen = document.createElement('canvas');
      this.offscreen.width = width;
      this.offscreen.height = height;
      const ctx = this.offscreen.getContext('2d', { alpha: false });
      if (ctx) {
        this.offCtx = ctx;
        this.imgData = this.offCtx.createImageData(width, height);
        this.u32 = new Uint32Array(this.imgData.data.buffer);
        this.u32.fill(PALETTE_U32[WHITE_INDEX]);
        this.offCtx.putImageData(this.imgData, 0, 0);
      }
    }

    this.camX = Math.floor(width / 2);
    this.camY = Math.floor(height / 2);
    this.selectedX = this.camX;
    this.selectedY = this.camY;
  }

  public triggerPlacementBurst(x: number, y: number, colorIdx: number): void {
    if (this.ultraLightMode) return;
    const cap = this.ecoMode ? 8 : 24;
    this.placementEffects.push({ x, y, colorIdx, startedAt: performance.now() });
    if (this.placementEffects.length > cap) {
      this.placementEffects.splice(0, this.placementEffects.length - cap);
    }
  }

  public getPixel(x: number, y: number): number {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return WHITE_INDEX;
    return this.pixels[y * this.width + x];
  }

  public setPixelRaw(x: number, y: number, colorIdx: number): number {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return -1;
    const idx = y * this.width + x;
    const prev = this.pixels[idx];
    if (prev === colorIdx) return prev;
    this.pixels[idx] = colorIdx;
    if (this.u32) {
      this.u32[idx] = PALETTE_U32[colorIdx] ?? PALETTE_U32[WHITE_INDEX];
    }
    if (!this.dirtyRect) {
      this.dirtyRect = { x0: x, y0: y, x1: x, y1: y };
    } else {
      if (x < this.dirtyRect.x0) this.dirtyRect.x0 = x;
      if (y < this.dirtyRect.y0) this.dirtyRect.y0 = y;
      if (x > this.dirtyRect.x1) this.dirtyRect.x1 = x;
      if (y > this.dirtyRect.y1) this.dirtyRect.y1 = y;
    }
    return prev;
  }

  public flush(): void {
    if (!this.dirtyRect || !this.offCtx || !this.imgData) {
      this.dirtyRect = null;
      return;
    }
    const { x0, y0, x1, y1 } = this.dirtyRect;
    this.offCtx.putImageData(this.imgData, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    this.dirtyRect = null;
    this.pixelRevision++;
  }

  private packUndoEntry(applied: PixelChange[]): CompactUndoEntry {
    const len = applied.length;
    const indices = new Int32Array(len);
    const prevColors = new Uint8Array(len);
    const newColors = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      indices[i] = applied[i].y * this.width + applied[i].x;
      prevColors[i] = applied[i].prevColor & 255;
      newColors[i] = applied[i].newColor & 255;
    }
    return { indices, prevColors, newColors };
  }

  private unpackUndoEntry(entry: CompactUndoEntry): PixelChange[] {
    const out: PixelChange[] = new Array(entry.indices.length);
    for (let i = 0; i < entry.indices.length; i++) {
      const idx = entry.indices[i];
      out[i] = {
        x: idx % this.width,
        y: Math.floor(idx / this.width),
        prevColor: entry.prevColors[i],
        newColor: entry.newColors[i],
      };
    }
    return out;
  }

  public applyBatch(changes: Array<{ x: number; y: number; color: number }>, recordUndo = true): PixelChange[] {
    const applied: PixelChange[] = [];
    for (const c of changes) {
      const prev = this.setPixelRaw(c.x, c.y, c.color);
      if (prev !== -1 && prev !== c.color) {
        applied.push({ x: c.x, y: c.y, prevColor: prev, newColor: c.color });
      }
    }
    this.flush();
    if (recordUndo && applied.length > 0) {
      this.undoStack.push(this.packUndoEntry(applied));
      let totalPx = this.undoStack.reduce((acc, e) => acc + e.indices.length, 0);
      while (this.undoStack.length > this.maxUndoOps || (this.undoStack.length > 1 && totalPx > this.maxUndoTotalPixels)) {
        const dropped = this.undoStack.shift();
        if (dropped) totalPx -= dropped.indices.length;
      }
      this.redoStack = [];
    }
    return applied;
  }

  public undo(): PixelChange[] | null {
    const last = this.undoStack.pop();
    if (!last) return null;
    for (let i = last.indices.length - 1; i >= 0; i--) {
      const idx = last.indices[i];
      this.setPixelRaw(idx % this.width, Math.floor(idx / this.width), last.prevColors[i]);
    }
    this.flush();
    this.redoStack.push(last);
    return this.unpackUndoEntry(last);
  }

  public redo(): PixelChange[] | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    for (let i = 0; i < next.indices.length; i++) {
      const idx = next.indices[i];
      this.setPixelRaw(idx % this.width, Math.floor(idx / this.width), next.newColors[i]);
    }
    this.flush();
    this.undoStack.push(next);
    return this.unpackUndoEntry(next);
  }

  public resizeCanvasPreserving(newW: number, newH: number): void {
    const safeW = Math.max(100, Math.min(10000, Math.floor(newW)));
    const safeH = Math.max(100, Math.min(10000, Math.floor(newH)));
    const nextPixels = new Uint8Array(safeW * safeH);
    nextPixels.fill(WHITE_INDEX);
    const copyW = Math.min(this.width, safeW);
    const copyH = Math.min(this.height, safeH);
    for (let y = 0; y < copyH; y++) {
      nextPixels.set(this.pixels.subarray(y * this.width, y * this.width + copyW), y * safeW);
    }
    this.width = safeW;
    this.height = safeH;
    this.pixels = nextPixels;
    if (this.offscreen && this.offCtx) {
      this.offscreen.width = safeW;
      this.offscreen.height = safeH;
      this.imgData = this.offCtx.createImageData(safeW, safeH);
      this.u32 = new Uint32Array(this.imgData.data.buffer);
      for (let i = 0; i < this.pixels.length; i++) this.u32[i] = PALETTE_U32[this.pixels[i]];
      this.offCtx.putImageData(this.imgData, 0, 0);
    }
  }

  public createSnapshot(): Uint8Array {
    return new Uint8Array(this.pixels);
  }

  public restoreSnapshot(data: Uint8Array, w: number, h: number): void {
    if (w !== this.width || h !== this.height) {
      this.resizeCanvasPreserving(w, h);
    }
    this.pixels.set(data.subarray(0, this.pixels.length));
    if (this.u32 && this.offCtx && this.imgData) {
      for (let i = 0; i < this.pixels.length; i++) this.u32[i] = PALETTE_U32[this.pixels[i]];
      this.offCtx.putImageData(this.imgData, 0, 0);
    }
  }

  public clearCanvas(colorIdx = WHITE_INDEX): void {
    this.pixels.fill(colorIdx);
    if (this.u32 && this.offCtx && this.imgData) {
      this.u32.fill(PALETTE_U32[colorIdx]);
      this.offCtx.putImageData(this.imgData, 0, 0);
    }
  }

  // --- Coordinate Conversions ---
  public screenToCanvas(sx: number, sy: number, viewW: number, viewH: number): { x: number; y: number } {
    return {
      x: Math.floor((sx - viewW / 2) / this.zoom + this.camX),
      y: Math.floor((sy - viewH / 2) / this.zoom + this.camY)
    };
  }

  public zoomAt(sx: number, sy: number, viewW: number, viewH: number, factor: number): void {
    const beforeX = (sx - viewW / 2) / this.zoom + this.camX;
    const beforeY = (sy - viewH / 2) / this.zoom + this.camY;
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
    this.camX = beforeX - (sx - viewW / 2) / this.zoom;
    this.camY = beforeY - (sy - viewH / 2) / this.zoom;
    this.clampCamera();
  }

  public clampCamera(): void {
    this.camX = Math.max(0, Math.min(this.width, this.camX));
    this.camY = Math.max(0, Math.min(this.height, this.camY));
  }

  // --- Admin Drawing Primitives ---
  public computeBrushPoints(cx: number, cy: number, size: number, color: number): Array<{ x: number; y: number; color: number }> {
    const pts: Array<{ x: number; y: number; color: number }> = [];
    const r = Math.floor(size / 2);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (size <= 2 || dx * dx + dy * dy <= r * r + 0.5) {
          const px = cx + dx;
          const py = cy + dy;
          if (px >= 0 && py >= 0 && px < this.width && py < this.height) {
            pts.push({ x: px, y: py, color });
          }
        }
      }
    }
    return pts;
  }

  public computeLinePoints(x0: number, y0: number, x1: number, y1: number, color: number): Array<{ x: number; y: number; color: number }> {
    const pts: Array<{ x: number; y: number; color: number }> = [];
    let dx = Math.abs(x1 - x0);
    let dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    let cx = x0, cy = y0;
    while (true) {
      if (cx >= 0 && cy >= 0 && cx < this.width && cy < this.height) {
        pts.push({ x: cx, y: cy, color });
      }
      if (cx === x1 && cy === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; cx += sx; }
      if (e2 < dx) { err += dx; cy += sy; }
    }
    return pts;
  }

  public computeRectPoints(x0: number, y0: number, x1: number, y1: number, color: number, filled: boolean): Array<{ x: number; y: number; color: number }> {
    const pts: Array<{ x: number; y: number; color: number }> = [];
    const minX = Math.max(0, Math.min(x0, x1));
    const maxX = Math.min(this.width - 1, Math.max(x0, x1));
    const minY = Math.max(0, Math.min(y0, y1));
    const maxY = Math.min(this.height - 1, Math.max(y0, y1));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (filled || x === minX || x === maxX || y === minY || y === maxY) {
          pts.push({ x, y, color });
        }
      }
    }
    return pts;
  }

  public computeCirclePoints(cx: number, cy: number, radius: number, color: number, filled: boolean): Array<{ x: number; y: number; color: number }> {
    const pts: Array<{ x: number; y: number; color: number }> = [];
    const r = Math.min(250, Math.max(1, Math.floor(radius)));
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const d2 = dx * dx + dy * dy;
        if (filled ? d2 <= r * r : Math.abs(Math.sqrt(d2) - r) < 0.7) {
          const px = cx + dx;
          const py = cy + dy;
          if (px >= 0 && py >= 0 && px < this.width && py < this.height) {
            pts.push({ x: px, y: py, color });
          }
        }
      }
    }
    return pts;
  }

  public computeFloodFill(sx: number, sy: number, color: number, maxPixels = 15000): Array<{ x: number; y: number; color: number }> {
    const target = this.getPixel(sx, sy);
    if (target === color) return [];
    const out: Array<{ x: number; y: number; color: number }> = [];
    const visited = new Set<number>();
    const stack: number[] = [sy * this.width + sx];
    while (stack.length > 0 && out.length < maxPixels) {
      const idx = stack.pop()!;
      if (visited.has(idx)) continue;
      visited.add(idx);
      if (this.pixels[idx] !== target) continue;
      const x = idx % this.width;
      const y = (idx - x) / this.width;
      out.push({ x, y, color });
      if (x > 0) stack.push(idx - 1);
      if (x < this.width - 1) stack.push(idx + 1);
      if (y > 0) stack.push(idx - this.width);
      if (y < this.height - 1) stack.push(idx + this.width);
    }
    return out;
  }

  public copySelection(): boolean {
    if (!this.selection) return false;
    const { x, y, w, h } = this.selection;
    const data = new Uint8Array(w * h);
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        data[dy * w + dx] = this.getPixel(x + dx, y + dy);
      }
    }
    this.clipboard = { w, h, data };
    return true;
  }

  public pasteClipboard(tx: number, ty: number): PixelChange[] {
    if (!this.clipboard) return [];
    const changes: Array<{ x: number; y: number; color: number }> = [];
    const { w, h, data } = this.clipboard;
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        changes.push({ x: tx + dx, y: ty + dy, color: data[dy * w + dx] });
      }
    }
    return this.applyBatch(changes, true);
  }

  public exportPngDataUrl(): string {
    this.flush();
    return this.offscreen ? this.offscreen.toDataURL('image/png') : '';
  }

  // --- Render 60 FPS Viewport ---
  public renderViewport(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    templates: PixelTemplate[],
    protectedRegions: ProtectedRegion[],
    previewColorIdx: number | null
  ): void {
    this.flush();
    ctx.fillStyle = this.darkMode ? '#14171d' : '#d6dae0';
    ctx.fillRect(0, 0, viewW, viewH);

    const drawX = Math.floor(viewW / 2 - this.camX * this.zoom);
    const drawY = Math.floor(viewH / 2 - this.camY * this.zoom);
    const drawW = Math.ceil(this.width * this.zoom);
    const drawH = Math.ceil(this.height * this.zoom);

    // Subtle canvas shadow frame (skipped in Eco/UltraLight or when canvas already fills the entire viewport -> faster GPU!)
    const shadowVisible =
      !this.ultraLightMode &&
      !this.ecoMode &&
      (drawX > -24 || drawY > -24 || drawX + drawW < viewW + 24 || drawY + drawH < viewH + 24);
    ctx.save();
    if (shadowVisible) {
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 24;
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(drawX, drawY, drawW, drawH);
    ctx.restore();

    // Crisp nearest-neighbor draw of visible canvas slice
    ctx.imageSmoothingEnabled = false;
    const srcX = Math.max(0, Math.floor((0 - drawX) / this.zoom));
    const srcY = Math.max(0, Math.floor((0 - drawY) / this.zoom));
    const srcX2 = Math.min(this.width, Math.ceil((viewW - drawX) / this.zoom));
    const srcY2 = Math.min(this.height, Math.ceil((viewH - drawY) / this.zoom));
    const sw = srcX2 - srcX;
    const sh = srcY2 - srcY;
    if (sw > 0 && sh > 0 && this.offscreen) {
      ctx.drawImage(
        this.offscreen,
        srcX, srcY, sw, sh,
        drawX + srcX * this.zoom, drawY + srcY * this.zoom, sw * this.zoom, sh * this.zoom
      );
    }

    // v42 GPU-Accelerated Templates overlay:
    // - Zoom < 8: 1 single GPU drawImage() from cached offscreen canvas (~100x-500x faster, 0 lag on 3000x2000!)
    // - Zoom >= 8: tight viewport-clamped inner-dot r/place guide (only visible cells, < 0.5 ms)
    for (const tpl of templates) {
      if (!tpl.visible || tpl.width <= 0 || tpl.height <= 0 || tpl.pixels.length < tpl.width * tpl.height) continue;
      const mode = tpl.displayMode ?? 'all';
      const visX1 = Math.max(0, srcX - tpl.x);
      const visY1 = Math.max(0, srcY - tpl.y);
      const visX2 = Math.min(tpl.width, srcX2 - tpl.x);
      const visY2 = Math.min(tpl.height, srcY2 - tpl.y);
      if (visX1 >= visX2 || visY1 >= visY2) continue;

      ctx.save();
      ctx.globalAlpha = tpl.opacity;

      if ((this.zoom < 8 || this.ultraLightMode || this.ecoMode) && typeof document !== 'undefined') {
        const needsCanvasRev = mode === 'missing' || mode === 'errors';
        let cached = this.templateOffscreenCache.get(tpl.id);
        const nowMs = performance.now();
        const revStale =
          needsCanvasRev &&
          cached &&
          (cached.rev !== this.pixelRevision || cached.x !== tpl.x || cached.y !== tpl.y) &&
          nowMs - cached.builtAt >= (this.ultraLightMode ? 600 : 240);
        const stale =
          !cached ||
          cached.pixelsRef !== tpl.pixels ||
          cached.mode !== mode ||
          revStale;
        if (stale) {
          const tc = cached?.canvas ?? document.createElement('canvas');
          if (tc.width !== tpl.width || tc.height !== tpl.height) {
            tc.width = tpl.width;
            tc.height = tpl.height;
          }
          const tctx = tc.getContext('2d');
          if (tctx) {
            const img = tctx.createImageData(tpl.width, tpl.height);
            const u32 = new Uint32Array(img.data.buffer);
            for (let ty = 0; ty < tpl.height; ty++) {
              const rowOff = ty * tpl.width;
              const cy = tpl.y + ty;
              for (let tx = 0; tx < tpl.width; tx++) {
                const cIdx = tpl.pixels[rowOff + tx];
                if (cIdx < 0 || cIdx >= PALETTE_U32.length) continue;
                if (needsCanvasRev && this.getPixel(tpl.x + tx, cy) === cIdx) continue;
                if (mode === 'outline') {
                  const isEdge =
                    tx === 0 ||
                    ty === 0 ||
                    tx === tpl.width - 1 ||
                    ty === tpl.height - 1 ||
                    tpl.pixels[rowOff + tx - 1] !== cIdx ||
                    tpl.pixels[rowOff + tx + 1] !== cIdx ||
                    tpl.pixels[(ty - 1) * tpl.width + tx] !== cIdx ||
                    tpl.pixels[(ty + 1) * tpl.width + tx] !== cIdx;
                  if (!isEdge) continue;
                }
                u32[rowOff + tx] = PALETTE_U32[cIdx];
              }
            }
            tctx.putImageData(img, 0, 0);
          }
          cached = {
            pixelsRef: tpl.pixels,
            mode,
            x: tpl.x,
            y: tpl.y,
            rev: this.pixelRevision,
            builtAt: nowMs,
            canvas: tc,
          };
          this.templateOffscreenCache.set(tpl.id, cached);
          if (this.templateOffscreenCache.size > 12) {
            const firstKey = this.templateOffscreenCache.keys().next().value;
            if (firstKey) {
              const victim = this.templateOffscreenCache.get(firstKey);
              if (victim) {
                victim.canvas.width = 0;
                victim.canvas.height = 0;
              }
              this.templateOffscreenCache.delete(firstKey);
            }
          }
        }
        if (cached) {
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(
            cached.canvas,
            visX1,
            visY1,
            visX2 - visX1,
            visY2 - visY1,
            drawX + (tpl.x + visX1) * this.zoom,
            drawY + (tpl.y + visY1) * this.zoom,
            (visX2 - visX1) * this.zoom,
            (visY2 - visY1) * this.zoom
          );
        }
      } else {
        for (let ty = visY1; ty < visY2; ty++) {
          const cy = tpl.y + ty;
          const rowOff = ty * tpl.width;
          for (let tx = visX1; tx < visX2; tx++) {
            const cx = tpl.x + tx;
            const cIdx = tpl.pixels[rowOff + tx];
            if (cIdx < 0 || cIdx >= RPLACE_PALETTE_HEX.length) continue;

            const matches = this.getPixel(cx, cy) === cIdx;
            if ((mode === 'missing' || mode === 'errors') && matches) continue;

            if (mode === 'outline') {
              const isEdge =
                tx === 0 ||
                ty === 0 ||
                tx === tpl.width - 1 ||
                ty === tpl.height - 1 ||
                tpl.pixels[rowOff + tx - 1] !== cIdx ||
                tpl.pixels[rowOff + tx + 1] !== cIdx ||
                tpl.pixels[(ty - 1) * tpl.width + tx] !== cIdx ||
                tpl.pixels[(ty + 1) * tpl.width + tx] !== cIdx;
              if (!isEdge) continue;
            }

            const sx = drawX + cx * this.zoom;
            const sy = drawY + cy * this.zoom;
            ctx.fillStyle = RPLACE_PALETTE_HEX[cIdx];
            if (mode === 'errors' && !matches) {
              ctx.fillRect(sx, sy, this.zoom, this.zoom);
              ctx.strokeStyle = '#ff4500';
              ctx.lineWidth = Math.max(1, this.zoom * 0.14);
              ctx.strokeRect(sx + 0.5, sy + 0.5, this.zoom - 1, this.zoom - 1);
            } else if (!matches) {
              ctx.fillRect(sx + this.zoom * 0.2, sy + this.zoom * 0.2, this.zoom * 0.6, this.zoom * 0.6);
            } else {
              ctx.fillRect(sx, sy, this.zoom, this.zoom);
            }
          }
        }
      }
      ctx.restore();
    }

    // Protected regions overlay (admin toggle) with readable zone label
    if (this.showProtected) {
      ctx.save();
      for (const pr of protectedRegions) {
        if (!pr.active) continue;
        ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        if (pr.shape === 'circle' && pr.radius) {
          const cx = drawX + pr.x * this.zoom;
          const cy = drawY + pr.y * this.zoom;
          ctx.beginPath();
          ctx.arc(cx, cy, pr.radius * this.zoom, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#0f172a';
          ctx.font = 'bold 11px Inter, sans-serif';
          const label = `🔒 ${pr.name}`;
          const tw = ctx.measureText(label).width;
          ctx.fillRect(cx - tw / 2 - 5, cy - 10, tw + 10, 18);
          ctx.fillStyle = '#38bdf8';
          ctx.fillText(label, cx - tw / 2, cy + 3);
        } else {
          const rx = drawX + pr.x * this.zoom;
          const ry = drawY + pr.y * this.zoom;
          const rw = pr.width * this.zoom;
          const rh = pr.height * this.zoom;
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeRect(rx, ry, rw, rh);
          if (rw > 28 && rh > 16) {
            const label = `🔒 ${pr.name}`;
            ctx.font = 'bold 11px Inter, sans-serif';
            const tw = ctx.measureText(label).width;
            ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
            ctx.fillRect(rx + 2, ry + 2, tw + 10, 18);
            ctx.fillStyle = '#38bdf8';
            ctx.fillText(label, rx + 7, ry + 15);
          }
        }
      }
      ctx.restore();
    }

    // Crisp optional pixel grid at high zoom
    if (this.showGrid && this.zoom >= 12) {
      ctx.strokeStyle = 'rgba(0,0,0,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = srcX; x <= srcX2; x++) {
        const gx = Math.floor(drawX + x * this.zoom) + 0.5;
        ctx.moveTo(gx, drawY + srcY * this.zoom);
        ctx.lineTo(gx, drawY + srcY2 * this.zoom);
      }
      for (let y = srcY; y <= srcY2; y++) {
        const gy = Math.floor(drawY + y * this.zoom) + 0.5;
        ctx.moveTo(drawX + srcX * this.zoom, gy);
        ctx.lineTo(drawX + srcX2 * this.zoom, gy);
      }
      ctx.stroke();
    }

    // Admin rectangular selection overlay
    if (this.selection) {
      ctx.save();
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(
        drawX + this.selection.x * this.zoom,
        drawY + this.selection.y * this.zoom,
        this.selection.w * this.zoom,
        this.selection.h * this.zoom
      );
      ctx.restore();
    }

    // Authentic r/place Pixel Placement Pop & Shockwave Burst Animations (visible live across all players)
    const now = performance.now();
    if (this.placementEffects.length > 0) {
      const duration = 760;
      const alive: typeof this.placementEffects = [];
      for (const eff of this.placementEffects) {
        const age = now - eff.startedAt;
        if (age >= duration) continue;
        alive.push(eff);
        const t = age / duration;
        const easeOut = 1 - Math.pow(1 - t, 3);
        const cx = drawX + (eff.x + 0.5) * this.zoom;
        const cy = drawY + (eff.y + 0.5) * this.zoom;
        const hex = RPLACE_PALETTE_HEX[eff.colorIdx] ?? '#FF4500';
        const ringColor = hex === '#FFFFFF' ? '#FF4500' : hex;

        // 1. Pop scale flash on the pixel itself
        if (t < 0.38) {
          const popScale = 1 + Math.sin((t / 0.38) * Math.PI) * 0.65;
          const pSize = Math.max(4, this.zoom * popScale);
          ctx.save();
          ctx.fillStyle = hex;
          if (!this.ecoMode) {
            ctx.shadowColor = ringColor;
            ctx.shadowBlur = 12;
          }
          ctx.fillRect(cx - pSize / 2, cy - pSize / 2, pSize, pSize);
          ctx.restore();
        }

        // 2. Expanding dual-contrast shockwave ring (clearly visible on both light & dark artwork and medium zoom)
        const ringRadius = Math.max(10 + easeOut * 16, this.zoom * (0.75 + easeOut * 3.1));
        ctx.save();
        ctx.globalAlpha = (1 - t) * 0.55;
        ctx.strokeStyle = hex === '#000000' ? '#FFFFFF' : '#000000';
        ctx.lineWidth = Math.max(3, (1 - t) * 5.2);
        ctx.beginPath();
        ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalAlpha = (1 - t) * 0.92;
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = Math.max(1.8, (1 - t) * 3.4);
        ctx.beginPath();
        ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
        ctx.stroke();

        // 3. 6 micro pixel confetti sparks radiating outward
        const sparkDist = Math.max(12 + easeOut * 14, this.zoom * (0.65 + easeOut * 2.5));
        const sparkSize = Math.max(2.2, this.zoom * 0.24 * (1 - t));
        ctx.fillStyle = hex === '#000000' ? '#FFD635' : ringColor;
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2 + 0.4;
          const sx = cx + Math.cos(ang) * sparkDist;
          const sy = cy + Math.sin(ang) * sparkDist;
          ctx.fillRect(sx - sparkSize / 2, sy - sparkSize / 2, sparkSize, sparkSize);
        }
        ctx.restore();
      }
      this.placementEffects = alive;
    }

    // Authentic r/place Animated Pulsing Pixel Reticle Cursor
    if (this.selectedX >= 0 && this.selectedX < this.width && this.selectedY >= 0 && this.selectedY < this.height) {
      const rx = drawX + this.selectedX * this.zoom;
      const ry = drawY + this.selectedY * this.zoom;
      const sz = this.zoom;
      const pulse = 1 + Math.sin(now * 0.007) * 0.08;
      const pad = (sz * (pulse - 1)) / 2;

      if (previewColorIdx !== null && previewColorIdx >= 0 && previewColorIdx < RPLACE_PALETTE_HEX.length) {
        ctx.save();
        ctx.fillStyle = RPLACE_PALETTE_HEX[previewColorIdx];
        ctx.fillRect(rx, ry, sz, sz);
        ctx.restore();
      }

      // Outer black & inner white crisp r/place corner brackets + frame
      ctx.save();
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.lineWidth = Math.max(2.5, sz * 0.14);
      ctx.strokeRect(rx - 1 - pad, ry - 1 - pad, sz + 2 + pad * 2, sz + 2 + pad * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.5, sz * 0.07);
      ctx.strokeRect(rx - pad, ry - pad, sz + pad * 2, sz + pad * 2);
      ctx.restore();
    }
  }
}
