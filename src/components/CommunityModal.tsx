import React, { useState } from 'react';
import type { Community } from '../types';

interface CommunityModalProps {
  communities: Community[];
  currentGuildId?: string;
  onCreateCommunity: (c: Community) => void;
  onJoinGuild: (c: Community) => void;
  onLeaveGuild: () => void;
  onJumpTo: (x: number, y: number) => void;
  onClose: () => void;
  currentUsername: string;
}

export const CommunityModal: React.FC<CommunityModalProps> = ({
  communities,
  currentGuildId,
  onCreateCommunity,
  onJoinGuild,
  onLeaveGuild,
  onJumpTo,
  onClose,
  currentUsername,
}) => {
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState('#3690EA');
  const [logoEmoji, setLogoEmoji] = useState('🛡️');
  const [refX, setRefX] = useState(1500);
  const [refY, setRefY] = useState(1000);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const cleanTag = (tag.trim() || name.trim().slice(0, 4)).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'PX';
    const created: Community = {
      id: `comm_${Date.now()}`,
      name: name.trim(),
      tag: cleanTag,
      description: description.trim() || 'Guilde collaborative de pixel art.',
      color,
      logoEmoji,
      refX,
      refY,
      memberCount: 1,
      ownerName: currentUsername || 'Player',
    };
    onCreateCommunity(created);
    onJoinGuild(created);
    setName('');
    setTag('');
    setDescription('');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong>🛡️ Guildes & Communautés ({communities.length})</strong>
          <button className="btn btn-sm" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <form onSubmit={handleCreate} style={{ marginBottom: 16, padding: 12, borderRadius: 12, background: 'var(--bg-canvas)', border: '1px solid var(--border)' }}>
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>Créer une Guilde (avec préfixe de tchat)</div>
            <div className="grid-2">
              <div className="form-group">
                <label>Nom de la guilde</label>
                <input className="input" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Pixel France" />
              </div>
              <div className="form-group">
                <label>Préfixe [TAG] (2 à 5 car.)</label>
                <input
                  className="input"
                  maxLength={5}
                  value={tag}
                  onChange={(e) => setTag(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  placeholder="PXFR"
                />
              </div>
            </div>
            <div className="grid-2">
              <div className="form-group">
                <label>Objectif / Description</label>
                <input className="input" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Construire notre blason en (1500, 1000)" />
              </div>
              <div className="form-group">
                <label>Icône & Couleur</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="input" style={{ width: 64 }} value={logoEmoji} onChange={(e) => setLogoEmoji(e.target.value)} />
                  <input className="input" type="color" value={color} onChange={(e) => setColor(e.target.value)} />
                </div>
              </div>
            </div>
            <div className="grid-2">
              <div className="form-group">
                <label>QG X</label>
                <input className="input" type="number" value={refX} onChange={(e) => setRefX(Number(e.target.value))} />
              </div>
              <div className="form-group">
                <label>QG Y</label>
                <input className="input" type="number" value={refY} onChange={(e) => setRefY(Number(e.target.value))} />
              </div>
            </div>
            <button className="btn btn-primary btn-sm" type="submit">Créer et rejoindre la guilde</button>
          </form>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {communities.map((c) => {
              const isMember = currentGuildId === c.id;
              const displayTag = c.tag || c.name.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, '');
              return (
                <div key={c.id} style={{ padding: 10, borderRadius: 12, background: 'var(--bg-canvas)', border: isMember ? `1px solid ${c.color}` : '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>{c.logoEmoji}</span>
                      <span style={{ fontSize: 11, fontWeight: 800, padding: '1px 6px', borderRadius: 6, background: `${c.color}28`, color: c.color, border: `1px solid ${c.color}66` }}>
                        [{displayTag}]
                      </span>
                      <span style={{ color: c.color }}>{c.name}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{c.description}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                      Chef : {c.ownerName} • Coords : ({c.refX}, {c.refY})
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {isMember ? (
                      <button className="btn btn-sm" onClick={onLeaveGuild}>Quitter</button>
                    ) : (
                      <button className="btn btn-primary btn-sm" onClick={() => onJoinGuild(c)}>Rejoindre</button>
                    )}
                    <button className="btn btn-sm" onClick={() => { onJumpTo(c.refX, c.refY); onClose(); }}>
                      📍 QG
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
