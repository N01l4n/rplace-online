# Politique de sécurité (ISO/IEC 27001:2022)

## Périmètre

Cette politique couvre le projet **r/place Online** hébergé sur `https://n01l4n.github.io/rplace-online/` ainsi que sa page d'état `https://n01l4n.github.io/rplace-online/status/` et son infrastructure Firebase (`rplace-online`).

## Mesures de sécurité en place

- **Transport & Intégrité** : HTTPS obligatoire avec HSTS (`max-age=31556952`), bundle autonome ES2019 (zéro CDN externe), Subresource Integrity (`SHA-384`) sur les scripts et feuilles de style, politique CSP stricte (`script-src 'self'`, `object-src 'none'`, `frame-src 'none'`, `upgrade-insecure-requests`).
- **Contrôle d'accès & Confidentialité** : règles Firebase Realtime Database strictement cloisonnées (`HTTP 401` sur l'ensemble des nœuds privés `/users`, `/history`, `/timelapse_log`, `/chunk_meta`, `/pixel_times`, `/reports`, `/audit_logs`, `/dms`, `/cooldowns`, `/device_locks`, `/banned_devices`), zéro horodatage privé ni adresse e-mail exposés sur les flux publics.
- **Validation des entrées & fichiers** : vérification binaire par magic bytes (PNG/JPEG/WebP), protection contre les bombes de décompression (`<= 4096×4096`), détection de polyglottes/scripts, plafonnement JSON à 5 Mo et protection anti-pollution de prototype.
- **Continuité & Sauvegardes** : sauvegardes automatiques chiffrées **AES-256-GCM** toutes les 6 heures dans un dépôt strictement privé via fédération d'identité **OIDC (Workload Identity Federation)** sans clé JSON permanente, avec contrôle d'intégrité SHA-256.

## Signaler une vulnérabilité

Si vous découvrez une faille de sécurité, merci de ne pas l'exploiter ni de la publier avant correction :

1. Utilisez le formulaire de signalement intégré au site (icône bouclier `🛡️` -> catégorie `🐞 Signaler un bug ou problème technique`).
2. Ou ouvrez un avis de sécurité privé (GitHub Security Advisory) sur `https://github.com/N01l4n/rplace-online/security/advisories/new`.

Nous nous engageons à accuser réception rapidement et à traiter toute faille critique en priorité absolue.
