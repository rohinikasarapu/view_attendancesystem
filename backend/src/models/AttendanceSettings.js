'use strict';
const mongoose = require('mongoose');

/**
 * Single-document institution settings, edited by an administrator. The college's real timings are NOT
 * hard-coded anywhere: until an admin saves them, `enabled` is false and scans are not time-restricted.
 * Times are "HH:mm" in the institution timezone (env.TIMEZONE, Asia/Kolkata by default).
 */
const schema = new mongoose.Schema(
  {
    key: { type: String, default: 'default', unique: true },
    enabled: { type: Boolean, default: false },
    checkInStart: { type: String, default: null },
    checkInEnd: { type: String, default: null },
    checkOutStart: { type: String, default: null },
    checkOutEnd: { type: String, default: null },
    updatedBy: { type: String, default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model('AttendanceSettings', schema);
