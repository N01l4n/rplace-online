import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PixelEvent, PixelTemplate } from '../types';
import { PALETTE_HEX } from '../utils/palette';
import type { PixelCanvasEngine } from '../canvas/PixelCanvasEngine';
import { backendService } from '../services/supabase';
import { buildSeason1Timeline, type Season1TimelineResult, type TimelapseEvent } from '../canvas/TimelapseCodec';
import { detectDeviceCapabilities } from '../utils/deviceCompat';

interface TimelapseModalProps {
  history: PixelEvent[];
  engine: PixelCanvasEngine;
  activeTemplate?: PixelTemplate | null;
  isOwner?: boolean;
  onClose: () => void;
}

type PlaybackMode =
  | 'smooth_no_idle'
  | 'accelerated'
  | 'realtime'
  | 'summary_15'
  | 'summary_30'
  | 'summary_60'
  | 'summary_300'
  | 'custom';

type ExportResolution = '720p' | '1080p' | 'native' | '4k';
type ExportRatio = '3:2' | '16:9' | '9:16' | '1:1';
type ExportFormat = 'auto_mp4' | 'webm';

interface ZoneRect {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}

const SPEEDS = [0.25, 0.5, 1, 2, 5, 10, 25, 50, 100, 500, 1000] as const;

const MODE_LABELS: Record<PlaybackMode, string> = {
  smooth_no_idle: 'Fluide (sans pauses)',
  accelerated: 'Lecture accélérée',
  realtime: 'Temps réel historique',
  summary_15: 'Résumé 15 secondes',
  summary_30: 'Résumé 30 secondes',
  summary_60: 'Résumé 1 minute',
  summary_300: 'Résumé 5 minutes',
  custom: 'Durée personnalisée',
};

const PALETTE_RGBA: Uint32Array = (() => {
  const arr = new Uint32Array(PALETTE_HEX.length);
  for (let i = 0; i < PALETTE_HEX.length; i++) {
    const hex = (PALETTE_HEX[i] ?? '#FFFFFF').replace('#', '');
    const r = parseInt(hex.slice(0, 2), 16) & 255;
    const g = parseInt(hex.slice(2, 4), 16) & 255;
    const b = parseInt(hex.slice(4, 6), 16) & 255;
    // Little-endian ABGR for Uint32Array view over ImageData.data
    arr[i] = (255 << 24) | (b << 16) | (g << 8) | r;
  }
  return arr;
})();

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(r).padStart(2, '0')}s`;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function toDatetimeLocalValue(ms: number | null): string {
  if (!ms || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getExportDimensions(res: ExportResolution, ratio: ExportRatio): { w: number; h: number } {
  if (res === 'native' && ratio === '3:2') return { w: 3000, h: 2000 };
  const baseLong = res === '720p' ? 1280 : res === '1080p' ? 1920 : res === 'native' ? 3000 : 3840;
  if (ratio === '3:2') {
    const w = baseLong;
    const h = Math.round((w * 2) / 3 / 2) * 2;
    return { w, h };
  }
  if (ratio === '16:9') {
    const w = baseLong;
    const h = Math.round((w * 9) / 16 / 2) * 2;
    return { w, h };
  }
  if (ratio === '9:16') {
    const h = res === '4k' ? 2160 : res === 'native' ? 1920 : res === '1080p' ? 1920 : 1280;
    const w = Math.round((h * 9) / 16 / 2) * 2;
    return { w, h };
  }
  // 1:1
  const side = res === '4k' ? 2160 : res === 'native' ? 2000 : res === '1080p' ? 1080 : 720;
  return { w: side, h: side };
}

function detectNotableZones(events: TimelapseEvent[], width: number, height: number): ZoneRect[] {
  if (events.length === 0) return [];
  const cell = 250;
  const cols = Math.ceil(width / cell);
  const counts = new Map<number, { count: number; minX: number; minY: number; maxX: number; maxY: number }>();
  for (const ev of events) {
    const cx = Math.floor(ev.x / cell);
    const cy = Math.floor(ev.y / cell);
    const k = cy * cols + cx;
    const cur = counts.get(k);
    if (!cur) {
      counts.set(k, { count: 1, minX: ev.x, minY: ev.y, maxX: ev.x, maxY: ev.y });
    } else {
      cur.count++;
      if (ev.x < cur.minX) cur.minX = ev.x;
      if (ev.y < cur.minY) cur.minY = ev.y;
      if (ev.x > cur.maxX) cur.maxX = ev.x;
      if (ev.y > cur.maxY) cur.maxY = ev.y;
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 4)
    .map(([, b], idx) => {
      const pad = 20;
      const x = Math.max(0, b.minX - pad);
      const y = Math.max(0, b.minY - pad);
      const x2 = Math.min(width, b.maxX + pad + 1);
      const y2 = Math.min(height, b.maxY + pad + 1);
      return {
        x,
        y,
        w: Math.max(32, x2 - x),
        h: Math.max(24, y2 - y),
        label: `Zone #${idx + 1} (${b.count.toLocaleString('fr-FR')} px)`,
      };
    });
}

