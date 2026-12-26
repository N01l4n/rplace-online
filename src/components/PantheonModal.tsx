import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PixelCanvasEngine } from '../canvas/PixelCanvasEngine';
import type { Community, PixelEvent } from '../types';
import { PALETTE_HEX, WHITE_INDEX } from '../utils/palette';

interface PantheonModalProps {
  engine: PixelCanvasEngine;
  history: PixelEvent[];
  communities: Community[];
  onJumpTo: (x: number, y: number, zoom?: number) => void;
  onOpenTimelapse: () => void;
  onClose: () => void;
}

type PantheonView = 'gallery' | 'season1';
type DetailTab = 'leaderboard' | 'colors' | 'career';

const SEASON_1_START_ISO = '2026-12-20T14:00:00Z';

const PALETTE_NAMES_FR: readonly string[] = [
  'Bordeaux',
  'Rouge foncé',
  'Rouge orangé',
  'Orange',
  'Jaune',
  'Jaune pâle',
  'Vert foncé',
  'Vert',
  'Vert clair',
  'Sarcelle foncé',
  'Sarcelle',
  'Turquoise',
  'Bleu foncé',
  'Bleu',
  'Cyan',
  'Indigo',
  'Bleu pervenche',
  'Lavande',
  'Violet foncé',
  'Violet',
  'Violet pâle',
  'Magenta',
  'Rose',
  'Rose pâle',
  'Marron foncé',
  'Marron',
  'Beige',
  'Noir',
  'Gris foncé',
  'Gris',
  'Gris clair',
  'Blanc',
];

function plural(n: number, singular: string, pluralForm: string): string {
  return `${n.toLocaleString('fr-FR')} ${n > 1 ? pluralForm : singular}`;
}

