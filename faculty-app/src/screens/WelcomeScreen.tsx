import React from 'react';
import { Pressable, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Button, Screen } from '../components/ui';
import type { RootStackParamList } from '../navigation/types';
import { colors, spacing } from '../theme';

export default function WelcomeScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'Welcome'>) {
  return (
    <Screen>
      <View style={{ alignItems: 'center', marginTop: spacing.xl, marginBottom: spacing.xl }}>
        <View
          style={{ width: 96, height: 96, borderRadius: 28, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: colors.white, fontSize: 40, fontWeight: '900' }}>SFA</Text>
        </View>
        {/* Long-press opens the camera diagnostics used to calibrate head-angle signs on a new phone model. */}
        <Pressable onLongPress={() => navigation.navigate('Diagnostics')} delayLongPress={1500} accessibilityRole="header">
          <Text style={{ fontSize: 28, fontWeight: '900', color: colors.primaryDark, marginTop: spacing.lg, textAlign: 'center' }}>
            Smart Faculty Attendance
          </Text>
        </Pressable>
        <Text style={{ color: colors.muted, marginTop: spacing.sm, textAlign: 'center' }}>
          Face and QR verified attendance. No queues, no registers.
        </Text>
      </View>

      <Button title="Mark Attendance (Check-in)" onPress={() => navigation.navigate('Identify', { purpose: 'attendance' })} />
      <Button title="Check-out" variant="secondary" onPress={() => navigation.navigate('Identify', { purpose: 'checkout' })} />
      <Button title="Register Faculty" variant="secondary" onPress={() => navigation.navigate('Register')} />

      <View style={{ flex: 1 }} />
      <Pressable onPress={() => navigation.navigate('Identify', { purpose: 'delete' })} style={{ padding: spacing.md }} accessibilityRole="button">
        <Text style={{ color: colors.muted, textAlign: 'center', textDecorationLine: 'underline' }}>Delete my face data</Text>
      </Pressable>
    </Screen>
  );
}
