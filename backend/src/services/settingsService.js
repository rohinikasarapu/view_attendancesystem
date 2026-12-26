'use strict';
const AttendanceSettings = require('../models/AttendanceSettings');
const AppError = require('../utils/AppError');
const env = require('../config/env');

const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Minutes since local midnight in the institution timezone, from a server timestamp. */
function localMinutes(ms) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: env.TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return get('hour') * 60 + get('minute');
}

async function getSettings() {
  const doc = await AttendanceSettings.findOne({ key: 'default' }).lean();
  return doc || { enabled: false, checkInStart: null, checkInEnd: null, checkOutStart: null, checkOutEnd: null };
}

async function saveSettings(values, adminId) {
  return AttendanceSettings.findOneAndUpdate(
    { key: 'default' },
    { $set: { ...values, updatedBy: adminId } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
}

/**
 * Throws a clear error when `action` is not allowed at server time `nowMs`.
 * Does nothing when the admin has not enabled windows.
 */
function assertWindow(settings, action, nowMs) {
  if (!settings || !settings.enabled) return;
  const isIn = action === 'checkin';
  const start = isIn ? settings.checkInStart : settings.checkOutStart;
  const end = isIn ? settings.checkInEnd : settings.checkOutEnd;
  if (!start || !end) return;
  const m = localMinutes(nowMs);
  if (m >= toMinutes(start) && m < toMinutes(end)) return;
  throw new AppError(
    403,
    isIn ? 'OUTSIDE_CHECKIN_WINDOW' : 'OUTSIDE_CHECKOUT_WINDOW',
    `${isIn ? 'Check-in' : 'Check-out'} is allowed only between ${start} and ${end}. Nothing was recorded.`,
  );
}

module.exports = { getSettings, saveSettings, assertWindow, toMinutes, localMinutes };
