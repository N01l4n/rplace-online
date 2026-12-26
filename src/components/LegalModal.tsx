import React, { useEffect, useRef, useState } from 'react';
import { APP_BUILD_VERSION } from '../utils/version';

interface LegalModalProps {
  initialSection?: string | null;
  onClose: () => void;
  onOpenReport: () => void;
}

interface TocItem {
  id: string;
  num: string;
  icon: string;
  label: string;
}

const TOC: TocItem[] = [
  { id: 'sec-01', num: '01', icon: '🎨', label: 'Présentation' },
  { id: 'sec-02', num: '02', icon: '⚖️', label: 'Mentions légales' },
  { id: 'sec-03', num: '03', icon: '👤', label: 'Éditeur' },
  { id: 'sec-04', num: '04', icon: '☁️', label: 'Hébergement & prestataires' },
  { id: 'sec-05', num: '05', icon: '📜', label: 'Conditions d utilisation (CGU)' },
  { id: 'sec-06', num: '06', icon: '🔒', label: 'Politique de confidentialité' },
  { id: 'sec-07', num: '07', icon: '📊', label: 'Données personnelles' },
  { id: 'sec-08', num: '08', icon: '🍪', label: 'Cookies & stockage local' },
  { id: 'sec-09', num: '09', icon: '🛡️', label: 'Sécurité et cybersécurité' },
  { id: 'sec-10', num: '10', icon: '💾', label: 'Sauvegardes & restauration' },
  { id: 'sec-11', num: '11', icon: '🚨', label: 'Modération & signalements' },
  { id: 'sec-12', num: '12', icon: '©️', label: 'Propriété intellectuelle' },
  { id: 'sec-13', num: '13', icon: '🖌️', label: 'Créations des utilisateurs' },
  { id: 'sec-14', num: '14', icon: '🇪🇺', label: 'Droits des utilisateurs (RGPD)' },
  { id: 'sec-15', num: '15', icon: '📡', label: 'Disponibilité du service' },
  { id: 'sec-16', num: '16', icon: '✉️', label: 'Contact' },
  { id: 'sec-17', num: '17', icon: '🕒', label: 'Historique & FAQ' },
];

