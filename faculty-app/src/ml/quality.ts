/**
 * Face quality gating and enrolment pose rules. Pure functions, unit-tested.
 * Pose rules match backend/src/services/faceService.js (POSE_RULES) - the server re-checks them.
 */

export type EnrollPose = 'front' | 'left' | 'right' | 'up' | 'down';

export const ENROLL_POSES: EnrollPose[] = ['front', 'left', 'right', 'up', 'down'];

export const POSE_INSTRUCTIONS: Record<EnrollPose, string> = {
  front: 'Look straight at the camera',
  left: 'Slowly turn your head to your left',
  right: 'Slowly turn your head to your right',
  up: 'Tilt your head up slightly',
  down: 'Tilt your head down slightly',
};

/** Slightly stricter than the server (margin) so a valid capture is never rejected by rounding. */
export const poseOk: Record<EnrollPose, (yaw: number, pitch: number) => boolean> = {
  front: (y, p) => Math.abs(y) < 8 && Math.abs(p) < 8,
  left: y => y >= 18,
  right: y => y <= -18,
  up: (_y, p) => p >= 13,
  down: (_y, p) => p <= -13,
};

export type FaceBox = { x: number; y: number; width: number; height: number };

export type QualityInput = {
  faceCount: number;
  box?: FaceBox;
  frameWidth: number;
  frameHeight: number;
  lEye?: number;
  rEye?: number;
};

export type Quality = { ok: boolean; hint: string };

export function assessFace(q: QualityInput): Quality {
  if (q.faceCount === 0 || !q.box) {
    return { ok: false, hint: 'No face detected. Look at the camera.' };
  }
  if (q.faceCount > 1) {
    return { ok: false, hint: 'Only one person should be in view.' };
  }
  const { box, frameWidth: fw, frameHeight: fh } = q;
  const ratio = box.width / fw;
  if (ratio < 0.28) {
    return { ok: false, hint: 'Move closer to the camera.' };
  }
  if (ratio > 0.8) {
    return { ok: false, hint: 'Move a little further from the camera.' };
  }
  const cx = (box.x + box.width / 2) / fw;
  const cy = (box.y + box.height / 2) / fh;
  if (Math.abs(cx - 0.5) > 0.2 || Math.abs(cy - 0.5) > 0.25) {
    return { ok: false, hint: 'Centre your face in the frame.' };
  }
  if (box.x < 0 || box.y < 0 || box.x + box.width > fw || box.y + box.height > fh) {
    return { ok: false, hint: 'Your whole face must be inside the frame.' };
  }
  return { ok: true, hint: 'Hold still…' };
}
