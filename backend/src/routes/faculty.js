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

const idField = z.string().trim().min(2).max(32).transform((s) => s.toUpperCase());

const lookupSchema = z.object({ facultyId: idField });

// Name and department are NOT accepted from the app any more: they come from the faculty master.
// (A legacy client that still sends them is tolerated; the values are ignored.)
const registerSchema = z.object({
  facultyId: idField,
  registrationCode: z.string().trim().max(32).optional(),
  consent: z.literal(true, { errorMap: () => ({ message: 'Biometric consent is required to register.' }) }),
  deviceId: z.string().trim().min(8).max(128),
});

/**
 * Can this Faculty ID start registration? Returns the master record or throws the exact message the spec asks for.
 * (This deliberately tells the caller whether an ID exists, as the workflow requires. The endpoint is
 * rate limited, and an administrator approves every registration before it can be used for attendance.)
 */
async function checkEligibility(facultyId) {
  const master = await AuthorizedFaculty.findOne({ facultyId });
  if (!master) throw new AppError(404, 'FACULTY_ID_NOT_FOUND', 'Faculty ID not found.');
  if (master.active === false) {
    throw new AppError(403, 'FACULTY_INACTIVE', 'This faculty record is inactive. Registration is not allowed. Contact the administrator.');
  }
  const existing = await Faculty.findOne({ facultyId });
  if (existing) {
    if (['pending_approval', 'approved'].includes(existing.registrationStatus)) {
      throw AppError.conflict('FACULTY_ALREADY_REGISTERED', 'Faculty already registered.');
    }
    if (existing.registrationStatus === 'rejected') {
      throw new AppError(403, 'REGISTRATION_REJECTED', 'This registration was rejected. Contact the administrator to re-enrol.');
    }
  }
  return master;
}

/** Step 1-4: Faculty ID in, official details out, for the confirmation screen. Records nothing. */
router.post(
  '/lookup',
  sensitiveLimiter,
  validate(lookupSchema),
  asyncHandler(async (req, res) => {
    const { facultyId } = req.body;
    let master;
    try {
      master = await checkEligibility(facultyId);
    } catch (err) {
      await audit(req, 'faculty.lookup', 'failure', { facultyId, reason: err.code });
      throw err;
    }
    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      faculty: { facultyId: master.facultyId, facultyName: master.facultyName, department: master.department, designation: master.designation || null },
    });
  })
);

router.post(
  '/register',
  sensitiveLimiter,
  validate(registerSchema),
  asyncHandler(async (req, res) => {
    const { facultyId, registrationCode, deviceId } = req.body;

    let authorized;
    try {
      authorized = await checkEligibility(facultyId);
    } catch (err) {
      await audit(req, 'faculty.register', 'failure', { facultyId, deviceId, reason: err.code });
      throw err;
    }

    if (env.REQUIRE_REGISTRATION_CODE) {
      const ok =
        registrationCode &&
        authorized.registrationCodeHash &&
        !authorized.registrationCodeUsedAt &&
        safeEqual(sha256Hex(registrationCode.toUpperCase()), authorized.registrationCodeHash);
      if (!ok) {
        await audit(req, 'faculty.register', 'failure', { facultyId, deviceId, reason: 'bad_registration_code' });
        throw new AppError(403, 'NOT_AUTHORIZED_FACULTY', 'The registration code is missing or not valid. Contact the administrator.');
      }
    }

    const consent = { givenAt: new Date(), policyVersion: env.BIOMETRIC_CONSENT_VERSION };
    try {
      // Only a person with no completed enrolment (fresh, or after the template was deleted) can be (re)started.
      // An existing template is never overwritten here; the unique facultyId index turns a race into a clean refusal.
      await Faculty.updateOne(
        { facultyId, registrationStatus: { $in: ['registered', 'withdrawn'] } },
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
    } catch (err) {
      if (err.code === 11000) throw AppError.conflict('FACULTY_ALREADY_REGISTERED', 'Faculty already registered.');
      throw err;
    }

    await audit(req, 'faculty.register', 'success', { facultyId, deviceId });
    res.status(201).json({
      success: true,
      message: 'Details confirmed. Continue with face registration.',
      facultyId,
      facultyName: authorized.facultyName,
      department: authorized.department,
      enrollmentToken: signTicket({ typ: 'enroll', fid: facultyId }, env.ENROLL_TOKEN_TTL_SECONDS),
    });
  })
);

module.exports = router;
