'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/unused';
process.env.JWT_SECRET = 'a'.repeat(40);
process.env.QR_SIGNING_SECRET = 'b'.repeat(40);
process.env.BIOMETRIC_ENC_KEY = 'c'.repeat(64);

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { encryptJson, decryptJson } = require('../src/utils/crypto');
const { signTicket, verifyTicket } = require('../src/utils/tickets');
const { prepareEmbedding, cosine } = require('../src/utils/faceMath');
const { evaluateTrace, pickSequence } = require('../src/utils/livenessTrace');
const qr = require('../src/services/qrService');
const h = require('./helpers');

const opts = { ttlMs: 30000, antiSpoofRequired: true, antiSpoofMinScore: 0.6 };

describe('biometric encryption', () => {
  test('round-trips and binds ciphertext to the owner', () => {
    const blob = encryptJson({ poses: [1, 2, 3] }, 'F001');
    assert.deepEqual(decryptJson(blob, 'F001'), { poses: [1, 2, 3] });
    assert.throws(() => decryptJson(blob, 'F002'), 'template copied to another faculty must not decrypt');
  });
  test('tampered ciphertext is rejected', () => {
    const blob = encryptJson({ a: 1 }, 'F001');
    const bytes = Buffer.from(blob.ct, 'base64');
    bytes[0] ^= 1;
    assert.throws(() => decryptJson({ ...blob, ct: bytes.toString('base64') }, 'F001'));
  });
});

describe('signed tickets', () => {
  test('valid ticket verifies; wrong type, tampering and expiry are rejected', () => {
    const t = signTicket({ typ: 'identity', fid: 'F001' }, 60);
    assert.equal(verifyTicket(t, 'identity').fid, 'F001');
    assert.throws(() => verifyTicket(t, 'liveness'), /Wrong ticket type/);
    const [body, sig] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ typ: 'identity', fid: 'F999', exp: 9999999999 })).toString('base64url');
    assert.throws(() => verifyTicket(`${forged}.${sig}`, 'identity'), /Invalid/);
    assert.throws(() => verifyTicket(t, 'identity', Date.now() + 61_000), /expired/i);
    assert.ok(body);
  });
});

describe('face math', () => {
  test('same person scores high, different people score near zero', () => {
    const a1 = prepareEmbedding(h.capture('alice', 0.3, 1));
    const a2 = prepareEmbedding(h.capture('alice', 0.3, 2));
    const b = prepareEmbedding(h.capture('bob', 0.3, 3));
    assert.ok(cosine(a1, a2) > 0.85, `same person ${cosine(a1, a2)}`);
    assert.ok(Math.abs(cosine(a1, b)) < 0.3, `different people ${cosine(a1, b)}`);
  });
  test('rejects wrong dimension, NaN and zero vectors', () => {
    assert.throws(() => prepareEmbedding([1, 2, 3]));
    assert.throws(() => prepareEmbedding(Array(192).fill(NaN)));
    assert.throws(() => prepareEmbedding(Array(192).fill(0)));
  });
});

describe('QR tokens', () => {
  const sid = '11111111-2222-3333-4444-555555555555';
  const W = qr.WINDOW_MS;
  test('are deterministic per window, differ between windows, and parse back', () => {
    const t1 = qr.buildToken(sid, 10 * W);
    assert.equal(t1, qr.buildToken(sid, 10 * W));
    assert.notEqual(t1, qr.buildToken(sid, 11 * W));
    const p = qr.parseToken(t1);
    assert.equal(p.sessionId, sid);
    assert.equal(p.windowStart, 10 * W);
  });
  test('contain no faculty information', () => {
    assert.doesNotMatch(qr.buildToken(sid, 10 * W), /F\d{3}|faculty/i);
  });
  test('malformed tokens do not parse', () => {
    for (const bad of ['', 'abc', 'v1.x.y.z.w', null, 'v2.' + sid + '.a.b.c']) assert.equal(qr.parseToken(bad), null);
  });
  test('a forged signature is rejected', async () => {
    const good = qr.buildToken(sid, Date.now() - (Date.now() % W));
    const forged = good.slice(0, -2) + (good.endsWith('AA') ? 'BB' : 'AA');
    await assert.rejects(() => qr.verifyToken(forged), (e) => e.code === 'QR_INVALID');
  });
});

describe('liveness trace evaluation', () => {
  test('accepts a trace that follows the random sequence', () => {
    const seq = ['turn_left', 'blink', 'look_up'];
    assert.equal(evaluateTrace(h.genTrace(seq), seq, opts).ok, true);
  });
  test('every action type is recognised', () => {
    for (const a of ['blink', 'turn_left', 'turn_right', 'look_up', 'look_down']) {
      const seq = [a, 'blink', a === 'turn_left' ? 'look_up' : 'turn_left'];
      assert.equal(evaluateTrace(h.genTrace(seq), seq, opts).ok, true, a);
    }
  });
  test('rejects a trace recorded for a DIFFERENT sequence (video replay)', () => {
    const recorded = h.genTrace(['turn_left', 'blink', 'look_up']);
    const r = evaluateTrace(recorded, ['blink', 'turn_right', 'look_down'], opts);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'LIVENESS_FAILED');
  });
  test('rejects steps performed in the wrong order', () => {
    const r = evaluateTrace(h.genTrace(['blink', 'turn_left', 'look_up']), ['turn_left', 'blink', 'look_up'], opts);
    assert.equal(r.ok, false);
  });
  test('rejects a still photo/screen: no movement and low live score', () => {
    const r = evaluateTrace(h.genStaticSpoofTrace(), ['blink', 'turn_left', 'look_up'], opts);
    assert.equal(r.ok, false);
  });
  test('blinking alone is not enough when the sequence also needs head movement', () => {
    const blinksOnly = h.genTrace(['blink', 'blink', 'blink']);
    assert.equal(evaluateTrace(blinksOnly, ['turn_left', 'blink', 'look_up'], opts).ok, false);
  });
  test('rejects a good movement trace with a low anti-spoof score', () => {
    const seq = ['turn_left', 'blink', 'look_up'];
    const r = evaluateTrace(h.genTrace(seq, { spoof: 0.2 }), seq, opts);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'SPOOF_SUSPECTED');
  });
  test('rejects missing anti-spoof scores when required', () => {
    const seq = ['turn_left', 'blink', 'look_up'];
    const frames = h.genTrace(seq).map(({ spoof, ...rest }) => rest);
    assert.equal(evaluateTrace(frames, seq, opts).ok, false);
  });
  test('rejects implausibly fast, gapped and malformed traces', () => {
    const seq = ['turn_left', 'blink', 'look_up'];
    const frames = h.genTrace(seq);
    assert.equal(evaluateTrace(frames.map((f) => ({ ...f, t: f.t / 10 })), seq, opts).ok, false, 'too fast');
    const gapped = frames.map((f, i) => (i > 10 ? { ...f, t: f.t + 2000 } : f));
    assert.equal(evaluateTrace(gapped, seq, opts).ok, false, 'gap');
    assert.equal(evaluateTrace(frames.slice(0, 5), seq, opts).ok, false, 'too few');
    assert.equal(evaluateTrace([{ t: 1 }], seq, opts).ok, false, 'malformed');
  });
  test('challenge sequences are 3 distinct actions and vary', () => {
    const seen = new Set();
    for (let i = 0; i < 40; i += 1) {
      const s = pickSequence(Math.random, 3);
      assert.equal(new Set(s).size, 3);
      seen.add(s.join());
    }
    assert.ok(seen.size > 5);
  });
});
