'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');

const Admin = require('../models/Admin');
const Faculty = require('../models/Faculty');
const AuthorizedFaculty = require('../models/AuthorizedFaculty');
const Classroom = require('../models/Classroom');
const Attendance = require('../models/Attendance');
const AuditLog = require('../models/AuditLog');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { requireAdmin, requireSuperAdmin, signAdminToken } = require('../middleware/auth');
const { sensitiveLimiter } = require('../middleware/rateLimiter');
const { generateRegistrationCode, sha256Hex } = require('../utils/crypto');
const { audit } = require('../services/auditService');

const router = express.Router();

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
// Compared against when the username does not exist, so response time does not reveal valid usernames.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

const loginSchema = z.object({
  username: z.string().trim().toLowerCase().min(3).max(64),
  password: z.string().min(8).max(128),
});

router.post(
  '/login',
  sensitiveLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const { username, password } = req.body;
    const admin = await Admin.findOne({ username });

    if (admin && admin.lockUntil && admin.lockUntil > new Date()) {
      await audit(req, 'admin.login', 'failure', { reason: 'locked', adminId: String(admin._id) });
      throw new AppError(423, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.');
    }

    const ok = await bcrypt.compare(password, admin ? admin.passwordHash : DUMMY_HASH);
    if (!admin || !admin.active || !ok) {
      if (admin) {
        const failed = admin.failedLogins + 1;
        await Admin.updateOne(
          { _id: admin._id },
          failed >= MAX_FAILED
            ? { $set: { failedLogins: 0, lockUntil: new Date(Date.now() + LOCK_MINUTES * 60000) } }
            : { $set: { failedLogins: failed } }
        );
      }
      await audit(req, 'admin.login', 'failure', { reason: 'bad_credentials' });
      throw AppError.unauthorized('Incorrect username or password.', 'INVALID_CREDENTIALS');
    }

    await Admin.updateOne({ _id: admin._id }, { $set: { failedLogins: 0, lockUntil: null, lastLoginAt: new Date() } });
    await audit(req, 'admin.login', 'success', { adminId: String(admin._id) });
    res.json({
      success: true,
      token: signAdminToken(admin),
      admin: { id: String(admin._id), username: admin.username, role: admin.role },
    });
  })
);

// Everything below requires a valid administrator token.
router.use(requireAdmin);

const facultyIdParam = z.object({ facultyId: z.string().trim().min(2).max(32).transform((s) => s.toUpperCase()) });
const facultyView = (f) => ({
  facultyId: f.facultyId,
  facultyName: f.facultyName,
  department: f.department,
  registrationStatus: f.registrationStatus,
  enrolledAt: f.enrolledAt,
  approvedAt: f.approvedAt,
  consent: f.consent,
});

router.get(
  '/faculty/pending',
  asyncHandler(async (req, res) => {
    const rows = await Faculty.find({ registrationStatus: 'pending_approval' }).sort({ enrolledAt: 1 });
    res.json({ success: true, count: rows.length, faculty: rows.map(facultyView) });
  })
);

router.patch(
  '/faculty/:facultyId/approve',
  validate(facultyIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const r = await Faculty.updateOne(
      { facultyId: req.params.facultyId, registrationStatus: 'pending_approval' },
      { $set: { registrationStatus: 'approved', approvedAt: new Date(), approvedBy: req.admin._id } }
    );
    if (r.matchedCount !== 1) throw AppError.conflict('NOT_PENDING', 'No pending registration found for this faculty ID.');
    const f = await Faculty.findOne({ facultyId: req.params.facultyId });
    await audit(req, 'faculty.approve', 'success', { facultyId: f.facultyId, adminId: String(req.admin._id) });
    res.json({ success: true, faculty: facultyView(f) });
  })
);

router.patch(
  '/faculty/:facultyId/reject',
  validate(facultyIdParam, 'params'),
  validate(z.object({ reason: z.string().trim().min(3).max(300) })),
  asyncHandler(async (req, res) => {
    const r = await Faculty.updateOne(
      { facultyId: req.params.facultyId, registrationStatus: { $in: ['pending_approval', 'approved'] } },
      {
        $set: {
          registrationStatus: 'rejected',
          rejectedAt: new Date(),
          rejectionReason: req.body.reason,
          faceEmbedding: null, // biometric data is dropped on rejection
        },
      }
    );
    if (r.matchedCount !== 1) throw AppError.conflict('NOT_REJECTABLE', 'No registration to reject for this faculty ID.');
    const f = await Faculty.findOne({ facultyId: req.params.facultyId });
    await audit(req, 'faculty.reject', 'success', { facultyId: f.facultyId, adminId: String(req.admin._id), reason: req.body.reason });
    res.json({ success: true, faculty: facultyView(f) });
  })
);

/** Biometric data deletion (consent withdrawal handled by an administrator). */
router.delete(
  '/faculty/:facultyId/biometrics',
  validate(facultyIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const r = await Faculty.updateOne(
      { facultyId: req.params.facultyId },
      { $set: { faceEmbedding: null, registrationStatus: 'withdrawn' }, $unset: { enrolledAt: 1 } }
    );
    if (r.matchedCount !== 1) throw AppError.notFound('Faculty not found.', 'FACULTY_NOT_FOUND');
    const f = await Faculty.findOne({ facultyId: req.params.facultyId });
    await audit(req, 'face.delete', 'success', { facultyId: f.facultyId, adminId: String(req.admin._id), reason: 'admin' });
    res.json({ success: true, message: 'Biometric data deleted.', faculty: facultyView(f) });
  })
);

