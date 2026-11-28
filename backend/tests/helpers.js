'use strict';

/** Shared test fixtures: deterministic synthetic "faces" and simulated liveness traces. */

const DIM = 192;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand) {
  const u = Math.max(rand(), 1e-12);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function normalize(v) {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return v.map((x) => x / n);
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A person's "true" face vector. Different names give near-orthogonal vectors. */
function personBase(name) {
  const rand = mulberry32(hashStr(name));
  return normalize(Array.from({ length: DIM }, () => gaussian(rand)));
}

/** One capture of that person: base + noise of the given magnitude (same person => high cosine). */
function capture(name, noise = 0.3, seed = Math.random() * 1e9) {
  const base = personBase(name);
  const rand = mulberry32(Math.floor(seed));
  const n = normalize(Array.from({ length: DIM }, () => gaussian(rand))).map((x) => x * noise);
  return normalize(base.map((x, i) => x + n[i]));
}

const POSE_ANGLES = {
  front: { yaw: 0, pitch: 0 },
  left: { yaw: 25, pitch: 0 },
  right: { yaw: -25, pitch: 0 },
  up: { yaw: 0, pitch: 16 },
  down: { yaw: 0, pitch: -16 },
};

function enrolmentPoses(name) {
  return Object.entries(POSE_ANGLES).map(([pose, a], i) => ({
    pose,
    yaw: a.yaw,
    pitch: a.pitch,
    embedding: capture(name, pose === 'front' ? 0.2 : 0.5, 100 + i),
  }));
}

/**
 * Simulates what the device would stream while a person performs the challenge:
 * ~10 fps, neutral pose between actions, natural jitter, a high live-face score.
 */
function genTrace(sequence, { spoof = 0.92, startT = 0, jitterSeed = 7 } = {}) {
  const rand = mulberry32(jitterSeed);
  const jit = (s = 1) => (rand() - 0.5) * s;
  const frames = [];
  let t = startT;
  const push = (yaw, pitch, eye) =>
    frames.push({
      t: (t += 100),
      yaw: yaw + jit(2),
      pitch: pitch + jit(2),
      lEye: Math.min(1, Math.max(0, eye + jit(0.1))),
      rEye: Math.min(1, Math.max(0, eye + jit(0.1))),
      spoof: Math.min(1, Math.max(0, spoof + jit(0.1))),
    });

  for (let i = 0; i < 4; i += 1) push(0, 0, 0.95); // neutral lead-in
  for (const action of sequence) {
    if (action === 'blink') {
      push(0, 0, 0.95); push(0, 0, 0.1); push(0, 0, 0.1); push(0, 0, 0.95); push(0, 0, 0.95);
    } else if (action === 'turn_left') {
      push(10, 0, 0.95); push(25, 0, 0.95); push(32, 0, 0.9); push(12, 0, 0.95); push(0, 0, 0.95);
    } else if (action === 'turn_right') {
      push(-10, 0, 0.95); push(-25, 0, 0.95); push(-32, 0, 0.9); push(-12, 0, 0.95); push(0, 0, 0.95);
    } else if (action === 'look_up') {
      push(0, 8, 0.95); push(0, 16, 0.95); push(0, 20, 0.95); push(0, 8, 0.95); push(0, 0, 0.95);
    } else if (action === 'look_down') {
      push(0, -8, 0.95); push(0, -16, 0.95); push(0, -20, 0.95); push(0, -8, 0.95); push(0, 0, 0.95);
    }
    push(0, 0, 0.95);
  }
  return frames;
}

/** A printed photo / screen: perfectly still, no eye changes, low live-face score. */
function genStaticSpoofTrace(n = 40) {
  return Array.from({ length: n }, (_, i) => ({ t: (i + 1) * 100, yaw: 0, pitch: 0, lEye: 0.9, rEye: 0.9, spoof: 0.15 }));
}

module.exports = { DIM, personBase, capture, enrolmentPoses, genTrace, genStaticSpoofTrace, POSE_ANGLES };
