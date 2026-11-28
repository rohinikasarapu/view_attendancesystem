'use strict';

const crypto = require('crypto');
const QRSession = require('../models/QRSession');
const QRToken = require('../models/QRToken');
const AppError = require('../utils/AppError');

const MAX_SESSION_HOURS = 12;

async function createSession({ admin, department, classroomId, plannedStart, plannedEnd, sessionType = 'checkin' }) {
  if (plannedEnd <= plannedStart) throw AppError.badRequest('INVALID_TIMES', 'Session end must be after its start.');
  if (plannedEnd.getTime() - plannedStart.getTime() > MAX_SESSION_HOURS * 3600 * 1000) {
    throw AppError.badRequest('INVALID_TIMES', `A session cannot be longer than ${MAX_SESSION_HOURS} hours.`);
  }
  if (plannedEnd.getTime() <= Date.now()) throw AppError.badRequest('INVALID_TIMES', 'Session end time is in the past.');
  return QRSession.create({
    sessionId: crypto.randomUUID(),
    department,
    classroomId,
    sessionType,
    plannedStart,
    expiresAt: plannedEnd,
    createdBy: admin._id,
  });
}

function assertOwner(session, admin) {
  if (!session) throw AppError.notFound('Session not found.', 'SESSION_NOT_FOUND');
  if (String(session.createdBy) !== String(admin._id) && admin.role !== 'superadmin') {
    throw AppError.forbidden('You do not own this session.');
  }
}

async function startSession(sessionId, admin) {
  const existing = await QRSession.findOne({ sessionId });
  assertOwner(existing, admin);
  if (existing.sessionStatus === 'ended') throw new AppError(409, 'SESSION_ENDED', 'Session has already ended.');
  if (existing.expiresAt.getTime() <= Date.now()) throw new AppError(409, 'SESSION_EXPIRED', 'Session time window has passed.');

  const clash = await QRSession.findOne({
    classroomId: existing.classroomId,
    sessionStatus: 'active',
    expiresAt: { $gt: new Date() },
    sessionId: { $ne: sessionId },
  });
  if (clash) throw new AppError(409, 'CLASSROOM_BUSY', 'This classroom already has an active attendance session.');

  // Idempotent: starting an already-active session just returns it.
  const now = new Date();
  const r = await QRSession.updateOne(
    { sessionId, sessionStatus: { $in: ['scheduled', 'active'] } },
    { $set: { sessionStatus: 'active' } }
  );
  if (r.matchedCount !== 1) throw new AppError(409, 'SESSION_ENDED', 'Session has already ended.');
  // Record the first start time only; later calls leave it untouched.
  await QRSession.updateOne({ sessionId, startedAt: null }, { $set: { startedAt: now } });
  return QRSession.findOne({ sessionId });
}

async function endSession(sessionId, admin) {
  const existing = await QRSession.findOne({ sessionId });
  assertOwner(existing, admin);
  const ended = await endAndRevoke(sessionId);
  return ended || existing;
}

/** Mark ended and revoke all remaining tokens immediately. Safe to call repeatedly. */
async function endAndRevoke(sessionId) {
  const ended = await QRSession.findOneAndUpdate(
    { sessionId, sessionStatus: { $ne: 'ended' } },
    { $set: { sessionStatus: 'ended', endedAt: new Date() } },
    { new: true }
  );
  await QRToken.updateMany({ sessionId, status: 'active' }, { $set: { status: 'revoked' } });
  return ended;
}

async function getOwnedSession(sessionId, admin) {
  const s = await QRSession.findOne({ sessionId });
  assertOwner(s, admin);
  return s;
}

module.exports = { createSession, startSession, endSession, endAndRevoke, getOwnedSession };
