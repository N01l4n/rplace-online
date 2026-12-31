import React, { useEffect, useRef, useState } from 'react';

export const MAJOR_UPDATE_ID = 'v48';

interface UpdateModalProps {
  onOpenPantheon: () => void;
  onOpenLegalSecurity: () => void;
  onClose: () => void;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  onOpenPantheon,
  onOpenLegalSecurity,
  onClose,
}) => {
  const [showHistory, setShowHistory] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    closeBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="update-v38-title" onClick={onClose}>
      <div
        className="modal-card wide update-v38-card"
        style={{ width: 'min(760px, 100%)', height: 'auto', maxHeight: '92vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Visual Hero Header */}
        <div className="update-v38-hero">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
              <span className="update-v38-badge">🚀 Mise à jour majeure · Version 48</span>
              <h2 id="update-v38-title" className="update-v38-title">
                🚀 Version 48 | Interface repensée, Tutoriel interactif & Convertisseur nouvelle génération
              </h2>
            </div>
            <button
              ref={closeBtnRef}
              type="button"
              className="btn btn-sm"
              aria-label="Fermer les nouveautés"
              onClick={onClose}
              style={{ flexShrink: 0, minWidth: 36, minHeight: 36 }}
            >
              ✕
            </button>
          </div>
          <p className="update-v38-intro">
            La <strong>version 48</strong> modernise l ensemble de l interface PC, tablette et mobile pour tous les joueurs, introduit un <strong>tutoriel interactif avec mini toile d entraînement</strong> pour les nouveaux arrivants, et propulse le <strong>convertisseur 256 couleurs</strong> avec le tramage adaptatif Ostromoukhov, un comparateur Avant / Après par curseur et des conversions jusqu à 2× plus rapides.
          </p>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Highlighted Preservation Card */}
          <div
            className="stat-card"
            style={{
              borderColor: 'rgba(16, 185, 129, 0.55)',
              background: 'rgba(16, 185, 129, 0.08)',
            }}
          >
            <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 4, color: '#34d399' }}>
              🎨 Vos créations sont préservées · La Saison 1 continue !
            </div>
            <div style={{ fontSize: 12.5, lineHeight: 1.55, color: 'var(--text)' }}>
              Aucune réinitialisation de la toile n a été effectuée. Vos fresques, vos pixels, vos templates locaux, vos comptes, vos guildes et l historique Saison 1 sont intégralement conservés.
            </div>
          </div>

          {/* v48 Highlights Grid */}
          <div className="grid-2">
            <div className="stat-card" style={{ borderColor: 'rgba(255, 69, 0, 0.45)' }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>✨ Interface modernisée pour tous</div>
              <ul className="update-v38-list">
                <li><strong>Nouveau design raffiné</strong> : boutons lumineux, pastille de couleur active sur « Placer un pixel », barre de progression visuelle du délai et indicateur en ligne animé.</li>
                <li><strong>Barre d accès rapide dans la palette</strong> : retrouvez vos couleurs favorites et récentes en 1 clic sans changer d onglet.</li>
                <li><strong>Info-bulles PC, classements médaillés et connexion 100 % FR</strong> : onglets fluides, affichage du mot de passe (👁️), podium visuel dans les stats et raccourcis clavier dans les paramètres.</li>
              </ul>
            </div>

            <div className="stat-card" style={{ borderColor: 'rgba(56, 189, 248, 0.45)' }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>🎓 Tutoriel interactif & Convertisseur HD v48</div>
              <ul className="update-v38-list">
                <li><strong>Tutoriel interactif en 6 étapes</strong> : mini toile 5×5 cliquable pour s entraîner à poser un pixel, navigation par glissement tactile ou flèches, et relance possible à tout moment dans Paramètres (⚙️).</li>
                <li><strong>Convertisseur plus fidèle et 2× plus rapide</strong> : tramage adaptatif <strong>Ostromoukhov</strong>, Blue Noise 16×16, filtre bilatéral préservant les contours, détection automatique Or / Paysage et correctif Burkes.</li>
                <li><strong>Studio amélioré</strong> : comparateur <strong>Avant / Après par curseur glissant (↔)</strong>, glisser-déposer d images et aperçu des nuances principales.</li>
              </ul>
            </div>
          </div>

          {/* Previous v47 Highlights Grid */}
          <div className="grid-2">
            <div className="stat-card" style={{ borderColor: 'rgba(255, 69, 0, 0.32)' }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>📱 Compatibilité universelle & Fluidité (v47)</div>
              <ul className="update-v38-list">
                <li><strong>Bundle ES2019 autonome</strong> : zéro import map et zéro esm.sh pour une compatibilité maximale sur anciens iPhone et Android.</li>
                <li><strong>Crayon magique sans latence & Mode Ultra léger</strong> : suppression totale des flous GPU sur appareils modestes.</li>
              </ul>
            </div>

            <div className="stat-card" style={{ borderColor: 'rgba(56, 189, 248, 0.32)' }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>🎬 Timelapse segmenté & Concurrence (v47.1)</div>
              <ul className="update-v38-list">
                <li><strong>Archives Timelapse segmentées + cache IndexedDB</strong> : économie massive de bande passante avec segments scellés mis en cache.</li>
                <li><strong>Séquence chronologique serveur unifiée</strong> : placements simultanés fiabilisés à 100 % sans exposer d horodatages privés.</li>
              </ul>
            </div>
          </div>

          {/* Previous v40 Feature Cards */}
          <div className="grid-2">
            <div className="stat-card" style={{ borderColor: 'rgba(255, 69, 0, 0.42)' }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>✏️ Crayon continu & Crayon intelligent (0s)</div>
              <ul className="update-v38-list">
                <li><strong>Dessin fluide au doigt ou à la souris</strong> pour les joueurs disposant officiellement d'un cooldown serveur de 0 seconde et l'Owner.</li>
                <li><strong>Mode Crayon intelligent sur template</strong> : passez le doigt sur votre modèle et chaque pixel prend automatiquement la couleur exacte attendue !</li>
                <li>Interpolation sans trous, navigation à 2 doigts sécurisée, respect strict des zones protégées et du blocage couleur identique.</li>
              </ul>
            </div>

            <div className="stat-card" style={{ borderColor: 'rgba(139, 92, 246, 0.42)' }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>🖼️ Nouveau moteur de Templates HD</div>
              <ul className="update-v38-list">
                <li><strong>7 préréglages intelligents</strong> : Automatique, Pixel Art, Drapeaux & Logos, Photographie, Noir & Blanc pur (5 neutres sans teinte parasite), Dessin et Personnalisé.</li>
                <li>Conversion perceptuelle <strong>OKLab & CIEDE2000</strong>, rééchantillonnage par moyenne de surface, netteté et préservation des contours.</li>
                <li><strong>Aperçu interactif Avant / Après</strong> zoomable avec estimation du temps, verrouillage 🔒 et modes Manquants / Erreurs / Contour.</li>
              </ul>
            </div>

            <div className="stat-card">
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>🔍 Loupe de précision & Interface mobile</div>
              <ul className="update-v38-list">
                <li><strong>Loupe 9×9 facultative</strong> au-dessus du doigt pour voir les pixels ciblés sans les masquer.</li>
                <li><strong>Tiroir d'outils mobile rétractable</strong> (Dessin, Template, Bots, Réglages) libérant un maximum d'espace sur la toile.</li>
                <li><strong>Correction définitive des boutons invisibles</strong> : toute interface masquée est totalement inactive au toucher sans interrompre les bots ni le template.</li>
              </ul>
            </div>

            <div className="stat-card">
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>🔋 Mode Économie d'énergie & Bots optimisés</div>
              <ul className="update-v38-list">
                <li><strong>Liste incrémentale des pixels manquants</strong> et cache de progression pour réduire la charge CPU et la chauffe sur iPhone.</li>
                <li><strong>Mode Économie d'énergie (🔋)</strong> activable dans les Paramètres : limite les FPS et les animations tout en gardant une précision maximale.</li>
                <li>Compactage atomique <code>ETag / If-Match</code> et conservation exacte des horodatages à la milliseconde.</li>
              </ul>
            </div>
          </div>

          {/* Expandable Full History of v38 & v39 */}
          {showHistory && (
            <div className="stat-card" style={{ fontSize: 12.5, lineHeight: 1.55, color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <strong style={{ color: '#c4b5fd', display: 'block', marginBottom: 4 }}>
                  ✨ Historique · Version 39 (Temps réel, Coordonnées & Fiabilité)
                </strong>
                <ul className="update-v38-list">
                  <li><strong>Animations temps réel partagées</strong> : cercles lumineux visibles en direct sur tous les appareils à chaque pixel posé.</li>
                  <li><strong>Coordonnées exactes de templates</strong> : saisie directe <code>X</code> / <code>Y</code>, copie 1 clic (<code>📋 Pos.</code>) et collage (<code>📌 X,Y</code>).</li>
                  <li><strong>Blocage des placements identiques</strong> : impossible d'écraser un pixel par la même couleur (zéro cooldown consommé, zéro écriture inutile).</li>
                  <li><strong>Compactage sans perte</strong> : séparation <code>/chunks</code> et <code>/chunk_meta</code> à la demande.</li>
                </ul>
              </div>
              <div>
                <strong style={{ color: 'var(--text)', display: 'block', marginBottom: 4 }}>
                  🏆 Historique · Version 38 (Panthéon, Performances & Transparence)
                </strong>
                <ul className="update-v38-list">
                  <li><strong>Panthéon des Saisons</strong> : galerie, visionneuse HD zoomable, podium, guildes, couleurs en français et export PNG.</li>
                  <li><strong>Performances & cache IndexedDB</strong> : réduction mesurée d'environ <strong>56 %</strong> du volume de la toile sur rechargement avec cache valide dans les conditions testées, tchat adaptatif et mise en veille des onglets inactifs.</li>
                  <li><strong>Sécurité & Mentions légales</strong> : sauvegardes automatiques chiffrées AES-256-GCM et refonte complète des mentions légales, confidentialité et cybersécurité (17 rubriques + FAQ).</li>
                </ul>
              </div>
              <div style={{ fontSize: 11.5 }}>
                Ce panneau est purement informatif et ne constitue pas une demande de consentement. Vous pouvez le rouvrir à tout moment depuis les Paramètres (⚙️).
              </div>
            </div>
          )}

          {/* Community Thank You */}
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 12,
              background: 'rgba(255, 69, 0, 0.08)',
              border: '1px solid rgba(255, 69, 0, 0.25)',
              fontSize: 12.5,
              lineHeight: 1.5,
            }}
          >
            <strong>❤️ Merci à la communauté :</strong> Merci à toutes les personnes qui participent à cette aventure. Chaque pixel posé contribue à écrire l'histoire de r/place Online. Continuez à créer, à collaborer et à faire vivre notre toile !
          </div>
        </div>

        {/* Fixed Bottom Action Footer */}
        <div className="update-v38-footer">
          <div className="update-v38-footer-secondary">
            <button type="button" className="btn btn-sm" onClick={() => setShowHistory((v) => !v)}>
              {showHistory ? 'Masquer l historique' : '📜 Historique (v38 & v39)'}
            </button>
            <button type="button" className="btn btn-sm" onClick={onOpenLegalSecurity}>
              🛡️ Confidentialité et sécurité
            </button>
          </div>
          <div className="update-v38-footer-primary">
            <button type="button" className="btn btn-primary" onClick={onOpenPantheon}>
              🏆 Découvrir le Panthéon
            </button>
            <button type="button" className="btn update-v38-continue-btn" onClick={onClose}>
              Continuer à jouer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
