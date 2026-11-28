'use strict';

const express = require('express');
const { z } = require('zod');

const Attendance = require('../models/Attendance');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { requireAdmin, requireFacultyOrAdmin } = require('../middleware/auth');
const { biometricLimiter } = require('../middleware/rateLimiter');
const attendanceService = require('../services/attendanceService');
const sessionService = require('../services/sessionService');
const { audit } = require('../services/auditService');

const router = express.Router();

const markSchema = z.object({
  livenessTicket: z.string().min(10).max(1000),
  qrToken: z.string().min(20).max(200),
  classroomId: z.string().trim().max(32).optional(),
  deviceId: z.string().trim().min(8).max(128),
  action: z.enum(['checkin', 'checkout']).default('checkin'),
});

router.post(
  '/mark',
  biometricLimiter,
  validate(markSchema),
  asyncHandler(async (req, res) => {
    const { livenessTicket, qrToken, classroomId, deviceId, action } = req.body;
    const out = action === 'checkout';
    let result;
    try {
      result = await attendanceService.markAttendance({ livenessTicket, qrToken, classroomId, deviceId, ip: req.ip, action });
    } catch (err) {
      await audit(req, out ? 'attendance.checkout' : 'attendance.mark', 'failure', { deviceId, reason: err.code || 'error' });
      throw err;
    }
    const { attendance, alreadyMarked } = result;
    await audit(req, alreadyMarked ? 'attendance.duplicate' : out ? 'attendance.checkout' : 'attendance.mark', alreadyMarked ? 'failure' : 'success', {
      facultyId: attendance.facultyId,
      sessionId: attendance.sessionId,
      deviceId,
      reason: alreadyMarked ? 'already_marked' : undefined,
    });
    res.status(alreadyMarked ? 200 : 201).json({
      success: true,
      alreadyMarked,
      action,
      message: out
        ? alreadyMarked ? 'Check-out Already Marked.' : 'Check-out Successfully Marked!'
        : alreadyMarked ? 'Attendance Already Marked.' : 'Attendance Successfully Marked!',
      attendance,
    });
  })
);

router.get(
  '/history/:facultyId',
  requireFacultyOrAdmin,
  validate(z.object({ facultyId: z.string().trim().min(2).max(32) }), 'params'),
  validate(z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }), 'query'),
  asyncHandler(async (req, res) => {
    const facultyId = req.params.facultyId.toUpperCase();
    if (req.facultyId && req.facultyId !== facultyId) throw AppError.forbidden('You can only view your own attendance.');
    const rows = await Attendance.find({ facultyId }).sort({ checkInTime: -1 }).limit(req.query.limit);
    res.json({ success: true, count: rows.length, attendance: rows.map(attendanceService.publicRecord) });
  })
);

router.get(
  '/session/:sessionId',
  requireAdmin,
  validate(z.object({ sessionId: z.string().uuid() }), 'params'),
  asyncHandler(async (req, res) => {
    await sessionService.getOwnedSession(req.params.sessionId, req.admin);
    const rows = await Attendance.find({ sessionId: req.params.sessionId }).sort({ checkInTime: 1 });
    res.json({ success: true, count: rows.length, attendance: rows.map(attendanceService.publicRecord) });
  })
);

module.exports = router;
