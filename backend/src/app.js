'use strict';

const crypto = require('crypto');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');

const env = require('./config/env');
const logger = require('./utils/logger');
const { dbState } = require('./config/db');
const { globalLimiter } = require('./middleware/rateLimiter');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

const app = express();

// Required when running behind a TLS-terminating proxy (Render, Railway, Nginx,
// etc.) so req.ip and rate limiting use the real client address.
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Request ID for log correlation / audit trail.
app.use((req, res, next) => {
  req.id = req.headers['x-request-id'] || crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
});

app.use(helmet());

// Native mobile apps send no Origin header, so they are unaffected by CORS.
// CORS only matters for browser-based tooling (e.g. a future admin dashboard).
app.use(
  cors({
    origin: env.corsOrigins.length ? env.corsOrigins : false,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  })
);

if (!env.isTest) {
  app.use(
    morgan(env.isProduction ? 'combined' : 'dev', {
      stream: { write: (msg) => logger.info(msg.trim()) },
    })
  );
}

// Face embeddings / frames are small JSON; keep a tight body limit.
app.use(express.json({ limit: '256kb' }));

// Reject plain HTTP in production (HTTPS is mandatory for biometric traffic).
if (env.isProduction) {
  app.use((req, res, next) => {
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') return next();
    return res.status(426).json({
      success: false,
      error: { code: 'HTTPS_REQUIRED', message: 'HTTPS is required.' },
    });
  });
}

// Web report for office staff: sign in as an administrator, filter, download Excel. Static files only; all
// data comes from the authenticated /api/admin/attendance endpoints. (Served under helmet's strict CSP,
// so the page uses no inline scripts.)
app.use(
  '/reports',
  express.static(path.join(__dirname, '..', 'public', 'reports'), {
    index: 'index.html',
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-store'),
  })
);

app.use(
  '/display',
  express.static(path.join(__dirname, '..', 'public', 'display'), {
    index: 'index.html',
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-store'),
  })
);

app.use('/api', globalLimiter);

app.get('/api/health', (req, res) => {
  const connected = dbState() === 1;
  res.status(connected ? 200 : 503).json({
    success: connected,
    service: 'smart-faculty-attendance-backend',
    status: connected ? 'ok' : 'degraded',
    database: connected ? 'connected' : 'disconnected',
    serverTime: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
  });
});

app.use('/api/faculty', require('./routes/faculty'));
app.use('/api/face', require('./routes/face'));
app.use('/api/liveness', require('./routes/liveness'));
app.use('/api/sessions', require('./routes/sessions'));
app.use('/api/qr', require('./routes/qr'));
app.use('/api/attendance', require('./routes/attendance'));
app.use('/api/admin', require('./routes/admin'));

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
