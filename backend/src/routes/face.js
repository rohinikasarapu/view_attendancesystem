'use strict';

const express = require('express');
const { z } = require('zod');

const env = require('../config/env');
const Faculty = require('../models/Faculty');
const AuthorizedFaculty = require('../models/AuthorizedFaculty');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { biometricLimiter } = require('../middleware/rateLimiter');
const { prepareEmbedding, cosine } = require('../utils/faceMath');
const { signTicket, verifyTicket } = require('../utils/tickets');
const faceService = require('../services/faceService');
const livenessService = require('../services/livenessService');
const { audit } = require('../services/auditService');

const router = express.Router();

const embeddingArr = z.array(z.number()).min(32).max(2048);
const frameSchema = z.object({
  t: z.number(),
  yaw: z.number(),
  pitch: z.number(),
  lEye: z.number(),
  rEye: z.number(),
  spoof: z.number().optional(),
});
const livenessPayload = z.object({
  challengeId: z.string().uuid(),
  frames: z.array(frameSchema).max(900),
  embeddings: z.array(embeddingArr).min(3).max(10),
});

const enrollSchema = z.object({
  enrollmentToken: z.string().min(10).max(1000),
  deviceId: z.string().trim().min(8).max(128),
  poses: z
    .array(z.object({ pose: z.string(), embedding: embeddingArr, yaw: z.number(), pitch: z.number() }))
    .length(3),
  liveness: livenessPayload,
});

router.post(
  '/enroll',
  biometricLimiter,
  validate(enrollSchema),
  asyncHandler(async (req, res) => {
    const { enrollmentToken, poses: rawPoses, liveness, deviceId } = req.body;
    const { fid } = verifyTicket(enrollmentToken, 'enroll');

    const pending = await Faculty.findOne({ facultyId: fid, registrationStatus: 'registered' });
    if (!pending) {
      throw AppError.conflict('ENROLLMENT_NOT_ALLOWED', 'This registration is not awaiting face enrolment.');
    }

    const poses = faceService.validatePoses(rawPoses, prepareEmbedding);

    const dupOf = await faceService.findDuplicateFace(fid, poses);
    if (dupOf) {
      await audit(req, 'face.enroll', 'failure', { facultyId: fid, deviceId, reason: 'duplicate_face', meta: { matchedFacultyId: dupOf } });
      throw AppError.conflict('FACE_ALREADY_ENROLLED', 'This face is already registered under a different faculty ID. Contact the administrator.');
    }

    // Liveness involves head turns, so compare against the best-matching of the enrolled poses
    // (attendance-time matching does the same).
    try {
      await livenessService.verifyChallenge({
        challengeId: liveness.challengeId,
        facultyId: fid,
        purpose: 'enroll',
        frames: liveness.frames,
        embeddings: liveness.embeddings,
        matchScore: async (e) => Math.max(...poses.map((p) => cosine(e, p.embedding))),
        finalStatus: 'consumed',
      });
    } catch (err) {
      await audit(req, 'face.enroll', 'failure', { facultyId: fid, deviceId, reason: err.code || 'liveness_error' });
      throw err;
    }

    // Atomic status change: only one concurrent enrolment can win.
    const updated = await Faculty.updateOne(
      { facultyId: fid, registrationStatus: 'registered' },
      {
        $set: {
          faceEmbedding: faceService.encryptTemplate(fid, poses),
          registrationStatus: 'pending_approval',
          templateModel: 'MobileFaceNet-192d-v1',
          enrolledAt: new Date(),
        },
      }
    );
    if (updated.matchedCount !== 1) throw AppError.conflict('ENROLLMENT_NOT_ALLOWED', 'This registration is not awaiting face enrolment.');

    await AuthorizedFaculty.updateOne({ facultyId: fid }, { $set: { registrationCodeUsedAt: new Date() } });
    await audit(req, 'face.enroll', 'success', { facultyId: fid, deviceId });

    res.status(201).json({
      success: true,
      message: 'Face registered. Your registration is pending administrator approval.',
      registrationStatus: 'pending_approval',
    });
  })
);

const identifySchema = z.object({
  embedding: embeddingArr,
  deviceId: z.string().trim().min(8).max(128),
});

router.post(
  '/identify',
  biometricLimiter,
  validate(identifySchema),
  asyncHandler(async (req, res) => {
    const { embedding, deviceId } = req.body;
    const result = await faceService.identify(prepareEmbedding(embedding));

    if (!result.matched) {
      await audit(req, 'face.identify', 'failure', { deviceId, reason: result.reason });
      if (result.reason === 'AMBIGUOUS') {
        throw AppError.conflict('FACE_AMBIGUOUS', 'Could not identify you clearly. Please face the camera and try again.');
      }
      throw AppError.notFound('Faculty Not Registered. Please Complete Registration.', 'FACULTY_NOT_REGISTERED');
    }

    const f = result.faculty;
    await audit(req, 'face.identify', 'success', { facultyId: f.facultyId, deviceId });
    res.json({
      success: true,
      faculty: { facultyId: f.facultyId, facultyName: f.facultyName, department: f.department },
      identityTicket: signTicket({ typ: 'identity', fid: f.facultyId, dev: deviceId }, env.TICKET_TTL_SECONDS),
      ticketTtlSeconds: env.TICKET_TTL_SECONDS,
    });
  })
);

const deleteSchema = z.object({ identityTicket: z.string().min(10).max(1000) });

/** Consent withdrawal: a faculty member identified by face deletes their own biometric template. */
router.post(
  '/delete',
  biometricLimiter,
  validate(deleteSchema),
  asyncHandler(async (req, res) => {
    const { fid } = verifyTicket(req.body.identityTicket, 'identity');
    await Faculty.updateOne(
      { facultyId: fid },
      { $set: { faceEmbedding: null, registrationStatus: 'withdrawn' }, $unset: { enrolledAt: 1 } }
    );
    await audit(req, 'face.delete', 'success', { facultyId: fid, reason: 'self_service' });
    res.json({ success: true, message: 'Your biometric data has been deleted. Attendance history is retained.' });
  })
);

module.exports = router;
module.exports.livenessPayload = livenessPayload;
