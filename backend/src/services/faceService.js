'use strict';

const env = require('../config/env');
const Faculty = require('../models/Faculty');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const { encryptJson, decryptJson } = require('../utils/crypto');
const { cosine } = require('../utils/faceMath');

const POSES = ['front', 'left', 'right', 'up', 'down'];

// Pose requirements use the same angle convention as livenessTrace.js
// (yaw > 0 = person's own left, pitch > 0 = up).
const POSE_RULES = {
  front: (y, p) => Math.abs(y) < 12 && Math.abs(p) < 12,
  left: (y) => y >= 15,
  right: (y) => y <= -15,
  up: (y, p) => p >= 10,
  down: (y, p) => p <= -10,
};

function encryptTemplate(facultyId, poses) {
  return encryptJson({ poses }, facultyId);
}

function decryptTemplate(facultyDoc) {
  if (!facultyDoc.faceEmbedding) return null;
  try {
    return decryptJson(facultyDoc.faceEmbedding.toObject ? facultyDoc.faceEmbedding.toObject() : facultyDoc.faceEmbedding, facultyDoc.facultyId).poses;
  } catch (err) {
    logger.error('Biometric template failed to decrypt', { facultyId: facultyDoc.facultyId });
    return null;
  }
}

/** Best similarity of a probe against every enrolled pose of one template. */
function scorePoses(poses, probe) {
  let best = -1;
  for (const p of poses) best = Math.max(best, cosine(p.embedding, probe));
  return best;
}

async function loadApproved(facultyId) {
  const f = await Faculty.findOne({ facultyId, registrationStatus: 'approved' }).select('+faceEmbedding');
  return f;
}

/** Similarity of a probe to ONE approved faculty member's template. */
async function scoreAgainst(facultyId, probe) {
  const f = await loadApproved(facultyId);
  if (!f) throw new AppError(403, 'FACULTY_NOT_APPROVED', 'Faculty registration is not approved.');
  const poses = decryptTemplate(f);
  if (!poses) throw new AppError(500, 'TEMPLATE_UNREADABLE', 'Stored face template could not be read.');
  return scorePoses(poses, probe);
}

/**
 * 1:N identification against all approved faculty. Requires the best match to beat the
 * threshold AND to lead the runner-up by a margin, so look-alikes are rejected as ambiguous.
 */
async function identify(probe) {
  const candidates = await Faculty.find({ registrationStatus: 'approved' }).select('+faceEmbedding');
  const scored = [];
  for (const f of candidates) {
    const poses = decryptTemplate(f);
    if (poses) scored.push({ faculty: f, score: scorePoses(poses, probe) });
  }
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  const second = scored[1];
  if (!best || best.score < env.FACE_MATCH_THRESHOLD) return { matched: false, reason: 'NO_MATCH', bestScore: best ? best.score : null };
  if (second && best.score - second.score < env.FACE_MATCH_MARGIN) {
    return { matched: false, reason: 'AMBIGUOUS', bestScore: best.score };
  }
  return { matched: true, faculty: best.faculty, score: best.score };
}

/**
 * Check a candidate enrolment against ALL other faculty (any status holding a template)
 * so one person cannot hold two identities and a stranger cannot enrol over someone.
 */
async function findDuplicateFace(facultyId, poses) {
  const others = await Faculty.find({
    facultyId: { $ne: facultyId },
    registrationStatus: { $in: ['pending_approval', 'approved'] },
  }).select('+faceEmbedding facultyId');
  for (const o of others) {
    const theirs = decryptTemplate(o);
    if (!theirs) continue;
    for (const p of poses) {
      if (scorePoses(theirs, p.embedding) >= env.FACE_MATCH_THRESHOLD) return o.facultyId;
    }
  }
  return null;
}

/** Validate the five enrolment poses; returns normalised [{pose, embedding}]. */
function validatePoses(rawPoses, prepareEmbedding) {
  if (!Array.isArray(rawPoses) || rawPoses.length !== POSES.length) {
    throw AppError.badRequest('POSES_INCOMPLETE', 'All five face angles are required.');
  }
  const byPose = new Map();
  for (const p of rawPoses) {
    if (!POSES.includes(p.pose) || byPose.has(p.pose)) {
      throw AppError.badRequest('POSES_INCOMPLETE', 'Each of the five face angles must be supplied exactly once.');
    }
    if (!POSE_RULES[p.pose](p.yaw, p.pitch)) {
      throw AppError.badRequest('POSE_OUT_OF_RANGE', `The "${p.pose}" capture does not show the required head angle.`);
    }
    byPose.set(p.pose, { pose: p.pose, embedding: prepareEmbedding(p.embedding) });
  }
  const front = byPose.get('front');
  for (const pose of POSES) {
    if (pose === 'front') continue;
    if (cosine(front.embedding, byPose.get(pose).embedding) < env.ENROLL_MIN_POSE_SIMILARITY) {
      throw AppError.badRequest('POSES_INCONSISTENT', 'The captures do not appear to be the same person. Please retry.');
    }
  }
  return POSES.map((p) => byPose.get(p));
}

module.exports = {
  POSES,
  encryptTemplate,
  decryptTemplate,
  scoreAgainst,
  identify,
  findDuplicateFace,
  validatePoses,
};
