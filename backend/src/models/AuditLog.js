'use strict';
const mongoose = require('mongoose');
const { addTtlIndex } = require('./ttl');
const env = require('../config/env');

const auditLogSchema = new mongoose.Schema({
  event: { type: String, required: true, index: true },
  outcome: { type: String, enum: ['success', 'failure'], required: true },
  reason: String,
  facultyId: { type: String, index: true },
  sessionId: String,
  adminId: String,
  deviceId: String,
  ip: String,
  requestId: String,
  meta: mongoose.Schema.Types.Mixed,
  createdAt: { type: Date, default: Date.now },
});

addTtlIndex(auditLogSchema, 'createdAt', env.AUDIT_RETENTION_DAYS * 86400);

module.exports = mongoose.model('AuditLog', auditLogSchema);
