'use strict';

require('dotenv').config();
const { z } = require('zod');

const hex = (bytes) =>
  z.string().regex(new RegExp(`^[0-9a-fA-F]{${bytes * 2}}$`), `must be ${bytes * 2} hex characters`);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  QR_SIGNING_SECRET: z.string().min(32, 'QR_SIGNING_SECRET must be at least 32 characters'),
  BIOMETRIC_ENC_KEY: hex(32),
  QR_TOKEN_TTL_SECONDS: z.coerce.number().int().min(1).max(60).default(5),
  CORS_ORIGINS: z.string().default(''),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),

  // QR: extra seconds accepted after a token's window ends, to absorb network latency
  QR_GRACE_SECONDS: z.coerce.number().min(0).max(10).default(2),

  // Face recognition (cosine similarity on L2-normalised embeddings).
  // These MUST be calibrated on your own faculty data; see README "Calibration".
  FACE_EMBEDDING_DIM: z.coerce.number().int().min(64).max(1024).default(192),
  FACE_MATCH_THRESHOLD: z.coerce.number().min(0).max(1).default(0.6),
  FACE_MATCH_MARGIN: z.coerce.number().min(0).max(1).default(0.05),
  ENROLL_MIN_POSE_SIMILARITY: z.coerce.number().min(0).max(1).default(0.4),

  // Liveness / anti-spoofing
  LIVENESS_CHALLENGE_TTL_SECONDS: z.coerce.number().int().min(10).max(120).default(30),
  TICKET_TTL_SECONDS: z.coerce.number().int().min(15).max(600).default(120),
  ANTI_SPOOF_REQUIRED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  ANTI_SPOOF_MIN_SCORE: z.coerce.number().min(0).max(1).default(0.6),

  // Registration / admin
  ENROLL_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(7200).default(1800),
  REQUIRE_REGISTRATION_CODE: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  ADMIN_JWT_EXPIRES_IN: z.string().default('8h'),
  BIOMETRIC_CONSENT_VERSION: z.string().default('v1'),

  // Data retention
  STALE_REGISTRATION_DAYS: z.coerce.number().int().min(1).default(7),
  REJECTED_BIOMETRIC_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),
  AUDIT_RETENTION_DAYS: z.coerce.number().int().min(30).default(400),
  RETENTION_SWEEP_MINUTES: z.coerce.number().int().min(1).default(60),

  TIMEZONE: z.string().default('Asia/Kolkata'),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // eslint-disable-next-line no-console
  console.error(`Invalid environment configuration:\n${issues}`);
  process.exit(1);
}

const env = parsed.data;

if (env.JWT_SECRET === env.QR_SIGNING_SECRET) {
  // eslint-disable-next-line no-console
  console.error('JWT_SECRET and QR_SIGNING_SECRET must be different values.');
  process.exit(1);
}

const corsOrigins = env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
if (env.NODE_ENV === 'production' && corsOrigins.includes('*')) {
  // eslint-disable-next-line no-console
  console.error('CORS_ORIGINS must not contain "*" in production.');
  process.exit(1);
}

module.exports = Object.freeze({
  ...env,
  isProduction: env.NODE_ENV === 'production',
  isTest: env.NODE_ENV === 'test',
  corsOrigins,
});
