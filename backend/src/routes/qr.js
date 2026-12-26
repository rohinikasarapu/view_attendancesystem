'use strict';

const express = require('express');
const { z } = require('zod');
const QRCode = require('qrcode');

const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { requireAdmin } = require('../middleware/auth');
const { biometricLimiter } = require('../middleware/rateLimiter');
const sessionService = require('../services/sessionService');
const qrService = require('../services/qrService');

const router = express.Router();

const currentSchema = z.object({ sessionId: z.string().uuid() });

/** Called by the browser QR display roughly once per window. The backend is the source of truth. */
router.get(
  '/current',
  requireAdmin,
  validate(currentSchema, 'query'),
  asyncHandler(async (req, res) => {
    const session = await sessionService.getOwnedSession(req.query.sessionId, req.admin);
    const t = await qrService.getCurrentToken(session);
    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      token: t.token,
      validFrom: t.validFrom,
      expiresAt: t.expiresAt,
      ttlSeconds: t.ttlSeconds,
      msRemaining: t.msRemaining,
      serverTime: t.serverTime,
      session: {
        sessionId: session.sessionId,
        department: session.department,
        classroomId: session.classroomId,
        sessionStatus: session.sessionStatus,
        expiresAt: session.expiresAt,
      },
    });
  })
);

router.post(
  '/image',
  requireAdmin,
  validate(z.object({ qrToken: z.string().min(20).max(200) })),
  asyncHandler(async (req, res) => {
    await qrService.verifyToken(req.body.qrToken);
    const svg = await QRCode.toString(req.body.qrToken, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 2,
    });
    res.set('Cache-Control', 'no-store').type('image/svg+xml').send(svg);
  })
);

const verifySchema = z.object({
  qrToken: z.string().min(20).max(200),
  classroomId: z.string().trim().max(32).optional(),
});

/** Stand-alone check (no attendance written). Does not consume the token. */
router.post(
  '/verify',
  biometricLimiter,
  validate(verifySchema),
  asyncHandler(async (req, res) => {
    const { session } = await qrService.verifyToken(req.body.qrToken, { classroomId: req.body.classroomId });
    res.json({
      success: true,
      valid: true,
      classroomId: session.classroomId,
      department: session.department,
      sessionId: session.sessionId,
    });
  })
);

module.exports = router;
