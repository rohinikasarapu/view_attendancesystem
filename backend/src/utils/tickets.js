'use strict';

/**
 * Stateless, server-signed, short-lived tickets. They carry the results of
 * server-side verification between steps so the client never has to be trusted
 * with boolean flags such as faceVerified / livenessVerified.
 *
 *   enroll   - issued at registration, authorises face enrolment for one facultyId
 *   identity - issued after a successful 1:N face match
 *   liveness - issued after a successful liveness challenge (single use at mark time)
 */

const env = require('../config/env');
const AppError = require('./AppError');
const { deriveKey, hmac, safeEqual, b64u, fromB64u } = require('./crypto');

const key = deriveKey(env.JWT_SECRET, 'ticket-v1');

function signTicket(payload, ttlSeconds, now = Date.now()) {
  const body = { ...payload, iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + ttlSeconds };
  const part = b64u(JSON.stringify(body));
  return `${part}.${b64u(hmac(key, part))}`;
}

function verifyTicket(token, expectedType, now = Date.now()) {
  if (typeof token !== 'string' || token.split('.').length !== 2) {
    throw new AppError(401, 'TICKET_INVALID', 'Invalid verification ticket.');
  }
  const [part, sig] = token.split('.');
  if (!safeEqual(b64u(hmac(key, part)), sig)) {
    throw new AppError(401, 'TICKET_INVALID', 'Invalid verification ticket.');
  }
  let payload;
  try {
    payload = JSON.parse(fromB64u(part).toString('utf8'));
  } catch {
    throw new AppError(401, 'TICKET_INVALID', 'Invalid verification ticket.');
  }
  if (payload.typ !== expectedType) {
    throw new AppError(401, 'TICKET_INVALID', 'Wrong ticket type.');
  }
  if (Math.floor(now / 1000) >= payload.exp) {
    throw new AppError(401, 'TICKET_EXPIRED', 'Verification expired. Please start again.');
  }
  return payload;
}

module.exports = { signTicket, verifyTicket };
