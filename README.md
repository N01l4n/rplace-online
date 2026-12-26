<div align="center">

# 🎨 r/place Online

**Toile collaborative multijoueur de 3 000 × 2 000 pixels en temps réel**

[![Site en direct](https://img.shields.io/badge/Jouer_en_direct-FF4500?style=for-the-badge&logo=githubpages&logoColor=white)](https://n01l4n.github.io/rplace-online/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](#architecture)
[![React 19](https://img.shields.io/badge/React_19-61DAFB?style=for-the-badge&logo=react&logoColor=black)](#architecture)
[![Firebase Realtime](https://img.shields.io/badge/Firebase_Europe-FFCA28?style=for-the-badge&logo=firebase&logoColor=black)](#securite-et-architecture)
[![Licence MIT](https://img.shields.io/badge/Licence-MIT-10B981?style=for-the-badge)](LICENSE)

*Projet communautaire indépendant, 100 % gratuit et sans publicité, inspiré de l'expérience collaborative de pixel art en ligne (non affilié à Reddit Inc.).*

</div>

---

## ✨ Aperçu du projet

**r/place Online** propose une immense toile partagée de **6 000 000 de pixels** (`3 000 × 2 000`) avec la palette officielle de **32 couleurs**, une synchronisation instantanée en temps réel entre tous les joueurs connectés, un délai serveur strict de **60 secondes** entre chaque pixel et un écosystème complet de guildes, de tchats en direct, de templates et de timelapse.

* **Accès direct à la toile :** https://n01l4n.github.io/rplace-online/

## 🚀 Fonctionnalités principales

### 🖼️ Moteur de toile haute performance (60 FPS)
* **6 000 000 de pixels** stockés en mémoire via `Uint8Array` + tampon hors écran `Uint32Array` pour un rendu net sans flou (`imageSmoothingEnabled = false`).
* **Rendu intelligent à la demande** : consommation CPU quasi nulle au repos sur ordinateur comme sur smartphone.
* **Navigation fluide PC et mobile** : déplacement à la souris ou au doigt, pincement tactile multi pointeurs sur iPhone et Android, zoom centré sur le curseur, déplacement clavier (`Flèches`, `ZQSD`, `WASD`), placement rapide à la touche `Espace` ou `Entrée`, grille optionnelle (`G`), minicarte interactive et liens partageables vers des coordonnées précises (`#x=1500&y=1000&z=10`).
* **Animations de placement** : curseur animé avec aperçu en direct, onde de choc lumineuse, micro étincelles, son tactile Web Audio et retour haptique sur mobile.

### 🎨 Palette 32 couleurs et convertisseur de templates avancé
* **Palette exacte de 32 couleurs** (`#6D001A` à `#FFFFFF`).
* **Convertisseur perceptuel CIE Lab** : importation d'images `PNG`, `JPEG` et `WebP` avec transparence conservée, 4 algorithmes de rendu (**Floyd Steinberg**, **Atkinson**, **Tramage Bayer 4×4**, **Couleurs nettes**), réglages d'intensité du tramage, saturation, contraste, luminosité et suppression automatique du fond blanc.
* **Templates joueurs** : calques guides 100 % locaux avec suivi de progression en direct (aucun placement automatique ; le délai de 60 secondes reste toujours appliqué).

### 💬 Tchats en direct, drapeaux et guildes
* **3 salons intégrés (`💬`)** : salon **Global** en temps réel, salon privé de **Guilde** et **Messages Privés (MP)** isolés côté serveur entre les deux participants.
* **Coordonnées cliquables** : saisir `(1500, 1000)` dans un message génère un bouton qui centre directement la toile dessus.
* **Guildes avec préfixe `[TAG]`** : création et adhésion en un clic avec affichage automatique du badge coloré `[TAG]` dans le tchat.
* **Drapeaux pays** : petit drapeau affiché automatiquement à côté du pseudo (détection du code pays uniquement via `api.country.is`, sans jamais enregistrer ni exposer d'adresse IP).

### ⏱️ Timelapse, statistiques et export
* **Lecteur Timelapse** avec mode **Zoom automatique sur les dessins** ou **Toile entière 3 000 × 2 000**, vitesses `1x` à `50x`, barre temporelle et horodatage.
* **Exports haute qualité** : capture **PNG 3 000 × 2 000** complète, PNG de la vue active et **export vidéo WebM**.
* **Statistiques et classement** : compteur de joueurs en ligne, pixels par minute, couleurs les plus utilisées et classement des joueurs.

### 👑 Suite Propriétaire exclusive (`/admin`)
* **Modèle à 2 rôles stricts (`player` et `owner` unique)** : aucun compte modérateur ni administrateur secondaire.
* **16 outils de dessin en direct** sans délai : Crayon, Pinceau réglable, Gomme, Ligne, Rectangle, Rectangle rempli, Cercle, Cercle rempli, Remplissage, Pipette, Sélection de zone, Copier, Coller, Annuler et Rétablir synchronisés en ligne.
* **Tampon instantané de templates** avec barre de placement au pixel près (`1 px / 10 px`) et autoprotection en un clic.
* **Zones protégées invisibles pour les joueurs** : protection et déprotection directe sur la toile, avec avertissement clair si un joueur tente d'y poser un pixel.
* **Moteur VOID** : 7 modes de propagation (`organic`, `circular`, `irregular`, `tentacles`, `waves`, `random`, `multi`), pause, reprise, arrêt immédiat et restauration des pixels affectés.
* **Centre de tickets et gestion des utilisateurs** : filtres (Ouverts, En cours, Résolus, Corbeille), suppression définitive, alertes en direct sur l'écran d'un joueur, déconnexion forcée avec libération d'appareil, bannissement et révocation de ban.

## 🛡️ Sécurité et architecture

* **Backend dédié isolé** : Firebase Authentication et Firebase Realtime Database hébergés en Europe (`europe-west1`).
* **Règles serveur strictes** : délai atomique de 60 secondes vérifié côté serveur (`now`), validation regex des coordonnées et des pseudos, interdiction de tout champ parasite (`$other: false`), isolation serveur des MP et contrôle exclusif du rôle `owner` sur un UID unique.
* **Mots de passe 100 % invisibles** : hachage cryptographique `scrypt` côté Google, aucun mot de passe ni clé privée dans le code source ou sur GitHub.
* **Protection anti bots et anti scrapers** : Content Security Policy stricte (empreinte SHA-256 pour `importmap`, zéro script inline libre), anti clickjacking, honeypot invisible + défi mathématique + preuve de travail SHA-256 à l'inscription, limitation de requêtes et fichier `robots.txt` bloquant tous les robots scrapers et IA.
* **Transparence et RGPD** : fenêtre complète **Mentions légales, transparence et fonctionnement (`⚖️`)** et tickets dédiés aux demandes de suppression de compte.

## 📁 Architecture

```text
rplace-online/
├── index.html                  # Point d'entrée, CSP stricte et importmap ESM
├── public/robots.txt           # Blocage des scrapers et robots d'indexation
├── src/
│   ├── App.tsx                 # Orchestration principale, navigation tactile et clavier
│   ├── canvas/                 # PixelCanvasEngine (3000x2000, rendu 60 FPS, animations, outils)
│   ├── services/               # Client Firebase Auth + Realtime Database SSE
│   ├── templates/              # Convertisseur perceptuel CIE Lab + dithering
│   ├── void/                   # Moteur VOID 7 modes + restauration
│   ├── admin/                  # Panneau propriétaire 13 onglets (/admin)
│   ├── components/             # Modales (Auth, Chat, Templates, Timelapse, Guildes, Tickets, Légal)
│   ├── utils/                  # Palette 32 couleurs, drapeaux SVG/ISO, bouclier de sécurité
│   └── styles/                 # Interface responsive sombre / clair optimisée mobile et iPhone
├── scripts/                    # Scripts de build et utilitaires
├── docs/                       # Documentation technique et modèle d'e-mail HTML
└── tests/                      # Suite de tests unitaires (palette, toile, VOID, templates)
```

## 🛠️ Installation locale

```bash
npm install
npm run dev
```

## 📄 Licence

Distribué sous licence **MIT**. Consultez le fichier [LICENSE](LICENSE) pour plus de détails.
