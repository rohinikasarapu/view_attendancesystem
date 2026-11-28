'use strict';

const mongoose = require('mongoose');

/**
 * One row per faculty per local day. Inserting it is the atomic "claim" that decides which of
 * several simultaneous check-out requests wins: the unique index makes exactly one insert succeed.
 */
const schema = new mongoose.Schema(
  {
    facultyId: { type: String, required: true },
    attendanceDate: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);
schema.index({ facultyId: 1, attendanceDate: 1 }, { unique: true });

module.exports = mongoose.model('CheckOutClaim', schema);