const authorizedSchema = z.object({
  facultyId: z.string().trim().min(2).max(32).transform((s) => s.toUpperCase()),
  facultyName: z.string().trim().min(2).max(120),
  department: z.string().trim().min(2).max(100),
});

/** Adds a person to the authorised list and returns their one-time registration code (shown once). */
router.post(
  '/authorized-faculty',
  validate(authorizedSchema),
  asyncHandler(async (req, res) => {
    const code = generateRegistrationCode();
    try {
      await AuthorizedFaculty.create({
        ...req.body,
        registrationCodeHash: sha256Hex(code),
        addedBy: req.admin._id,
      });
    } catch (err) {
      if (err.code === 11000) throw AppError.conflict('ALREADY_AUTHORIZED', 'This faculty ID is already on the authorised list.');
      throw err;
    }
    await audit(req, 'authorized.add', 'success', { facultyId: req.body.facultyId, adminId: String(req.admin._id) });
    res.status(201).json({ success: true, facultyId: req.body.facultyId, registrationCode: code });
  })
);

/** Issues a fresh code (e.g. lost code, or re-registration after biometric deletion). */
router.post(
  '/authorized-faculty/:facultyId/code',
  validate(facultyIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const code = generateRegistrationCode();
    const a = await AuthorizedFaculty.findOneAndUpdate(
      { facultyId: req.params.facultyId },
      { $set: { registrationCodeHash: sha256Hex(code), registrationCodeUsedAt: null } },
      { new: true }
    );
    if (!a) throw AppError.notFound('Faculty not on the authorised list.', 'FACULTY_NOT_FOUND');
    await audit(req, 'authorized.code_reset', 'success', { facultyId: a.facultyId, adminId: String(req.admin._id) });
    res.json({ success: true, facultyId: a.facultyId, registrationCode: code });
  })
);

router.get(
  '/authorized-faculty',
  asyncHandler(async (req, res) => {
    const rows = await AuthorizedFaculty.find().sort({ facultyId: 1 }).limit(1000);
    res.json({
      success: true,
      count: rows.length,
      faculty: rows.map((a) => ({
        facultyId: a.facultyId,
        facultyName: a.facultyName,
        department: a.department,
        codeUsed: Boolean(a.registrationCodeUsedAt),
      })),
    });
  })
);

const classroomSchema = z.object({
  classroomId: z.string().trim().min(1).max(32).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(1).max(100),
  department: z.string().trim().min(2).max(100),
});

router.post(
  '/classrooms',
  validate(classroomSchema),
  asyncHandler(async (req, res) => {
    try {
      const c = await Classroom.create(req.body);
      res.status(201).json({ success: true, classroom: { classroomId: c.classroomId, name: c.name, department: c.department } });
    } catch (err) {
      if (err.code === 11000) throw AppError.conflict('CLASSROOM_EXISTS', 'A classroom with this ID already exists.');
      throw err;
    }
  })
);

router.get(
  '/classrooms',
  asyncHandler(async (req, res) => {
    const rows = await Classroom.find().sort({ department: 1, classroomId: 1 });
    const departments = [...new Set(rows.map((r) => r.department))];
    res.json({
      success: true,
      departments,
      classrooms: rows.map((c) => ({ classroomId: c.classroomId, name: c.name, department: c.department })),
    });
  })
);

const attendanceQuery = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sessionId: z.string().uuid().optional(),
  facultyId: z.string().trim().max(32).optional(),
  department: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  page: z.coerce.number().int().min(1).default(1),
});

router.get(
  '/attendance',
  validate(attendanceQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { date, sessionId, facultyId, department, limit, page } = req.query;
    const filter = {};
    if (date) filter.attendanceDate = date;
    if (sessionId) filter.sessionId = sessionId;
    if (facultyId) filter.facultyId = facultyId.toUpperCase();
    if (department) filter.department = department;
    const [rows, total] = await Promise.all([
      Attendance.find(filter).sort({ checkInTime: -1 }).skip((page - 1) * limit).limit(limit),
      Attendance.countDocuments(filter),
    ]);
    res.json({
      success: true,
      total,
      page,
      attendance: rows.map((a) => ({
        facultyId: a.facultyId,
        facultyName: a.facultyName,
        department: a.department,
        classroomId: a.classroomId,
        sessionId: a.sessionId,
        attendanceDate: a.attendanceDate,
        checkInTime: a.checkInTime,
        checkOutTime: a.checkOutTime || null,
        status: a.status,
        deviceId: a.deviceId,
      })),
    });
  })
);

router.get(
  '/audit',
  requireSuperAdmin,
  validate(z.object({ event: z.string().max(64).optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }), 'query'),
  asyncHandler(async (req, res) => {
    const filter = req.query.event ? { event: req.query.event } : {};
    const rows = await AuditLog.find(filter).sort({ createdAt: -1 }).limit(req.query.limit);
    res.json({ success: true, count: rows.length, events: rows });
  })
);

module.exports = router;
