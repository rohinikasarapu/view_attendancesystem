'use strict';
const mongoose = require('mongoose');

const qrSessionSchema = new mongoose.Schema(
  {
    sessionId: { type: String, required: true, unique: true },
    department: { type: String, required: true, trim: true },
    classroomId: { type: String, required: true, trim: true, uppercase: true, index: true },
    plannedStart: { type: Date, required: true },
    startedAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true }, // planned end; server also enforces this
    // 'checkin' sessions record arrival; 'checkout' sessions record departure.
    sessionType: { type: String, enum: ['checkin', 'checkout'], default: 'checkin', index: true },
    sessionStatus: { type: String, enum: ['scheduled', 'active', 'ended'], default: 'scheduled', index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('QRSession', qrSessionSchema);
