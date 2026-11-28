'use strict';

const rateLimit = require('express-rate-limit');
const env = require('../config/env');

const limitResponse = (code, message) => (req, res) =>
  res.status(429).json({ success: false, error: { code, message } });

/** Global limiter applied to every /api route. */
const globalLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: limitResponse('RATE_LIMITED', 'Too many requests. Please slow down and try again shortly.'),
});

/** Strict limiter for login and biometric endpoints (brute-force protection). */
const sensitiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: limitResponse('RATE_LIMITED', 'Too many attempts. Please try again later.'),
});

/**
 * Face identify / liveness / attendance. Looser than login because many faculty may share
 * one campus Wi-Fi NAT address, but still bounded to stop template-guessing attempts.
 */
const biometricLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: limitResponse('RATE_LIMITED', 'Too many verification attempts. Please wait a few minutes.'),
});

module.exports = { globalLimiter, sensitiveLimiter, biometricLimiter };
