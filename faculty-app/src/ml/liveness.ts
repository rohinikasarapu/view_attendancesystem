/**
 * Client-side liveness recorder.
 *
 * It mirrors the step rules the backend applies in `backend/src/utils/livenessTrace.js`, so the screen
 * can give instant, accurate feedback ("now turn left") for exactly what the server will accept.
 * It is NOT trusted: the backend replays the recorded frames against the secret challenge itself.
 *
 * Angle convention (after `normalizeAngles`): yaw > 0 = person turned to THEIR OWN left,
 * pitch > 0 = looking up.
 */

export type LivenessAction = 'blink' | 'turn_left' | 'turn_right' | 'look_up' | 'look_down';

export type TraceFrame = {
  t: number; // ms, increasing
  yaw: number;
  pitch: number;
  lEye: number;
  rEye: number;
  spoof?: number; // 0..1 probability the face is live, from the on-device anti-spoof model
};

export const THRESHOLDS = {
  YAW: 20,
  PITCH: 12,
  NEUTRAL_YAW: 12,
  NEUTRAL_PITCH: 10,
  EYE_OPEN: 0.6,
  EYE_CLOSED: 0.35,
  MAX_BLINK_MS: 1400,
  MAX_GAP_MS: 600, // stay under the server's 700 ms limit
  MAX_FRAMES: 900,
};

export const ACTION_TEXT: Record<LivenessAction, string> = {
  blink: 'Blink both eyes',
  turn_left: 'Turn your head to your left',
  turn_right: 'Turn your head to your right',
  look_up: 'Look up',
  look_down: 'Look down',
};

export type FeedResult = {
  stepIndex: number; // current step (== sequence.length when finished)
  completed: boolean;
  stepJustCompleted: boolean;
  needsNeutral: boolean; // user must return to a neutral pose before the step can start
  broken?: 'gap' | 'too_long';
};

export class LivenessRecorder {
  readonly sequence: LivenessAction[];
  frames: TraceFrame[] = [];

  private step = 0;
  private armed = false;
  private blinkPhase = 0;
  private closedAt = 0;

  constructor(sequence: LivenessAction[]) {
    this.sequence = sequence;
  }

  get stepIndex(): number {
    return this.step;
  }

  get completed(): boolean {
    return this.step >= this.sequence.length;
  }

  reset() {
    this.frames = [];
    this.step = 0;
    this.armed = false;
    this.blinkPhase = 0;
    this.closedAt = 0;
  }

  feed(f: TraceFrame): FeedResult {
    const prev = this.frames[this.frames.length - 1];
    if (prev && f.t - prev.t > THRESHOLDS.MAX_GAP_MS) {
      return this.result(false, 'gap');
    }
    if (this.frames.length >= THRESHOLDS.MAX_FRAMES) {
      return this.result(false, 'too_long');
    }
    this.frames.push(f);
    if (this.completed) {
      return this.result(false);
    }

    const bothOpen = f.lEye >= THRESHOLDS.EYE_OPEN && f.rEye >= THRESHOLDS.EYE_OPEN;
    const bothClosed = f.lEye <= THRESHOLDS.EYE_CLOSED && f.rEye <= THRESHOLDS.EYE_CLOSED;
    const neutral = Math.abs(f.yaw) < THRESHOLDS.NEUTRAL_YAW && Math.abs(f.pitch) < THRESHOLDS.NEUTRAL_PITCH && bothOpen;

    if (!this.armed) {
      if (neutral) {
        this.armed = true;
        this.blinkPhase = 1;
      }
      return this.result(false);
    }

    const action = this.sequence[this.step];
    let done = false;
    if (action === 'blink') {
      if (this.blinkPhase <= 1 && bothClosed) {
        this.blinkPhase = 2;
        this.closedAt = f.t;
      } else if (this.blinkPhase === 2 && bothOpen) {
        done = f.t - this.closedAt <= THRESHOLDS.MAX_BLINK_MS;
        this.blinkPhase = 1;
      }
    } else if (action === 'turn_left') {
      done = f.yaw >= THRESHOLDS.YAW;
    } else if (action === 'turn_right') {
      done = f.yaw <= -THRESHOLDS.YAW;
    } else if (action === 'look_up') {
      done = f.pitch >= THRESHOLDS.PITCH;
    } else if (action === 'look_down') {
      done = f.pitch <= -THRESHOLDS.PITCH;
    }

    if (done) {
      this.step += 1;
      this.armed = false;
      this.blinkPhase = 0;
      return this.result(true);
    }
    return this.result(false);
  }

  private result(stepJustCompleted: boolean, broken?: 'gap' | 'too_long'): FeedResult {
    return {
      stepIndex: this.step,
      completed: this.completed,
      stepJustCompleted,
      needsNeutral: !this.armed && !this.completed,
      broken,
    };
  }
}

/** Convert ML Kit angles into the shared convention. Signs are calibration constants (see config.ts). */
export function normalizeAngles(
  yawAngle: number,
  pitchAngle: number,
  yawSign: 1 | -1,
  pitchSign: 1 | -1,
): { yaw: number; pitch: number } {
  return { yaw: yawAngle * yawSign, pitch: pitchAngle * pitchSign };
}
