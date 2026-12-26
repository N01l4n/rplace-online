import React, { useState } from 'react';

interface TutorialModalProps {
  username: string;
  onFinish: () => void;
}

interface TutoStep {
  emoji: string;
  badge: string;
  title: string;
  body: string;
  tip: string;
}

const STEPS: readonly TutoStep[] = [
  {
    emoji: '🗺️',
    badge: 'Navigation',
    title: 'Explorez la toile 3 000 × 2 000',
    body: 'Glissez avec 1 doigt sur téléphone (ou clic maintenu / flèches / ZQSD sur PC) pour explorer les 6 millions de pixels. Pincez à 2 doigts, utilisez la molette ou les boutons + et − à droite pour zoomer avec précision.',
    tip: 'Astuce : touchez les coordonnées en haut pour sauter directement n importe où sur la toile.',
  },
  {
    emoji: '🎨',
    badge: 'Placement',
    title: 'Posez votre premier pixel',
    body: 'Touchez une case pour la sélectionner, puis cliquez sur « Placer un pixel » (ou appuyez sur Espace sur PC) pour ouvrir la palette des 256 couleurs officielles et confirmer votre pixel.',
    tip: 'Un délai serveur de 60 secondes s applique entre chaque pixel pour garder une compétition juste.',
  },
  {
    emoji: '🖼️',
    badge: 'Templates',
    title: 'Dessinez facilement avec vos templates',
    body: 'Dans l icône 🖼️, importez une image PNG, JPEG ou WebP pour la superposer en calque guide. Activez « 🎨 Auto ON » sur la barre du template : toucher une case choisit automatiquement la bonne couleur !',
    tip: 'Votre template et sa position sont sauvegardés automatiquement sur votre appareil.',
  },
  {
    emoji: '💬',
    badge: 'Communauté',
    title: 'Tchat en direct, Guildes et MP',
    body: 'Ouvrez 💬 pour discuter en temps réel avec les autres joueurs, partager des coordonnées cliquables comme (1500, 1000) ou envoyer un message privé (MP) en cliquant sur un pseudo. Rejoignez une guilde (🚩) pour obtenir votre préfixe [TAG] !',
    tip: 'Un petit drapeau pays s affiche automatiquement à côté de votre pseudo (sans jamais stocker votre IP).',
  },
  {
    emoji: '⏱️',
    badge: 'Outils & Respect',
    title: 'Timelapse, tickets et transparence',
    body: 'Revivez la création des œuvres avec le Timelapse (⏱️), signalez un abus ou ouvrez un ticket avec 🛡️, et consultez notre fonctionnement complet dans les Mentions légales (⚖️).',
    tip: 'Vous êtes prêt ! Amusez vous bien sur r/place Online.',
  },
];

export const TutorialModal: React.FC<TutorialModalProps> = ({ username, onFinish }) => {
  const [stepIdx, setStepIdx] = useState(0);
  const step = STEPS[stepIdx];
  const isFirst = stepIdx === 0;
  const isLast = stepIdx === STEPS.length - 1;
  const progressPct = Math.round(((stepIdx + 1) / STEPS.length) * 100);

  return (
    <div className="modal-backdrop" style={{ zIndex: 90 }}>
      <div
        className="modal-card"
        style={{
          width: 'min(480px, 100%)',
          borderColor: 'rgba(255, 69, 0, 0.5)',
          animation: 'springUp 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 18 }}>{step.emoji}</span>
            <strong>Bienvenue {username} ({stepIdx + 1}/{STEPS.length})</strong>
          </div>
          <button className="btn btn-sm" onClick={onFinish}>
            Passer le tuto
          </button>
        </div>

        {/* Animated progress bar */}
        <div style={{ height: 4, width: '100%', background: 'var(--border)' }}>
          <div
            style={{
              height: '100%',
              width: `${progressPct}%`,
              background: 'linear-gradient(90deg, #ff4500, #ff9900)',
              transition: 'width 0.22s ease',
            }}
          />
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                fontSize: 11,
                fontWeight: 800,
                padding: '3px 9px',
                borderRadius: 999,
                background: 'rgba(255, 69, 0, 0.18)',
                color: '#ff7043',
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
              }}
            >
              {step.badge}
            </span>
          </div>

          <div style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.3 }}>{step.title}</div>

          <p style={{ fontSize: 13.5, lineHeight: 1.6, color: 'var(--text)' }}>{step.body}</p>

          <div
            className="stat-card"
            style={{
              fontSize: 12.5,
              color: 'var(--text-muted)',
              borderColor: 'rgba(56, 189, 248, 0.35)',
              background: 'rgba(56, 189, 248, 0.06)',
            }}
          >
            💡 {step.tip}
          </div>

          {/* Step dots */}
          <div style={{ display: 'flex', justifyContent: 'center', gap: 6, marginTop: 2 }}>
            {STEPS.map((s, idx) => (
              <button
                key={s.badge}
                type="button"
                aria-label={`Étape ${idx + 1}`}
                onClick={() => setStepIdx(idx)}
                style={{
                  width: idx === stepIdx ? 22 : 8,
                  height: 8,
                  borderRadius: 999,
                  border: 'none',
                  background: idx === stepIdx ? '#ff4500' : 'var(--border)',
                  cursor: 'pointer',
                  transition: 'width 0.2s ease, background 0.2s ease',
                }}
              />
            ))}
          </div>

          {/* Navigation buttons */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4 }}>
            <button
              className="btn btn-sm"
              disabled={isFirst}
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            >
              ← Précédent
            </button>
            {isLast ? (
              <button className="btn btn-primary" style={{ flex: 1 }} onClick={onFinish}>
                🎨 Commencer à dessiner !
              </button>
            ) : (
              <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => setStepIdx((i) => Math.min(STEPS.length - 1, i + 1))}>
                Suivant →
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
