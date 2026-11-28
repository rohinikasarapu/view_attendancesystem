'use strict';

/**
 * Create (or reset the password of) an administrator.
 *   node scripts/seed-admin.js <username> <password> [admin|superadmin]
 * Password must be at least 8 characters. Prefer passing it via the environment
 * (ADMIN_PASSWORD=...) so it does not land in shell history.
 */

const bcrypt = require('bcryptjs');
const { connectDb, disconnectDb } = require('../src/config/db');
const Admin = require('../src/models/Admin');

async function main() {
  const username = (process.argv[2] || '').toLowerCase();
  const password = process.env.ADMIN_PASSWORD || process.argv[3];
  const role = process.argv[4] || (process.env.ADMIN_ROLE || 'admin');

  if (!username || username.length < 3 || !password || password.length < 8 || !['admin', 'superadmin'].includes(role)) {
    console.error('Usage: ADMIN_PASSWORD=... node scripts/seed-admin.js <username> [password] [admin|superadmin]');
    console.error('Username >= 3 chars, password >= 8 chars.');
    process.exit(1);
  }

  await connectDb();
  const passwordHash = await bcrypt.hash(password, 12);
  await Admin.findOneAndUpdate(
    { username },
    { $set: { passwordHash, role, active: true, failedLogins: 0, lockUntil: null } },
    { upsert: true, setDefaultsOnInsert: true }
  );
  console.log(`Administrator "${username}" (${role}) saved.`);
  await disconnectDb();
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
