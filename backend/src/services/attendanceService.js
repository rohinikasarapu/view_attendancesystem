'use strict';

const Attendance = require('../models/Attendance');
const Faculty = require('../models/Faculty');
const CheckOutClaim = require('../models/CheckOutClaim');
const AppError = require('../utils/AppError');
const { localDate } = require('../utils/time');
const { verifyTicket } = require('../utils/tickets');
const qrService = require('./qrService');
const livenessService = require('./livenessService');

const publicRecord = (a) => ({
  facultyId: a.facultyId,
  facultyName: a.facultyName,
  department: a.department,
  classroomId: a.classroomId,
  sessionId: a.sessionId,
  attendanceDate: a.attendanceDate,
  checkInTime: a.checkInTime,
  checkOutTime: a.checkOutTime || null,
  checkOutClassroomId: a.checkOutClassroomId || null,
  workMinutes: a.checkOutTime ? Math.max(0, Math.round((new Date(a.checkOutTime) - new Date(a.checkInTime)) / 60000)) : null,
  status: a.status,
});

/**
 * Mark attendance. Nothing the client says about verification is trusted: the face match and
 * liveness result arrive as a server-signed ticket, and the QR token is re-verified here.
 *
 * Order matters:
 *   1. ticket + faculty status        (who, and was liveness passed server-side)
 *   2. QR token                       (right place, right time)
 *   3. duplicate check                (return "already marked" WITHOUT spending the ticket)
 *   4. atomically spend the ticket    (verified -> consumed; one use only)
 *   5. insert; unique index facultyId+sessionId is the final arbiter under races
 */
async function markAttendance({ livenessTicket, qrToken, classroomId, deviceId, ip, action = 'checkin', now = Date.now() }) {
  const ticket = verifyTicket(livenessTicket, 'liveness', now);

  const faculty = await Faculty.findOne({ facultyId: ticket.fid });
  if (!faculty) throw new AppError(404, 'FACULTY_NOT_FOUND', 'Faculty is not registered.');
  if (faculty.registrationStatus !== 'approved') {
    throw new AppError(403, 'FACULTY_NOT_APPROVED', 'Faculty registration is not approved.');
  }

  const { session } = await qrService.verifyToken(qrToken, { now, classroomId, expectedType: action });

  if (action === 'checkout') return checkOut({ faculty, session, ticket, deviceId });

  const existing = await Attendance.findOne({ facultyId: faculty.facultyId, sessionId: session.sessionId });
  if (existing) return { alreadyMarked: true, attendance: publicRecord(existing), session };

  const spent = await livenessService.consumeVerified(ticket.cid, faculty.facultyId);
  if (!spent) {
    throw new AppError(409, 'LIVENESS_TICKET_USED', 'This verification was already used. Please verify your face again.');
  }

  const checkInTime = new Date();
  try {
    const record = await Attendance.create({
      facultyId: faculty.facultyId,
      facultyName: faculty.facultyName,
      department: faculty.department,
      classroomId: session.classroomId,
      sessionId: session.sessionId,
      attendanceDate: localDate(checkInTime),
      checkInTime,
      faceVerified: true,
      livenessVerified: true,
      qrVerified: true,
      status: 'PRESENT',
      faceScore: ticket.fs,
      deviceId,
      ip,
    });
    return { alreadyMarked: false, attendance: publicRecord(record), session };
  } catch (err) {
    if (err.code === 11000) {
      const dup = await Attendance.findOne({ facultyId: faculty.facultyId, sessionId: session.sessionId });
      return { alreadyMarked: true, attendance: publicRecord(dup), session };
    }
    throw err;
  }
}

/**
 * Check-out: requires a check-in the same local day; writes the departure onto the latest
 * check-in record of that day. The conditional update (checkOutTime: null) makes it race-safe,
 * so two phones submitting together record exactly one check-out.
 */
async function checkOut({ faculty, session, ticket, deviceId }) {
  const today = localDate(new Date());
  const rows = await Attendance.find({ facultyId: faculty.facultyId, attendanceDate: today }).sort({ checkInTime: -1 });
  if (rows.length === 0) {
    throw new AppError(409, 'NO_CHECKIN', 'You have not checked in today, so you cannot check out.');
  }
  const done = rows.find((r) => r.checkOutTime);
  if (done) return { alreadyMarked: true, attendance: publicRecord(done), session };

  const spent = await livenessService.consumeVerified(ticket.cid, faculty.facultyId);
  if (!spent) {
    throw new AppError(409, 'LIVENESS_TICKET_USED', 'This verification was already used. Please verify your face again.');
  }

  const target = rows[0];
  const checkOutTime = new Date();
  try {
    await CheckOutClaim.create({ facultyId: faculty.facultyId, attendanceDate: today });
  } catch (err) {
    if (err.code !== 11000) throw err;
    // A simultaneous request won the claim; report whatever it recorded.
    const winner = await waitForCheckOut(target._id);
    return { alreadyMarked: true, attendance: publicRecord(winner), session };
  }
  await Attendance.updateOne(
    { _id: target._id, checkOutTime: null },
    {
      $set: {
        checkOutTime,
        checkOutSessionId: session.sessionId,
        checkOutClassroomId: session.classroomId,
        checkOutDeviceId: deviceId,
        checkOutFaceScore: ticket.fs,
      },
    }
  );
  const fresh = await Attendance.findOne({ _id: target._id });
  return { alreadyMarked: false, attendance: publicRecord(fresh), session };
}

/** The claim winner writes the time a moment after claiming; give it a short window to land. */
async function waitForCheckOut(id) {
  let row = await Attendance.findOne({ _id: id });
  for (let i = 0; i < 10 && !row.checkOutTime; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
    row = await Attendance.findOne({ _id: id });
  }
  return row;
}

module.exports = { markAttendance, publicRecord };
