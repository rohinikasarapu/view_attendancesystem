/**
 * Pure helpers around the face-embedding model. The model itself is loaded in `models.ts`.
 *
 * REQUIRED MODEL CONTRACT (see assets/models/README.md):
 *   input : [1, INPUT, INPUT, 3] float32, RGB, normalised as (pixel - MEAN) / STD
 *   output: [1, DIM] float32 embedding (DIM must equal the backend's FACE_EMBEDDING_DIM)
 */

export const EMBEDDING_CONFIG = {
  INPUT: 112,
  DIM: 192,
  MEAN: 127.5,
  STD: 128,
  /** Crop = face box longest side × this factor (a little context around the face). */
  CROP_SCALE: 1.25,
};

/** RGB bytes -> normalised float32 model input. */
export function toModelInput(rgb: Uint8Array, mean = EMBEDDING_CONFIG.MEAN, std = EMBEDDING_CONFIG.STD): Float32Array {
  'worklet';
  const out = new Float32Array(rgb.length);
  for (let i = 0; i < rgb.length; i++) {
    out[i] = (rgb[i] - mean) / std;
  }
  return out;
}

/** Plain-number, L2-normalised embedding ready to send to the backend as JSON. */
export function finishEmbedding(raw: ArrayLike<number>): number[] {
  'worklet';
  let sum = 0;
  for (let i = 0; i < raw.length; i++) {
    sum += raw[i] * raw[i];
  }
  const norm = Math.sqrt(sum);
  if (!(norm > 1e-6) || !Number.isFinite(norm)) {
    throw new Error('Face model returned an empty embedding.');
  }
  const out: number[] = new Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw[i] / norm;
  }
  return out;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}
