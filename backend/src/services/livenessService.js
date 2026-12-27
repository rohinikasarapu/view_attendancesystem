'use strict';

const crypto = require('crypto');
const env = require('../config/env');
const LivenessChallenge = require('../models/LivenessChallenge');
const AppError = require('../utils/AppError');
const { prepareEmbedding } = require('../utils/faceMath');
const { pickSequence, evaluateTrace } = require('../utils/livenessTrace');

const secureRandom = () => crypto.randomInt(0, 1_000_000_000) / 1_000_000_000;

async function issueChallenge({ purpose, facultyId, deviceId, ip }) {
  const now = new Date();
  const challenge = await LivenessChallenge.create({
    challengeId: crypto.randomUUID(),
    purpose,
    facultyId,
    sequence: pickSequence(secureRandom, purpose === 'enroll' ? env.LIVENESS_STEPS_ENROLL : env.LIVENESS_STEPS_ATTENDANCE),
    issuedAt: now,
    expiresAt: new Date(now.getTime() + env.LIVENESS_CHALLENGE_TTL_SECONDS * 1000),
    deviceId,
    ip,
  });
  return {
    challengeId: challenge.challengeId,
    sequence: challenge.sequence,
    expiresAt: challenge.expiresAt,
    ttlSeconds: env.LIVENESS_CHALLENGE_TTL_SECONDS,
  };
}

/**
 * Verify a liveness attempt.
 *
 * Every attempt consumes the challenge (issued -> failed) BEFORE it is evaluated, so a client
 * cannot probe one challenge repeatedly with different traces. On success the challenge is
 * moved to `finalStatus`.
 *
 * @param matchScore async (normalisedEmbedding) => cosine similarity to the expected identity
 */
async function verifyChallenge({ challengeId, facultyId, purpose, frames, embeddings, matchScore, finalStatus }) {
  const now = new Date();
  const claimed = await LivenessChallenge.findOneAndUpdate(
    { challengeId, facultyId, purpose, status: 'issued', expiresAt: { $gt: now } },
    { $set: { status: 'failed' } },
    { new: false }
  );
  if (!claimed) {
    throw new AppError(400, 'CHALLENGE_INVALID', 'Liveness challenge is invalid, expired or already used. Please try again.');
  }

  // A trace cannot cover more real time than has passed since the challenge was issued.
  const elapsedMs = now.getTime() - claimed.issuedAt.getTime();
  if (Array.isArray(frames) && frames.length > 1) {
    const span = frames[frames.length - 1].t - frames[0].t;
    if (span > elapsedMs + 1500) {
      throw new AppError(400, 'LIVENESS_TRACE_INVALID', 'Liveness trace is longer than the time elapsed.');
    }
  }

  const result = evaluateTrace(frames, claimed.sequence, {
    ttlMs: env.LIVENESS_CHALLENGE_TTL_SECONDS * 1000,
    antiSpoofRequired: env.ANTI_SPOOF_REQUIRED,
    antiSpoofMinScore: env.ANTI_SPOOF_MIN_SCORE,
  });
  if (!result.ok) {
    throw new AppError(result.code === 'SPOOF_SUSPECTED' ? 403 : 400, result.code, result.reason);
  }

  // Identity continuity: the same face must be present throughout the challenge.
  if (!Array.isArray(embeddings) || embeddings.length < 3) {
    throw AppError.badRequest('LIVENESS_TRACE_INVALID', 'At least three face samples are required during liveness.');
  }
  let minScore = 1;
  for (const raw of embeddings) {
    const score = await matchScore(prepareEmbedding(raw));
    minScore = Math.min(minScore, score);
    if (score < env.FACE_MATCH_THRESHOLD) {
      throw new AppError(403, 'FACE_MISMATCH_DURING_LIVENESS', 'The face changed during verification. Please try again.');
    }
  }

  await LivenessChallenge.updateOne({ challengeId, status: 'failed' }, { $set: { status: finalStatus } });
  return { antiSpoofMean: result.antiSpoofMean, continuityMin: minScore };
}

/** Atomically spend a verified challenge (verified -> consumed). Returns false if already spent. */
async function consumeVerified(challengeId, facultyId) {
  const r = await LivenessChallenge.findOneAndUpdate(
    { challengeId, facultyId, purpose: 'attendance', status: 'verified' },
    { $set: { status: 'consumed' } }
  );
  return Boolean(r);
}

module.exports = { issueChallenge, verifyChallenge, consumeVerified };
