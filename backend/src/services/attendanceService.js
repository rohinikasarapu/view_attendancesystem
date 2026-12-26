'use strict';

const env = require('../config/env');
const Attendance = require('../models/Attendance');
const Faculty = require('../models/Faculty');
const AuthorizedFaculty = require('../models/AuthorizedFaculty');
const CheckOutClaim = require('../models/CheckOutClaim');
const AppError = require('../utils/AppError');
const { getSettings, assertWindow } = require('./settingsService');
const { localDate } = require('../utils/time');
const { verifyTicket, signTicket } = require('../utils/tickets');
const qrService = require('./qrService');
const livenessService = require('./livenessService');

/** The three states a faculty member can be in on a given day. */
const DAY_STATUS = Object.freeze({
  NOT_CHECKED_IN: 'NOT_CHECKED_IN',
  CHECKED_IN: 'CHECKED_IN',
  COMPLETED: 'COMPLETED',
});

const STATUS_LABEL = Object.freeze({
  NOT_CHECKED_IN: 'Not Checked In',
  CHECKED_IN: 'Checked In',
  COMPLETED: 'Attendance Completed',
});

const recordStatus = (a) => (a.checkOutTime ? DAY_STATUS.COMPLETED : DAY_STATUS.CHECKED_IN);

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
  // Derived from the stored check-out time, so records written before this field existed read correctly.
  attendanceStatus: recordStatus(a),
  attendanceStatusLabel: STATUS_LABEL[recordStatus(a)],
});

const gapMs = () => env.MIN_CHECKOUT_GAP_SECONDS * 1000;

/**
 * Where a faculty member stands today. The server decides the next action from the database, never
 * from anything the client says:  no record -> check-in; record without check-out -> check-out;
 * record with check-out -> completed.
 */
async function dayState(facultyId, attendanceDate) {
  const rows = await Attendance.find({ facultyId, attendanceDate }).sort({ checkInTime: -1 });
  const open = rows.find((r) => !r.checkOutTime) || null;
  const status = rows.length === 0 ? DAY_STATUS.NOT_CHECKED_IN : open ? DAY_STATUS.CHECKED_IN : DAY_STATUS.COMPLETED;
  return { rows, open, status, current: open || rows[0] || null };
}

/** Public summary of today's state, built from an already-loaded dayState. */
function summarize(state, now = new Date()) {
  const { status, current } = state;
  const nextAction = status === DAY_STATUS.NOT_CHECKED_IN ? 'checkin' : status === DAY_STATUS.CHECKED_IN ? 'checkout' : 'none';
  return {
    date: localDate(now),
    status,
    statusLabel: STATUS_LABEL[status],
    nextAction,
    checkInTime: current ? current.checkInTime : null,
    checkOutTime: current && current.checkOutTime ? current.checkOutTime : null,
    checkOutAvailableAt:
      status === DAY_STATUS.CHECKED_IN && gapMs() > 0 ? new Date(new Date(current.checkInTime).getTime() + gapMs()) : null,
    attendance: current ? publicRecord(current) : null,
  };
}

/** Public, read-only summary of today's attendance state for one faculty member. */
async function todayStatus(facultyId, now = new Date()) {
  return summarize(await dayState(facultyId, localDate(now)), now);
}

const hhmm = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: env.TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(d));

/**
 * THE rule book, used both to decide which buttons are enabled (validate-qr) and to refuse an
 * action (mark). Keeping one function means the screen can never offer something the server will refuse.
 *
 *   state            Check In                      Check Out
 *   not checked in   allowed (inside window)       disabled: no check-in yet
 *   checked in       disabled: already checked in  allowed (after the minimum gap, inside window)
 *   checked out      disabled: completed           disabled: completed
 */
