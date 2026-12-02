'use strict';

const crypto = require('node:crypto');
const { randomUUID } = require('node:crypto');
const { encryptSecret, decryptSecret, encryptionReady } = require('./secret-box');

const TOTP_PURPOSE = 'totp-secret';
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function base32Decode(value) {
  const clean = String(value || '').replace(/=+$/,'').toUpperCase();
  let bits = 0, buffer = 0;
  const bytes = [];
  for (const character of clean) {
    const digit = BASE32.indexOf(character);
    if (digit < 0) throw new Error('Segredo TOTP inválido.');
    buffer = (buffer << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bytes.push((buffer >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function base32Encode(value) {
  const bytes = Buffer.from(value);
  let bits = 0, buffer = 0, output = '';
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) output += BASE32[(buffer << (5 - bits)) & 31];
  return output;
}

function createTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function generateTotp(secret, timeStep = 30, offset = 0, now = Date.now()) {
  const counter = Math.floor(now / 1000 / timeStep) + offset;
  const value = Buffer.alloc(8);
  value.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac('sha1', base32Decode(secret)).update(value).digest();
  const start = digest[digest.length - 1] & 15;
  const truncated = ((digest[start] & 127) << 24)
    | ((digest[start + 1] & 255) << 16)
    | ((digest[start + 2] & 255) << 8)
    | (digest[start + 3] & 255);
  return String(truncated % 1000000).padStart(6, '0');
}

function safeCodeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function matchTotpStep(secret, token, { now = Date.now(), timeStep = 30, window = 1 } = {}) {
  const code = String(token || '').trim();
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 1000 / timeStep);
  for (let offset = -window; offset <= window; offset++) {
    if (safeCodeEqual(generateTotp(secret, timeStep, offset, now), code)) return current + offset;
  }
  return null;
}

function verifyTotp(secret, token, options) {
  return matchTotpStep(secret, token, options) !== null;
}

function buildOtpauth(secret, email) {
  const label = encodeURIComponent(`CheckPoint:${String(email).slice(0,254)}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=CheckPoint&algorithm=SHA1&digits=6&period=30`;
}

async function activeSecret(connection, account) {
  if (account.totp_secret_encrypted) return decryptSecret(account.totp_secret_encrypted, TOTP_PURPOSE);
  if (!account.totp_secret) return null;
  const encrypted = encryptSecret(account.totp_secret, TOTP_PURPOSE);
  await connection.prepare(`UPDATE users SET totp_secret_encrypted=?,totp_secret=NULL
    WHERE id=? AND totp_secret_encrypted IS NULL`).run(encrypted, account.id);
  account.totp_secret_encrypted = encrypted;
  account.totp_secret = null;
  return decryptSecret(encrypted, TOTP_PURPOSE);
}

async function consumeTotp(connection, account, token, options) {
  const secret = await activeSecret(connection, account);
  if (!secret) return { ok: false };
  const step = matchTotpStep(secret, token, options);
  if (step === null) return { ok: false };
  const result = await connection.prepare(`UPDATE users SET totp_last_used_step=? WHERE id=?
    AND (totp_last_used_step IS NULL OR totp_last_used_step < ?)`).run(step, account.id, step);
  if (result.changes !== 1) return { ok: false, replay: true };
  account.totp_last_used_step = step;
  return { ok: true, method: 'totp', step };
}

function normalizeRecoveryCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z2-9]/g, '');
}

function createRecoveryCode() {
  const random = crypto.randomBytes(20);
  let code = '';
  for (let index = 0; index < 20; index++) code += RECOVERY_ALPHABET[random[index] & 31];
  return code.match(/.{1,4}/g).join('-');
}

function hashRecoveryCode(code) {
  const normalized = normalizeRecoveryCode(code);
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(normalized, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

function verifyRecoveryHash(code, encoded) {
  const normalized = normalizeRecoveryCode(code);
  if (normalized.length !== 20 || typeof encoded !== 'string') return false;
  const [algorithm, saltValue, hashValue, extra] = encoded.split('$');
  if (algorithm !== 'scrypt' || !saltValue || !hashValue || extra !== undefined) return false;
  try {
    const expected = Buffer.from(hashValue, 'base64url');
    const actual = crypto.scryptSync(normalized, Buffer.from(saltValue, 'base64url'), expected.length, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch { return false; }
}

async function replaceRecoveryCodes(connection, userId, count = 10) {
  const codes = Array.from({ length: count }, createRecoveryCode);
  await connection.prepare('DELETE FROM totp_recovery_codes WHERE user_id=?').run(userId);
  const now = new Date().toISOString();
  for (const code of codes) {
    await connection.prepare(`INSERT INTO totp_recovery_codes(id,user_id,code_hash,created_at)
      VALUES(?,?,?,?)`).run(randomUUID(), userId, hashRecoveryCode(code), now);
  }
  return codes;
}

async function consumeRecoveryCode(connection, userId, code) {
  if (normalizeRecoveryCode(code).length !== 20) return { ok: false };
  const available = await connection.prepare(`SELECT id,code_hash FROM totp_recovery_codes
    WHERE user_id=? AND used_at IS NULL ORDER BY created_at,id`).all(userId);
  for (const item of available) {
    if (!verifyRecoveryHash(code, item.code_hash)) continue;
    const usedAt = new Date().toISOString();
    const result = await connection.prepare('UPDATE totp_recovery_codes SET used_at=? WHERE id=? AND used_at IS NULL').run(usedAt, item.id);
    return result.changes === 1 ? { ok: true, method: 'recovery', recoveryId: item.id } : { ok: false, replay: true };
  }
  return { ok: false };
}

async function verifySecondFactor(connection, account, { totpCode, recoveryCode, now } = {}) {
  if (recoveryCode) return consumeRecoveryCode(connection, account.id, recoveryCode);
  return consumeTotp(connection, account, totpCode, now === undefined ? undefined : { now });
}

async function migrateLegacyTotpSecrets(connection) {
  const rows = await connection.prepare(`SELECT id,totp_secret,totp_secret_encrypted FROM users
    WHERE totp_secret IS NOT NULL AND trim(totp_secret)!=''`).all();
  if (!rows.length) return 0;
  if (!encryptionReady()) throw new Error('Configure CHECKPOINT_MASTER_KEY antes de migrar segredos TOTP existentes.');
  for (const row of rows) {
    if (row.totp_secret_encrypted) {
      const decrypted = decryptSecret(row.totp_secret_encrypted, TOTP_PURPOSE);
      if (!safeCodeEqual(decrypted, row.totp_secret)) throw new Error('Conflito detectado ao migrar um segredo TOTP legado.');
      await connection.prepare('UPDATE users SET totp_secret=NULL WHERE id=?').run(row.id);
    } else {
      await connection.prepare('UPDATE users SET totp_secret_encrypted=?,totp_secret=NULL WHERE id=?')
        .run(encryptSecret(row.totp_secret, TOTP_PURPOSE), row.id);
    }
  }
  return rows.length;
}

module.exports = {
  TOTP_PURPOSE,
  base32Encode,
  base32Decode,
  createTotpSecret,
  generateTotp,
  matchTotpStep,
  verifyTotp,
  buildOtpauth,
  activeSecret,
  consumeTotp,
  createRecoveryCode,
  hashRecoveryCode,
  verifyRecoveryHash,
  replaceRecoveryCodes,
  consumeRecoveryCode,
  verifySecondFactor,
  migrateLegacyTotpSecrets,
};
