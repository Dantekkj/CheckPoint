'use strict';

const crypto = require('node:crypto');
const { getMasterKey } = require('../config');

const VERSION = 'v1';
const SALT = Buffer.from('checkpoint-cosmos-secret-box-v1', 'utf8');

function deriveKey(purpose) {
  if (typeof purpose !== 'string' || !/^[a-z0-9._-]{3,80}$/i.test(purpose)) throw new Error('Finalidade criptográfica inválida.');
  return Buffer.from(crypto.hkdfSync('sha256', getMasterKey(), SALT, Buffer.from(purpose, 'utf8'), 32));
}

function encode(value) {
  return Buffer.from(value).toString('base64url');
}

function decode(value) {
  return Buffer.from(value, 'base64url');
}

function encryptSecret(plaintext, purpose) {
  if (typeof plaintext !== 'string' || !plaintext) throw new Error('Segredo vazio não pode ser protegido.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(purpose), iv);
  cipher.setAAD(Buffer.from(`${VERSION}:${purpose}`, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [VERSION, encode(iv), encode(cipher.getAuthTag()), encode(encrypted)].join('.');
}

function decryptSecret(envelope, purpose) {
  if (typeof envelope !== 'string') throw new Error('Segredo protegido inválido.');
  const [version, ivValue, tagValue, ciphertextValue, extra] = envelope.split('.');
  if (version !== VERSION || !ivValue || !tagValue || !ciphertextValue || extra !== undefined) throw new Error('Formato de segredo protegido inválido.');
  const iv = decode(ivValue), tag = decode(tagValue), ciphertext = decode(ciphertextValue);
  if (iv.length !== 12 || tag.length !== 16 || !ciphertext.length) throw new Error('Formato de segredo protegido inválido.');
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(purpose), iv);
    decipher.setAAD(Buffer.from(`${VERSION}:${purpose}`, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Não foi possível abrir o segredo protegido com a chave mestra atual.');
  }
}

function encryptionReady() {
  try { return !!getMasterKey({ required: false }) && !!deriveKey('readiness-check'); }
  catch { return false; }
}

module.exports = { encryptSecret, decryptSecret, encryptionReady };
