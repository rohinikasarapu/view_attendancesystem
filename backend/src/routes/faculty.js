'use strict';

const express = require('express');
const { z } = require('zod');

const env = require('../config/env');
const AuthorizedFaculty = require('../models/AuthorizedFaculty');
const Faculty = require('../models/Faculty');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { sensitiveLimiter } = require('../middleware/rateLimiter');
const { sha256Hex, safeEqual } = require('../utils/crypto');
const { signTicket } = require('../utils/tickets');
const { audit } = require('../services/auditService');

const router = express.Router();

const registerSchema = z.object({
  facultyId: z.string().trim().min(2).max(32).transform((s) => s.toUpperCase()),
  facultyName: z.string().trim().min(2).max(120),
  department: z.string().trim().min(2).max(100),
  registrationCode: z.string().trim().max(32).optional(),
  consent: z.literal(true, { errorMap: () => ({ message: 'Biometric consent is required to register.' }) }),
  deviceId: z.string().trim().min(8).max(128),
});

const norm = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();

// Single generic error for every "you may not register" cause, so the endpoint cannot be used
// to discover which faculty IDs exist.
const notAuthorized = () =>
  new AppError(403, 'NOT_AUTHORIZED_FACULTY', 'These details do not match an authorised faculty record. Contact the administrator.');

router.post(
  '/register',
  sensitiveLimiter,
  validate(registerSchema),
  asyncHandler(async (req, res) => {
    const { facultyId, facultyName, department, registrationCode, deviceId } = req.body;

    const authorized = await AuthorizedFaculty.findOne({ facultyId });
    if (!authorized || norm(authorized.facultyName) !== norm(facultyName) || norm(authorized.department) !== norm(department)) {
      await audit(req, 'faculty.register', 'failure', { facultyId, deviceId, reason: 'not_authorized' });
      throw notAuthorized();
    }

    if (env.REQUIRE_REGISTRATION_CODE) {
      const ok =
        registrationCode &&
        authorized.registrationCodeHash &&
        !authorized.registrationCodeUsedAt &&
        safeEqual(sha256Hex(registrationCode.toUpperCase()), authorized.registrationCodeHash);
      if (!ok) {
        await audit(req, 'faculty.register', 'failure', { facultyId, deviceId, reason: 'bad_registration_code' });
        throw notAuthorized();
      }
    }

    const existing = await Faculty.findOne({ facultyId });
    if (existing && ['pending_approval', 'approved'].includes(existing.registrationStatus)) {
      throw AppError.conflict('FACULTY_ALREADY_REGISTERED', 'This faculty ID is already registered.');
    }

    const consent = { givenAt: new Date(), policyVersion: env.BIOMETRIC_CONSENT_VERSION };
    await Faculty.updateOne(
      { facultyId },
      {
        $set: {
          facultyName: authorized.facultyName,
          department: authorized.department,
          registrationStatus: 'registered',
          consent,
          registrationDeviceId: deviceId,
          faceEmbedding: null,
        },
        $unset: { enrolledAt: 1, approvedAt: 1, approvedBy: 1, rejectedAt: 1, rejectionReason: 1 },
      },
      { upsert: true, setDefaultsOnInsert: true }
    );

    await audit(req, 'faculty.register', 'success', { facultyId, deviceId });
    res.status(201).json({
      success: true,
      message: 'Details accepted. Continue with face registration.',
      facultyId,
      facultyName: authorized.facultyName,
      department: authorized.department,
      enrollmentToken: signTicket({ typ: 'enroll', fid: facultyId }, env.ENROLL_TOKEN_TTL_SECONDS),
    });
  })
);

module.exports = router;
