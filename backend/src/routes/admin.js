'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');

const Admin = require('../models/Admin');
const Faculty = require('../models/Faculty');
const AuthorizedFaculty = require('../models/AuthorizedFaculty');
const Classroom = require('../models/Classroom');
const env = require('../config/env');
const Attendance = require('../models/Attendance');
const AuditLog = require('../models/AuditLog');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { requireAdmin, requireSuperAdmin, signAdminToken } = require('../middleware/auth');
const { sensitiveLimiter } = require('../middleware/rateLimiter');
const { generateRegistrationCode, sha256Hex } = require('../utils/crypto');
const { audit } = require('../services/auditService');
const { publicRecord } = require('../services/attendanceService');
const { localDate, localDateTime } = require('../utils/time');
const { getSettings, saveSettings, toMinutes } = require('../services/settingsService');
const { statusFilter } = require('./attendance');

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


// ---------------------------------------------------------------------------------------------
// Faculty master list (the official records that registration reads name/department from)
// ---------------------------------------------------------------------------------------------
const masterRow = z.object({
  facultyId: z.string().trim().min(2).max(32).transform((x) => x.toUpperCase()),
  facultyName: z.string().trim().min(2).max(120),
  department: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().email().max(160).nullish().or(z.literal('').transform(() => null)),
  designation: z.string().trim().max(100).nullish(),
  active: z.boolean().optional(),
});

/** Bulk add / update from the college records (the /reports page reads a CSV and posts the rows here). */
router.post(
  '/faculty-master/import',
  validate(z.object({ rows: z.array(z.unknown()).min(1).max(2000) })),
  asyncHandler(async (req, res) => {
    const good = [];
    const rejected = [];
    const seen = new Set();
    req.body.rows.forEach((raw, i) => {
      const r = masterRow.safeParse(raw);
      if (!r.success) {
        rejected.push({ row: i + 1, reason: r.error.issues[0].message, path: r.error.issues[0].path.join('.') });
      } else if (seen.has(r.data.facultyId)) {
        rejected.push({ row: i + 1, reason: `Duplicate Faculty ID ${r.data.facultyId} in this file.` });
      } else {
        seen.add(r.data.facultyId);
        good.push(r.data);
      }
    });
    let created = 0;
    let updated = 0;
    if (good.length) {
      const ops = good.map((g) => ({
        updateOne: {
          filter: { facultyId: g.facultyId },
          update: {
            $set: {
              facultyName: g.facultyName,
              department: g.department,
              ...(g.email !== undefined ? { email: g.email || null } : {}),
              ...(g.designation !== undefined ? { designation: g.designation || null } : {}),
              ...(g.active !== undefined ? { active: g.active } : {}),
            },
            $setOnInsert: { addedBy: req.admin._id, ...(g.active === undefined ? { active: true } : {}) },
          },
          upsert: true,
        },
      }));
      const r = await AuthorizedFaculty.bulkWrite(ops, { ordered: false });
      created = r.upsertedCount;
      updated = good.length - created;
      // Keep the biometric registrations' display copy of name/department in step with the master.
      await Promise.all(
        good.map((g) => Faculty.updateOne({ facultyId: g.facultyId }, { $set: { facultyName: g.facultyName, department: g.department } }))
      );
    }
    await audit(req, 'faculty_master.import', 'success', { adminId: String(req.admin._id), meta: { created, updated, rejected: rejected.length } });
    res.json({ success: true, created, updated, rejected });
  })
);

