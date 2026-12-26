import React, { useState } from 'react';
import type {
  AppRole,
  AuditLogEntry,
  EventType,
  GlobalSettings,
  PixelEvent,
  PixelTemplate,
  PlatformEvent,
  ProtectedRegion,
  UserReport,
  UserSession,
  VoidMode,
} from '../types';
import type { PixelCanvasEngine } from '../canvas/PixelCanvasEngine';
import type { VoidConfig, VoidEngine } from '../void/VoidEngine';
import { backendService, type AdminUserRecord } from '../services/supabase';
import { generatePixelTextPoints } from '../canvas/PixelTextStamper';
import { PALETTE_HEX, PALETTE_NAMES } from '../utils/palette';
import type { ChatMessage } from '../types';

type AdminTab =
  | 'dashboard'
  | 'canvas'
  | 'templates'
  | 'protected'
  | 'void'
  | 'users'
  | 'moderation'
  | 'events'
  | 'history'
  | 'backups'
  | 'settings'
  | 'permissions'
  | 'logs';

interface SnapshotEntry {
  id: string;
  label: string;
  createdAt: string;
  width: number;
  height: number;
  data: Uint8Array;
}

interface AdminPanelProps {
  session: UserSession;
  engine: PixelCanvasEngine;
  voidEngine: VoidEngine;
  settings: GlobalSettings;
  protectedRegions: ProtectedRegion[];
  templates: PixelTemplate[];
  events: PlatformEvent[];
  reports: UserReport[];
  users: AdminUserRecord[];
  history: PixelEvent[];
  auditLogs: AuditLogEntry[];
  snapshots: SnapshotEntry[];
  onlineCount: number;
  selectedX: number;
  selectedY: number;
  selectionBox?: { x: number; y: number; w: number; h: number } | null;
  onJumpTo?: (x: number, y: number) => void;
  onUpdateSettings: (patch: Partial<GlobalSettings>) => void;
  onAddProtectedRegion: (r: ProtectedRegion) => void;
  onToggleProtectedRegion: (id: string) => void;
  onDeleteProtectedRegion: (id: string) => void;
  onClearAllProtectedRegions?: () => void;
  onStartVoid: (cfg: VoidConfig) => void;
  onPauseVoid: () => void;
  onResumeVoid: () => void;
  onStopVoid: () => void;
  onRestoreVoid: () => void;
  onCreateEvent: (ev: PlatformEvent) => void;
  onToggleEvent: (id: string) => void;
  onResolveReport: (id: string, status: UserReport['status'], note: string) => void;
  onDeleteReport: (id: string) => void;
  onEmptyTrashReports: () => void;
  onSendUserAlert: (uid: string, username: string, message: string, forceLogout: boolean) => void;
  onSetUserCooldown: (uid: string, username: string, seconds: number | null) => void;
  onSetUserBotAccess: (uid: string, username: string, enabled: boolean) => void;
  onToggleUserBan: (uid: string, nextBanned: boolean) => void;
  onDeleteUser: (uid: string, username: string, isBanned: boolean, email?: string) => void;
  onEraseUserRgpd: (uid: string, username: string, email?: string) => void;
  onCreateSnapshot: (label: string) => void;
  onRestoreSnapshot: (id: string) => void;
  onResizeCanvas: (w: number, h: number) => void;
  onResetCanvas: () => void;
  onRestoreArea: (x: number, y: number, w: number, h: number) => void;
  onAdminApplyTemplate: (tpl: PixelTemplate, protectAfter: boolean) => void;
  onStampPixelBatch?: (points: Array<{ x: number; y: number; color: number }>, label: string) => void;
  onOpenTemplatesModal: () => void;
  onClose: () => void;
}

const TABS: { id: AdminTab; label: string }[] = [
  { id: 'dashboard', label: 'Tableau de bord' },
  { id: 'canvas', label: 'Toile' },
  { id: 'templates', label: 'Templates' },
  { id: 'protected', label: 'Zones protégées' },
  { id: 'void', label: 'Moteur VOID' },
  { id: 'users', label: 'Utilisateurs' },
  { id: 'moderation', label: 'Modération' },
  { id: 'events', label: 'Événements' },
  { id: 'history', label: 'Historique' },
  { id: 'backups', label: 'Sauvegardes' },
  { id: 'settings', label: 'Paramètres' },
  { id: 'permissions', label: 'Permissions' },
  { id: 'logs', label: 'Journaux' },
];

