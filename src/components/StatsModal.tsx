import React from 'react';
import type { PixelEvent } from '../types';
import { PALETTE_HEX, PALETTE_NAMES } from '../utils/palette';

interface StatsModalProps {
  history: PixelEvent[];
  onlineCount: number;
  liveLastMinuteCount?: number;
  canvasWidth: number;
  canvasHeight: number;
  onClose: () => void;
}

export const StatsModal: React.FC<StatsModalProps> = ({
  history,
  onlineCount,
  liveLastMinuteCount = 0,
  canvasWidth,
  canvasHeight,
  onClose,
}) => {
  const playerHistory = history.filter((h) => !h.isAdminAction);
  const byUser = new Map<string, number>();
  const byColor = new Map<number, number>();
  const now = Date.now();
  let histLastMinute = 0;

  for (const ev of playerHistory) {
    byUser.set(ev.username, (byUser.get(ev.username) ?? 0) + 1);
    byColor.set(ev.newColor, (byColor.get(ev.newColor) ?? 0) + 1);
    if (ev.createdAt) {
      const ts = new Date(ev.createdAt).getTime();
      if (Number.isFinite(ts) && now - ts <= 60_000) histLastMinute++;
    }
  }
  const lastMinute = Math.max(histLastMinute, liveLastMinuteCount);

  const leaderboard = Array.from(byUser.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15);

  const topColors = Array.from(byColor.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong>📊 Statistiques & Classement en direct</strong>
          <button className="btn btn-sm" onClick={onClose} aria-label="Fermer">✕</button>
        </div>
        <div className="modal-body">
          <div className="grid-3" style={{ marginBottom: 14 }}>
            <div className="stat-card">
              <div className="stat-value">{onlineCount}</div>
              <div className="stat-label">Joueurs en ligne</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{playerHistory.length.toLocaleString('fr-FR')}</div>
              <div className="stat-label">Pixels joueurs</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{lastMinute}/min</div>
              <div className="stat-label">Dernière minute</div>
            </div>
          </div>

          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 14 }}>
            Toile collaborative : {canvasWidth.toLocaleString('fr-FR')} × {canvasHeight.toLocaleString('fr-FR')} ({(canvasWidth * canvasHeight).toLocaleString('fr-FR')} pixels). Les opérations Owner sont comptées séparément du classement joueurs.
          </div>

          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>Couleurs les plus utilisées</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
            {topColors.length === 0 ? (
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Aucun placement pour le moment.</span>
            ) : (
              topColors.map(([cIdx, count]) => (
                <div key={cIdx} className="pill" style={{ padding: '4px 10px', fontSize: 12 }}>
                  <span className="swatch-mini" style={{ background: PALETTE_HEX[cIdx] }} />
                  {PALETTE_NAMES[cIdx] ?? PALETTE_HEX[cIdx]} ({count.toLocaleString('fr-FR')})
                </div>
              ))
            )}
          </div>

          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>Meilleurs joueurs</div>
          {leaderboard.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>Placez des pixels pour apparaître dans le classement !</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {leaderboard.map(([name, count], idx) => (
                <div key={name} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 10, background: 'var(--bg-canvas)', border: '1px solid var(--border)', fontSize: 13 }}>
                  <span><strong>#{idx + 1}</strong> {name}</span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}>{count.toLocaleString('fr-FR')} px</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