export const PantheonModal: React.FC<PantheonModalProps> = ({
  engine,
  history,
  communities,
  onJumpTo,
  onOpenTimelapse,
  onClose,
}) => {
  const [view, setView] = useState<PantheonView>('gallery');
  const [detailTab, setDetailTab] = useState<DetailTab>('leaderboard');

  // Interactive HD Viewer pan/zoom state
  const viewerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [vCamX, setVCamX] = useState(1500);
  const [vCamY, setVCamY] = useState(1000);
  const [vZoom, setVZoom] = useState(0.5);
  const dragRef = useRef({ active: false, lastX: 0, lastY: 0 });

  // Compute all real Season 1 metrics strictly from already-loaded engine & history (0 extra Firebase reads!)
  const seasonStats = useMemo(() => {
    const totalCanvasPixels = engine.width * engine.height;
    const colorCounts = new Uint32Array(64);
    let nonWhitePixels = 0;
    const tile = 250;
    const cols = Math.ceil(engine.width / tile);
    const rows = Math.ceil(engine.height / tile);
    const tileCounts = new Uint32Array(cols * rows);

    for (let y = 0; y < engine.height; y++) {
      const rowOff = y * engine.width;
      const cy = Math.floor(y / tile);
      for (let x = 0; x < engine.width; x++) {
        const c = engine.pixels[rowOff + x] & 255;
        if (c !== WHITE_INDEX) {
          nonWhitePixels++;
          colorCounts[c]++;
          tileCounts[cy * cols + Math.floor(x / tile)]++;
        }
      }
    }

    const availablePixels = Math.max(0, totalCanvasPixels - nonWhitePixels);
    const occupancyPct = totalCanvasPixels > 0 ? Math.round((nonWhitePixels / totalCanvasPixels) * 10000) / 100 : 0;

    const topColors = Array.from(colorCounts)
      .map((count, idx) => ({
        idx,
        name: PALETTE_NAMES_FR[idx] || `Couleur ${idx}`,
        hex: PALETTE_HEX[idx],
        count,
        pct: nonWhitePixels > 0 ? Math.round((count / nonWhitePixels) * 1000) / 10 : 0,
      }))
      .filter((c) => c.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const landmarks: Array<{ label: string; x: number; y: number; pixels: number }> = [];
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        const cnt = tileCounts[cy * cols + cx];
        if (cnt >= 150) {
          landmarks.push({
            label: `Fresque (${cx * tile + 125}, ${cy * tile + 125})`,
            x: Math.min(engine.width - 1, cx * tile + 125),
            y: Math.min(engine.height - 1, cy * tile + 125),
            pixels: cnt,
          });
        }
      }
    }
    landmarks.sort((a, b) => b.pixels - a.pixels);

    // Real player history count & leaderboard (excluding admin bulk stamps)
    const playerCounts = new Map<string, number>();
    let historicalPlayerPlacements = 0;
    for (const ev of history) {
      if (!ev || ev.isAdminAction || !ev.username) continue;
      historicalPlayerPlacements++;
      playerCounts.set(ev.username, (playerCounts.get(ev.username) || 0) + 1);
    }
    const leaderboard = Array.from(playerCounts.entries())
      .map(([username, count]) => ({ username, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20);

    const startMs = new Date(SEASON_1_START_ISO).getTime();
    const daysElapsed = Math.max(0, Math.floor((Date.now() - startMs) / 86_400_000));

    return {
      totalCanvasPixels,
      nonWhitePixels,
      availablePixels,
      occupancyPct,
      historicalPlayerPlacements,
      historicalTotalEvents: history.length,
      topColors,
      landmarks: landmarks.slice(0, 6),
      leaderboard,
      participantCount: playerCounts.size,
      daysElapsed,
      startDateLabel: new Date(SEASON_1_START_ISO).toLocaleDateString('fr-FR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }),
    };
  }, [engine, history]);

  const thumbUrl = useMemo(() => {
    if (!engine.offscreen) return '';
    try {
      const c = document.createElement('canvas');
      c.width = 450;
      c.height = 300;
      const ctx = c.getContext('2d');
      if (!ctx) return '';
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(engine.offscreen, 0, 0, 450, 300);
      return c.toDataURL('image/png');
    } catch {
      return '';
    }
  }, [engine.offscreen]);

  const handleDownloadPng = () => {
    if (!engine.offscreen) return;
    const a = document.createElement('a');
    a.download = `rplace_saison_1_${new Date().toISOString().slice(0, 10)}.png`;
    a.href = engine.offscreen.toDataURL('image/png');
    a.click();
  };

  // Render interactive HD viewer canvas
  useEffect(() => {
    if (view !== 'season1') return;
    const cvs = viewerCanvasRef.current;
    if (!cvs || !engine.offscreen) return;
    const ctx = cvs.getContext('2d');
    if (!ctx) return;
    const w = cvs.clientWidth || 640;
    const h = cvs.clientHeight || 300;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    if (cvs.width !== Math.floor(w * dpr)) cvs.width = Math.floor(w * dpr);
    if (cvs.height !== Math.floor(h * dpr)) cvs.height = Math.floor(h * dpr);

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#0f1115';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;
    const drawW = engine.width * vZoom;
    const drawH = engine.height * vZoom;
    const dx = w / 2 - vCamX * vZoom;
    const dy = h / 2 - vCamY * vZoom;
    ctx.drawImage(engine.offscreen, dx, dy, drawW, drawH);
    ctx.strokeStyle = 'rgba(255, 69, 0, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(dx, dy, drawW, drawH);
    ctx.restore();
  }, [view, engine, vCamX, vCamY, vZoom]);

  const topPlayer = seasonStats.leaderboard[0];
  const topColor = seasonStats.topColors[0];
  const sortedGuilds = useMemo(
    () => [...communities].sort((a, b) => (b.memberCount || 0) - (a.memberCount || 0)).slice(0, 10),
    [communities]
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" style={{ height: 'auto', maxHeight: '90dvh' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>🏆</span>
            <strong>Panthéon des Saisons</strong>
            {view === 'season1' && (
              <span className="pill" style={{ padding: '2px 9px', fontSize: 11, color: '#34d399', borderColor: 'rgba(16,185,129,0.45)' }}>
                ● Saison 1
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {view === 'season1' && (
              <button className="btn btn-sm" onClick={() => setView('gallery')}>
                ← Galerie
              </button>
            )}
            <button className="btn btn-sm" onClick={onClose}>✕</button>
          </div>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {view === 'gallery' ? (
            <>
              {/* All-Time Records Strip */}
              <div className="grid-3">
                <div className="stat-card">
                  <div className="stat-value" style={{ color: '#ff4500' }}>
                    {seasonStats.nonWhitePixels.toLocaleString('fr-FR')}
                  </div>
                  <div className="stat-label">
                    Pixels colorés ({seasonStats.occupancyPct.toLocaleString('fr-FR')} % de la toile)
                  </div>
                </div>
                <div className="stat-card">
                  <div className="stat-value" style={{ fontSize: 18 }}>
                    {topPlayer ? `👑 ${topPlayer.username}` : 'En attente'}
                  </div>
                  <div className="stat-label">
                    {topPlayer ? `Record joueur : ${plural(topPlayer.count, 'pixel', 'pixels')}` : 'Aucun placement joueur'}
                  </div>
                </div>
                <div className="stat-card">
                  <div className="stat-value" style={{ fontSize: 18, display: 'flex', alignItems: 'center', gap: 8 }}>
                    {topColor && <span className="swatch-mini" style={{ background: topColor.hex, width: 18, height: 18 }} />}
                    <span>{topColor ? topColor.name : 'Blanc'}</span>
                  </div>
                  <div className="stat-label">
                    {topColor ? `Couleur reine (${topColor.pct.toLocaleString('fr-FR')} % des pixels colorés)` : 'Palette 256 couleurs'}
                  </div>
                </div>
              </div>

              {/* Season 1 Live Featured Card */}
              <div
                className="stat-card"
                style={{
                  borderColor: 'rgba(16, 185, 129, 0.45)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 16 }}>Saison 1</strong>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '2px 9px',
                        borderRadius: 999,
                        background: 'rgba(16, 185, 129, 0.18)',
                        color: '#34d399',
                        border: '1px solid rgba(16, 185, 129, 0.45)',
                      }}
                    >
                      ● En cours
                    </span>
                  </div>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                    Début : {seasonStats.startDateLabel} · {seasonStats.daysElapsed < 1 ? 'Jour 1' : plural(seasonStats.daysElapsed, 'jour écoulé', 'jours écoulés')}
                  </span>
                </div>

                <div className="grid-2" style={{ alignItems: 'center', gap: 14 }}>
                  <div
                    style={{
                      borderRadius: 12,
                      overflow: 'hidden',
                      border: '1px solid var(--border)',
                      background: '#fff',
                      cursor: 'pointer',
                    }}
                    onClick={() => setView('season1')}
                    title="Ouvrir la visionneuse HD"
                  >
                    {thumbUrl && (
                      <img
                        src={thumbUrl}
                        alt="Aperçu de la toile Saison 1"
                        style={{ width: '100%', display: 'block', imageRendering: 'pixelated' }}
                      />
                    )}
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, fontSize: 12 }}>
                      <div style={{ padding: 8, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)' }}>
                        <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>Occupation actuelle</div>
                        <strong>{seasonStats.occupancyPct.toLocaleString('fr-FR')} %</strong>
                        <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          {seasonStats.availablePixels.toLocaleString('fr-FR')} pixels non colorés (blancs)
                        </div>
                      </div>
                      <div style={{ padding: 8, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)' }}>
                        <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>Historique joueurs</div>
                        <strong>{plural(seasonStats.historicalPlayerPlacements, 'pixel posé', 'pixels posés')}</strong>
                        <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          {plural(seasonStats.participantCount, 'joueur', 'joueurs')} · {plural(communities.length, 'guilde', 'guildes')}
                        </div>
                      </div>
                    </div>

                    {/* Mini Podium */}
                    <div style={{ padding: 9, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)' }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 6 }}>Podium actuel (Saison 1)</div>
                      {seasonStats.leaderboard.length === 0 ? (
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Chargement des statistiques...</div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                          {seasonStats.leaderboard.slice(0, 3).map((p, i) => (
                            <div key={p.username} style={{ display: 'flex', justifyContent: 'space-between' }}>
                              <span>
                                {i === 0 ? '🥇' : i === 1 ? '🥈' : '🥉'} <strong>{p.username}</strong>
                              </span>
                              <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                                {p.count.toLocaleString('fr-FR')} px
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button className="btn btn-primary btn-sm" onClick={() => setView('season1')}>
                        🔍 Visionneuse HD & Stats
                      </button>
                      <button className="btn btn-sm" onClick={handleDownloadPng}>
                        💾 Télécharger PNG
                      </button>
                      {history.length > 0 && (
                        <button
                          className="btn btn-sm"
                          onClick={() => {
                            onClose();
                            onOpenTimelapse();
                          }}
                        >
                          ⏱️ Timelapse
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Future seasons placeholder info */}
              <div className="stat-card" style={{ opacity: 0.78, fontSize: 12, color: 'var(--text-muted)' }}>
                🏛️ <strong>Archives des saisons futures</strong> : la Saison 1 continue librement sans date de fin imposée. Les prochaines saisons archivées apparaîtront ici avec leur toile HD, leurs classements et leurs records historiques.
              </div>
            </>
          ) : (
            <>
              {/* Interactive HD Canvas Viewer */}
              <div className="stat-card" style={{ padding: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                  <strong style={{ fontSize: 13 }}>Visionneuse HD · Toile 3 000 × 2 000 (Zoom {vZoom.toFixed(1)}×)</strong>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    <button className="btn btn-sm" onClick={() => setVZoom((z) => Math.min(12, z * 1.4))}>+</button>
                    <button className="btn btn-sm" onClick={() => setVZoom((z) => Math.max(0.2, z * 0.72))}>−</button>
                    <button className="btn btn-sm" onClick={() => { setVCamX(1500); setVCamY(1000); setVZoom(0.35); }}>Centrer</button>
                    <button className="btn btn-sm btn-primary" onClick={handleDownloadPng}>💾 PNG HD</button>
                  </div>
                </div>

                <canvas
                  ref={viewerCanvasRef}
                  style={{
                    width: '100%',
                    height: 250,
                    display: 'block',
                    borderRadius: 10,
                    cursor: 'grab',
                    touchAction: 'none',
                    border: '1px solid var(--border)',
                  }}
                  onWheel={(e) => {
                    e.preventDefault();
                    setVZoom((z) => Math.max(0.2, Math.min(12, z * (e.deltaY < 0 ? 1.2 : 0.85))));
                  }}
                  onPointerDown={(e) => {
                    dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
                    (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (!dragRef.current.active) return;
                    const dx = e.clientX - dragRef.current.lastX;
                    const dy = e.clientY - dragRef.current.lastY;
                    dragRef.current.lastX = e.clientX;
                    dragRef.current.lastY = e.clientY;
                    setVCamX((x) => Math.max(0, Math.min(engine.width, x - dx / vZoom)));
                    setVCamY((y) => Math.max(0, Math.min(engine.height, y - dy / vZoom)));
                  }}
                  onPointerUp={() => {
                    dragRef.current.active = false;
                  }}
                />

                {/* Notable Landmarks */}
                {seasonStats.landmarks.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Fresques remarquables :</span>
                    {seasonStats.landmarks.map((lm) => (
                      <button
                        key={lm.label}
                        className="btn btn-sm"
                        style={{ fontSize: 11 }}
                        onClick={() => {
                          setVCamX(lm.x);
                          setVCamY(lm.y);
                          setVZoom(2.2);
                        }}
                      >
                        📍 ({lm.x}, {lm.y}) · {lm.pixels.toLocaleString('fr-FR')} px
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Detail Sub-Tabs */}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button className={`btn btn-sm ${detailTab === 'leaderboard' ? 'btn-primary' : ''}`} onClick={() => setDetailTab('leaderboard')}>
                  👑 Classement & Guildes
                </button>
                <button className={`btn btn-sm ${detailTab === 'colors' ? 'btn-primary' : ''}`} onClick={() => setDetailTab('colors')}>
                  🎨 Couleurs & Stats
                </button>
                <button className={`btn btn-sm ${detailTab === 'career' ? 'btn-primary' : ''}`} onClick={() => setDetailTab('career')}>
                  🌟 Carrière cumulée
                </button>
                <button
                  className="btn btn-sm"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => {
                    onJumpTo(Math.round(vCamX), Math.round(vCamY), 6);
                    onClose();
                  }}
                >
                  🎯 Aller sur la toile live
                </button>
              </div>

              {detailTab === 'leaderboard' && (
                <div className="grid-2">
                  <div className="stat-card">
                    <div style={{ fontWeight: 700, marginBottom: 8 }}>Top Joueurs (Saison 1)</div>
                    {seasonStats.leaderboard.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Aucun pixel joueur enregistré.</div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 200, overflowY: 'auto' }}>
                        {seasonStats.leaderboard.map((p, i) => (
                          <div key={p.username} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                            <span>
                              {i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`} <strong>{p.username}</strong>
                            </span>
                            <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                              {p.count.toLocaleString('fr-FR')} px
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="stat-card">
                    <div style={{ fontWeight: 700, marginBottom: 8 }}>
                      {plural(sortedGuilds.length, 'guilde participante', 'guildes participantes')}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
                      {sortedGuilds.map((g) => (
                        <div key={g.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5 }}>
                          <span>
                            {g.logoEmoji} <strong style={{ color: g.color }}>[{g.tag || 'PX'}]</strong> {g.name}
                          </span>
                          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            {plural(g.memberCount, 'membre', 'membres')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {detailTab === 'colors' && (
                <div className="stat-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                    <strong>Top 10 des couleurs (pixels actuellement colorés)</strong>
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {seasonStats.nonWhitePixels.toLocaleString('fr-FR')} colorés ({seasonStats.occupancyPct.toLocaleString('fr-FR')} %) · {seasonStats.availablePixels.toLocaleString('fr-FR')} non colorés (blancs)
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {seasonStats.topColors.map((c) => (
                      <div key={c.idx} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                        <span className="swatch-mini" style={{ background: c.hex }} />
                        <span style={{ width: 108 }}>{c.name}</span>
                        <div style={{ flex: 1, height: 8, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                          <div style={{ width: `${Math.min(100, c.pct * 2.5)}%`, height: '100%', background: c.hex }} />
                        </div>
                        <span style={{ width: 102, textAlign: 'right', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                          {c.pct.toLocaleString('fr-FR')} % ({c.count.toLocaleString('fr-FR')})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {detailTab === 'career' && (
                <div className="stat-card">
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Statistiques de carrière (conservées entre toutes les saisons)</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10 }}>
                    Cumul historique de tous les pixels placés par les joueurs ({plural(seasonStats.historicalPlayerPlacements, 'placement enregistré', 'placements enregistrés')} sur la Saison 1). Aucune réinitialisation ne supprime votre carrière.
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 190, overflowY: 'auto' }}>
                    {seasonStats.leaderboard.map((p, i) => (
                      <div key={p.username} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                        <span>#{i + 1} <strong>{p.username}</strong></span>
                        <span style={{ fontFamily: 'var(--font-mono)', color: '#34d399' }}>
                          {p.count.toLocaleString('fr-FR')} px carrière
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
