'use strict';

const crypto = require('crypto');
const env = require('../config/env');

const encKey = Buffer.from(env.BIOMETRIC_ENC_KEY, 'hex');

/**
 * AES-256-GCM. The AAD binds a ciphertext to its owner (facultyId) so a template
 * copied from one faculty record to another fails authentication.
 */
function encryptJson(obj, aad = '') {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ct: ct.toString('base64'),
  };
}

function decryptJson(blob, aad = '') {
  const decipher = crypto.createDecipheriv('aes-256-gcm', encKey, Buffer.from(blob.iv, 'base64'));
  if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  const pt = Buffer.concat([decipher.update(Buffer.from(blob.ct, 'base64')), decipher.final()]);
  return JSON.parse(pt.toString('utf8'));
}

const sha256Hex = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Derive an independent HMAC key per purpose from a master secret. */
function deriveKey(secret, purpose) {
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret), Buffer.alloc(0), `sfa:${purpose}`, 32));
}

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

function safeEqual(a, b) {
  const ba = Buffer.isBuffer(a) ? a : Buffer.from(String(a));
  const bb = Buffer.isBuffer(b) ? b : Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(s, 'base64url');

/** Human-friendly one-time code (no ambiguous characters). */
function generateRegistrationCode(len = 8) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = crypto.randomBytes(len);
  for (let i = 0; i < len; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

module.exports = {
  encryptJson,
  decryptJson,
  sha256Hex,
  deriveKey,
  hmac,
  safeEqual,
  b64u,
  fromB64u,
  generateRegistrationCode,
};