router.get(
  '/faculty-master',
  validate(
    z.object({
      search: z.string().trim().max(60).optional(),
      active: z.enum(['true', 'false']).optional(),
      limit: z.coerce.number().int().min(1).max(500).default(100),
      page: z.coerce.number().int().min(1).default(1),
    }),
    'query'
  ),
  asyncHandler(async (req, res) => {
    const { search, active, limit, page } = req.query;
    const filter = {};
    if (active) filter.active = active === 'true';
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ facultyId: rx }, { facultyName: rx }, { department: rx }];
    }
    const [rows, total] = await Promise.all([
      AuthorizedFaculty.find(filter).sort({ facultyId: 1 }).skip((page - 1) * limit).limit(limit),
      AuthorizedFaculty.countDocuments(filter),
    ]);
    const regs = await Faculty.find({ facultyId: { $in: rows.map((r) => r.facultyId) } }).select('facultyId registrationStatus');
    const byId = new Map(regs.map((r) => [r.facultyId, r.registrationStatus]));
    res.json({
      success: true,
      total,
      page,
      faculty: rows.map((r) => ({
        facultyId: r.facultyId,
        facultyName: r.facultyName,
        department: r.department,
        email: r.email || null,
        designation: r.designation || null,
        active: r.active !== false,
        registration: byId.get(r.facultyId) || 'not_registered',
      })),
    });
  })
);

