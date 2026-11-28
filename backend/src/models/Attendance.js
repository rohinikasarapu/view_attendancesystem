'use strict';
const mongoose = require('mongoose');

const attendanceSchema = new mongoose.Schema(
  {
    facultyId: { type: String, required: true, index: true },
    facultyName: { type: String, required: true },
    department: { type: String, required: true },
    classroomId: { type: String, required: true },
    sessionId: { type: String, required: true, index: true },
    attendanceDate: { type: String, required: true, index: true }, // YYYY-MM-DD in configured timezone
    checkInTime: { type: Date, required: true }, // server timestamp
    // Set only by the server after it has verified each factor itself.
    faceVerified: { type: Boolean, required: true },
    livenessVerified: { type: Boolean, required: true },
    qrVerified: { type: Boolean, required: true },
    status: { type: String, enum: ['PRESENT'], default: 'PRESENT' },
    // Check-out (departure). Set once, by the server, from a verified check-out session.
    checkOutTime: { type: Date, default: null },
    checkOutSessionId: String,
    checkOutClassroomId: String,
    checkOutDeviceId: String,
    checkOutFaceScore: Number,
    faceScore: Number,
    deviceId: String,
    ip: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// MANDATORY: one attendance record per faculty per session, regardless of device.
attendanceSchema.index({ facultyId: 1, sessionId: 1 }, { unique: true });

module.exports = mongoose.model('Attendance', attendanceSchema);
