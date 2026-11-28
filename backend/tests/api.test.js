'use strict';

/**
 * End-to-end API tests against a real MongoDB-compatible server.
 *   MONGODB_TEST_URI=mongodb://127.0.0.1:27017 npm test
 * Tests are skipped (not failed) if no database is reachable.
 */

const dbName = `sfa_test_${Date.now()}`;
const baseUri = process.env.MONGODB_TEST_URI || 'mongodb://127.0.0.1:27017';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = `${baseUri.replace(/\/$/, '')}/${dbName}`;
process.env.JWT_SECRET = 'j'.repeat(48);
process.env.QR_SIGNING_SECRET = 'q'.repeat(48);
process.env.BIOMETRIC_ENC_KEY = 'ab'.repeat(32);
process.env.RATE_LIMIT_MAX = '100000';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');

const app = require('../src/app');
const { connectDb, disconnectDb } = require('../src/config/db');
const models = require('../src/models');
const qr = require('../src/services/qrService');
const attendanceService = require('../src/services/attendanceService');
const { sweep } = require('../src/services/retentionService');
const h = require('./helpers');

let dbUp = false;
let adminToken;
let otherAdminToken;

const api = () => request(app);
const auth = (t = adminToken) => ({ Authorization: `Bearer ${t}` });
const dev = (n) => `device-${n}-0000000000`;

async function run(t, fn) {
  if (!dbUp) return t.skip('MongoDB not reachable');
  return fn();
}

/** Make the challenge look like it was issued `ms` ago, so a realistic multi-second trace is plausible. */
async function backdate(challengeId, ms = 15000) {
  const c = await models.LivenessChallenge.findOne({ challengeId });
  await models.LivenessChallenge.updateOne(
    { challengeId },
    { $set: { issuedAt: new Date(c.issuedAt.getTime() - ms), expiresAt: new Date(c.expiresAt.getTime() - ms) } }
  );
}

