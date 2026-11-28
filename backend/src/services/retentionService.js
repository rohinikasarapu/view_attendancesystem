'use strict';

const env = require('../config/env');
const Faculty = require('../models/Faculty');
const QRSession = require('../models/QRSession');
const logger = require('../utils/logger');
const { endAndRevoke } = require('./sessionService');

const DAY = 86400 * 1000;

/**
 * Periodic housekeeping:
 *  - ends sessions whose time window has passed and revokes their tokens
 *  - deletes registrations that never completed face enrolment
 *  - wipes biometric templates of rejected registrations after the retention period
 * (QR tokens, liveness challenges and audit logs are removed by MongoDB TTL indexes.)
 */
async function sweep(now = Date.now()) {
  const expired = await QRSession.find({ sessionStatus: 'active', expiresAt: { $lte: new Date(now) } }).select('sessionId');
  for (const s of expired) await endAndRevoke(s.sessionId);

  const stale = await Faculty.deleteMany({
    registrationStatus: 'registered',
    updatedAt: { $lt: new Date(now - env.STALE_REGISTRATION_DAYS * DAY) },
  });

  const wiped = await Faculty.updateMany(
    { registrationStatus: 'rejected', rejectedAt: { $lt: new Date(now - env.REJECTED_BIOMETRIC_RETENTION_DAYS * DAY) }, faceEmbedding: { $ne: null } },
    { $set: { faceEmbedding: null } }
  );

  const summary = { endedSessions: expired.length, staleRegistrations: stale.deletedCount, wipedTemplates: wiped.modifiedCount };
  if (summary.endedSessions || summary.staleRegistrations || summary.wipedTemplates) logger.info('Retention sweep', summary);
  return summary;
}

function startRetentionJob() {
  const timer = setInterval(() => {
    sweep().catch((err) => logger.error('Retention sweep failed', { message: err.message }));
  }, env.RETENTION_SWEEP_MINUTES * 60 * 1000);
  timer.unref();
  return timer;
}

module.exports = { sweep, startRetentionJob };
