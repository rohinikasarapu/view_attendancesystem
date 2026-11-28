'use strict';

const env = require('../config/env');
const AppError = require('./AppError');

function l2normalize(v) {
  let sum = 0;
  for (let i = 0; i < v.length; i += 1) sum += v[i] * v[i];
  const norm = Math.sqrt(sum);
  if (!(norm > 1e-6)) throw AppError.badRequest('INVALID_EMBEDDING', 'Face embedding has zero magnitude.');
  return v.map((x) => x / norm);
}

/** Validates dimension and finiteness, returns an L2-normalised copy. */
function prepareEmbedding(raw, expectedDim = env.FACE_EMBEDDING_DIM) {
  if (!Array.isArray(raw) || raw.length !== expectedDim) {
    throw AppError.badRequest('INVALID_EMBEDDING', `Face embedding must contain ${expectedDim} numbers.`);
  }
  for (let i = 0; i < raw.length; i += 1) {
    if (typeof raw[i] !== 'number' || !Number.isFinite(raw[i])) {
      throw AppError.badRequest('INVALID_EMBEDDING', 'Face embedding contains invalid values.');
    }
  }
  return l2normalize(raw);
}

/** Cosine similarity of two L2-normalised vectors. */
function cosine(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i];
  return dot;
}

module.exports = { l2normalize, prepareEmbedding, cosine };