const FAQ_ITEMS: Array<{ q: string; a: string }> = [
  {
    q: 'Mes données sont elles protégées ?',
    a: 'Oui. Les échanges sont chiffrés en HTTPS/TLS, les mots de passe sont hachés avec scrypt par Firebase Authentication (illisibles par quiconque), les accès privés sont verrouillés côté serveur et les sauvegardes automatiques sont chiffrées en AES-256-GCM. Aucun service en ligne ne peut toutefois garantir une invulnérabilité absolue.',
  },
  {
    q: 'Où sont hébergées mes données ?',
    a: 'La base de données temps réel du jeu est hébergée en Union européenne (Firebase Realtime Database, région europe-west1 en Belgique). L interface statique du site est diffusée par GitHub Pages, et l authentification est assurée par Google Firebase Authentication (transferts encadrés par les clauses contractuelles types UE).',
  },
  {
    q: 'Qui peut voir mon adresse e-mail ?',
    a: 'Jamais les autres joueurs. Votre adresse e-mail est uniquement accessible à l administrateur unique du projet pour la gestion technique du compte, la modération ou le traitement de vos demandes RGPD.',
  },
  {
    q: 'Qui peut consulter mes messages privés ?',
    a: 'Les règles serveur isolent chaque conversation privée aux deux participants identifiés par leur compte. L administrateur unique dispose d un accès technique de modération/sauvegarde uniquement en cas de signalement ou d obligation légale.',
  },
  {
    q: 'Mes pixels sont ils sauvegardés ?',
    a: 'Oui. Les pixels sont enregistrés en base temps réel (blocs compressés et delta en direct) et inclus dans nos sauvegardes automatiques chiffrées exécutées toutes les 6 heures.',
  },
  {
    q: 'Que deviennent mes créations si je supprime mon compte ?',
    a: 'La suppression de votre compte efface votre profil, votre adresse e-mail, votre réservation de pseudo, vos messages tchat et vos tickets. Les pixels déjà fusionnés dans l œuvre collective de la toile restent anonymement partie intégrante du dessin communautaire.',
  },
  {
    q: 'Comment supprimer mon compte ?',
    a: 'Ouvrez un ticket via le bouton 🛡️ en choisissant la demande de suppression de compte (RGPD). L effacement complet de vos données actives et le déblocage de votre appareil sont réalisés dans les meilleurs délais.',
  },
  {
    q: 'Comment récupérer mon compte ?',
    a: 'Depuis la fenêtre de connexion, utilisez l option « Mot de passe oublié » avec l adresse e-mail associée à votre compte. Un lien officiel de réinitialisation vous est envoyé automatiquement par Firebase Authentication.',
  },
  {
    q: 'Comment signaler un problème de sécurité ?',
    a: 'Utilisez le formulaire de ticket sécurisé (bouton 🛡️) en précisant « Sécurité / Faille / Compte compromis ». Seul le responsable du site peut lire les tickets. Ne divulguez jamais votre mot de passe dans un ticket.',
  },
  {
    q: 'Comment contester une sanction ?',
    a: 'Vous pouvez expliquer votre situation via le système de tickets (🛡️) en indiquant votre pseudo et la date de la sanction. Chaque demande est réexaminée manuellement.',
  },
  {
    q: 'Pourquoi certaines données sont elles enregistrées sur mon appareil ?',
    a: 'Uniquement pour faire fonctionner le jeu confortablement sans aucun traceur publicitaire : garder votre session connectée, mémoriser votre thème, conserver vos templates localement, mettre en cache les blocs de la toile (IndexedDB) pour économiser votre forfait mobile, éviter de réafficher le tutoriel ou les nouveautés déjà lus, et limiter les abus multicomptes.',
  },
  {
    q: 'Que se passe t il lors d une nouvelle saison ?',
    a: 'La Saison 1 continue actuellement sans date de fin imposée et sans aucune réinitialisation automatique. Si une nouvelle saison est décidée à l avenir, l ancienne toile et ses classements pourront être archivés dans le Panthéon tout en conservant vos comptes, vos guildes et vos statistiques de carrière.',
  },
];

