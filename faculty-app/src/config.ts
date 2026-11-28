/**
 * Backend base URL.
 *  - Android emulator reaching a backend on your computer: http://10.0.2.2:4000
 *  - Physical device on the same Wi-Fi: http://<your-computer-LAN-IP>:4000 (development only)
 *  - Production / pilot: your HTTPS URL. Release builds refuse plain HTTP (see api/client.ts).
 */
export const API_BASE_URL: string = __DEV__ ? 'http://10.0.2.2:4000' : 'https://attendance.example.edu';

export const REQUEST_TIMEOUT_MS = 12000;

/**
 * DEVICE CALIBRATION CONSTANTS - verify once per device family with the "Camera diagnostics" screen
 * (Welcome -> long-press the title). The backend expects:
 *   yaw   > 0  when the person turns to THEIR OWN left     pitch > 0 when looking UP
 * ML Kit's sign convention differs between front/back cameras and library versions, so if "turn left"
 * is not recognised while "turn right" is, flip YAW_SIGN. Same for PITCH_SIGN.
 */
export const YAW_SIGN: 1 | -1 = 1;
export const PITCH_SIGN: 1 | -1 = 1;

/**
 * Whether the face box reported by ML Kit is in mirrored (selfie-preview) coordinates relative to the
 * raw pixel buffer. If face crops look off-centre horizontally in diagnostics, flip this.
 */
export const FACE_BOX_IS_MIRRORED = false;

/** Face-recognition and anti-spoof tuning. Embedding settings live in ml/embedding.ts. */
export const FACE = {
  /** Process at most one embedding per this many ms during identification. */
  IDENTIFY_INTERVAL_MS: 900,
  /** Consecutive "no match" answers before telling the user they are not registered. */
  NO_MATCH_BEFORE_NOT_REGISTERED: 3,
  /** Consecutive good frames in the right pose before an enrolment capture is accepted. */
  POSE_HOLD_FRAMES: 3,
};

/**
 * Anti-spoof (presentation-attack) model: MiniFASNet "scale 2.7" (see assets/models/README.md).
 * Input [1, 80, 80, 3] float32, BGR channel order, RAW 0..255 values (no normalisation).
 * Output [1, 3]: index 1 = live face; indices 0 and 2 are two spoof types.
 */
export const ANTI_SPOOF = {
  INPUT: 80,
  CROP_SCALE: 2.7,
  MEAN: 0,
  STD: 1,
  BGR: true,
  LIVE_INDEX: 1,
};
