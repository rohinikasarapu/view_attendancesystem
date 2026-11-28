'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/smart_attendance_test';
process.env.JWT_SECRET = 'a'.repeat(40);
process.env.QR_SIGNING_SECRET = 'b'.repeat(40);
process.env.BIOMETRIC_ENC_KEY = 'c'.repeat(64);
process.env.RATE_LIMIT_MAX = '1000';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../src/app');

describe('Phase 1: backend foundation', () => {
  test('GET /api/health responds with JSON and a request id', async () => {
    const res = await request(app).get('/api/health');
    // 503 when no database is connected, 200 when connected; both are valid shapes.
    assert.ok([200, 503].includes(res.status));
    assert.equal(res.body.service, 'smart-faculty-attendance-backend');
    assert.ok(res.headers['x-request-id']);
    assert.ok(['connected', 'disconnected'].includes(res.body.database));
  });

  test('unknown route returns 404 with structured error', async () => {
    const res = await request(app).get('/api/does-not-exist');
    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'ROUTE_NOT_FOUND');
  });

  test('malformed JSON returns 400 INVALID_JSON', async () => {
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{bad json');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_JSON');
  });

  test('security headers are set and x-powered-by is hidden', async () => {
    const res = await request(app).get('/api/health');
    assert.equal(res.headers['x-powered-by'], undefined);
    assert.ok(res.headers['x-content-type-options']);
  });
});
