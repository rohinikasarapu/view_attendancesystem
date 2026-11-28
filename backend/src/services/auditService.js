'use strict';

const AuditLog = require('../models/AuditLog');
const logger = require('../utils/logger');

/**
 * Best-effort audit trail. A logging failure must never block attendance, but it is reported.
 */
async function audit(req, event, outcome, fields = {}) {
  try {
    await AuditLog.create({
      event,
      outcome,
      ip: req && req.ip,
      requestId: req && req.id,
      ...fields,
    });
  } catch (err) {
    logger.error('Failed to write audit log', { event, message: err.message });
  }
}

module.exports = { audit };
