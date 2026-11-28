import React, { useCallback, useEffect, useState } from 'react';
import { Alert, BackHandler, StatusBar, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useKeepAwake } from '@sayem314/react-native-keep-awake';
import QRCode from 'react-native-qrcode-svg';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ApiError } from '../api/client';
import { api } from '../api/endpoints';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/ui';
import { useRotatingQr } from '../hooks/useRotatingQr';
import type { RootStackParamList } from '../navigation/types';
import { isValidNow, secondsLeft } from '../qrTiming';
import { colors, spacing } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'QRDisplay'>;

export default function QRDisplayScreen({ route, navigation }: Props) {
  const { sessionId } = route.params;
  const { token } = useAuth();
  const { width, height } = useWindowDimensions();
  const { state, now } = useRotatingQr(token as string, sessionId);
  const [ending, setEnding] = useState(false);

  // The classroom display must not sleep while a session is running.
  useKeepAwake();

  const endSession = useCallback(async () => {
    if (!token) {
      return;
    }
    setEnding(true);
    try {
      await api.endSession(token, sessionId);
      navigation.popToTop();
    } catch (e) {
      Alert.alert('Could not end the session', e instanceof ApiError ? e.message : 'Please try again.');
    } finally {
      setEnding(false);
    }
  }, [token, sessionId, navigation]);

  const confirmEnd = useCallback(() => {
    Alert.alert('End attendance session?', 'The QR code will stop immediately and no more attendance can be marked.', [
      { text: 'Keep displaying', style: 'cancel' },
      { text: 'End session', style: 'destructive', onPress: endSession },
    ]);
  }, [endSession]);

  // Android back button: never leave a live session running with nothing on screen.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (state.phase === 'ended') {
        navigation.popToTop();
      } else {
        confirmEnd();
      }
      return true;
    });
    return () => sub.remove();
  }, [confirmEnd, navigation, state.phase]);

  const valid = state.phase === 'live' && isValidNow(state.windowEnd, now);
  const left = secondsLeft(state.windowEnd, now);
  const progress = state.ttlMs > 0 ? Math.min(1, (left * 1000) / state.ttlMs) : 0;
  const qrSize = Math.min(width * 0.8, height * 0.5);

  const statusLabel =
    state.phase === 'ended' ? 'SESSION ENDED' : state.phase === 'offline' ? 'RECONNECTING…' : state.phase === 'loading' ? 'STARTING…' : 'SESSION ACTIVE';
  const statusColor = state.phase === 'live' ? colors.success : state.phase === 'ended' ? colors.muted : colors.warning;

  return (
    <View style={styles.root}>
      <StatusBar hidden />
      <View style={styles.header}>
        <Text style={styles.classroom}>{state.session ? `Classroom ${state.session.classroomId}` : 'Attendance'}</Text>
        <Text style={styles.sessionType}>{state.session?.sessionType === 'checkout' ? 'CHECK-OUT SESSION' : 'CHECK-IN SESSION'}</Text>
        <Text style={styles.department}>{state.session?.department ?? ''}</Text>
        <View style={[styles.pill, { backgroundColor: statusColor }]}>
          <Text style={styles.pillText}>{statusLabel}</Text>
        </View>
      </View>

      <View style={styles.center}>
        <View style={[styles.qrFrame, { borderColor: valid ? colors.success : colors.border, width: qrSize + 32, height: qrSize + 32 }]}>
          {state.token && state.phase !== 'ended' ? (
            <View style={{ opacity: valid ? 1 : 0.15 }}>
              <QRCode value={state.token} size={qrSize} ecl="M" quietZone={4} />
            </View>
          ) : (
            <Text style={styles.placeholder}>{state.phase === 'ended' ? 'Session ended' : 'Loading QR code…'}</Text>
          )}
          {state.token && state.phase !== 'ended' && !valid ? (
            <View style={styles.overlay}>
              <Text style={styles.overlayText}>Refreshing…</Text>
            </View>
          ) : null}
        </View>

        {state.phase !== 'ended' ? (
          <View style={{ width: qrSize + 32, marginTop: spacing.md }}>
            <View style={styles.barTrack}>
              <View style={[styles.barFill, { width: `${progress * 100}%`, backgroundColor: valid ? colors.success : colors.warning }]} />
            </View>
            <Text style={[styles.validity, { color: valid ? colors.success : colors.warning }]}>
              {valid ? `Valid for ${left.toFixed(1)} s` : 'Code expired – refreshing'}
            </Text>
          </View>
        ) : null}

        {state.error && state.phase !== 'live' ? <Text style={styles.error}>{state.error}</Text> : null}
        {state.session ? (
          <Text style={styles.footnote}>
            Session closes at {new Date(state.session.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </Text>
        ) : null}
      </View>

      <View style={styles.footer}>
        {state.phase === 'ended' ? (
          <Button title="Back to menu" onPress={() => navigation.popToTop()} />
        ) : (
          <Button title="End session" variant="danger" onPress={confirmEnd} loading={ending} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background, padding: spacing.md },
  header: { alignItems: 'center', paddingTop: spacing.md },
  classroom: { fontSize: 30, fontWeight: '900', color: colors.primaryDark },
  sessionType: { fontSize: 16, fontWeight: '800', color: colors.primary, marginTop: 4, letterSpacing: 1 },
  department: { fontSize: 18, color: colors.muted, marginTop: 2, fontWeight: '600' },
  pill: { marginTop: spacing.sm, paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999 },
  pillText: { color: colors.white, fontWeight: '800', fontSize: 13, letterSpacing: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  qrFrame: {
    backgroundColor: colors.white,
    borderWidth: 6,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  overlayText: { fontSize: 22, fontWeight: '800', color: colors.warning },
  placeholder: { color: colors.muted, fontSize: 18, fontWeight: '700' },
  barTrack: { height: 10, borderRadius: 5, backgroundColor: colors.primarySoft, overflow: 'hidden' },
  barFill: { height: 10, borderRadius: 5 },
  validity: { textAlign: 'center', marginTop: 6, fontSize: 16, fontWeight: '800' },
  error: { color: colors.danger, marginTop: spacing.md, fontWeight: '600', textAlign: 'center' },
  footnote: { color: colors.muted, marginTop: spacing.sm },
  footer: { paddingBottom: spacing.sm },
});
