/**
 * Face cropping from raw camera pixels. Everything here is a pure function so it can run inside a
 * Vision Camera frame-processor worklet ('worklet' directive) AND be unit-tested in Node.
 *
 * Assumes the Camera is configured with `pixelFormat: 'rgb'` and `enablePhysicalBufferRotation: true`,
 * so the buffer is upright, 4 bytes per pixel (BGRA or RGBA), row stride = bytesPerRow.
 */

export type Box = { x: number; y: number; width: number; height: number };
export type SquareCrop = { x0: number; y0: number; size: number };
export type ChannelOrder = 'bgra' | 'rgba';

/** Square region centred on the face box, `scale` times its longest side. May extend past the frame. */
export function computeSquareCrop(box: Box, scale: number): SquareCrop {
  'worklet';
  const size = Math.max(box.width, box.height) * scale;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return { x0: cx - size / 2, y0: cy - size / 2, size };
}

/**
 * Bilinear-samples `crop` out of the frame into `out` as packed RGB (outSize*outSize*3 bytes).
 * Pixels outside the frame are black. `mirrorX` reads the buffer right-to-left.
 */
export function sampleCropRgb(
  src: Uint8Array,
  frameWidth: number,
  frameHeight: number,
  bytesPerRow: number,
  order: ChannelOrder,
  crop: SquareCrop,
  outSize: number,
  out: Uint8Array,
  mirrorX: boolean,
): void {
  'worklet';
  const rOff = order === 'bgra' ? 2 : 0;
  const bOff = order === 'bgra' ? 0 : 2;
  const step = crop.size / outSize;
  let o = 0;
  for (let oy = 0; oy < outSize; oy++) {
    const sy = crop.y0 + (oy + 0.5) * step - 0.5;
    const y0 = Math.floor(sy);
    const fy = sy - y0;
    for (let ox = 0; ox < outSize; ox++) {
      let sx = crop.x0 + (ox + 0.5) * step - 0.5;
      if (mirrorX) {
        sx = frameWidth - 1 - sx;
      }
      const x0 = Math.floor(sx);
      const fx = sx - x0;

      let r = 0;
      let g = 0;
      let b = 0;
      let wSum = 0;
      for (let dy = 0; dy < 2; dy++) {
        const yy = y0 + dy;
        if (yy < 0 || yy >= frameHeight) {
          continue;
        }
        const wy = dy === 0 ? 1 - fy : fy;
        for (let dx = 0; dx < 2; dx++) {
          const xx = x0 + dx;
          if (xx < 0 || xx >= frameWidth) {
            continue;
          }
          const w = wy * (dx === 0 ? 1 - fx : fx);
          const i = yy * bytesPerRow + xx * 4;
          r += src[i + rOff] * w;
          g += src[i + 1] * w;
          b += src[i + bOff] * w;
          wSum += w;
        }
      }
      // Outside the frame wSum is 0, leaving black; at the border, partial weights stay unnormalised
      // so edge pixels fade towards black rather than smearing.
      out[o++] = Math.round(r);
      out[o++] = Math.round(g);
      out[o++] = Math.round(b);
      void wSum;
    }
  }
}

/** Convenience wrapper: crop `box` (expanded by `scale`) to an outSize×outSize RGB array. */
export function cropFaceRgb(
  src: Uint8Array,
  frameWidth: number,
  frameHeight: number,
  bytesPerRow: number,
  order: ChannelOrder,
  box: Box,
  scale: number,
  outSize: number,
  mirrorX: boolean,
): Uint8Array {
  'worklet';
  const out = new Uint8Array(outSize * outSize * 3);
  sampleCropRgb(src, frameWidth, frameHeight, bytesPerRow, order, computeSquareCrop(box, scale), outSize, out, mirrorX);
  return out;
}
