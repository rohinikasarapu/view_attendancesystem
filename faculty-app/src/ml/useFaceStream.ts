import { useCallback, useRef } from 'react';
import { Platform } from 'react-native';
import {
  CommonResolutions,
  useAsyncRunner,
  useFrameOutput,
  type CameraOutput,
} from 'react-native-vision-camera';
import { useFaceDetector } from 'react-native-vision-camera-face-detector';
import { scheduleOnRN } from 'react-native-worklets';
import { ANTI_SPOOF, FACE_BOX_IS_MIRRORED, PITCH_SIGN, YAW_SIGN } from '../config';
import { EMBEDDING_CONFIG, finishEmbedding, toModelInput } from './embedding';
import { cropFaceRgb } from './faceCrop';
import { normalizeAngles } from './liveness';
import type { LoadedModels } from './models';
import type { FaceBox } from './quality';
import { liveProbability, toSpoofInput } from './spoof';

export type FaceSample = {
  /** JS-side receive time in ms (monotonic enough for liveness timing). */
  t: number;
  faceCount: number;
  box?: FaceBox;
  frameWidth: number;
  frameHeight: number;
  yaw: number;
  pitch: number;
  lEye: number;
  rEye: number;
  /** Probability (0..1) from the anti-spoof model that the face is live. */
  spoof?: number;
  /** L2-normalised face embedding. Only present when exactly one face is in view. */
  embedding?: number[];
};

const CHANNEL_ORDER = Platform.OS === 'ios' ? 'bgra' : 'rgba';

/**
 * Front-camera analysis pipeline. For every frame the async runner can take (extra frames are dropped,
 * never queued) it runs, off the JS thread:
 *   ML Kit face detection -> head angles + eye-open probabilities -> face crop -> MobileFaceNet embedding
 *   -> anti-spoof crop -> MiniFASNet live probability
 * and delivers one FaceSample to JS.
 *
 * Returns the frame output to hand to <Camera outputs={[output]} />.
 */
export function useFaceStream(models: LoadedModels, onSample: (s: FaceSample) => void): CameraOutput {
  const faceDetector = useFaceDetector({
    performanceMode: 'fast',
    runClassifications: true,
    minFaceSize: 0.2,
    cameraFacing: 'front',
  });
  const asyncRunner = useAsyncRunner();

  const onSampleRef = useRef(onSample);
  onSampleRef.current = onSample;
  const deliver = useCallback((s: Omit<FaceSample, 't'>) => {
    onSampleRef.current({ ...s, t: Date.now() });
  }, []);

  const embeddingModel = models.embedding;
  const spoofModel = models.antiSpoof;

  return useFrameOutput({
    pixelFormat: 'rgb',
    enablePhysicalBufferRotation: true,
    targetResolution: CommonResolutions.VGA_4_3,
    dropFramesWhileBusy: true,
    onFrame: frame => {
      'worklet';
      if (embeddingModel == null || spoofModel == null) {
        frame.dispose();
        return;
      }
      const handled = asyncRunner.runAsync(() => {
        'worklet';
        try {
          const faces = faceDetector.detectFaces(frame);
          const fw = frame.width;
          const fh = frame.height;

          if (faces.length !== 1) {
            scheduleOnRN(deliver, {
              faceCount: faces.length,
              frameWidth: fw,
              frameHeight: fh,
              yaw: 0,
              pitch: 0,
              lEye: 1,
              rEye: 1,
            });
            return;
          }

          const face = faces[0];
          // Scale from the detector's image size to the pixel buffer, and undo mirroring if required.
          const sx = face.frameWidth > 0 ? fw / face.frameWidth : 1;
          const sy = face.frameHeight > 0 ? fh / face.frameHeight : 1;
          const bw = face.bounds.width * sx;
          const bh = face.bounds.height * sy;
          let bx = face.bounds.x * sx;
          const by = face.bounds.y * sy;
          if (FACE_BOX_IS_MIRRORED) {
            bx = fw - (bx + bw);
          }
          const box = { x: bx, y: by, width: bw, height: bh };

          const angles = normalizeAngles(face.yawAngle, face.pitchAngle, YAW_SIGN, PITCH_SIGN);
          const lEye = face.leftEyeOpenProbability ?? 1;
          const rEye = face.rightEyeOpenProbability ?? 1;

          const pixels = new Uint8Array(frame.getPixelBuffer());
          const bytesPerRow = frame.bytesPerRow;

          // 1. face embedding
          const faceRgb = cropFaceRgb(
            pixels, fw, fh, bytesPerRow, CHANNEL_ORDER, box, EMBEDDING_CONFIG.CROP_SCALE, EMBEDDING_CONFIG.INPUT, false,
          );
          const embIn = toModelInput(faceRgb);
          const embOut = embeddingModel.runSync([embIn.buffer as ArrayBuffer]);
          const embedding = finishEmbedding(new Float32Array(embOut[0]));

          // 2. anti-spoof live probability (wider crop, per the model's training)
          const spoofRgb = cropFaceRgb(
            pixels, fw, fh, bytesPerRow, CHANNEL_ORDER, box, ANTI_SPOOF.CROP_SCALE, ANTI_SPOOF.INPUT, false,
          );
          const spIn = toSpoofInput(spoofRgb, ANTI_SPOOF.BGR, ANTI_SPOOF.MEAN, ANTI_SPOOF.STD);
          const spOut = spoofModel.runSync([spIn.buffer as ArrayBuffer]);
          const spoof = liveProbability(new Float32Array(spOut[0]), ANTI_SPOOF.LIVE_INDEX);

          scheduleOnRN(deliver, {
            faceCount: 1,
            box,
            frameWidth: fw,
            frameHeight: fh,
            yaw: angles.yaw,
            pitch: angles.pitch,
            lEye,
            rEye,
            spoof,
            embedding,
          });
        } finally {
          frame.dispose();
        }
      });
      if (!handled) {
        frame.dispose();
      }
    },
  });
}
