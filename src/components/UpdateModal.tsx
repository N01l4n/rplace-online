import React, { useEffect, useRef, useState } from 'react';

export const MAJOR_UPDATE_ID = 'v47';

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
              <span className="update-v38-badge">🚀 Mise à jour majeure · Version 47</span>
              <h2 id="update-v38-title" className="update-v38-title">
                🚀 Version 47 | Compatibilité universelle, Timelapse ultra-léger & Finition complète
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
            La <strong>version 47</strong> transforme l'architecture technique de r/place Online : démarrage ultra-rapide en un seul bundle compatible <strong>anciens iPhone et Android</strong>, <strong>Timelapse segmenté à cache persistant</strong> réduisant massivement la consommation réseau, <strong>chronologie serveur sécurisée sans divulguer d'horodatage</strong>, et finition complète de l'interface PC, tablette et mobile.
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
              Aucune réinitialisation de la toile n'a été effectuée. Vos fresques, vos pixels, vos templates locaux, vos comptes, vos guildes et l'historique Saison 1 sont intégralement conservés.
            </div>
          </div>

          {/* v47 Highlights Grid */}
          <div className="grid-2">
            <div className="stat-card" style={{ borderColor: 'rgba(255, 69, 0, 0.45)' }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>📱 Compatibilité universelle & Fluidité extrême</div>
              <ul className="update-v38-list">
                <li><strong>Suppression des import maps et de esm.sh</strong> : un unique bundle ES2019 compatible anciens iPhone (iOS 13 à 16.3) et anciens Android, avec écran de secours si un navigateur est trop ancien.</li>
                <li><strong>Crayon magique sans latence</strong> : zéro recalcul de mise en page ni re-rendu React pendant le tracé, file O(1) et envoi léger.</li>
                <li><strong>Mode Éco & Ultra léger renforcé</strong> : suppression totale des 26 flous GPU pour économiser batterie et mémoire.</li>
              </ul>
            </div>

            <div className="stat-card" style={{ borderColor: 'rgba(56, 189, 248, 0.45)' }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>🎬 Timelapse segmenté, Sécurité & Interface FR</div>
              <ul className="update-v38-list">
                <li><strong>Archives Timelapse segmentées + cache IndexedDB</strong> : chargement progressif léger sur connexion lente et 0 octet téléchargé sur les segments déjà en cache.</li>
                <li><strong>Séquence chronologique serveur sans horodatage</strong> : ordre exact garanti même lors de placements simultanés, avec règles Firebase durcies.</li>
                <li><strong>Interface 100 % française & ergonomique</strong> : cibles tactiles agrandies, palette sans chevauchement sur tablette/PC, partage accessible sur mobile et stats « dernière minute » restaurées.</li>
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
