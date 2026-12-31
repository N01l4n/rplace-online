import React, { useEffect, useRef, useState } from 'react';
import { PALETTE_HEX } from '../utils/palette';

interface TutorialModalProps {
  username: string;
  onFinish: (openPaletteAfter?: boolean) => void;
}

interface TutoStep {
  id: string;
  emoji: string;
  badge: string;
  title: string;
  subtitle: string;
  tip: string;
}

const STEPS: readonly TutoStep[] = [
  {
    id: 'nav',
    emoji: '🗺️',
    badge: 'Navigation',
    title: 'Explorez 6 millions de pixels',
    subtitle: 'Naviguez librement sur la toile collaborative 3 000 × 2 000 en temps réel.',
    tip: 'Touchez les coordonnées (X, Y) dans la barre du haut pour vous téléporter instantanément vers un point précis.',
  },
  {
    id: 'practice',
    emoji: '🎨',
    badge: 'Atelier pratique',
    title: 'Essayez : posez un pixel ici !',
    subtitle: 'Choisissez une couleur puis touchez une case de cette mini toile d entraînement (aucun délai utilisé).',
    tip: 'Sur la vraie toile, cliquez sur « Placer un pixel » (ou touche Espace sur PC) puis confirmez votre couleur.',
  },
  {
    id: 'palette',
    emoji: '🌈',
    badge: '256 Couleurs',
    title: 'Palette intelligente, Pipette & Favoris',
    subtitle: 'Explorez 256 nuances classées par familles, recherchez par nom ou code HEX et prélevez une couleur en 1 clic.',
    tip: 'Protection anti doublon : impossible d écraser par erreur un pixel déjà de la même couleur (zéro délai perdu).',
  },
  {
    id: 'templates',
    emoji: '🖼️',
    badge: 'Templates HD',
    title: 'Dessinez des fresques avec précision',
    subtitle: 'Importez une image dans 🖼️ pour la convertir en calque guide haute fidélité sur la toile.',
    tip: 'Activez « 🎨 Auto ON » sur la barre du template : toucher une case choisit automatiquement la bonne couleur.',
  },
  {
    id: 'community',
    emoji: '💬',
    badge: 'Communauté',
    title: 'Tchat en direct, Guildes & Panthéon',
    subtitle: 'Collaborez avec les autres joueurs, partagez des coordonnées cliquables et revivez la Saison 1.',
    tip: 'Dans le tchat (💬), écrire (1500, 1000) crée un lien cliquable qui téléporte toute l équipe au bon endroit.',
  },
  {
    id: 'ready',
    emoji: '🚀',
    badge: 'Prêt à jouer',
    title: 'Fair-play, Immersion & Bienvenue !',
    subtitle: 'Tout est prêt pour votre aventure sur r/place Online. Chaque pixel compte pour la Saison 1.',
    tip: 'Vous pourrez relancer ce tutoriel à tout moment depuis les Paramètres (⚙️).',
  },
];

const DEMO_SWATCHES = [
  { idx: 2, label: 'Orange r/place' },
  { idx: 65, label: 'Rouge vif' },
  { idx: 86, label: 'Or brillant' },
  { idx: 7, label: 'Vert' },
  { idx: 13, label: 'Bleu' },
  { idx: 19, label: 'Violet' },
  { idx: 27, label: 'Noir' },
  { idx: 31, label: 'Blanc' },
];

// Initial friendly 5x5 heart outline on the tutorial mini-canvas
const INITIAL_DEMO_GRID: number[] = [
  31, 65, 31, 65, 31,
  65, 2,  65, 2,  65,
  65, 2,  2,  2,  65,
  31, 65, 2,  65, 31,
  31, 31, 65, 31, 31,
];

