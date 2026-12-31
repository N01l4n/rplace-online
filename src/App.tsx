import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PixelCanvasEngine } from './canvas/PixelCanvasEngine';
import { CHUNK_SIZE, decodeChunkRle, type CompressedChunk } from './canvas/ChunkCodec';
import { VoidEngine, type VoidConfig } from './void/VoidEngine';
import { backendService, DEFAULT_SETTINGS, type AdminUserRecord } from './services/supabase';
import { loadTemplatesFromIndexedDb, loadTemplatesFromStorage, measureTemplateProgress, saveTemplatesToStorage } from './templates/TemplateProcessor';
import {
  BOT_STRATEGIES,
  OWNER_BOT_POWERS,
  buildBotStrategyOrder,
  type BotStrategyId,
  type OwnerBotPower,
} from './canvas/BotStrategies';
import { CLASSIC_PALETTE_COUNT, EXTENDED_64_COUNT, PALETTE_COUNT, PALETTE_FAMILIES, PALETTE_HEX, PALETTE_NAMES, PALETTE_RGB } from './utils/palette';
import { AuthModal } from './components/AuthModal';
import { TemplateModal } from './components/TemplateModal';
import { CommunityModal } from './components/CommunityModal';
import { StatsModal } from './components/StatsModal';
import { TimelapseModal } from './components/TimelapseModal';
import { ModerationModal } from './components/ModerationModal';
import { LegalModal } from './components/LegalModal';
import { ChatModal } from './components/ChatModal';
import { TutorialModal } from './components/TutorialModal';
import { PantheonModal } from './components/PantheonModal';
import { UpdateModal, MAJOR_UPDATE_ID } from './components/UpdateModal';
import { PrecisionLoupe } from './components/PrecisionLoupe';
import { AdminPanel } from './admin/AdminPanel';
import { detectDeviceCapabilities } from './utils/deviceCompat';
import { APP_BUILD_VERSION } from './utils/version';
import type {
  AdminDrawTool,
  AuditLogEntry,
  ChatMessage,
  Community,
  GlobalSettings,
  PixelEvent,
  PixelTemplate,
  PlatformEvent,
  ProtectedRegion,
  TemplateDisplayMode,
  UserReport,
  UserSession,
} from './types';

interface SnapshotEntry {
  id: string;
  label: string;
  createdAt: string;
  width: number;
  height: number;
  data: Uint8Array;
}

type ActiveModal = null | 'auth' | 'templates' | 'communities' | 'stats' | 'timelapse' | 'pantheon' | 'chat' | 'report' | 'legal' | 'admin' | 'coords' | 'settings';

const ADMIN_TOOLS: { id: AdminDrawTool; label: string }[] = [
  { id: 'select_pixel', label: 'Sélection' },
  { id: 'pencil', label: 'Crayon' },
  { id: 'brush', label: 'Pinceau' },
  { id: 'eraser', label: 'Gomme' },
  { id: 'line', label: 'Ligne' },
  { id: 'rect', label: 'Rect' },
  { id: 'fill_rect', label: 'Rect plein' },
  { id: 'circle', label: 'Cercle' },
  { id: 'fill_circle', label: 'Cercle plein' },
  { id: 'flood_fill', label: 'Remplir' },
  { id: 'eyedropper', label: 'Pipette' },
  { id: 'rect_select', label: 'Zone' },
];

// Crisp tactile Web Audio pop sound when a pixel is placed
let audioCtx: AudioContext | null = null;
function playPlacePopSound(): void {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(680, now + 0.08);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  } catch {
    // ignore autoplay restriction
  }
}

