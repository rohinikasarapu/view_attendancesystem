import React, { useEffect } from 'react';
import { BackHandler, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Button, Screen } from '../components/ui';
import type { RootStackParamList } from '../navigation/types';
import { colors, spacing } from '../theme';

export default function RegistrationDoneScreen({ navigation, route }: NativeStackScreenProps<RootStackParamList, 'RegistrationDone'>) {
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      navigation.popToTop();
      return true;
    });
    return () => sub.remove();
  }, [navigation]);

  return (
    <Screen>
      <View style={{ alignItems: 'center', marginTop: spacing.xl }}>
        <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: colors.successSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 48, color: colors.success }}>✓</Text>
        </View>
        <Text style={{ fontSize: 24, fontWeight: '900', color: colors.primaryDark, marginTop: spacing.lg, textAlign: 'center' }}>
          Registration submitted
        </Text>
        <Text style={{ color: colors.text, textAlign: 'center', marginTop: spacing.md, fontSize: 16 }}>
          Thank you, {route.params.facultyName}. Your face was registered and is waiting for administrator approval.
        </Text>
        <Text style={{ color: colors.muted, textAlign: 'center', marginTop: spacing.sm }}>
          You can mark attendance as soon as it is approved.
        </Text>
      </View>
      <View style={{ flex: 1 }} />
      <Button title="Done" onPress={() => navigation.popToTop()} />
    </Screen>
  );
}