export const TimelapseModal: React.FC<TimelapseModalProps> = ({
  history,
  engine,
  activeTemplate,
  isOwner = false,
  onClose,
}) => {
  const modalRootRef = useRef<HTMLDivElement | null>(null);
  const viewportCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenImgRef = useRef<ImageData | null>(null);
  const offscreenU32Ref = useRef<Uint32Array | null>(null);
  const bufferStateRef = useRef<Uint8Array | null>(null);
  const renderedIdxRef = useRef<number>(-1);
  const exportAbortRef = useRef<boolean>(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<Season1TimelineResult | null>(null);
  const [lightMode, setLightMode] = useState<boolean>(() => {
    if (isOwner) return false;
    const caps = detectDeviceCapabilities();
    return caps.isSlowNetwork || caps.recommendedPerfMode === 'ultra_light';
  });
  const [segmentInfo, setSegmentInfo] = useState<{ loaded: number; total: number; isPartial: boolean; cacheHits: number } | null>(null);

  // Playback state
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(10);
  const [mode, setMode] = useState<PlaybackMode>('summary_30');
  const [customDurationSec, setCustomDurationSec] = useState<number>(45);
  const [includeBaseLayer, setIncludeBaseLayer] = useState(true);
  const [showLiveRing, setShowLiveRing] = useState(true);

  // Zone & date filters
  const [activeTab, setActiveTab] = useState<'player' | 'zone' | 'export'>('player');
  const [zoneEnabled, setZoneEnabled] = useState(false);
  const [zoneX, setZoneX] = useState(0);
  const [zoneY, setZoneY] = useState(0);
  const [zoneW, setZoneW] = useState(engine.width);
  const [zoneH, setZoneH] = useState(engine.height);
  const [dateStartStr, setDateStartStr] = useState('');
  const [dateEndStr, setDateEndStr] = useState('');
  const [jumpDateStr, setJumpDateStr] = useState('');

  // Camera state (pan/zoom inside viewport)
  const [camScale, setCamScale] = useState(1);
  const [camX, setCamX] = useState(0);
  const [camY, setCamY] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [uiHidden, setUiHidden] = useState(false);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });
  const pinchRef = useRef<{ dist: number; scale: number } | null>(null);

  // Export state
  const [exportFormat, setExportFormat] = useState<ExportFormat>('auto_mp4');
  const [exportRes, setExportRes] = useState<ExportResolution>('1080p');
  const [exportRatio, setExportRatio] = useState<ExportRatio>('3:2');
  const [exportFps, setExportFps] = useState<24 | 30 | 60>(30);
  const [exportDurationSec, setExportDurationSec] = useState<number>(15);
  const [exportOverlayDate, setExportOverlayDate] = useState(true);
  const [exportOverlayStats, setExportOverlayStats] = useState(true);
  const [exportWatermark, setExportWatermark] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  // 1. Load all real Season 1 sources strictly on-demand
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    backendService
      .fetchTimelapseSourcesOnDemand(false, { lightMode })
      .then((sources) => {
        if (cancelled) return;
        setSegmentInfo(sources.segmentInfo ?? null);
        const mergedHistory = sources.history.length > 0 ? sources.history : history;
        const built = buildSeason1Timeline({
          width: engine.width,
          height: engine.height,
          liveCanvas: engine.pixels,
          history: mergedHistory,
          livePixels: sources.livePixels,
          pixelTimes: sources.pixelTimes,
          chunks: sources.chunks,
          chunkMeta: sources.chunkMeta,
          timelapseLog: sources.timelapseLog,
          timelapsePublic: sources.timelapsePublic,
          isOwnerMode: isOwner,
        });
        setTimeline(built);
        setIndex(built.events.length);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        // Fallback cleanly to in-memory history + live canvas if offline
        const built = buildSeason1Timeline({
          width: engine.width,
          height: engine.height,
          liveCanvas: engine.pixels,
          history,
          livePixels: null,
          pixelTimes: null,
          chunks: null,
          chunkMeta: null,
          timelapseLog: null,
          timelapsePublic: null,
          isOwnerMode: isOwner,
        });
        setTimeline(built);
        setIndex(built.events.length);
        setLoadError(err instanceof Error ? err.message : 'Mode hors-ligne partiel.');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [engine, history, isOwner, lightMode]);

  // 2. Active source rectangle (full 3000x2000 or selected zone)
  const activeRect = useMemo(() => {
    if (!zoneEnabled) {
      return { x: 0, y: 0, w: engine.width, h: engine.height };
    }
    const x = Math.max(0, Math.min(engine.width - 1, Math.floor(zoneX)));
    const y = Math.max(0, Math.min(engine.height - 1, Math.floor(zoneY)));
    const w = Math.max(16, Math.min(engine.width - x, Math.floor(zoneW)));
    const h = Math.max(16, Math.min(engine.height - y, Math.floor(zoneH)));
    return { x, y, w, h };
  }, [zoneEnabled, zoneX, zoneY, zoneW, zoneH, engine.width, engine.height]);

  // 3. Filtered chronological events (by zone + optional date window)
  const filteredEvents = useMemo<TimelapseEvent[]>(() => {
    if (!timeline) return [];
    const startMs = dateStartStr ? new Date(dateStartStr).getTime() : -Infinity;
    const endMs = dateEndStr ? new Date(dateEndStr).getTime() : Infinity;
    const hasDate = Number.isFinite(startMs) || Number.isFinite(endMs);
    if (!zoneEnabled && !hasDate) return timeline.events;
    const x1 = activeRect.x;
    const y1 = activeRect.y;
    const x2 = x1 + activeRect.w;
    const y2 = y1 + activeRect.h;
    return timeline.events.filter((ev) => {
      if (zoneEnabled && (ev.x < x1 || ev.x >= x2 || ev.y < y1 || ev.y >= y2)) return false;
      if (Number.isFinite(startMs) && ev.t < startMs) return false;
      if (Number.isFinite(endMs) && ev.t > endMs) return false;
      return true;
    });
  }, [timeline, zoneEnabled, activeRect, dateStartStr, dateEndStr]);

  const notableZones = useMemo(
    () => (timeline ? detectNotableZones(timeline.events, engine.width, engine.height) : []),
    [timeline, engine.width, engine.height]
  );

  // Clamp index when filters change
  useEffect(() => {
    setPlaying(false);
    setIndex(filteredEvents.length);
    renderedIdxRef.current = -1;
  }, [filteredEvents.length, zoneEnabled, activeRect.x, activeRect.y, activeRect.w, activeRect.h, includeBaseLayer]);

  // 4. Initialize native 3000x2000 offscreen canvas buffer once
  useEffect(() => {
    const off = document.createElement('canvas');
    off.width = engine.width;
    off.height = engine.height;
    const ctx = off.getContext('2d');
    if (ctx) {
      const img = ctx.createImageData(engine.width, engine.height);
      offscreenCanvasRef.current = off;
      offscreenImgRef.current = img;
      offscreenU32Ref.current = new Uint32Array(img.data.buffer);
      bufferStateRef.current = new Uint8Array(engine.width * engine.height).fill(31);
    }
  }, [engine.width, engine.height]);

  // Helper: sync native 3000x2000 offscreen buffer to target event index incrementally
  const syncOffscreenToIndex = useCallback(
    (targetIdx: number) => {
      const off = offscreenCanvasRef.current;
      const img = offscreenImgRef.current;
      const u32 = offscreenU32Ref.current;
      const state = bufferStateRef.current;
      if (!off || !img || !u32 || !state || !timeline) return;
      const ctx = off.getContext('2d');
      if (!ctx) return;

      const clamped = Math.max(0, Math.min(filteredEvents.length, targetIdx));
      const prev = renderedIdxRef.current;
      const w = engine.width;

      if (prev < 0 || clamped < prev) {
        // Full rebuild from base layer (fast typed-array fill: ~3-5 ms for 6M pixels)
        if (includeBaseLayer) {
          state.set(timeline.baseCanvas);
          for (let i = 0; i < state.length; i++) {
            u32[i] = PALETTE_RGBA[state[i] & 255];
          }
        } else {
          state.fill(31);
          u32.fill(PALETTE_RGBA[31]);
        }
        for (let i = 0; i < clamped; i++) {
          const ev = filteredEvents[i];
          const pos = ev.y * w + ev.x;
          state[pos] = ev.c & 255;
          u32[pos] = PALETTE_RGBA[ev.c & 255];
        }
      } else if (clamped > prev) {
        // Incremental forward update O(delta)
        for (let i = prev; i < clamped; i++) {
          const ev = filteredEvents[i];
          const pos = ev.y * w + ev.x;
          state[pos] = ev.c & 255;
          u32[pos] = PALETTE_RGBA[ev.c & 255];
        }
      } else {
        return;
      }

      ctx.putImageData(img, 0, 0);
      renderedIdxRef.current = clamped;
    },
    [timeline, filteredEvents, engine.width, includeBaseLayer]
  );

  // 5. Render native 3000x2000 offscreen canvas onto interactive viewport (crisp pixel art, zero blur)
  const renderViewport = useCallback(
    (currentIdx: number) => {
      const cvs = viewportCanvasRef.current;
      const off = offscreenCanvasRef.current;
      if (!cvs || !off) return;
      syncOffscreenToIndex(currentIdx);

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = Math.max(280, cvs.clientWidth || 860);
      const cssH = Math.max(200, cvs.clientHeight || 480);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (cvs.width !== targetW || cvs.height !== targetH) {
        cvs.width = targetW;
        cvs.height = targetH;
      }

      const ctx = cvs.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = '#0B0E14';
      ctx.fillRect(0, 0, cvs.width, cvs.height);

      const fitScale = Math.min(cvs.width / activeRect.w, cvs.height / activeRect.h);
      const effScale = fitScale * camScale;
      const drawW = activeRect.w * effScale;
      const drawH = activeRect.h * effScale;
      const offX = (cvs.width - drawW) / 2 + camX * dpr;
      const offY = (cvs.height - drawH) / 2 + camY * dpr;

      // Subtle frame shadow around the 3:2 / zone canvas
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(Math.floor(offX), Math.floor(offY), Math.ceil(drawW), Math.ceil(drawH));
      ctx.drawImage(
        off,
        activeRect.x,
        activeRect.y,
        activeRect.w,
        activeRect.h,
        offX,
        offY,
        drawW,
        drawH
      );

      // Crisp border around the canvas
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = Math.max(1, dpr);
      ctx.strokeRect(offX, offY, drawW, drawH);

      // Highlight latest replayed pixel
      if (showLiveRing && currentIdx > 0 && currentIdx <= filteredEvents.length) {
        const last = filteredEvents[currentIdx - 1];
        if (
          last.x >= activeRect.x &&
          last.x < activeRect.x + activeRect.w &&
          last.y >= activeRect.y &&
          last.y < activeRect.y + activeRect.h
        ) {
          const lx = offX + (last.x - activeRect.x + 0.5) * effScale;
          const ly = offY + (last.y - activeRect.y + 0.5) * effScale;
          ctx.strokeStyle = '#FF4500';
          ctx.lineWidth = Math.max(2, dpr * 1.5);
          ctx.beginPath();
          ctx.arc(lx, ly, Math.max(6 * dpr, effScale * 0.8), 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    },
    [syncOffscreenToIndex, activeRect, camScale, camX, camY, showLiveRing, filteredEvents]
  );

  useEffect(() => {
    if (!loading) renderViewport(index);
  }, [loading, index, renderViewport]);

  // Re-render on window resize / fullscreen change
  useEffect(() => {
    const onResize = () => {
      if (!loading) renderViewport(index);
    };
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      setTimeout(onResize, 60);
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [loading, index, renderViewport]);

  // 6. Compute effective target playback duration & events-per-second for all 8 modes
  const playbackProfile = useMemo(() => {
    const total = filteredEvents.length;
    if (total <= 1) return { totalDurationSec: 0, eps: 1 };
    const firstT = filteredEvents[0].t;
    const lastT = filteredEvents[total - 1].t;
    const realSpanSec = Math.max(1, (lastT - firstT) / 1000);

    if (mode === 'summary_15') return { totalDurationSec: 15, eps: total / 15 };
    if (mode === 'summary_30') return { totalDurationSec: 30, eps: total / 30 };
    if (mode === 'summary_60') return { totalDurationSec: 60, eps: total / 60 };
    if (mode === 'summary_300') return { totalDurationSec: 300, eps: total / 300 };
    if (mode === 'custom') {
      const dur = Math.max(3, Math.min(3600, customDurationSec || 30));
      return { totalDurationSec: dur, eps: total / dur };
    }
    if (mode === 'realtime') {
      const dur = realSpanSec / Math.max(0.25, speed);
      return { totalDurationSec: dur, eps: total / Math.max(1, dur) };
    }
    if (mode === 'accelerated') {
      const eps = Math.max(2, 18 * speed);
      return { totalDurationSec: total / eps, eps };
    }
    // smooth_no_idle: compresses idle gaps > 3s
    let activeSec = 0;
    for (let i = 1; i < total; i++) {
      const gap = Math.max(0, (filteredEvents[i].t - filteredEvents[i - 1].t) / 1000);
      activeSec += Math.min(gap, 0.35);
    }
    const dur = Math.max(4, activeSec / Math.max(0.25, speed));
    return { totalDurationSec: dur, eps: total / dur };
  }, [filteredEvents, mode, speed, customDurationSec]);

  // 7. Smooth requestAnimationFrame playback loop
  useEffect(() => {
    if (!playing || filteredEvents.length === 0) return;
    let rafId = 0;
    let lastTs = performance.now();
    let floatIdx = index >= filteredEvents.length ? 0 : index;
    if (floatIdx === 0 && index >= filteredEvents.length) {
      setIndex(0);
    }

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      if (mode === 'realtime') {
        const curIdx = Math.floor(floatIdx);
        const curEventT = filteredEvents[Math.min(curIdx, filteredEvents.length - 1)].t;
        const targetT = curEventT + dt * 1000 * speed;
        let next = curIdx;
        while (next < filteredEvents.length && filteredEvents[next].t <= targetT) {
          next++;
        }
        floatIdx = next === curIdx ? floatIdx + dt * Math.max(1, speed) * 0.5 : next;
      } else {
        floatIdx += playbackProfile.eps * dt;
      }

      if (floatIdx >= filteredEvents.length) {
        setIndex(filteredEvents.length);
        setPlaying(false);
        return;
      }
      setIndex(Math.floor(floatIdx));
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, filteredEvents, mode, speed, playbackProfile.eps]);

  // 8. Camera pointer & wheel handlers
  const resetCamera = () => {
    setCamScale(1);
    setCamX(0);
    setCamY(0);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    setCamScale((s) => Math.max(0.5, Math.min(30, s * factor)));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') return;
    dragRef.current = { active: true, startX: e.clientX, startY: e.clientY, origX: camX, origY: camY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    setCamX(dragRef.current.origX + (e.clientX - dragRef.current.startX));
    setCamY(dragRef.current.origY + (e.clientY - dragRef.current.startY));
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 1) {
      pinchRef.current = null;
      dragRef.current = {
        active: true,
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        origX: camX,
        origY: camY,
      };
    } else if (e.touches.length === 2) {
      dragRef.current.active = false;
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = { dist: Math.hypot(dx, dy) || 1, scale: camScale };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 1 && dragRef.current.active) {
      setCamX(dragRef.current.origX + (e.touches[0].clientX - dragRef.current.startX));
      setCamY(dragRef.current.origY + (e.touches[0].clientY - dragRef.current.startY));
    } else if (e.touches.length === 2 && pinchRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy) || 1;
      const next = pinchRef.current.scale * (dist / pinchRef.current.dist);
      setCamScale(Math.max(0.5, Math.min(30, next)));
    }
  };

  const handleTouchEnd = () => {
    dragRef.current.active = false;
    pinchRef.current = null;
  };

  const toggleFullscreen = async () => {
    const el = modalRootRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement && el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback on iOS Safari where requestFullscreen may not be supported
      setIsFullscreen((v) => !v);
    }
  };

  const handleJumpToDate = (val: string) => {
    setJumpDateStr(val);
    if (!val || filteredEvents.length === 0) return;
    const targetMs = new Date(val).getTime();
    if (!Number.isFinite(targetMs)) return;
    setPlaying(false);
    let lo = 0;
    let hi = filteredEvents.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (filteredEvents[mid].t <= targetMs) lo = mid + 1;
      else hi = mid;
    }
    setIndex(lo);
  };

  const applyActiveTemplateZone = () => {
    if (!activeTemplate) return;
    const pad = 8;
    const x = Math.max(0, activeTemplate.x - pad);
    const y = Math.max(0, activeTemplate.y - pad);
    const w = Math.min(engine.width - x, activeTemplate.width + pad * 2);
    const h = Math.min(engine.height - y, activeTemplate.height + pad * 2);
    setZoneX(x);
    setZoneY(y);
    setZoneW(w);
    setZoneH(h);
    setZoneEnabled(true);
    resetCamera();
  };

  // 9. PNG & Local Browser Video Exporter (MP4 when supported / WebM VP9/VP8)
  const handleExportFullPng = () => {
    syncOffscreenToIndex(index);
    const off = offscreenCanvasRef.current;
    if (!off) return;
    const a = document.createElement('a');
    a.href = off.toDataURL('image/png');
    a.download = `rplace-online-3000x2000-${Date.now()}.png`;
    a.click();
  };

  const handleExportFramePng = () => {
    const cvs = viewportCanvasRef.current;
    if (!cvs) return;
    const a = document.createElement('a');
    a.href = cvs.toDataURL('image/png');
    a.download = `rplace-timelapse-frame-${Date.now()}.png`;
    a.click();
  };

  const handleExportVideo = async () => {
    if (exporting || !timeline || filteredEvents.length === 0) return;
    if (typeof MediaRecorder === 'undefined') {
      setExportStatus('Votre navigateur ne supporte pas MediaRecorder pour l export vidéo.');
      return;
    }
    setPlaying(false);
    setExporting(true);
    exportAbortRef.current = false;
    setExportProgress(0);
    setExportStatus('Préparation du rendu haute définition...');

    const { w: outW, h: outH } = getExportDimensions(exportRes, exportRatio);
    const expCanvas = document.createElement('canvas');
    expCanvas.width = outW;
    expCanvas.height = outH;
    const expCtx = expCanvas.getContext('2d');
    const off = offscreenCanvasRef.current;
    if (!expCtx || !off) {
      setExporting(false);
      setExportStatus('Erreur d initialisation du canvas d export.');
      return;
    }

    // Choose best supported MIME type (MP4 if requested and supported, else WebM VP9/VP8)
    let mime = 'video/webm';
    let ext = 'webm';
    if (exportFormat === 'auto_mp4') {
      if (MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E01E')) {
        mime = 'video/mp4;codecs=avc1.42E01E';
        ext = 'mp4';
      } else if (MediaRecorder.isTypeSupported('video/mp4')) {
        mime = 'video/mp4';
        ext = 'mp4';
      } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp9')) {
        mime = 'video/webm;codecs=vp9';
        ext = 'webm';
      }
    } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp9')) {
      mime = 'video/webm;codecs=vp9';
      ext = 'webm';
    }

    const totalFrames = Math.max(exportFps * 2, Math.round(exportDurationSec * exportFps));
    const stream = expCanvas.captureStream(exportFps);
    const chunks: Blob[] = [];
    const bitrate = exportRes === '4k' ? 16_000_000 : exportRes === 'native' ? 12_000_000 : exportRes === '1080p' ? 8_000_000 : 4_500_000;
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const stopPromise = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });

    recorder.start();
    const frameIntervalMs = Math.round(1000 / exportFps);
    const fitScale = Math.min(outW / activeRect.w, outH / activeRect.h);
    const drawW = Math.floor(activeRect.w * fitScale);
    const drawH = Math.floor(activeRect.h * fitScale);
    const offX = Math.floor((outW - drawW) / 2);
    const offY = Math.floor((outH - drawH) / 2);

    // Reset offscreen to 0 before rendering video
    renderedIdxRef.current = -1;
    for (let f = 0; f <= totalFrames; f++) {
      if (exportAbortRef.current) break;
      const frac = f / totalFrames;
      const targetIdx = Math.min(filteredEvents.length, Math.round(frac * filteredEvents.length));
      syncOffscreenToIndex(targetIdx);

      expCtx.imageSmoothingEnabled = false;
      expCtx.fillStyle = '#0B0E14';
      expCtx.fillRect(0, 0, outW, outH);
      expCtx.drawImage(
        off,
        activeRect.x,
        activeRect.y,
        activeRect.w,
        activeRect.h,
        offX,
        offY,
        drawW,
        drawH
      );

      // Optional overlays
      const pad = Math.round(Math.min(outW, outH) * 0.024);
      const fontSize = Math.max(14, Math.round(Math.min(outW, outH) * 0.024));
      expCtx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;

      if (exportOverlayDate || exportOverlayStats) {
        const curEv = targetIdx > 0 ? filteredEvents[targetIdx - 1] : filteredEvents[0];
        const parts: string[] = [];
        if (exportOverlayDate && curEv && isOwner) {
          parts.push(new Date(curEv.t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium' }));
        } else if (exportOverlayDate) {
          parts.push('Saison 1');
        }
        if (exportOverlayStats) {
          parts.push(`${targetIdx.toLocaleString('fr-FR')} / ${filteredEvents.length.toLocaleString('fr-FR')} px (${Math.round(frac * 100)}%)`);
        }
        const label = parts.join('  |  ');
        const tw = expCtx.measureText(label).width;
        expCtx.fillStyle = 'rgba(11, 14, 20, 0.78)';
        expCtx.fillRect(pad, pad, tw + pad * 1.4, fontSize + pad);
        expCtx.fillStyle = '#F8FAFC';
        expCtx.fillText(label, pad * 1.7, pad + fontSize * 0.95);
      }

      if (exportWatermark) {
        const wm = 'r/place Online';
        const wmw = expCtx.measureText(wm).width;
        expCtx.fillStyle = 'rgba(11, 14, 20, 0.72)';
        expCtx.fillRect(outW - wmw - pad * 2.2, outH - fontSize - pad * 1.8, wmw + pad * 1.4, fontSize + pad);
        expCtx.fillStyle = '#FF6A33';
        expCtx.fillText(wm, outW - wmw - pad * 1.5, outH - pad * 0.95);
      }

      setExportProgress(Math.round(frac * 100));
      setExportStatus(`Rendu ${outW}×${outH} (${exportFps} FPS) : ${Math.round(frac * 100)} %`);
      await new Promise((r) => setTimeout(r, frameIntervalMs));
    }

    recorder.stop();
    await stopPromise;

    if (!exportAbortRef.current && chunks.length > 0) {
      const blob = new Blob(chunks, { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rplace-online-timelapse-${outW}x${outH}-${Date.now()}.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 8000);
      setExportStatus(
        `Export terminé (${ext.toUpperCase()}, ${(blob.size / 1024 / 1024).toFixed(2)} Mo${
          exportFormat === 'auto_mp4' && ext === 'webm' ? ', WebM utilisé car MP4 non supporté par ce navigateur' : ''
        }).`
      );
    } else {
      setExportStatus('Export annulé.');
    }

    setExporting(false);
    // Restore current player preview
    renderedIdxRef.current = -1;
    renderViewport(index);
  };

  const totalEvents = filteredEvents.length;
  const pct = totalEvents > 0 ? Math.round((index / totalEvents) * 1000) / 10 : 100;
  const currentEv = index > 0 && index <= totalEvents ? filteredEvents[index - 1] : null;
  const currentTsLabel = !isOwner
    ? 'Saison 1'
    : currentEv
    ? new Date(currentEv.t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium' })
    : timeline?.firstRecordedAt
      ? new Date(timeline.firstRecordedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium' })
      : 'Début Saison 1';
  const elapsedSec = totalEvents > 0 ? (index / totalEvents) * playbackProfile.totalDurationSec : 0;
  const remainingSec = Math.max(0, playbackProfile.totalDurationSec - elapsedSec);

  return (
    <div className={`modal-backdrop timelapse-backdrop ${isFullscreen ? 'is-fullscreen' : ''}`} onClick={onClose}>
      <div
        ref={modalRootRef}
        className={`modal-card timelapse-studio-card ${isFullscreen ? 'is-fullscreen' : ''} ${uiHidden ? 'ui-hidden' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="modal-header timelapse-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong>🎬 Studio Timelapse Saison 1</strong>
            {timeline && (
              <>
                <span className="timelapse-pill-ok" title="Vérification des 6 000 000 de pixels de la toile finale">
                  {timeline.finalStateExactMatch ? '✅ 6M/6M exact' : '⚠️ Partiel'}
                </span>
                <span
                  className="timelapse-pill-meta"
                  title={`Vérification chronologique indépendante : ${timeline.chronologyAudit.chronologicalEventCount.toLocaleString('fr-FR')} événements journalisés, ${timeline.chronologyAudit.multiEditPixelCount.toLocaleString('fr-FR')} pixels multi-éditions (max ${timeline.chronologyAudit.maxTransitionsOnSinglePixel} transitions), ${timeline.chronologyAudit.outOfOrderCount} hors ordre, ${timeline.chronologyAudit.reconciledEndDiffCount.toLocaleString('fr-FR')} écarts réconciliés.`}
                >
                  {timeline.chronologyAudit.chronologyVerified
                    ? '📜 Chrono 100 %'
                    : `📜 Chrono ${timeline.chronologyAudit.chronologyCoveragePct} %`}
                </span>
              </>
            )}
            <span className="timelapse-pill-meta">
              {index.toLocaleString('fr-FR')} / {totalEvents.toLocaleString('fr-FR')} px ({pct} %)
            </span>
            <span className="timelapse-pill-meta">{currentTsLabel}</span>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button
              className="btn btn-sm"
              title="Masquer / afficher les contrôles"
              onClick={() => setUiHidden((v) => !v)}
            >
              🙈
            </button>
            <button
              className="btn btn-sm"
              title="Plein écran"
              onClick={toggleFullscreen}
            >
              {isFullscreen ? '🗗' : '⛶'}
            </button>
            <button className="btn btn-sm" onClick={onClose} title="Fermer">✕</button>
          </div>
        </div>

        {/* Floating unhide button ONLY when UI is hidden */}
        {uiHidden && (
          <button
            className="btn btn-primary btn-sm timelapse-unhide-btn"
            onClick={() => setUiHidden(false)}
          >
            👁️ Afficher les contrôles
          </button>
        )}

        {/* Interactive Crisp Pixel-Art Viewport */}
        <div className="timelapse-viewport-wrap">
          {loading ? (
            <div className="timelapse-loading">
              <div style={{ fontSize: 22, marginBottom: 6 }}>⏳</div>
              <div>Reconstruction chronologique de la Saison 1 en cours...</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                Fusion des sources réelles (/history, /pixels, /chunk_meta, /chunks)
              </div>
            </div>
          ) : (
            <canvas
              ref={viewportCanvasRef}
              className="timelapse-viewport-canvas"
              onWheel={handleWheel}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
            />
          )}

          {/* Camera overlay mini-buttons */}
          <div className="timelapse-cam-controls">
            <button className="btn btn-sm" onClick={() => setCamScale((s) => Math.min(30, s * 1.4))} title="Zoomer">＋</button>
            <button className="btn btn-sm" onClick={() => setCamScale((s) => Math.max(0.5, s / 1.4))} title="Dézoomer">－</button>
            <button className="btn btn-sm" onClick={resetCamera} title="Réinitialiser la caméra">🎯</button>
            <span className="timelapse-zoom-badge">{Math.round(camScale * 100)} %</span>
          </div>

          {currentEv && !uiHidden && (
            <div className="timelapse-live-badge">
              <span>({currentEv.x}, {currentEv.y})</span>
              {currentEv.u && currentEv.u !== 'Reconstitution' && (
                <span> · {currentEv.u.replace(/^🤖\s*/u, '')}</span>
              )}
            </div>
          )}
        </div>

        {/* Bottom Interactive Controls Deck */}
        <div className="timelapse-controls-deck">
          {/* Timeline scrubber */}
          <div className="timelapse-scrubber-row">
            <span className="timelapse-time-tag">{formatDuration(elapsedSec)}</span>
            <input
              type="range"
              className="timelapse-scrubber"
              min={0}
              max={Math.max(1, totalEvents)}
              value={index}
              disabled={exporting || loading}
              onChange={(e) => {
                setPlaying(false);
                setIndex(Number(e.target.value));
              }}
            />
            <span className="timelapse-time-tag">-{formatDuration(remainingSec)}</span>
          </div>

          {/* Transport buttons */}
          <div className="timelapse-transport-row">
            <div className="timelapse-btn-group">
              <button
                className="btn btn-primary btn-sm"
                disabled={exporting || loading || totalEvents === 0}
                onClick={() => {
                  if (index >= totalEvents) setIndex(0);
                  setPlaying((p) => !p);
                }}
              >
                {playing ? '⏸️ Pause' : '▶️ Lecture'}
              </button>
              <button
                className="btn btn-sm"
                disabled={exporting || loading}
                onClick={() => { setIndex(0); setPlaying(true); }}
                title="Recommencer"
              >
                🔁
              </button>
              <button
                className="btn btn-sm"
                disabled={exporting || loading}
                onClick={() => { setPlaying(false); setIndex(0); }}
                title="Début"
              >
                ⏮️
              </button>
              <button
                className="btn btn-sm"
                disabled={exporting || loading}
                onClick={() => { setPlaying(false); setIndex((v) => Math.max(0, v - 100)); }}
                title="Reculer de 100 pixels"
              >
                ⏪
              </button>
              <button
                className="btn btn-sm"
                disabled={exporting || loading}
                onClick={() => { setPlaying(false); setIndex((v) => Math.max(0, v - 1)); }}
                title="Reculer de 1 pixel"
              >
                ◀
              </button>
              <button
                className="btn btn-sm"
                disabled={exporting || loading}
                onClick={() => { setPlaying(false); setIndex((v) => Math.min(totalEvents, v + 1)); }}
                title="Avancer de 1 pixel"
              >
                ▶
              </button>
              <button
                className="btn btn-sm"
                disabled={exporting || loading}
                onClick={() => { setPlaying(false); setIndex((v) => Math.min(totalEvents, v + 100)); }}
                title="Avancer de 100 pixels"
              >
                ⏩
              </button>
              <button
                className="btn btn-sm"
                disabled={exporting || loading}
                onClick={() => { setPlaying(false); setIndex(totalEvents); }}
                title="Aller à la fin"
              >
                ⏭️
              </button>
            </div>

            <div className="timelapse-tabs">
              <button
                className={`btn btn-sm ${activeTab === 'player' ? 'btn-primary' : ''}`}
                onClick={() => setActiveTab('player')}
              >
                🎛️ Lecture
              </button>
              <button
                className={`btn btn-sm ${activeTab === 'zone' ? 'btn-primary' : ''}`}
                onClick={() => setActiveTab('zone')}
              >
                🗺️ Zone {zoneEnabled ? '(ON)' : ''}
              </button>
              <button
                className={`btn btn-sm ${activeTab === 'export' ? 'btn-primary' : ''}`}
                onClick={() => setActiveTab('export')}
              >
                🎬 Exporter
              </button>
            </div>
          </div>

          {/* Tab 1: Playback Modes, 11 Speeds & Reconstruction Info */}
          {activeTab === 'player' && (
            <div className="timelapse-panel-grid">
              <div className="timelapse-field">
                <label>Mode de lecture</label>
                <select
                  className="input"
                  value={mode}
                  onChange={(e) => setMode(e.target.value as PlaybackMode)}
                >
                  {(Object.keys(MODE_LABELS) as PlaybackMode[]).map((m) => (
                    <option key={m} value={m}>{MODE_LABELS[m]}</option>
                  ))}
                </select>
              </div>

              {mode === 'custom' && (
                <div className="timelapse-field">
                  <label>Durée cible (secondes)</label>
                  <input
                    type="number"
                    className="input"
                    min={3}
                    max={3600}
                    value={customDurationSec}
                    onChange={(e) => setCustomDurationSec(Math.max(3, Number(e.target.value) || 30))}
                  />
                </div>
              )}

              {isOwner && (
                <div className="timelapse-field">
                  <label>Aller à une date précise</label>
                  <input
                    type="datetime-local"
                    className="input"
                    value={jumpDateStr || toDatetimeLocalValue(currentEv?.t ?? null)}
                    onChange={(e) => handleJumpToDate(e.target.value)}
                  />
                </div>
              )}

              <div className="timelapse-field timelapse-field-wide">
                <label>Vitesse ({speed}×)</label>
                <div className="timelapse-speed-chips">
                  {SPEEDS.map((sp) => (
                    <button
                      key={sp}
                      className={`btn btn-sm ${speed === sp ? 'btn-primary' : ''}`}
                      onClick={() => setSpeed(sp)}
                    >
                      ×{sp.toLocaleString('fr-FR')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="timelapse-field timelapse-field-wide timelapse-toggles">
                <label className="timelapse-check">
                  <input
                    type="checkbox"
                    checked={includeBaseLayer}
                    onChange={(e) => setIncludeBaseLayer(e.target.checked)}
                  />
                  <span>Inclure la base initiale Saison 1 ({timeline?.reconstructedBaseCount.toLocaleString('fr-FR') ?? 0} px pré-journal)</span>
                </label>
                <label className="timelapse-check">
                  <input
                    type="checkbox"
                    checked={showLiveRing}
                    onChange={(e) => setShowLiveRing(e.target.checked)}
                  />
                  <span>Cercle sur le dernier pixel rejoué</span>
                </label>
              </div>

              {timeline && (
                <div className="timelapse-info-banner">
                  <strong>Chronologie indépendante :</strong> {timeline.chronologyAudit.chronologicalEventCount.toLocaleString('fr-FR')} événements journalisés
                  {' · '}{timeline.chronologyAudit.multiEditPixelCount.toLocaleString('fr-FR')} pixels réécrits plusieurs fois
                  {' · '}{timeline.chronologyAudit.outOfOrderCount} hors ordre
                  {' · '}{timeline.chronologyAudit.reconciledEndDiffCount.toLocaleString('fr-FR')} écarts réconciliés
                  {' + '}{timeline.reconstructedBaseCount.toLocaleString('fr-FR')} px base initiale Saison 1.
                  {segmentInfo && (
                    <span>
                      {' · '}Segments : {segmentInfo.loaded}/{segmentInfo.total}
                      {segmentInfo.cacheHits > 0 ? ` (${segmentInfo.cacheHits} en cache local 0 o)` : ''}
                    </span>
                  )}
                  {segmentInfo?.isPartial && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ marginLeft: 8 }}
                      onClick={() => setLightMode(false)}
                    >
                      📦 Charger tout l'historique
                    </button>
                  )}
                  {loadError && <span style={{ color: '#f59e0b' }}> ({loadError})</span>}
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Targeted Zone & Date Window */}
          {activeTab === 'zone' && (
            <div className="timelapse-panel-grid">
              <div className="timelapse-field timelapse-field-wide" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  className={`btn btn-sm ${!zoneEnabled ? 'btn-primary' : ''}`}
                  onClick={() => { setZoneEnabled(false); resetCamera(); }}
                >
                  🗺️ Toile entière (3000×2000)
                </button>
                {activeTemplate && (
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={applyActiveTemplateZone}
                  >
                    🖼️ Depuis template actif ({activeTemplate.name})
                  </button>
                )}
                {notableZones.map((z) => (
                  <button
                    key={z.label}
                    className="btn btn-sm"
                    onClick={() => {
                      setZoneX(z.x);
                      setZoneY(z.y);
                      setZoneW(z.w);
                      setZoneH(z.h);
                      setZoneEnabled(true);
                      resetCamera();
                    }}
                  >
                    ⭐ {z.label}
                  </button>
                ))}
              </div>

              <div className="timelapse-field">
                <label>X</label>
                <input type="number" className="input" min={0} max={engine.width - 1} value={zoneX} onChange={(e) => { setZoneX(Number(e.target.value) || 0); setZoneEnabled(true); }} />
              </div>
              <div className="timelapse-field">
                <label>Y</label>
                <input type="number" className="input" min={0} max={engine.height - 1} value={zoneY} onChange={(e) => { setZoneY(Number(e.target.value) || 0); setZoneEnabled(true); }} />
              </div>
              <div className="timelapse-field">
                <label>Largeur (L)</label>
                <input type="number" className="input" min={16} max={engine.width} value={zoneW} onChange={(e) => { setZoneW(Number(e.target.value) || 100); setZoneEnabled(true); }} />
              </div>
              <div className="timelapse-field">
                <label>Hauteur (H)</label>
                <input type="number" className="input" min={16} max={engine.height} value={zoneH} onChange={(e) => { setZoneH(Number(e.target.value) || 100); setZoneEnabled(true); }} />
              </div>

              {isOwner && (
                <>
                  <div className="timelapse-field">
                    <label>Date de début (optionnel)</label>
                    <input type="datetime-local" className="input" value={dateStartStr} onChange={(e) => setDateStartStr(e.target.value)} />
                  </div>
                  <div className="timelapse-field">
                    <label>Date de fin (optionnel)</label>
                    <input type="datetime-local" className="input" value={dateEndStr} onChange={(e) => setDateEndStr(e.target.value)} />
                  </div>
                  <div className="timelapse-field" style={{ alignSelf: 'end' }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => { setDateStartStr(''); setDateEndStr(''); setIndex(0); }}
                    >
                      🧹 Réinitialiser les dates
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Tab 3: Local HD Video & Image Export */}
          {activeTab === 'export' && (
            <div className="timelapse-panel-grid">
              <div className="timelapse-field">
                <label>Format vidéo</label>
                <select className="input" value={exportFormat} onChange={(e) => setExportFormat(e.target.value as ExportFormat)}>
                  <option value="auto_mp4">MP4 (auto, sinon WebM)</option>
                  <option value="webm">WebM (VP9 / VP8)</option>
                </select>
              </div>
              <div className="timelapse-field">
                <label>Résolution</label>
                <select className="input" value={exportRes} onChange={(e) => setExportRes(e.target.value as ExportResolution)}>
                  <option value="720p">720p HD</option>
                  <option value="1080p">1080p Full HD</option>
                  <option value="native">3000×2000 (Natif)</option>
                  <option value="4k">4K UHD</option>
                </select>
              </div>
              <div className="timelapse-field">
                <label>Ratio (sans déformation)</label>
                <select className="input" value={exportRatio} onChange={(e) => setExportRatio(e.target.value as ExportRatio)}>
                  <option value="3:2">3:2 (Format original toile)</option>
                  <option value="16:9">16:9 (YouTube)</option>
                  <option value="9:16">9:16 (TikTok / Shorts / Reels)</option>
                  <option value="1:1">1:1 (Instagram carré)</option>
                </select>
              </div>
              <div className="timelapse-field">
                <label>Images/s (FPS)</label>
                <select className="input" value={exportFps} onChange={(e) => setExportFps(Number(e.target.value) as 24 | 30 | 60)}>
                  <option value={24}>24 FPS</option>
                  <option value={30}>30 FPS</option>
                  <option value={60}>60 FPS</option>
                </select>
              </div>
              <div className="timelapse-field">
                <label>Durée vidéo (sec)</label>
                <input type="number" className="input" min={3} max={180} value={exportDurationSec} onChange={(e) => setExportDurationSec(Math.max(3, Math.min(180, Number(e.target.value) || 15)))} />
              </div>

              <div className="timelapse-field timelapse-field-wide timelapse-toggles">
                {isOwner && (
                  <label className="timelapse-check">
                    <input type="checkbox" checked={exportOverlayDate} onChange={(e) => setExportOverlayDate(e.target.checked)} />
                    <span>Incruster date/heure</span>
                  </label>
                )}
                <label className="timelapse-check">
                  <input type="checkbox" checked={exportOverlayStats} onChange={(e) => setExportOverlayStats(e.target.checked)} />
                  <span>Incruster statistiques</span>
                </label>
                <label className="timelapse-check">
                  <input type="checkbox" checked={exportWatermark} onChange={(e) => setExportWatermark(e.target.checked)} />
                  <span>Filigrane r/place Online</span>
                </label>
              </div>

              <div className="timelapse-field timelapse-field-wide" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {!exporting ? (
                  <button className="btn btn-primary btn-sm" disabled={totalEvents === 0 || loading} onClick={handleExportVideo}>
                    🎬 Générer & Télécharger la vidéo
                  </button>
                ) : (
                  <button className="btn btn-sm" style={{ background: '#dc2626', color: '#fff' }} onClick={() => { exportAbortRef.current = true; }}>
                    ⏹️ Annuler l export ({exportProgress} %)
                  </button>
                )}
                <button className="btn btn-sm" disabled={exporting || loading} onClick={handleExportFramePng}>
                  🖼️ PNG Image actuelle
                </button>
                <button className="btn btn-sm" disabled={exporting || loading} onClick={handleExportFullPng}>
                  🖼️ PNG Toile 3000×2000
                </button>
              </div>

              {exportStatus && (
                <div className="timelapse-info-banner">
                  {exportStatus}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
