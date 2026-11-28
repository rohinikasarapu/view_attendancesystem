'use strict';
const mongoose = require('mongoose');
const { addTtlIndex } = require('./ttl');

const livenessChallengeSchema = new mongoose.Schema({
  challengeId: { type: String, required: true, unique: true },
  purpose: { type: String, enum: ['enroll', 'attendance'], required: true },
  facultyId: { type: String, required: true },
  sequence: { type: [String], required: true },
  issuedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  // issued -> verified -> consumed (or failed). Transitions are atomic findOneAndUpdate calls.
  status: { type: String, enum: ['issued', 'verified', 'consumed', 'failed'], default: 'issued' },
  deviceId: String,
  ip: String,
});

addTtlIndex(livenessChallengeSchema, 'expiresAt', 3600);

module.exports = mongoose.model('LivenessChallenge', livenessChallengeSchema);
