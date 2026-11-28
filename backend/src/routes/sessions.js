'use strict';

const express = require('express');
const { z } = require('zod');

const QRSession = require('../models/QRSession');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { requireAdmin } = require('../middleware/auth');
const sessionService = require('../services/sessionService');
const { audit } = require('../services/auditService');

const router = express.Router();
router.use(requireAdmin);

const view = (s) => ({
  sessionId: s.sessionId,
  department: s.department,
  classroomId: s.classroomId,
  plannedStart: s.plannedStart,
  startedAt: s.startedAt,
  endedAt: s.endedAt,
  expiresAt: s.expiresAt,
  sessionStatus: s.sessionStatus,
  sessionType: s.sessionType || 'checkin',
});

const createSchema = z.object({
  department: z.string().trim().min(2).max(100),
  classroomId: z.string().trim().min(1).max(32).transform((s) => s.toUpperCase()),
  startTime: z.coerce.date(),
  endTime: z.coerce.date(),
  sessionType: z.enum(['checkin', 'checkout']).default('checkin'),
});
const idSchema = z.object({ sessionId: z.string().uuid() });

router.post(
  '/create',
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const { department, classroomId, startTime, endTime, sessionType } = req.body;
    const s = await sessionService.createSession({
      admin: req.admin,
      department,
      classroomId,
      plannedStart: startTime,
      plannedEnd: endTime,
      sessionType,
    });
    await audit(req, 'session.create', 'success', { sessionId: s.sessionId, adminId: String(req.admin._id) });
    res.status(201).json({ success: true, session: view(s) });
  })
);

router.post(
  '/start',
  validate(idSchema),
  asyncHandler(async (req, res) => {
    const s = await sessionService.startSession(req.body.sessionId, req.admin);
    await audit(req, 'session.start', 'success', { sessionId: s.sessionId, adminId: String(req.admin._id) });
    res.json({ success: true, session: view(s) });
  })
);

router.post(
  '/end',
  validate(idSchema),
  asyncHandler(async (req, res) => {
    const s = await sessionService.endSession(req.body.sessionId, req.admin);
    await audit(req, 'session.end', 'success', { sessionId: s.sessionId, adminId: String(req.admin._id) });
    res.json({ success: true, session: view(s) });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const filter = req.admin.role === 'superadmin' ? {} : { createdBy: req.admin._id };
    const items = await QRSession.find(filter).sort({ createdAt: -1 }).limit(50);
    res.json({ success: true, sessions: items.map(view) });
  })
);

module.exports = router;
