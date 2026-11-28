'use strict';
const mongoose = require('mongoose');
const { addTtlIndex } = require('./ttl');

/**
 * One record per (session, 5-second window). Only a hash of the token is stored.
 * Records are kept briefly for audit and then removed by the TTL index.
 */
const qrTokenSchema = new mongoose.Schema({
  tokenId: { type: String, required: true, unique: true },
  sessionId: { type: String, required: true },
  windowStart: { type: Number, required: true }, // epoch ms, aligned to the window length
  tokenHash: { type: String, required: true, index: true },
  validFrom: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  status: { type: String, enum: ['active', 'revoked'], default: 'active' },
});

// One token per session per window, so concurrent polls cannot create two.
qrTokenSchema.index({ sessionId: 1, windowStart: 1 }, { unique: true });
// Remove records 10 minutes after expiry.
addTtlIndex(qrTokenSchema, 'expiresAt', 600);

module.exports = mongoose.model('QRToken', qrTokenSchema);
