import React, { useCallback, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ApiError } from '../api/client';
import { api, type EnrollPoseBody, type LivenessPayload } from '../api/endpoints';
import CameraGate from '../components/CameraGate';
import FaceCamera from '../components/FaceCamera';
import LivenessCapture from '../components/LivenessCapture';
import { FACE } from '../config';
import { getDeviceId } from '../device/deviceId';
import { cosine } from '../ml/embedding';
import { assessFace, ENROLL_POSES, POSE_INSTRUCTIONS, poseOk } from '../ml/quality';
import type { FaceSample } from '../ml/useFaceStream';
import type { RootStackParamList } from '../navigation/types';
import { colors, radius, spacing } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'Enroll'>;

const MIN_LIVE_SCORE = 0.6;
const MIN_SIMILARITY_TO_FRONT = 0.45; // a little above the server's minimum, so we never send a set it would reject

function Capture({ onDone }: { onDone: (poses: EnrollPoseBody[]) => void }) {
  const [poseIdx, setPoseIdx] = useState(0);
  const [hint, setHint] = useState(POSE_INSTRUCTIONS.front);
  const [ok, setOk] = useState(false);
  const idx = useRef(0);
  const hold = useRef(0);
  const captured = useRef<EnrollPoseBody[]>([]);
  const finished = useRef(false);

  const onSample = useCallback(
    (s: FaceSample) => {
      if (finished.current) {
        return;
      }
      const pose = ENROLL_POSES[idx.current];
      const q = assessFace({ faceCount: s.faceCount, box: s.box, frameWidth: s.frameWidth, frameHeight: s.frameHeight });
      const reject = (msg: string) => {
        hold.current = 0;
        setHint(msg);
        setOk(false);
      };
      if (!q.ok || !s.embedding) {
        return reject(q.hint);
      }
      if (!poseOk[pose](s.yaw, s.pitch)) {
        return reject(POSE_INSTRUCTIONS[pose]);
      }
      if ((s.spoof ?? 0) < MIN_LIVE_SCORE) {
        return reject('Use your real face in good lighting (no photos or screens).');
      }
      if (s.lEye < 0.5 || s.rEye < 0.5) {
        return reject('Keep your eyes open.');
      }
      const front = captured.current[0];
      if (front && cosine(front.embedding, s.embedding) < MIN_SIMILARITY_TO_FRONT) {
        return reject('Keep only your own face in view and face the camera.');
      }

      setOk(true);
      hold.current += 1;
      if (hold.current < FACE.POSE_HOLD_FRAMES) {
        setHint('Hold still…');
        return;
      }

      captured.current.push({ pose, embedding: s.embedding, yaw: s.yaw, pitch: s.pitch });
      hold.current = 0;
      idx.current += 1;
      setPoseIdx(idx.current);
      if (idx.current >= ENROLL_POSES.length) {
        finished.current = true;
        onDone(captured.current);
      } else {
        setHint(POSE_INSTRUCTIONS[ENROLL_POSES[idx.current]]);
        setOk(false);
      }
    },
    [onDone],
  );

  return (
    <FaceCamera active onSample={onSample} guide={ok ? 'good' : 'neutral'}>
      <View style={styles.top} pointerEvents="none">
        <Text style={styles.title}>Face registration · {Math.min(poseIdx + 1, ENROLL_POSES.length)} of {ENROLL_POSES.length}</Text>
        <View style={styles.dots}>
          {ENROLL_POSES.map((p, i) => (
            <View key={p} style={[styles.dot, i < poseIdx && { backgroundColor: colors.success }, i === poseIdx && { backgroundColor: colors.white }]} />
          ))}
        </View>
      </View>
      <View style={styles.bottom} pointerEvents="none">
        <Text style={styles.instruction}>{hint}</Text>
      </View>
    </FaceCamera>
  );
}

export default function EnrollScreen({ route, navigation }: Props) {
  const { enrollmentToken, facultyName } = route.params;
  const [poses, setPoses] = useState<EnrollPoseBody[] | null>(null);

  const fetchChallenge = useCallback(async () => api.enrollChallenge(enrollmentToken, await getDeviceId()), [enrollmentToken]);

  const submit = useCallback(
    async (liveness: LivenessPayload) => {
      if (!poses) {
        return;
      }
      try {
        await api.enroll({ enrollmentToken, deviceId: await getDeviceId(), poses, liveness });
      } catch (e) {
        if (e instanceof ApiError && (e.code === 'POSES_INCONSISTENT' || e.code === 'POSE_OUT_OF_RANGE' || e.code === 'POSES_INCOMPLETE')) {
          Alert.alert('Please capture again', e.message);
          setPoses(null);
          return;
        }
        if (e instanceof ApiError && ['FACE_ALREADY_ENROLLED', 'ENROLLMENT_NOT_ALLOWED', 'TICKET_EXPIRED', 'TICKET_INVALID'].includes(e.code)) {
          Alert.alert('Registration not completed', e.message, [{ text: 'OK', onPress: () => navigation.popToTop() }]);
          return;
        }
        throw e;
      }
      navigation.replace('RegistrationDone', { facultyName });
    },
    [poses, enrollmentToken, navigation, facultyName],
  );

  return (
    <CameraGate>
      {poses === null ? (
        <Capture onDone={setPoses} />
      ) : (
        <LivenessCapture fetchChallenge={fetchChallenge} onResult={submit} onCancel={() => navigation.popToTop()} />
      )}
    </CameraGate>
  );
}

const styles = StyleSheet.create({
  top: { position: 'absolute', top: spacing.lg, left: 0, right: 0, alignItems: 'center' },
  title: { color: colors.white, fontSize: 16, fontWeight: '800', textShadowColor: '#000', textShadowRadius: 6 },
  dots: { flexDirection: 'row', marginTop: spacing.sm },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.35)', marginHorizontal: 5 },
  bottom: {
    position: 'absolute', left: spacing.md, right: spacing.md, bottom: spacing.lg,
    backgroundColor: 'rgba(15,23,42,0.82)', borderRadius: radius.card, padding: spacing.md, minHeight: 80, justifyContent: 'center',
  },
  instruction: { color: colors.white, fontSize: 20, fontWeight: '800', textAlign: 'center' },
});
