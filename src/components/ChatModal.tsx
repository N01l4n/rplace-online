import React, { useEffect, useRef, useState } from 'react';
import type { ChatMessage, UserSession } from '../types';
import { backendService } from '../services/supabase';
import { FlagBadge, OWNER_COLOR_PRESETS, OWNER_FLAG_OPTIONS } from '../utils/flags';

interface ChatModalProps {
  messages: ChatMessage[];
  session: UserSession | null;
  onJumpTo: (x: number, y: number) => void;
  onOpenAuth: () => void;
  onOpenGuilds: () => void;
  onOwnerIdentitySaved: (name: string, flag: string) => void;
  onClose: () => void;
}

type ChatTab = 'global' | 'guild' | 'dm';

export const ChatModal: React.FC<ChatModalProps> = ({
  messages,
  session,
  onJumpTo,
  onOpenAuth,
  onOpenGuilds,
  onOwnerIdentitySaved,
  onClose,
}) => {
  const isOwner = session?.role === 'owner';
  const [tab, setTab] = useState<ChatTab>('global');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  // Owner-exclusive customization (safe against private-mode Storage SecurityError)
  const safeGetLs = (key: string, fallback: string) => {
    try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
  };
  const [ownerPanelOpen, setOwnerPanelOpen] = useState(false);
  const [ownerName, setOwnerName] = useState(() => safeGetLs('rplace_owner_name', session?.username || '⚡ OVERLORD'));
  const [ownerFlag, setOwnerFlag] = useState(() => safeGetLs('rplace_owner_flag', session?.flag || 'BZH'));
  const [customIsoFlag, setCustomIsoFlag] = useState('');
  const [ownerColor, setOwnerColor] = useState(() => safeGetLs('rplace_owner_color', '#FF1E42'));

  // Guild chat state
  const [guildMessages, setGuildMessages] = useState<ChatMessage[]>([]);

  // DM state
  const [dmTargetName, setDmTargetName] = useState('');
  const [dmTargetUid, setDmTargetUid] = useState<string | null>(null);
  const [dmMessages, setDmMessages] = useState<ChatMessage[]>([]);
  const [dmLookupInput, setDmLookupInput] = useState('');

  const endRef = useRef<HTMLDivElement | null>(null);

  const activeList = tab === 'global' ? messages : tab === 'guild' ? guildMessages : dmMessages;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeList.length, tab]);

  // Poll Guild Chat while tab === 'guild' (paused when tab is hidden; backed by ETag HTTP 304)
  useEffect(() => {
    if (tab !== 'guild' || !session?.guildId) return;
    let alive = true;
    const load = async (force = false) => {
      if (!force && typeof document !== 'undefined' && document.hidden) return;
      const list = await backendService.fetchGuildChat(session.guildId!);
      if (alive) setGuildMessages(list);
    };
    load(true);
    const id = window.setInterval(() => load(false), 5000);
    const onVis = () => { if (!document.hidden) load(true); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [tab, session?.guildId]);

  // Poll DM Chat while tab === 'dm' && dmTargetUid (paused when tab is hidden; backed by ETag HTTP 304)
  useEffect(() => {
    if (tab !== 'dm' || !dmTargetUid) return;
    let alive = true;
    const load = async (force = false) => {
      if (!force && typeof document !== 'undefined' && document.hidden) return;
      const list = await backendService.fetchDmMessages(dmTargetUid);
      if (alive) setDmMessages(list);
    };
    load(true);
    const id = window.setInterval(() => load(false), 4000);
    const onVis = () => { if (!document.hidden) load(true); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [tab, dmTargetUid]);

  const ownerOverrides = isOwner ? { name: ownerName, flag: ownerFlag, color: ownerColor } : undefined;

  const handleSaveOwnerStyle = async () => {
    const finalFlag = customIsoFlag.trim() ? customIsoFlag.trim().toUpperCase().slice(0, 10) : ownerFlag;
    setOwnerFlag(finalFlag);
    try {
      localStorage.setItem('rplace_owner_name', ownerName);
      localStorage.setItem('rplace_owner_flag', finalFlag);
      localStorage.setItem('rplace_owner_color', ownerColor);
    } catch {
      // ignore private storage restrictions
    }
    await backendService.updateOwnerProfile(ownerName, finalFlag);
    onOwnerIdentitySaved(ownerName, finalFlag);
    setOwnerPanelOpen(false);
  };

  const openDmWithUser = (uid: string | undefined, username: string) => {
    if (!session || !uid || uid === session.id) return;
    setDmTargetUid(uid);
    setDmTargetName(username);
    setTab('dm');
  };

  const handleLookupDmUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const uname = dmLookupInput.trim();
    if (!uname) return;
    const uid = await backendService.lookupUidByUsername(uname);
    if (!uid) {
      setError(`Utilisateur "${uname}" introuvable.`);
      return;
    }
    if (uid === session?.id) {
      setError('Vous ne pouvez pas vous envoyer de MP à vous même.');
      return;
    }
    setDmTargetUid(uid);
    setDmTargetName(uname);
    setDmLookupInput('');
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || sending) return;
    setError(null);
    setSending(true);
    let res: { ok: boolean; error?: string };
    if (tab === 'global') {
      res = await backendService.sendChatMessage(text, session, ownerOverrides);
    } else if (tab === 'guild') {
      res = await backendService.sendGuildMessage(session?.guildId || '', text, session, ownerOverrides);
      if (res.ok && session?.guildId) {
        setGuildMessages(await backendService.fetchGuildChat(session.guildId));
      }
    } else {
      res = await backendService.sendDmMessage(dmTargetUid || '', text, session, ownerOverrides);
      if (res.ok && dmTargetUid) {
        setDmMessages(await backendService.fetchDmMessages(dmTargetUid));
      }
    }
    setSending(false);
    if (!res.ok) {
      setError(res.error || 'Erreur d envoi.');
      return;
    }
    setText('');
  };

  const renderTextWithCoords = (raw: string) => {
    const parts = raw.split(/(\(\s*\d{1,4}\s*,\s*\d{1,4}\s*\))/g);
    return parts.map((part, idx) => {
      const m = part.match(/^\(\s*(\d{1,4})\s*,\s*(\d{1,4})\s*\)$/);
      if (m) {
        const cx = Number(m[1]);
        const cy = Number(m[2]);
        return (
          <button
            key={idx}
            type="button"
            onClick={() => {
              onJumpTo(cx, cy);
              onClose();
            }}
            style={{
              background: 'rgba(255, 69, 0, 0.18)',
              color: '#ff8a5c',
              border: '1px solid rgba(255, 69, 0, 0.4)',
              borderRadius: 6,
              padding: '1px 5px',
              fontFamily: 'var(--font-mono)',
              fontSize: 11.5,
              cursor: 'pointer',
              margin: '0 2px',
            }}
          >
            ({cx}, {cy})
          </button>
        );
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: 'min(620px, 100%)', height: 'min(82vh, 660px)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong>💬 Tchat en direct</strong>
            {isOwner && (
              <button className="btn btn-sm btn-primary" onClick={() => setOwnerPanelOpen((o) => !o)}>
                👑 Style & Drapeau Owner
              </button>
            )}
            {isOwner && tab === 'global' && messages.length > 0 && (
              <button
                className="btn btn-danger btn-sm"
                onClick={() => {
                  if (window.confirm('Vider tout le tchat global ?')) {
                    backendService.clearChat();
                  }
                }}
              >
                🧹 Vider
              </button>
            )}
          </div>
          <button className="btn btn-sm" onClick={onClose}>✕</button>
        </div>

        {/* Owner-exclusive intimidating identity & flag picker */}
        {isOwner && ownerPanelOpen && (
          <div style={{ padding: '12px 16px', background: 'rgba(255, 30, 66, 0.08)', borderBottom: '1px solid rgba(255, 30, 66, 0.35)' }}>
            <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 8, color: ownerColor }}>
              👑 Identité exclusive Owner (drapeau au choix + pseudo imposant)
            </div>
            <div className="grid-2" style={{ marginBottom: 8 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>Pseudo Owner</label>
                <input className="input" maxLength={24} value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="⚡ OVERLORD" />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>Drapeau (Breton, Trans, Gay, Israël, Monde...)</label>
                <select className="select" value={ownerFlag} onChange={(e) => { setOwnerFlag(e.target.value); setCustomIsoFlag(''); }}>
                  {OWNER_FLAG_OPTIONS.map((f) => (
                    <option key={f.code} value={f.code}>{f.label} ({f.code})</option>
                  ))}
                </select>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
              <input
                className="input"
                style={{ width: 150, padding: '5px 8px', fontSize: 12 }}
                maxLength={2}
                placeholder="Ou code ISO (ex: JP, KR)"
                value={customIsoFlag}
                onChange={(e) => setCustomIsoFlag(e.target.value.toUpperCase())}
              />
              <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                {OWNER_COLOR_PRESETS.map((p) => (
                  <button
                    key={p.hex}
                    type="button"
                    title={p.name}
                    onClick={() => setOwnerColor(p.hex)}
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: '50%',
                      background: p.hex,
                      border: ownerColor === p.hex ? '2px solid #fff' : '1px solid rgba(255,255,255,0.3)',
                      cursor: 'pointer',
                    }}
                  />
                ))}
              </div>
              <button className="btn btn-primary btn-sm" onClick={handleSaveOwnerStyle}>
                ✓ Appliquer
              </button>
            </div>
            <div style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
              Aperçu :
              <FlagBadge code={customIsoFlag || ownerFlag} />
              <strong style={{ color: ownerColor, textShadow: `0 0 10px ${ownerColor}88` }}>{ownerName}</strong>
              <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 5px', borderRadius: 5, background: ownerColor, color: '#fff' }}>OWNER</span>
            </div>
          </div>
        )}

        {/* 3 Chat Tabs: Global / Guild / DM */}
        <div style={{ display: 'flex', gap: 6, padding: '10px 16px', borderBottom: '1px solid var(--border)' }}>
          <button className={`btn btn-sm ${tab === 'global' ? 'btn-primary' : ''}`} onClick={() => setTab('global')}>
            🌍 Global ({messages.length})
          </button>
          <button className={`btn btn-sm ${tab === 'guild' ? 'btn-primary' : ''}`} onClick={() => setTab('guild')}>
            🛡️ Guilde {session?.guildTag ? `[${session.guildTag}]` : ''}
          </button>
          <button className={`btn btn-sm ${tab === 'dm' ? 'btn-primary' : ''}`} onClick={() => setTab('dm')}>
            ✉️ MP {dmTargetName ? `(${dmTargetName})` : ''}
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {/* DM target selector */}
          {tab === 'dm' && session && (
            <form onSubmit={handleLookupDmUser} style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                style={{ padding: '6px 10px', fontSize: 12.5 }}
                placeholder="Pseudo du joueur à contacter en MP..."
                value={dmLookupInput}
                onChange={(e) => setDmLookupInput(e.target.value)}
              />
              <button className="btn btn-sm btn-primary" type="submit">Ouvrir MP</button>
            </form>
          )}

          {/* Guild prompt if not in a guild */}
          {tab === 'guild' && !session?.guildId ? (
            <div style={{ textAlign: 'center', padding: 28 }}>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 12 }}>
                Vous n'êtes encore dans aucune guilde. Rejoignez ou créez une guilde pour obtenir votre préfixe [TAG] et accéder au tchat privé de guilde !
              </div>
              <button className="btn btn-primary btn-sm" onClick={() => { onClose(); onOpenGuilds(); }}>
                🛡️ Voir les guildes
              </button>
            </div>
          ) : tab === 'dm' && !dmTargetUid ? (
            <div style={{ textAlign: 'center', padding: 28, fontSize: 13, color: 'var(--text-muted)' }}>
              Saisissez le pseudo d'un joueur ci dessus, ou cliquez directement sur un pseudo dans le tchat Global pour démarrer une discussion privée (MP).
            </div>
          ) : (
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, paddingRight: 4 }}>
              {activeList.length === 0 ? (
                <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 13, marginTop: 28 }}>
                  Aucun message ici pour le moment.
                </div>
              ) : (
                activeList.map((m) => {
                  const oColor = m.ownerColor || '#FF1E42';
                  return (
                    <div
                      key={m.id}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 10,
                        background: m.isOwner ? `${oColor}16` : 'var(--bg-canvas)',
                        border: m.isOwner ? `1px solid ${oColor}66` : '1px solid var(--border)',
                        fontSize: 13,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 3 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <FlagBadge code={m.flag} size={18} />
                          {m.guildTag && (
                            <span
                              style={{
                                fontSize: 10.5,
                                fontWeight: 800,
                                padding: '1px 5px',
                                borderRadius: 5,
                                background: `${m.guildColor || '#3690EA'}26`,
                                color: m.guildColor || '#3690EA',
                                border: `1px solid ${m.guildColor || '#3690EA'}66`,
                              }}
                            >
                              [{m.guildTag}]
                            </span>
                          )}
                          <button
                            type="button"
                            title={m.uid && m.uid !== session?.id ? `Envoyer un MP à ${m.u}` : m.u}
                            onClick={() => openDmWithUser(m.uid, m.u)}
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              cursor: m.uid && m.uid !== session?.id ? 'pointer' : 'default',
                              fontWeight: 800,
                              fontSize: 13,
                              color: m.isOwner ? oColor : 'var(--text)',
                              textShadow: m.isOwner ? `0 0 10px ${oColor}88` : 'none',
                              letterSpacing: m.isOwner ? '0.03em' : 'normal',
                            }}
                          >
                            {m.isOwner ? '👑 ' : ''}{m.u}
                          </button>
                          {m.isOwner && (
                            <span style={{ fontSize: 9.5, fontWeight: 900, padding: '1px 6px', borderRadius: 5, background: oColor, color: '#fff', letterSpacing: '0.04em' }}>
                              OWNER
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                            {new Date(m.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          {isOwner && tab === 'global' && (
                            <button
                              type="button"
                              title="Supprimer ce message"
                              onClick={() => backendService.deleteChatMessage(m.id)}
                              style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 12 }}
                            >
                              🗑️
                            </button>
                          )}
                        </div>
                      </div>
                      <div style={{ wordBreak: 'break-word', lineHeight: 1.4 }}>{renderTextWithCoords(m.text)}</div>
                    </div>
                  );
                })
              )}
              <div ref={endRef} />
            </div>
          )}

          {error && <div style={{ color: '#f87171', fontSize: 12 }}>{error}</div>}

          {session ? (
            (tab === 'global' || (tab === 'guild' && session.guildId) || (tab === 'dm' && dmTargetUid)) && (
              <form onSubmit={handleSend} style={{ display: 'flex', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                <input
                  className="input"
                  maxLength={240}
                  placeholder={
                    tab === 'global'
                      ? 'Message global ou coordonnées (1500, 1000)...'
                      : tab === 'guild'
                      ? `Message à la guilde [${session.guildTag}]...`
                      : `Message privé à ${dmTargetName}...`
                  }
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                <button className="btn btn-primary btn-sm" type="submit" disabled={sending || !text.trim()}>
                  Envoyer
                </button>
              </form>
            )
          ) : (
            <div style={{ paddingTop: 8, borderTop: '1px solid var(--border)', textAlign: 'center' }}>
              <button className="btn btn-primary btn-sm" onClick={() => { onClose(); onOpenAuth(); }}>
                Connectez vous pour participer au tchat
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