async function evaluateActions(facultyId, nowMs) {
  const [state, settings] = await Promise.all([dayState(facultyId, localDate(new Date(nowMs))), getSettings()]);
  const off = (code, reason, status = 409) => ({ allowed: false, code, reason, status });
  const on = { allowed: true, code: null, reason: null, status: 200 };
  const windowProblem = (act) => {
    try {
      assertWindow(settings, act, nowMs);
      return null;
    } catch (e) {
      return off(e.code, e.message, 403);
    }
  };

  let checkin;
  let checkout;
  let checkOutAvailableAt = null;
  if (state.status === DAY_STATUS.COMPLETED) {
    checkin = off('ATTENDANCE_COMPLETED', MESSAGES.completed);
    checkout = off('ATTENDANCE_COMPLETED', MESSAGES.completed);
  } else if (state.status === DAY_STATUS.NOT_CHECKED_IN) {
    checkin = windowProblem('checkin') || on;
    checkout = off('NO_CHECKIN', 'You have not checked in today, so Check Out is not available.');
  } else {
    const inAt = new Date(state.open.checkInTime);
    checkin = off('ALREADY_CHECKED_IN', `You are already checked in (${hhmm(inAt)}).`);
    if (gapMs() > 0 && nowMs - inAt.getTime() < gapMs()) {
      checkOutAvailableAt = new Date(inAt.getTime() + gapMs());
      checkout = off('CHECKOUT_TOO_SOON', `Check Out will be available at ${hhmm(checkOutAvailableAt)}.`);
    } else {
      checkout = windowProblem('checkout') || on;
    }
  }
  return { state, actions: { checkin, checkout }, checkOutAvailableAt };
}

const actionView = (a) => ({ allowed: a.allowed, reason: a.reason, code: a.code });

/** Verifies who is asking and where. Shared by validateQr and markAttendance. */
async function resolveContext({ livenessTicket, qrToken, qrProof, classroomId, now }) {
  const ticket = verifyTicket(livenessTicket, 'liveness', now);

  // Independent lookups run together. Errors are still reported in the original priority:
  // an unknown / unapproved / inactive faculty member first, then the QR problem.
  const [facultyRes, masterRes, qrRes] = await Promise.allSettled([
    Faculty.findOne({ facultyId: ticket.fid }),
    AuthorizedFaculty.findOne({ facultyId: ticket.fid }).select('active'),
    qrProof ? qrService.sessionFromProof(qrProof, ticket.fid, { now }) : qrService.verifyToken(qrToken, { now, classroomId }),
  ]);
  if (facultyRes.status === 'rejected') throw facultyRes.reason;
  const faculty = facultyRes.value;
  if (!faculty) throw new AppError(404, 'FACULTY_NOT_FOUND', 'Faculty is not registered.');
  if (faculty.registrationStatus !== 'approved') {
    throw new AppError(403, 'FACULTY_NOT_APPROVED', 'Faculty registration is not approved.');
  }
  if (masterRes.status === 'fulfilled' && masterRes.value && masterRes.value.active === false) {
    throw new AppError(403, 'FACULTY_INACTIVE', 'This faculty record is inactive. Contact the administrator.');
  }
  if (qrRes.status === 'rejected') throw qrRes.reason;
  return { ticket, faculty, session: qrRes.value.session };
}

/**
 * Step after the QR scan: confirm everything that can be confirmed WITHOUT recording anything, and tell the
 * app which of the two buttons are enabled (with the reason for a disabled one).
 * Nothing is spent here; the liveness ticket is consumed only when an action is actually recorded.
 * The result carries a signed `qrProof` so choosing a button may take longer than the 5 s QR window.
 */
async function validateQr({ livenessTicket, qrToken, classroomId, now = Date.now() }) {
  const { ticket, faculty, session } = await resolveContext({ livenessTicket, qrToken, classroomId, now });
  const ev = await evaluateActions(faculty.facultyId, now);
  return {
    faculty: { facultyId: faculty.facultyId, facultyName: faculty.facultyName, department: faculty.department },
    session,
    today: summarize(ev.state, new Date(now)),
    actions: { checkin: actionView(ev.actions.checkin), checkout: actionView(ev.actions.checkout) },
    qrProof: signTicket({ typ: 'qrproof', fid: faculty.facultyId, sid: session.sessionId }, env.TICKET_TTL_SECONDS, now),
    proofTtlSeconds: env.TICKET_TTL_SECONDS,
    ticketExpiresAt: new Date(ticket.exp * 1000),
  };
}

/**
 * Record the action the faculty member explicitly chose. The server never infers it, and never trusts the
 * app's idea of what is allowed: the same rule book (evaluateActions) is consulted again here.
 * Face and liveness arrive as a server-signed, single-use ticket; the QR arrives as a token (re-verified)
 * or as the proof issued by validateQr.
 *
 *   1. ticket + faculty status + QR     (who, and where)
 *   2. rule book                        (refused actions throw BEFORE the ticket is spent)
 *   3. atomically spend the ticket      (verified -> consumed; one use only)
 *   4. unique-index claims make a double submission from two phones record exactly once
 *
 * Returns { action: 'checkin' | 'checkout' | 'completed', alreadyMarked, attendance, session }.
 */
