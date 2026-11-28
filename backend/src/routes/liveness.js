'use strict';

const express = require('express');
const { z } = require('zod');

const env = require('../config/env');
const Faculty = require('../models/Faculty');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { biometricLimiter } = require('../middleware/rateLimiter');
const { signTicket, verifyTicket } = require('../utils/tickets');
const faceService = require('../services/faceService');
const livenessService = require('../services/livenessService');
const { audit } = require('../services/auditService');
const { livenessPayload } = require('./face');

const router = express.Router();

const deviceId = z.string().trim().min(8).max(128);

const challengeSchema = z.discriminatedUnion('purpose', [
  z.object({ purpose: z.literal('attendance'), identityTicket: z.string().min(10).max(1000), deviceId }),
  z.object({ purpose: z.literal('enroll'), enrollmentToken: z.string().min(10).max(1000), deviceId }),
]);

router.post(
  '/challenge',
  biometricLimiter,
  validate(challengeSchema),
  asyncHandler(async (req, res) => {
    const { purpose } = req.body;
    let facultyId;
    if (purpose === 'attendance') {
      facultyId = verifyTicket(req.body.identityTicket, 'identity').fid;
    } else {
      facultyId = verifyTicket(req.body.enrollmentToken, 'enroll').fid;
      const pending = await Faculty.findOne({ facultyId, registrationStatus: 'registered' });
      if (!pending) throw AppError.conflict('ENROLLMENT_NOT_ALLOWED', 'This registration is not awaiting face enrolment.');
    }
    const challenge = await livenessService.issueChallenge({ purpose, facultyId, deviceId: req.body.deviceId, ip: req.ip });
    res.status(201).json({ success: true, ...challenge });
  })
);

const verifySchema = z.object({
  identityTicket: z.string().min(10).max(1000),
  deviceId,
  ...livenessPayload.shape,
});

router.post(
  '/verify',
  biometricLimiter,
  validate(verifySchema),
  asyncHandler(async (req, res) => {
    const { identityTicket, challengeId, frames, embeddings } = req.body;
    const { fid } = verifyTicket(identityTicket, 'identity');

    let outcome;
    try {
      outcome = await livenessService.verifyChallenge({
        challengeId,
        facultyId: fid,
        purpose: 'attendance',
        frames,
        embeddings,
        matchScore: (e) => faceService.scoreAgainst(fid, e),
        finalStatus: 'verified',
      });
    } catch (err) {
      await audit(req, 'liveness.verify', 'failure', { facultyId: fid, deviceId: req.body.deviceId, reason: err.code || 'error' });
      throw err;
    }

    await audit(req, 'liveness.verify', 'success', {
      facultyId: fid,
      deviceId: req.body.deviceId,
      meta: { antiSpoofMean: outcome.antiSpoofMean },
    });
    res.json({
      success: true,
      message: 'Liveness verified.',
      livenessTicket: signTicket(
        { typ: 'liveness', fid, cid: challengeId, fs: Math.round(outcome.continuityMin * 1000) / 1000 },
        env.TICKET_TTL_SECONDS
      ),
      ticketTtlSeconds: env.TICKET_TTL_SECONDS,
    });
  })
);

module.exports = router;
