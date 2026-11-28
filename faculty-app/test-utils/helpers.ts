import type { LivenessAction, TraceFrame } from '../src/ml/liveness';

/** Deterministic PRNG so failures are reproducible. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Simulates what ML Kit streams while a person performs a challenge (same shape as the backend fixtures). */
export function genTrace(sequence: LivenessAction[], opts: { spoof?: number; seed?: number; dt?: number } = {}): TraceFrame[] {
  const { spoof = 0.92, seed = 7, dt = 100 } = opts;
  const rand = mulberry32(seed);
  const jit = (s = 1) => (rand() - 0.5) * s;
  const frames: TraceFrame[] = [];
  let t = 0;
  const push = (yaw: number, pitch: number, eye: number) =>
    frames.push({
      t: (t += dt),
      yaw: yaw + jit(2),
      pitch: pitch + jit(2),
      lEye: Math.min(1, Math.max(0, eye + jit(0.1))),
      rEye: Math.min(1, Math.max(0, eye + jit(0.1))),
      spoof: Math.min(1, Math.max(0, spoof + jit(0.1))),
    });

  for (let i = 0; i < 4; i++) {
    push(0, 0, 0.95);
  }
  for (const a of sequence) {
    if (a === 'blink') {
      push(0, 0, 0.95); push(0, 0, 0.1); push(0, 0, 0.1); push(0, 0, 0.95); push(0, 0, 0.95);
    } else if (a === 'turn_left') {
      push(10, 0, 0.95); push(25, 0, 0.95); push(32, 0, 0.9); push(12, 0, 0.95); push(0, 0, 0.95);
    } else if (a === 'turn_right') {
      push(-10, 0, 0.95); push(-25, 0, 0.95); push(-32, 0, 0.9); push(-12, 0, 0.95); push(0, 0, 0.95);
    } else if (a === 'look_up') {
      push(0, 8, 0.95); push(0, 16, 0.95); push(0, 20, 0.95); push(0, 8, 0.95); push(0, 0, 0.95);
    } else {
      push(0, -8, 0.95); push(0, -16, 0.95); push(0, -20, 0.95); push(0, -8, 0.95); push(0, 0, 0.95);
    }
    push(0, 0, 0.95);
  }
  return frames;
}

export const ALL_ACTIONS: LivenessAction[] = ['blink', 'turn_left', 'turn_right', 'look_up', 'look_down'];
