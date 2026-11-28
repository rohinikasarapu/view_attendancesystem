/**
 * Pure post-processing for the anti-spoof model output. Unit-tested.
 */

export function softmax(v: ArrayLike<number>): number[] {
  'worklet';
  let max = -Infinity;
  for (let i = 0; i < v.length; i++) {
    if (v[i] > max) {
      max = v[i];
    }
  }
  const e: number[] = [];
  let sum = 0;
  for (let i = 0; i < v.length; i++) {
    const x = Math.exp(v[i] - max);
    e.push(x);
    sum += x;
  }
  return e.map(x => x / sum);
}

/**
 * Probability that the face is live. Some exports already emit probabilities, others logits; applying
 * softmax to probabilities would distort them, so detect which one we have.
 */
export function liveProbability(output: ArrayLike<number>, liveIndex: number): number {
  'worklet';
  let sum = 0;
  let inUnit = true;
  for (let i = 0; i < output.length; i++) {
    sum += output[i];
    if (output[i] < 0 || output[i] > 1) {
      inUnit = false;
    }
  }
  const probs = inUnit && Math.abs(sum - 1) < 0.01 ? Array.from(output) : softmax(output);
  const p = probs[liveIndex];
  return Number.isFinite(p) ? p : 0;
}

/** RGB bytes -> model input; optionally swaps to BGR and applies (v - mean) / std. */
export function toSpoofInput(rgb: Uint8Array, bgr: boolean, mean: number, std: number): Float32Array {
  'worklet';
  const out = new Float32Array(rgb.length);
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i];
    const g = rgb[i + 1];
    const b = rgb[i + 2];
    out[i] = ((bgr ? b : r) - mean) / std;
    out[i + 1] = (g - mean) / std;
    out[i + 2] = ((bgr ? r : b) - mean) / std;
  }
  return out;
}
