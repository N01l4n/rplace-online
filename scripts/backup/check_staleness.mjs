import fs from 'node:fs';
import path from 'node:path';

/**
 * Staleness monitor: fails (exit 1) if the latest healthy backup is older than MAX_AGE_HOURS (default 7h).
 * Triggers GitHub Actions failure notification if a scheduled 6-hour backup missed execution.
 */
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || './backups');
const MAX_AGE_HOURS = Number(process.env.MAX_AGE_HOURS || 7);
const manifestPath = path.join(BACKUP_DIR, 'manifest.json');

if (!fs.existsSync(manifestPath)) {
  console.error('STALENESS_ALERT: manifest.json missing! No backup has ever succeeded.');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (!manifest.lastGoodRunAt) {
  console.error('STALENESS_ALERT: lastGoodRunAt is empty.');
  process.exit(1);
}

const ageMs = Date.now() - new Date(manifest.lastGoodRunAt).getTime();
const ageHours = ageMs / 3_600_000;
if (ageHours > MAX_AGE_HOURS) {
  console.error(`STALENESS_ALERT: Latest healthy backup is ${ageHours.toFixed(2)}h old (threshold: ${MAX_AGE_HOURS}h).`);
  process.exit(1);
}

console.log(`STALENESS_OK: Latest healthy backup is ${ageHours.toFixed(2)}h old (${manifest.backups.length} snapshots retained).`);
