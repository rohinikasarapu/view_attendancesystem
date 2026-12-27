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

// The faculty member explicitly chooses Check In or Check Out (after the QR scan). The server still
// decides whether that choice is allowed. The QR arrives either as the scanned token or as the signed
// proof returned by /validate-qr (so choosing a button may take longer than the 5 s QR window).
const markSchema = z
  .object({
    livenessTicket: z.string().min(10).max(1000),
    qrToken: z.string().min(20).max(200).optional(),
    qrProof: z.string().min(20).max(1000).optional(),
    action: z.enum(['checkin', 'checkout']),
    classroomId: z.string().trim().max(32).optional(),
    deviceId: z.string().trim().min(8).max(128),
  })
  .refine((v) => v.qrToken || v.qrProof, { message: 'Scan the classroom QR code first.', path: ['qrToken'] });

const validateSchema = z.object({
  livenessTicket: z.string().min(10).max(1000),
  qrToken: z.string().min(20).max(200),
  classroomId: z.string().trim().max(32).optional(),
  deviceId: z.string().trim().min(8).max(128),
});

/**
 * After the QR scan: verifies identity, liveness, QR signature/expiry, classroom and active session, records
 * NOTHING, and returns which of the two buttons (Check In / Check Out) are enabled and why not.
 */
router.post(
  '/validate-qr',
  biometricLimiter,
  validate(validateSchema),
  asyncHandler(async (req, res) => {
    const { livenessTicket, qrToken, classroomId, deviceId } = req.body;
    let result;
    try {
      result = await attendanceService.validateQr({ livenessTicket, qrToken, classroomId });
    } catch (err) {
      await audit(req, 'attendance.qr_validate', 'failure', { deviceId, reason: err.code || 'error' });
      throw err;
    }
    await audit(req, 'attendance.qr_validate', 'success', { facultyId: result.faculty.facultyId, sessionId: result.session.sessionId, deviceId });
    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      faculty: result.faculty,
      session: { sessionId: result.session.sessionId, classroomId: result.session.classroomId, department: result.session.department },
      today: result.today,
      actions: result.actions,
      qrProof: result.qrProof,
      proofTtlSeconds: result.proofTtlSeconds,
    });
  })
);

router.post(
  '/mark',
  biometricLimiter,
  validate(markSchema),
  asyncHandler(async (req, res) => {
    const { livenessTicket, qrToken, qrProof, action: requested, classroomId, deviceId } = req.body;
    let result;
    try {
      result = await attendanceService.markAttendance({ livenessTicket, qrToken, qrProof, action: requested, classroomId, deviceId, ip: req.ip });
    } catch (err) {
      await audit(req, 'attendance.mark', 'failure', { deviceId, reason: err.code || 'error', meta: { requested } });
      throw err;
    }
    const { attendance, alreadyMarked, action, checkOutAvailableAt } = result;
    const event = alreadyMarked ? 'attendance.duplicate' : action === 'checkout' ? 'attendance.checkout' : 'attendance.mark';
    await audit(req, event, alreadyMarked ? 'failure' : 'success', {
      facultyId: attendance.facultyId,
      sessionId: attendance.sessionId,
      deviceId,
      reason: alreadyMarked ? (action === 'completed' ? 'already_completed' : 'already_checked_in') : undefined,
    });

    let message = attendanceService.MESSAGES[action];
    if (action === 'checkin' && alreadyMarked) {
      message = attendanceService.MESSAGES.alreadyCheckedIn;
    }
    res.status(alreadyMarked ? 200 : 201).json({
      success: true,
      alreadyMarked,
      action, // 'checkin' | 'checkout' | 'completed'
      status: attendance.attendanceStatus,
      statusLabel: attendance.attendanceStatusLabel,
      message,
      checkOutAvailableAt: checkOutAvailableAt || null,
      attendance,
    });
  })
);

/** Today's state for the signed-in faculty member (or, for an admin, the facultyId in the query). */
router.get(
  '/status',
  requireFacultyOrAdmin,
  validate(z.object({ facultyId: z.string().trim().min(2).max(32).optional() }), 'query'),
  asyncHandler(async (req, res) => {
    const facultyId = (req.facultyId || req.query.facultyId || '').toUpperCase();
    if (!facultyId) throw AppError.badRequest('FACULTY_REQUIRED', 'facultyId is required.');
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, ...(await attendanceService.todayStatus(facultyId)) });
  })
);

/** Shared filter for "checked in" / "completed" (works for records written before the status existed). */
const statusFilter = (status) =>
  status === 'completed' ? { checkOutTime: { $ne: null, $exists: true } } : { $or: [{ checkOutTime: null }, { checkOutTime: { $exists: false } }] };

router.get(
  '/history/:facultyId',
  requireFacultyOrAdmin,
  validate(z.object({ facultyId: z.string().trim().min(2).max(32) }), 'params'),
  validate(
    z.object({
      limit: z.coerce.number().int().min(1).max(200).default(50),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      status: z.enum(['checked_in', 'completed']).optional(),
    }),
    'query'
  ),
  asyncHandler(async (req, res) => {
    const facultyId = req.params.facultyId.toUpperCase();
    if (req.facultyId && req.facultyId !== facultyId) throw AppError.forbidden('You can only view your own attendance.');
    const filter = { facultyId };
    if (req.query.date) filter.attendanceDate = req.query.date;
    if (req.query.status) Object.assign(filter, statusFilter(req.query.status));
    const rows = await Attendance.find(filter).sort({ checkInTime: -1 }).limit(req.query.limit);
    res.set('Cache-Control', 'no-store');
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
module.exports.statusFilter = statusFilter;
