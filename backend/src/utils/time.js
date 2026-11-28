'use strict';
const env = require('../config/env');

/** YYYY-MM-DD for the configured institution timezone. */
function localDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: env.TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

module.exports = { localDate };