async function registerAndEnroll(id, name, dept = 'CSE', face = name) {
  const created = await api().post('/api/admin/authorized-faculty').set(auth()).send({ facultyId: id, facultyName: name, department: dept });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const reg = await api().post('/api/faculty/register').send({
    facultyId: id, facultyName: name, department: dept, registrationCode: created.body.registrationCode, consent: true, deviceId: dev(1),
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const ch = await api().post('/api/liveness/challenge').send({ purpose: 'enroll', enrollmentToken: reg.body.enrollmentToken, deviceId: dev(1) });
  assert.equal(ch.status, 201, JSON.stringify(ch.body));
  await backdate(ch.body.challengeId);
  const enroll = await api().post('/api/face/enroll').send({
    enrollmentToken: reg.body.enrollmentToken,
    deviceId: dev(1),
    poses: h.enrolmentPoses(face),
    liveness: {
      challengeId: ch.body.challengeId,
      frames: h.genTrace(ch.body.sequence),
      embeddings: [h.capture(face, 0.2, 1), h.capture(face, 0.2, 2), h.capture(face, 0.2, 3)],
    },
  });
  return { created, reg, enroll };
}

async function createApproved(id, name, dept = 'CSE') {
  const { enroll } = await registerAndEnroll(id, name, dept);
  assert.equal(enroll.status, 201, JSON.stringify(enroll.body));
  const ap = await api().patch(`/api/admin/faculty/${id}/approve`).set(auth());
  assert.equal(ap.status, 200, JSON.stringify(ap.body));
}

/** identify -> challenge -> liveness; returns a liveness ticket. */
async function verifiedTicket(face, deviceNo = 1, { trace } = {}) {
  const idRes = await api().post('/api/face/identify').send({ embedding: h.capture(face, 0.3), deviceId: dev(deviceNo) });
  assert.equal(idRes.status, 200, JSON.stringify(idRes.body));
  const ch = await api().post('/api/liveness/challenge').send({ purpose: 'attendance', identityTicket: idRes.body.identityTicket, deviceId: dev(deviceNo) });
  assert.equal(ch.status, 201, JSON.stringify(ch.body));
  await backdate(ch.body.challengeId);
  const lv = await api().post('/api/liveness/verify').send({
    identityTicket: idRes.body.identityTicket,
    deviceId: dev(deviceNo),
    challengeId: ch.body.challengeId,
    frames: trace || h.genTrace(ch.body.sequence),
    embeddings: [h.capture(face, 0.3, 11), h.capture(face, 0.3, 12), h.capture(face, 0.3, 13)],
  });
  return { idRes, ch, lv, ticket: lv.body.livenessTicket };
}

async function newSession(classroomId = 'R101', token = adminToken, minutes = 60) {
  const c = await api().post('/api/sessions/create').set(auth(token)).send({
    department: 'CSE', classroomId, startTime: new Date().toISOString(), endTime: new Date(Date.now() + minutes * 60000).toISOString(),
  });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const s = await api().post('/api/sessions/start').set(auth(token)).send({ sessionId: c.body.session.sessionId });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  return c.body.session.sessionId;
}

const currentQr = async (sessionId, token = adminToken) => {
  const r = await api().get('/api/qr/current').query({ sessionId }).set(auth(token));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};

const mark = (ticket, qrToken, deviceNo = 1) =>
  api().post('/api/attendance/mark').send({ livenessTicket: ticket, qrToken, deviceId: dev(deviceNo) });

describe('Smart Faculty Attendance API', () => {
  before(async () => {
    try {
      await connectDb(`${process.env.MONGODB_URI}?serverSelectionTimeoutMS=2500`);
      await models.initModels();
      dbUp = true;
    } catch (e) {
      await disconnectDb().catch(() => {});
      // REQUIRE_DB=1 turns "skipped" into a hard failure so a missing database can never look like a pass.
      if (process.env.REQUIRE_DB === '1') throw e;
      console.warn(`MongoDB not reachable (${e.message}); API tests will be skipped.`);
      return;
    }
    const hash = bcrypt.hashSync('Admin#12345', 4);
    await models.Admin.create({ username: 'admin1', passwordHash: hash, role: 'superadmin' });
    await models.Admin.create({ username: 'admin2', passwordHash: hash, role: 'admin' });
    adminToken = (await api().post('/api/admin/login').send({ username: 'admin1', password: 'Admin#12345' })).body.token;
    otherAdminToken = (await api().post('/api/admin/login').send({ username: 'admin2', password: 'Admin#12345' })).body.token;
  });

  after(async () => {
    if (dbUp) {
      await mongoose.connection.dropDatabase();
      await disconnectDb();
    }
  });

  describe('admin authentication', () => {
    test('login works and returns a token; bad password and protected routes are refused', async (t) =>
      run(t, async () => {
        assert.ok(adminToken);
        const bad = await api().post('/api/admin/login').send({ username: 'admin1', password: 'wrong-password' });
        assert.equal(bad.status, 401);
        assert.equal(bad.body.error.code, 'INVALID_CREDENTIALS');
        assert.equal((await api().get('/api/admin/faculty/pending')).status, 401);
        assert.equal((await api().post('/api/sessions/create').send({})).status, 401);
        assert.equal((await api().get('/api/admin/faculty/pending').set({ Authorization: 'Bearer garbage' })).status, 401);
      }));

    test('account locks after repeated failures', async (t) =>
      run(t, async () => {
        const hash = bcrypt.hashSync('Another#1234', 4);
        await models.Admin.create({ username: 'lockme', passwordHash: hash });
        for (let i = 0; i < 5; i += 1) await api().post('/api/admin/login').send({ username: 'lockme', password: 'nope-nope-1' });
        const r = await api().post('/api/admin/login').send({ username: 'lockme', password: 'Another#1234' });
        assert.equal(r.status, 423);
        assert.equal(r.body.error.code, 'ACCOUNT_LOCKED');
      }));
  });

  describe('1-2. registration', () => {
    test('1. new faculty registers, enrols five angles, then is pending until approved', async (t) =>
      run(t, async () => {
        const { enroll } = await registerAndEnroll('F001', 'Dr. Asha Rao');
        assert.equal(enroll.status, 201, JSON.stringify(enroll.body));
        assert.equal(enroll.body.registrationStatus, 'pending_approval');

        const pending = await api().get('/api/admin/faculty/pending').set(auth());
        assert.ok(pending.body.faculty.some((f) => f.facultyId === 'F001'));
        // biometric data never leaves the server
        assert.doesNotMatch(JSON.stringify(pending.body), /embedding|faceEmbedding|ct"/i);

        // not approved yet => cannot be identified
        const id = await api().post('/api/face/identify').send({ embedding: h.capture('Dr. Asha Rao', 0.3), deviceId: dev(1) });
        assert.equal(id.status, 404);

        const ap = await api().patch('/api/admin/faculty/F001/approve').set(auth());
        assert.equal(ap.status, 200);
        assert.equal(ap.body.faculty.registrationStatus, 'approved');
      }));

    test('2. duplicate registration is rejected', async (t) =>
      run(t, async () => {
        const again = await api().post('/api/faculty/register').send({
          facultyId: 'F001', facultyName: 'Dr. Asha Rao', department: 'CSE', registrationCode: 'AAAAAAAA', consent: true, deviceId: dev(2),
        });
        assert.ok([403, 409].includes(again.status), String(again.status));
      }));

    test('registration is refused for people not on the authorised list, with a wrong code, or without consent', async (t) =>
      run(t, async () => {
        const base = { facultyName: 'X Person', department: 'CSE', registrationCode: 'ABCDEFGH', consent: true, deviceId: dev(1) };
        const unknown = await api().post('/api/faculty/register').send({ ...base, facultyId: 'NOPE1' });
        assert.equal(unknown.status, 403);
        assert.equal(unknown.body.error.code, 'NOT_AUTHORIZED_FACULTY');

        const c = await api().post('/api/admin/authorized-faculty').set(auth()).send({ facultyId: 'F900', facultyName: 'Real Person', department: 'ECE' });
        const wrongCode = await api().post('/api/faculty/register').send({ ...base, facultyId: 'F900', facultyName: 'Real Person', department: 'ECE' });
        assert.equal(wrongCode.status, 403, 'someone who only knows the faculty ID must not be able to register');
        const wrongName = await api().post('/api/faculty/register').send({ ...base, facultyId: 'F900', registrationCode: c.body.registrationCode });
        assert.equal(wrongName.status, 403);
        const noConsent = await api().post('/api/faculty/register').send({ ...base, facultyId: 'F900', facultyName: 'Real Person', department: 'ECE', registrationCode: c.body.registrationCode, consent: false });
        assert.equal(noConsent.status, 400);
      }));

    test('the same face cannot be enrolled under a second faculty ID', async (t) =>
      run(t, async () => {
        const { enroll } = await registerAndEnroll('F901', 'Impostor Person', 'CSE', 'Dr. Asha Rao');
        assert.equal(enroll.status, 409, JSON.stringify(enroll.body));
        assert.equal(enroll.body.error.code, 'FACE_ALREADY_ENROLLED');
      }));

    test('enrolment is refused when the five captures are not the same person', async (t) =>
      run(t, async () => {
        const created = await api().post('/api/admin/authorized-faculty').set(auth()).send({ facultyId: 'F902', facultyName: 'Mixed Up', department: 'CSE' });
        const reg = await api().post('/api/faculty/register').send({ facultyId: 'F902', facultyName: 'Mixed Up', department: 'CSE', registrationCode: created.body.registrationCode, consent: true, deviceId: dev(1) });
        const ch = await api().post('/api/liveness/challenge').send({ purpose: 'enroll', enrollmentToken: reg.body.enrollmentToken, deviceId: dev(1) });
        await backdate(ch.body.challengeId);
        const poses = h.enrolmentPoses('Mixed Up');
        poses[2].embedding = h.capture('Someone Else', 0.2, 5); // right-side capture is another person
        const r = await api().post('/api/face/enroll').send({
          enrollmentToken: reg.body.enrollmentToken, deviceId: dev(1), poses,
          liveness: { challengeId: ch.body.challengeId, frames: h.genTrace(ch.body.sequence), embeddings: [h.capture('Mixed Up', 0.2, 1), h.capture('Mixed Up', 0.2, 2), h.capture('Mixed Up', 0.2, 3)] },
        });
        assert.equal(r.status, 400);
        assert.equal(r.body.error.code, 'POSES_INCONSISTENT');
      }));
  });

  describe('3-8. identification and liveness', () => {
    before(async () => {
      if (!dbUp) return;
      await createApproved('F002', 'Prof. Vikram Singh');
    });

    test('3. a registered faculty member is identified by face', async (t) =>
      run(t, async () => {
        const r = await api().post('/api/face/identify').send({ embedding: h.capture('Dr. Asha Rao', 0.35), deviceId: dev(1) });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.faculty.facultyId, 'F001');
        assert.equal(r.body.faculty.facultyName, 'Dr. Asha Rao');
        assert.ok(r.body.identityTicket);
      }));

    test('4. an unregistered person is rejected with the required message', async (t) =>
      run(t, async () => {
        const r = await api().post('/api/face/identify').send({ embedding: h.capture('Total Stranger', 0.3), deviceId: dev(1) });
        assert.equal(r.status, 404);
        assert.equal(r.body.error.code, 'FACULTY_NOT_REGISTERED');
        assert.equal(r.body.error.message, 'Faculty Not Registered. Please Complete Registration.');
      }));

    test('5. liveness succeeds for a genuine challenge response', async (t) =>
      run(t, async () => {
        const { lv } = await verifiedTicket('Dr. Asha Rao');
        assert.equal(lv.status, 200, JSON.stringify(lv.body));
        assert.ok(lv.body.livenessTicket);
      }));

    test('6. liveness fails when the challenge is not performed', async (t) =>
      run(t, async () => {
        const idRes = await api().post('/api/face/identify').send({ embedding: h.capture('Dr. Asha Rao', 0.3), deviceId: dev(1) });
        const ch = await api().post('/api/liveness/challenge').send({ purpose: 'attendance', identityTicket: idRes.body.identityTicket, deviceId: dev(1) });
        await backdate(ch.body.challengeId);
        const wrongSeq = ['blink', 'turn_left', 'turn_right', 'look_up', 'look_down'].filter((a) => !ch.body.sequence.includes(a)).slice(0, 3);
        const r = await api().post('/api/liveness/verify').send({
          identityTicket: idRes.body.identityTicket, deviceId: dev(1), challengeId: ch.body.challengeId,
          frames: h.genTrace(wrongSeq), embeddings: [h.capture('Dr. Asha Rao', 0.3, 1), h.capture('Dr. Asha Rao', 0.3, 2), h.capture('Dr. Asha Rao', 0.3, 3)],
        });
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.equal(r.body.error.code, 'LIVENESS_FAILED');
      }));

    test('7. photo / screen spoof (still, low live-score) is rejected', async (t) =>
      run(t, async () => {
        const idRes = await api().post('/api/face/identify').send({ embedding: h.capture('Dr. Asha Rao', 0.3), deviceId: dev(1) });
        const ch = await api().post('/api/liveness/challenge').send({ purpose: 'attendance', identityTicket: idRes.body.identityTicket, deviceId: dev(1) });
        await backdate(ch.body.challengeId);
        const r = await api().post('/api/liveness/verify').send({
          identityTicket: idRes.body.identityTicket, deviceId: dev(1), challengeId: ch.body.challengeId,
          frames: h.genStaticSpoofTrace(), embeddings: [h.capture('Dr. Asha Rao', 0.3, 1), h.capture('Dr. Asha Rao', 0.3, 2), h.capture('Dr. Asha Rao', 0.3, 3)],
        });
        assert.ok([400, 403].includes(r.status));
        assert.ok(['LIVENESS_TRACE_INVALID', 'LIVENESS_FAILED', 'SPOOF_SUSPECTED'].includes(r.body.error.code), r.body.error.code);
      }));

    test('8. replaying a previously recorded trace fails against a new random challenge', async (t) =>
      run(t, async () => {
        const first = await verifiedTicket('Dr. Asha Rao');
        const recorded = h.genTrace(first.ch.body.sequence);

        let rejected = 0;
        for (let i = 0; i < 4; i += 1) {
          const idRes = await api().post('/api/face/identify').send({ embedding: h.capture('Dr. Asha Rao', 0.3), deviceId: dev(1) });
          const ch = await api().post('/api/liveness/challenge').send({ purpose: 'attendance', identityTicket: idRes.body.identityTicket, deviceId: dev(1) });
          if (ch.body.sequence.join() === first.ch.body.sequence.join()) continue; // 1-in-60 coincidence; skip
          await backdate(ch.body.challengeId);
          const r = await api().post('/api/liveness/verify').send({
            identityTicket: idRes.body.identityTicket, deviceId: dev(1), challengeId: ch.body.challengeId, frames: recorded,
            embeddings: [h.capture('Dr. Asha Rao', 0.3, 1), h.capture('Dr. Asha Rao', 0.3, 2), h.capture('Dr. Asha Rao', 0.3, 3)],
          });
          assert.equal(r.status, 400);
          rejected += 1;
        }
        assert.ok(rejected >= 3);
      }));

    test('a challenge can be attempted only once (no brute-forcing traces)', async (t) =>
      run(t, async () => {
        const { ch, idRes } = await verifiedTicket('Dr. Asha Rao');
        const again = await api().post('/api/liveness/verify').send({
          identityTicket: idRes.body.identityTicket, deviceId: dev(1), challengeId: ch.body.challengeId, frames: h.genTrace(ch.body.sequence),
          embeddings: [h.capture('Dr. Asha Rao', 0.3, 1), h.capture('Dr. Asha Rao', 0.3, 2), h.capture('Dr. Asha Rao', 0.3, 3)],
        });
        assert.equal(again.status, 400);
        assert.equal(again.body.error.code, 'CHALLENGE_INVALID');
      }));

    test('swapping to a different face during liveness is rejected', async (t) =>
      run(t, async () => {
        const idRes = await api().post('/api/face/identify').send({ embedding: h.capture('Dr. Asha Rao', 0.3), deviceId: dev(1) });
        const ch = await api().post('/api/liveness/challenge').send({ purpose: 'attendance', identityTicket: idRes.body.identityTicket, deviceId: dev(1) });
        await backdate(ch.body.challengeId);
        const r = await api().post('/api/liveness/verify').send({
          identityTicket: idRes.body.identityTicket, deviceId: dev(1), challengeId: ch.body.challengeId, frames: h.genTrace(ch.body.sequence),
          embeddings: [h.capture('Dr. Asha Rao', 0.3, 1), h.capture('Prof. Vikram Singh', 0.3, 2), h.capture('Dr. Asha Rao', 0.3, 3)],
        });
        assert.equal(r.status, 403);
        assert.equal(r.body.error.code, 'FACE_MISMATCH_DURING_LIVENESS');
      }));

    test('forged or tampered tickets are rejected', async (t) =>
      run(t, async () => {
        const r = await api().post('/api/liveness/challenge').send({ purpose: 'attendance', identityTicket: 'AAAA.BBBB-forged-ticket', deviceId: dev(1) });
        assert.equal(r.status, 401);
        const m = await mark('AAAA.BBBB-forged-ticket', 'v1.x.y.z.w-12345678901234567890', 1);
        assert.equal(m.status, 401);
      }));
  });

  describe('9-15. QR and attendance', () => {
    let sessionId;
    before(async () => {
      if (!dbUp) return;
      sessionId = await newSession('R101');
    });

    test('QR token rotates every window, is signed, and carries no faculty data', async (t) =>
      run(t, async () => {
        const a = await currentQr(sessionId);
        assert.equal(a.ttlSeconds, 5);
        assert.ok(a.msRemaining > 0 && a.msRemaining <= 5000);
        assert.doesNotMatch(a.token, /F00\d|Asha/);
        assert.equal((await currentQr(sessionId)).token, a.token === (await currentQr(sessionId)).token ? a.token : a.token);
        await new Promise((r) => setTimeout(r, a.msRemaining + 150));
        const b = await currentQr(sessionId);
        assert.notEqual(a.token, b.token, 'token must change in the next window');
      }));

    test('QR display endpoint refuses other admins and unauthenticated callers', async (t) =>
      run(t, async () => {
        assert.equal((await api().get('/api/qr/current').query({ sessionId })).status, 401);
        const other = await api().get('/api/qr/current').query({ sessionId }).set(auth(otherAdminToken));
        assert.equal(other.status, 403);
      }));

    test('9. valid QR + verified face marks attendance (server-set flags, server timestamp)', async (t) =>
      run(t, async () => {
        const { ticket } = await verifiedTicket('Dr. Asha Rao');
        const q = await currentQr(sessionId);
        const before = Date.now();
        const r = await mark(ticket, q.token);
        assert.equal(r.status, 201, JSON.stringify(r.body));
        assert.equal(r.body.message, 'Attendance Successfully Marked!');
        assert.equal(r.body.attendance.status, 'PRESENT');
        assert.equal(r.body.attendance.facultyId, 'F001');
        assert.equal(r.body.attendance.classroomId, 'R101');
        assert.equal(r.body.attendance.department, 'CSE');
        assert.match(r.body.attendance.attendanceDate, /^\d{4}-\d{2}-\d{2}$/);
        assert.ok(Math.abs(new Date(r.body.attendance.checkInTime).getTime() - before) < 5000);
        const row = await models.Attendance.findOne({ facultyId: 'F001', sessionId });
        assert.deepEqual([row.faceVerified, row.livenessVerified, row.qrVerified], [true, true, true]);
      }));

    test('client-supplied verification flags are ignored', async (t) =>
      run(t, async () => {
        const q = await currentQr(sessionId);
        const r = await api().post('/api/attendance/mark').send({
          livenessTicket: 'x'.repeat(30), qrToken: q.token, deviceId: dev(9), faceVerified: true, livenessVerified: true, qrVerified: true, facultyId: 'F002',
        });
        assert.equal(r.status, 401);
        assert.equal(await models.Attendance.countDocuments({ facultyId: 'F002', sessionId }), 0);
      }));

    test('11/14. marking again returns "Attendance Already Marked." and creates no duplicate', async (t) =>
      run(t, async () => {
        const { ticket } = await verifiedTicket('Dr. Asha Rao');
        const q = await currentQr(sessionId);
        const r = await mark(ticket, q.token);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.alreadyMarked, true);
        assert.equal(r.body.message, 'Attendance Already Marked.');
        assert.equal(await models.Attendance.countDocuments({ facultyId: 'F001', sessionId }), 1);
      }));

    test('12. several faculty can scan the same valid QR in the same window', async (t) =>
      run(t, async () => {
        const [a, b] = await Promise.all([verifiedTicket('Prof. Vikram Singh'), verifiedTicket('Dr. Asha Rao')]);
        const q = await currentQr(sessionId);
        const r1 = await mark(a.ticket, q.token);
        const r2 = await mark(b.ticket, q.token);
        assert.equal(r1.status, 201, JSON.stringify(r1.body));
        assert.equal(r2.status, 200); // Asha already marked above, token still accepted
        assert.equal(await models.Attendance.countDocuments({ sessionId }), 2);
      }));

    test('10. an expired QR is rejected', async (t) =>
      run(t, async () => {
        const { ticket } = await verifiedTicket('Prof. Vikram Singh');
        const old = Math.floor((Date.now() - 20000) / qr.WINDOW_MS) * qr.WINDOW_MS;
        const token = qr.buildToken(sessionId, old);
        await models.QRToken.create({
          tokenId: `old-${old}`, sessionId, windowStart: old, tokenHash: require('../src/utils/crypto').sha256Hex(token),
          validFrom: new Date(old), expiresAt: new Date(old + qr.WINDOW_MS), status: 'active',
        });
        const r = await mark(ticket, token);
        assert.equal(r.status, 400);
        assert.equal(r.body.error.code, 'QR_EXPIRED');
      }));

    test('a forged / made-up QR is rejected', async (t) =>
      run(t, async () => {
        const { ticket } = await verifiedTicket('Prof. Vikram Singh');
        const forged = `v1.${sessionId}.${Date.now().toString(36)}.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB`;
        const r = await mark(ticket, forged);
        assert.equal(r.status, 400);
        assert.equal(r.body.error.code, 'QR_INVALID');
        assert.equal((await api().post('/api/qr/verify').send({ qrToken: 'hello world this is not a qr token' })).status, 400);
      }));

    test('QR from another classroom is rejected when the app asserts its classroom', async (t) =>
      run(t, async () => {
        const q = await currentQr(sessionId);
        const r = await api().post('/api/qr/verify').send({ qrToken: q.token, classroomId: 'R999' });
        assert.equal(r.status, 400);
        assert.equal(r.body.error.code, 'QR_WRONG_CLASSROOM');
        const ok = await api().post('/api/qr/verify').send({ qrToken: q.token, classroomId: 'r101' });
        assert.equal(ok.status, 200);
        assert.equal(ok.body.classroomId, 'R101');
      }));

    test('a verification ticket is single use across sessions', async (t) =>
      run(t, async () => {
        const second = await newSession('R102');
        const { ticket } = await verifiedTicket('Prof. Vikram Singh'); // F002 already present in R101
        const qB = await currentQr(second);
        const ok = await mark(ticket, qB.token);
        assert.equal(ok.status, 201, JSON.stringify(ok.body));
        const q101 = await currentQr(sessionId);
        const reuse = await mark(ticket, q101.token);
        // F002 is already present in R101, so that is reported without spending anything;
        // a third, fresh session proves the ticket itself is spent.
        assert.equal(reuse.status, 200);
        const third = await newSession('R103');
        const reuse2 = await mark(ticket, (await currentQr(third)).token);
        assert.equal(reuse2.status, 409);
        assert.equal(reuse2.body.error.code, 'LIVENESS_TICKET_USED');
      }));

    test('13. the same faculty on two phones at once produces exactly one record', async (t) =>
      run(t, async () => {
        const fresh = await newSession('R201');
        const [p1, p2] = await Promise.all([verifiedTicket('Dr. Asha Rao', 1), verifiedTicket('Dr. Asha Rao', 2)]);
        assert.ok(p1.ticket && p2.ticket, 'both phones can verify (not bound to one device)');
        const q = await currentQr(fresh);
        const [r1, r2] = await Promise.all([mark(p1.ticket, q.token, 1), mark(p2.ticket, q.token, 2)]);
        assert.deepEqual([r1.status, r2.status].sort(), [200, 201], JSON.stringify([r1.body, r2.body]));
        assert.equal(await models.Attendance.countDocuments({ facultyId: 'F001', sessionId: fresh }), 1);
      }));

    test('the database itself enforces one record per faculty per session', async (t) =>
      run(t, async () => {
        const idx = await models.Attendance.collection.indexes();
        const unique = idx.find((i) => i.unique && i.key.facultyId === 1 && i.key.sessionId === 1);
        assert.ok(unique, 'unique compound index facultyId+sessionId must exist');
        await assert.rejects(
          () => models.Attendance.create({
            facultyId: 'F001', facultyName: 'x', department: 'CSE', classroomId: 'R101', sessionId,
            attendanceDate: '2026-01-01', checkInTime: new Date(), faceVerified: true, livenessVerified: true, qrVerified: true,
          }),
          (e) => e.code === 11000
        );
      }));

    test('15. after the session ends, QR is revoked and attendance is rejected', async (t) =>
      run(t, async () => {
        const sid = await newSession('R301');
        const { ticket } = await verifiedTicket('Prof. Vikram Singh');
        const q = await currentQr(sid);
        const end = await api().post('/api/sessions/end').set(auth()).send({ sessionId: sid });
        assert.equal(end.status, 200);
        assert.equal(end.body.session.sessionStatus, 'ended');

        const r = await mark(ticket, q.token);
        assert.equal(r.status, 409, JSON.stringify(r.body));
        assert.equal(r.body.error.code, 'SESSION_ENDED');
        assert.equal(await models.QRToken.countDocuments({ sessionId: sid, status: 'active' }), 0);
        const gone = await api().get('/api/qr/current').query({ sessionId: sid }).set(auth());
        assert.equal(gone.status, 409);
      }));

    test('a session whose time has passed is rejected and swept', async (t) =>
      run(t, async () => {
        const sid = await newSession('R302');
        const { ticket } = await verifiedTicket('Prof. Vikram Singh');
        const q = await currentQr(sid);
        await models.QRSession.updateOne({ sessionId: sid }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
        const r = await mark(ticket, q.token);
        assert.equal(r.status, 409);
        assert.equal(r.body.error.code, 'SESSION_NOT_ACTIVE');
        const s = await sweep();
        assert.ok(s.endedSessions >= 1);
        assert.equal((await models.QRSession.findOne({ sessionId: sid })).sessionStatus, 'ended');
      }));

    test('a classroom cannot run two active sessions at once', async (t) =>
      run(t, async () => {
        const c = await api().post('/api/sessions/create').set(auth()).send({
          department: 'CSE', classroomId: 'R101', startTime: new Date().toISOString(), endTime: new Date(Date.now() + 3600000).toISOString(),
        });
        const s = await api().post('/api/sessions/start').set(auth()).send({ sessionId: c.body.session.sessionId });
        assert.equal(s.status, 409);
        assert.equal(s.body.error.code, 'CLASSROOM_BUSY');
      }));

    test('history: faculty sees only their own records; admin sees any', async (t) =>
      run(t, async () => {
        const { idRes } = await verifiedTicket('Dr. Asha Rao');
        const own = await api().get('/api/attendance/history/F001').set({ 'X-Identity-Ticket': idRes.body.identityTicket });
        assert.equal(own.status, 200);
        assert.ok(own.body.count >= 2);
        const other = await api().get('/api/attendance/history/F002').set({ 'X-Identity-Ticket': idRes.body.identityTicket });
        assert.equal(other.status, 403);
        assert.equal((await api().get('/api/attendance/history/F001')).status, 401);
        assert.equal((await api().get('/api/attendance/history/F002').set(auth())).status, 200);
        const sess = await api().get(`/api/attendance/session/${sessionId}`).set(auth());
        assert.equal(sess.status, 200);
        assert.equal(sess.body.count, 2);
        const adm = await api().get('/api/admin/attendance').query({ facultyId: 'F001' }).set(auth());
        assert.equal(adm.status, 200);
        assert.ok(adm.body.total >= 2);
      }));
  });

  describe('check-out (out time)', () => {
    let inSession; let outSession;
    before(async () => {
      if (!dbUp) return;
      await createApproved('F006', 'Dr. Checkout Tester');
      inSession = await newSession('C101');
      const c = await api().post('/api/sessions/create').set(auth()).send({
        department: 'CSE', classroomId: 'C102', sessionType: 'checkout',
        startTime: new Date().toISOString(), endTime: new Date(Date.now() + 3600000).toISOString(),
      });
      assert.equal(c.status, 201, JSON.stringify(c.body));
      assert.equal(c.body.session.sessionType, 'checkout');
      outSession = c.body.session.sessionId;
      await api().post('/api/sessions/start').set(auth()).send({ sessionId: outSession });
    });
    const out = (ticket, qrToken, deviceNo = 1) =>
      api().post('/api/attendance/mark').send({ livenessTicket: ticket, qrToken, deviceId: dev(deviceNo), action: 'checkout' });

    test('check-out without a check-in today is refused (NO_CHECKIN) and does not spend the ticket', async (t) =>
      run(t, async () => {
        const { ticket } = await verifiedTicket('Dr. Checkout Tester');
        const r = await out(ticket, (await currentQr(outSession)).token);
        assert.equal(r.status, 409, JSON.stringify(r.body));
        assert.equal(r.body.error.code, 'NO_CHECKIN');
        const ci = await mark(ticket, (await currentQr(inSession)).token);
        assert.equal(ci.status, 201, 'ticket was still usable');
      }));

    test('a check-in QR cannot be used for check-out, and vice versa', async (t) =>
      run(t, async () => {
        const { ticket } = await verifiedTicket('Dr. Checkout Tester');
        const wrong = await out(ticket, (await currentQr(inSession)).token);
        assert.equal(wrong.status, 400);
        assert.equal(wrong.body.error.code, 'QR_WRONG_SESSION_TYPE');
        const wrong2 = await mark(ticket, (await currentQr(outSession)).token);
        assert.equal(wrong2.status, 400);
        assert.equal(wrong2.body.error.code, 'QR_WRONG_SESSION_TYPE');
      }));

    test('check-out after check-in records the out time on the same record', async (t) =>
      run(t, async () => {
        const { ticket } = await verifiedTicket('Dr. Checkout Tester');
        const r = await out(ticket, (await currentQr(outSession)).token);
        assert.equal(r.status, 201, JSON.stringify(r.body));
        assert.equal(r.body.message, 'Check-out Successfully Marked!');
        assert.ok(r.body.attendance.checkOutTime);
        assert.equal(r.body.attendance.checkOutClassroomId, 'C102');
        assert.ok(r.body.attendance.workMinutes >= 0);
        assert.equal(await models.Attendance.countDocuments({ facultyId: 'F006' }), 1);
        const row = await models.Attendance.findOne({ facultyId: 'F006' });
        assert.equal(row.checkOutSessionId, outSession);
      }));

    test('checking out again returns "Check-out Already Marked." and keeps the first time', async (t) =>
      run(t, async () => {
        const first = await models.Attendance.findOne({ facultyId: 'F006' });
        const { ticket } = await verifiedTicket('Dr. Checkout Tester');
        const r = await out(ticket, (await currentQr(outSession)).token);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.alreadyMarked, true);
        assert.equal(r.body.message, 'Check-out Already Marked.');
        const row = await models.Attendance.findOne({ facultyId: 'F006' });
        assert.equal(row.checkOutTime.getTime(), first.checkOutTime.getTime());
      }));

    test('history includes the check-out time', async (t) =>
      run(t, async () => {
        const h2 = await api().get('/api/attendance/history/F006').set(auth());
        assert.equal(h2.status, 200);
        assert.ok(h2.body.attendance[0].checkOutTime);
      }));

    test('two phones checking out at once record exactly one check-out', async (t) =>
      run(t, async () => {
        await createApproved('F007', 'Dr. Race Tester');
        const s1 = await newSession('C201');
        const a = await verifiedTicket('Dr. Race Tester');
        assert.equal((await mark(a.ticket, (await currentQr(s1)).token)).status, 201);
        const c = await api().post('/api/sessions/create').set(auth()).send({
          department: 'CSE', classroomId: 'C202', sessionType: 'checkout',
          startTime: new Date().toISOString(), endTime: new Date(Date.now() + 3600000).toISOString(),
        });
        const s2 = c.body.session.sessionId;
        await api().post('/api/sessions/start').set(auth()).send({ sessionId: s2 });
        const [p1, p2] = await Promise.all([verifiedTicket('Dr. Race Tester', 1), verifiedTicket('Dr. Race Tester', 2)]);
        const q = await currentQr(s2);
        const [r1, r2] = await Promise.all([out(p1.ticket, q.token, 1), out(p2.ticket, q.token, 2)]);
        assert.deepEqual([r1.status, r2.status].sort(), [200, 201], JSON.stringify([r1.body, r2.body]));
        assert.equal(await models.Attendance.countDocuments({ facultyId: 'F007', checkOutTime: { $ne: null } }), 1);
      }));
  });

  describe('privacy and audit', () => {
    test('audit log records successes and failures with device information', async (t) =>
      run(t, async () => {
        const ev = await api().get('/api/admin/audit').query({ limit: 500 }).set(auth());
        assert.equal(ev.status, 200);
        const names = new Set(ev.body.events.map((e) => `${e.event}:${e.outcome}`));
        for (const k of ['attendance.mark:success', 'face.identify:failure', 'liveness.verify:failure', 'attendance.duplicate:failure']) {
          assert.ok(names.has(k), `missing audit event ${k}`);
        }
        assert.ok(ev.body.events.some((e) => e.deviceId));
        assert.equal((await api().get('/api/admin/audit').set(auth(otherAdminToken))).status, 403, 'audit is super-admin only');
      }));

    test('stored templates are encrypted at rest', async (t) =>
      run(t, async () => {
        const raw = await models.Faculty.collection.findOne({ facultyId: 'F001' });
        const text = JSON.stringify(raw.faceEmbedding);
        assert.ok(raw.faceEmbedding.iv && raw.faceEmbedding.tag && raw.faceEmbedding.ct);
        assert.doesNotMatch(text, /"embedding"|"pose"/);
      }));

    test('consent withdrawal deletes the template; the person can no longer be identified', async (t) =>
      run(t, async () => {
        await createApproved('F003', 'Dr. Meera Nair');
        const idRes = await api().post('/api/face/identify').send({ embedding: h.capture('Dr. Meera Nair', 0.3), deviceId: dev(1) });
        assert.equal(idRes.status, 200);
        const del = await api().post('/api/face/delete').send({ identityTicket: idRes.body.identityTicket });
        assert.equal(del.status, 200);
        const raw = await models.Faculty.collection.findOne({ facultyId: 'F003' });
        assert.equal(raw.faceEmbedding, null);
        assert.equal(raw.registrationStatus, 'withdrawn');
        const again = await api().post('/api/face/identify').send({ embedding: h.capture('Dr. Meera Nair', 0.3), deviceId: dev(1) });
        assert.equal(again.status, 404);
      }));

    test('admin can reject (wipes template) and delete biometrics', async (t) =>
      run(t, async () => {
        await registerAndEnroll('F004', 'Dr. Ravi Kumar');
        const rej = await api().patch('/api/admin/faculty/F004/reject').set(auth()).send({ reason: 'Identity could not be verified' });
        assert.equal(rej.status, 200);
        assert.equal((await models.Faculty.collection.findOne({ facultyId: 'F004' })).faceEmbedding, null);
        const del = await api().delete('/api/admin/faculty/F002/biometrics').set(auth());
        assert.equal(del.status, 200);
      }));

    test('retention sweep removes abandoned registrations', async (t) =>
      run(t, async () => {
        await models.Faculty.collection.insertOne({
          facultyId: 'F777', facultyName: 'Abandoned', department: 'CSE', registrationStatus: 'registered',
          createdAt: new Date(0), updatedAt: new Date(Date.now() - 30 * 86400000),
        });
        const s = await sweep();
        assert.ok(s.staleRegistrations >= 1);
        assert.equal(await models.Faculty.countDocuments({ facultyId: 'F777' }), 0);
      }));
  });

  describe('service-level time checks', () => {
    test('a QR is rejected just after its window + grace, accepted just inside it', async (t) =>
      run(t, async () => {
        const sid = await newSession('R401');
        const q = await currentQr(sid);
        const winStart = new Date(q.validFrom).getTime();
        await createApproved('F005', 'Dr. Latency Test');
        const { ticket } = await verifiedTicket('Dr. Latency Test');
        await assert.rejects(
          () => attendanceService.markAttendance({ livenessTicket: ticket, qrToken: q.token, deviceId: dev(1), ip: '1.1.1.1', now: winStart + qr.WINDOW_MS + 2500 }),
          (e) => e.code === 'QR_EXPIRED'
        );
        const ok = await attendanceService.markAttendance({ livenessTicket: ticket, qrToken: q.token, deviceId: dev(1), ip: '1.1.1.1', now: winStart + qr.WINDOW_MS + 1500 });
        assert.equal(ok.alreadyMarked, false);
      }));
  });
});
