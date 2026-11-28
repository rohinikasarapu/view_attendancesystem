import React, { useEffect } from 'react';
import { Linking, Text, View } from 'react-native';
import { useCameraPermission } from 'react-native-vision-camera';
import { Button, Loading } from './ui';
import { colors, spacing } from '../theme';
import { useFlow } from '../state/FlowContext';

/**
 * Renders children only once (a) camera permission is granted and (b) the on-device models are loaded.
 * Handles "permission denied" with a path to system settings, and model-load failures.
 */
export default function CameraGate({ children, needsModels = true }: { children: React.ReactNode; needsModels?: boolean }) {
  const { hasPermission, requestPermission } = useCameraPermission();
  const { models } = useFlow();

  useEffect(() => {
    if (!hasPermission) {
      requestPermission();
    }
  }, [hasPermission, requestPermission]);

  if (!hasPermission) {
    return (
      <View style={{ flex: 1, padding: spacing.lg, justifyContent: 'center', backgroundColor: colors.background }}>
        <Text style={{ fontSize: 22, fontWeight: '800', color: colors.primaryDark, marginBottom: spacing.sm }}>
          Camera access needed
        </Text>
        <Text style={{ color: colors.muted, fontSize: 15, marginBottom: spacing.lg }}>
          Attendance uses the camera to recognise your face and scan the classroom QR code. If you denied access, open
          Settings and allow Camera for this app.
        </Text>
        <Button title="Allow camera" onPress={requestPermission} />
        <Button title="Open Settings" variant="secondary" onPress={() => Linking.openSettings()} />
      </View>
    );
  }

  if (needsModels) {
    if (models.status === 'loading') {
      return <Loading label="Preparing face recognition…" />;
    }
    if (models.status === 'error') {
      return (
        <View style={{ flex: 1, padding: spacing.lg, justifyContent: 'center', backgroundColor: colors.background }}>
          <Text style={{ fontSize: 20, fontWeight: '800', color: colors.danger, marginBottom: spacing.sm }}>
            Face recognition could not start
          </Text>
          <Text style={{ color: colors.text }}>{models.error}</Text>
        </View>
      );
    }
  }
  return <>{children}</>;
}
