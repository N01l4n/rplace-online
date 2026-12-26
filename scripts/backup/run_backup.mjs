import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { encryptBackupPayload } from './crypto_util.mjs';

/**
 * Automated encrypted backup runner for r/place Online.
 * Strictly reads credentials from environment variables (never hardcoded).
 *
 * Required env vars:
 *   FB_DB_URL            e.g. https://rplace-online-default-rtdb.europe-west1.firebasedatabase.app/rplace_online
 *   FB_API_KEY           Firebase Web API key
 *   FB_OWNER_EMAIL       Owner auth email
 *   FB_OWNER_PASSWORD    Owner auth password
 *   BACKUP_ENCRYPTION_KEY 64-char hex AES-256 key
 * Optional env vars:
 *   BACKUP_DIR           Destination folder (default: ./backups)
 *   RETENTION_DAYS       Minimum retention window in days (default: 30)
 *   ALLOW_SHRINK         Set to "1" only when an intentional reset/prune occurred
 *   FB_REFERER           Referer header matching API key restriction (default: https://n01l4n.github.io/)
 */

const FB_DB_URL = (process.env.FB_DB_URL || '').replace(/\/+$/, '');
const FB_API_KEY = process.env.FB_API_KEY || '';
const FB_PROJECT_ID = process.env.FB_PROJECT_ID || 'rplace-online';
const FB_BACKUP_EMAIL = process.env.FB_BACKUP_EMAIL || process.env.FB_OWNER_EMAIL || '';
const FB_BACKUP_PASSWORD = process.env.FB_BACKUP_PASSWORD || process.env.FB_OWNER_PASSWORD || '';
const GOOGLE_OAUTH_ACCESS_TOKEN = process.env.GOOGLE_OAUTH_ACCESS_TOKEN || '';
const BACKUP_KEY = process.env.BACKUP_ENCRYPTION_KEY || '';
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || './backups');
const RETENTION_DAYS = Math.max(30, Number(process.env.RETENTION_DAYS || 30));
const ALLOW_SHRINK = process.env.ALLOW_SHRINK === '1';
const FB_REFERER = process.env.FB_REFERER || 'https://n01l4n.github.io/';
const FB_SERVICE_ACCOUNT_JSON = process.env.FB_SERVICE_ACCOUNT_JSON || '';

function base64Url(input) {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * Pure Node.js Google OAuth2 access token exchange via RS256 Service Account JWT (0 npm deps).
 * Used strictly with minimal read-only scope (identitytoolkit / firebaseauth) to export full Auth hashes.
 */
async function getGoogleAccessTokenFromServiceAccount(saJsonStr) {
  const sa = JSON.parse(saJsonStr);
  if (!sa.client_email || !sa.private_key || !sa.project_id) {
    throw new Error('FB_SERVICE_ACCOUNT_JSON missing client_email, private_key, or project_id.');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform.read-only',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  );
  const signInput = `${header}.${claim}`;
  const sig = crypto.createSign('RSA-SHA256').update(signInput).sign(sa.private_key);
  const assertion = `${signInput}.${base64Url(sig)}`;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`,
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Service account OAuth2 token failed: HTTP ${res.status}`);
  }
  return { accessToken: data.access_token, projectId: sa.project_id };
}

/**
 * Exports full restorable Firebase Authentication accounts (UID, email, passwordHash, salt, providers)
 * AND the project's scrypt hashConfig via Identity Toolkit API.
 * Uses either short-lived OIDC Workload Identity Federation token (preferred, zero permanent JSON key!)
 * or a local Service Account JSON fallback.
 */
async function exportFullFirebaseAuthAccounts(accessToken, projectId) {
  const headers = { Authorization: `Bearer ${accessToken}` };
  const users = [];
  let nextPageToken = '';
  do {
    const qp = new URLSearchParams({ maxResults: '500' });
    if (nextPageToken) qp.set('nextPageToken', nextPageToken);
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:batchGet?${qp.toString()}`,
      { headers }
    );
    if (!res.ok) {
      throw new Error(`Firebase Auth accounts:batchGet failed: HTTP ${res.status}`);
    }
    const body = await res.json();
    if (Array.isArray(body.users)) users.push(...body.users);
    nextPageToken = body.nextPageToken || '';
  } while (nextPageToken);

  // Also fetch project hashConfig (requires custom role permission firebaseauth.configs.getHashConfig)
  let hashConfig = null;
  try {
    const cfgRes = await fetch(
      `https://identitytoolkit.googleapis.com/v2/projects/${encodeURIComponent(projectId)}/config`,
      { headers }
    );
    if (cfgRes.ok) {
      const cfgBody = await cfgRes.json();
      hashConfig = cfgBody?.signIn?.hashConfig || null;
    }
  } catch {
    hashConfig = null;
  }

  return { projectId, accountCount: users.length, hashConfig, users };
}