router.patch(
  '/faculty-master/:facultyId',
  validate(facultyIdParam, 'params'),
  validate(
    z.object({
      active: z.boolean().optional(),
      facultyName: z.string().trim().min(2).max(120).optional(),
      department: z.string().trim().min(2).max(100).optional(),
      email: z.string().trim().toLowerCase().email().max(160).nullable().optional(),
      designation: z.string().trim().max(100).nullable().optional(),
    }).refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change.' })
  ),
  asyncHandler(async (req, res) => {
    const before = await AuthorizedFaculty.findOne({ facultyId: req.params.facultyId });
    if (!before) throw AppError.notFound('Faculty not found in the master list.', 'FACULTY_ID_NOT_FOUND');
    const after = await AuthorizedFaculty.findOneAndUpdate({ facultyId: req.params.facultyId }, { $set: req.body }, { new: true });
    if (req.body.facultyName || req.body.department) {
      await Faculty.updateOne({ facultyId: after.facultyId }, { $set: { facultyName: after.facultyName, department: after.department } });
    }
    await audit(req, 'faculty_master.update', 'success', {
      facultyId: after.facultyId,
      adminId: String(req.admin._id),
      meta: { changes: req.body, wasActive: before.active !== false },
    });
    res.json({ success: true, faculty: { facultyId: after.facultyId, facultyName: after.facultyName, department: after.department, active: after.active !== false } });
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

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:mm, e.g. 09:30');
const settingsSchema = z
  .object({
    enabled: z.boolean(),
    checkInStart: hhmm.nullable().optional(),
    checkInEnd: hhmm.nullable().optional(),
    checkOutStart: hhmm.nullable().optional(),
    checkOutEnd: hhmm.nullable().optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.enabled) return;
    for (const [a, b, label] of [['checkInStart', 'checkInEnd', 'Check-in'], ['checkOutStart', 'checkOutEnd', 'Check-out']]) {
      if (!v[a] || !v[b]) ctx.addIssue({ code: 'custom', path: [a], message: `${label} start and end are required when windows are enabled.` });
      else if (toMinutes(v[a]) >= toMinutes(v[b])) ctx.addIssue({ code: 'custom', path: [a], message: `${label} start must be earlier than its end (same day).` });
    }
  });

/** College timings are entered here by an administrator; none are built in. */
router.get(
  '/attendance-settings',
  asyncHandler(async (req, res) => {
    const s = await getSettings();
    res.json({ success: true, timezone: env.TIMEZONE, settings: { enabled: s.enabled, checkInStart: s.checkInStart, checkInEnd: s.checkInEnd, checkOutStart: s.checkOutStart, checkOutEnd: s.checkOutEnd } });
  })
);

router.put(
  '/attendance-settings',
  validate(settingsSchema),
  asyncHandler(async (req, res) => {
    const before = await getSettings();
    const b = req.body;
    const saved = await saveSettings(
      { enabled: b.enabled, checkInStart: b.checkInStart ?? null, checkInEnd: b.checkInEnd ?? null, checkOutStart: b.checkOutStart ?? null, checkOutEnd: b.checkOutEnd ?? null },
      String(req.admin._id),
    );
    await audit(req, 'settings.attendance_windows', 'success', {
      adminId: String(req.admin._id),
      meta: { before: { enabled: before.enabled, checkInStart: before.checkInStart, checkInEnd: before.checkInEnd, checkOutStart: before.checkOutStart, checkOutEnd: before.checkOutEnd },
      after: { enabled: saved.enabled, checkInStart: saved.checkInStart, checkInEnd: saved.checkInEnd, checkOutStart: saved.checkOutStart, checkOutEnd: saved.checkOutEnd } },
    });
    res.json({ success: true, settings: { enabled: saved.enabled, checkInStart: saved.checkInStart, checkInEnd: saved.checkInEnd, checkOutStart: saved.checkOutStart, checkOutEnd: saved.checkOutEnd } });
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

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const attendanceQuery = z.object({
  date: ymd.optional(),
  from: ymd.optional(), // inclusive date range (ignored when `date` is given)
  to: ymd.optional(),
  sessionId: z.string().uuid().optional(),
  facultyId: z.string().trim().max(32).optional(),
  department: z.string().trim().max(100).optional(),
  classroomId: z.string().trim().max(32).optional(),
  status: z.enum(['checked_in', 'completed']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  page: z.coerce.number().int().min(1).default(1),
});

function attendanceFilter(q) {
  const filter = {};
  if (q.date) filter.attendanceDate = q.date;
  else if (q.from || q.to) {
    filter.attendanceDate = {};
    if (q.from) filter.attendanceDate.$gte = q.from;
    if (q.to) filter.attendanceDate.$lte = q.to;
  }
  if (q.sessionId) filter.sessionId = q.sessionId;
  if (q.facultyId) filter.facultyId = q.facultyId.toUpperCase();
  if (q.department) filter.department = q.department;
  if (q.classroomId) filter.classroomId = q.classroomId.toUpperCase();
  if (q.status) Object.assign(filter, statusFilter(q.status));
  return filter;
}

router.get(
  '/attendance',
  validate(attendanceQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { limit, page } = req.query;
    const filter = attendanceFilter(req.query);
    const [rows, total] = await Promise.all([
      Attendance.find(filter).sort({ checkInTime: -1 }).skip((page - 1) * limit).limit(limit),
      Attendance.countDocuments(filter),
    ]);
    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      total,
      page,
      timezone: env.TIMEZONE,
      attendance: rows.map((a) => ({ ...publicRecord(a), deviceId: a.deviceId })),
    });
  })
);

const EXPORT_MAX_ROWS = 20000;
/** Spreadsheet formula injection: a cell that starts with = + - @ would be run by Excel, so prefix it. */
const csvCell = (v) => {
  let t = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/** Same filters as the list, as a CSV file that opens directly in Excel (UTF-8 with BOM). */
router.get(
  '/attendance/export',
  validate(attendanceQuery.omit({ limit: true, page: true }), 'query'),
  asyncHandler(async (req, res) => {
    const filter = attendanceFilter(req.query);
    const rows = await Attendance.find(filter).sort({ attendanceDate: -1, checkInTime: -1 }).limit(EXPORT_MAX_ROWS);
    const header = [
      'Faculty ID', 'Faculty Name', 'Department', 'Date', 'Check-In Time', 'Check-Out Time',
      'Time On Campus (minutes)', 'Attendance Status', 'Check-In Classroom', 'Check-Out Classroom',
    ];
    const lines = [header.map(csvCell).join(',')];
    for (const a of rows) {
      const r = publicRecord(a);
      lines.push(
        [
          r.facultyId, r.facultyName, r.department, r.attendanceDate,
          localDateTime(r.checkInTime), localDateTime(r.checkOutTime),
          r.workMinutes == null ? '' : r.workMinutes, r.attendanceStatusLabel, r.classroomId, r.checkOutClassroomId || '',
        ].map(csvCell).join(',')
      );
    }
    const stamp = localDate(new Date());
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="attendance-${stamp}.csv"`,
      'Cache-Control': 'no-store',
      'X-Row-Count': String(rows.length),
    });
    res.send(`\uFEFF${lines.join('\r\n')}\r\n`);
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