export const LegalModal: React.FC<LegalModalProps> = ({ initialSection, onClose, onOpenReport }) => {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activeSec, setActiveSec] = useState<string>(initialSection || 'sec-01');

  const scrollToSection = (id: string) => {
    setActiveSec(id);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!initialSection) return;
    const t = window.setTimeout(() => scrollToSection(initialSection), 60);
    return () => window.clearTimeout(t);
  }, [initialSection]);

  const copySectionLink = (id: string) => {
    try {
      const url = `${window.location.origin}${window.location.pathname}#legal=${id}`;
      navigator.clipboard?.writeText(url).catch(() => {});
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const SectionHeading: React.FC<{ id: string; num: string; icon: string; title: string }> = ({ id, num, icon, title }) => (
    <div id={id} className="legal-sec-head">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <span className="legal-num-badge">{num}</span>
        <span>{icon}</span>
        <strong>{title}</strong>
      </div>
      <button
        type="button"
        className="btn btn-sm"
        style={{ padding: '3px 8px', fontSize: 11 }}
        title="Copier le lien direct vers cette rubrique"
        onClick={() => copySectionLink(id)}
      >
        {copiedId === id ? '✓ Copié' : '🔗 Lien'}
      </button>
    </div>
  );

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="legal-modal-title" onClick={onClose}>
      <div className="modal-card wide" style={{ height: 'min(92dvh, 860px)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
            <span>⚖️</span>
            <strong id="legal-modal-title">Mentions légales, confidentialité et cybersécurité</strong>
            <span className="pill" style={{ padding: '2px 9px', fontSize: 11, fontFamily: 'var(--font-mono)' }}>
              Doc v2.0 · 21.12.2026
            </span>
          </div>
          <button type="button" className="btn btn-sm" aria-label="Fermer les mentions légales" onClick={onClose}>✕</button>
        </div>

        <div ref={bodyRef} className="modal-body legal-body">
          {/* Interactive Table of Contents */}
          <div className="stat-card legal-toc-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
              <strong style={{ fontSize: 13 }}>📑 Sommaire interactif (17 rubriques)</strong>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Document informatif aligné sur le RGPD, la LCEN et les recommandations CNIL (non certifié par un cabinet juridique).
              </span>
            </div>
            <div className="legal-toc-grid">
              {TOC.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`legal-toc-btn ${activeSec === item.id ? 'active' : ''}`}
                  onClick={() => scrollToSection(item.id)}
                >
                  <span className="legal-toc-num">{item.num}</span>
                  <span>{item.icon}</span>
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 01 */}
          <section className="stat-card legal-sec">
            <SectionHeading id="sec-01" num="01" icon="🎨" title="Présentation de r/place Online" />
            <p>
              <strong>r/place Online</strong> est une plateforme communautaire indépendante, gratuite et sans publicité permettant à des joueurs connectés de collaborer en temps réel sur une toile de pixel art de <strong>3 000 × 2 000 pixels</strong> avec une palette de <strong>256 couleurs</strong>. Ce projet n'est ni affilié, ni sponsorisé, ni géré par Reddit Inc.
            </p>
          </section>

          {/* 02 & 03 */}
          <div className="grid-2">
            <section className="stat-card legal-sec">
              <SectionHeading id="sec-02" num="02" icon="⚖️" title="Mentions légales" />
              <p>
                Conformément aux dispositions de la loi n° 2004-575 du 21 juin 2004 pour la confiance dans l'économie numérique (LCEN), le présent document informe les utilisateurs de l'identité de l'éditeur, des hébergeurs, des conditions d'utilisation et des traitements de données mis en œuvre sur <code>r/place Online</code>.
              </p>
            </section>
            <section className="stat-card legal-sec">
              <SectionHeading id="sec-03" num="03" icon="👤" title="Éditeur et responsable de publication" />
              <p>
                Le site est édité par une personne physique à titre <strong>personnel et non professionnel</strong>, sans activité commerciale, sans vente et sans financement publicitaire. En application de l'<strong>article 1-1, II de la LCEN</strong> (loi n° 2004-575 modifiée par la loi SREN n° 2024-449 du 21 mai 2024), un éditeur non professionnel peut préserver son anonymat vis-à-vis du public en publiant les nom, dénomination sociale et adresse de son hébergeur, sous réserve de la mise à disposition de ses éléments d'identification personnelle auprès de cet hébergeur (soumis au secret professionnel, non opposable à l'autorité judiciaire). Tout contact s'effectue via le système de tickets intégré (rubrique 16).
              </p>
            </section>
          </div>

          {/* 04 */}
          <section className="stat-card legal-sec">
            <SectionHeading id="sec-04" num="04" icon="☁️" title="Hébergement et prestataires techniques réels" />
            <p style={{ marginBottom: 8 }}>
              Voici la liste exacte des seuls services techniques réellement utilisés par la version actuelle (<code>{APP_BUILD_VERSION}</code>) :
            </p>
            <div className="legal-table-wrap">
              <table className="legal-table">
                <thead>
                  <tr>
                    <th>Prestataire / Service</th>
                    <th>Rôle réel dans le jeu</th>
                    <th>Localisation</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <strong>GitHub Pages</strong> (GitHub, Inc.)
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                        88 Colin P Kelly Jr St, San Francisco, CA 94107, États Unis
                      </div>
                    </td>
                    <td>Hébergement de l'interface statique du site et du fichier de version</td>
                    <td>États Unis / CDN mondial</td>
                  </tr>
                  <tr>
                    <td>
                      <strong>Firebase Authentication</strong> (Google LLC / Google Ireland Limited)
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                        1600 Amphitheatre Parkway, Mountain View, CA 94043, États Unis · EEE : Gordon House, Barrow Street, Dublin 4, Irlande
                      </div>
                    </td>
                    <td>Création de comptes, connexion, e-mails de vérification et réinitialisation</td>
                    <td>Google Cloud (clauses UE)</td>
                  </tr>
                  <tr>
                    <td>
                      <strong>Firebase Realtime Database</strong> (Google Cloud / Google Ireland Limited)
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                        Gordon House, Barrow Street, Dublin 4, Irlande
                      </div>
                    </td>
                    <td>Toile temps réel (blocs RLE et pixels), profils, tchats, guildes, tickets, paramètres</td>
                    <td><strong>Union européenne (<code>europe-west1</code>, Belgique)</strong></td>
                  </tr>
                  <tr>
                    <td><strong>GitHub Actions & Google Cloud IAM / OIDC</strong></td>
                    <td>Exécution automatisée des sauvegardes chiffrées (authentification temporaire sans clé permanente)</td>
                    <td>Infrastructure privée sécurisée</td>
                  </tr>
                  <tr>
                    <td><strong>esm.sh</strong> (CDN externe)</td>
                    <td>Chargement des bibliothèques JavaScript React 19 nécessaires à l'interface</td>
                    <td>CDN mondial</td>
                  </tr>
                  <tr>
                    <td><strong>api.country.is</strong> & <strong>flagcdn.com</strong></td>
                    <td>Détection facultative du code pays à 2 lettres et affichage de l'icône drapeau dans le tchat</td>
                    <td>CDN / API externe</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p style={{ fontSize: 11.5, marginTop: 8 }}>
              Aucun outil publicitaire, aucun Google Analytics et aucun outil de mesure d'audience tiers (tel que GoatCounter) n'est installé sur r/place Online.
            </p>
          </section>

          {/* 05 */}
          <section className="stat-card legal-sec">
            <SectionHeading id="sec-05" num="05" icon="📜" title="Conditions générales d'utilisation (CGU)" />
            <ul className="update-v38-list">
              <li><strong>Accès libre et comptes</strong> : l'observation de la toile est libre sans inscription. La pose de pixels et l'envoi de messages nécessitent un compte personnel (adresse e-mail valide, pseudo unique de 3 à 24 caractères, mot de passe d'au moins 8 caractères). Les mineurs utilisent le service sous la responsabilité de leurs représentants légaux.</li>
              <li><strong>Nature collaborative et temporaire de la toile</strong> : chaque pixel posé rejoint une toile partagée et peut être recouvert à tout moment par un autre joueur, dans le respect du délai individuel configuré côté serveur (60 secondes par défaut).</li>
              <li><strong>Guildes et échanges</strong> : les joueurs peuvent rejoindre ou créer des guildes et discuter dans le tchat global, le tchat de guilde ou par messages privés dans le respect mutuel.</li>
              <li><strong>Comportements strictement interdits</strong> : bots, scripts d'automatisation, contournement du délai, multicompte abusif, contenus illicites, haineux, discriminatoires, pornographiques, menaces, harcèlement, divulgation de données personnelles (doxxing), usurpation d'identité, spam massif ou tentative d'intrusion technique.</li>
              <li><strong>Évolutions et saisons</strong> : la plateforme peut évoluer ou faire l'objet de maintenances. La Saison 1 est en cours sans date de fin imposée ; aucune clause ne limite vos droits légaux impératifs.</li>
            </ul>
          </section>

          {/* 06 & 07 */}
          <section className="stat-card legal-sec">
            <SectionHeading id="sec-06" num="06" icon="🔒" title="Politique de confidentialité" />
            <p>
              Nous appliquons le principe de minimisation : seules les données strictement nécessaires au jeu multijoueur, à la sécurité et à la modération sont traitées. Aucune donnée personnelle n'est vendue, louée ou cédée à des fins commerciales.
            </p>
            <div className="grid-2" style={{ marginTop: 8 }}>
              <div style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)' }}>
                <strong style={{ fontSize: 12.5 }}>🌍 Informations publiques (visibles par les joueurs)</strong>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                  Votre pseudo, vos pixels (coordonnées, couleur, heure dans l'inspecteur et le Timelapse), votre compteur de pixels, votre position au classement et dans le Panthéon, votre tag de guilde, votre drapeau pays et vos messages dans le tchat global.
                </div>
              </div>
              <div style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)' }}>
                <strong style={{ fontSize: 12.5 }}>🔐 Informations privées (jamais exposées aux joueurs)</strong>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                  Votre adresse e-mail, votre identifiant interne (UID), vos messages privés (isolés entre les deux participants), vos tickets de signalement, vos sanctions éventuelles et vos templates locaux (qui ne quittent jamais votre appareil).
                </div>
              </div>
            </div>
          </section>

          <section className="stat-card legal-sec">
            <SectionHeading id="sec-07" num="07" icon="📊" title="Inventaire des données personnelles (Tableau RGPD)" />
            <div className="legal-table-wrap">
              <table className="legal-table">
                <thead>
                  <tr>
                    <th>Donnée traitée</th>
                    <th>Finalité & Base légale</th>
                    <th>Requis ?</th>
                    <th>Conservation & Suppression</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>Adresse e-mail, UID, mot de passe (hash scrypt)</strong></td>
                    <td>Authentification, sécurité, récupération de compte (Exécution du service)</td>
                    <td>Obligatoire pour jouer</td>
                    <td>Durée de vie du compte ; effacée sur demande RGPD (ticket)</td>
                  </tr>
                  <tr>
                    <td><strong>Pseudonyme, rôle, guilde, statistiques, classement</strong></td>
                    <td>Profil public, classements, Panthéon, collaboration (Exécution du service)</td>
                    <td>Obligatoire (guilde facultative)</td>
                    <td>Durée de vie du compte ; effacés sur demande RGPD</td>
                  </tr>
                  <tr>
                    <td><strong>Pixels, coordonnées, couleurs, dates/heures, historique</strong></td>
                    <td>Affichage de la toile, inspecteur, Timelapse et Panthéon (Exécution du service)</td>
                    <td>Lors d'un placement</td>
                    <td>Conservés dans l'œuvre collective et archives de saisons</td>
                  </tr>
                  <tr>
                    <td><strong>Tchat global, guilde et Messages Privés (MP)</strong></td>
                    <td>Communication entre joueurs (Exécution du service)</td>
                    <td>Facultatif</td>
                    <td>Derniers messages actifs ; supprimables à la demande ou modération</td>
                  </tr>
                  <tr>
                    <td><strong>Signalements, tickets, sanctions, bans, journaux admin</strong></td>
                    <td>Sécurité, lutte anti abus et preuve de modération (Intérêt légitime)</td>
                    <td>En cas d'incident</td>
                    <td>Durée nécessaire à la modération et prévention des abus</td>
                  </tr>
                  <tr>
                    <td><strong>Présence en ligne (ID de session anonyme + horodatage)</strong></td>
                    <td>Compteur de joueurs connectés (Intérêt légitime)</td>
                    <td>Automatique</td>
                    <td>Éphémère (supprimé à la fermeture ou purgé après ~2 min)</td>
                  </tr>
                  <tr>
                    <td><strong>Drapeau pays & données réseau techniques (IP côté prestataires)</strong></td>
                    <td>Affichage drapeau (code 2 lettres via api.country.is) et transport HTTPS par GitHub/Google/CDN (Intérêt légitime)</td>
                    <td>Automatique</td>
                    <td>Aucune IP enregistrée par r/place Online ; logs techniques soumis aux politiques des prestataires</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p style={{ fontSize: 11.5, marginTop: 8 }}>
              <strong>Transferts internationaux :</strong> la base de données du jeu est en Belgique (<code>europe-west1</code>), mais certains prestataires techniques (GitHub Pages, Firebase Auth, CDN <code>esm.sh</code>, <code>api.country.is</code>, <code>flagcdn.com</code>) peuvent traiter des requêtes techniques (dont l'adresse IP de connexion) hors UE dans le cadre de leurs garanties légales (Clauses Contractuelles Types UE / Data Privacy Framework).
            </p>
          </section>

          {/* 08 */}
          <section className="stat-card legal-sec">
            <SectionHeading id="sec-08" num="08" icon="🍪" title="Cookies et stockage local sur votre appareil" />
            <p style={{ marginBottom: 8 }}>
              <strong>Aucun cookie publicitaire ni traceur tiers</strong> n'est déposé par r/place Online. Tous les stockages locaux ci dessous sont strictement techniques et exemptés de bandeau de consentement (recommandations CNIL sur les traceurs strictement nécessaires au service expressément demandé) :
            </p>
            <div className="legal-table-wrap">
              <table className="legal-table">
                <thead>
                  <tr>
                    <th>Dispositif</th>
                    <th>Finalité exacte</th>
                    <th>Durée & Suppression</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong><code>localStorage</code></strong></td>
                    <td>Session connectée, thème clair/sombre, templates personnels, mémorisation du tutoriel et des nouveautés lues, verrou anti multicompte</td>
                    <td>Persistant jusqu'à déconnexion ou effacement des données du site dans votre navigateur</td>
                  </tr>
                  <tr>
                    <td><strong><code>IndexedDB</code></strong></td>
                    <td>Cache local des blocs compressés de la toile (économise la bande passante mobile) et verrou anti multicompte</td>
                    <td>Invalidé automatiquement à chaque mise à jour de la toile ; effaçable via les paramètres du navigateur</td>
                  </tr>
                  <tr>
                    <td><strong><code>sessionStorage</code></strong></td>
                    <td>Solution de secours légère (mémorisation temporaire si le stockage persistant est bloqué)</td>
                    <td>Effacé automatiquement à la fermeture de l'onglet</td>
                  </tr>
                  <tr>
                    <td><strong>Cache navigateur HTTP</strong></td>
                    <td>Mise en cache des scripts et feuilles de style du jeu</td>
                    <td>Géré par votre navigateur (invalidé par le numéro de version)</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* 09 */}
          <section className="stat-card legal-sec" style={{ borderColor: 'rgba(14, 165, 233, 0.45)', background: 'rgba(14, 165, 233, 0.04)' }}>
            <SectionHeading id="sec-09" num="09" icon="🛡️" title="Sécurité et cybersécurité" />
            <p style={{ marginBottom: 8 }}>
              La sécurité des joueurs et de la plateforme est une priorité constante. Voici nos engagements concrets réellement mis en œuvre (tout en rappelant honnêtement qu'aucun service connecté ne peut se prétendre inviolable à 100 %) :
            </p>
            <ul className="update-v38-list" style={{ marginBottom: 10 }}>
              <li><strong>Confidentialité & intégrité</strong> : communications chiffrées en HTTPS/TLS, mots de passe hachés côté serveur (scrypt), isolement serveur des données privées et vérification stricte de chaque écriture.</li>
              <li><strong>Contrôle d'accès & moindre privilège</strong> : droits administratifs strictement limités au propriétaire unique côté serveur, comptes techniques dédiés en lecture seule pour les sauvegardes, et vérification serveur des délais (cooldowns) et zones protégées.</li>
              <li><strong>Prévention des abus & sécurité web</strong> : politique CSP stricte, validation binaire (Magic Bytes) des images importées localement en template (rejet des faux fichiers déguisés et ré encodage RGBA sans métadonnées), limitation de débit et protection anti bots à l'inscription.</li>
              <li><strong>Continuité & gestion des incidents</strong> : sauvegardes automatiques chiffrées, surveillance d'intégrité et correction rapide en cas d'anomalie signalée.</li>
            </ul>

            <div style={{ padding: 10, borderRadius: 10, background: 'rgba(255, 69, 0, 0.08)', border: '1px solid rgba(255, 69, 0, 0.3)', marginBottom: 10 }}>
              <strong style={{ display: 'block', marginBottom: 4 }}>🔑 Comment protéger votre compte ?</strong>
              <ul className="update-v38-list">
                <li>Utilisez un mot de passe unique et robuste (au moins 12 caractères variés).</li>
                <li>Ne partagez jamais vos identifiants ni vos liens de connexion ou de réinitialisation.</li>
                <li>Méfiez vous des faux administrateurs et des liens suspects partagés dans le tchat.</li>
                <li>Déconnectez vous (bouton <code>🚪</code>) si vous jouez sur un appareil partagé ou public.</li>
                <li>Utilisez uniquement le bouton officiel « Mot de passe oublié » pour récupérer l'accès.</li>
              </ul>
              <div style={{ marginTop: 6, fontWeight: 700, fontSize: 12 }}>
                ⚠️ L'équipe de r/place Online ne vous demandera JAMAIS votre mot de passe personnel.
              </div>
            </div>

            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              <strong>Signaler confidentiellement un problème de sécurité</strong> (faille, compte compromis, usurpation d'identité ou suspicion de fuite) : ouvrez immédiatement un ticket sécurisé via le bouton <strong>🛡️</strong> (lisible uniquement par le responsable du site) sans inclure votre mot de passe.
            </div>
          </section>

          {/* 10 */}
          <section className="stat-card legal-sec">
            <SectionHeading id="sec-10" num="10" icon="💾" title="Sauvegardes automatiques et restauration" />
            <p>
              Afin de prévenir toute perte accidentelle de la toile ou des comptes, des <strong>sauvegardes automatiques chiffrées</strong> (compression puis chiffrement authentifié <strong>AES-256-GCM</strong> avec vérification d'intégrité <strong>SHA-256</strong>) sont programmées toutes les <strong>6 heures</strong> sur un environnement privé sécurisé. Elles couvrent la toile, les profils, les classements, l'historique et les données nécessaires à une reprise après incident.
            </p>
            <p style={{ marginTop: 6 }}>
              <strong>Rétention réelle & suppression de compte :</strong> les fichiers actifs de sauvegarde sont purgés automatiquement au delà de 30 jours dans l'arborescence courante, mais des archives chiffrées plus anciennes peuvent subsister dans l'historique technique des versions jusqu'à compaction manuelle. Ces archives chiffrées ne sont jamais exploitées au quotidien et ne servent qu'à la reprise après incident majeur ; en cas de restauration, nous veillons à ne pas réactiver un compte dont l'effacement RGPD a été demandé.
            </p>
          </section>

          {/* 11, 12, 13 */}
          <div className="grid-2">
            <section className="stat-card legal-sec">
              <SectionHeading id="sec-11" num="11" icon="🚨" title="Modération et signalements" />
              <p>
                Tout utilisateur peut signaler un dessin, un message ou un comportement abusif via le bouton <strong>🛡️</strong>. En cas d'infraction aux CGU, le responsable du site peut appliquer une mesure proportionnée : avertissement, ajustement du délai, suppression de message, restauration d'une zone, déconnexion forcée, suspension ou bannissement. Toute sanction peut être contestée par ticket.
              </p>
            </section>
            <section className="stat-card legal-sec">
              <SectionHeading id="sec-12" num="12" icon="©️" title="Propriété intellectuelle" />
              <p>
                Le code original, l'interface graphique et l'organisation de r/place Online sont protégés par le droit d'auteur (code source publié sous licence MIT). Les noms et marques tiers éventuellement évoqués (GitHub, Firebase, Google, Reddit) appartiennent à leurs propriétaires respectifs.
              </p>
            </section>
          </div>

          <section className="stat-card legal-sec">
            <SectionHeading id="sec-13" num="13" icon="🖌️" title="Créations des utilisateurs sur la toile" />
            <p>
              Nous ne revendiquons pas la propriété exclusive des œuvres créées par les joueurs. En posant des pixels sur la toile publique, vous acceptez simplement que votre contribution s'intègre dans une <strong>œuvre collective évolutive</strong> (pouvant être modifiée ou recouverte par d'autres participants) et autorisez gratuitement son affichage sur la toile, dans le Timelapse et dans le Panthéon des Saisons.
            </p>
          </section>

          {/* 14 & 15 */}
          <div className="grid-2">
            <section className="stat-card legal-sec" style={{ borderColor: 'rgba(16, 185, 129, 0.4)' }}>
              <SectionHeading id="sec-14" num="14" icon="🇪🇺" title="Droits des utilisateurs (RGPD)" />
              <p>
                Conformément au RGPD (UE 2016/679) et à la loi Informatique et Libertés, vous disposez des droits d'<strong>accès</strong>, de <strong>rectification</strong>, d'<strong>effacement (« droit à l'oubli »)</strong>, de <strong>limitation</strong> et d'<strong>opposition</strong>. Vous pouvez exercer ces droits gratuitement via un ticket (rubrique 16) et, en cas de réclamation, saisir la <strong>CNIL</strong> (<code>cnil.fr</code>).
              </p>
            </section>
            <section className="stat-card legal-sec">
              <SectionHeading id="sec-15" num="15" icon="📡" title="Disponibilité du service" />
              <p>
                r/place Online est proposé gratuitement « en l'état » sur des infrastructures gratuites. Des maintenances, ralentissements ou interruptions temporaires peuvent survenir sans engagement de disponibilité ininterrompue.
              </p>
            </section>
          </div>

          {/* 16 */}
          <section className="stat-card legal-sec">
            <SectionHeading id="sec-16" num="16" icon="✉️" title="Contact officiel" />
            <p style={{ marginBottom: 10 }}>
              Pour toute question, demande d'exercice de droits RGPD, suppression de compte, contestation de sanction ou signalement confidentiel de sécurité, utilisez le seul canal officiel intégré à la plateforme :
            </p>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                onClose();
                onOpenReport();
              }}
            >
              🛡️ Ouvrir un ticket sécurisé (Contact, RGPD ou Sécurité)
            </button>
          </section>

          {/* 17 + FAQ */}
          <section className="stat-card legal-sec">
            <SectionHeading id="sec-17" num="17" icon="🕒" title="Historique des versions & Questions fréquentes (FAQ)" />
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
              <strong>v2.0 (21.12.2026 · Build {APP_BUILD_VERSION})</strong> : refonte complète en 17 rubriques, tableau RGPD détaillé, inventaire stockage local & IndexedDB, rubrique Cybersécurité & protection de compte, précisions sur les sauvegardes chiffrées et FAQ 12 questions.<br />
              <strong>v1.0 (20.12.2026)</strong> : version initiale des mentions légales et de transparence.
            </div>

            <strong style={{ display: 'block', fontSize: 13, marginBottom: 8 }}>❓ FAQ : Réponses rapides</strong>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {FAQ_ITEMS.map((item) => (
                <details key={item.q} className="legal-faq-item">
                  <summary>{item.q}</summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
          </section>

          {/* Back to Top Footer */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
            >
              ↑ Retour en haut
            </button>
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
              Dernière mise à jour : 21.12.2026 · Document v2.0
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
