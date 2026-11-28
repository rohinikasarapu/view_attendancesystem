import React, { useCallback } from 'react';
import { Alert } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ApiError } from '../api/client';
import { api, type LivenessPayload } from '../api/endpoints';
import CameraGate from '../components/CameraGate';
import LivenessCapture from '../components/LivenessCapture';
import { getDeviceId } from '../device/deviceId';
import type { RootStackParamList } from '../navigation/types';
import { useFlow } from '../state/FlowContext';

export default function LivenessScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'Liveness'>) {
  const { identity, setLivenessTicket, clearSession, action } = useFlow();
  const ticket = identity?.identityTicket;

  const fetchChallenge = useCallback(async () => {
    if (!ticket) {
      throw new ApiError(401, 'TICKET_INVALID', 'Identification expired.');
    }
    return api.attendanceChallenge(ticket, await getDeviceId());
  }, [ticket]);

  const onResult = useCallback(
    async (payload: LivenessPayload) => {
      if (!ticket) {
        throw new ApiError(401, 'TICKET_INVALID', 'Identification expired.');
      }
      const res = await api.verifyLiveness({ identityTicket: ticket, deviceId: await getDeviceId(), ...payload });
      setLivenessTicket(res.livenessTicket);
      // replace(), so this screen (and the FRONT camera) is fully torn down before the REAR camera opens.
      navigation.replace('ScanQr');
    },
    [ticket, navigation, setLivenessTicket],
  );

  const onFatal = useCallback(() => {
    clearSession();
    Alert.alert('Session expired', 'Please identify yourself again.', [
      { text: 'OK', onPress: () => navigation.replace('Identify', { purpose: action === 'checkout' ? 'checkout' : 'attendance' }) },
    ]);
  }, [clearSession, navigation, action]);

  const cancel = useCallback(() => {
    clearSession();
    navigation.popToTop();
  }, [clearSession, navigation]);

  return (
    <CameraGate>
      <LivenessCapture fetchChallenge={fetchChallenge} onResult={onResult} onCancel={cancel} onFatal={onFatal} />
    </CameraGate>
  );
}
