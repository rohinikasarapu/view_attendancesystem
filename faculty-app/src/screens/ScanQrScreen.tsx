import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Camera, useCameraDevice } from 'react-native-vision-camera';
import { useBarcodeScannerOutput } from 'react-native-vision-camera-barcode-scanner';
import { ApiError } from '../api/client';
import { api } from '../api/endpoints';
import CameraGate from '../components/CameraGate';
import { Button, Loading } from '../components/ui';
import { getDeviceId } from '../device/deviceId';
import type { RootStackParamList } from '../navigation/types';
import { useFlow } from '../state/FlowContext';
import { colors, radius, spacing } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'ScanQr'>;

// A QR window is 5 s on the server; if an attempt fails for a retryable reason we wait briefly and scan again.
const RESCAN_DELAY_MS = 1200;
const CAMERA_HANDOFF_MS = 450; // let the front camera release before the rear camera opens

function Scanner({ navigation }: Props) {
  const { livenessTicket, clearSession, action } = useFlow();
  const isOut = action === 'checkout';
  const device = useCameraDevice('back');
  const focused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [handoffDone, setHandoffDone] = useState(false);
  const [message, setMessage] = useState('Point the camera at the QR code on the classroom display');
  const [tone, setTone] = useState<'info' | 'warn' | 'bad'>('info');
  const [busy, setBusy] = useState(false);
  const [dead, setDead] = useState<string | null>(null); // unrecoverable here: ticket expired / session ended
  const locked = useRef(false);

  useEffect(() => {
    const t = setTimeout(() => setHandoffDone(true), CAMERA_HANDOFF_MS);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setAppActive(s === 'active'));
    return () => sub.remove();
  }, []);

  const finish = useCallback(() => {
    clearSession();
    navigation.popToTop();
  }, [clearSession, navigation]);

  const submit = useCallback(
    async (qrToken: string) => {
      if (!livenessTicket) {
        setDead('Verification expired. Please start again.');
        return;
      }
      setBusy(true);
      setTone('info');
      setMessage('Verifying…');
      try {
        const res = await api.markAttendance({ livenessTicket, qrToken, deviceId: await getDeviceId(), action });
        navigation.replace('Success', { attendance: res.attendance, alreadyMarked: res.alreadyMarked, action });
        return;
      } catch (e) {
        if (e instanceof ApiError) {
          if (['TICKET_EXPIRED', 'TICKET_INVALID', 'LIVENESS_TICKET_USED', 'FACULTY_NOT_APPROVED', 'FACULTY_NOT_FOUND', 'NO_CHECKIN'].includes(e.code)) {
            setDead(e.message);
          } else if (['SESSION_ENDED', 'SESSION_NOT_ACTIVE'].includes(e.code)) {
            setDead(e.message);
          } else if (e.code === 'QR_EXPIRED') {
            setTone('warn');
            setMessage('That code had expired. Scan the code currently on the display.');
          } else if (e.code === 'QR_WRONG_SESSION_TYPE') {
            setTone('warn');
            setMessage(e.message);
          } else if (e.code === 'QR_INVALID' || e.code === 'QR_WRONG_CLASSROOM') {
            setTone('bad');
            setMessage(e.message);
          } else if (e.isNetwork) {
            setTone('warn');
            setMessage(e.message);
          } else {
            setTone('bad');
            setMessage(e.message);
          }
        } else {
          setTone('bad');
          setMessage('Something went wrong. Please scan again.');
        }
      } finally {
        setBusy(false);
      }
      setTimeout(() => {
        locked.current = false;
      }, RESCAN_DELAY_MS);
    },
    [livenessTicket, navigation, action],
  );

  const scanner = useBarcodeScannerOutput({
    barcodeFormats: ['qr-code'],
    onBarcodeScanned: barcodes => {
      if (locked.current) {
        return;
      }
      const value = barcodes.find(b => typeof b.rawValue === 'string' && b.rawValue.startsWith('v1.'))?.rawValue;
      if (!value) {
        if (barcodes.length > 0) {
          setTone('bad');
          setMessage('That is not an attendance QR code.');
        }
        return;
      }
      locked.current = true;
      submit(value);
    },
    onError: e => {
      setTone('bad');
      setMessage(`Scanner error: ${e.message}`);
    },
  });

  if (dead) {
    return (
      <View style={styles.deadWrap}>
        <Text style={styles.deadTitle}>{isOut ? 'Check-out not recorded' : 'Attendance not recorded'}</Text>
        <Text style={styles.deadText}>{dead}</Text>
        <Button title="Start again" onPress={finish} />
      </View>
    );
  }
  if (!device || !handoffDone) {
    return <Loading label="Opening rear camera…" />;
  }

  const bannerBg = tone === 'bad' ? 'rgba(185,28,28,0.9)' : tone === 'warn' ? 'rgba(180,83,9,0.92)' : 'rgba(15,23,42,0.85)';
  return (
    <View style={styles.root}>
      <Camera style={StyleSheet.absoluteFill} device={device} isActive={focused && appActive && !busy} outputs={[scanner]} />
      <View pointerEvents="none" style={styles.frameWrap}>
        <View style={styles.frame} />
      </View>
      <View style={[styles.banner, { backgroundColor: bannerBg }]}>
        <Text style={styles.bannerTitle}>{isOut ? 'Scan CHECK-OUT QR' : 'Scan classroom QR'}</Text>
        <Text style={styles.bannerText}>{message}</Text>
      </View>
      <View style={styles.footer}>
        <Button title="Cancel" variant="secondary" onPress={finish} />
      </View>
    </View>
  );
}

export default function ScanQrScreen(props: Props) {
  // The rear camera needs permission only; face models are not used here.
  return (
    <CameraGate needsModels={false}>
      <Scanner {...props} />
    </CameraGate>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  frameWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  frame: { width: '70%', aspectRatio: 1, borderRadius: 24, borderWidth: 4, borderColor: colors.white },
  banner: { position: 'absolute', top: spacing.lg, left: spacing.md, right: spacing.md, padding: spacing.md, borderRadius: radius.card },
  bannerTitle: { color: colors.white, fontSize: 18, fontWeight: '800' },
  bannerText: { color: colors.white, marginTop: 4, fontSize: 15 },
  footer: { position: 'absolute', left: spacing.md, right: spacing.md, bottom: spacing.lg },
  deadWrap: { flex: 1, padding: spacing.lg, justifyContent: 'center', backgroundColor: colors.background },
  deadTitle: { fontSize: 22, fontWeight: '900', color: colors.danger, marginBottom: spacing.sm },
  deadText: { color: colors.text, fontSize: 16, marginBottom: spacing.lg },
});
