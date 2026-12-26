'use strict';

const Admin = require('./Admin');
const Classroom = require('./Classroom');
const AuthorizedFaculty = require('./AuthorizedFaculty');
const Faculty = require('./Faculty');
const QRSession = require('./QRSession');
const QRToken = require('./QRToken');
const Attendance = require('./Attendance');
const LivenessChallenge = require('./LivenessChallenge');
const AuditLog = require('./AuditLog');
const CheckOutClaim = require('./CheckOutClaim');
const AttendanceSettings = require('./AttendanceSettings');

const all = { Admin, Classroom, AuthorizedFaculty, Faculty, QRSession, QRToken, Attendance, LivenessChallenge, AuditLog, CheckOutClaim, AttendanceSettings };

/** Build every index up front so a missing unique index fails startup loudly. */
async function initModels() {
  await Promise.all(Object.values(all).map((m) => m.init()));
}

module.exports = { ...all, initModels };
