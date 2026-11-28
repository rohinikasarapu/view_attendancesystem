import { cropFaceRgb, computeSquareCrop } from '../src/ml/faceCrop';
import { cosine, finishEmbedding, toModelInput } from '../src/ml/embedding';
import { LivenessRecorder, LivenessAction } from '../src/ml/liveness';
import { assessFace, poseOk } from '../src/ml/quality';
import { ALL_ACTIONS, genTrace, mulberry32 } from '../test-utils/helpers';

// The authoritative server-side evaluator (plain CommonJS, no dependencies).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const server = require('../../backend/src/utils/livenessTrace');

const serverOpts = { ttlMs: 30000, antiSpoofRequired: true, antiSpoofMinScore: 0.6 };

describe('face crop', () => {
  // 8x6 BGRA test image whose pixel value encodes its coordinates: R = x*30, G = y*40, B = 7
  const W = 8;
  const H = 6;
  const bytesPerRow = W * 4 + 8; // include row padding to prove stride is honoured
  const img = new Uint8Array(bytesPerRow * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * bytesPerRow + x * 4;
      img[i] = 7; // B
      img[i + 1] = y * 40; // G
      img[i + 2] = x * 30; // R
      img[i + 3] = 255;
    }
  }

  test('square crop is centred on the box and scaled', () => {
    const c = computeSquareCrop({ x: 2, y: 1, width: 4, height: 2 }, 1.5);
    expect(c.size).toBe(6);
    expect(c.x0).toBe(1);
    expect(c.y0).toBe(-1);
  });

  test('1:1 crop reproduces the source pixels (BGRA -> RGB, stride honoured)', () => {
    const out = cropFaceRgb(img, W, H, bytesPerRow, 'bgra', { x: 2, y: 1, width: 4, height: 4 }, 1, 4, false);
    // output pixel (0,0) == source (2,1)
    expect([out[0], out[1], out[2]]).toEqual([2 * 30, 1 * 40, 7]);
    // output pixel (3,2) == source (5,3): index (2*4+3)*3
    const k = (2 * 4 + 3) * 3;
    expect([out[k], out[k + 1], out[k + 2]]).toEqual([5 * 30, 3 * 40, 7]);
  });

  test('RGBA order swaps channels correctly', () => {
    const rgba = new Uint8Array(4 * 4);
    rgba.set([10, 20, 30, 255], 0); // R,G,B,A for pixel (0,0)
    const out = cropFaceRgb(rgba, 1, 1, 4, 'rgba', { x: 0, y: 0, width: 1, height: 1 }, 1, 1, false);
    expect(Array.from(out)).toEqual([10, 20, 30]);
  });

  test('mirrorX reads the row right-to-left', () => {
    const plain = cropFaceRgb(img, W, H, bytesPerRow, 'bgra', { x: 0, y: 0, width: 8, height: 6 }, 1, 8, false);
    const mirrored = cropFaceRgb(img, W, H, bytesPerRow, 'bgra', { x: 0, y: 0, width: 8, height: 6 }, 1, 8, true);
    // first row: mirrored pixel 0 should equal plain pixel 7 in the R channel
    expect(mirrored[0]).toBe(plain[7 * 3]);
    expect(mirrored[7 * 3]).toBe(plain[0]);
  });

  test('area outside the frame is black, not garbage', () => {
    const out = cropFaceRgb(img, W, H, bytesPerRow, 'bgra', { x: -20, y: -20, width: 4, height: 4 }, 1, 4, false);
    expect(Array.from(out).every(v => v === 0)).toBe(true);
  });

  test('output has the requested size', () => {
    expect(cropFaceRgb(img, W, H, bytesPerRow, 'bgra', { x: 0, y: 0, width: 8, height: 6 }, 1.2, 112, false).length).toBe(112 * 112 * 3);
  });
});

describe('embedding helpers', () => {
  test('model input is normalised to roughly [-1, 1]', () => {
    const f = toModelInput(new Uint8Array([0, 128, 255]));
    expect(f[0]).toBeCloseTo(-0.996, 2);
    expect(f[1]).toBeCloseTo(0.004, 2);
    expect(f[2]).toBeCloseTo(0.996, 2);
  });
  test('finishEmbedding returns a unit vector and rejects empty output', () => {
    const e = finishEmbedding([3, 4]);
    expect(cosine(e, e)).toBeCloseTo(1, 6);
    expect(() => finishEmbedding([0, 0, 0])).toThrow();
    expect(() => finishEmbedding([NaN, 1])).toThrow();
  });
});