function requireEnv(name, val) {
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
}

export function computeDbStats(dbObj) {
  const chunks = dbObj?.chunks && typeof dbObj.chunks === 'object'
    ? Object.keys(dbObj.chunks).filter((k) => k !== '_rev').length
    : 0;
  const chunkMeta = dbObj?.chunk_meta && typeof dbObj.chunk_meta === 'object'
    ? Object.keys(dbObj.chunk_meta).length
    : 0;
  const pixels = dbObj?.pixels && typeof dbObj.pixels === 'object' ? Object.keys(dbObj.pixels).length : 0;
  const users = dbObj?.users && typeof dbObj.users === 'object' ? Object.keys(dbObj.users).length : 0;
  const history = dbObj?.history && typeof dbObj.history === 'object' ? Object.keys(dbObj.history).length : 0;
  const chat = dbObj?.chat && typeof dbObj.chat === 'object' ? Object.keys(dbObj.chat).length : 0;
  return { chunks, chunkMeta, pixels, users, history, chat };
}

export async function runEncryptedBackup({ sourceJsonOverride, outputDir = BACKUP_DIR, keyHex = BACKUP_KEY } = {}) {
  const startedAt = Date.now();
  fs.mkdirSync(outputDir, { recursive: true });
  const manifestPath = path.join(outputDir, 'manifest.json');
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : { version: 1, lastGoodRunAt: null, backups: [] };

  let rawText;
  let oauthToken = GOOGLE_OAUTH_ACCESS_TOKEN;
  let oauthProjectId = FB_PROJECT_ID;
  if (!sourceJsonOverride && !oauthToken && FB_SERVICE_ACCOUNT_JSON) {
    const exchanged = await getGoogleAccessTokenFromServiceAccount(FB_SERVICE_ACCOUNT_JSON);
    oauthToken = exchanged.accessToken;
    oauthProjectId = exchanged.projectId;
  }

  if (sourceJsonOverride) {
    rawText = typeof sourceJsonOverride === 'string' ? sourceJsonOverride : JSON.stringify(sourceJsonOverride);
  } else {
    requireEnv('FB_DB_URL', FB_DB_URL);
    requireEnv('BACKUP_ENCRYPTION_KEY', keyHex);

    let dbRes;
    if (FB_BACKUP_EMAIL && FB_BACKUP_PASSWORD && FB_API_KEY) {
      // Dedicated read-only backup account (never requires Owner password!)
      const authRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FB_API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Referer: FB_REFERER },
        body: JSON.stringify({ email: FB_BACKUP_EMAIL, password: FB_BACKUP_PASSWORD, returnSecureToken: true }),
      });
      const authData = await authRes.json();
      if (!authRes.ok || !authData.idToken) {
        throw new Error(`Firebase backup user authentication failed: HTTP ${authRes.status}`);
      }
      dbRes = await fetch(`${FB_DB_URL}.json?auth=${encodeURIComponent(authData.idToken)}`);
    } else if (oauthToken) {
      dbRes = await fetch(`${FB_DB_URL}.json?access_token=${encodeURIComponent(oauthToken)}`);
    } else {
      throw new Error('Provide either GOOGLE_OAUTH_ACCESS_TOKEN (OIDC WIF) or FB_BACKUP_EMAIL + FB_BACKUP_PASSWORD + FB_API_KEY.');
    }
    if (!dbRes.ok) {
      throw new Error(`Firebase RTDB export failed: HTTP ${dbRes.status}`);
    }
    rawText = await dbRes.text();
  }

  const parsed = JSON.parse(rawText);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Backup integrity error: exported payload is not a JSON object.');
  }
  const stats = computeDbStats(parsed);

  // Anti-wipe & corruption guard against previous healthy backup
  const prevGood = manifest.backups[manifest.backups.length - 1];
  if (prevGood && !ALLOW_SHRINK) {
    if (prevGood.stats.chunks >= 5 && stats.chunks < Math.floor(prevGood.stats.chunks * 0.8)) {
      throw new Error(`ANTI_WIPE_GUARD: chunks dropped from ${prevGood.stats.chunks} to ${stats.chunks}. Aborting!`);
    }
    if ((prevGood.stats.chunkMeta || 0) >= 5 && stats.chunkMeta < Math.floor(prevGood.stats.chunkMeta * 0.8)) {
      throw new Error(`ANTI_WIPE_GUARD: chunk_meta dropped from ${prevGood.stats.chunkMeta} to ${stats.chunkMeta}. Aborting!`);
    }
    if (prevGood.stats.users >= 2 && stats.users < Math.floor(prevGood.stats.users * 0.8)) {
      throw new Error(`ANTI_WIPE_GUARD: users dropped from ${prevGood.stats.users} to ${stats.users}. Aborting!`);
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const rtdbFile = `rtdb_${stamp}.enc`;
  const plainBuf = Buffer.from(rawText, 'utf8');
  const enc = encryptBackupPayload(plainBuf, keyHex);
  fs.writeFileSync(path.join(outputDir, rtdbFile), enc.envelope);

  // Separate encrypted Auth snapshot:
  // - With OIDC WIF (or Service Account): exports FULL restorable Firebase Auth accounts (UID, email, passwordHash, salt, hashConfig, providers).
  let fullAuthExport = null;
  if (!sourceJsonOverride && oauthToken) {
    fullAuthExport = await exportFullFirebaseAuthAccounts(oauthToken, oauthProjectId);
  }
  const authSnapshot = {
    exportedAt: new Date().toISOString(),
    hasFullAuthHashes: Boolean(fullAuthExport),
    hasHashConfig: Boolean(fullAuthExport?.hashConfig),
    authAccountCount: fullAuthExport ? fullAuthExport.accountCount : Object.keys(parsed.users || {}).length,
    hashConfig: fullAuthExport ? fullAuthExport.hashConfig : null,
    firebaseAuthAccounts: fullAuthExport ? fullAuthExport.users : null,
    rtdbUsers: parsed.users || {},
    rtdbUsernames: parsed.usernames || {},
  };
  const authFile = `auth_accounts_${stamp}.enc`;
  const authEnc = encryptBackupPayload(Buffer.from(JSON.stringify(authSnapshot), 'utf8'), keyHex);
  fs.writeFileSync(path.join(outputDir, authFile), authEnc.envelope);

  const entry = {
    id: stamp,
    createdAt: new Date().toISOString(),
    rtdbFile,
    rtdbPlainSha256: enc.plainSha256,
    rtdbCipherSha256: enc.cipherSha256,
    rtdbPlainBytes: enc.plainBytes,
    rtdbCipherBytes: enc.cipherBytes,
    authFile,
    authPlainSha256: authEnc.plainSha256,
    authCipherSha256: authEnc.cipherSha256,
    stats,
    durationMs: Date.now() - startedAt,
  };

  manifest.backups.push(entry);
  manifest.lastGoodRunAt = entry.createdAt;

  // Enforce retention >= 30 days AND always keep at least the last 10 healthy snapshots
  const cutoffMs = Date.now() - RETENTION_DAYS * 86_400_000;
  while (manifest.backups.length > 10) {
    const oldest = manifest.backups[0];
    if (new Date(oldest.createdAt).getTime() >= cutoffMs) break;
    manifest.backups.shift();
    for (const f of [oldest.rtdbFile, oldest.authFile]) {
      const fp = path.join(outputDir, f);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    }
  }

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  return entry;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  runEncryptedBackup()
    .then((e) => {
      console.log(`BACKUP_OK: ${e.rtdbFile} (${e.rtdbPlainBytes}B -> ${e.rtdbCipherBytes}B AES-256-GCM, sha256=${e.rtdbPlainSha256.slice(0, 12)}..., ${e.durationMs}ms)`);
    })
    .catch((err) => {
      console.error('BACKUP_FAILED:', err.message);
      process.exit(1);
    });
}
