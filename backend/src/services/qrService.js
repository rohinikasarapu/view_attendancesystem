'use strict';

const crypto = require('crypto');
const env = require('../config/env');
const QRToken = require('../models/QRToken');
const QRSession = require('../models/QRSession');
const AppError = require('../utils/AppError');
const { verifyTicket } = require('../utils/tickets');
const { deriveKey, hmac, safeEqual, b64u, sha256Hex } = require('../utils/crypto');

const WINDOW_MS = env.QR_WINDOW_SECONDS * 1000; // fixed 5 s, see config/env.js
const key = deriveKey(env.QR_SIGNING_SECRET, 'qr-v1');

/**
 * Token format:  v1.<sessionId>.<windowStart base36>.<nonce>.<signature>
 *
 * The nonce and signature are HMACs under a server-only secret, so a token cannot be predicted
 * or forged without the backend. A token carries only the session reference and window -
 * no faculty information. The signature alone is not enough: the token must also exist in
 * the QRToken store as `active`, which lets session end revoke everything immediately.
 */
function buildToken(sessionId, windowStart) {
  const nonce = b64u(hmac(key, `n|${sessionId}|${windowStart}`).subarray(0, 12));
  const sig = b64u(hmac(key, `v1|${sessionId}|${windowStart}|${nonce}`).subarray(0, 16));
  return `v1.${sessionId}.${windowStart.toString(36)}.${nonce}.${sig}`;
}

function parseToken(token) {
  if (typeof token !== 'string' || token.length > 200) return null;
  const parts = token.split('.');
  if (parts.length !== 5 || parts[0] !== 'v1') return null;
  const [, sessionId, win36, nonce, sig] = parts;
  if (!/^[0-9a-f-]{36}$/.test(sessionId) || !/^[0-9a-z]{1,12}$/.test(win36)) return null;
  const windowStart = parseInt(win36, 36);
  if (!Number.isSafeInteger(windowStart)) return null;
  return { sessionId, windowStart, nonce, sig };
}

function isSessionLive(session, now) {
  return session && session.sessionStatus === 'active' && now < session.expiresAt.getTime();
}

/** Current token for an active session, creating the window's record if needed (idempotent). */
async function getCurrentToken(session, now = Date.now()) {
  if (!isSessionLive(session, now)) {
    throw new AppError(409, 'SESSION_NOT_ACTIVE', 'This attendance session is not active.');
  }
  const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  const token = buildToken(session.sessionId, windowStart);
  try {
    await QRToken.updateOne(
      { sessionId: session.sessionId, windowStart },
      {
        $setOnInsert: {
          tokenId: crypto.randomUUID(),
          tokenHash: sha256Hex(token),
          validFrom: new Date(windowStart),
          expiresAt: new Date(windowStart + WINDOW_MS),
          status: 'active',
        },
      },
      { upsert: true }
    );
  } catch (err) {
    if (err.code !== 11000) throw err; // concurrent poll already created this window
  }
  return {
    token,
    sessionId: session.sessionId,
    validFrom: new Date(windowStart),
    expiresAt: new Date(windowStart + WINDOW_MS),
    ttlSeconds: env.QR_WINDOW_SECONDS,
    serverTime: new Date(now),
    msRemaining: windowStart + WINDOW_MS - now,
  };
}

/**
 * Server-side verification. Does NOT consume the token: it stays valid for every faculty
 * member who scans within its window. Duplicate attendance is prevented per faculty+session.
 */
async function verifyToken(tokenString, { now = Date.now(), classroomId } = {}) {
  const parsed = parseToken(tokenString);
  if (!parsed) throw AppError.badRequest('QR_INVALID', 'This is not a valid attendance QR code.');

  const expected = buildToken(parsed.sessionId, parsed.windowStart);
  if (!safeEqual(expected, tokenString)) {
    throw AppError.badRequest('QR_INVALID', 'This is not a valid attendance QR code.');
  }

  const graceMs = env.QR_GRACE_SECONDS * 1000;
  if (now < parsed.windowStart || now > parsed.windowStart + WINDOW_MS + graceMs) {
    throw AppError.badRequest('QR_EXPIRED', 'This QR code has expired. Scan the current code on the display.');
  }

  // Independent lookups run together: one round trip instead of two.
  const [record, session] = await Promise.all([
    QRToken.findOne({ sessionId: parsed.sessionId, windowStart: parsed.windowStart, tokenHash: sha256Hex(tokenString) }),
    QRSession.findOne({ sessionId: parsed.sessionId }),
  ]);
  if (!record) throw AppError.badRequest('QR_INVALID', 'This is not a valid attendance QR code.');
  if (record.status !== 'active') {
    throw new AppError(409, 'SESSION_ENDED', 'This attendance session has ended.');
  }

  if (!session) throw AppError.badRequest('QR_INVALID', 'This is not a valid attendance QR code.');
  if (session.sessionStatus === 'ended') throw new AppError(409, 'SESSION_ENDED', 'This attendance session has ended.');
  if (!isSessionLive(session, now)) {
    throw new AppError(409, 'SESSION_NOT_ACTIVE', 'This attendance session is not active.');
  }
  if (classroomId && session.classroomId !== String(classroomId).toUpperCase()) {
    throw AppError.badRequest('QR_WRONG_CLASSROOM', 'This QR code belongs to a different classroom.');
  }
  return { session, windowStart: parsed.windowStart };
}

/**
 * After a QR scan was verified, the faculty member picks Check In / Check Out. That can take longer
 * than the 5 s QR window, so the verified scan is carried as a short-lived signed proof
 * (see routes/attendance.js validate-qr). Here the proof is checked and the session re-checked live,
 * so a session that was ended in the meantime is still refused.
 */
async function sessionFromProof(proof, expectedFacultyId, { now = Date.now() } = {}) {
  const p = verifyTicket(proof, 'qrproof', now);
  if (p.fid !== expectedFacultyId) throw new AppError(401, 'TICKET_INVALID', 'Invalid verification ticket.');
  const session = await QRSession.findOne({ sessionId: p.sid });
  if (!session) throw AppError.badRequest('QR_INVALID', 'This is not a valid attendance QR code.');
  if (session.sessionStatus === 'ended') throw new AppError(409, 'SESSION_ENDED', 'This attendance session has ended.');
  if (!isSessionLive(session, now)) throw new AppError(409, 'SESSION_NOT_ACTIVE', 'This attendance session is not active.');
  return { session };
}

module.exports = { sessionFromProof, buildToken, parseToken, getCurrentToken, verifyToken, WINDOW_MS };