export const App: React.FC = () => {
  const engineRef = useRef<PixelCanvasEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new PixelCanvasEngine(3000, 2000);
  }
  const engine = engineRef.current;

  const voidRef = useRef<VoidEngine | null>(null);
  if (!voidRef.current) {
    voidRef.current = new VoidEngine();
  }
  const voidEngine = voidRef.current;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  // Instant O(1) full-canvas pixel author + timestamp map (0 extra Firebase quota!)
  const pixelMetaRef = useRef<Map<number, { u: string; t: number }>>(new Map());
  const chunkMetaRef = useRef<Map<string, { u: string; t: number }>>(new Map());
  const deltaPixelsRef = useRef<Map<number, { x: number; y: number; c: number }>>(new Map());
  const livePlacementsTsRef = useRef<number[]>([]);
  const [pixelMetaTick, setPixelMetaTick] = useState(0);

  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [session, setSession] = useState<UserSession | null>(null);
  const [settings, setSettings] = useState<GlobalSettings>(DEFAULT_SETTINGS);
  const [onlineCount, setOnlineCount] = useState(1);

  const [selectedX, setSelectedX] = useState(1500);
  const [selectedY, setSelectedY] = useState(1000);
  const [selectedColor, setSelectedColor] = useState(2); // #FF4500
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteTab, setPaletteTab] = useState<string>('reds');
  const [paletteSearch, setPaletteSearch] = useState<string>('');
  const [paletteExpanded, setPaletteExpanded] = useState<boolean>(false);
  const [hoveredColor, setHoveredColor] = useState<number | null>(null);
  const [favoriteColors, setFavoriteColors] = useState<number[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('rplace_fav_colors_v1') || '[]');
      return Array.isArray(raw) ? raw.filter((n) => typeof n === 'number' && n >= 0 && n < PALETTE_COUNT) : [];
    } catch {
      return [];
    }
  });
  const [recentColors, setRecentColors] = useState<number[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('rplace_recent_colors_v1') || '[27,31,65,2,13,7,4,86]');
      return Array.isArray(raw) ? raw.filter((n) => typeof n === 'number' && n >= 0 && n < PALETTE_COUNT) : [27, 31, 65, 2, 13, 7, 4, 86];
    } catch {
      return [27, 31, 65, 2, 13, 7, 4, 86];
    }
  });
  const pickPaletteColor = useCallback((idx: number) => {
    setSelectedColor(idx);
    setRecentColors((prev) => {
      const next = [idx, ...prev.filter((c) => c !== idx)].slice(0, 12);
      try { localStorage.setItem('rplace_recent_colors_v1', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);
  const toggleFavoriteColor = useCallback((idx: number) => {
    setFavoriteColors((prev) => {
      const next = prev.includes(idx) ? prev.filter((c) => c !== idx) : [idx, ...prev].slice(0, 16);
      try { localStorage.setItem('rplace_fav_colors_v1', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);
  const [cooldown, setCooldown] = useState(0);
  const [zoomLevel, setZoomLevel] = useState(10);

  const [showGrid, setShowGrid] = useState(true);
  const [showMinimap, setShowMinimap] = useState(true);
  const [showProtectedOverlay, setShowProtectedOverlay] = useState(true);
  const [immersionMode, setImmersionMode] = useState(false);
  const zoomUiThrottleRef = useRef<number>(0);

  const [templates, setTemplates] = useState<PixelTemplate[]>(() => loadTemplatesFromStorage());
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(() => {
    const saved = loadTemplatesFromStorage();
    return saved.find((t) => t.visible)?.id ?? saved[0]?.id ?? null;
  });
  const [tplStep, setTplStep] = useState<1 | 10>(1);
  const [tplBarExpanded, setTplBarExpanded] = useState(false);
  const [autoPickTemplateColor, setAutoPickTemplateColor] = useState(true);
  const [protectedRegions, setProtectedRegions] = useState<ProtectedRegion[]>([]);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [events, setEvents] = useState<PlatformEvent[]>([]);
  const [reports, setReports] = useState<UserReport[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminUserRecord[]>([]);
  const [ownerAlertPopup, setOwnerAlertPopup] = useState<string | null>(null);
  const [updateCountdown, setUpdateCountdown] = useState<number | null>(null);
  const pendingVersionRef = useRef<string | null>(null);
  const [showTutorial, setShowTutorial] = useState(false);
  const [pendingNewUserTutorial, setPendingNewUserTutorial] = useState(false);
  const [history, setHistory] = useState<PixelEvent[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotEntry[]>([]);

  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [legalInitialSection, setLegalInitialSection] = useState<string | null>(null);
  const [bootDone, setBootDone] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const updateDismissedMemRef = useRef(false);
  const [toast, setToast] = useState<string | null>(null);

  // Admin inline drawing, quick VOID & Owner template helper bots state
  const [adminToolbarOpen, setAdminToolbarOpen] = useState(false);
  const [voidStripOpen, setVoidStripOpen] = useState(false);
  const [botStripOpen, setBotStripOpen] = useState(false);
  const [botRunning, setBotRunning] = useState(false);
  const [botPower, setBotPower] = useState<OwnerBotPower>(() => {
    try {
      const saved = Number(localStorage.getItem('rplace_owner_bot_power_v1') || '8');
      return (OWNER_BOT_POWERS as readonly number[]).includes(saved) ? (saved as OwnerBotPower) : 8;
    } catch {
      return 8;
    }
  });
  const [botStrategy, setBotStrategy] = useState<BotStrategyId>(() => {
    try {
      const saved = localStorage.getItem('rplace_owner_bot_strategy_v1') || 'random';
      return BOT_STRATEGIES.some((s) => s.id === saved) ? (saved as BotStrategyId) : 'random';
    } catch {
      return 'random';
    }
  });
  const [botGuardMode, setBotGuardMode] = useState<boolean>(() => {
    try { return localStorage.getItem('rplace_owner_bot_guard_v1') === '1'; } catch { return false; }
  });
  const [botPlacedCount, setBotPlacedCount] = useState<number>(0);
  const [botConfirmedCount, setBotConfirmedCount] = useState<number>(0);
  const [botLiveRate, setBotLiveRate] = useState<number>(0);
  const botOrderCacheRef = useRef<{ key: string; order: Int32Array }>({ key: '', order: new Int32Array(0) });
  const templatesHydratedRef = useRef(false);

  useEffect(() => {
    try { localStorage.setItem('rplace_owner_bot_power_v1', String(botPower)); } catch { /* ignore */ }
  }, [botPower]);
  useEffect(() => {
    try { localStorage.setItem('rplace_owner_bot_strategy_v1', botStrategy); } catch { /* ignore */ }
  }, [botStrategy]);
  useEffect(() => {
    try { localStorage.setItem('rplace_owner_bot_guard_v1', botGuardMode ? '1' : '0'); } catch { /* ignore */ }
  }, [botGuardMode]);

  // Hydrate large templates (600x400 .. 3000x2000) from IndexedDB on startup so F5 never loses them!
  useEffect(() => {
    let alive = true;
    loadTemplatesFromIndexedDb().then((idbList) => {
      if (!alive) return;
      templatesHydratedRef.current = true;
      if (idbList && idbList.length > 0) {
        setTemplates((prev) => (idbList.length >= prev.length ? idbList : prev));
        setActiveTemplateId((cur) => cur ?? idbList[idbList.length - 1]?.id ?? null);
      }
    });
    return () => { alive = false; };
  }, []);

  // v40: Continuous & Smart Template Pencil (strictly server-authorized 0s cooldown or Owner), Loupe, Eco Mode & Retractable Tools
  const [pencilMode, setPencilMode] = useState<'off' | 'classic' | 'smart_template'>('off');
  const [toolsCollapsed, setToolsCollapsed] = useState<boolean>(false);
  const [ecoMode, setEcoMode] = useState<boolean>(() => {
    try { return localStorage.getItem('rplace_eco_mode') === '1'; } catch { return false; }
  });
  const [perfProfile, setPerfProfile] = useState<'auto' | 'performance' | 'balanced' | 'eco' | 'ultra_light'>(() => {
    try {
      const saved = localStorage.getItem('rplace_perf_profile_v1');
      if (saved === 'auto' || saved === 'performance' || saved === 'balanced' || saved === 'eco' || saved === 'ultra_light') return saved;
      if (localStorage.getItem('rplace_eco_mode') === '1') return 'eco';
    } catch {
      // ignore
    }
    return detectDeviceCapabilities().recommendedPerfMode;
  });
  const [autoSlowDetected, setAutoSlowDetected] = useState(false);
  const frameTimeSamplesRef = useRef<number[]>([]);
  const minimapLastDrawRef = useRef<number>(0);
  const strokeUiThrottleRef = useRef<number>(0);
  const optimisticPendingRef = useRef<Map<number, number>>(new Map());
  const effectiveUltraLight = perfProfile === 'ultra_light' || (perfProfile === 'auto' && autoSlowDetected);

  useEffect(() => {
    try { localStorage.setItem('rplace_perf_profile_v1', perfProfile); } catch { /* ignore */ }
    const isMobileLike = typeof window !== 'undefined' && window.innerWidth <= 900;
    const isUltra = perfProfile === 'ultra_light' || (perfProfile === 'auto' && autoSlowDetected);
    engine.ultraLightMode = isUltra;
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-perf', isUltra ? 'ultra_light' : perfProfile);
    }
    if (perfProfile === 'eco' || isUltra) {
      setEcoMode(true);
    } else if (perfProfile === 'performance' || perfProfile === 'balanced') {
      setEcoMode(false);
    } else {
      setEcoMode(isMobileLike && templates.some((t) => t.visible && t.width * t.height > 120_000));
    }
  }, [perfProfile, autoSlowDetected, templates, engine]);
  const [loupeEnabled, setLoupeEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('rplace_loupe_enabled');
      if (saved !== null) return saved === '1';
    } catch { /* ignore */ }
    return typeof window !== 'undefined' && window.innerWidth <= 900;
  });
  const [loupePos, setLoupePos] = useState<{ x: number; y: number; clientX: number; clientY: number } | null>(null);
  const pencilLastCellRef = useRef<{ x: number; y: number } | null>(null);
  const pencilSuspendedRef = useRef<boolean>(false);
  const ownerStrokeBufferRef = useRef<Map<number, { x: number; y: number; color: number }>>(new Map());
  const ownerStrokeTimerRef = useRef<number | null>(null);
  const playerStrokeQueueRef = useRef<Array<{ x: number; y: number; color: number }>>([]);
  const playerStrokeQueueSetRef = useRef<Set<number>>(new Set());
  const playerStrokeRunningRef = useRef<boolean>(false);
  const canvasRectRef = useRef<DOMRect | null>(null);
  const isStrokingRef = useRef<boolean>(false);
  const strokeLastSmartColorRef = useRef<number>(-1);
  const strokeDirtyUiRef = useRef<boolean>(false);
  const [pencilQueueCount, setPencilQueueCount] = useState<number>(0);
  const sessionRef = useRef<UserSession | null>(null);
  sessionRef.current = session;
  const botMissingSetRef = useRef<Set<number>>(new Set());
  const botMissingTplKeyRef = useRef<string>('');
  const [quickVoidMode, setQuickVoidMode] = useState<'organic' | 'tentacles' | 'circular' | 'waves' | 'irregular' | 'random' | 'multi'>('organic');
  const [quickVoidSize, setQuickVoidSize] = useState(2500);
  const [quickVoidColor, setQuickVoidColor] = useState(27); // Black
  const [voidStatusTick, setVoidStatusTick] = useState(0);
  const [adminTool, setAdminTool] = useState<AdminDrawTool>('select_pixel');
  const [brushSize, setBrushSize] = useState(3);
  const [shapeStart, setShapeStart] = useState<{ x: number; y: number } | null>(null);
  const [clipboard, setClipboard] = useState<{ width: number; height: number; data: Uint8Array } | null>(null);
  const [selectionBox, setSelectionBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [selectCornerA, setSelectCornerA] = useState<{ x: number; y: number } | null>(null);

  // Coord search dialog inputs
  const [jumpX, setJumpX] = useState(1500);
  const [jumpY, setJumpY] = useState(1000);

  // Separate Mouse pointer state and Native Touch state (prevents iOS Safari ghost-pointer pinch-zoom bug!)
  const touchStateRef = useRef({
    mode: 'none' as 'none' | 'pan' | 'pinch',
    moved: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    pinchDist: 0,
  });
  const dragRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
  });
  const needsRenderRef = useRef(true);
  const requestRender = useCallback(() => {
    needsRenderRef.current = true;
  }, []);

  const isPrivileged = session?.role === 'owner';
  // Strictly requires server-configured 0s cooldown (NEVER triggered when a 60s countdown merely reaches 0!)
  const canUseContinuousPencil = Boolean(
    session &&
    !session.isBanned &&
    !session.placementDisabled &&
    (isPrivileged || session.customCooldownSeconds === 0)
  );

  useEffect(() => {
    engine.ecoMode = ecoMode;
    try { localStorage.setItem('rplace_eco_mode', ecoMode ? '1' : '0'); } catch { /* ignore */ }
  }, [ecoMode, engine]);

  useEffect(() => {
    try { localStorage.setItem('rplace_loupe_enabled', loupeEnabled ? '1' : '0'); } catch { /* ignore */ }
  }, [loupeEnabled]);

  const clearPlayerStrokeQueue = useCallback(() => {
    playerStrokeQueueRef.current = [];
    playerStrokeQueueSetRef.current.clear();
    if (optimisticPendingRef.current.size > 0) {
      for (const [idx, prevCol] of optimisticPendingRef.current.entries()) {
        engine.setPixelRaw(idx % engine.width, Math.floor(idx / engine.width), prevCol);
      }
      optimisticPendingRef.current.clear();
      engine.flush();
      requestRender();
    }
    setPencilQueueCount(0);
  }, [engine, requestRender]);

  useEffect(() => {
    if (!canUseContinuousPencil) {
      setPencilMode('off');
      clearPlayerStrokeQueue();
      setLoupePos(null);
    }
  }, [canUseContinuousPencil, clearPlayerStrokeQueue]);

  // Immediately clear any queued stroke pixels & dedup set when pencil is disabled or active template changes
  useEffect(() => {
    if (pencilMode === 'off') {
      clearPlayerStrokeQueue();
      setLoupePos(null);
    }
  }, [pencilMode, clearPlayerStrokeQueue]);

  useEffect(() => {
    if (pencilMode === 'smart_template') {
      clearPlayerStrokeQueue();
    }
  }, [activeTemplateId, pencilMode, clearPlayerStrokeQueue]);

  const showToast = useCallback((msg: string) => {
    setToast((prev) => (prev === msg ? prev : msg));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const duration = Math.min(6000, Math.max(2600, toast.length * 55));
    const id = window.setTimeout(() => setToast(null), duration);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const addAuditLog = useCallback(
    (action: string, details: string) => {
      if (!session) return;
      const entry: AuditLogEntry = {
        id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        actor: session.username,
        role: session.role,
        action,
        details,
        createdAt: new Date().toISOString(),
      };
      setAuditLogs((prev) => [...prev.slice(-199), entry]);
      backendService.saveAuditLog(entry);
    },
    [session]
  );

  // Render canvas + minimap
  const renderFrame = useCallback(() => {
    const cvs = canvasRef.current;
    if (!cvs) return;
    const ctx = cvs.getContext('2d');
    if (!ctx) return;

    // Cap DPR dynamically (1.0 in Ultra Light, 1.5 on mobile/balanced, up to 2.0 on desktop)
    const maxDpr = effectiveUltraLight ? 1 : window.innerWidth <= 720 || perfProfile === 'balanced' ? 1.5 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const w = cvs.clientWidth;
    const h = cvs.clientHeight;
    if (w <= 0 || h <= 0) return;
    if (cvs.width !== Math.floor(w * dpr) || cvs.height !== Math.floor(h * dpr)) {
      cvs.width = Math.floor(w * dpr);
      cvs.height = Math.floor(h * dpr);
    }

    const tFrameStart = performance.now();
    ctx.save();
    ctx.scale(dpr, dpr);
    engine.selectedX = selectedX;
    engine.selectedY = selectedY;
    engine.showGrid = showGrid;
    // Protected regions overlay is visible ONLY to the Owner (never shown to regular players)
    engine.showProtected = Boolean(isPrivileged && showProtectedOverlay);
    engine.darkMode = theme === 'dark';
    engine.renderViewport(ctx, w, h, templates, protectedRegions, paletteOpen ? selectedColor : null);
    ctx.restore();

    // Adaptive Auto performance monitor (with hysteresis: steps down only after 16 sustained slow frames)
    if (perfProfile === 'auto') {
      const frameMs = performance.now() - tFrameStart;
      const samples = frameTimeSamplesRef.current;
      samples.push(frameMs);
      if (samples.length > 16) samples.shift();
      if (samples.length === 16) {
        const avg = samples.reduce((a, b) => a + b, 0) / 16;
        if (!autoSlowDetected && avg > 36) setAutoSlowDetected(true);
        else if (autoSlowDetected && avg < 14) setAutoSlowDetected(false);
      }
    }

    // Throttle expensive 3000x2000 -> 180x120 minimap downscale so modest mobile GPUs stay at 50-60 FPS!
    const nowMinimap = performance.now();
    const minimapInterval = effectiveUltraLight ? 1500 : ecoMode ? 750 : 250;
    if (showMinimap && minimapRef.current && engine.offscreen && nowMinimap - minimapLastDrawRef.current >= minimapInterval) {
      minimapLastDrawRef.current = nowMinimap;
      const mctx = minimapRef.current.getContext('2d');
      if (mctx) {
        if (minimapRef.current.width !== 180) minimapRef.current.width = 180;
        if (minimapRef.current.height !== 120) minimapRef.current.height = 120;
        mctx.imageSmoothingEnabled = false;
        mctx.drawImage(engine.offscreen, 0, 0, 180, 120);
        // Viewport indicator box
        const topLeft = engine.screenToCanvas(0, 0, w, h);
        const botRight = engine.screenToCanvas(w, h, w, h);
        mctx.strokeStyle = '#FF4500';
        mctx.lineWidth = 1.5;
        mctx.strokeRect(
          (topLeft.x / engine.width) * 180,
          (topLeft.y / engine.height) * 120,
          Math.max(4, ((botRight.x - topLeft.x) / engine.width) * 180),
          Math.max(4, ((botRight.y - topLeft.y) / engine.height) * 120)
        );
      }
    }
  }, [engine, selectedX, selectedY, selectedColor, paletteOpen, theme, isPrivileged, showGrid, templates, protectedRegions, showProtectedOverlay, showMinimap, effectiveUltraLight, perfProfile, ecoMode, autoSlowDetected]);

  // Ensure minimap paints immediately whenever toggled visible
  useEffect(() => {
    if (showMinimap) {
      minimapLastDrawRef.current = 0;
      needsRenderRef.current = true;
    }
  }, [showMinimap]);

  // Initial load: URL hash coords, /admin route, session, initial data, realtime
  useEffect(() => {
    const parseHash = () => {
      const h = window.location.hash;
      if (h === '#/admin' || window.location.pathname.endsWith('/admin')) {
        setActiveModal('admin');
        return;
      }
      const params = new URLSearchParams(h.replace(/^#/, ''));
      const rawX = params.get('x');
      const rawY = params.get('y');
      const rawZ = params.get('z');
      if (rawX !== null && rawX !== '') {
        const hx = Number(rawX);
        if (!Number.isNaN(hx) && hx >= 0 && hx < engine.width) {
          engine.camX = hx;
          setSelectedX(Math.floor(hx));
        }
      }
      if (rawY !== null && rawY !== '') {
        const hy = Number(rawY);
        if (!Number.isNaN(hy) && hy >= 0 && hy < engine.height) {
          engine.camY = hy;
          setSelectedY(Math.floor(hy));
        }
      }
      if (rawZ !== null && rawZ !== '') {
        const hz = Number(rawZ);
        if (!Number.isNaN(hz) && hz >= 0.25 && hz <= 64) {
          engine.zoom = hz;
          setZoomLevel(hz);
        }
      }
    };
    parseHash();

    let unsubPixels = () => {};
    let unsubPresence = () => {};
    let unsubRealtime = () => {};

    const applyChunks = (chunks: Record<string, CompressedChunk>) => {
      for (const [ck, ch] of Object.entries(chunks)) {
        const [cxs, cys] = ck.split('_');
        const cx = Number(cxs);
        const cy = Number(cys);
        if (Number.isNaN(cx) || Number.isNaN(cy)) continue;
        const decoded = decodeChunkRle(ch.d);
        const x0 = cx * CHUNK_SIZE;
        const y0 = cy * CHUNK_SIZE;
        for (let dy = 0; dy < CHUNK_SIZE; dy++) {
          const gy = y0 + dy;
          if (gy < 0 || gy >= engine.height) continue;
          const row = dy * CHUNK_SIZE;
          for (let dx = 0; dx < CHUNK_SIZE; dx++) {
            const gx = x0 + dx;
            if (gx < 0 || gx >= engine.width) continue;
            const c = decoded[row + dx];
            if (c !== 31) engine.setPixelRaw(gx, gy, c);
          }
        }
        chunkMetaRef.current.set(ck, { u: ch.u || '⚡ OVERLORD', t: ch.t || Date.now() });
      }
      // Always re-apply live delta /pixels layer on top so player edits win regardless of load order
      for (const dp of deltaPixelsRef.current.values()) {
        engine.setPixelRaw(dp.x, dp.y, dp.c);
      }
      setPixelMetaTick((v) => v + 1);
      engine.flush();
      requestRender();
    };

    (async () => {
      const [sess, init] = await Promise.all([
        backendService.getSession(),
        backendService.fetchInitialData(),
      ]);
      setSession(sess);
      setSettings(init.settings);
      setProtectedRegions(init.protectedRegions);
      setCommunities(init.communities);
      setEvents(init.events);
      setReports(init.reports);
      setHistory(init.history);

      if (init.chunks && Object.keys(init.chunks).length > 0) {
        applyChunks(init.chunks);
      }
      for (const px of init.pixels) {
        engine.setPixelRaw(px.x, px.y, px.c);
        const idx = px.y * engine.width + px.x;
        deltaPixelsRef.current.set(idx, { x: px.x, y: px.y, c: px.c });
        pixelMetaRef.current.set(idx, { u: px.u || 'Joueur', t: px.t || Date.now() });
      }
      if (init.pixels.length > 0) setPixelMetaTick((v) => v + 1);
      engine.flush();
      requestRender();
      const initialCd = typeof sess?.customCooldownSeconds === 'number'
        ? sess.customCooldownSeconds
        : init.settings.cooldownSeconds;
      setCooldown(backendService.getLocalCooldownRemaining(initialCd));
      setBootDone(true);
    })();

    const unsubChunks = backendService.onChunksUpdate(applyChunks);
    unsubPixels = backendService.onPixelUpdate((ev) => {
      engine.setPixelRaw(ev.x, ev.y, ev.newColor);
      const idx = ev.y * engine.width + ev.x;
      deltaPixelsRef.current.set(idx, { x: ev.x, y: ev.y, c: ev.newColor });
      pixelMetaRef.current.set(idx, {
        u: ev.username || 'Joueur',
        t: new Date(ev.createdAt).getTime() || Date.now(),
      });
      setPixelMetaTick((v) => v + 1);
      engine.flush();
      requestRender();
      if (!ev.isAdminAction) {
        engine.triggerPlacementBurst(ev.x, ev.y, ev.newColor);
        const nowLive = Date.now();
        livePlacementsTsRef.current.push(nowLive);
        if (livePlacementsTsRef.current.length > 400) {
          livePlacementsTsRef.current = livePlacementsTsRef.current.filter((ts) => nowLive - ts <= 60_000);
        }
        setHistory((prev) => [...prev.slice(-4999), ev]);
      }
    });
    const unsubBatch = backendService.onPixelBatchLoad((batch) => {
      for (const px of batch) {
        engine.setPixelRaw(px.x, px.y, px.c);
        const idx = px.y * engine.width + px.x;
        deltaPixelsRef.current.set(idx, { x: px.x, y: px.y, c: px.c });
        pixelMetaRef.current.set(idx, { u: px.u || 'Joueur', t: px.t || Date.now() });
      }
      setPixelMetaTick((v) => v + 1);
      engine.flush();
      requestRender();
    });
    unsubPresence = backendService.onPresenceChange(setOnlineCount);
    const unsubSettings = backendService.onSettingsUpdate(setSettings);
    const unsubProtected = backendService.onProtectedUpdate(setProtectedRegions);
    const unsubEvents = backendService.onEventsUpdate(setEvents);
    const unsubChat = backendService.onChatUpdate(setChatMessages);
    const unsubAlert = backendService.onOwnerAlert((msg, loggedOut) => {
      if (loggedOut) {
        setSession(null);
        setAdminToolbarOpen(false);
        setPaletteOpen(false);
      }
      setOwnerAlertPopup(msg);
    });
    const unsubUserCd = backendService.onUserCooldownChange((customSec) => {
      setSession((prev) => (prev ? { ...prev, customCooldownSeconds: customSec } : prev));
      const nextCd = typeof customSec === 'number' ? customSec : settings.cooldownSeconds;
      setCooldown(backendService.getLocalCooldownRemaining(nextCd));
    });
    const unsubUserBot = backendService.onUserBotAccessChange((enabled) => {
      setSession((prev) => (prev ? { ...prev, botAccess: enabled } : prev));
      if (!enabled) setBotRunning(false);
    });
    unsubRealtime = backendService.connectRealtime();

    return () => {
      unsubUserBot();
      unsubChunks();
      unsubPixels();
      unsubBatch();
      unsubPresence();
      unsubSettings();
      unsubProtected();
      unsubEvents();
      unsubChat();
      unsubAlert();
      unsubUserCd();
      unsubRealtime();
    };
  }, [engine]);

  // Cooldown 1s ticker + exact wall-clock resync when tab resumes from background
  useEffect(() => {
    const id = window.setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    const onVis = () => {
      if (document.hidden) return;
      const liveSess = sessionRef.current;
      if (!liveSess || liveSess.role === 'owner') return;
      const effCd = typeof liveSess.customCooldownSeconds === 'number' ? liveSess.customCooldownSeconds : settings.cooldownSeconds;
      setCooldown(backendService.getLocalCooldownRemaining(effCd));
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [settings.cooldownSeconds]);

  // Debounced template persistence (prevents main-thread stalls during arrow moves/opacity drags!) + immediate flush on pagehide
  const latestTemplatesRef = useRef(templates);
  latestTemplatesRef.current = templates;
  useEffect(() => {
    engine.pruneTemplateCache(new Set(templates.map((t) => t.id)));
    const timer = window.setTimeout(() => {
      saveTemplatesToStorage(latestTemplatesRef.current);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [templates, engine]);

  useEffect(() => {
    const onHide = () => saveTemplatesToStorage(latestTemplatesRef.current);
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, []);

  // Open Chat SSE ONLY when Chat modal is open (doubles concurrent player capacity on Spark Free Tier!)
  useEffect(() => {
    if (activeModal !== 'chat') return;
    return backendService.connectChatRealtime();
  }, [activeModal]);

  // Lazy-load /history.json ONLY when user opens Stats, Timelapse, Pantheon, or Admin (saves bandwidth on every load!)
  useEffect(() => {
    if (activeModal !== 'stats' && activeModal !== 'timelapse' && activeModal !== 'pantheon' && activeModal !== 'admin') return;
    backendService.fetchHistoryOnDemand().then((hist) => {
      if (hist.length > 0) setHistory(hist);
    }).catch(() => {});
  }, [activeModal]);

  // Trigger a redraw whenever visual state changes
  useEffect(() => {
    needsRenderRef.current = true;
  }, [selectedX, selectedY, selectedColor, paletteOpen, showGrid, showMinimap, showProtectedOverlay, templates, protectedRegions, theme, zoomLevel]);

  const forceHardReload = useCallback((nextVer?: string | null) => {
    try {
      const url = new URL(window.location.href);
      const tag = nextVer && nextVer !== url.searchParams.get('v') ? nextVer : `${nextVer || 'upd'}_${Date.now()}`;
      url.searchParams.set('v', tag);
      window.location.replace(url.toString());
    } catch {
      window.location.reload();
    }
  }, []);

  // Zero-Firebase-cost auto-update detector: polls tiny GitHub Pages ./version.json every 45s & on tab focus.
  // v46.4: only reacts to STRICTLY NEWER builds; minor builds of the same major (e.g. v46_4 -> v46_5) apply
  // silently (discreet reload when the tab goes to background), majors keep the visible 3s countdown.
  useEffect(() => {
    let active = true;
    let silentPending: string | null = null;
    const parseVer = (v: string): [number, number, number] | null => {
      const m = /^(\d{8})v(\d+)(?:_(\d+))?$/.exec(v);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null;
    };
    const cmpVer = (a: [number, number, number], b: [number, number, number]) =>
      a[0] !== b[0] ? a[0] - b[0] : a[1] !== b[1] ? a[1] - b[1] : a[2] - b[2];
    const localVer = parseVer(APP_BUILD_VERSION);
    const checkVersion = async () => {
      if (!active || document.hidden || pendingVersionRef.current) return;
      try {
        const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { version?: string };
        if (!data.version || data.version === APP_BUILD_VERSION) return;
        const remoteVer = parseVer(data.version);
        if (localVer && remoteVer && cmpVer(remoteVer, localVer) <= 0) return; // never "downgrade" or loop
        // Loop-breaker guard: never auto-reload more than once per target version within 2 minutes
        try {
          const guardKey = `rplace_upd_tried_${data.version}`;
          const lastTried = Number(sessionStorage.getItem(guardKey) || '0');
          if (lastTried > 0 && Date.now() - lastTried < 120_000) return;
        } catch {
          // ignore private storage errors
        }
        const isMinor = Boolean(localVer && remoteVer && remoteVer[1] === localVer[1]);
        if (isMinor) {
          silentPending = data.version;
          return;
        }
        try { sessionStorage.setItem(`rplace_upd_tried_${data.version}`, String(Date.now())); } catch { /* ignore */ }
        pendingVersionRef.current = data.version;
        setUpdateCountdown(3);
      } catch {
        // ignore transient offline
      }
    };
    const initTimer = window.setTimeout(checkVersion, 4000);
    const pollId = window.setInterval(checkVersion, 45_000);
    const onVis = () => {
      if (document.hidden) {
        if (silentPending && !isStrokingRef.current) {
          try { sessionStorage.setItem(`rplace_upd_tried_${silentPending}`, String(Date.now())); } catch { /* ignore */ }
          forceHardReload(silentPending);
        }
        return;
      }
      checkVersion();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      active = false;
      window.clearTimeout(initTimer);
      window.clearInterval(pollId);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [forceHardReload]);

  // Reliable independent 3 -> 2 -> 1 -> 0 auto-reload countdown (never cancelled by re-renders)
  useEffect(() => {
    if (updateCountdown === null) return;
    if (updateCountdown <= 0) {
      forceHardReload(pendingVersionRef.current);
      return;
    }
    const id = window.setTimeout(() => {
      setUpdateCountdown((prev) => (prev === null ? null : prev - 1));
    }, 1000);
    return () => window.clearTimeout(id);
  }, [updateCountdown, forceHardReload]);

  // Trigger a redraw on window resize / mobile orientation change
  useEffect(() => {
    const onResize = () => { needsRenderRef.current = true; };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Smart on-demand FPS loop (0% idle CPU; Eco Mode caps to 24 FPS to reduce iPhone heating & battery drain)
  useEffect(() => {
    let rafId = 0;
    let last = performance.now();
    let lastDrawMs = 0;
    const loop = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      let shouldDraw = needsRenderRef.current || engine.placementEffects.length > 0;
      if (voidEngine.running && !voidEngine.paused) {
        const voidChanges = voidEngine.tick(dt, engine, protectedRegions);
        if (voidChanges.length > 0 && session) {
          backendService.adminBatchPixels(
            voidChanges.map((c) => ({ x: c.x, y: c.y, color: c.newColor })),
            session.username,
            engine.pixels,
            engine.width,
            engine.height
          ).catch(() => {});
          setVoidStatusTick((v) => v + 1);
        }
        shouldDraw = true;
      }
      const minFrameGap = ecoMode ? 42 : 0; // 24 FPS cap in Eco Mode
      if (shouldDraw && now - lastDrawMs >= minFrameGap) {
        needsRenderRef.current = false;
        lastDrawMs = now;
        renderFrame();
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [renderFrame, voidEngine, protectedRegions, engine, session, ecoMode]);

  // Ref for latest place action so Spacebar shortcut always uses fresh state
  const placeActionRef = useRef<() => void>(() => {});

  // Keyboard navigation + Spacebar / Enter placement
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (activeModal) {
        if (e.key === 'Escape') setActiveModal(null);
        return;
      }
      const step = Math.max(1, Math.round(40 / engine.zoom));
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W' || e.key === 'z' || e.key === 'Z') {
        engine.camY -= step; engine.clampCamera(); requestRender();
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        engine.camY += step; engine.clampCamera(); requestRender();
      } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A' || e.key === 'q' || e.key === 'Q') {
        engine.camX -= step; engine.clampCamera(); requestRender();
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        engine.camX += step; engine.clampCamera(); requestRender();
      } else if (e.key === ' ' || e.code === 'Space' || e.key === 'Enter') {
        e.preventDefault();
        placeActionRef.current();
      } else if (e.key === '+' || e.key === '=') {
        engine.zoomAt(window.innerWidth / 2, window.innerHeight / 2, window.innerWidth, window.innerHeight, 1.25);
        setZoomLevel(engine.zoom);
        requestRender();
      } else if (e.key === '-') {
        engine.zoomAt(window.innerWidth / 2, window.innerHeight / 2, window.innerWidth, window.innerHeight, 0.8);
        setZoomLevel(engine.zoom);
        requestRender();
      } else if (e.key === 'g' || e.key === 'G') {
        setShowGrid((g) => !g);
      } else if (e.key === 'i' || e.key === 'I') {
        setImmersionMode((m) => !m);
      } else if (e.key === 'Escape') {
        if (ownerAlertPopup) {
          setOwnerAlertPopup(null);
          backendService.acknowledgeOwnerAlert();
        } else if (immersionMode) {
          setImmersionMode(false);
        } else {
          setPaletteOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeModal, engine, immersionMode, ownerAlertPopup]);

  // Parse deep-link #legal=sec-XX on load
  useEffect(() => {
    const hash = window.location.hash || '';
    const m = hash.match(/legal=(sec-[0-9]{2})/);
    if (m) {
      setLegalInitialSection(m[1]);
      setActiveModal('legal');
    }
  }, []);

  // Safe Major Update v38 seen-state helpers (localStorage + sessionStorage + memory + account sync)
  const hasSeenMajorUpdate = useCallback((sess: UserSession | null): boolean => {
    if (updateDismissedMemRef.current) return true;
    if (sess?.seenUpdateVersion === MAJOR_UPDATE_ID) return true;
    const key = sess ? `rplace_seen_update_${MAJOR_UPDATE_ID}_${sess.id}` : `rplace_seen_update_${MAJOR_UPDATE_ID}_anon`;
    try {
      if (localStorage.getItem(key) === '1') return true;
    } catch {
      // Storage blocked (private mode / strict browser)
    }
    try {
      if (sessionStorage.getItem(key) === '1') return true;
    } catch {
      // ignore
    }
    return false;
  }, []);

  const dismissUpdateModal = useCallback(() => {
    updateDismissedMemRef.current = true;
    setShowUpdateModal(false);
    const key = session ? `rplace_seen_update_${MAJOR_UPDATE_ID}_${session.id}` : `rplace_seen_update_${MAJOR_UPDATE_ID}_anon`;
    try {
      localStorage.setItem(key, '1');
    } catch {
      // ignore
    }
    try {
      sessionStorage.setItem(key, '1');
    } catch {
      // ignore
    }
    if (session) {
      setSession((prev) => (prev ? { ...prev, seenUpdateVersion: MAJOR_UPDATE_ID } : prev));
      backendService.markUpdateSeen(MAJOR_UPDATE_ID).catch(() => {});
    }
  }, [session]);

  // Auto-open Major Update v38 Panel once on first visit without interrupting other modals/tutorial/alerts
  useEffect(() => {
    if (!bootDone) return;
    if (showUpdateModal) return;
    if (activeModal || showTutorial || pendingNewUserTutorial || ownerAlertPopup) return;
    if (hasSeenMajorUpdate(session)) return;
    const timer = window.setTimeout(() => {
      setShowUpdateModal(true);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [bootDone, showUpdateModal, activeModal, showTutorial, pendingNewUserTutorial, ownerAlertPopup, session, hasSeenMajorUpdate]);

  const [eventClockTick, setEventClockTick] = useState(0);
  useEffect(() => {
    if (!events.some((e) => e.active)) return;
    const id = window.setInterval(() => {
      if (!document.hidden) setEventClockTick((t) => t + 1);
    }, 15_000);
    return () => window.clearInterval(id);
  }, [events]);

  const activeEvent = useMemo(() => {
    void eventClockTick;
    const now = Date.now();
    return (
      events.find((e) => {
        if (!e.active) return false;
        if (e.endsAt) {
          const endMs = new Date(e.endsAt).getTime();
          if (!Number.isNaN(endMs) && endMs <= now) return false;
        }
        return true;
      }) ?? null
    );
  }, [events, eventClockTick]);
  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === activeTemplateId && t.visible) ?? templates.find((t) => t.visible) ?? null,
    [templates, activeTemplateId]
  );

  const canUseBots = Boolean(isPrivileged || session?.botAccess);

  // Stop template helper bots automatically if template disappears, access is revoked or user signs out
  useEffect(() => {
    if (!canUseBots || !activeTemplate || !session) {
      setBotRunning(false);
    }
  }, [canUseBots, activeTemplate, session]);

  // Throttled template progress ticker (prevents 240K-6M pixel scans on every single drawn pixel!)
  const [progressTick, setProgressTick] = useState(0);
  useEffect(() => {
    const id = window.setTimeout(() => setProgressTick((v) => v + 1), 320);
    return () => window.clearTimeout(id);
  }, [pixelMetaTick, activeTemplate?.x, activeTemplate?.y, activeTemplate?.id]);

  // Keep incremental missing-pixel set for activeTemplate (never reports false 100% if corrupted or empty!)
  const activeTemplateProgress = useMemo(() => {
    void progressTick;
    if (!activeTemplate) return { total: 0, matched: 0, remaining: 0, pct: 0, outOfBounds: 0, corrupted: false };
    const p = measureTemplateProgress(activeTemplate, engine);
    if (p.corrupted || p.total === 0) {
      return { total: 0, matched: 0, remaining: 0, pct: 0, outOfBounds: p.outOfBounds, corrupted: p.corrupted };
    }
    const remaining = Math.max(0, p.total - p.matched);
    const pct = Math.min(100, Math.floor((p.matched / p.total) * 100));
    return { total: p.total, matched: p.matched, remaining, pct, outOfBounds: p.outOfBounds, corrupted: false };
  }, [activeTemplate, engine, progressTick]);

  const rebuildBotMissingSet = useCallback((tpl: PixelTemplate) => {
    const set = new Set<number>();
    if (!tpl.pixels || tpl.pixels.length < tpl.width * tpl.height) {
      botMissingSetRef.current = set;
      return;
    }
    for (let ty = 0; ty < tpl.height; ty++) {
      const gy = tpl.y + ty;
      if (gy < 0 || gy >= engine.height) continue;
      const row = ty * tpl.width;
      for (let tx = 0; tx < tpl.width; tx++) {
        const gx = tpl.x + tx;
        if (gx < 0 || gx >= engine.width) continue;
        const c = tpl.pixels[row + tx];
        if (c < 0 || c >= PALETTE_HEX.length) continue;
        if (engine.getPixel(gx, gy) !== c) {
          set.add(row + tx);
        }
      }
    }
    botMissingSetRef.current = set;
    botMissingTplKeyRef.current = `${tpl.id}_${tpl.x}_${tpl.y}_${tpl.width}_${tpl.height}_${tpl.pixels.length}`;
  }, [engine]);

  // Rebuild missing-pixel set when activeTemplate changes (avoid O(N) full scan on every single bot tick!)
  useEffect(() => {
    if (!activeTemplate) {
      botMissingSetRef.current.clear();
      botMissingTplKeyRef.current = '';
      return;
    }
    rebuildBotMissingSet(activeTemplate);
  }, [activeTemplate, rebuildBotMissingSet]);

  // Template Helper Bots (v42: supports all 64 colors 0..63, mandatory final verification before 100%, auto-recovery!)
  useEffect(() => {
    if (!canUseBots || !botRunning || !activeTemplate || !session) return;
    const tpl = activeTemplate;
    const tplKey = `${tpl.id}_${tpl.x}_${tpl.y}_${tpl.width}_${tpl.height}_${tpl.pixels.length}`;
    if (botMissingTplKeyRef.current !== tplKey || botMissingSetRef.current.size === 0) {
      rebuildBotMissingSet(tpl);
    }
    let cancelled = false;
    let inFlight = false;
    let playerNextEligibleAt = 0;
    let consecutiveVerifyRetries = 0;
    let lastTickAt = performance.now();

    // Precompute deterministic traversal order once per (template, strategy) -> < 0.5 ms per tick even at 1,000 px/s
    const orderKey = `${tpl.id}_${tpl.width}_${tpl.height}_${botStrategy}_${tpl.pixels.length}`;
    if (isPrivileged && botOrderCacheRef.current.key !== orderKey) {
      botOrderCacheRef.current = {
        key: orderKey,
        order: buildBotStrategyOrder(tpl, botStrategy),
      };
    }

    const tick = async () => {
      if (cancelled || document.hidden || inFlight) return;
      // Prune any already-matched entries from incremental set in O(remaining)
      for (const localIdx of botMissingSetRef.current) {
        const tx = localIdx % tpl.width;
        const ty = Math.floor(localIdx / tpl.width);
        const gx = tpl.x + tx;
        const gy = tpl.y + ty;
        const c = tpl.pixels[localIdx];
        if (c < 0 || c >= PALETTE_HEX.length || gx < 0 || gy < 0 || gx >= engine.width || gy >= engine.height || engine.getPixel(gx, gy) === c) {
          botMissingSetRef.current.delete(localIdx);
        }
      }

      if (botMissingSetRef.current.size === 0) {
        // Mandatory full canvas verification BEFORE ever declaring 100% completion!
        const finalCheck = measureTemplateProgress(tpl, engine);
        if (finalCheck.corrupted || finalCheck.total === 0) {
          setBotRunning(false);
          setBotLiveRate(0);
          showToast('⚠️ Données du template incomplètes ou hors toile. Réimportez ou repositionnez le template.');
          return;
        }
        const realRemaining = Math.max(0, finalCheck.total - finalCheck.matched);
        if (realRemaining > 0) {
          consecutiveVerifyRetries++;
          if (consecutiveVerifyRetries <= 3) {
            rebuildBotMissingSet(tpl);
            if (botMissingSetRef.current.size > 0) return;
          }
          setBotRunning(false);
          setBotLiveRate(0);
          showToast(`⚠️ Bots en pause : ${realRemaining.toLocaleString('fr-FR')} pixel(s) encore non conformes ou bloqués.`);
          return;
        }
        consecutiveVerifyRetries = 0;
        if (!isPrivileged || !botGuardMode) {
          setBotRunning(false);
          setBotLiveRate(0);
          const oobNote = finalCheck.outOfBounds > 0 ? ` (${finalCheck.outOfBounds.toLocaleString('fr-FR')} hors toile ignorés)` : '';
          showToast(`🤖 Bots : "${tpl.name}" complété à 100 % vérifié !${oobNote}`);
        } else {
          // Guard mode: periodically re-scan in case external players modified the artwork
          rebuildBotMissingSet(tpl);
        }
        return;
      }
      consecutiveVerifyRetries = 0;

      const actorName = session.username;

      // Regular player granted slow bots: strictly 1 pixel via server-verified placePixel() + clumsy random delay
      if (!isPrivileged) {
        const playerBaseCd =
          typeof session.customCooldownSeconds === 'number'
            ? session.customCooldownSeconds
            : activeEvent?.cooldownOverride ?? settings.cooldownSeconds;
        const rem = backendService.getLocalCooldownRemaining(playerBaseCd);
        if (rem > 0) {
          setCooldown(rem);
          return;
        }
        const nowMs = Date.now();
        if (nowMs < playerNextEligibleAt) return;

        const missingIndices = Array.from(botMissingSetRef.current);
        const localIdx = missingIndices[Math.floor(Math.random() * missingIndices.length)];
        const px = tpl.x + (localIdx % tpl.width);
        const py = tpl.y + Math.floor(localIdx / tpl.width);
        const color = tpl.pixels[localIdx];
        const prevColor = engine.getPixel(px, py);
        const effSettings = { ...settings, cooldownSeconds: playerBaseCd };
        inFlight = true;
        const res = await backendService.placePixel(
          px,
          py,
          color,
          prevColor,
          session,
          effSettings,
          protectedRegions
        );
        inFlight = false;
        if (cancelled) return;
        if (!res.ok) {
          if (res.cooldownRemaining) setCooldown(res.cooldownRemaining);
          playerNextEligibleAt = Date.now() + 4000;
          return;
        }
        botMissingSetRef.current.delete(localIdx);
        engine.setPixelRaw(px, py, color);
        const idx = py * engine.width + px;
        deltaPixelsRef.current.set(idx, { x: px, y: py, c: color });
        pixelMetaRef.current.set(idx, { u: actorName, t: Date.now() });
        engine.flush();
        engine.triggerPlacementBurst(px, py, color);
        setPixelMetaTick((v) => v + 1);
        setBotPlacedCount((v) => v + 1);
        setSession((s) => (s ? { ...s, pixelsPlaced: s.pixelsPlaced + 1 } : s));
        setCooldown(effSettings.cooldownSeconds);
        playerNextEligibleAt = Date.now() + effSettings.cooldownSeconds * 1000 + 3000 + Math.floor(Math.random() * 4000);
        requestRender();
        return;
      }

      // Owner bots: universal strategy selection (12 modes) + configurable power (8 .. 1,000 px/s)
      // Uses atomic multi-path PATCH on /pixels/<x>_<y> + /timelapse_log/YYYY-MM/<batchId>
      // -> ZERO chunk overwrites of other players' concurrent edits & 100% individual metadata preserved!
      const take = Math.min(botPower, botMissingSetRef.current.size);
      const picked: Array<{ x: number; y: number; color: number; localIdx: number }> = [];

      if (botStrategy === 'random') {
        const missingIndices = Array.from(botMissingSetRef.current);
        for (let i = 0; i < take; i++) {
          const j = i + Math.floor(Math.random() * (missingIndices.length - i));
          const tmp = missingIndices[i];
          missingIndices[i] = missingIndices[j];
          missingIndices[j] = tmp;
          const localIdx = missingIndices[i];
          picked.push({
            localIdx,
            x: tpl.x + (localIdx % tpl.width),
            y: tpl.y + Math.floor(localIdx / tpl.width),
            color: tpl.pixels[localIdx],
          });
        }
      } else {
        const order = botOrderCacheRef.current.order;
        for (let i = 0; i < order.length && picked.length < take; i++) {
          const localIdx = order[i];
          if (!botMissingSetRef.current.has(localIdx)) continue;
          picked.push({
            localIdx,
            x: tpl.x + (localIdx % tpl.width),
            y: tpl.y + Math.floor(localIdx / tpl.width),
            color: tpl.pixels[localIdx],
          });
        }
      }

      if (picked.length === 0) return;

      const now = Date.now();
      const maxBursts = ecoMode ? 2 : 6;
      const burstStep = Math.max(1, Math.floor(picked.length / maxBursts));
      let bursts = 0;
      for (let i = 0; i < picked.length; i++) {
        const p = picked[i];
        botMissingSetRef.current.delete(p.localIdx);
        engine.setPixelRaw(p.x, p.y, p.color);
        const idx = p.y * engine.width + p.x;
        deltaPixelsRef.current.set(idx, { x: p.x, y: p.y, c: p.color });
        pixelMetaRef.current.set(idx, { u: actorName, t: now });
        if (bursts < maxBursts && i % burstStep === 0) {
          engine.triggerPlacementBurst(p.x, p.y, p.color);
          bursts++;
        }
      }
      engine.flush();
      setPixelMetaTick((v) => v + 1);
      setBotPlacedCount((v) => v + picked.length);
      requestRender();

      inFlight = true;
      // Atomic grouped PATCH /.json writing /pixels + /timelapse_log (0 Firebase reads, strict O(N) bandwidth!)
      const ok = await backendService.adminBatchPixels(picked, actorName);
      inFlight = false;
      const elapsedSec = Math.max(0.2, (performance.now() - lastTickAt) / 1000);
      lastTickAt = performance.now();
      if (ok && !cancelled) {
        setBotConfirmedCount((v) => v + picked.length);
        setBotLiveRate(Math.round(picked.length / elapsedSec));
      } else if (!ok && !cancelled) {
        // Re-queue failed pixels on network interruption so nothing is silently lost
        for (const p of picked) {
          botMissingSetRef.current.add(p.localIdx);
        }
        setBotLiveRate(0);
      }
    };

    const interval = isPrivileged ? 1000 : 2500;
    const id = window.setInterval(tick, interval);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [canUseBots, isPrivileged, botRunning, activeTemplate, session, botPower, botStrategy, botGuardMode, activeEvent, settings, protectedRegions, engine, requestRender, showToast, rebuildBotMissingSet, ecoMode]);

  const regionUnderCursor = useMemo(() => {
    return protectedRegions.find((r) => {
      if (!r.active) return false;
      if (r.shape === 'circle') {
        return Math.hypot(selectedX - r.x, selectedY - r.y) <= (r.radius ?? Math.max(r.width, r.height) / 2);
      }
      return selectedX >= r.x && selectedY >= r.y && selectedX < r.x + r.width && selectedY < r.y + r.height;
    }) ?? null;
  }, [protectedRegions, selectedX, selectedY]);

  const effectiveDisabledColors = useMemo(() => {
    const set = new Set(settings.disabledColors);
    if (activeEvent?.eventType === 'whiteout') {
      for (let i = 0; i < PALETTE_HEX.length; i++) if (i !== 31) set.add(i);
    } else if (activeEvent?.eventType === 'blackout') {
      for (let i = 0; i < PALETTE_HEX.length; i++) if (i !== 27) set.add(i);
    }
    return set;
  }, [settings.disabledColors, activeEvent]);

  const lastPixelInfo = useMemo(() => {
    void pixelMetaTick;
    const direct = pixelMetaRef.current.get(selectedY * engine.width + selectedX);
    if (direct) return direct;
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].x === selectedX && history[i].y === selectedY) {
        return {
          u: history[i].username,
          t: new Date(history[i].createdAt).getTime() || Date.now(),
        };
      }
    }
    if (engine.getPixel(selectedX, selectedY) !== 31) {
      const ck = `${Math.floor(selectedX / CHUNK_SIZE)}_${Math.floor(selectedY / CHUNK_SIZE)}`;
      const cm = chunkMetaRef.current.get(ck);
      if (cm) return cm;
    }
    return null;
  }, [engine, history, pixelMetaTick, selectedX, selectedY]);

  // Lazy on-demand per-pixel metadata loader for compacted chunks (0 bytes on page load!)
  const loadedMetaTilesRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const idx = selectedY * engine.width + selectedX;
    if (pixelMetaRef.current.has(idx)) return;
    if (engine.getPixel(selectedX, selectedY) === 31) return;
    const cx = Math.floor(selectedX / CHUNK_SIZE);
    const cy = Math.floor(selectedY / CHUNK_SIZE);
    const ck = `${cx}_${cy}`;
    if (loadedMetaTilesRef.current.has(ck)) return;
    loadedMetaTilesRef.current.add(ck);

    let active = true;
    backendService.fetchChunkMetaTile(ck).then((tileMap) => {
      if (!active || tileMap.size === 0) return;
      const x0 = cx * CHUNK_SIZE;
      const y0 = cy * CHUNK_SIZE;
      let added = 0;
      for (const [localIdx, meta] of tileMap.entries()) {
        const dx = localIdx % CHUNK_SIZE;
        const dy = Math.floor(localIdx / CHUNK_SIZE);
        const gx = x0 + dx;
        const gy = y0 + dy;
        if (gx < 0 || gy < 0 || gx >= engine.width || gy >= engine.height) continue;
        const gIdx = gy * engine.width + gx;
        if (!pixelMetaRef.current.has(gIdx)) {
          pixelMetaRef.current.set(gIdx, meta);
          added++;
        }
      }
      if (added > 0) setPixelMetaTick((v) => v + 1);
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [engine, selectedX, selectedY, pixelMetaTick]);

  const refreshSession = useCallback(async (isNewSignup = false) => {
    const sess = await backendService.getSession();
    setSession(sess);
    if (isNewSignup && sess && sess.role !== 'owner') {
      const doneKey = `rplace_tuto_done_${sess.id}`;
      if (!localStorage.getItem(doneKey)) {
        setPendingNewUserTutorial(true);
      }
    }
    if (sess?.role === 'owner') {
      const adminData = await backendService.fetchAdminData();
      setReports(adminData.reports);
      setAuditLogs(adminData.auditLogs);
      setAdminUsers(adminData.users);
    }
    const cd = typeof sess?.customCooldownSeconds === 'number' ? sess.customCooldownSeconds : settings.cooldownSeconds;
    setCooldown(backendService.getLocalCooldownRemaining(cd));
  }, [settings.cooldownSeconds]);

  const handleConfirmPlace = async () => {
    if (!session) {
      setActiveModal('auth');
      return;
    }
    const prevColor = engine.getPixel(selectedX, selectedY);
    if (prevColor === selectedColor) {
      showToast('Ce pixel possède déjà cette couleur.');
      return;
    }
    const playerBaseCd =
      typeof session.customCooldownSeconds === 'number'
        ? session.customCooldownSeconds
        : activeEvent?.cooldownOverride ?? settings.cooldownSeconds;
    const effectiveSettings = { ...settings, cooldownSeconds: playerBaseCd };

    const res = await backendService.placePixel(
      selectedX,
      selectedY,
      selectedColor,
      prevColor,
      session,
      effectiveSettings,
      protectedRegions
    );

    if (!res.ok) {
      showToast(res.error || 'Could not place pixel.');
      if (res.cooldownRemaining) setCooldown(res.cooldownRemaining);
      return;
    }

    engine.setPixelRaw(selectedX, selectedY, selectedColor);
    pixelMetaRef.current.set(selectedY * engine.width + selectedX, { u: session.username, t: Date.now() });
    setPixelMetaTick((v) => v + 1);
    engine.flush();
    engine.triggerPlacementBurst(selectedX, selectedY, selectedColor);
    playPlacePopSound();
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try { navigator.vibrate(15); } catch { /* ignore */ }
    }
    const ev: PixelEvent = {
      id: Date.now(),
      x: selectedX,
      y: selectedY,
      prevColor,
      newColor: selectedColor,
      userId: session.id,
      username: session.username,
      isAdminAction: isPrivileged,
      createdAt: new Date().toISOString(),
    };
    setHistory((prev) => [...prev.slice(-4999), ev]);
    setSession((s) => (s ? { ...s, pixelsPlaced: s.pixelsPlaced + 1 } : s));

    if (!isPrivileged) {
      setCooldown(effectiveSettings.cooldownSeconds);
      setPaletteOpen(false);
    }
    showToast(`Pixel posé en (${selectedX}, ${selectedY})`);
  };

  // Wire Spacebar / Enter shortcut: opens palette if closed, confirms placement if open
  placeActionRef.current = () => {
    if (!session) {
      setActiveModal('auth');
      return;
    }
    if (!paletteOpen) {
      setPaletteOpen(true);
      return;
    }
    if (cooldown <= 0 || isPrivileged) {
      handleConfirmPlace();
    }
  };

  // Sync local inspector metadata immediately after Owner drawing tools / stamps
  const recordLocalOwnerMeta = (changes: Array<{ x: number; y: number }>) => {
    if (changes.length === 0) return;
    const now = Date.now();
    const actor = session?.username ?? '⚡ OVERLORD';
    for (let i = 0; i < changes.length; i++) {
      const ch = changes[i];
      pixelMetaRef.current.set(ch.y * engine.width + ch.x, { u: actor, t: now });
    }
    setPixelMetaTick((v) => v + 1);
  };

  // Admin canvas tool execution
  const applyAdminToolAt = (cx: number, cy: number, isEnd = false) => {
    if (!isPrivileged) return;
    if (adminTool === 'eyedropper') {
      const picked = engine.getPixel(cx, cy);
      pickPaletteColor(picked);
      showToast(`💧 Pipette : ${PALETTE_NAMES[picked]}`);
      return;
    }
    if (adminTool === 'pencil') {
      const pts = engine.computeBrushPoints(cx, cy, 1, selectedColor);
      const changes = engine.applyBatch(pts, true);
      if (changes.length === 0) {
        showToast('Ce pixel possède déjà cette couleur.');
        return;
      }
      recordLocalOwnerMeta(changes);
      backendService.adminBatchPixels(
        changes.map((c) => ({ x: c.x, y: c.y, color: c.newColor })),
        session?.username ?? '⚡ OVERLORD',
        engine.pixels,
        engine.width,
        engine.height
      );
      return;
    }
    if (adminTool === 'brush') {
      const pts = engine.computeBrushPoints(cx, cy, brushSize, selectedColor);
      const changes = engine.applyBatch(pts, true);
      if (changes.length === 0) return;
      recordLocalOwnerMeta(changes);
      backendService.adminBatchPixels(
        changes.map((c) => ({ x: c.x, y: c.y, color: c.newColor })),
        session?.username ?? '⚡ OVERLORD',
        engine.pixels,
        engine.width,
        engine.height
      );
      return;
    }
    if (adminTool === 'eraser') {
      const pts = engine.computeBrushPoints(cx, cy, brushSize, 31);
      const changes = engine.applyBatch(pts, true);
      if (changes.length === 0) return;
      recordLocalOwnerMeta(changes);
      backendService.adminBatchPixels(
        changes.map((c) => ({ x: c.x, y: c.y, color: c.newColor })),
        session?.username ?? '⚡ OVERLORD',
        engine.pixels,
        engine.width,
        engine.height
      );
      return;
    }
    if (adminTool === 'flood_fill') {
      const pts = engine.computeFloodFill(cx, cy, selectedColor, 8000);
      const changes = engine.applyBatch(pts, true);
      if (changes.length === 0) {
        showToast('Ce pixel possède déjà cette couleur.');
        return;
      }
      recordLocalOwnerMeta(changes);
      backendService.adminBatchPixels(
        changes.map((c) => ({ x: c.x, y: c.y, color: c.newColor })),
        session?.username ?? '⚡ OVERLORD',
        engine.pixels,
        engine.width,
        engine.height
      );
      addAuditLog('flood_fill', `Filled ${changes.length} px at (${cx}, ${cy})`);
      showToast(`Remplissage : ${changes.length} pixels`);
      return;
    }

    if (!isEnd) {
      setShapeStart({ x: cx, y: cy });
      return;
    }
    if (!shapeStart) return;
    const { x: x0, y: y0 } = shapeStart;
    if (adminTool === 'line') {
      const pts = engine.computeLinePoints(x0, y0, cx, cy, selectedColor);
      const changes = engine.applyBatch(pts, true);
      if (changes.length === 0) { setShapeStart(null); return; }
      recordLocalOwnerMeta(changes);
      backendService.adminBatchPixels(
        changes.map((c) => ({ x: c.x, y: c.y, color: c.newColor })),
        session?.username ?? '⚡ OVERLORD',
        engine.pixels,
        engine.width,
        engine.height
      );
      addAuditLog('draw_line', `Line (${x0},${y0}) -> (${cx},${cy}), ${changes.length} px`);
    } else if (adminTool === 'rect' || adminTool === 'fill_rect') {
      const pts = engine.computeRectPoints(x0, y0, cx, cy, selectedColor, adminTool === 'fill_rect');
      const changes = engine.applyBatch(pts, true);
      if (changes.length === 0) { setShapeStart(null); return; }
      recordLocalOwnerMeta(changes);
      backendService.adminBatchPixels(
        changes.map((c) => ({ x: c.x, y: c.y, color: c.newColor })),
        session?.username ?? '⚡ OVERLORD',
        engine.pixels,
        engine.width,
        engine.height
      );
      addAuditLog(adminTool, `Rect ${changes.length} px`);
    } else if (adminTool === 'circle' || adminTool === 'fill_circle') {
      const r = Math.round(Math.hypot(cx - x0, cy - y0));
      const pts = engine.computeCirclePoints(x0, y0, r, selectedColor, adminTool === 'fill_circle');
      const changes = engine.applyBatch(pts, true);
      if (changes.length === 0) { setShapeStart(null); return; }
      recordLocalOwnerMeta(changes);
      backendService.adminBatchPixels(
        changes.map((c) => ({ x: c.x, y: c.y, color: c.newColor })),
        session?.username ?? '⚡ OVERLORD',
        engine.pixels,
        engine.width,
        engine.height
      );
      addAuditLog(adminTool, `Circle r=${r}, ${changes.length} px`);
    } else if (adminTool === 'rect_select') {
      const minX = Math.min(x0, cx);
      const minY = Math.min(y0, cy);
      const w = Math.abs(cx - x0) + 1;
      const h = Math.abs(cy - y0) + 1;
      engine.selection = { x: minX, y: minY, w, h };
      setSelectionBox({ x: minX, y: minY, w, h });
      showToast(`Zone sélectionnée : ${w}×${h} en (${minX}, ${minY})`);
    }
    setShapeStart(null);
  };

  // Ref for tapping a canvas coordinate (used by both mouse and native iOS/Android touch)
  const selectCanvasPointRef = useRef<(sx: number, sy: number, w: number, h: number) => void>(() => {});
  selectCanvasPointRef.current = (sx: number, sy: number, w: number, h: number) => {
    const pt = engine.screenToCanvas(sx, sy, w, h);
    if (pt.x < 0 || pt.y < 0 || pt.x >= engine.width || pt.y >= engine.height) return;
    setSelectedX(pt.x);
    setSelectedY(pt.y);
    if (autoPickTemplateColor && activeTemplate && activeTemplate.visible) {
      const tx = pt.x - activeTemplate.x;
      const ty = pt.y - activeTemplate.y;
      if (tx >= 0 && ty >= 0 && tx < activeTemplate.width && ty < activeTemplate.height) {
        const tplColor = activeTemplate.pixels[ty * activeTemplate.width + tx];
        if (tplColor >= 0 && tplColor < PALETTE_HEX.length && !effectiveDisabledColors.has(tplColor)) {
          setSelectedColor(tplColor);
        }
      }
    }
    requestRender();
    window.history.replaceState(null, '', `#x=${pt.x}&y=${pt.y}&z=${engine.zoom.toFixed(1)}`);
  };

  // v46.4 Continuous & Smart Template Pencil engine:
  // - Zero layout reflows during touchmove (cached canvasRectRef)
  // - Zero React re-renders / zero 540K-px template progress scans during active stroke
  // - O(1) queue deduplication (playerStrokeQueueSetRef)
  // - Lightweight delta sync for Owner strokes (no 250x250 chunk RLE freeze mid-stroke!)
  const flushOwnerStrokeBuffer = useCallback(() => {
    if (ownerStrokeTimerRef.current !== null) {
      window.clearTimeout(ownerStrokeTimerRef.current);
      ownerStrokeTimerRef.current = null;
    }
    const buf = ownerStrokeBufferRef.current;
    if (buf.size === 0 || !session || !isPrivileged) return;
    const batch = Array.from(buf.values());
    buf.clear();
    if (batch.length >= 150) {
      backendService.adminBatchPixels(batch, session.username, engine.pixels, engine.width, engine.height).catch(() => {});
    } else {
      backendService.adminBatchPixels(batch, session.username).catch(() => {});
    }
  }, [session, isPrivileged, engine]);

  const finishStrokeUiSync = useCallback(() => {
    isStrokingRef.current = false;
    setLoupePos(null);
    if (strokeDirtyUiRef.current) {
      strokeDirtyUiRef.current = false;
      setSelectedX(engine.selectedX);
      setSelectedY(engine.selectedY);
      if (strokeLastSmartColorRef.current >= 0) {
        setSelectedColor(strokeLastSmartColorRef.current);
        strokeLastSmartColorRef.current = -1;
      }
      setPixelMetaTick((v) => v + 1);
      if (!isPrivileged) setPencilQueueCount(playerStrokeQueueRef.current.length);
    }
  }, [engine, isPrivileged]);

  const pumpPlayerStrokeQueue = useCallback(async () => {
    if (playerStrokeRunningRef.current) return;
    playerStrokeRunningRef.current = true;
    let placedInPass = 0;
    let lastUiCommit = performance.now();
    try {
      while (playerStrokeQueueRef.current.length > 0) {
        const liveSess = sessionRef.current;
        if (
          !liveSess ||
          liveSess.isBanned ||
          liveSess.placementDisabled ||
          liveSess.customCooldownSeconds !== 0 ||
          pencilModeRef.current === 'off'
        ) {
          playerStrokeQueueRef.current = [];
          playerStrokeQueueSetRef.current.clear();
          setPencilQueueCount(0);
          break;
        }
        const next = playerStrokeQueueRef.current.shift()!;
        const idx = next.y * engine.width + next.x;
        playerStrokeQueueSetRef.current.delete(idx);
        const optimisticPrev = optimisticPendingRef.current.get(idx);
        const prevColor = optimisticPrev !== undefined ? optimisticPrev : engine.getPixel(next.x, next.y);
        if (prevColor === next.color) {
          optimisticPendingRef.current.delete(idx);
          continue;
        }
        const effSettings = { ...settings, cooldownSeconds: 0 };
        const res = await backendService.placePixel(
          next.x,
          next.y,
          next.color,
          prevColor,
          liveSess,
          effSettings,
          protectedRegions
        );
        optimisticPendingRef.current.delete(idx);
        if (res.ok) {
          engine.setPixelRaw(next.x, next.y, next.color);
          deltaPixelsRef.current.set(idx, { x: next.x, y: next.y, c: next.color });
          pixelMetaRef.current.set(idx, { u: liveSess.username, t: Date.now() });
          engine.flush();
          if (!ecoMode) engine.triggerPlacementBurst(next.x, next.y, next.color);
          placedInPass++;
          requestRender();
        } else if (optimisticPrev !== undefined) {
          engine.setPixelRaw(next.x, next.y, optimisticPrev);
          engine.flush();
          requestRender();
        }
        const nowCommit = performance.now();
        if (!isStrokingRef.current && nowCommit - lastUiCommit >= 350) {
          lastUiCommit = nowCommit;
          const inc = placedInPass;
          placedInPass = 0;
          setPencilQueueCount(playerStrokeQueueRef.current.length);
          if (inc > 0) {
            setPixelMetaTick((v) => v + 1);
            setSession((s) => (s ? { ...s, pixelsPlaced: s.pixelsPlaced + inc } : s));
          }
        }
        await new Promise((r) => setTimeout(r, 120));
      }
    } finally {
      playerStrokeRunningRef.current = false;
      setPencilQueueCount(playerStrokeQueueRef.current.length);
      if (placedInPass > 0) {
        const inc = placedInPass;
        setPixelMetaTick((v) => v + 1);
        setSession((s) => (s ? { ...s, pixelsPlaced: s.pixelsPlaced + inc } : s));
      }
    }
  }, [settings, protectedRegions, engine, ecoMode, requestRender]);

  const drawContinuousAtRef = useRef<(sx: number, sy: number, w: number, h: number, clientX: number, clientY: number, isStart: boolean) => void>(() => {});
  drawContinuousAtRef.current = (sx, sy, w, h, clientX, clientY, isStart) => {
    if (!canUseContinuousPencil || pencilMode === 'off' || !session) return;
    const pt = engine.screenToCanvas(sx, sy, w, h);
    if (pt.x < 0 || pt.y < 0 || pt.x >= engine.width || pt.y >= engine.height) return;

    isStrokingRef.current = true;
    engine.selectedX = pt.x;
    engine.selectedY = pt.y;
    strokeDirtyUiRef.current = true;

    if (loupeEnabled) {
      const nowMs = performance.now();
      if (isStart || nowMs - strokeUiThrottleRef.current >= 60) {
        strokeUiThrottleRef.current = nowMs;
        setLoupePos({ x: pt.x, y: pt.y, clientX, clientY });
      }
    }

    const from = isStart || !pencilLastCellRef.current ? pt : pencilLastCellRef.current;
    pencilLastCellRef.current = pt;

    const linePts = engine.computeLinePoints(from.x, from.y, pt.x, pt.y, selectedColor);
    const now = Date.now();
    let changedAny = false;
    const tpl = pencilMode === 'smart_template' && activeTemplate && activeTemplate.visible ? activeTemplate : null;
    const hasProt = !isPrivileged && protectedRegions.length > 0;

    for (let i = 0; i < linePts.length; i++) {
      const lp = linePts[i];
      let targetColor = selectedColor;
      if (pencilMode === 'smart_template') {
        if (!tpl) continue;
        const tx = lp.x - tpl.x;
        const ty = lp.y - tpl.y;
        if (tx < 0 || ty < 0 || tx >= tpl.width || ty >= tpl.height) continue;
        const tplColor = tpl.pixels[ty * tpl.width + tx];
        if (tplColor < 0 || tplColor >= PALETTE_HEX.length) continue;
        targetColor = tplColor;
      }

      if (effectiveDisabledColors.has(targetColor)) continue;
      const curColor = engine.getPixel(lp.x, lp.y);
      if (curColor === targetColor) continue;

      if (hasProt) {
        let insideProtected = false;
        for (let rIdx = 0; rIdx < protectedRegions.length; rIdx++) {
          const r = protectedRegions[rIdx];
          if (!r.active) continue;
          if (r.shape === 'circle') {
            if (Math.hypot(lp.x - r.x, lp.y - r.y) <= (r.radius ?? Math.max(r.width, r.height) / 2)) {
              insideProtected = true;
              break;
            }
          } else if (lp.x >= r.x && lp.y >= r.y && lp.x < r.x + r.width && lp.y < r.y + r.height) {
            insideProtected = true;
            break;
          }
        }
        if (insideProtected) continue;
      }

      if (pencilMode === 'smart_template') {
        strokeLastSmartColorRef.current = targetColor;
      }

      const idx = lp.y * engine.width + lp.x;
      if (isPrivileged) {
        engine.setPixelRaw(lp.x, lp.y, targetColor);
        deltaPixelsRef.current.set(idx, { x: lp.x, y: lp.y, c: targetColor });
        pixelMetaRef.current.set(idx, { u: session.username, t: now });
        ownerStrokeBufferRef.current.set(idx, { x: lp.x, y: lp.y, color: targetColor });
        if (!ecoMode) engine.triggerPlacementBurst(lp.x, lp.y, targetColor);
        changedAny = true;
      } else {
        if (playerStrokeQueueRef.current.length < 64 && !playerStrokeQueueSetRef.current.has(idx)) {
          if (!optimisticPendingRef.current.has(idx)) {
            optimisticPendingRef.current.set(idx, curColor);
          }
          engine.setPixelRaw(lp.x, lp.y, targetColor);
          playerStrokeQueueRef.current.push({ x: lp.x, y: lp.y, color: targetColor });
          playerStrokeQueueSetRef.current.add(idx);
          changedAny = true;
        }
      }
    }

    if (changedAny) {
      engine.flush();
      requestRender();
    }

    if (isPrivileged && changedAny) {
      if (ownerStrokeTimerRef.current === null) {
        ownerStrokeTimerRef.current = window.setTimeout(() => {
          flushOwnerStrokeBuffer();
        }, 220);
      }
    } else if (!isPrivileged && playerStrokeQueueRef.current.length > 0) {
      pumpPlayerStrokeQueue();
    }
  };

  const pencilModeRef = useRef<'off' | 'classic' | 'smart_template'>('off');
  pencilModeRef.current = canUseContinuousPencil ? pencilMode : 'off';
  const flushOwnerStrokeRef = useRef(flushOwnerStrokeBuffer);
  flushOwnerStrokeRef.current = flushOwnerStrokeBuffer;
  const finishStrokeUiSyncRef = useRef(finishStrokeUiSync);
  finishStrokeUiSyncRef.current = finishStrokeUiSync;

  // Native non-passive touch listeners on <canvas> with cached rect (ZERO layout reflows during touchmove!)
  useEffect(() => {
    const cvs = canvasRef.current;
    if (!cvs) return;

    const refreshRect = () => {
      canvasRectRef.current = cvs.getBoundingClientRect();
      return canvasRectRef.current;
    };
    refreshRect();

    const onTouchStart = (e: TouchEvent) => {
      e.preventDefault();
      const rect = refreshRect();
      const ts = touchStateRef.current;
      if (e.touches.length === 1) {
        const t = e.touches[0];
        const x = t.clientX - rect.left;
        const y = t.clientY - rect.top;
        if (pencilModeRef.current !== 'off' && !pencilSuspendedRef.current) {
          ts.mode = 'pan';
          ts.moved = true;
          ts.startX = x;
          ts.startY = y;
          ts.lastX = x;
          ts.lastY = y;
          ts.pinchDist = 0;
          pencilLastCellRef.current = null;
          drawContinuousAtRef.current(x, y, rect.width, rect.height, t.clientX, t.clientY, true);
          return;
        }
        ts.mode = 'pan';
        ts.moved = false;
        ts.startX = x;
        ts.startY = y;
        ts.lastX = x;
        ts.lastY = y;
        ts.pinchDist = 0;
      } else if (e.touches.length >= 2) {
        pencilSuspendedRef.current = true;
        pencilLastCellRef.current = null;
        finishStrokeUiSyncRef.current();
        flushOwnerStrokeRef.current();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        ts.mode = 'pinch';
        ts.moved = true;
        ts.pinchDist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      e.preventDefault();
      const rect = canvasRectRef.current ?? refreshRect();
      const ts = touchStateRef.current;
      if (e.touches.length === 1 && ts.mode === 'pan') {
        const t = e.touches[0];
        const x = t.clientX - rect.left;
        const y = t.clientY - rect.top;
        if (pencilModeRef.current !== 'off' && !pencilSuspendedRef.current) {
          drawContinuousAtRef.current(x, y, rect.width, rect.height, t.clientX, t.clientY, false);
          ts.lastX = x;
          ts.lastY = y;
          return;
        }
        const dx = x - ts.lastX;
        const dy = y - ts.lastY;
        if (Math.hypot(x - ts.startX, y - ts.startY) > 7) {
          ts.moved = true;
        }
        engine.camX -= dx / engine.zoom;
        engine.camY -= dy / engine.zoom;
        engine.clampCamera();
        ts.lastX = x;
        ts.lastY = y;
        requestRender();
      } else if (e.touches.length >= 2) {
        pencilSuspendedRef.current = true;
        pencilLastCellRef.current = null;
        finishStrokeUiSyncRef.current();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
        if (ts.mode === 'pinch' && ts.pinchDist > 6 && dist > 6) {
          const factor = dist / ts.pinchDist;
          const midX = (t1.clientX + t2.clientX) / 2 - rect.left;
          const midY = (t1.clientY + t2.clientY) / 2 - rect.top;
          engine.zoomAt(midX, midY, rect.width, rect.height, factor);
          const nowZ = performance.now();
          if (nowZ - zoomUiThrottleRef.current >= 120) {
            zoomUiThrottleRef.current = nowZ;
            setZoomLevel(engine.zoom);
          }
          requestRender();
        }
        ts.mode = 'pinch';
        ts.pinchDist = dist;
        ts.moved = true;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      const rect = canvasRectRef.current ?? refreshRect();
      const ts = touchStateRef.current;
      if (e.touches.length === 0) {
        if (pencilModeRef.current !== 'off') {
          flushOwnerStrokeRef.current();
          pencilLastCellRef.current = null;
          pencilSuspendedRef.current = false;
          finishStrokeUiSyncRef.current();
        } else if (ts.mode === 'pan' && !ts.moved && e.changedTouches.length > 0) {
          const t = e.changedTouches[0];
          selectCanvasPointRef.current(t.clientX - rect.left, t.clientY - rect.top, rect.width, rect.height);
        }
        ts.mode = 'none';
        ts.pinchDist = 0;
        ts.moved = false;
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        ts.mode = 'pan';
        ts.moved = true;
        ts.lastX = t.clientX - rect.left;
        ts.lastY = t.clientY - rect.top;
        ts.pinchDist = 0;
      }
    };

    const onTouchCancel = () => {
      flushOwnerStrokeRef.current();
      pencilLastCellRef.current = null;
      pencilSuspendedRef.current = false;
      finishStrokeUiSyncRef.current();
      touchStateRef.current.mode = 'none';
      touchStateRef.current.pinchDist = 0;
      touchStateRef.current.moved = false;
    };

    const onViewportResize = () => {
      canvasRectRef.current = null;
    };
    window.addEventListener('resize', onViewportResize, { passive: true });
    window.addEventListener('orientationchange', onViewportResize, { passive: true });

    const preventGesture = (e: Event) => e.preventDefault();

    cvs.addEventListener('touchstart', onTouchStart, { passive: false });
    cvs.addEventListener('touchmove', onTouchMove, { passive: false });
    cvs.addEventListener('touchend', onTouchEnd, { passive: false });
    cvs.addEventListener('touchcancel', onTouchCancel, { passive: false });
    cvs.addEventListener('gesturestart', preventGesture, { passive: false });
    cvs.addEventListener('gesturechange', preventGesture, { passive: false });

    return () => {
      cvs.removeEventListener('touchstart', onTouchStart);
      cvs.removeEventListener('touchmove', onTouchMove);
      cvs.removeEventListener('touchend', onTouchEnd);
      cvs.removeEventListener('touchcancel', onTouchCancel);
      cvs.removeEventListener('gesturestart', preventGesture);
      cvs.removeEventListener('gesturechange', preventGesture);
      window.removeEventListener('resize', onViewportResize);
      window.removeEventListener('orientationchange', onViewportResize);
    };
  }, [engine, requestRender]);

  // Desktop mouse pointer handlers (touch is handled purely by native TouchEvents above)
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (canUseContinuousPencil && pencilMode !== 'off' && e.button === 0) {
      pencilLastCellRef.current = null;
      drawContinuousAtRef.current(sx, sy, rect.width, rect.height, e.clientX, e.clientY, true);
      dragRef.current = { active: true, moved: true, startX: sx, startY: sy, lastX: sx, lastY: sy };
      return;
    }

    if (isPrivileged && adminToolbarOpen && adminTool !== 'select_pixel' && e.button === 0) {
      const pt = engine.screenToCanvas(sx, sy, rect.width, rect.height);
      applyAdminToolAt(pt.x, pt.y, false);
      requestRender();
      dragRef.current = { active: true, moved: false, startX: sx, startY: sy, lastX: sx, lastY: sy };
      return;
    }

    dragRef.current = { active: true, moved: false, startX: sx, startY: sy, lastX: sx, lastY: sy };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch' || !dragRef.current.active) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (canUseContinuousPencil && pencilMode !== 'off') {
      const coalesced = typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : null;
      if (coalesced && coalesced.length > 0) {
        for (const ce of coalesced) {
          drawContinuousAtRef.current(ce.clientX - rect.left, ce.clientY - rect.top, rect.width, rect.height, ce.clientX, ce.clientY, false);
        }
      } else {
        drawContinuousAtRef.current(sx, sy, rect.width, rect.height, e.clientX, e.clientY, false);
      }
      return;
    }

    if (isPrivileged && adminToolbarOpen && (adminTool === 'pencil' || adminTool === 'brush' || adminTool === 'eraser')) {
      const pt = engine.screenToCanvas(sx, sy, rect.width, rect.height);
      applyAdminToolAt(pt.x, pt.y, false);
      requestRender();
      return;
    }

    const dx = sx - dragRef.current.lastX;
    const dy = sy - dragRef.current.lastY;
    if (Math.hypot(sx - dragRef.current.startX, sy - dragRef.current.startY) > 5) {
      dragRef.current.moved = true;
    }
    if (!isPrivileged || !adminToolbarOpen || adminTool === 'select_pixel') {
      engine.camX -= dx / engine.zoom;
      engine.camY -= dy / engine.zoom;
      engine.clampCamera();
      requestRender();
    }
    dragRef.current.lastX = sx;
    dragRef.current.lastY = sy;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch' || !dragRef.current.active) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (canUseContinuousPencil && pencilMode !== 'off') {
      flushOwnerStrokeBuffer();
      pencilLastCellRef.current = null;
      finishStrokeUiSync();
      dragRef.current.active = false;
      return;
    }

    if (isPrivileged && adminToolbarOpen && adminTool !== 'select_pixel') {
      const pt = engine.screenToCanvas(sx, sy, rect.width, rect.height);
      if (shapeStart) {
        applyAdminToolAt(pt.x, pt.y, true);
        requestRender();
      }
      dragRef.current.active = false;
      return;
    }

    if (!dragRef.current.moved) {
      selectCanvasPointRef.current(sx, sy, rect.width, rect.height);
    }
    dragRef.current.active = false;
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') return;
    dragRef.current.active = false;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.18 : 0.85;
    engine.zoomAt(sx, sy, rect.width, rect.height, factor);
    setZoomLevel(engine.zoom);
    requestRender();
  };

  const jumpTo = (x: number, y: number, z = 14) => {
    const cx = Math.max(0, Math.min(engine.width - 1, Math.floor(x)));
    const cy = Math.max(0, Math.min(engine.height - 1, Math.floor(y)));
    engine.camX = cx;
    engine.camY = cy;
    engine.zoom = z;
    setSelectedX(cx);
    setSelectedY(cy);
    setZoomLevel(z);
    window.history.replaceState(null, '', `#x=${cx}&y=${cy}&z=${z}`);
  };

  const handleAdminApplyTemplate = (tpl: PixelTemplate, protectAfter: boolean) => {
    if (!isPrivileged) return;
    const batch: Array<{ x: number; y: number; color: number }> = [];
    for (let ty = 0; ty < tpl.height; ty++) {
      for (let tx = 0; tx < tpl.width; tx++) {
        const c = tpl.pixels[ty * tpl.width + tx];
        if (c < 0) continue;
        const gx = tpl.x + tx;
        const gy = tpl.y + ty;
        if (gx < 0 || gy < 0 || gx >= engine.width || gy >= engine.height) continue;
        batch.push({ x: gx, y: gy, color: c });
      }
    }
    const changes = engine.applyBatch(batch, true);
    recordLocalOwnerMeta(changes);
    backendService.adminBatchPixels(batch, session?.username ?? '⚡ OVERLORD', engine.pixels, engine.width, engine.height);
    if (protectAfter) {
      const newReg: ProtectedRegion = {
        id: `prot_tpl_${Date.now()}`,
        name: `Protected: ${tpl.name}`,
        description: 'Auto-protected admin template',
        shape: 'rect',
        x: tpl.x,
        y: tpl.y,
        width: tpl.width,
        height: tpl.height,
        mode: 'admin_only',
        active: true,
        createdAt: new Date().toISOString(),
      };
      setProtectedRegions((prev) => [...prev, newReg]);
      backendService.saveProtectedRegion(newReg);
    }
    addAuditLog('apply_template', `Stamped ${tpl.name} (${changes.length} px) at (${tpl.x}, ${tpl.y})`);
    showToast(`Applied "${tpl.name}" (${changes.length} pixels)`);
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const copyShareLink = () => {
    const url = `${window.location.origin}${window.location.pathname}#x=${selectedX}&y=${selectedY}&z=${engine.zoom.toFixed(1)}`;
    navigator.clipboard?.writeText(url);
    showToast(`Lien copié vers (${selectedX}, ${selectedY})`);
  };

  const cyclePencilMode = () => {
    setPencilMode((m) => {
      if (m === 'off') {
        showToast('✏️ Crayon classique activé : glissez pour dessiner');
        return 'classic';
      }
      if (m === 'classic' && activeTemplate && activeTemplate.visible) {
        showToast('🪄 Crayon intelligent sur template activé : passez sur le modèle pour colorier automatiquement !');
        return 'smart_template';
      }
      showToast('✋ Crayon désactivé (navigation normale)');
      return 'off';
    });
  };

  const hasExpandedFloatingStrip = Boolean(
    (isPrivileged && (adminToolbarOpen || voidStripOpen)) || activeTemplate || pencilQueueCount > 0 || ecoMode
  );

  return (
    <div className={`place-app ${paletteOpen ? 'palette-open' : ''} ${isPrivileged ? 'owner-mode' : ''} ${immersionMode ? 'immersion-mode' : ''} ${showMinimap ? 'minimap-visible' : ''}`}>
      <canvas
        ref={canvasRef}
        className={`place-canvas ${dragRef.current.active ? 'dragging' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onWheel={handleWheel}
      />

      {/* Top Floating Pro-Studio HUD Bar */}
      <header className="top-bar">
        <div className="top-group hud-island">
          <div className="pill brand-pill">
            <span className="brand-dot" />
            <span className="brand-label">{settings.siteName}</span>
          </div>
          <span className="hud-sep hide-mobile" aria-hidden="true" />
          <div className="pill online-pill" title="Joueurs connectés en ce moment">
            <span className="online-dot" aria-hidden="true" />
            <span>{onlineCount}<span className="hide-mobile"> en ligne</span></span>
          </div>
          <span className="hud-sep hide-mobile" aria-hidden="true" />
          <button
            className="pill coord-pill"
            onClick={() => {
              setJumpX(selectedX);
              setJumpY(selectedY);
              setActiveModal('coords');
            }}
            title="Cliquer pour aller à des coordonnées précises"
          >
            ({selectedX}, {selectedY})<span className="hide-mobile"> · {zoomLevel.toFixed(1)}×</span>
          </button>
          <span className="hud-sep hide-mobile" aria-hidden="true" />
          <button className="btn btn-sm hide-mobile" onClick={copyShareLink} title="Copier le lien vers ces coordonnées">
            🔗 Partager
          </button>
          <button
            className="btn btn-sm"
            onClick={() => setImmersionMode(true)}
            title="Mode immersion (touche I) : masquer toute l interface pour admirer ou capturer la toile"
          >
            👁️<span className="hide-mobile"> Immersion</span>
          </button>
        </div>

        <div className="top-group hud-island">
          {canUseContinuousPencil && (
            <button
              type="button"
              className={`btn btn-sm hide-mobile ${pencilMode === 'classic' ? 'pencil-badge-classic' : pencilMode === 'smart_template' ? 'pencil-badge-smart' : ''}`}
              title="Crayon continu (OFF -> Classique -> Crayon intelligent sur template)"
              onClick={cyclePencilMode}
            >
              {pencilMode === 'off' ? '✏️ Crayon OFF' : pencilMode === 'classic' ? '✏️ Crayon ON' : '🪄 Crayon Template'}
            </button>
          )}
          {isPrivileged && (
            <>
              <button
                className={`btn btn-sm ${adminToolbarOpen ? 'btn-primary' : ''}`}
                onClick={() => setAdminToolbarOpen((o) => !o)}
                title="Outils de dessin"
              >
                🖌️<span className="hide-mobile"> Dessin</span>
              </button>
              <button
                className={`btn btn-sm ${voidStripOpen || voidEngine.running ? 'btn-danger' : ''}`}
                onClick={() => setVoidStripOpen((o) => !o)}
                title="Lancer ou contrôler le VOID directement sur la toile"
              >
                🕳️<span className="hide-mobile"> VOID</span>{voidEngine.running ? ` (${voidEngine.affectedHistory.length})` : ''}
              </button>
              <button
                className="btn btn-sm btn-primary"
                onClick={async () => {
                  setActiveModal('admin');
                  const adminData = await backendService.fetchAdminData();
                  setReports(adminData.reports);
                  setAuditLogs(adminData.auditLogs);
                  setAdminUsers(adminData.users);
                }}
                title="Ouvrir le panneau propriétaire"
              >
                👑<span className="hide-mobile"> Admin</span>
              </button>
              <span className="hud-sep hide-mobile" aria-hidden="true" />
            </>
          )}

          {session ? (
            <div className="pill user-pill">
              {session.guildTag && (
                <span className="guild-mini-tag" style={session.guildColor ? { borderColor: session.guildColor, color: session.guildColor } : undefined}>
                  [{session.guildTag}]
                </span>
              )}
              <span className="user-pill-name">{session.username}</span>
              <button
                className="btn btn-sm logout-btn"
                onClick={async () => {
                  await backendService.signOut();
                  setSession(null);
                  setAdminToolbarOpen(false);
                  setVoidStripOpen(false);
                  setPaletteOpen(false);
                  showToast('Déconnecté');
                }}
                title="Se déconnecter"
                aria-label="Se déconnecter"
              >
                🚪
              </button>
            </div>
          ) : (
            <button className="btn btn-primary btn-sm" onClick={() => setActiveModal('auth')}>
              Connexion / Inscription
            </button>
          )}
        </div>
      </header>

      {/* Auto-Update Notification Card (responsive on iPhone, Android & PC) */}
      {updateCountdown !== null && (
        <div className="update-banner" role="status" aria-live="polite">
          <div className="update-banner-row">
            <div className="update-banner-icon" aria-hidden="true">🚀</div>
            <div className="update-banner-text">
              <div className="update-banner-title">
                Nouvelle mise à jour ({updateCountdown > 0 ? `${updateCountdown}s` : 'chargement...'})
              </div>
              <div className="update-banner-sub">
                Actualisation automatique · Pixels et templates conservés
              </div>
            </div>
            <button
              type="button"
              className="update-banner-btn"
              onClick={() => forceHardReload(pendingVersionRef.current)}
            >
              Actualiser
            </button>
          </div>
          <div className="update-banner-bar">
            <div
              className="update-banner-bar-fill"
              style={{ width: `${Math.max(0, Math.min(100, (updateCountdown / 3) * 100))}%` }}
            />
          </div>
        </div>
      )}

      {/* Active Event Banner */}
      {activeEvent && (
        <div className="event-banner">
          <span>⚡ EVENT: {activeEvent.name}</span>
          <span style={{ opacity: 0.9 }}>: {activeEvent.description}</span>
        </div>
      )}

      {/* Retractable Organized Tools Hub & Stacked Floating Strips (hidden on PC when only Crayon OFF is present!) */}
      {(canUseContinuousPencil || hasExpandedFloatingStrip) && (
        <div className={`floating-strips-stack ${!hasExpandedFloatingStrip ? 'mobile-only-stack' : ''}`}>
          <div className="tools-hub-bar">
            {canUseContinuousPencil && (
              <button
                type="button"
                className={`tool-btn show-mobile-only-flex ${pencilMode === 'classic' ? 'pencil-badge-classic' : pencilMode === 'smart_template' ? 'pencil-badge-smart' : ''}`}
                title="Changer le mode Crayon continu (Désactivé -> Classique -> Crayon intelligent sur template)"
                onClick={cyclePencilMode}
              >
                {pencilMode === 'off' ? '✏️ Crayon OFF' : pencilMode === 'classic' ? '✏️ Crayon ON' : '🪄 Crayon Template'}
              </button>
            )}
            {((isPrivileged && (adminToolbarOpen || voidStripOpen)) || activeTemplate) && (
              <button
                type="button"
                className="tool-btn"
                title={toolsCollapsed ? 'Afficher les barres d outils' : 'Réduire les barres (bots et template restent actifs !)'}
                onClick={() => setToolsCollapsed((v) => !v)}
              >
                {toolsCollapsed
                  ? `🧰 Outils${botRunning ? ' · 🤖 ON' : ''}${activeTemplate ? ` · ${activeTemplateProgress.pct}%` : ''}`
                  : '🙈 Réduire'}
              </button>
            )}
            {pencilQueueCount > 0 && (
              <span style={{ fontSize: 11, color: '#fbbf24', fontFamily: 'var(--font-mono)', padding: '0 4px' }}>
                ⏳ {pencilQueueCount}/64
              </span>
            )}
            {ecoMode && (
              <button type="button" className="tool-btn" title="Mode Économie d'énergie actif" onClick={() => setEcoMode(false)}>
                🔋 Éco
              </button>
            )}
          </div>
      {/* Inline Admin Drawing Toolbar */}
      {!toolsCollapsed && isPrivileged && adminToolbarOpen && (
        <div className="admin-toolbar">
          {ADMIN_TOOLS.map((t) => (
            <button
              key={t.id}
              className={`tool-btn ${adminTool === t.id ? 'active' : ''}`}
              onClick={() => setAdminTool(t.id)}
            >
              {t.label}
            </button>
          ))}
          <label style={{ fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            Size:
            <input
              type="range"
              min={1}
              max={24}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              style={{ width: 64 }}
            />
          </label>
          <button
            className="tool-btn"
            onClick={() => {
              const undone = engine.undo();
              if (undone && undone.length > 0 && session) {
                backendService.adminBatchPixels(
                  undone.map((c) => ({ x: c.x, y: c.y, color: c.prevColor })),
                  session.username,
                  engine.pixels,
                  engine.width,
                  engine.height
                );
                requestRender();
                showToast(`Annulé (${undone.length} pixels)`);
              }
            }}
          >
            Undo
          </button>
          <button
            className="tool-btn"
            onClick={() => {
              const redone = engine.redo();
              if (redone && redone.length > 0 && session) {
                backendService.adminBatchPixels(
                  redone.map((c) => ({ x: c.x, y: c.y, color: c.newColor })),
                  session.username,
                  engine.pixels,
                  engine.width,
                  engine.height
                );
                requestRender();
                showToast(`Rétabli (${redone.length} pixels)`);
              }
            }}
          >
            Redo
          </button>
          <button
            className={`tool-btn ${showProtectedOverlay ? 'active' : ''}`}
            onClick={() => setShowProtectedOverlay((v) => !v)}
            title="Afficher ou masquer les zones protégées sur la toile"
          >
            👁️ Zones
          </button>

          {/* Ultra-easy 2-tap Corner A -> Corner B & quick square zone selector (works seamlessly on PC & mobile!) */}
          <button
            className={`tool-btn ${selectCornerA ? 'active' : ''}`}
            title="Placez votre curseur sur le 1er coin puis cliquez ici"
            onClick={() => {
              setSelectCornerA({ x: selectedX, y: selectedY });
              showToast(`📍 Coin A posé en (${selectedX}, ${selectedY}) · Déplacez vous puis cliquez sur Coin B !`);
            }}
          >
            {selectCornerA ? `📍 A (${selectCornerA.x},${selectCornerA.y})` : '📍 Coin A'}
          </button>
          {selectCornerA && (
            <button
              className="tool-btn"
              style={{ background: '#10b981', borderColor: '#10b981', color: '#fff' }}
              title="Fermer la sélection rectangulaire jusqu au curseur actuel"
              onClick={() => {
                const minX = Math.min(selectCornerA.x, selectedX);
                const minY = Math.min(selectCornerA.y, selectedY);
                const w = Math.abs(selectedX - selectCornerA.x) + 1;
                const h = Math.abs(selectedY - selectCornerA.y) + 1;
                const box = { x: minX, y: minY, w, h };
                engine.selection = box;
                setSelectionBox(box);
                setSelectCornerA(null);
                requestRender();
                showToast(`✅ Zone sélectionnée : ${w}×${h} (${(w * h).toLocaleString()} px)`);
              }}
            >
              📍 Coin B ({selectedX},{selectedY})
            </button>
          )}
          <button
            className="tool-btn"
            title="Sélectionner un carré 60×60 centré sur le curseur"
            onClick={() => {
              const x = Math.max(0, selectedX - 30);
              const y = Math.max(0, selectedY - 30);
              const w = Math.min(60, engine.width - x);
              const h = Math.min(60, engine.height - y);
              const box = { x, y, w, h };
              engine.selection = box;
              setSelectionBox(box);
              setSelectCornerA(null);
              requestRender();
              showToast(`📐 Carré ${w}×${h} sélectionné autour du curseur`);
            }}
          >
            📐 60×60
          </button>
          {selectionBox && (
            <>
              <button
                className="tool-btn"
                style={{ background: '#f59e0b', borderColor: '#f59e0b', color: '#111827', fontWeight: 800 }}
                title="Remettre toute la zone sélectionnée en blanc (chunks + pixels joueurs)"
                onClick={async () => {
                  const total = selectionBox.w * selectionBox.h;
                  if (!window.confirm(`🧹 Rollback en blanc de la zone (${selectionBox.x}, ${selectionBox.y}) ${selectionBox.w}×${selectionBox.h} (${total.toLocaleString()} pixels) ?`)) return;
                  const pts = engine.computeRectPoints(
                    selectionBox.x,
                    selectionBox.y,
                    selectionBox.x + selectionBox.w - 1,
                    selectionBox.y + selectionBox.h - 1,
                    31,
                    true
                  );
                  engine.applyBatch(pts, true);
                  // Clear local delta/meta inside box so inspector immediately shows original white canvas
                  for (let py = selectionBox.y; py < selectionBox.y + selectionBox.h; py++) {
                    for (let px = selectionBox.x; px < selectionBox.x + selectionBox.w; px++) {
                      const idx = py * engine.width + px;
                      deltaPixelsRef.current.delete(idx);
                      pixelMetaRef.current.delete(idx);
                    }
                  }
                  setPixelMetaTick((v) => v + 1);
                  requestRender();
                  if (session) {
                    const res = await backendService.adminClearRect(
                      selectionBox.x,
                      selectionBox.y,
                      selectionBox.w,
                      selectionBox.h,
                      engine.pixels,
                      engine.width,
                      engine.height,
                      session.username
                    );
                    addAuditLog('rollback_white_zone', `(${selectionBox.x},${selectionBox.y}) ${selectionBox.w}x${selectionBox.h} (${res.chunksUpdated} chunks, ${res.deltaCleared} deltas)`);
                    showToast(`🧹 Zone remise en blanc ! (${res.chunksUpdated} chunks, ${res.deltaCleared} px joueurs nettoyés)`);
                  }
                }}
              >
                🧹 Rollback blanc ({selectionBox.w}×{selectionBox.h})
              </button>
              <button
                className="tool-btn"
                style={{ background: '#0ea5e9', borderColor: '#0ea5e9', color: '#fff' }}
                onClick={() => {
                  const newReg: ProtectedRegion = {
                    id: `prot_${Date.now()}`,
                    name: `Zone (${selectionBox.x},${selectionBox.y})`,
                    description: 'Protégée directement depuis la toile',
                    shape: 'rect',
                    x: selectionBox.x,
                    y: selectionBox.y,
                    width: selectionBox.w,
                    height: selectionBox.h,
                    mode: 'admin_only',
                    active: true,
                    createdAt: new Date().toISOString(),
                  };
                  setProtectedRegions((prev) => [...prev, newReg]);
                  backendService.saveProtectedRegion(newReg);
                  setShowProtectedOverlay(true);
                  addAuditLog('protect_zone', `${newReg.name} ${newReg.width}x${newReg.height}`);
                  showToast(`🔒 Zone protégée (${selectionBox.w}×${selectionBox.h}) en ligne !`);
                }}
              >
                🔒 Protéger
              </button>
              <button
                className="tool-btn"
                onClick={() => {
                  engine.selection = selectionBox;
                  if (engine.copySelection() && engine.clipboard) {
                    setClipboard({ width: engine.clipboard.w, height: engine.clipboard.h, data: engine.clipboard.data });
                    showToast(`📋 Copié ${selectionBox.w}×${selectionBox.h}`);
                  }
                }}
              >
                📋 Copier
              </button>
              <button
                className="tool-btn"
                title="Annuler la sélection"
                onClick={() => {
                  engine.selection = null;
                  setSelectionBox(null);
                  setSelectCornerA(null);
                  requestRender();
                }}
              >
                ✕
              </button>
            </>
          )}
          {regionUnderCursor && (
            <button
              className="tool-btn"
              style={{ background: '#ef4444', borderColor: '#ef4444', color: '#fff' }}
              onClick={() => {
                setProtectedRegions((prev) => prev.filter((r) => r.id !== regionUnderCursor.id));
                backendService.deleteProtectedRegion(regionUnderCursor.id);
                addAuditLog('unprotect_zone', regionUnderCursor.name);
                showToast(`Zone "${regionUnderCursor.name}" déprotégée !`);
              }}
            >
              🔓 Déprotéger "{regionUnderCursor.name}"
            </button>
          )}
          {clipboard && (
            <button
              className="tool-btn"
              onClick={() => {
                const pasted = engine.pasteClipboard(selectedX, selectedY);
                if (pasted.length > 0 && session) {
                  backendService.adminBatchPixels(
                    pasted.map((c) => ({ x: c.x, y: c.y, color: c.newColor })),
                    session.username
                  );
                }
                showToast(`Pasted at (${selectedX}, ${selectedY})`);
              }}
            >
              Paste
            </button>
          )}
        </div>
      )}

      {/* Owner 1-Click Quick VOID Control Strip directly on the canvas */}
      {!toolsCollapsed && isPrivileged && voidStripOpen && (
        <div
          className="admin-toolbar void-strip"
          data-tick={voidStatusTick}
          style={{
            borderColor: 'rgba(239, 68, 68, 0.65)',
          }}
        >
          <strong style={{ fontSize: 12, color: '#f87171' }}>
            🕳️ VOID ({selectedX}, {selectedY})
          </strong>
          <select
            className="select"
            style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
            value={quickVoidMode}
            onChange={(e) => setQuickVoidMode(e.target.value as typeof quickVoidMode)}
          >
            <option value="organic">Organique</option>
            <option value="tentacles">Tentacules</option>
            <option value="circular">Circulaire</option>
            <option value="waves">Vagues</option>
            <option value="irregular">Irrégulier</option>
            <option value="random">Aléatoire</option>
            <option value="multi">Multi points</option>
          </select>
          <select
            className="select"
            style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
            value={quickVoidSize}
            onChange={(e) => setQuickVoidSize(Number(e.target.value))}
          >
            <option value={500}>Petit (500 px)</option>
            <option value={2500}>Moyen (2 500 px)</option>
            <option value={10000}>Massif (10 000 px)</option>
            <option value={30000}>Apocalypse (30 000 px)</option>
          </select>
          <select
            className="select"
            style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
            value={quickVoidColor}
            onChange={(e) => setQuickVoidColor(Number(e.target.value))}
          >
            <option value={27}>Noir (#000000)</option>
            <option value={0}>Bordeaux (#6D001A)</option>
            <option value={18}>Violet sombre (#811E9F)</option>
            <option value={2}>Rouge feu (#FF4500)</option>
            <option value={31}>Blanc (#FFFFFF)</option>
          </select>
          <button
            className="tool-btn active"
            onClick={() => {
              voidEngine.start(
                {
                  mode: quickVoidMode,
                  colorIdx: quickVoidColor,
                  originX: selectedX,
                  originY: selectedY,
                  maxPixels: quickVoidSize,
                  pixelsPerSec: quickVoidSize >= 10000 ? 450 : 180,
                  respectProtected: true,
                },
                engine
              );
              setVoidStatusTick((v) => v + 1);
              addAuditLog('void_quick_start', `${quickVoidMode} (${quickVoidSize} px) at (${selectedX},${selectedY})`);
              showToast(`🕳️ VOID lancé en (${selectedX}, ${selectedY}) !`);
            }}
          >
            ▶ Lancer ici
          </button>
          {voidEngine.running && (
            <>
              <button
                className="tool-btn"
                onClick={() => {
                  if (voidEngine.paused) voidEngine.resume();
                  else voidEngine.pause();
                  setVoidStatusTick((v) => v + 1);
                }}
              >
                {voidEngine.paused ? '▶ Reprendre' : '⏸ Pause'}
              </button>
              <button
                className="tool-btn"
                style={{ background: '#ef4444', borderColor: '#ef4444', color: '#fff' }}
                onClick={() => {
                  voidEngine.stop();
                  setVoidStatusTick((v) => v + 1);
                  showToast('VOID arrêté');
                }}
              >
                ⏹ Stop
              </button>
            </>
          )}
          {voidEngine.affectedHistory.length > 0 && (
            <button
              className="tool-btn"
              onClick={() => {
                const restoredList = voidEngine.affectedHistory.map((h) => ({ x: h.x, y: h.y, color: h.prevColor }));
                const count = voidEngine.restoreAll(engine);
                if (session) backendService.adminBatchPixels(restoredList, session.username, engine.pixels, engine.width, engine.height);
                requestRender();
                setVoidStatusTick((v) => v + 1);
                showToast(`↩️ ${count} pixels restaurés !`);
              }}
            >
              ↩ Restaurer ({voidEngine.affectedHistory.length})
            </button>
          )}
          <button className="tool-btn" onClick={() => setVoidStripOpen(false)}>✕</button>
        </div>
      )}

      {/* Floating Compact Template Bar (single clean row on PC, expandable secondary controls, zero orphan buttons!) */}
      {!toolsCollapsed && activeTemplate && (() => {
        const pct = activeTemplateProgress.pct;
        return (
          <>
          <div
            className="admin-toolbar template-strip"
            style={{
              borderColor: pct === 100 ? 'rgba(16, 185, 129, 0.7)' : 'rgba(14, 165, 233, 0.55)',
            }}
          >
            <strong className="tpl-strip-title" style={{ fontSize: 12 }}>
              {pct === 100 ? '✅' : '🖼️'} {activeTemplate.name} ({pct}% · {activeTemplateProgress.remaining.toLocaleString('fr-FR')} rest.)
            </strong>
            <button
              className={`tool-btn ${activeTemplate.locked ? 'active' : ''}`}
              title={activeTemplate.locked ? 'Position verrouillée (cliquer pour déverrouiller)' : 'Verrouiller la position du template'}
              onClick={() => setTemplates((p) => p.map((t) => (t.id === activeTemplate.id ? { ...t, locked: !t.locked } : t)))}
            >
              {activeTemplate.locked ? '🔒' : '🔓'}
            </button>
            <button
              className="tool-btn"
              title="Centrer la caméra sur ce template"
              onClick={() => jumpTo(activeTemplate.x + Math.floor(activeTemplate.width / 2), activeTemplate.y + Math.floor(activeTemplate.height / 2), 10)}
            >
              📍 Voir
            </button>
            <button
              className={`tool-btn ${autoPickTemplateColor ? 'active' : ''}`}
              title="Sélectionne automatiquement la bonne couleur du template quand vous touchez une case"
              onClick={() => {
                setAutoPickTemplateColor((v) => !v);
                showToast(!autoPickTemplateColor ? '🎨 Couleur auto activée : touchez une case du template !' : 'Couleur auto désactivée');
              }}
            >
              🎨 Auto {autoPickTemplateColor ? 'ON' : 'OFF'}
            </button>
            <button
              className="tool-btn"
              title="Placer le coin du template sur votre curseur actuel"
              onClick={() =>
                setTemplates((prev) =>
                  prev.map((t) => (t.id === activeTemplate.id ? { ...t, x: selectedX, y: selectedY } : t))
                )
              }
            >
              🎯 Ici
            </button>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={activeTemplate.opacity}
              title="Opacité du template"
              onChange={(e) =>
                setTemplates((p) => p.map((t) => (t.id === activeTemplate.id ? { ...t, opacity: Number(e.target.value) } : t)))
              }
              style={{ width: 54 }}
            />
            {canUseBots && (
              <button
                className={`tool-btn ${botStripOpen || botRunning ? 'active' : ''}`}
                style={botRunning ? { background: '#8b5cf6', borderColor: '#8b5cf6', color: '#fff' } : undefined}
                title={isPrivileged ? 'Configurer les bots d aide sur ce template' : 'Activer votre bot lent d aide sur ce template'}
                onClick={() => setBotStripOpen((v) => !v)}
              >
                🤖 Bots{botRunning ? ' ON' : ''}
              </button>
            )}
            <button
              className={`tool-btn ${tplBarExpanded ? 'active' : ''}`}
              title="Afficher les réglages détaillés (position X/Y, flèches, mode, appliquer)"
              onClick={() => setTplBarExpanded((v) => !v)}
            >
              {tplBarExpanded ? '▴ Réduire' : '▾ Réglages'}
            </button>
            <button
              className="tool-btn"
              onClick={() => {
                setTemplates((p) => p.map((t) => (t.id === activeTemplate.id ? { ...t, visible: false } : t)));
                showToast('Template masqué (réactivable dans 🖼️ Templates)');
              }}
              title="Masquer le template"
            >
              🙈
            </button>
            <button
              className="tool-btn"
              style={{ background: '#ef4444', borderColor: '#ef4444', color: '#fff' }}
              onClick={() => {
                if (window.confirm(`Supprimer le template "${activeTemplate.name}" ?`)) {
                  setTemplates((p) => p.filter((t) => t.id !== activeTemplate.id));
                  setActiveTemplateId(null);
                  showToast('Template supprimé');
                }
              }}
              title="Supprimer définitivement ce template"
            >
              🗑️
            </button>
          </div>
          {tplBarExpanded && (
            <div className="admin-toolbar template-strip-sub" style={{ borderColor: 'rgba(14, 165, 233, 0.38)' }}>
              <select
                className="select"
                style={{ width: 'auto', padding: '3px 6px', fontSize: 11.5 }}
                aria-label="Mode d affichage du template"
                value={activeTemplate.displayMode ?? 'all'}
                onChange={(e) => setTemplates((p) => p.map((t) => (t.id === activeTemplate.id ? { ...t, displayMode: e.target.value as TemplateDisplayMode } : t)))}
              >
                <option value="all">Complet</option>
                <option value="missing">Manquants</option>
                <option value="errors">Erreurs</option>
                <option value="outline">Contour</option>
              </select>
              <button
                className="tool-btn"
                onClick={() => setTplStep((s) => (s === 1 ? 10 : 1))}
                title="Pas de déplacement (1 px ou 10 px)"
              >
                {tplStep}px
              </button>
              <button className="tool-btn" disabled={Boolean(activeTemplate.locked)} onClick={() => setTemplates((p) => p.map((t) => (t.id === activeTemplate.id ? { ...t, x: t.x - tplStep } : t)))}>←</button>
              <button className="tool-btn" disabled={Boolean(activeTemplate.locked)} onClick={() => setTemplates((p) => p.map((t) => (t.id === activeTemplate.id ? { ...t, y: t.y - tplStep } : t)))}>↑</button>
              <button className="tool-btn" disabled={Boolean(activeTemplate.locked)} onClick={() => setTemplates((p) => p.map((t) => (t.id === activeTemplate.id ? { ...t, y: t.y + tplStep } : t)))}>↓</button>
              <button className="tool-btn" disabled={Boolean(activeTemplate.locked)} onClick={() => setTemplates((p) => p.map((t) => (t.id === activeTemplate.id ? { ...t, x: t.x + tplStep } : t)))}>→</button>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, color: 'var(--text-muted)' }}>
                X
                <input
                  type="number"
                  min={0}
                  max={engine.width - 1}
                  disabled={Boolean(activeTemplate.locked)}
                  value={activeTemplate.x}
                  aria-label="Coordonnée X du template"
                  onChange={(e) => {
                    const nx = Math.max(0, Math.min(engine.width - 1, Math.floor(Number(e.target.value) || 0)));
                    setTemplates((p) => p.map((t) => (t.id === activeTemplate.id ? { ...t, x: nx } : t)));
                  }}
                  style={{
                    width: 54,
                    padding: '3px 5px',
                    borderRadius: 6,
                    border: '1px solid var(--border)',
                    background: 'var(--surface-solid)',
                    color: 'var(--text)',
                    fontSize: 11.5,
                    fontFamily: 'var(--font-mono)',
                  }}
                />
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, color: 'var(--text-muted)' }}>
                Y
                <input
                  type="number"
                  min={0}
                  max={engine.height - 1}
                  disabled={Boolean(activeTemplate.locked)}
                  value={activeTemplate.y}
                  aria-label="Coordonnée Y du template"
                  onChange={(e) => {
                    const ny = Math.max(0, Math.min(engine.height - 1, Math.floor(Number(e.target.value) || 0)));
                    setTemplates((p) => p.map((t) => (t.id === activeTemplate.id ? { ...t, y: ny } : t)));
                  }}
                  style={{
                    width: 54,
                    padding: '3px 5px',
                    borderRadius: 6,
                    border: '1px solid var(--border)',
                    background: 'var(--surface-solid)',
                    color: 'var(--text)',
                    fontSize: 11.5,
                    fontFamily: 'var(--font-mono)',
                  }}
                />
              </label>
              <button
                className="tool-btn"
                title="Copier les coordonnées exactes X, Y"
                onClick={() => {
                  const coords = `${activeTemplate.x}, ${activeTemplate.y}`;
                  navigator.clipboard?.writeText(coords).catch(() => {});
                  showToast(`📋 Coordonnées copiées : ${coords}`);
                }}
              >
                📋 Pos.
              </button>
              <button
                className="tool-btn"
                title="Coller des coordonnées exactes (ex. 1420, 890)"
                onClick={() => {
                  const raw = window.prompt('Coordonnées exactes du template (format X, Y) :', `${activeTemplate.x}, ${activeTemplate.y}`);
                  if (!raw) return;
                  const nums = raw.match(/\d+/g);
                  if (!nums || nums.length < 2) {
                    showToast('Format attendu : X, Y (ex. 1420, 890)');
                    return;
                  }
                  const nx = Math.max(0, Math.min(engine.width - 1, Number(nums[0])));
                  const ny = Math.max(0, Math.min(engine.height - 1, Number(nums[1])));
                  setTemplates((p) => p.map((t) => (t.id === activeTemplate.id ? { ...t, x: nx, y: ny } : t)));
                  jumpTo(nx + Math.floor(activeTemplate.width / 2), ny + Math.floor(activeTemplate.height / 2), 10);
                  showToast(`📌 Template aligné exactement en (${nx}, ${ny}) !`);
                }}
              >
                📌 X,Y
              </button>
              {isPrivileged && (
                <>
                  <button
                    className="tool-btn active"
                    onClick={() => {
                      if (window.confirm(`Appliquer "${activeTemplate.name}" en (${activeTemplate.x}, ${activeTemplate.y}) ?`)) {
                        handleAdminApplyTemplate(activeTemplate, false);
                      }
                    }}
                  >
                    ⚡ Appliquer
                  </button>
                  <button
                    className="tool-btn"
                    style={{ background: '#0ea5e9', borderColor: '#0ea5e9', color: '#fff' }}
                    onClick={() => {
                      if (window.confirm(`Appliquer "${activeTemplate.name}" ET protéger sa zone ?`)) {
                        handleAdminApplyTemplate(activeTemplate, true);
                      }
                    }}
                  >
                    ⚡🔒 + Protéger
                  </button>
                </>
              )}
            </div>
          )}
          </>
        );
      })()}

      {/* Template Helper Bots Strip (Owner = full configurable; Granted Player = intentionally slow 1px/cooldown bot) */}
      {!toolsCollapsed && canUseBots && activeTemplate && botStripOpen && (() => {
        const remaining = activeTemplateProgress.remaining;
        return (
          <div
            className="admin-toolbar bot-strip"
            style={{
              borderColor: botRunning ? 'rgba(139, 92, 246, 0.85)' : 'rgba(139, 92, 246, 0.45)',
            }}
          >
            <strong style={{ fontSize: 12, color: '#c4b5fd' }}>
              {isPrivileged ? `🤖 Bots (${remaining.toLocaleString('fr-FR')} restants)` : `🤖 Bot lent (${remaining.toLocaleString('fr-FR')} restants)`}
            </strong>
            <button
              className={`tool-btn ${botRunning ? '' : 'active'}`}
              style={botRunning ? { background: '#ef4444', borderColor: '#ef4444', color: '#fff' } : { background: '#8b5cf6', borderColor: '#8b5cf6', color: '#fff' }}
              onClick={() => {
                if (botRunning) {
                  setBotRunning(false);
                  showToast('🤖 Bots en pause');
                } else {
                  setBotRunning(true);
                  const stratLabel = BOT_STRATEGIES.find((s) => s.id === botStrategy)?.label ?? botStrategy;
                  showToast(
                    isPrivileged
                      ? `🤖 Bots lancés (${botPower} px/s · ${stratLabel}) sur "${activeTemplate.name}" !`
                      : `🤖 Bot lent activé sur "${activeTemplate.name}" (1 pixel par délai) !`
                  );
                }
              }}
            >
              {botRunning ? '⏸ Pause' : botPlacedCount > 0 ? '▶ Reprendre' : '▶ Lancer'}
            </button>
            {isPrivileged ? (
              <>
                <select
                  className="select"
                  style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                  value={botPower}
                  aria-label="Puissance des bots Owner"
                  onChange={(e) => setBotPower(Number(e.target.value) as OwnerBotPower)}
                >
                  {OWNER_BOT_POWERS.map((pw) => (
                    <option key={pw} value={pw}>
                      ⚡ {pw.toLocaleString('fr-FR')} px/s
                    </option>
                  ))}
                </select>
                <select
                  className="select"
                  style={{ width: 'auto', maxWidth: 195, padding: '4px 8px', fontSize: 12 }}
                  value={botStrategy}
                  aria-label="Stratégie de placement des bots"
                  onChange={(e) => setBotStrategy(e.target.value as BotStrategyId)}
                >
                  {BOT_STRATEGIES.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label}
                    </option>
                  ))}
                </select>
                <button
                  className={`tool-btn ${botGuardMode ? 'active' : ''}`}
                  title="Si activé, les bots restent en veille à 100 % et réparent automatiquement les pixels modifiés"
                  onClick={() => setBotGuardMode((v) => !v)}
                >
                  🛡️ Garde {botGuardMode ? 'ON' : 'OFF'}
                </button>
                {remaining > 0 && (
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                    ~{remaining / botPower < 60
                      ? `${Math.ceil(remaining / botPower)}s`
                      : `${Math.floor(remaining / botPower / 60)}m${String(Math.ceil((remaining / botPower) % 60)).padStart(2, '0')}s`}
                  </span>
                )}
              </>
            ) : (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                1 px / délai (mode lent)
              </span>
            )}
            {botPlacedCount > 0 && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }} title="Pixels confirmés par Firebase et débit réel">
                ✓{botConfirmedCount.toLocaleString('fr-FR')} px{botRunning && botLiveRate > 0 ? ` · ${botLiveRate} px/s` : ''}
              </span>
            )}
            <button className="tool-btn" onClick={() => setBotStripOpen(false)} title="Masquer la barre bots">
              ✕
            </button>
          </div>
        );
      })()}
        </div>
      )}

      {/* Left Floating Navigation Rail (grouped cleanly above the bottom-left inspector) */}
      <nav className="side-controls-left" aria-label="Navigation principale">
        <button className={`btn btn-icon ${activeModal === 'chat' ? 'is-active' : ''}`} data-tip="Tchat en direct" title="Tchat en direct" aria-label="Tchat en direct" onClick={() => setActiveModal('chat')}>💬</button>
        <button className={`btn btn-icon ${activeModal === 'templates' ? 'is-active' : ''}`} data-tip="Templates HD" title="Modèles Haute Fidélité" aria-label="Modèles Haute Fidélité" onClick={() => setActiveModal('templates')}>🖼️</button>
        <button className={`btn btn-icon ${activeModal === 'pantheon' ? 'is-active' : ''}`} data-tip="Panthéon" title="Panthéon des Saisons" aria-label="Panthéon des Saisons" onClick={() => setActiveModal('pantheon')}>🏆</button>
        <button className={`btn btn-icon ${activeModal === 'stats' ? 'is-active' : ''}`} data-tip="Statistiques" title="Statistiques & Classement" aria-label="Statistiques et Classement" onClick={() => setActiveModal('stats')}>📊</button>
        <button className={`btn btn-icon ${activeModal === 'communities' ? 'is-active' : ''}`} data-tip="Guildes" title="Guildes & Communautés" aria-label="Guildes et Communautés" onClick={() => setActiveModal('communities')}>🚩</button>
        <button className={`btn btn-icon ${activeModal === 'timelapse' ? 'is-active' : ''}`} data-tip="Timelapse" title="Timelapse & Export vidéo/PNG" aria-label="Timelapse" onClick={() => setActiveModal('timelapse')}>⏱️</button>
        <span className="dock-sep hide-mobile" aria-hidden="true" />
        <button className={`btn btn-icon ${activeModal === 'report' ? 'is-active' : ''}`} data-tip="Signaler" title="Signaler un abus / Ticket" aria-label="Signaler un abus" onClick={() => setActiveModal('report')}>🛡️</button>
        <button className={`btn btn-icon ${activeModal === 'legal' ? 'is-active' : ''}`} data-tip="Mentions légales" title="Mentions légales et fonctionnement" aria-label="Mentions légales" onClick={() => setActiveModal('legal')}>⚖️</button>
        <button className={`btn btn-icon ${activeModal === 'settings' ? 'is-active' : ''}`} data-tip="Paramètres" title="Paramètres & Thème" aria-label="Paramètres" onClick={() => setActiveModal('settings')}>⚙️</button>
      </nav>

      {/* Right Zoom & View Controls */}
      <div className="side-controls-right">
        <button
          className="btn btn-icon"
          title="Zoomer"
          aria-label="Zoomer"
          onClick={() => {
            engine.zoomAt(window.innerWidth / 2, window.innerHeight / 2, window.innerWidth, window.innerHeight, 1.35);
            setZoomLevel(engine.zoom);
          }}
        >
          +
        </button>
        <button
          className="btn btn-icon"
          title="Dézoomer"
          aria-label="Dézoomer"
          onClick={() => {
            engine.zoomAt(window.innerWidth / 2, window.innerHeight / 2, window.innerWidth, window.innerHeight, 0.75);
            setZoomLevel(engine.zoom);
          }}
        >
          −
        </button>
        <button className="btn btn-icon" title="Centrer la toile" aria-label="Centrer la toile" onClick={() => jumpTo(engine.width / 2, engine.height / 2, 10)}>
          ⌖
        </button>
        <button className={`btn btn-icon ${showGrid ? 'is-active' : ''}`} title="Afficher la grille (G)" aria-label="Afficher la grille" onClick={() => setShowGrid((g) => !g)}>
          #
        </button>
        <button className={`btn btn-icon ${showMinimap ? 'is-active' : ''}`} title="Afficher la minicarte" aria-label="Afficher la minicarte" onClick={() => setShowMinimap((m) => !m)}>
          🗺️
        </button>
      </div>

      {/* Pixel Inspector (PC docked bottom-left glass card + mobile 2-line chip) */}
      {settings.historyPublic && (() => {
        const curColor = engine.getPixel(selectedX, selectedY);
        const timeInfo = lastPixelInfo ? formatPixelTime(lastPixelInfo.t) : null;
        return (
          <div className={`inspector-card ${lastPixelInfo ? 'has-author' : ''}`}>
            <div className="inspector-head">
              <span className="swatch-mini" style={{ background: PALETTE_HEX[curColor] }} />
              <strong className="inspector-coords">({selectedX}, {selectedY})</strong>
              <span className="inspector-color-name">{PALETTE_NAMES[curColor]}</span>
              <button
                type="button"
                className="inspector-pick-btn hide-mobile"
                title={`Prélever cette couleur (${PALETTE_NAMES[curColor]})`}
                aria-label="Prélever cette couleur"
                onClick={() => {
                  pickPaletteColor(curColor);
                  showToast(`💧 Couleur prélevée : ${PALETTE_NAMES[curColor]}`);
                }}
              >
                💧
              </button>
            </div>
            {lastPixelInfo ? (
              <div className="inspector-meta">
                <span className="inspector-author" title={`Placé par ${lastPixelInfo.u}`}>
                  👤 <strong>{lastPixelInfo.u}</strong>
                </span>
                {isPrivileged && timeInfo && (
                  <span className="inspector-time" title={timeInfo.full}>
                    🕒 <span className="hide-mobile">{timeInfo.full}{timeInfo.relative ? ` (${timeInfo.relative})` : ''}</span>
                    <span className="show-mobile-only">{timeInfo.short}</span>
                  </span>
                )}
              </div>
            ) : (
              <div className="inspector-empty">Toile vierge (pixel d'origine)</div>
            )}
          </div>
        );
      })()}

      {/* Minimap (docked bottom-right on PC with header & zoom badge) */}
      {showMinimap && (
        <div className="minimap-box">
          <div className="minimap-head">
            <span>🗺️ Minicarte</span>
            <span className="minimap-zoom-tag">{zoomLevel.toFixed(1)}×</span>
          </div>
          <canvas
            ref={minimapRef}
            className="minimap-canvas"
            title="Cliquer pour naviguer rapidement"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const rx = (e.clientX - rect.left) / rect.width;
              const ry = (e.clientY - rect.top) / rect.height;
              jumpTo(rx * engine.width, ry * engine.height, Math.max(engine.zoom, 6));
            }}
          />
        </div>
      )}

      {/* Bottom Authentic r/place Placement Dock */}
      <div className="bottom-dock">
        {!paletteOpen ? (
          (() => {
            const inCooldown = cooldown > 0 && !isPrivileged;
            const totalCd = Math.max(
              1,
              typeof session?.customCooldownSeconds === 'number' ? session.customCooldownSeconds : settings.cooldownSeconds
            );
            const cdPct = inCooldown ? Math.max(0, Math.min(100, ((totalCd - cooldown) / totalCd) * 100)) : 100;
            return (
              <button
                className={`place-cta ${inCooldown ? 'cooldown' : ''}`}
                onClick={() => {
                  if (!session) {
                    setActiveModal('auth');
                    return;
                  }
                  setPaletteOpen(true);
                }}
              >
                {inCooldown && <span className="place-cta-cd-fill" style={{ width: `${cdPct}%` }} aria-hidden="true" />}
                <span className="place-cta-inner">
                  {session && !inCooldown && (
                    <span className="place-cta-swatch" style={{ background: PALETTE_HEX[selectedColor] }} aria-hidden="true" />
                  )}
                  <span>
                    {inCooldown
                      ? `Prochain pixel dans ${formatTimer(cooldown)}`
                      : session
                      ? 'Placer un pixel'
                      : 'Connectez-vous pour placer'}
                  </span>
                  {session && !inCooldown && <span className="kbd-hint">Espace</span>}
                </span>
              </button>
            );
          })()
        ) : (
          <div className={`palette-panel ${paletteExpanded ? 'palette-expanded' : ''}`}>
            {(() => {
              const displayIdx = hoveredColor !== null ? hoveredColor : selectedColor;
              const rgb = PALETTE_RGB[displayIdx] ?? { r: 255, g: 255, b: 255 };
              const q = paletteSearch.trim().toLowerCase();
              let list: number[];
              if (q) {
                list = [];
                for (let i = 0; i < PALETTE_HEX.length; i++) {
                  if (
                    String(i) === q ||
                    PALETTE_HEX[i].toLowerCase().includes(q) ||
                    PALETTE_NAMES[i].toLowerCase().includes(q)
                  ) {
                    list.push(i);
                  }
                }
              } else if (paletteTab === 'classic32') {
                list = Array.from({ length: CLASSIC_PALETTE_COUNT }, (_, i) => i);
              } else if (paletteTab === 'ext64') {
                list = Array.from({ length: EXTENDED_64_COUNT }, (_, i) => i);
              } else if (paletteTab === 'recent') {
                list = recentColors;
              } else if (paletteTab === 'fav') {
                list = favoriteColors;
              } else if (paletteTab === 'all') {
                list = Array.from({ length: PALETTE_HEX.length }, (_, i) => i);
              } else {
                const fam = PALETTE_FAMILIES.find((f) => f.id === paletteTab);
                list = fam ? [...fam.indices] : Array.from({ length: PALETTE_HEX.length }, (_, i) => i);
              }
              const isDenseGrid = list.length > 48;
              return (
                <>
                  <div className="palette-header-bar">
                    <div className="palette-selected-info">
                      <span className="swatch-mini swatch-lg" style={{ background: PALETTE_HEX[displayIdx] }} />
                      <strong className="palette-color-label">
                        {PALETTE_NAMES[displayIdx]}
                      </strong>
                      <button
                        type="button"
                        className="btn btn-sm palette-hex-btn"
                        title="Copier le code HEX"
                        onClick={() => {
                          navigator.clipboard?.writeText(PALETTE_HEX[selectedColor]).catch(() => {});
                          showToast(`📋 ${PALETTE_HEX[selectedColor]} (#${selectedColor}) copié`);
                        }}
                      >
                        {PALETTE_HEX[displayIdx]} · #{displayIdx}
                      </button>
                      <span className="hide-mobile" style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: 10.5, whiteSpace: 'nowrap' }}>
                        rgb({rgb.r}, {rgb.g}, {rgb.b})
                      </span>
                    </div>
                    <div className="palette-header-tools">
                      <button
                        type="button"
                        className="btn btn-sm"
                        title="Pipette : prélever la couleur du pixel sélectionné sur la toile"
                        onClick={() => {
                          const picked = engine.getPixel(selectedX, selectedY);
                          pickPaletteColor(picked);
                          showToast(`💧 Pipette : ${PALETTE_NAMES[picked]} (${PALETTE_HEX[picked]})`);
                        }}
                      >
                        💧
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        title={favoriteColors.includes(selectedColor) ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                        onClick={() => toggleFavoriteColor(selectedColor)}
                        style={favoriteColors.includes(selectedColor) ? { color: '#fbbf24' } : undefined}
                      >
                        {favoriteColors.includes(selectedColor) ? '★' : '☆'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        title={paletteExpanded ? 'Réduire la grille' : 'Agrandir la grille'}
                        onClick={() => setPaletteExpanded((v) => !v)}
                      >
                        {paletteExpanded ? '▾' : '▴'}
                      </button>
                      <button className="btn btn-sm" onClick={() => setPaletteOpen(false)} aria-label="Fermer la palette">✕</button>
                    </div>
                  </div>
                  {/* v45.1 PC/Mobile Search + Count Badge + Wrapping Family Tabs */}
                  <div className="palette-search-row">
                    <input
                      type="search"
                      className="input"
                      value={paletteSearch}
                      onChange={(e) => setPaletteSearch(e.target.value)}
                      placeholder="Rechercher : rouge, or, #E60012, 65..."
                      aria-label="Rechercher une couleur"
                      style={{ padding: '4px 9px', fontSize: 11.5, height: 28, flex: 1 }}
                    />
                    <span className="palette-count-pill">{list.length} {list.length > 1 ? 'couleurs' : 'couleur'}</span>
                    {paletteSearch && (
                      <button type="button" className="btn btn-sm" onClick={() => setPaletteSearch('')}>✕</button>
                    )}
                  </div>
                  {/* v48 Quick-Access Strip (Recent + Favorites always 1 tap away) */}
                  {!q && (recentColors.length > 0 || favoriteColors.length > 0) && (
                    <div className="palette-quick-strip" aria-label="Accès rapide couleurs récentes et favorites">
                      <span className="palette-quick-label">⚡ Rapide</span>
                      <div className="palette-quick-swatches">
                        {Array.from(new Set([...favoriteColors.slice(0, 6), ...recentColors.slice(0, 8)])).slice(0, 12).map((idx) => (
                          <button
                            key={`q_${idx}`}
                            type="button"
                            className={`palette-quick-dot ${selectedColor === idx ? 'selected' : ''}`}
                            style={{ background: PALETTE_HEX[idx] }}
                            title={`${PALETTE_NAMES[idx]} (${PALETTE_HEX[idx]})`}
                            onClick={() => pickPaletteColor(idx)}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="palette-family-tabs">
                    <button type="button" className={`palette-tab-btn ${paletteTab === 'all' ? 'active' : ''}`} onClick={() => setPaletteTab('all')}>
                      🎨 256
                    </button>
                    <button type="button" className={`palette-tab-btn ${paletteTab === 'ext64' ? 'active' : ''}`} onClick={() => setPaletteTab('ext64')}>
                      64
                    </button>
                    <button type="button" className={`palette-tab-btn ${paletteTab === 'classic32' ? 'active' : ''}`} onClick={() => setPaletteTab('classic32')}>
                      32
                    </button>
                    <button type="button" className={`palette-tab-btn ${paletteTab === 'recent' ? 'active' : ''}`} onClick={() => setPaletteTab('recent')}>
                      🕒
                    </button>
                    <button type="button" className={`palette-tab-btn ${paletteTab === 'fav' ? 'active' : ''}`} onClick={() => setPaletteTab('fav')}>
                      ⭐{favoriteColors.length > 0 ? ` ${favoriteColors.length}` : ''}
                    </button>
                    {PALETTE_FAMILIES.map((fam) => (
                      <button
                        key={fam.id}
                        type="button"
                        className={`palette-tab-btn ${paletteTab === fam.id ? 'active' : ''}`}
                        onClick={() => setPaletteTab(fam.id)}
                        title={fam.label}
                      >
                        {fam.icon} {fam.label}
                      </button>
                    ))}
                  </div>
                  <div
                    className={`palette-grid ${isDenseGrid ? 'palette-grid-dense' : 'palette-grid-roomy'}`}
                    onMouseLeave={() => setHoveredColor(null)}
                  >
                    {list.length === 0 ? (
                      <div style={{ gridColumn: '1 / -1', fontSize: 11.5, color: 'var(--text-muted)', padding: '6px 4px', textAlign: 'center' }}>
                        {q ? `Aucune couleur trouvée pour « ${paletteSearch} ».` : paletteTab === 'fav' ? 'Touchez ☆ en haut pour ajouter une couleur en favori.' : 'Aucune couleur récente.'}
                      </div>
                    ) : (
                      list.map((idx) => {
                        const hex = PALETTE_HEX[idx];
                        const isDisabled = effectiveDisabledColors.has(idx);
                        return (
                          <button
                            key={`${paletteTab}_${idx}`}
                            type="button"
                            className={`color-swatch ${selectedColor === idx ? 'selected' : ''} ${isDisabled ? 'disabled' : ''}`}
                            style={{ background: hex }}
                            title={`#${idx} ${PALETTE_NAMES[idx]} (${hex})`}
                            disabled={isDisabled}
                            onMouseEnter={() => setHoveredColor(idx)}
                            onClick={() => pickPaletteColor(idx)}
                          />
                        );
                      })
                    )}
                  </div>
                </>
              );
            })()}
            <div className="palette-actions">
              <button className="btn palette-cancel-btn" onClick={() => setPaletteOpen(false)}>Annuler</button>
              <button
                className="btn btn-primary palette-confirm-btn"
                disabled={cooldown > 0 && !isPrivileged}
                onClick={handleConfirmPlace}
              >
                {cooldown > 0 && !isPrivileged ? `Attente ${formatTimer(cooldown)}` : '✓ Placer le pixel'}
                {(cooldown <= 0 || isPrivileged) && <span className="kbd-hint">Espace</span>}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Precision Mobile Loupe (9x9, strictly pointer-events: none!) */}
      {loupeEnabled && loupePos && (
        <PrecisionLoupe
          engine={engine}
          x={loupePos.x}
          y={loupePos.y}
          anchorClientX={loupePos.clientX}
          anchorClientY={loupePos.clientY}
          activeTemplate={activeTemplate}
          tick={pixelMetaTick}
        />
      )}

      {/* Immersion Mode minimal exit & PNG capture bar */}
      {immersionMode && (
        <div className="immersion-exit-bar">
          <button
            type="button"
            className="btn btn-sm"
            title="Télécharger une capture PNG de la vue actuelle"
            onClick={() => {
              const cvs = canvasRef.current;
              if (!cvs) return;
              const a = document.createElement('a');
              a.href = cvs.toDataURL('image/png');
              a.download = `rplace_capture_${selectedX}_${selectedY}.png`;
              a.click();
              showToast('📸 Capture PNG téléchargée !');
            }}
          >
            📸 Capture PNG
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => setImmersionMode(false)}
          >
            👁️ Quitter l'immersion
          </button>
        </div>
      )}

      {/* Toast (ordinary toasts click-through; important alerts dismissible) */}
      {toast && (() => {
        const important = /[⚠️❌🛑🎉]/.test(toast) || toast.length > 75;
        return (
          <div className={`toast ${important ? 'toast-important' : ''}`} role="status" aria-live="polite">
            <span>{toast}</span>
            {important && (
              <button
                type="button"
                className="toast-close-btn"
                aria-label="Fermer la notification"
                onClick={() => setToast(null)}
              >
                ✕
              </button>
            )}
          </div>
        );
      })()}

      {/* Owner Live Alert Popup */}
      {ownerAlertPopup && (
        <div
          className="modal-backdrop"
          onClick={() => {
            setOwnerAlertPopup(null);
            backendService.acknowledgeOwnerAlert();
          }}
        >
          <div className="modal-card" style={{ width: 'min(440px, 100%)', borderColor: 'rgba(255, 69, 0, 0.65)' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>🔔 Alerte du propriétaire</strong>
              <button
                className="btn btn-sm"
                onClick={() => {
                  setOwnerAlertPopup(null);
                  backendService.acknowledgeOwnerAlert();
                }}
              >
                ✕
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ fontSize: 14, lineHeight: 1.5 }}>{ownerAlertPopup}</div>
              <button
                className="btn btn-primary"
                onClick={() => {
                  setOwnerAlertPopup(null);
                  backendService.acknowledgeOwnerAlert();
                }}
              >
                Compris
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      {activeModal === 'auth' && (
        <AuthModal
          registrationsOpen={settings.registrationsOpen}
          onClose={() => {
            setActiveModal(null);
            if (pendingNewUserTutorial) {
              setPendingNewUserTutorial(false);
              setShowTutorial(true);
            }
          }}
          onOpenLegal={() => setActiveModal('legal')}
          onAuthSuccess={(isNewSignup) => refreshSession(isNewSignup)}
        />
      )}

      {showTutorial && (
        <TutorialModal
          username={session?.username ?? 'Artiste'}
          onFinish={(openPaletteAfter) => {
            if (session) {
              try {
                localStorage.setItem(`rplace_tuto_done_${session.id}`, '1');
              } catch {
                // ignore
              }
            }
            setShowTutorial(false);
            if (openPaletteAfter && session) {
              setPaletteOpen(true);
            }
          }}
        />
      )}

      {activeModal === 'legal' && (
        <LegalModal
          initialSection={legalInitialSection}
          onClose={() => {
            setActiveModal(null);
            setLegalInitialSection(null);
          }}
          onOpenReport={() => {
            setLegalInitialSection(null);
            setActiveModal('report');
          }}
        />
      )}

      {showUpdateModal && (
        <UpdateModal
          onClose={dismissUpdateModal}
          onOpenPantheon={() => {
            dismissUpdateModal();
            setActiveModal('pantheon');
          }}
          onOpenLegalSecurity={() => {
            dismissUpdateModal();
            setLegalInitialSection('sec-09');
            setActiveModal('legal');
          }}
        />
      )}

      {activeModal === 'templates' && (
        <TemplateModal
          templates={templates}
          isAdmin={Boolean(isPrivileged)}
          canUseBots={canUseBots}
          ownerBotPower={botPower}
          cooldownSeconds={typeof session?.customCooldownSeconds === 'number' ? session.customCooldownSeconds : settings.cooldownSeconds}
          engine={engine}
          defaultX={selectedX}
          defaultY={selectedY}
          maxSizeKb={settings.maxTemplateSizeKb}
          onAddTemplate={(tpl) => {
            setTemplates((prev) => [...prev, tpl]);
            setActiveTemplateId(tpl.id);
          }}
          onUpdateTemplate={(id, patch) =>
            setTemplates((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))
          }
          onDeleteTemplate={(id) => {
            setTemplates((prev) => prev.filter((t) => t.id !== id));
            if (activeTemplateId === id) setActiveTemplateId(null);
          }}
          onAdminApplyTemplate={handleAdminApplyTemplate}
          onJumpTo={(x, y) => jumpTo(x, y, 10)}
          onSelectActiveTemplate={(id) => setActiveTemplateId(id)}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'communities' && (
        <CommunityModal
          communities={communities}
          currentGuildId={session?.guildId}
          currentUsername={session?.username ?? 'Guest'}
          onCreateCommunity={(c) => {
            if (!session) {
              showToast('Connectez vous pour créer une guilde.');
              return;
            }
            setCommunities((prev) => [c, ...prev]);
            backendService.saveCommunity(c);
            showToast(`Guilde [${c.tag}] "${c.name}" créée en ligne !`);
          }}
          onJoinGuild={async (c) => {
            if (!session) {
              showToast('Connectez vous pour rejoindre une guilde.');
              setActiveModal('auth');
              return;
            }
            const ok = await backendService.joinGuild(c);
            if (ok) {
              const tag = (c.tag || c.name.slice(0, 4)).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
              setSession((s) => (s ? { ...s, guildId: c.id, guildTag: tag, guildColor: c.color } : s));
              showToast(`Vous avez rejoint [${tag}] ${c.name} !`);
            }
          }}
          onLeaveGuild={async () => {
            const ok = await backendService.leaveGuild();
            if (ok) {
              setSession((s) => (s ? { ...s, guildId: undefined, guildTag: undefined, guildColor: undefined } : s));
              showToast('Vous avez quitté votre guilde.');
            }
          }}
          onJumpTo={(x, y) => jumpTo(x, y, 12)}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'pantheon' && (
        <PantheonModal
          engine={engine}
          history={history}
          communities={communities}
          onJumpTo={(x, y, z) => jumpTo(x, y, z ?? 6)}
          onOpenTimelapse={() => setActiveModal('timelapse')}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'stats' && (
        <StatsModal
          history={history}
          onlineCount={onlineCount}
          liveLastMinuteCount={livePlacementsTsRef.current.filter((ts) => Date.now() - ts <= 60_000).length}
          canvasWidth={engine.width}
          canvasHeight={engine.height}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'timelapse' && (
        <TimelapseModal
          history={history}
          engine={engine}
          activeTemplate={activeTemplate}
          isOwner={Boolean(isPrivileged)}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'chat' && (
        <ChatModal
          messages={chatMessages}
          session={session}
          onJumpTo={(x, y) => jumpTo(x, y, 14)}
          onOpenAuth={() => setActiveModal('auth')}
          onOpenGuilds={() => setActiveModal('communities')}
          onOwnerIdentitySaved={(name, flag) => {
            setSession((s) => (s ? { ...s, username: name, flag } : s));
            showToast(`Identité Owner mise à jour (${name})`);
          }}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'report' && (
        <ModerationModal
          selectedX={selectedX}
          selectedY={selectedY}
          reporter={session?.username ?? 'Guest'}
          onSubmitReport={async (r) => {
            if (!session) {
              showToast('Connectez-vous pour envoyer un signalement ou un ticket.');
              setActiveModal('auth');
              return;
            }
            const ok = await backendService.submitReport(r);
            if (ok) {
              setReports((prev) => [r, ...prev]);
              showToast('Ticket enregistré et transmis à la modération.');
            } else {
              showToast('Impossible d envoyer le ticket. Réessayez.');
            }
          }}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'coords' && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Aller aux coordonnées" onClick={() => setActiveModal(null)}>
          <div className="modal-card" style={{ width: 340 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>📍 Aller aux coordonnées</strong>
              <button className="btn btn-sm" onClick={() => setActiveModal(null)} aria-label="Fermer">✕</button>
            </div>
            <div className="modal-body">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  jumpTo(jumpX, jumpY, 16);
                  setActiveModal(null);
                }}
              >
                <div className="grid-2">
                  <div className="form-group">
                    <label>X (0 à {engine.width - 1})</label>
                    <input className="input" type="number" min={0} max={engine.width - 1} value={jumpX} onChange={(e) => setJumpX(Number(e.target.value))} />
                  </div>
                  <div className="form-group">
                    <label>Y (0 à {engine.height - 1})</label>
                    <input className="input" type="number" min={0} max={engine.height - 1} value={jumpY} onChange={(e) => setJumpY(Number(e.target.value))} />
                  </div>
                </div>
                <button className="btn btn-primary" type="submit" style={{ width: '100%' }}>
                  Aller en ({jumpX}, {jumpY})
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {activeModal === 'settings' && (
        <div className="modal-backdrop" onClick={() => setActiveModal(null)}>
          <div className="modal-card" style={{ width: 'min(410px, 95vw)' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Paramètres & performances</strong>
              <button className="btn btn-sm" onClick={() => setActiveModal(null)} aria-label="Fermer">✕</button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button className="btn" onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}>
                Thème : {theme === 'dark' ? 'Mode sombre' : 'Mode clair'}
              </button>
              <button
                className="btn"
                onClick={() => {
                  copyShareLink();
                  setActiveModal(null);
                }}
              >
                🔗 Partager cette position ({selectedX}, {selectedY})
              </button>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label style={{ fontSize: 12.5 }}>⚡ Profil de performances</label>
                <select
                  className="select"
                  value={perfProfile}
                  onChange={(e) => setPerfProfile(e.target.value as 'auto' | 'performance' | 'balanced' | 'eco' | 'ultra_light')}
                >
                  <option value="auto">🤖 Automatique {autoSlowDetected ? '(Ultra léger)' : '(Adaptatif)'}</option>
                  <option value="performance">⚡ Performances max (60 FPS)</option>
                  <option value="balanced">⚖️ Équilibré (PC / Mobile)</option>
                  <option value="eco">🔋 Économie d'énergie (24 FPS)</option>
                  <option value="ultra_light">🪶 Ultra léger (Anciens appareils)</option>
                </select>
              </div>
              <label className="settings-check-row">
                <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} />
                <span>Afficher la grille des pixels au fort zoom (raccourci : G)</span>
              </label>
              <label className="settings-check-row hide-mobile">
                <input type="checkbox" checked={showMinimap} onChange={(e) => setShowMinimap(e.target.checked)} />
                <span>Afficher la minicarte</span>
              </label>
              <label className="settings-check-row">
                <input type="checkbox" checked={loupeEnabled} onChange={(e) => setLoupeEnabled(e.target.checked)} />
                <span>🔍 Loupe de précision 9×9 (mobile / dessin)</span>
              </label>
              {isPrivileged && (
                <label className="settings-check-row">
                  <input type="checkbox" checked={showProtectedOverlay} onChange={(e) => setShowProtectedOverlay(e.target.checked)} />
                  <span>Mettre en évidence les zones protégées (Owner uniquement)</span>
                </label>
              )}
              <div className="settings-shortcuts-card hide-mobile">
                <div style={{ fontSize: 11.5, fontWeight: 800, color: 'var(--text-muted)', marginBottom: 6 }}>⌨️ Raccourcis clavier</div>
                <div className="settings-shortcuts-grid">
                  <span><kbd>Espace</kbd> Palette / Poser</span>
                  <span><kbd>G</kbd> Grille pixels</span>
                  <span><kbd>I</kbd> Mode Immersion</span>
                  <span><kbd>ZQSD</kbd> / <kbd>↑↓←→</kbd> Bouger</span>
                  <span><kbd>+</kbd> / <kbd>−</kbd> Zoom</span>
                  <span><kbd>Échap</kbd> Fermer / Quitter</span>
                </div>
              </div>
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <button
                  className="btn"
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={() => {
                    setActiveModal(null);
                    setShowTutorial(true);
                  }}
                >
                  🎓 Relancer le tutoriel interactif
                </button>
                <button
                  className="btn"
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={() => {
                    setActiveModal(null);
                    setShowUpdateModal(true);
                  }}
                >
                  🚀 Nouveautés de la version 48
                </button>
                <a
                  className="btn"
                  href="./status/"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ width: '100%', justifyContent: 'center', textDecoration: 'none' }}
                >
                  🟢 Statut des serveurs & performances
                </a>
                <button
                  className="btn"
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={() => {
                    setLegalInitialSection(null);
                    setActiveModal('legal');
                  }}
                >
                  📜 Mentions légales et confidentialité
                </button>
                {session && (
                  <button
                    className="btn btn-danger"
                    style={{ width: '100%', justifyContent: 'center' }}
                    onClick={async () => {
                      await backendService.signOut();
                      setSession(null);
                      setAdminToolbarOpen(false);
                      setVoidStripOpen(false);
                      setPaletteOpen(false);
                      setActiveModal(null);
                      showToast('Déconnecté');
                    }}
                  >
                    🚪 Se déconnecter ({session.username})
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeModal === 'admin' && session && isPrivileged && (
        <AdminPanel
          session={session}
          engine={engine}
          voidEngine={voidEngine}
          settings={settings}
          protectedRegions={protectedRegions}
          templates={templates}
          events={events}
          reports={reports}
          users={adminUsers}
          history={history}
          auditLogs={auditLogs}
          snapshots={snapshots}
          onlineCount={onlineCount}
          selectedX={selectedX}
          selectedY={selectedY}
          selectionBox={selectionBox}
          onJumpTo={(x, y) => jumpTo(x, y, 10)}
          onUpdateSettings={(patch) => {
            setSettings((prev) => {
              const next = { ...prev, ...patch };
              backendService.saveSettings(next);
              return next;
            });
            addAuditLog('update_settings', JSON.stringify(patch));
          }}
          onAddProtectedRegion={(r) => {
            setProtectedRegions((prev) => [...prev, r]);
            backendService.saveProtectedRegion(r);
            addAuditLog('protect_zone', `${r.name} (${r.x},${r.y} ${r.width}x${r.height})`);
            showToast(`Protected zone "${r.name}" saved online`);
          }}
          onToggleProtectedRegion={(id) =>
            setProtectedRegions((prev) =>
              prev.map((r) => {
                if (r.id !== id) return r;
                const updated = { ...r, active: !r.active };
                backendService.saveProtectedRegion(updated);
                return updated;
              })
            )
          }
          onDeleteProtectedRegion={(id) => {
            setProtectedRegions((prev) => prev.filter((r) => r.id !== id));
            backendService.deleteProtectedRegion(id);
          }}
          onClearAllProtectedRegions={() => {
            for (const r of protectedRegions) {
              backendService.deleteProtectedRegion(r.id);
            }
            setProtectedRegions([]);
            addAuditLog('unprotect_all', 'All protected regions cleared');
            showToast('Toutes les zones ont été déprotégées !');
          }}
          onStartVoid={(cfg: VoidConfig) => {
            voidEngine.start(cfg, engine);
            addAuditLog('void_start', `mode=${cfg.mode}, max=${cfg.maxPixels}, pps=${cfg.pixelsPerSec}`);
            showToast(`VOID started (${cfg.mode})`);
          }}
          onPauseVoid={() => { voidEngine.pause(); showToast('VOID paused'); }}
          onResumeVoid={() => { voidEngine.resume(); showToast('VOID resumed'); }}
          onStopVoid={() => { voidEngine.stop(); showToast('VOID stopped'); }}
          onRestoreVoid={() => {
            const restoredList = voidEngine.affectedHistory.map((h) => ({ x: h.x, y: h.y, color: h.prevColor }));
            const count = voidEngine.restoreAll(engine);
            backendService.adminBatchPixels(restoredList, session.username, engine.pixels, engine.width, engine.height);
            addAuditLog('void_restore', `Restored ${count} pixels`);
            showToast(`Restored ${count} VOID pixels online`);
          }}
          onCreateEvent={(ev) => {
            setEvents((prev) => [ev, ...prev]);
            backendService.saveEvent(ev);
            addAuditLog('create_event', `${ev.name} (${ev.eventType})`);
            showToast(`Event "${ev.name}" live for all players!`);
          }}
          onToggleEvent={(id) =>
            setEvents((prev) =>
              prev.map((e) => {
                if (e.id !== id) return e;
                const updated = { ...e, active: !e.active };
                backendService.saveEvent(updated);
                return updated;
              })
            )
          }
          onResolveReport={(id, status, note) => {
            setReports((prev) => prev.map((r) => (r.id === id ? { ...r, status, moderatorNote: note } : r)));
            backendService.updateReport(id, status, note);
            showToast(status === 'trash' ? 'Ticket déplacé dans la corbeille' : `Ticket mis à jour (${status})`);
          }}
          onDeleteReport={(id) => {
            setReports((prev) => prev.filter((r) => r.id !== id));
            backendService.deleteReport(id);
            showToast('Ticket supprimé définitivement');
          }}
          onEmptyTrashReports={() => {
            const trashed = reports.filter((r) => r.status === 'trash');
            for (const r of trashed) {
              backendService.deleteReport(r.id);
            }
            setReports((prev) => prev.filter((r) => r.status !== 'trash'));
            showToast(`${trashed.length} ticket(s) supprimé(s) définitivement`);
          }}
          onSendUserAlert={async (uid, username, message, forceLogout) => {
            const ok = await backendService.sendUserAlert(uid, message, forceLogout);
            if (ok) {
              addAuditLog(forceLogout ? 'force_logout' : 'send_alert', `${username}: ${message}`);
              showToast(forceLogout ? `${username} déconnecté + alerte envoyée !` : `Alerte envoyée à ${username} !`);
            }
          }}
          onSetUserCooldown={async (uid, username, seconds) => {
            const ok = await backendService.setUserCustomCooldown(uid, seconds);
            if (ok) {
              setAdminUsers((prev) => prev.map((u) => (u.uid === uid ? { ...u, customCooldownSeconds: seconds } : u)));
              addAuditLog('set_user_cooldown', `${username} -> ${seconds === null ? '60s (default)' : `${seconds}s`}`);
              showToast(`Délai de ${username} mis à jour (${seconds === null ? '60s normal' : `${seconds}s`}) + joueur notifié !`);
            }
          }}
          onSetUserBotAccess={async (uid, username, enabled) => {
            const ok = await backendService.setUserBotAccess(uid, enabled);
            if (ok) {
              setAdminUsers((prev) => prev.map((u) => (u.uid === uid ? { ...u, botAccess: enabled } : u)));
              addAuditLog('set_user_bot_access', `${username} -> ${enabled ? 'enabled' : 'revoked'}`);
              showToast(enabled ? `🤖 Bots lents accordés à ${username} !` : `🤖 Accès bots retiré à ${username}`);
            }
          }}
          onToggleUserBan={async (uid, nextBanned) => {
            const ok = await backendService.setUserBanned(uid, nextBanned);
            if (ok) {
              setAdminUsers((prev) => prev.map((u) => (u.uid === uid ? { ...u, isBanned: nextBanned } : u)));
              addAuditLog(nextBanned ? 'ban_user' : 'revoke_ban', uid);
              showToast(nextBanned ? 'Utilisateur banni (appareil verrouillé)' : 'Ban révoqué !');
            }
          }}
          onDeleteUser={async (uid, username, isBanned, email) => {
            const res = await backendService.deleteUserAndUnlockDevice(uid, username, isBanned);
            if (!res.ok) {
              showToast(res.error || 'Impossible de supprimer cet utilisateur.');
              return;
            }
            setAdminUsers((prev) => prev.filter((u) => u.uid !== uid));
            if (email) navigator.clipboard?.writeText(email).catch(() => {});
            addAuditLog('delete_user', `${username} (${uid})`);
            showToast(`"${username}" supprimé et appareil libéré ! (E-mail copié pour Firebase Auth)`);
          }}
          onEraseUserRgpd={async (uid, username, email) => {
            const res = await backendService.eraseUserCompletelyRgpd(uid, username);
            if (!res.ok) {
              showToast(res.error || 'Erreur lors de la purge RGPD.');
              return;
            }
            setAdminUsers((prev) => prev.filter((u) => u.uid !== uid));
            setReports((prev) => prev.filter((r) => r.reporter.toLowerCase() !== username.toLowerCase()));
            if (email) navigator.clipboard?.writeText(email).catch(() => {});
            addAuditLog('erase_user_rgpd', `${username} (${uid}) : ${res.deletedChat} msgs, ${res.deletedReports} tickets`);
            showToast(`☢️ ERASE RGPD terminé pour "${username}" (${res.deletedChat} msg, ${res.deletedReports} tickets supprimés, mail copié)`);
          }}
          onCreateSnapshot={(label) => {
            setSnapshots((prev) => [
              {
                id: `snap_${Date.now()}`,
                label,
                createdAt: new Date().toISOString(),
                width: engine.width,
                height: engine.height,
                data: engine.createSnapshot(),
              },
              ...prev,
            ]);
            addAuditLog('create_snapshot', label);
            showToast(`Snapshot "${label}" saved`);
          }}
          onRestoreSnapshot={(id) => {
            const snap = snapshots.find((s) => s.id === id);
            if (!snap) return;
            engine.restoreSnapshot(snap.data, snap.width, snap.height);
            addAuditLog('restore_snapshot', snap.label);
            showToast(`Restored snapshot "${snap.label}"`);
          }}
          onResizeCanvas={(w, h) => {
            engine.resizeCanvasPreserving(w, h);
            setSettings((s) => ({ ...s, canvasWidth: w, canvasHeight: h }));
            addAuditLog('resize_canvas', `${w}x${h}`);
            showToast(`Canvas resized to ${w}×${h}`);
          }}
          onResetCanvas={() => {
            engine.clearCanvas(31);
            backendService.adminClearCanvas();
            addAuditLog('reset_canvas', 'Full canvas reset to white');
            showToast('Canvas reset to white online');
          }}
          onRestoreArea={async (x, y, w, h) => {
            const pts = engine.computeRectPoints(x, y, x + w - 1, y + h - 1, 31, true);
            engine.applyBatch(pts, true);
            for (let py = y; py < y + h; py++) {
              for (let px = x; px < x + w; px++) {
                const idx = py * engine.width + px;
                deltaPixelsRef.current.delete(idx);
                pixelMetaRef.current.delete(idx);
              }
            }
            setPixelMetaTick((v) => v + 1);
            requestRender();
            const res = await backendService.adminClearRect(x, y, w, h, engine.pixels, engine.width, engine.height, session.username);
            addAuditLog('restore_area', `(${x},${y}) ${w}x${h} (${res.chunksUpdated} chunks, ${res.deltaCleared} deltas)`);
            showToast(`🧹 Zone (${x}, ${y}) ${w}×${h} remise en blanc en ligne !`);
          }}
          onAdminApplyTemplate={handleAdminApplyTemplate}
          onStampPixelBatch={(pts, label) => {
            const changes = engine.applyBatch(pts, true);
            backendService.adminBatchPixels(pts, session.username, engine.pixels, engine.width, engine.height);
            requestRender();
            addAuditLog('stamp_text', `${label} (${changes.length} px)`);
            showToast(`✨ ${label} tamponné (${changes.length} pixels)`);
          }}
          onOpenTemplatesModal={() => setActiveModal('templates')}
          onClose={() => setActiveModal(null)}
        />
      )}
    </div>
  );
};

function formatPixelTime(ts: number): { full: string; short: string; relative: string } {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return { full: '', short: '', relative: '' };
  const hhmm = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const now = new Date();
  const diffSec = Math.max(0, Math.floor((now.getTime() - d.getTime()) / 1000));
  let relative = '';
  if (diffSec < 60) relative = 'à l instant';
  else if (diffSec < 3600) relative = `il y a ${Math.floor(diffSec / 60)} min`;
  else if (diffSec < 86400) relative = `il y a ${Math.floor(diffSec / 3600)} h`;

  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yest.getFullYear() &&
    d.getMonth() === yest.getMonth() &&
    d.getDate() === yest.getDate();

  if (isToday) {
    return { full: `Aujourd'hui à ${hhmm}`, short: hhmm, relative };
  }
  if (isYesterday) {
    return { full: `Hier à ${hhmm}`, short: `Hier ${hhmm}`, relative };
  }
  const dayStr = d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
  return { full: `Le ${dayStr} à ${hhmm}`, short: `${dayStr} ${hhmm}`, relative };
}
