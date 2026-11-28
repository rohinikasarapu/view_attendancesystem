import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ApiError } from '../api/client';
import { api } from '../api/endpoints';
import CameraGate from '../components/CameraGate';
import FaceCamera from '../components/FaceCamera';
import { Button } from '../components/ui';
import { FACE } from '../config';
import { getDeviceId } from '../device/deviceId';
import { assessFace } from '../ml/quality';
import type { FaceSample } from '../ml/useFaceStream';
import type { RootStackParamList } from '../navigation/types';
import { useFlow } from '../state/FlowContext';
import { colors, radius, spacing } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'Identify'>;

function Identifier({ navigation, route }: Props) {
  const { purpose } = route.params;
  const { setIdentity, setLivenessTicket, setAction } = useFlow();
  useEffect(() => {
    if (purpose !== 'delete') {
      setAction(purpose === 'checkout' ? 'checkout' : 'checkin');
    }
  }, [purpose, setAction]);
  const [hint, setHint] = useState('Look at the camera');
  const [notRegistered, setNotRegistered] = useState(false);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [found, setFound] = useState<string | null>(null);

  const inFlight = useRef(false);
  const lastAt = useRef(0);
  const misses = useRef(0);
  const stopped = useRef(false);

  const onSample = useCallback(
    (s: FaceSample) => {
      if (stopped.current || inFlight.current || s.t - lastAt.current < FACE.IDENTIFY_INTERVAL_MS) {
        return;
      }
      const q = assessFace({ faceCount: s.faceCount, box: s.box, frameWidth: s.frameWidth, frameHeight: s.frameHeight });
      if (!q.ok || !s.embedding) {
        setHint(q.hint);
        return;
      }
      if (Math.abs(s.yaw) > 20 || Math.abs(s.pitch) > 20) {
        setHint('Look straight at the camera');
        return;
      }
      inFlight.current = true;
      lastAt.current = s.t;
      setHint('Identifying…');
      (async () => {
        try {
          const res = await api.identify(s.embedding as number[], await getDeviceId());
          stopped.current = true;
          setLivenessTicket(null);
          setIdentity({ faculty: res.faculty, identityTicket: res.identityTicket });
          setFound(`${res.faculty.facultyName} (${res.faculty.facultyId})`);
          if (purpose === 'delete') {
            Alert.alert(
              'Delete your face data?',
              `${res.faculty.facultyName}, this permanently deletes your face template. You will need a new registration code to register again. Attendance history is kept.`,
              [
                { text: 'Cancel', style: 'cancel', onPress: () => navigation.popToTop() },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: async () => {
                    try {
                      await api.deleteMyBiometrics(res.identityTicket);
                      setIdentity(null);
                      navigation.replace('DataDeleted');
                    } catch (e) {
                      Alert.alert('Could not delete', e instanceof ApiError ? e.message : 'Please try again.', [
                        { text: 'OK', onPress: () => navigation.popToTop() },
                      ]);
                    }
                  },
                },
              ],
              { cancelable: false },
            );
          } else {
            navigation.replace('Liveness');
          }
        } catch (e) {
          misses.current = e instanceof ApiError && e.code === 'FACULTY_NOT_REGISTERED' ? misses.current + 1 : 0;
          if (e instanceof ApiError && e.isNetwork) {
            stopped.current = true;
            setNetworkError(e.message);
          } else if (e instanceof ApiError && e.code === 'FACULTY_NOT_REGISTERED') {
            if (misses.current >= FACE.NO_MATCH_BEFORE_NOT_REGISTERED) {
              stopped.current = true;
              setNotRegistered(true);
            } else {
              setHint('Checking again…');
            }
          } else if (e instanceof ApiError && e.code === 'FACE_AMBIGUOUS') {
            setHint('Move a little closer and face the camera.');
          } else if (e instanceof ApiError && e.status === 429) {
            stopped.current = true;
            setNetworkError(e.message);
          } else {
            setHint(e instanceof ApiError ? e.message : 'Could not identify. Trying again…');
          }
        } finally {
          inFlight.current = false;
        }
      })();
    },
    [navigation, purpose, setIdentity, setLivenessTicket],
  );

  const retry = () => {
    misses.current = 0;
    stopped.current = false;
    setNotRegistered(false);
    setNetworkError(null);
    setHint('Look at the camera');
  };

  return (
    <FaceCamera active={!notRegistered && !networkError} onSample={onSample} guide={found ? 'good' : 'neutral'}>
      <View style={styles.top} pointerEvents="none">
        <Text style={styles.title}>{purpose === 'delete' ? 'Verify it is you' : purpose === 'checkout' ? 'Check-out: identify yourself' : 'Identify yourself'}</Text>
      </View>
      <View style={styles.bottom}>
        {notRegistered ? (
          <>
            <Text style={[styles.instruction, { color: '#FECACA' }]}>Faculty Not Registered. Please Complete Registration.</Text>
            <View style={{ width: '100%', marginTop: spacing.md }}>
              <Button title="Register now" onPress={() => navigation.replace('Register')} />
              <Button title="Try again" variant="secondary" onPress={retry} />
            </View>
          </>
        ) : networkError ? (
          <>
            <Text style={[styles.instruction, { color: '#FDE68A' }]}>{networkError}</Text>
            <View style={{ width: '100%', marginTop: spacing.md }}>
              <Button title="Retry" onPress={retry} />
            </View>
          </>
        ) : found ? (
          <>
            <Text style={styles.instruction}>{found}</Text>
            <Text style={styles.sub}>Face recognised</Text>
          </>
        ) : (
          <Text style={styles.instruction}>{hint}</Text>
        )}
      </View>
    </FaceCamera>
  );
}

export default function IdentifyScreen(props: Props) {
  return (
    <CameraGate>
      <Identifier {...props} />
    </CameraGate>
  );
}

const styles = StyleSheet.create({
  top: { position: 'absolute', top: spacing.lg, left: 0, right: 0, alignItems: 'center' },
  title: { color: colors.white, fontSize: 18, fontWeight: '800', textShadowColor: '#000', textShadowRadius: 6 },
  bottom: {
    position: 'absolute', left: spacing.md, right: spacing.md, bottom: spacing.lg,
    backgroundColor: 'rgba(15,23,42,0.82)', borderRadius: radius.card, padding: spacing.md, minHeight: 80, alignItems: 'center', justifyContent: 'center',
  },
  instruction: { color: colors.white, fontSize: 20, fontWeight: '800', textAlign: 'center' },
  sub: { color: '#BBF7D0', marginTop: 4, fontWeight: '700' },
});