export const TutorialModal: React.FC<TutorialModalProps> = ({ username, onFinish }) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [demoGrid, setDemoGrid] = useState<number[]>(() => [...INITIAL_DEMO_GRID]);
  const [demoColor, setDemoColor] = useState<number>(86); // Gold
  const [demoPaintedCount, setDemoPaintedCount] = useState(0);
  const [lastPaintedCell, setLastPaintedCell] = useState<number | null>(null);
  const touchStartXRef = useRef<number | null>(null);

  const isTouchDevice =
    typeof window !== 'undefined' &&
    ('ontouchstart' in window || navigator.maxTouchPoints > 0);

  const step = STEPS[stepIdx];
  const isFirst = stepIdx === 0;
  const isLast = stepIdx === STEPS.length - 1;
  const progressPct = Math.round(((stepIdx + 1) / STEPS.length) * 100);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        setStepIdx((i) => Math.min(STEPS.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setStepIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Escape') {
        onFinish(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onFinish]);

  const handlePaintDemo = (cellIdx: number) => {
    setDemoGrid((prev) => {
      if (prev[cellIdx] === demoColor) return prev;
      const next = [...prev];
      next[cellIdx] = demoColor;
      return next;
    });
    setDemoPaintedCount((c) => c + 1);
    setLastPaintedCell(cellIdx);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Tutoriel interactif r/place Online"
      style={{ zIndex: 90 }}
      onClick={() => onFinish(false)}
    >
      <div
        className="modal-card tutorial-card"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          if (e.touches.length === 1) touchStartXRef.current = e.touches[0].clientX;
        }}
        onTouchEnd={(e) => {
          if (touchStartXRef.current === null || e.changedTouches.length === 0) return;
          const dx = e.changedTouches[0].clientX - touchStartXRef.current;
          touchStartXRef.current = null;
          if (Math.abs(dx) > 55) {
            if (dx < 0) setStepIdx((i) => Math.min(STEPS.length - 1, i + 1));
            else setStepIdx((i) => Math.max(0, i - 1));
          }
        }}
      >
        <div className="modal-header tutorial-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
            <span className="tutorial-emoji-badge" aria-hidden="true">{step.emoji}</span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                Bienvenue {username}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Étape {stepIdx + 1} sur {STEPS.length} · {step.badge}
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => onFinish(false)}>
            Passer
          </button>
        </div>

        {/* Animated gradient progress track */}
        <div className="tutorial-progress-track">
          <div className="tutorial-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="modal-body tutorial-body">
          <div>
            <div className="tutorial-title">{step.title}</div>
            <p className="tutorial-subtitle">{step.subtitle}</p>
          </div>

          {/* Step-specific interactive visual showcase */}
          {step.id === 'nav' && (
            <div className="tutorial-visual-box">
              <div className="tutorial-control-grid">
                <div className="tutorial-control-chip">
                  <span className="tutorial-chip-icon">{isTouchDevice ? '👆' : '🖱️'}</span>
                  <div>
                    <strong>Déplacer</strong>
                    <span>{isTouchDevice ? 'Glissez à 1 doigt' : 'Clic maintenu ou ZQSD / Flèches'}</span>
                  </div>
                </div>
                <div className="tutorial-control-chip">
                  <span className="tutorial-chip-icon">{isTouchDevice ? '🤏' : '🔍'}</span>
                  <div>
                    <strong>Zoomer</strong>
                    <span>{isTouchDevice ? 'Pincez à 2 doigts ou + / −' : 'Molette souris ou boutons + / −'}</span>
                  </div>
                </div>
                <div className="tutorial-control-chip">
                  <span className="tutorial-chip-icon">🎯</span>
                  <div>
                    <strong>Inspecter</strong>
                    <span>Touchez un pixel pour voir sa couleur et son auteur</span>
                  </div>
                </div>
                <div className="tutorial-control-chip">
                  <span className="tutorial-chip-icon">#</span>
                  <div>
                    <strong>Grille & Minicarte</strong>
                    <span>Activez la grille (G) et repérez les fresques</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {step.id === 'practice' && (
            <div className="tutorial-visual-box tutorial-practice-box">
              <div className="tutorial-demo-grid" role="grid" aria-label="Mini toile d entraînement 5 par 5">
                {demoGrid.map((colorIdx, i) => (
                  <button
                    key={i}
                    type="button"
                    className={`tutorial-demo-cell ${lastPaintedCell === i ? 'just-painted' : ''}`}
                    style={{ background: PALETTE_HEX[colorIdx] ?? '#ffffff' }}
                    aria-label={`Case ${i + 1}`}
                    onClick={() => handlePaintDemo(i)}
                  />
                ))}
              </div>
              <div className="tutorial-demo-controls">
                <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)' }}>
                  1. Choisissez une couleur :
                </div>
                <div className="tutorial-demo-swatches">
                  {DEMO_SWATCHES.map((sw) => (
                    <button
                      key={sw.idx}
                      type="button"
                      className={`tutorial-demo-swatch ${demoColor === sw.idx ? 'active' : ''}`}
                      style={{ background: PALETTE_HEX[sw.idx] }}
                      title={sw.label}
                      aria-label={sw.label}
                      onClick={() => setDemoColor(sw.idx)}
                    />
                  ))}
                </div>
                <div className={`tutorial-demo-status ${demoPaintedCount > 0 ? 'done' : ''}`}>
                  {demoPaintedCount > 0
                    ? `✨ Bravo ! ${demoPaintedCount} pixel${demoPaintedCount > 1 ? 's' : ''} posé${demoPaintedCount > 1 ? 's' : ''} en entraînement.`
                    : '2. Touchez une case de la grille pour peindre !'}
                </div>
              </div>
            </div>
          )}

          {step.id === 'palette' && (
            <div className="tutorial-visual-box">
              <div className="tutorial-rainbow-strip" aria-hidden="true">
                {[64, 2, 3, 86, 4, 7, 10, 14, 13, 16, 19, 22, 104, 128, 27, 29, 31].map((idx) => (
                  <span key={idx} style={{ background: PALETTE_HEX[idx] }} />
                ))}
              </div>
              <div className="tutorial-feature-pills">
                <span>🔍 Recherche par nom ou HEX</span>
                <span>💧 Pipette instantanée</span>
                <span>⭐ Couleurs favorites</span>
                <span>🕒 Couleurs récentes</span>
                <span>🛡️ Anti doublon intégré</span>
              </div>
            </div>
          )}

          {step.id === 'templates' && (
            <div className="tutorial-visual-box">
              <div className="tutorial-flow-row">
                <div className="tutorial-flow-step">
                  <span>📁</span>
                  <strong>1. Import</strong>
                  <small>PNG, JPEG, WebP</small>
                </div>
                <span className="tutorial-flow-arrow">→</span>
                <div className="tutorial-flow-step">
                  <span>🤖</span>
                  <strong>2. Conversion</strong>
                  <small>Moteur 256 couleurs</small>
                </div>
                <span className="tutorial-flow-arrow">→</span>
                <div className="tutorial-flow-step">
                  <span>🎨</span>
                  <strong>3. Auto ON</strong>
                  <small>Bonne couleur auto</small>
                </div>
              </div>
              <div className="tutorial-feature-pills" style={{ marginTop: 8 }}>
                <span>↔ Comparateur Avant / Après</span>
                <span>🔒 Verrouillage position</span>
                <span>👁️ Filtres Manquants / Erreurs</span>
              </div>
            </div>
          )}

          {step.id === 'community' && (
            <div className="tutorial-visual-box">
              <div className="tutorial-control-grid">
                <div className="tutorial-control-chip">
                  <span className="tutorial-chip-icon">💬</span>
                  <div>
                    <strong>Tchat & MP</strong>
                    <span>Discutez en direct ou cliquez un pseudo pour un MP</span>
                  </div>
                </div>
                <div className="tutorial-control-chip">
                  <span className="tutorial-chip-icon">🚩</span>
                  <div>
                    <strong>Guildes [TAG]</strong>
                    <span>Créez ou rejoignez une équipe soudée</span>
                  </div>
                </div>
                <div className="tutorial-control-chip">
                  <span className="tutorial-chip-icon">🏆</span>
                  <div>
                    <strong>Panthéon</strong>
                    <span>Explorez la galerie HD et le podium Saison 1</span>
                  </div>
                </div>
                <div className="tutorial-control-chip">
                  <span className="tutorial-chip-icon">⏱️</span>
                  <div>
                    <strong>Timelapse</strong>
                    <span>Revivez la construction de toutes les fresques</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {step.id === 'ready' && (
            <div className="tutorial-visual-box">
              <div className="tutorial-control-grid">
                <div className="tutorial-control-chip">
                  <span className="tutorial-chip-icon">⏳</span>
                  <div>
                    <strong>Délai équitable</strong>
                    <span>60 secondes entre chaque pixel pour tous</span>
                  </div>
                </div>
                <div className="tutorial-control-chip">
                  <span className="tutorial-chip-icon">👁️</span>
                  <div>
                    <strong>Mode Immersion</strong>
                    <span>Masquez l interface pour admirer ou capturer en PNG</span>
                  </div>
                </div>
                <div className="tutorial-control-chip">
                  <span className="tutorial-chip-icon">🛡️</span>
                  <div>
                    <strong>Modération</strong>
                    <span>Signalez tout abus via le bouclier de gauche</span>
                  </div>
                </div>
                <div className="tutorial-control-chip">
                  <span className="tutorial-chip-icon">⚖️</span>
                  <div>
                    <strong>Transparence</strong>
                    <span>Zéro pub, zéro revente, fonctionnement détaillé</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="tutorial-tip-box">
            💡 <span>{step.tip}</span>
          </div>
        </div>

        {/* Sticky footer: always accessible on small iPhones & Androids without scrolling */}
        <div className="tutorial-footer">
          <div className="tutorial-dots" role="tablist" aria-label="Étapes du tutoriel">
            {STEPS.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={idx === stepIdx}
                aria-label={`Étape ${idx + 1} : ${s.badge}`}
                onClick={() => setStepIdx(idx)}
                className={`tutorial-dot ${idx === stepIdx ? 'active' : idx < stepIdx ? 'visited' : ''}`}
              />
            ))}
          </div>
          <div className="tutorial-footer-actions">
            <button
              type="button"
              className="btn btn-sm"
              disabled={isFirst}
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            >
              ← Précédent
            </button>
            {isLast ? (
              <div style={{ display: 'flex', gap: 6, flex: 1 }}>
                <button type="button" className="btn btn-sm" style={{ flex: 1 }} onClick={() => onFinish(false)}>
                  Explorer la toile
                </button>
                <button type="button" className="btn btn-primary" style={{ flex: 1.4 }} onClick={() => onFinish(true)}>
                  🎨 Poser mon 1er pixel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1 }}
                onClick={() => setStepIdx((i) => Math.min(STEPS.length - 1, i + 1))}
              >
                Suivant →
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
