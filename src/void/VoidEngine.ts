import { PixelCanvasEngine, PixelChange } from '../canvas/PixelCanvasEngine';
import { ProtectedRegion, VoidMode } from '../types';
import { BLACK_INDEX } from '../utils/palette';

export interface VoidConfig {
  originX: number;
  originY: number;
  colorIdx: number;
  maxPixels: number;
  pixelsPerSec: number;
  mode: VoidMode;
  respectProtected: boolean;
  bounds?: { minX: number; minY: number; maxX: number; maxY: number };
}

export class VoidEngine {
  public running = false;
  public paused = false;
  public affectedHistory: PixelChange[] = [];
  private frontier: Array<{ x: number; y: number; dist: number }> = [];
  private visited = new Set<number>();
  private config: VoidConfig | null = null;
  private accumulator = 0;

  public start(
    cfg: VoidConfig,
    engine: PixelCanvasEngine
  ): void {
    this.config = cfg;
    this.running = true;
    this.paused = false;
    this.affectedHistory = [];
    this.frontier = [];
    this.visited.clear();
    this.accumulator = 0;

    const addSeed = (x: number, y: number) => {
      const cx = Math.max(0, Math.min(engine.width - 1, Math.floor(x)));
      const cy = Math.max(0, Math.min(engine.height - 1, Math.floor(y)));
      const key = cy * engine.width + cx;
      if (!this.visited.has(key)) {
        this.visited.add(key);
        this.frontier.push({ x: cx, y: cy, dist: 0 });
      }
    };

    addSeed(cfg.originX, cfg.originY);
    if (cfg.mode === 'multi') {
      addSeed(cfg.originX + 40, cfg.originY - 25);
      addSeed(cfg.originX - 40, cfg.originY + 25);
      addSeed(cfg.originX, cfg.originY + 45);
    }
  }

  public pause(): void { this.paused = true; }
  public resume(): void { this.paused = false; }
  public stop(): void { this.running = false; this.paused = false; }

  public restoreAll(engine: PixelCanvasEngine): number {
    this.stop();
    let count = 0;
    for (let i = this.affectedHistory.length - 1; i >= 0; i--) {
      const ch = this.affectedHistory[i];
      engine.setPixelRaw(ch.x, ch.y, ch.prevColor);
      count++;
    }
    engine.flush();
    this.affectedHistory = [];
    return count;
  }

  private isProtected(x: number, y: number, regions: ProtectedRegion[]): boolean {
    for (const pr of regions) {
      if (!pr.active) continue;
      if (pr.shape === 'circle' && pr.radius) {
        if ((x - pr.x) ** 2 + (y - pr.y) ** 2 <= pr.radius ** 2) return true;
      } else if (x >= pr.x && x < pr.x + pr.width && y >= pr.y && y < pr.y + pr.height) {
        return true;
      }
    }
    return false;
  }

  public tick(
    dt: number,
    engine: PixelCanvasEngine,
    protectedRegions: ProtectedRegion[]
  ): PixelChange[] {
    if (!this.running || this.paused || !this.config) return [];
    const cfg = this.config;
    if (this.affectedHistory.length >= cfg.maxPixels || this.frontier.length === 0) {
      this.running = false;
      return [];
    }

    this.accumulator += cfg.pixelsPerSec * dt;
    const toPlace = Math.min(Math.floor(this.accumulator), cfg.maxPixels - this.affectedHistory.length, 250);
    if (toPlace <= 0) return [];
    this.accumulator -= toPlace;

    const batch: Array<{ x: number; y: number; color: number }> = [];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    for (let i = 0; i < toPlace && this.frontier.length > 0; i++) {
      let pickIdx = 0;
      if (cfg.mode === 'circular' || cfg.mode === 'waves') {
        pickIdx = 0; // BFS circular expansion
      } else if (cfg.mode === 'tentacles') {
        pickIdx = this.frontier.length - 1; // DFS tentacle tendrils
      } else if (cfg.mode === 'random' || cfg.mode === 'irregular' || cfg.mode === 'organic' || cfg.mode === 'multi') {
        pickIdx = Math.floor(Math.random() * this.frontier.length);
      }

      const cur = this.frontier.splice(pickIdx, 1)[0];
      if (cfg.bounds && (cur.x < cfg.bounds.minX || cur.x > cfg.bounds.maxX || cur.y < cfg.bounds.minY || cur.y > cfg.bounds.maxY)) {
        continue;
      }
      if (cfg.respectProtected && this.isProtected(cur.x, cur.y, protectedRegions)) {
        continue;
      }

      batch.push({ x: cur.x, y: cur.y, color: cfg.colorIdx ?? BLACK_INDEX });

      for (const [ox, oy] of dirs) {
        const nx = cur.x + ox;
        const ny = cur.y + oy;
        if (nx < 0 || nx >= engine.width || ny < 0 || ny >= engine.height) continue;
        const key = ny * engine.width + nx;
        if (this.visited.has(key)) continue;
        if (cfg.mode === 'waves' && Math.sin(cur.dist * 0.4) < -0.5 && Math.random() < 0.35) continue;
        if (cfg.mode === 'irregular' && Math.random() < 0.25) continue;
        this.visited.add(key);
        this.frontier.push({ x: nx, y: ny, dist: cur.dist + 1 });
      }
    }

    const applied = engine.applyBatch(batch, false);
    this.affectedHistory.push(...applied);
    return applied;
  }
}
