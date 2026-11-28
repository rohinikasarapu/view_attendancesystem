'use strict';

/**
 * Server-side evaluation of a liveness trace.
 *
 * The device streams per-frame signals from ML Kit (head angles, eye-open
 * probabilities, an on-device anti-spoof score). The backend does NOT take the
 * device's word that "the challenge passed": it replays the trace against the
 * randomly chosen challenge sequence that only the server knew, and checks
 * timing plausibility.
 *
 * Angle convention (the apps normalise to this before sending):
 *   yaw   > 0  : person turned to THEIR OWN left,  < 0 : to their right
 *   pitch > 0  : looking up,                       < 0 : looking down
 *   eyes       : probability 0..1 that each eye is open
 *
 * Limits: a trace is client-supplied data. This makes replays of an old trace
 * and pre-recorded video (which cannot follow a random sequence) fail, but a
 * determined attacker who controls the device can fabricate a trace. Pair with
 * a server-side or hardware-backed anti-spoof model for higher assurance.
 */

const ACTIONS = ['blink', 'turn_left', 'turn_right', 'look_up', 'look_down'];

const T = {
  YAW: 20,
  PITCH: 12,
  NEUTRAL_YAW: 12,
  NEUTRAL_PITCH: 10,
  EYE_OPEN: 0.6,
  EYE_CLOSED: 0.35,
  MAX_BLINK_CLOSED_MS: 1000,
  MIN_FRAMES: 12,
  MAX_FRAMES: 900,
  MAX_GAP_MS: 700,
  MIN_MS_PER_STEP: 350,
};

function pickSequence(rand, steps = 3) {
  // Fisher-Yates over actions using the supplied random source, take first `steps`.
  const pool = [...ACTIONS];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, steps);
}

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

function validateFrames(frames, ttlMs) {
  if (!Array.isArray(frames)) return 'Trace is missing.';
  if (frames.length < T.MIN_FRAMES) return 'Too few frames in liveness trace.';
  if (frames.length > T.MAX_FRAMES) return 'Too many frames in liveness trace.';
  let prev = -Infinity;
  const distinct = new Set();
  for (const f of frames) {
    if (!f || !isNum(f.t) || !isNum(f.yaw) || !isNum(f.pitch) || !isNum(f.lEye) || !isNum(f.rEye)) {
      return 'Malformed frame in liveness trace.';
    }
    if (f.lEye < 0 || f.lEye > 1 || f.rEye < 0 || f.rEye > 1) return 'Eye probability out of range.';
    if (Math.abs(f.yaw) > 120 || Math.abs(f.pitch) > 120) return 'Head angle out of range.';
    if (f.t <= prev) return 'Frame timestamps must increase.';
    if (prev !== -Infinity && f.t - prev > T.MAX_GAP_MS) return 'Gap in liveness trace is too large.';
    prev = f.t;
    distinct.add(`${f.yaw.toFixed(1)}|${f.pitch.toFixed(1)}|${f.lEye.toFixed(2)}|${f.rEye.toFixed(2)}`);
  }
  if (distinct.size < 6) return 'Liveness trace shows no natural variation.';
  const duration = frames[frames.length - 1].t - frames[0].t;
  if (duration > ttlMs) return 'Liveness trace is longer than the challenge window.';
  return null;
}

/** Walk the frames and check each challenge step is completed in order. */
function evaluateSequence(frames, sequence) {
  let step = 0;
  let armed = false; // need a neutral pose before each step starts
  let blinkPhase = 0; // 0: wait open, 1: saw open, 2: saw closed
  let closedAt = 0;
  const done = [];

  for (const f of frames) {
    if (step >= sequence.length) break;
    const bothOpen = f.lEye >= T.EYE_OPEN && f.rEye >= T.EYE_OPEN;
    const bothClosed = f.lEye <= T.EYE_CLOSED && f.rEye <= T.EYE_CLOSED;
    const neutral = Math.abs(f.yaw) < T.NEUTRAL_YAW && Math.abs(f.pitch) < T.NEUTRAL_PITCH && bothOpen;

    if (!armed) {
      if (neutral) {
        armed = true;
        blinkPhase = 1;
      }
      // eslint-disable-next-line no-continue
      continue;
    }

    const action = sequence[step];
    let completed = false;
    if (action === 'blink') {
      if (blinkPhase <= 1 && bothClosed) {
        blinkPhase = 2;
        closedAt = f.t;
      } else if (blinkPhase === 2 && bothOpen) {
        completed = f.t - closedAt <= T.MAX_BLINK_CLOSED_MS + 400;
        blinkPhase = completed ? 1 : 1;
      }
    } else if (action === 'turn_left') completed = f.yaw >= T.YAW;
    else if (action === 'turn_right') completed = f.yaw <= -T.YAW;
    else if (action === 'look_up') completed = f.pitch >= T.PITCH;
    else if (action === 'look_down') completed = f.pitch <= -T.PITCH;

    if (completed) {
      done.push(action);
      step += 1;
      armed = false;
      blinkPhase = 0;
    }
  }
  return { completed: step === sequence.length, stepsDone: step, done };
}

function evaluateAntiSpoof(frames, { required, minScore }) {
  const scores = frames.filter((f) => isNum(f.spoof)).map((f) => f.spoof);
  if (!required && scores.length === 0) return { ok: true, mean: null };
  if (scores.length < Math.min(8, frames.length)) return { ok: false, reason: 'Anti-spoof scores missing.' };
  if (scores.some((s) => s < 0 || s > 1)) return { ok: false, reason: 'Anti-spoof score out of range.' };
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const lowShare = scores.filter((s) => s < 0.4).length / scores.length;
  if (mean < minScore || lowShare > 0.2) {
    return { ok: false, mean, reason: 'Spoof attempt suspected (photo, screen or video).' };
  }
  return { ok: true, mean };
}

/**
 * @returns {{ ok: boolean, reason?: string, code?: string, antiSpoofMean?: number|null }}
 */
function evaluateTrace(frames, sequence, { ttlMs, antiSpoofRequired, antiSpoofMinScore }) {
  const invalid = validateFrames(frames, ttlMs);
  if (invalid) return { ok: false, code: 'LIVENESS_TRACE_INVALID', reason: invalid };

  const duration = frames[frames.length - 1].t - frames[0].t;
  if (duration < T.MIN_MS_PER_STEP * sequence.length) {
    return { ok: false, code: 'LIVENESS_TRACE_INVALID', reason: 'Challenge completed implausibly fast.' };
  }

  const seq = evaluateSequence(frames, sequence);
  if (!seq.completed) {
    return {
      ok: false,
      code: 'LIVENESS_FAILED',
      reason: `Liveness challenge not completed (${seq.stepsDone}/${sequence.length} steps).`,
    };
  }

  const spoof = evaluateAntiSpoof(frames, { required: antiSpoofRequired, minScore: antiSpoofMinScore });
  if (!spoof.ok) return { ok: false, code: 'SPOOF_SUSPECTED', reason: spoof.reason };

  return { ok: true, antiSpoofMean: spoof.mean, duration };
}

module.exports = { ACTIONS, pickSequence, evaluateTrace, evaluateSequence, validateFrames, THRESHOLDS: T };
