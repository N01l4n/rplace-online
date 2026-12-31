# Procédure de Sauvegarde Chiffrée et de Récupération (r/place Online)

## 1. Architecture de sécurité (0 € / mois)
* **Chiffrement authentifié réel** : compression `gzip` niveau 9 puis chiffrement **AES-256-GCM** (`scripts/backup/crypto_util.mjs`) avec vecteur d'initialisation aléatoire (`12` octets) et balise d'authentification (`16` octets).
* **Intégrité** : double empreinte **SHA-256** (avant et après chiffrement) enregistrée dans `backups/manifest.json`.
* **Garde anti suppression accidentelle** : si le nombre de chunks ou d'utilisateurs chute de plus de `20 %` par rapport au dernier snapshot sain, le script échoue volontairement, déclenche une alerte GitHub Actions et conserve intacts tous les snapshots sains précédents (`30` jours minimum, au moins `10` snapshots conservés).
* **Détection des sauvegardes manquées** : `scripts/backup/check_staleness.mjs` vérifie que la dernière sauvegarde saine date de moins de `7` heures.

## 2. Mise en place manuelle du dépôt privé `N01l4n/rplace-backups`
1. Créer un dépôt **privé** sur GitHub nommé `rplace-backups` (ne jamais le rendre public).
2. Générer une clé AES-256 aléatoire hors ligne (64 caractères hexadécimaux) :
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   **Important** : conserver une copie hors ligne de cette clé dans un gestionnaire de mots de passe sécurisé (ne jamais la committer dans Git).
3. Dans `N01l4n/rplace-backups` -> **Settings** -> **Secrets and variables** -> **Actions**, ajouter les 5 secrets suivants :
   * `FB_DB_URL` : `https://rplace-online-default-rtdb.europe-west1.firebasedatabase.app/rplace_online`
   * `FB_API_KEY` : clé API Web restreinte du projet `rplace-online`
   * `FB_OWNER_EMAIL` : e-mail propriétaire exclusif
   * `FB_OWNER_PASSWORD` : mot de passe propriétaire
   * `FB_SERVICE_ACCOUNT_JSON` *(recommandé pour restauration complète des mots de passe Firebase Auth)* : JSON d'un compte de service Google Cloud du projet `rplace-online` avec uniquement le rôle minimal en lecture seule **Firebase Authentication Viewer** (`roles/firebaseauth.viewer`). Permet d'exporter les vrais comptes Auth (`UID`, `email`, `passwordHash`, `salt`, `providerUserInfo`, `emailVerified`).
   * `BACKUP_ENCRYPTION_KEY` : la clé hexadécimale 64 caractères générée localement (sans jamais l'afficher dans le chat ni dans les logs)
4. **Paramètre critique pour restaurer les mots de passe scrypt** : dans la Console Firebase -> **Authentication** -> **Users** -> menu `⋮` -> **Paramètres de hachage des mots de passe** (`Password hash parameters`), notez hors ligne (une seule fois, dans votre gestionnaire de mots de passe) les 4 paramètres de hachage du projet (`base64_signer_key`, `base64_salt_separator`, `rounds`, `mem_cost`). Ces 4 paramètres fixes du projet sont indispensables avec `firebase auth:import` pour restaurer les comptes sans obliger les joueurs à réinitialiser leur mot de passe.
5. Copier le dossier `scripts/backup/` dans le dépôt privé et placer `backup-schedule.yml.template` dans `.github/workflows/backup-schedule.yml`.
6. Activer les notifications e-mail GitHub Actions sur échec de workflow (Paramètres GitHub -> Notifications -> Actions).

## 3. Télécharger une sauvegarde chiffrée hors ligne
Vous pouvez à tout moment télécharger un fichier `.enc` + `manifest.json` depuis le dépôt privé (ou exécuter `run_backup.mjs` en local) et le copier sur une clé USB ou disque externe : sans `BACKUP_ENCRYPTION_KEY`, le fichier est totalement illisible.

## 4. Procédure de simulation et de restauration
1. **Simulation (recommandée avant toute action, 0 écriture)** :
   ```powershell
   $env:BACKUP_ENCRYPTION_KEY="<votre_cle_64_hex>"
   node ./scripts/backup/restore_backup.mjs --dir ./backups --dry-run
   ```
2. **Restauration partielle vers un fichier isolé** (ex. uniquement `chunks` et `pixels`) :
   ```powershell
   node ./scripts/backup/restore_backup.mjs --dir ./backups --nodes chunks,pixels --output-file ./isolated_restore.json
   ```
3. **Restauration avec fusion des modifications récentes** (`--merge-with` conserve automatiquement les pixels plus récents par horodatage `t`) :
   ```powershell
   node ./scripts/backup/restore_backup.mjs --dir ./backups --merge-with ./newer_live_dump.json --output-file ./merged_restore.json
   ```