export const AdminPanel: React.FC<AdminPanelProps> = ({
  session,
  engine,
  voidEngine,
  settings,
  protectedRegions,
  templates,
  events,
  reports,
  users,
  history,
  auditLogs,
  snapshots,
  onlineCount,
  selectedX,
  selectedY,
  selectionBox,
  onJumpTo,
  onUpdateSettings,
  onAddProtectedRegion,
  onToggleProtectedRegion,
  onDeleteProtectedRegion,
  onClearAllProtectedRegions,
  onStartVoid,
  onPauseVoid,
  onResumeVoid,
  onStopVoid,
  onRestoreVoid,
  onCreateEvent,
  onToggleEvent,
  onResolveReport,
  onDeleteReport,
  onEmptyTrashReports,
  onSendUserAlert,
  onSetUserCooldown,
  onSetUserBotAccess,
  onToggleUserBan,
  onDeleteUser,
  onEraseUserRgpd,
  onCreateSnapshot,
  onRestoreSnapshot,
  onResizeCanvas,
  onResetCanvas,
  onRestoreArea,
  onAdminApplyTemplate,
  onStampPixelBatch,
  onOpenTemplatesModal,
  onClose,
}) => {
  const [tab, setTab] = useState<AdminTab>('dashboard');
  const isOwner = session.role === 'owner';

  // Canvas resize state
  const [newWidth, setNewWidth] = useState(settings.canvasWidth);
  const [newHeight, setNewHeight] = useState(settings.canvasHeight);

  // Protected region form
  const [regName, setRegName] = useState('Protected Artwork');
  const [regShape, setRegShape] = useState<ProtectedRegion['shape']>('rect');
  const [regX, setRegX] = useState(selectedX);
  const [regY, setRegY] = useState(selectedY);
  const [regW, setRegW] = useState(80);
  const [regH, setRegH] = useState(80);
  const [regMode, setRegMode] = useState<ProtectedRegion['mode']>('admin_only');

  // VOID config state
  const [voidMode, setVoidMode] = useState<VoidMode>('organic');
  const [voidColor, setVoidColor] = useState(27); // Black
  const [voidX, setVoidX] = useState(selectedX);
  const [voidY, setVoidY] = useState(selectedY);
  const [voidMaxPixels, setVoidMaxPixels] = useState(2500);
  const [voidPps, setVoidPps] = useState(120);
  const [voidRespectProtected, setVoidRespectProtected] = useState(true);

  // Event form
  const [evName, setEvName] = useState('Pixel Rush 10s');
  const [evType, setEvType] = useState<EventType>('pixel_rush');
  const [evDesc, setEvDesc] = useState('Temporary fast cooldown event!');

  // Restore zone form
  const [restX, setRestX] = useState(selectedX);
  const [restY, setRestY] = useState(selectedY);
  const [restW, setRestW] = useState(50);
  const [restH, setRestH] = useState(50);

  // Snapshot label
  const [snapLabel, setSnapLabel] = useState('Manual Backup');

  // User search & ticket management state
  const [userSearch, setUserSearch] = useState('');
  const [ticketFilter, setTicketFilter] = useState<'all' | 'open' | 'in_progress' | 'resolved' | 'trash'>('open');
  const [ticketNotes, setTicketNotes] = useState<Record<string, string>>({});

  // Live Firebase quota monitor & 1-click chunk compaction state
  const [quotaStats, setQuotaStats] = useState<{
    chunksKb: number;
    chunksCount: number;
    chunkMetaKb: number;
    chunkMetaCount: number;
    pixelsKb: number;
    pixelsCount: number;
    timelapseKb: number;
    timelapseSegments: number;
    historyKb: number;
    historyCount: number;
    chatKb: number;
    chatCount: number;
    otherKb: number;
    totalDbKb: number;
    storagePct: number;
    storageRemainingMb: number;
    totalLoadKb: number;
    cachedReloadKb: number;
    estimatedMonthlyLoads: number;
    estimatedDailyLoads: number;
    loadsPerPlayerAt50: number;
    loadsPerPlayerAt100: number;
    registeredUsers: number;
  } | null>(null);
  const [compactProgress, setCompactProgress] = useState<{ msg: string; pct: number } | null>(null);
  const [quotaBusy, setQuotaBusy] = useState(false);
  const [compactStatus, setCompactStatus] = useState<string | null>(null);

  // Owner Power Tools state (Broadcast banner, Pixel Text Stamper, Chat Mod, Active Zones Radar)
  const [broadcastTitle, setBroadcastTitle] = useState('Annonce');
  const [broadcastText, setBroadcastText] = useState('');
  const [broadcastDurationMin, setBroadcastDurationMin] = useState<number>(15);
  const [stampText, setStampText] = useState('R/PLACE');
  const [stampX, setStampX] = useState(selectedX);
  const [stampY, setStampY] = useState(selectedY);
  const [stampColor, setStampColor] = useState(2);
  const [stampScale, setStampScale] = useState(2);
  const [stampShadow, setStampShadow] = useState(true);
  const [modChatMsgs, setModChatMsgs] = useState<ChatMessage[]>([]);
  const [modChatLoaded, setModChatLoaded] = useState(false);
  const [hotZones, setHotZones] = useState<Array<{ cx: number; cy: number; x: number; y: number; count: number }>>([]);

  const scanHotZones = () => {
    const zones: Array<{ cx: number; cy: number; x: number; y: number; count: number }> = [];
    const tile = 250;
    const cols = Math.ceil(engine.width / tile);
    const rows = Math.ceil(engine.height / tile);
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        let count = 0;
        const x0 = cx * tile;
        const y0 = cy * tile;
        for (let dy = 0; dy < tile; dy += 2) {
          const gy = y0 + dy;
          if (gy >= engine.height) break;
          const off = gy * engine.width;
          for (let dx = 0; dx < tile; dx += 2) {
            const gx = x0 + dx;
            if (gx >= engine.width) break;
            if (engine.pixels[off + gx] !== 31) count += 4;
          }
        }
        if (count >= 20) {
          zones.push({ cx, cy, x: Math.min(engine.width - 1, x0 + 125), y: Math.min(engine.height - 1, y0 + 125), count });
        }
      }
    }
    zones.sort((a, b) => b.count - a.count);
    setHotZones(zones.slice(0, 8));
  };

  const handleToggleColor = (idx: number) => {
    const set = new Set(settings.disabledColors);
    if (set.has(idx)) set.delete(idx);
    else set.add(idx);
    onUpdateSettings({ disabledColors: Array.from(set) });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <strong>Centre de contrôle Admin (/admin)</strong>
            <span className="pill" style={{ padding: '2px 10px', fontSize: 11, textTransform: 'uppercase' }}>
              {session.role}
            </span>
          </div>
          <button className="btn btn-sm" onClick={onClose}>Retour à la toile</button>
        </div>

        <div className="admin-layout">
          <aside className="admin-sidebar">
            {TABS.map((t) => (
              <button
                key={t.id}
                className={`admin-nav-btn ${tab === t.id ? 'active' : ''}`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </aside>

          <section className="admin-content">
            {tab === 'dashboard' && (
              <div>
                <h3 style={{ marginBottom: 12 }}>Platform Overview</h3>
                <div className="grid-3" style={{ marginBottom: 16 }}>
                  <div className="stat-card">
                    <div className="stat-value">{onlineCount}</div>
                    <div className="stat-label">Active Connections</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-value">{history.length}</div>
                    <div className="stat-label">Total Pixel Events</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-value">{protectedRegions.filter((r) => r.active).length}</div>
                    <div className="stat-label">Active Protected Zones</div>
                  </div>
                </div>
                <div className="grid-2">
                  <div className="stat-card">
                    <div style={{ fontWeight: 700, marginBottom: 6 }}>Canvas Status</div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                      Resolution: {engine.width} × {engine.height} ({(engine.width * engine.height).toLocaleString()} px)<br />
                      Cooldown: {settings.cooldownSeconds}s<br />
                      Placement: {settings.placementEnabled ? 'Enabled' : 'Frozen'}<br />
                      VOID Engine: {voidEngine.running ? (voidEngine.paused ? 'Paused' : 'Running') : 'Idle'} ({voidEngine.affectedHistory.length} affected)
                    </div>
                  </div>
                  <div className="stat-card">
                    <div style={{ fontWeight: 700, marginBottom: 6 }}>Quick Actions</div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button className="btn btn-sm" onClick={() => onUpdateSettings({ placementEnabled: !settings.placementEnabled })}>
                        {settings.placementEnabled ? 'Freeze Canvas' : 'Unfreeze Canvas'}
                      </button>
                      <button className="btn btn-sm" onClick={() => onCreateSnapshot('Quick Snapshot')}>
                        Save Snapshot
                      </button>
                      <button className="btn btn-sm" onClick={() => setTab('void')}>
                        Open VOID
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => {
                          if (!engine.offscreen) return;
                          const a = document.createElement('a');
                          a.download = `rplace_backup_${new Date().toISOString().slice(0, 10)}.png`;
                          a.href = engine.offscreen.toDataURL('image/png');
                          a.click();
                        }}
                      >
                        💾 Export PNG
                      </button>
                    </div>
                  </div>
                </div>

                {/* Owner Live Firebase Spark Quota & Chunk Compaction Monitor */}
                {/* Owner 1-Click Pixel Art Text Stamper */}
                {isOwner && onStampPixelBatch && (
                  <div className="stat-card" style={{ marginBottom: 14, borderColor: 'rgba(255, 69, 0, 0.35)' }}>
                    <div style={{ fontWeight: 700, marginBottom: 8 }}>🔤 Tampon Texte Pixel Art (5×7, sauvegardé en chunks)</div>
                    <div className="grid-3">
                      <div className="form-group">
                        <label>Texte (max 32 car.)</label>
                        <input className="input" maxLength={32} value={stampText} onChange={(e) => setStampText(e.target.value)} />
                      </div>
                      <div className="form-group">
                        <label>Couleur</label>
                        <select className="select" value={stampColor} onChange={(e) => setStampColor(Number(e.target.value))}>
                          {PALETTE_NAMES.map((name, idx) => (
                            <option key={name} value={idx}>{name} ({PALETTE_HEX[idx]})</option>
                          ))}
                        </select>
                      </div>
                      <div className="form-group">
                        <label>Taille (échelle)</label>
                        <select className="select" value={stampScale} onChange={(e) => setStampScale(Number(e.target.value))}>
                          <option value={1}>1× (Petit, 7 px de haut)</option>
                          <option value={2}>2× (Moyen, 14 px de haut)</option>
                          <option value={3}>3× (Grand, 21 px de haut)</option>
                          <option value={4}>4× (Géant, 28 px de haut)</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid-3" style={{ alignItems: 'end' }}>
                      <div className="form-group">
                        <label>Position X</label>
                        <input className="input" type="number" min={0} max={engine.width - 1} value={stampX} onChange={(e) => setStampX(Number(e.target.value))} />
                      </div>
                      <div className="form-group">
                        <label>Position Y</label>
                        <input className="input" type="number" min={0} max={engine.height - 1} value={stampY} onChange={(e) => setStampY(Number(e.target.value))} />
                      </div>
                      <div className="form-group">
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                          <input type="checkbox" checked={stampShadow} onChange={(e) => setStampShadow(e.target.checked)} />
                          Ombre portée contrastée
                        </label>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={!stampText.trim()}
                        onClick={() => {
                          const pts = generatePixelTextPoints(stampText, stampX, stampY, stampColor, stampScale, stampShadow, engine.width, engine.height);
                          if (pts.length === 0) return;
                          if (window.confirm(`Tamponner "${stampText}" (${pts.length} pixels) en (${stampX}, ${stampY}) ?`)) {
                            onStampPixelBatch(pts, `Text "${stampText}"`);
                            onJumpTo?.(stampX, stampY);
                            onClose();
                          }
                        }}
                      >
                        ✨ Tamponner le texte
                      </button>
                      <button className="btn btn-sm" onClick={() => { setStampX(selectedX); setStampY(selectedY); }}>
                        🎯 Curseur ({selectedX}, {selectedY})
                      </button>
                    </div>
                  </div>
                )}

                {isOwner && (
                  <div className="stat-card" style={{ marginTop: 14, borderColor: 'rgba(14, 165, 233, 0.4)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                      <strong>📊 Quota Firebase Spark & Compression Chunks</strong>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          className="btn btn-sm btn-primary"
                          disabled={quotaBusy}
                          onClick={async () => {
                            setQuotaBusy(true);
                            setCompactStatus(null);
                            try {
                              const stats = await backendService.measureLiveQuota();
                              setQuotaStats(stats);
                            } finally {
                              setQuotaBusy(false);
                            }
                          }}
                        >
                          {quotaBusy ? 'Mesure...' : '🔍 Mesurer le quota en direct'}
                        </button>
                        <button
                          className="btn btn-sm"
                          disabled={quotaBusy}
                          onClick={async () => {
                            if (!window.confirm('Compacter les pixels actuels de /pixels dans /chunks (RLE sans perte) ? Tous les dessins restent 100 % intacts.')) return;
                            setQuotaBusy(true);
                            setCompactStatus(null);
                            setCompactProgress({ msg: 'Initialisation du compactage atomique...', pct: 2 });
                            try {
                              const res = await backendService.compactPixelsIntoChunks(
                                engine.pixels,
                                engine.width,
                                engine.height,
                                session.username,
                                (msg, pct) => setCompactProgress({ msg, pct })
                              );
                              if (res.ok) {
                                const extra = res.preservedConcurrent ? ` (${res.preservedConcurrent} placement(s) simultané(s) préservé(s))` : '';
                                setCompactStatus(`✅ ${res.removedKeys.toLocaleString('fr-FR')} pixels compactés dans ${res.tilesUpdated} chunks RLE !${extra}`);
                                const stats = await backendService.measureLiveQuota();
                                setQuotaStats(stats);
                              } else {
                                setCompactStatus(`❌ Échec du compactage : ${res.error || 'erreur inconnue'}`);
                              }
                            } finally {
                              setCompactProgress(null);
                              setQuotaBusy(false);
                            }
                          }}
                        >
                          🗜️ Compacter /pixels
                        </button>
                        <button
                          className="btn btn-sm"
                          disabled={quotaBusy}
                          onClick={async () => {
                            if (!window.confirm('Archiver et supprimer uniquement les clés hors limites (> 3000×2000) dans /pixels avec If-Match ? Aucun pixel valide ne sera touché.')) return;
                            setQuotaBusy(true);
                            setCompactStatus(null);
                            try {
                              const res = await backendService.removeOobPixelsConditionally(engine.width, engine.height);
                              if (res.ok) {
                                if (res.removed > 0) {
                                  const blob = new Blob([JSON.stringify({ archivedAt: new Date().toISOString(), oobPixels: res.archived }, null, 2)], { type: 'application/json' });
                                  const url = URL.createObjectURL(blob);
                                  const a = document.createElement('a');
                                  a.href = url;
                                  a.download = `rplace-oob-archive-${Date.now()}.json`;
                                  a.click();
                                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                                }
                                setCompactStatus(
                                  res.removed > 0
                                    ? `✅ ${res.removed} clé(s) hors limites archivée(s) et supprimée(s) avec If-Match. Vous pouvez maintenant compacter !`
                                    : '✅ Aucune clé hors limites dans /pixels.'
                                );
                                const stats = await backendService.measureLiveQuota();
                                setQuotaStats(stats);
                              } else {
                                setCompactStatus(`❌ Nettoyage OOB échoué : ${res.error || 'erreur inconnue'}`);
                              }
                            } finally {
                              setQuotaBusy(false);
                            }
                          }}
                        >
                          🧹 Nettoyer clés OOB
                        </button>
                        <button
                          className="btn btn-sm"
                          disabled={quotaBusy}
                          onClick={async () => {
                            setQuotaBusy(true);
                            setCompactStatus('⏳ Vérification / migration v47 (/public_seq + /timelapse_public_v2)...');
                            try {
                              const mig = await backendService.ensurePublicPrivacyMirrors(true);
                              setCompactStatus(
                                `✅ Migration v47 vérifiée : /public_seq = ${mig.publicSeq.toLocaleString('fr-FR')} · ${mig.v2SegmentsCreated} segment(s) Timelapse v2 actifs (0 donnée supprimée).`
                              );
                            } catch (e) {
                              setCompactStatus(`❌ Erreur migration v47 : ${e instanceof Error ? e.message : 'inconnue'}`);
                            } finally {
                              setQuotaBusy(false);
                            }
                          }}
                        >
                          🚀 Migrer / Vérifier v47
                        </button>
                      </div>
                    </div>
                    {quotaStats ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 8, fontSize: 12 }}>
                          <div style={{ padding: 8, borderRadius: 8, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)' }}>
                            <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>1er chargement / Rechargement cache</div>
                            <strong style={{ fontSize: 15, color: '#38bdf8' }}>
                              {quotaStats.totalLoadKb} Ko / {quotaStats.cachedReloadKb} Ko
                            </strong>
                            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                              {quotaStats.chunksCount} chunks ({quotaStats.chunksKb} Ko) + {quotaStats.pixelsCount.toLocaleString('fr-FR')} px ({quotaStats.pixelsKb} Ko)
                            </div>
                          </div>
                          <div style={{ padding: 8, borderRadius: 8, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)' }}>
                            <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>Projections théoriques (10 Go/mois)</div>
                            <strong style={{ fontSize: 15, color: '#34d399' }}>~{quotaStats.estimatedMonthlyLoads.toLocaleString('fr-FR')} / mois</strong>
                            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                              Soit ~{quotaStats.estimatedDailyLoads.toLocaleString('fr-FR')} / jour ({quotaStats.loadsPerPlayerAt50}/j à 50 joueurs, {quotaStats.loadsPerPlayerAt100}/j à 100)
                            </div>
                          </div>
                          <div style={{ padding: 8, borderRadius: 8, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)' }}>
                            <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>Stockage total complet (1 Go gratuit)</div>
                            <strong style={{ fontSize: 15 }}>{(quotaStats.totalDbKb / 1024).toFixed(2)} Mo ({quotaStats.storagePct} %)</strong>
                            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                              Reste {quotaStats.storageRemainingMb} Mo · Meta: {quotaStats.chunkMetaKb} Ko ({quotaStats.chunkMetaCount}) · Timelapse: {quotaStats.timelapseKb} Ko ({quotaStats.timelapseSegments} mois) · Hist: {quotaStats.historyKb} Ko
                            </div>
                          </div>
                          <div style={{ padding: 8, borderRadius: 8, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)' }}>
                            <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>Connexions & Comptes gratuits</div>
                            <strong style={{ fontSize: 15, color: onlineCount > 80 ? '#f87171' : '#34d399' }}>
                              {onlineCount} / 100 simultanés
                            </strong>
                            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                              Reste {Math.max(0, 100 - onlineCount)} places live · {quotaStats.registeredUsers} / 50 000 comptes Auth
                            </div>
                          </div>
                        </div>
                        <div style={{ fontSize: 11.5, padding: '6px 10px', borderRadius: 8, background: quotaStats.pixelsKb > 500 ? 'rgba(245, 158, 11, 0.14)' : 'rgba(16, 185, 129, 0.12)', color: quotaStats.pixelsKb > 500 ? '#fbbf24' : '#34d399' }}>
                          {quotaStats.pixelsKb > 500
                            ? `💡 Conseil : /pixels pèse ${quotaStats.pixelsKb} Ko (${quotaStats.pixelsCount} pixels). Cliquez sur « 🗜️ Compacter /pixels » pour réduire encore le poids de chargement !`
                            : '✅ Santé optimale : vous êtes très large sur le plan gratuit Firebase Spark (0 €).'}
                        </div>
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        Cliquez sur « Mesurer le quota en direct » pour voir le nombre exact de rechargements restants, le stockage libre et les connexions simultanées.
                      </div>
                    )}
                    {compactProgress && (
                      <div style={{ marginTop: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 4 }}>
                          <span>{compactProgress.msg}</span>
                          <strong>{compactProgress.pct} %</strong>
                        </div>
                        <div style={{ height: 6, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                          <div style={{ width: `${compactProgress.pct}%`, height: '100%', background: '#38bdf8', transition: 'width 0.2s ease' }} />
                        </div>
                      </div>
                    )}
                    {compactStatus && <div style={{ marginTop: 8, fontSize: 12, fontWeight: 700 }}>{compactStatus}</div>}
                  </div>
                )}

                {/* Owner Quick Broadcast + Global Cooldown + Artwork Radar */}
                {isOwner && (
                  <div className="grid-2" style={{ marginTop: 14 }}>
                    <div className="stat-card">
                      <div style={{ fontWeight: 700, marginBottom: 8 }}>📢 Annonce globale & Délai rapide</div>
                      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                        <input
                          className="input"
                          style={{ width: 110, padding: '6px 8px', fontSize: 12 }}
                          placeholder="Titre"
                          value={broadcastTitle}
                          onChange={(e) => setBroadcastTitle(e.target.value)}
                        />
                        <input
                          className="input"
                          style={{ flex: 1, padding: '6px 8px', fontSize: 12 }}
                          placeholder="Message affiché en bannière à tous les joueurs..."
                          value={broadcastText}
                          onChange={(e) => setBroadcastText(e.target.value)}
                        />
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10, alignItems: 'center' }}>
                        <select
                          className="select"
                          style={{ width: 'auto', padding: '5px 8px', fontSize: 11.5 }}
                          value={broadcastDurationMin}
                          onChange={(e) => setBroadcastDurationMin(Number(e.target.value))}
                        >
                          <option value={1}>1 min</option>
                          <option value={5}>5 min</option>
                          <option value={15}>15 min</option>
                          <option value={60}>1 heure</option>
                          <option value={120}>2 heures</option>
                          <option value={0}>Permanent</option>
                        </select>
                        <button
                          className="btn btn-primary btn-sm"
                          disabled={!broadcastText.trim()}
                          onClick={() => {
                            onCreateEvent({
                              id: `ev_bc_${Date.now()}`,
                              name: broadcastTitle.trim() || 'Annonce',
                              description: broadcastText.trim(),
                              eventType: 'community',
                              active: true,
                              startsAt: new Date().toISOString(),
                              endsAt: broadcastDurationMin > 0 ? new Date(Date.now() + broadcastDurationMin * 60_000).toISOString() : '',
                            });
                            setBroadcastText('');
                          }}
                        >
                          📣 Diffuser
                        </button>
                        {events.some((e) => e.active) && (
                          <button
                            className="btn btn-danger btn-sm"
                            onClick={() => {
                              events.filter((e) => e.active).forEach((e) => onToggleEvent(e.id));
                            }}
                          >
                            🛑 Couper l'annonce
                          </button>
                        )}
                        <button
                          className="btn btn-sm"
                          onClick={() => onUpdateSettings({ maintenanceMode: !settings.maintenanceMode })}
                        >
                          {settings.maintenanceMode ? '🟢 Quitter Maintenance' : '🛠️ Maintenance'}
                        </button>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 5 }}>
                        Délai global actuel : <strong>{settings.cooldownSeconds}s</strong>
                      </div>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {[0, 5, 15, 30, 60, 120].map((sec) => (
                          <button
                            key={sec}
                            className={`btn btn-sm ${settings.cooldownSeconds === sec ? 'btn-primary' : ''}`}
                            onClick={() => onUpdateSettings({ cooldownSeconds: sec })}
                          >
                            {sec}s
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="stat-card">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 6 }}>
                        <strong>🗺️ Radar des fresques actives</strong>
                        <button className="btn btn-sm" onClick={scanHotZones}>📡 Scanner</button>
                      </div>
                      {hotZones.length === 0 ? (
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          Cliquez sur « Scanner » pour détecter automatiquement les zones les plus dessinées de la toile et vous y téléporter en 1 clic.
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 150, overflowY: 'auto' }}>
                          {hotZones.map((z) => (
                            <div key={`${z.cx}_${z.cy}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, padding: '4px 6px', borderRadius: 8, background: 'rgba(255,255,255,0.03)' }}>
                              <span>Zone ({z.x}, {z.y}) · ~{z.count.toLocaleString()} px</span>
                              {onJumpTo && (
                                <button
                                  className="btn btn-sm"
                                  onClick={() => {
                                    onJumpTo(z.x, z.y);
                                    onClose();
                                  }}
                                >
                                  📍 Aller
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'canvas' && (
              <div>
                <h3 style={{ marginBottom: 12 }}>Canvas Management</h3>
                <div className="stat-card" style={{ marginBottom: 14 }}>
                  <div style={{ fontWeight: 700, marginBottom: 8 }}>Resize Canvas (preserves all existing artwork)</div>
                  <div className="grid-2">
                    <div className="form-group">
                      <label>Width (px)</label>
                      <input className="input" type="number" min={500} max={6000} value={newWidth} onChange={(e) => setNewWidth(Number(e.target.value))} />
                    </div>
                    <div className="form-group">
                      <label>Height (px)</label>
                      <input className="input" type="number" min={500} max={6000} value={newHeight} onChange={(e) => setNewHeight(Number(e.target.value))} />
                    </div>
                  </div>
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={!isOwner}
                    onClick={() => {
                      if (window.confirm(`Resize canvas to ${newWidth}x${newHeight}? Existing pixels will be kept.`)) {
                        onResizeCanvas(newWidth, newHeight);
                      }
                    }}
                  >
                    Apply Canvas Resize {isOwner ? '' : '(Owner Only)'}
                  </button>
                </div>

                <div className="stat-card" style={{ marginBottom: 14 }}>
                  <div style={{ fontWeight: 700, marginBottom: 8 }}>Activer / Désactiver les couleurs de la palette (256 couleurs)</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, minmax(0, 1fr))', gap: 6 }}>
                    {PALETTE_HEX.map((hex, idx) => {
                      const disabled = settings.disabledColors.includes(idx);
                      return (
                        <button
                          key={hex}
                          type="button"
                          title={`${PALETTE_NAMES[idx]} (${hex})`}
                          onClick={() => handleToggleColor(idx)}
                          style={{
                            height: 28,
                            borderRadius: 6,
                            background: hex,
                            border: disabled ? '2px dashed #ef4444' : '2px solid rgba(255,255,255,0.25)',
                            opacity: disabled ? 0.25 : 1,
                            cursor: 'pointer',
                          }}
                        />
                      );
                    })}
                  </div>
                </div>

                {/* Owner 1-Click Pixel Art Text Stamper */}
                {isOwner && onStampPixelBatch && (
                  <div className="stat-card" style={{ marginBottom: 14, borderColor: 'rgba(255, 69, 0, 0.35)' }}>
                    <div style={{ fontWeight: 700, marginBottom: 8 }}>🔤 Tampon Texte Pixel Art (5×7, sauvegardé en chunks)</div>
                    <div className="grid-3">
                      <div className="form-group">
                        <label>Texte (max 32 car.)</label>
                        <input className="input" maxLength={32} value={stampText} onChange={(e) => setStampText(e.target.value)} />
                      </div>
                      <div className="form-group">
                        <label>Couleur</label>
                        <select className="select" value={stampColor} onChange={(e) => setStampColor(Number(e.target.value))}>
                          {PALETTE_NAMES.map((name, idx) => (
                            <option key={name} value={idx}>{name} ({PALETTE_HEX[idx]})</option>
                          ))}
                        </select>
                      </div>
                      <div className="form-group">
                        <label>Taille (échelle)</label>
                        <select className="select" value={stampScale} onChange={(e) => setStampScale(Number(e.target.value))}>
                          <option value={1}>1× (Petit, 7 px de haut)</option>
                          <option value={2}>2× (Moyen, 14 px de haut)</option>
                          <option value={3}>3× (Grand, 21 px de haut)</option>
                          <option value={4}>4× (Géant, 28 px de haut)</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid-3" style={{ alignItems: 'end' }}>
                      <div className="form-group">
                        <label>Position X</label>
                        <input className="input" type="number" min={0} max={engine.width - 1} value={stampX} onChange={(e) => setStampX(Number(e.target.value))} />
                      </div>
                      <div className="form-group">
                        <label>Position Y</label>
                        <input className="input" type="number" min={0} max={engine.height - 1} value={stampY} onChange={(e) => setStampY(Number(e.target.value))} />
                      </div>
                      <div className="form-group">
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                          <input type="checkbox" checked={stampShadow} onChange={(e) => setStampShadow(e.target.checked)} />
                          Ombre portée contrastée
                        </label>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={!stampText.trim()}
                        onClick={() => {
                          const pts = generatePixelTextPoints(stampText, stampX, stampY, stampColor, stampScale, stampShadow, engine.width, engine.height);
                          if (pts.length === 0) return;
                          if (window.confirm(`Tamponner "${stampText}" (${pts.length} pixels) en (${stampX}, ${stampY}) ?`)) {
                            onStampPixelBatch(pts, `Text "${stampText}"`);
                            onJumpTo?.(stampX, stampY);
                            onClose();
                          }
                        }}
                      >
                        ✨ Tamponner le texte
                      </button>
                      <button className="btn btn-sm" onClick={() => { setStampX(selectedX); setStampY(selectedY); }}>
                        🎯 Curseur ({selectedX}, {selectedY})
                      </button>
                    </div>
                  </div>
                )}

                {isOwner && (
                  <div className="stat-card" style={{ borderColor: 'rgba(239,68,68,0.5)' }}>
                    <div style={{ fontWeight: 700, color: '#f87171', marginBottom: 6 }}>Danger Zone (Owner Only)</div>
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() => {
                        if (window.confirm('Reset the ENTIRE canvas to white? A backup snapshot will be created automatically first.')) {
                          onCreateSnapshot('Pre-Reset Auto Backup');
                          onResetCanvas();
                        }
                      }}
                    >
                      Reset Entire Canvas to White
                    </button>
                  </div>
                )}
              </div>
            )}

            {tab === 'templates' && (
              <div>
                <h3 style={{ marginBottom: 10 }}>Admin Templates & Instant Stamp</h3>
                <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12 }}>
                  Import any PNG/JPEG/WebP image, quantize it to the 32-color palette, position it, and stamp it instantaneously onto the canvas (with optional auto-protection and undo support).
                </p>
                <button className="btn btn-primary btn-sm" style={{ marginBottom: 14 }} onClick={onOpenTemplatesModal}>
                  Open Template Importer & Manager
                </button>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {templates.map((t) => (
                    <div key={t.id} className="stat-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <strong>{t.name}</strong> ({t.width}×{t.height}) at ({t.x}, {t.y})
                      </div>
                      <button className="btn btn-primary btn-sm" onClick={() => onAdminApplyTemplate(t, true)}>
                        Stamp + Protect
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'protected' && (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                  <h3>Protected Regions ({protectedRegions.length})</h3>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {selectionBox && (
                      <button
                        className="btn btn-sm"
                        onClick={() => {
                          setRegX(selectionBox.x);
                          setRegY(selectionBox.y);
                          setRegW(selectionBox.w);
                          setRegH(selectionBox.h);
                          setRegShape('rect');
                        }}
                      >
                        📐 Utiliser sélection ({selectionBox.w}×{selectionBox.h})
                      </button>
                    )}
                    {protectedRegions.length > 0 && onClearAllProtectedRegions && (
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={() => {
                          if (window.confirm(`Déprotéger toutes les ${protectedRegions.length} zones protégées ?`)) {
                            onClearAllProtectedRegions();
                          }
                        }}
                      >
                        🔓 Tout déprotéger
                      </button>
                    )}
                  </div>
                </div>
                <div className="stat-card" style={{ marginBottom: 14 }}>
                  <div className="grid-3">
                    <div className="form-group">
                      <label>Zone Name</label>
                      <input className="input" value={regName} onChange={(e) => setRegName(e.target.value)} />
                    </div>
                    <div className="form-group">
                      <label>Shape</label>
                      <select className="select" value={regShape} onChange={(e) => setRegShape(e.target.value as ProtectedRegion['shape'])}>
                        <option value="rect">Rectangle</option>
                        <option value="circle">Circle</option>
                        <option value="polygon">Polygon</option>
                        <option value="custom">Custom</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label>Protection Mode</label>
                      <select className="select" value={regMode} onChange={(e) => setRegMode(e.target.value as ProtectedRegion['mode'])}>
                        <option value="admin_only">Admins Only</option>
                        <option value="total">Total Lock (Owner Only)</option>
                        <option value="users">Specific Users</option>
                        <option value="community">Specific Community</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid-2">
                    <div className="form-group">
                      <label>Origin X / Y</label>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input className="input" type="number" value={regX} onChange={(e) => setRegX(Number(e.target.value))} />
                        <input className="input" type="number" value={regY} onChange={(e) => setRegY(Number(e.target.value))} />
                      </div>
                    </div>
                    <div className="form-group">
                      <label>Width / Height (or Diameter)</label>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input className="input" type="number" value={regW} onChange={(e) => setRegW(Number(e.target.value))} />
                        <input className="input" type="number" value={regH} onChange={(e) => setRegH(Number(e.target.value))} />
                      </div>
                    </div>
                  </div>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      onAddProtectedRegion({
                        id: `prot_${Date.now()}`,
                        name: regName.trim() || 'Protected Zone',
                        description: 'Protected by admin',
                        shape: regShape,
                        x: regX,
                        y: regY,
                        width: regW,
                        height: regH,
                        radius: Math.max(regW, regH) / 2,
                        mode: regMode,
                        active: true,
                        createdAt: new Date().toISOString(),
                      });
                    }}
                  >
                    Create Protected Zone
                  </button>
                </div>

                {protectedRegions.map((r) => (
                  <div key={r.id} className="stat-card" style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <div>
                      <strong>{r.active ? '🔒' : '🔓'} {r.name}</strong> ({r.shape}, {r.mode}) : ({r.x}, {r.y}) {r.width}×{r.height}
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {onJumpTo && (
                        <button
                          className="btn btn-sm"
                          onClick={() => {
                            onJumpTo(r.x + Math.floor(r.width / 2), r.y + Math.floor(r.height / 2));
                            onClose();
                          }}
                        >
                          📍 Voir
                        </button>
                      )}
                      <button className="btn btn-sm" onClick={() => onToggleProtectedRegion(r.id)}>
                        {r.active ? '🔓 Désactiver' : '🔒 Activer'}
                      </button>
                      <button className="btn btn-danger btn-sm" onClick={() => onDeleteProtectedRegion(r.id)}>🗑️ Supprimer</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {tab === 'void' && (
              <div>
                <h3 style={{ marginBottom: 10 }}>VOID Propagation System</h3>
                <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12 }}>
                  Operates strictly on this platform canvas. Respects protected zones by default (only the Owner may override).
                </p>
                <div className="stat-card" style={{ marginBottom: 14 }}>
                  <div className="grid-3">
                    <div className="form-group">
                      <label>Propagation Mode</label>
                      <select className="select" value={voidMode} onChange={(e) => setVoidMode(e.target.value as VoidMode)}>
                        <option value="organic">Organic Expansion</option>
                        <option value="circular">Circular Expansion</option>
                        <option value="irregular">Irregular Expansion</option>
                        <option value="tentacles">Tentacles</option>
                        <option value="waves">Waves</option>
                        <option value="random">Random Spread</option>
                        <option value="multi">Multi-Origin Spread</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label>VOID Color</label>
                      <select className="select" value={voidColor} onChange={(e) => setVoidColor(Number(e.target.value))}>
                        {PALETTE_NAMES.map((n, idx) => (
                          <option key={n} value={idx}>{n} ({PALETTE_HEX[idx]})</option>
                        ))}
                      </select>
                    </div>
                    <div className="form-group">
                      <label>Pixels / Second</label>
                      <input className="input" type="number" min={10} max={2000} value={voidPps} onChange={(e) => setVoidPps(Number(e.target.value))} />
                    </div>
                  </div>
                  <div className="grid-3">
                    <div className="form-group">
                      <label>Origin X</label>
                      <input className="input" type="number" value={voidX} onChange={(e) => setVoidX(Number(e.target.value))} />
                    </div>
                    <div className="form-group">
                      <label>Origin Y</label>
                      <input className="input" type="number" value={voidY} onChange={(e) => setVoidY(Number(e.target.value))} />
                    </div>
                    <div className="form-group">
                      <label>Max Pixels</label>
                      <input className="input" type="number" min={50} max={100000} value={voidMaxPixels} onChange={(e) => setVoidMaxPixels(Number(e.target.value))} />
                    </div>
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginBottom: 12 }}>
                    <input
                      type="checkbox"
                      checked={voidRespectProtected}
                      disabled={!isOwner}
                      onChange={(e) => setVoidRespectProtected(e.target.checked)}
                    />
                    Respect protected regions {isOwner ? '(Owner can uncheck)' : '(Locked ON for non-owners)'}
                  </label>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={() =>
                        onStartVoid({
                          mode: voidMode,
                          colorIdx: voidColor,
                          originX: voidX,
                          originY: voidY,
                          maxPixels: voidMaxPixels,
                          pixelsPerSec: voidPps,
                          respectProtected: isOwner ? voidRespectProtected : true,
                        })
                      }
                    >
                      Start VOID
                    </button>
                    <button className="btn btn-sm" onClick={onPauseVoid}>Pause</button>
                    <button className="btn btn-sm" onClick={onResumeVoid}>Resume</button>
                    <button className="btn btn-danger btn-sm" onClick={onStopVoid}>Stop Immediately</button>
                    <button className="btn btn-sm" onClick={onRestoreVoid}>Restore Affected Pixels</button>
                  </div>
                </div>
              </div>
            )}

            {tab === 'users' && (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                  <h3>Utilisateurs inscrits ({users.length})</h3>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        const header = 'uid,username,email,role,pixelsPlaced,isBanned,customCooldownSeconds,createdAt\n';
                        const rows = users.map((u) =>
                          [u.uid, u.username, u.email || '', u.role, u.pixelsPlaced, u.isBanned, u.customCooldownSeconds ?? 60, u.createdAt || '']
                            .map((v) => `"${String(v).replace(/"/g, '""')}"`)
                            .join(',')
                        );
                        const blob = new Blob([header + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `rplace_users_${new Date().toISOString().slice(0, 10)}.csv`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                    >
                      📥 Export CSV
                    </button>
                    <span className="pill" style={{ padding: '4px 10px', fontSize: 11, color: '#34d399' }}>
                      🔒 Mots de passe invisibles (scrypt)
                    </span>
                  </div>
                </div>
                <input
                  className="input"
                  placeholder="Rechercher par pseudo ou adresse e-mail..."
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  style={{ marginBottom: 12 }}
                />
                {users
                  .filter((u) => {
                    const q = userSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      u.username.toLowerCase().includes(q) ||
                      (u.email && u.email.toLowerCase().includes(q)) ||
                      u.uid.toLowerCase().includes(q)
                    );
                  })
                  .map((u) => (
                    <div key={u.uid} className="stat-card" style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong>{u.username}</strong>
                          {u.guildTag && <span style={{ fontSize: 11, color: '#38bdf8', fontWeight: 700 }}>[{u.guildTag}]</span>}
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: 6,
                              background:
                                typeof u.customCooldownSeconds === 'number'
                                  ? u.customCooldownSeconds < 60
                                    ? 'rgba(16, 185, 129, 0.2)'
                                    : 'rgba(239, 68, 68, 0.2)'
                                  : 'rgba(255, 255, 255, 0.08)',
                              color:
                                typeof u.customCooldownSeconds === 'number'
                                  ? u.customCooldownSeconds < 60
                                    ? '#34d399'
                                    : '#f87171'
                                  : 'var(--text-muted)',
                            }}
                          >
                            {typeof u.customCooldownSeconds === 'number'
                              ? u.customCooldownSeconds < 60
                                ? `⚡ ${u.customCooldownSeconds}s`
                                : `⚠️ ${u.customCooldownSeconds}s`
                              : '⏱️ 60s'}
                          </span>
                          {u.isBanned && <span style={{ color: '#f87171', fontSize: 11, fontWeight: 700 }}>(BANNI)</span>}
                        </div>
                        <div style={{ fontSize: 12, color: '#e2e8f0', marginTop: 2 }}>
                          📧 {u.email ? u.email : <span style={{ color: 'var(--text-muted)' }}>E-mail visible dans Firebase Auth (ancien compte)</span>}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                          Rôle : {u.role} • Pixels : {u.pixelsPlaced} • UID : <code>{u.uid}</code>
                          {u.createdAt ? ` • Inscrit : ${new Date(u.createdAt).toLocaleDateString()}` : ''}
                        </div>
                      </div>
                      {u.role !== 'owner' && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%', marginTop: 6 }}>
                          {/* Quick per-user cooldown controls (bonus reduction, default 60s, or punishment) */}
                          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Délai :</span>
                            <button className="btn btn-sm" onClick={() => onSetUserCooldown(u.uid, u.username, 5)}>⚡ 5s</button>
                            <button className="btn btn-sm" onClick={() => onSetUserCooldown(u.uid, u.username, 15)}>⚡ 15s</button>
                            <button className="btn btn-sm" onClick={() => onSetUserCooldown(u.uid, u.username, 30)}>⚡ 30s</button>
                            <button className="btn btn-sm" onClick={() => onSetUserCooldown(u.uid, u.username, null)}>⏱️ 60s</button>
                            <button className="btn btn-sm" style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#fca5a5' }} onClick={() => onSetUserCooldown(u.uid, u.username, 180)}>⚠️ 3m</button>
                            <button className="btn btn-sm" style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#fca5a5' }} onClick={() => onSetUserCooldown(u.uid, u.username, 300)}>⚠️ 5m</button>
                            <button
                              className="btn btn-sm"
                              style={u.botAccess ? { borderColor: 'rgba(139,92,246,0.75)', background: 'rgba(139,92,246,0.18)', color: '#ddd6fe' } : undefined}
                              title="Accorder ou retirer l'accès aux bots lents (1 px / cooldown) sur template"
                              onClick={() => onSetUserBotAccess(u.uid, u.username, !u.botAccess)}
                            >
                              {u.botAccess ? '🤖 Retirer bots' : '🤖 Donner bots'}
                            </button>
                            <button
                              className="btn btn-sm"
                              onClick={() => {
                                const raw = window.prompt(`Délai personnalisé en secondes pour ${u.username} (0 à 3600, 60 = normal) :`, String(u.customCooldownSeconds ?? 60));
                                if (raw === null) return;
                                const n = Number(raw);
                                if (!Number.isNaN(n) && n >= 0 && n <= 3600) {
                                  onSetUserCooldown(u.uid, u.username, n === 60 ? null : Math.floor(n));
                                }
                              }}
                            >
                              ⚙️ Perso
                            </button>
                          </div>
                          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Modération :</span>
                            {u.email && (
                              <button
                                className="btn btn-sm"
                                title="Copier l'adresse e-mail"
                                onClick={() => navigator.clipboard?.writeText(u.email!)}
                              >
                                📋 Copier mail
                              </button>
                            )}
                            <button
                              className="btn btn-sm"
                              onClick={() => {
                                const msg = window.prompt(`Message d'alerte à envoyer à ${u.username} :`, 'Merci de respecter les règles de la toile.');
                                if (msg && msg.trim()) onSendUserAlert(u.uid, u.username, msg.trim(), false);
                              }}
                            >
                              🔔 Envoyer alerte
                            </button>
                            <button
                              className="btn btn-sm btn-primary"
                              onClick={() => {
                                const msg = window.prompt(`Forcer la déconnexion de ${u.username} avec le message :`, 'Votre session a été déconnectée par le propriétaire.');
                                if (msg !== null) onSendUserAlert(u.uid, u.username, msg.trim() || 'Session déconnectée par le propriétaire.', true);
                              }}
                            >
                              🚪 Forcer déco
                            </button>
                            <button
                              className="btn btn-danger btn-sm"
                              onClick={() => onToggleUserBan(u.uid, !u.isBanned)}
                            >
                              {u.isBanned ? '✅ Révoquer ban' : '🚫 Bannir'}
                            </button>
                          </div>

                          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Compte & RGPD :</span>
                            <button
                              className="btn btn-sm"
                              disabled={u.isBanned}
                              title={u.isBanned ? 'Révoquez le ban avant de libérer cet appareil' : 'Supprimer le profil, libérer le pseudo et débloquer l appareil'}
                              onClick={() => {
                                if (window.confirm(`Supprimer le profil de "${u.username}", libérer son pseudo et débloquer son appareil ?`)) {
                                  onDeleteUser(u.uid, u.username, u.isBanned, u.email);
                                }
                              }}
                            >
                              🗑️ Suppr profil + débloquer
                            </button>
                            <button
                              className="btn btn-danger btn-sm"
                              style={{ background: '#991b1b' }}
                              title="Effacement intégral RGPD : profil, pseudo, cooldown, messages tchat, tickets et déblocage appareil"
                              onClick={() => {
                                if (window.confirm(`☢️ ERASE TOUT (RGPD) pour "${u.username}" ?\n\nCela supprime définitivement : profil, pseudo, cooldown, tous ses messages du tchat, tous ses tickets et débloque son appareil.`)) {
                                  onEraseUserRgpd(u.uid, u.username, u.email);
                                }
                              }}
                            >
                              ☢️ ERASE TOUT (RGPD)
                            </button>
                            <a
                              className="btn btn-sm"
                              href="https://console.firebase.google.com/u/2/project/rplace-online/authentication/users"
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Supprimer aussi son e-mail dans Firebase Authentication"
                            >
                              🔗 Firebase Auth
                            </a>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
              </div>
            )}

            {tab === 'moderation' && (() => {
              const nonTrash = reports.filter((r) => r.status !== 'trash');
              const trashed = reports.filter((r) => r.status === 'trash');
              const filtered =
                ticketFilter === 'all'
                  ? nonTrash
                  : ticketFilter === 'trash'
                  ? trashed
                  : reports.filter((r) => r.status === ticketFilter);
              const openCount = reports.filter((r) => r.status === 'open').length;
              const inProgCount = reports.filter((r) => r.status === 'in_progress').length;
              const resolvedCount = reports.filter((r) => r.status === 'resolved' || r.status === 'dismissed').length;

              return (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                    <h3>Centre de Tickets ({nonTrash.length} actifs)</h3>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {isOwner && (
                        <button
                          className="btn btn-sm"
                          onClick={async () => {
                            const list = await backendService.fetchGlobalChatOnce();
                            setModChatMsgs(list);
                            setModChatLoaded(true);
                          }}
                        >
                          💬 Modérer le tchat ({modChatLoaded ? modChatMsgs.length : 'charger'})
                        </button>
                      )}
                      {trashed.length > 0 && (
                        <button
                          className="btn btn-danger btn-sm"
                          onClick={() => {
                            if (window.confirm(`Supprimer définitivement les ${trashed.length} tickets dans la corbeille ?`)) {
                              onEmptyTrashReports();
                            }
                          }}
                        >
                          🧹 Vider la corbeille ({trashed.length})
                        </button>
                      )}
                    </div>
                  </div>
                  {isOwner && modChatLoaded && (
                    <div className="stat-card" style={{ marginBottom: 14, borderColor: 'rgba(14, 165, 233, 0.35)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
                        <strong>💬 Messages récents du tchat global ({modChatMsgs.length})</strong>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {modChatMsgs.length > 0 && (
                            <button
                              className="btn btn-danger btn-sm"
                              onClick={async () => {
                                if (!window.confirm('Effacer TOUS les messages du tchat global ?')) return;
                                await backendService.clearAllGlobalChat();
                                setModChatMsgs([]);
                              }}
                            >
                              🧹 Vider tout le tchat
                            </button>
                          )}
                          <button className="btn btn-sm" onClick={() => setModChatLoaded(false)}>Masquer</button>
                        </div>
                      </div>
                      {modChatMsgs.length === 0 ? (
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Aucun message dans le tchat global.</div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 190, overflowY: 'auto' }}>
                          {modChatMsgs.map((m) => (
                            <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12, padding: '5px 8px', borderRadius: 8, background: 'rgba(255,255,255,0.03)' }}>
                              <div style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                <strong>{m.u}</strong> : {m.text}
                              </div>
                              <button
                                className="btn btn-sm"
                                onClick={async () => {
                                  await backendService.deleteChatMessage(m.id);
                                  setModChatMsgs((prev) => prev.filter((x) => x.id !== m.id));
                                }}
                              >
                                🗑️
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
                    <button className={`btn btn-sm ${ticketFilter === 'open' ? 'btn-primary' : ''}`} onClick={() => setTicketFilter('open')}>
                      Ouverts ({openCount})
                    </button>
                    <button className={`btn btn-sm ${ticketFilter === 'in_progress' ? 'btn-primary' : ''}`} onClick={() => setTicketFilter('in_progress')}>
                      En cours ({inProgCount})
                    </button>
                    <button className={`btn btn-sm ${ticketFilter === 'resolved' ? 'btn-primary' : ''}`} onClick={() => setTicketFilter('resolved')}>
                      Résolus ({resolvedCount})
                    </button>
                    <button className={`btn btn-sm ${ticketFilter === 'all' ? 'btn-primary' : ''}`} onClick={() => setTicketFilter('all')}>
                      Tous ({nonTrash.length})
                    </button>
                    <button className={`btn btn-sm ${ticketFilter === 'trash' ? 'btn-danger' : ''}`} onClick={() => setTicketFilter('trash')}>
                      🗑️ Corbeille ({trashed.length})
                    </button>
                  </div>

                  {filtered.length === 0 ? (
                    <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: 14 }}>
                      Aucun ticket dans cette catégorie.
                    </div>
                  ) : (
                    filtered.map((r) => {
                      const noteVal = ticketNotes[r.id] ?? r.moderatorNote ?? '';
                      return (
                        <div key={r.id} className="stat-card" style={{ marginBottom: 10 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <div style={{ fontWeight: 700 }}>
                              [{r.targetType.toUpperCase()}] Statut : <span style={{ color: r.status === 'resolved' ? '#34d399' : r.status === 'trash' ? '#f87171' : '#fbbf24' }}>{r.status}</span>
                            </div>
                            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                              {new Date(r.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <div style={{ fontSize: 13, margin: '6px 0' }}>{r.reason}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 8 }}>
                            Auteur : <strong>{r.reporter}</strong> • Position : ({r.x ?? 0}, {r.y ?? 0})
                          </div>

                          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                            <input
                              className="input"
                              style={{ padding: '6px 10px', fontSize: 12 }}
                              placeholder="Note privée Owner (optionnelle)..."
                              value={noteVal}
                              onChange={(e) => setTicketNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                            />
                            {onJumpTo && typeof r.x === 'number' && typeof r.y === 'number' && (
                              <button
                                className="btn btn-sm"
                                onClick={() => {
                                  onJumpTo(r.x!, r.y!);
                                  onClose();
                                }}
                              >
                                📍 Voir
                              </button>
                            )}
                          </div>

                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {r.status !== 'trash' ? (
                              <>
                                <button className="btn btn-sm" onClick={() => onResolveReport(r.id, 'in_progress', noteVal || 'Pris en charge')}>
                                  🟡 En cours
                                </button>
                                <button className="btn btn-sm btn-primary" onClick={() => onResolveReport(r.id, 'resolved', noteVal || 'Résolu par Owner')}>
                                  ✅ Résolu
                                </button>
                                <button className="btn btn-sm" onClick={() => onResolveReport(r.id, 'dismissed', noteVal || 'Rejeté')}>
                                  🚫 Rejeter
                                </button>
                                <button className="btn btn-sm" onClick={() => onResolveReport(r.id, 'trash', noteVal)}>
                                  🗑️ Corbeille
                                </button>
                              </>
                            ) : (
                              <>
                                <button className="btn btn-sm" onClick={() => onResolveReport(r.id, 'open', noteVal)}>
                                  ♻️ Restaurer
                                </button>
                                <button
                                  className="btn btn-danger btn-sm"
                                  onClick={() => {
                                    if (window.confirm('Supprimer définitivement ce ticket de Firebase ?')) {
                                      onDeleteReport(r.id);
                                    }
                                  }}
                                >
                                  ❌ Supprimer définitivement
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              );
            })()}

            {tab === 'events' && (
              <div>
                <h3 style={{ marginBottom: 12 }}>Special Events ({events.length})</h3>
                <div className="stat-card" style={{ marginBottom: 14 }}>
                  <div className="grid-2">
                    <div className="form-group">
                      <label>Event Name</label>
                      <input className="input" value={evName} onChange={(e) => setEvName(e.target.value)} />
                    </div>
                    <div className="form-group">
                      <label>Event Type</label>
                      <select className="select" value={evType} onChange={(e) => setEvType(e.target.value as EventType)}>
                        <option value="whiteout">Whiteout (White Only)</option>
                        <option value="blackout">Blackout (Black Only)</option>
                        <option value="rainbow">Rainbow Palette</option>
                        <option value="pixel_rush">Pixel Rush (10s Cooldown)</option>
                        <option value="freeze">Freeze Placement</option>
                        <option value="expansion">Canvas Expansion</option>
                        <option value="community">Community Goal</option>
                        <option value="void">Void Event</option>
                        <option value="limited_palette">Limited Palette</option>
                      </select>
                    </div>
                  </div>
                  <div className="form-group">
                    <label>Banner Description</label>
                    <input className="input" value={evDesc} onChange={(e) => setEvDesc(e.target.value)} />
                  </div>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() =>
                      onCreateEvent({
                        id: `ev_${Date.now()}`,
                        name: evName.trim() || 'Special Event',
                        description: evDesc.trim(),
                        eventType: evType,
                        active: true,
                        startsAt: new Date().toISOString(),
                        cooldownOverride: evType === 'pixel_rush' ? 10 : undefined,
                      })
                    }
                  >
                    Launch Event Now
                  </button>
                </div>

                {events.map((ev) => (
                  <div key={ev.id} className="stat-card" style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <strong>{ev.name}</strong> ({ev.eventType}) : {ev.active ? 'ACTIVE' : 'ENDED'}
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{ev.description}</div>
                    </div>
                    <button className="btn btn-sm" onClick={() => onToggleEvent(ev.id)}>
                      {ev.active ? 'End & Restore Normal' : 'Reactivate'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {tab === 'history' && (
              <div>
                <h3 style={{ marginBottom: 12 }}>Pixel History & Area Restore</h3>
                <div className="stat-card" style={{ marginBottom: 14 }}>
                  <div style={{ fontWeight: 700, marginBottom: 8 }}>Restore Area to White</div>
                  <div className="grid-2">
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input className="input" type="number" value={restX} onChange={(e) => setRestX(Number(e.target.value))} placeholder="X" />
                      <input className="input" type="number" value={restY} onChange={(e) => setRestY(Number(e.target.value))} placeholder="Y" />
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input className="input" type="number" value={restW} onChange={(e) => setRestW(Number(e.target.value))} placeholder="W" />
                      <input className="input" type="number" value={restH} onChange={(e) => setRestH(Number(e.target.value))} placeholder="H" />
                    </div>
                  </div>
                  <button className="btn btn-sm btn-primary" style={{ marginTop: 8 }} onClick={() => onRestoreArea(restX, restY, restW, restH)}>
                    Clear / Restore Selected Area
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {history.slice(-25).reverse().map((h, i) => (
                    <div key={`${h.id ?? i}`} style={{ fontSize: 12, padding: 8, borderRadius: 8, background: 'var(--bg-canvas)', display: 'flex', justifyContent: 'space-between' }}>
                      <span>({h.x}, {h.y}) by <strong>{h.username}</strong> {h.isAdminAction ? '[ADMIN]' : ''}</span>
                      <span>{PALETTE_HEX[h.prevColor]} → {PALETTE_HEX[h.newColor]}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'backups' && (
              <div>
                <h3 style={{ marginBottom: 12 }}>Snapshots & Backups ({snapshots.length})</h3>
                <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
                  <input className="input" value={snapLabel} onChange={(e) => setSnapLabel(e.target.value)} />
                  <button className="btn btn-primary btn-sm" onClick={() => onCreateSnapshot(snapLabel)}>Create Snapshot</button>
                </div>
                {snapshots.map((s) => (
                  <div key={s.id} className="stat-card" style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <strong>{s.label}</strong> ({s.width}×{s.height})<br />
                      <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{new Date(s.createdAt).toLocaleString()}</span>
                    </div>
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        if (window.confirm(`Restore snapshot "${s.label}"?`)) onRestoreSnapshot(s.id);
                      }}
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}

            {tab === 'settings' && (
              <div>
                <h3 style={{ marginBottom: 12 }}>Global Settings</h3>
                <div className="grid-2">
                  <div className="form-group">
                    <label>Site Name</label>
                    <input className="input" value={settings.siteName} onChange={(e) => onUpdateSettings({ siteName: e.target.value })} />
                  </div>
                  <div className="form-group">
                    <label>Player Cooldown (seconds)</label>
                    <input className="input" type="number" min={0} max={3600} value={settings.cooldownSeconds} onChange={(e) => onUpdateSettings({ cooldownSeconds: Number(e.target.value) })} />
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                  {(
                    [
                      ['registrationsOpen', 'Allow new user registrations'],
                      ['requireEmailVerification', 'Require verified email address'],
                      ['placementEnabled', 'Enable pixel placement'],
                      ['maintenanceMode', 'Maintenance mode'],
                      ['statsPublic', 'Public statistics & leaderboard'],
                      ['historyPublic', 'Public pixel inspector history'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(settings[key])}
                        onChange={(e) => onUpdateSettings({ [key]: e.target.checked })}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
            )}

            {tab === 'permissions' && (
              <div>
                <h3 style={{ marginBottom: 12 }}>Modèle de permissions (Propriétaire unique)</h3>
                <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12 }}>
                  Aucun rôle modérateur ni administrateur secondaire n'existe sur cette plateforme. Seul votre compte exclusif Owner possède les droits d'administration côté serveur Firebase.
                </p>
                {(
                  [
                    ['player', '1 pixel / 60s (vérifié côté serveur), templates guides personnels (placement manuel uniquement), observation, statistiques, communautés et ouverture de tickets.'],
                    ['owner', 'Propriétaire unique exclusif : 0s délai, 16 outils de dessin, tampon instantané de templates haute qualité, protection et déprotection de zones, moteur VOID, événements, gestion complète des tickets, sauvegardes, paramètres globaux et redimensionnement / réinitialisation.'],
                  ] as [AppRole, string][]
                ).map(([role, desc]) => (
                  <div key={role} className="stat-card" style={{ marginBottom: 8 }}>
                    <strong style={{ textTransform: 'uppercase' }}>{role}</strong>
                    <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>{desc}</div>
                  </div>
                ))}
              </div>
            )}

            {tab === 'logs' && (
              <div>
                <h3 style={{ marginBottom: 12 }}>Admin Audit Logs ({auditLogs.length})</h3>
                {auditLogs.length === 0 ? (
                  <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>No administrative actions logged in this session yet.</div>
                ) : (
                  auditLogs.slice().reverse().map((log) => (
                    <div key={log.id} className="stat-card" style={{ marginBottom: 6, fontSize: 12 }}>
                      <strong>[{log.role.toUpperCase()}] {log.actor}</strong> : {log.action}
                      <div style={{ color: 'var(--text-muted)' }}>{log.details} • {new Date(log.createdAt).toLocaleTimeString()}</div>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
