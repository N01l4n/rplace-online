import crypto from 'node:crypto';
import zlib from 'node:zlib';

const MAGIC = Buffer.from('RPLB1'); // 5-byte format magic header

export function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function parseKeyHex(keyHex) {
  if (typeof keyHex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(keyHex.trim())) {
    throw new Error('BACKUP_ENCRYPTION_KEY must be a 64-character hex string (256-bit AES key).');
  }
  return Buffer.from(keyHex.trim(), 'hex');
}

export function generateKeyHex() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Compresses plainBuf with gzip (level 9), then encrypts with authenticated AES-256-GCM.
 * Binary envelope: [5B MAGIC 'RPLB1'][12B IV][16B AuthTag][N bytes ciphertext]
 */
export function encryptBackupPayload(plainBuf, keyHex) {
  const key = parseKeyHex(keyHex);
  const plainSha256 = sha256Hex(plainBuf);
  const gzipped = zlib.gzipSync(plainBuf, { level: 9 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(gzipped), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const envelope = Buffer.concat([MAGIC, iv, authTag, encrypted]);
  return {
    envelope,
    plainSha256,
    cipherSha256: sha256Hex(envelope),
    plainBytes: plainBuf.length,
    gzipBytes: gzipped.length,
    cipherBytes: envelope.length,
  };
}

/**
 * Verifies ciphertext SHA-256 (if provided), authenticates & decrypts AES-256-GCM,
 * decompresses gzip, and verifies plaintext SHA-256 (if provided).
 */
export function decryptBackupPayload(envelope, keyHex, expectedCipherSha256, expectedPlainSha256) {
  const key = parseKeyHex(keyHex);
  if (!Buffer.isBuffer(envelope) || envelope.length < 34) {
    throw new Error('Encrypted backup file is truncated or invalid.');
  }
  if (!envelope.subarray(0, 5).equals(MAGIC)) {
    throw new Error('Invalid backup magic header (expected RPLB1).');
  }
  const actualCipherSha = sha256Hex(envelope);
  if (expectedCipherSha256 && actualCipherSha !== expectedCipherSha256) {
    throw new Error(`Ciphertext SHA-256 mismatch: expected ${expectedCipherSha256}, got ${actualCipherSha}`);
  }
  const iv = envelope.subarray(5, 17);
  const authTag = envelope.subarray(17, 33);
  const ciphertext = envelope.subarray(33);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const gzipped = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const plainBuf = zlib.gunzipSync(gzipped);
  const actualPlainSha = sha256Hex(plainBuf);
  if (expectedPlainSha256 && actualPlainSha !== expectedPlainSha256) {
    throw new Error(`Plaintext SHA-256 mismatch: expected ${expectedPlainSha256}, got ${actualPlainSha}`);
  }
  return { plainBuf, plainSha256: actualPlainSha, cipherSha256: actualCipherSha };
}