async function markAttendance({ livenessTicket, qrToken, qrProof, action, classroomId, deviceId, ip, now = Date.now() }) {
  if (action !== 'checkin' && action !== 'checkout') {
    throw AppError.badRequest('ACTION_REQUIRED', 'Choose Check In or Check Out.');
  }
  const { ticket, faculty, session } = await resolveContext({ livenessTicket, qrToken, qrProof, classroomId, now });
  const ev = await evaluateActions(faculty.facultyId, now);
  const verdict = ev.actions[action];
  if (!verdict.allowed) throw new AppError(verdict.status, verdict.code, verdict.reason);

  if (action === 'checkin') return checkIn({ faculty, session, ticket, deviceId, ip });
  return checkOut({ faculty, session, ticket, deviceId, target: ev.state.open, today: localDate(new Date(now)) });
}

async function spendTicket(ticket, facultyId) {
  const spent = await livenessService.consumeVerified(ticket.cid, facultyId);
  if (!spent) {
    throw new AppError(409, 'LIVENESS_TICKET_USED', 'This verification was already used. Please verify your face again.');
  }
}

/** First scan of the day: records the check-in. */
async function checkIn({ faculty, session, ticket, deviceId, ip }) {
  await spendTicket(ticket, faculty.facultyId);

  const checkInTime = new Date();
  const attendanceDate = localDate(checkInTime);
  let record;
  try {
    record = await Attendance.create({
      facultyId: faculty.facultyId,
      facultyName: faculty.facultyName,
      department: faculty.department,
      classroomId: session.classroomId,
      sessionId: session.sessionId,
      attendanceDate,
      checkInTime,
      faceVerified: true,
      livenessVerified: true,
      qrVerified: true,
      status: 'PRESENT',
      faceScore: ticket.fs,
      deviceId,
      ip,
    });
  } catch (err) {
    if (err.code !== 11000) throw err;
    // The unique (facultyId, sessionId) index caught a simultaneous / repeated submission.
    const dup = await Attendance.findOne({ facultyId: faculty.facultyId, sessionId: session.sessionId });
    return {
      action: dup.checkOutTime ? 'completed' : 'checkin',
      alreadyMarked: true,
      attendance: publicRecord(dup),
      session,
    };
  }

  // Two phones scanning two different sessions at the same instant could both pass the "no record
  // today" test above. Every contender computes the same winner (lowest _id); the others withdraw.
  const sameDay = await Attendance.find({ facultyId: faculty.facultyId, attendanceDate }).sort({ _id: 1 });
  if (sameDay.length > 1 && String(sameDay[0]._id) !== String(record._id)) {
    await Attendance.deleteOne({ _id: record._id, checkOutTime: null });
    return { action: 'checkin', alreadyMarked: true, attendance: publicRecord(sameDay[0]), session };
  }
  return { action: 'checkin', alreadyMarked: false, attendance: publicRecord(record), session };
}

/**
 * Check Out: writes the departure onto today's open check-in.
 * Race-safe in two layers: the CheckOutClaim unique insert picks one winner among simultaneous
 * requests, and the winner's update is conditional on `checkOutTime: null`.
 */
async function checkOut({ faculty, session, ticket, deviceId, target, today }) {
  await spendTicket(ticket, faculty.facultyId);

  const checkOutTime = new Date();
  const write = () =>
    Attendance.updateOne(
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

  let won = true;
  try {
    await CheckOutClaim.create({ facultyId: faculty.facultyId, attendanceDate: today });
  } catch (err) {
    if (err.code !== 11000) throw err;
    won = false;
  }

  if (!won) {
    // A simultaneous request won the claim; report whatever it recorded.
    let row = await waitForCheckOut(target._id);
    if (!row.checkOutTime) {
      // The claim winner died before writing. The update is conditional, so finishing its job is safe.
      await write();
      row = await Attendance.findOne({ _id: target._id });
    }
    return { action: 'completed', alreadyMarked: true, attendance: publicRecord(row), session };
  }

  await write();
  const fresh = await Attendance.findOne({ _id: target._id });
  return { action: 'checkout', alreadyMarked: false, attendance: publicRecord(fresh), session };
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

const MESSAGES = Object.freeze({
  checkin: 'Check-in Successful.',
  checkout: 'Check-out Successful.',
  completed: "Today's Attendance Completed.",
  alreadyCheckedIn: 'You are already checked in.',
});

module.exports = { markAttendance, validateQr, evaluateActions, publicRecord, todayStatus, DAY_STATUS, STATUS_LABEL, MESSAGES, recordStatus };
