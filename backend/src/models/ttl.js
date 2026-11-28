'use strict';

/**
 * Adds a MongoDB TTL index. Real MongoDB / Atlas always get it.
 * DISABLE_TTL_INDEXES=true exists ONLY for test stand-ins (e.g. FerretDB 1.x) that do not
 * implement `expireAfterSeconds`; never set it in production, where it would stop
 * QR tokens, challenges and audit logs from being cleaned up automatically.
 */
function addTtlIndex(schema, field, seconds) {
  if (process.env.DISABLE_TTL_INDEXES === 'true') return;
  schema.index({ [field]: 1 }, { expireAfterSeconds: seconds });
}

module.exports = { addTtlIndex };