describe('face quality and pose rules', () => {
  const base = { faceCount: 1, frameWidth: 480, frameHeight: 640 };
  test('good face passes', () => {
    expect(assessFace({ ...base, box: { x: 120, y: 190, width: 240, height: 280 } }).ok).toBe(true);
  });
  test.each([
    [{ faceCount: 0 }, /No face/],
    [{ faceCount: 2, box: { x: 120, y: 190, width: 240, height: 280 } }, /one person/],
    [{ box: { x: 200, y: 250, width: 60, height: 70 } }, /closer/],
    [{ box: { x: 10, y: 100, width: 460, height: 400 } }, /further/],
    [{ box: { x: 0, y: 0, width: 200, height: 200 } }, /Centre/],
  ])('hints for %j', (patch, re) => {
    expect(assessFace({ ...base, ...(patch as object) } as never).hint).toMatch(re as RegExp);
  });
  test('pose rules are at least as strict as the backend (so a capture the app accepts is never rejected)', () => {
    expect(poseOk.front(0, 0)).toBe(true);
    expect(poseOk.front(9, 0)).toBe(false);
    expect(poseOk.left(18, 0)).toBe(true);
    expect(poseOk.left(14, 0)).toBe(false); // backend needs >= 15
    expect(poseOk.right(-18, 0)).toBe(true);
    expect(poseOk.up(0, 13)).toBe(true);
    expect(poseOk.down(0, -13)).toBe(true);
    expect(poseOk.down(0, -9)).toBe(false);
  });
});

describe('liveness recorder', () => {
  function run(seq: LivenessAction[], trace = genTrace(seq)) {
    const r = new LivenessRecorder(seq);
    const completions: number[] = [];
    for (const f of trace) {
      const res = r.feed(f);
      if (res.stepJustCompleted) {
        completions.push(res.stepIndex);
      }
    }
    return { r, completions };
  }

  test('completes a genuine challenge and reports each step', () => {
    const { r, completions } = run(['turn_left', 'blink', 'look_up']);
    expect(r.completed).toBe(true);
    expect(completions).toEqual([1, 2, 3]);
  });

  test('does not complete when the user does something else', () => {
    const { r } = run(['turn_left', 'blink', 'look_up'], genTrace(['look_down', 'turn_right', 'blink']));
    expect(r.completed).toBe(false);
  });

  test('reports a dropped-frames gap instead of silently continuing', () => {
    const r = new LivenessRecorder(['blink']);
    r.feed({ t: 100, yaw: 0, pitch: 0, lEye: 0.9, rEye: 0.9 });
    expect(r.feed({ t: 1200, yaw: 0, pitch: 0, lEye: 0.9, rEye: 0.9 }).broken).toBe('gap');
  });

  test('requires a neutral pose before each step', () => {
    const r = new LivenessRecorder(['turn_left']);
    const res = r.feed({ t: 100, yaw: 40, pitch: 0, lEye: 0.9, rEye: 0.9 });
    expect(res.completed).toBe(false);
    expect(res.needsNeutral).toBe(true);
  });

  test('PARITY: the client recorder accepts exactly what the server accepts (400 random cases)', () => {
    const rand = mulberry32(2026);
    const pick = () => ALL_ACTIONS[Math.floor(rand() * ALL_ACTIONS.length)];
    let accepted = 0;
    for (let i = 0; i < 400; i++) {
      const pool = [...ALL_ACTIONS].sort(() => rand() - 0.5);
      const challenge = pool.slice(0, 3);
      // half the time the person performs the right sequence, half a different/shuffled/partial one
      const performed =
        i % 2 === 0
          ? challenge
          : i % 4 === 1
          ? [pick(), pick(), pick()]
          : [...challenge].reverse();
      const trace = genTrace(performed, { seed: i + 1, dt: 80 + Math.floor(rand() * 120) });

      const client = new LivenessRecorder(challenge);
      for (const f of trace) {
        client.feed(f);
      }
      const srv = server.evaluateSequence(trace, challenge);
      expect(client.completed).toBe(srv.completed);
      if (srv.completed) {
        accepted++;
      }
    }
    expect(accepted).toBeGreaterThan(150); // sanity: both outcomes were exercised
    expect(accepted).toBeLessThan(400);
  });

  test('PARITY: a trace the client completes passes the full server evaluation', () => {
    for (const seq of [['turn_right', 'look_down', 'blink'], ['blink', 'look_up', 'turn_left']] as LivenessAction[][]) {
      const trace = genTrace(seq);
      const r = new LivenessRecorder(seq);
      trace.forEach(f => r.feed(f));
      expect(r.completed).toBe(true);
      expect(server.evaluateTrace(r.frames, seq, serverOpts).ok).toBe(true);
    }
  });
});

import { liveProbability, softmax, toSpoofInput } from '../src/ml/spoof';

describe('anti-spoof post-processing', () => {
  test('softmax sums to one and is order preserving', () => {
    const p = softmax([1, 3, 2]);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(p[1]).toBeGreaterThan(p[2]);
  });
  test('logits are converted, probabilities are left alone', () => {
    expect(liveProbability([0.1, 0.8, 0.1], 1)).toBeCloseTo(0.8, 6); // already probabilities
    const fromLogits = liveProbability([-2, 4, -3], 1); // logits
    expect(fromLogits).toBeGreaterThan(0.95);
  });
  test('non-finite output yields 0 (treated as not live)', () => {
    expect(liveProbability([NaN, NaN, NaN], 1)).toBe(0);
  });
  test('model input swaps RGB to BGR and keeps raw 0..255 values when mean=0, std=1', () => {
    const f = toSpoofInput(new Uint8Array([10, 20, 30, 40, 50, 60]), true, 0, 1);
    expect(Array.from(f)).toEqual([30, 20, 10, 60, 50, 40]);
    expect(Array.from(toSpoofInput(new Uint8Array([10, 20, 30]), false, 0, 1))).toEqual([10, 20, 30]);
  });
});
