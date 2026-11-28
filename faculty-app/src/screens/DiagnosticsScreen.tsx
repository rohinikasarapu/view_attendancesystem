import React, { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import CameraGate from '../components/CameraGate';
import FaceCamera from '../components/FaceCamera';
import { FACE_BOX_IS_MIRRORED, PITCH_SIGN, YAW_SIGN } from '../config';
import { assessFace } from '../ml/quality';
import type { FaceSample } from '../ml/useFaceStream';
import { colors, radius, spacing } from '../theme';

/**
 * Live readout used to calibrate a new phone model:
 *  - turn your head to YOUR LEFT  -> yaw must go POSITIVE (flip YAW_SIGN in config.ts if it goes negative)
 *  - look UP                      -> pitch must go POSITIVE (flip PITCH_SIGN otherwise)
 *  - the face-box ratio and quality hint show whether crops are being taken from the right place.
 */
function Readout() {
  const [s, setS] = useState<FaceSample | null>(null);
  const [fps, setFps] = useState(0);
  const count = useRef(0);
  const since = useRef(Date.now());

  const onSample = useCallback((x: FaceSample) => {
    count.current += 1;
    const now = Date.now();
    if (now - since.current >= 1000) {
      setFps(count.current);
      count.current = 0;
      since.current = now;
    }
    setS(x);
  }, []);

  const q = s ? assessFace({ faceCount: s.faceCount, box: s.box, frameWidth: s.frameWidth, frameHeight: s.frameHeight }) : null;
  const line = (k: string, v: string) => (
    <Text style={styles.line}>
      <Text style={styles.key}>{k}  </Text>
      {v}
    </Text>
  );
  return (
    <FaceCamera active onSample={onSample} guide={q?.ok ? 'good' : 'neutral'}>
      <View style={styles.panel} pointerEvents="none">
        {line('analysis fps', String(fps))}
        {line('faces', String(s?.faceCount ?? 0))}
        {line('yaw (+ = your left)', s ? s.yaw.toFixed(1) : '-')}
        {line('pitch (+ = up)', s ? s.pitch.toFixed(1) : '-')}
        {line('eyes L/R', s ? `${s.lEye.toFixed(2)} / ${s.rEye.toFixed(2)}` : '-')}
        {line('live score', s?.spoof !== undefined ? s.spoof.toFixed(2) : '-')}
        {line('embedding', s?.embedding ? `${s.embedding.length} dims` : '-')}
        {line('frame', s ? `${s.frameWidth}x${s.frameHeight}` : '-')}
        {line('box width/frame', s?.box ? (s.box.width / s.frameWidth).toFixed(2) : '-')}
        {line('quality', q ? q.hint : '-')}
        {line('config', `YAW_SIGN ${YAW_SIGN}, PITCH_SIGN ${PITCH_SIGN}, MIRRORED ${String(FACE_BOX_IS_MIRRORED)}`)}
      </View>
    </FaceCamera>
  );
}

export default function DiagnosticsScreen() {
  return (
    <CameraGate>
      <Readout />
    </CameraGate>
  );
}

const styles = StyleSheet.create({
  panel: { position: 'absolute', left: spacing.md, right: spacing.md, bottom: spacing.lg, backgroundColor: 'rgba(15,23,42,0.85)', borderRadius: radius.card, padding: spacing.md },
  line: { color: colors.white, fontSize: 14, marginVertical: 1 },
  key: { color: '#93C5FD', fontWeight: '700' },
});
