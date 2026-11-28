import React from 'react';
import { Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Button, Screen } from '../components/ui';
import type { RootStackParamList } from '../navigation/types';
import { colors, spacing } from '../theme';

export default function DataDeletedScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'DataDeleted'>) {
  return (
    <Screen>
      <View style={{ alignItems: 'center', marginTop: spacing.xl }}>
        <Text style={{ fontSize: 24, fontWeight: '900', color: colors.primaryDark, textAlign: 'center' }}>Face data deleted</Text>
        <Text style={{ color: colors.text, marginTop: spacing.md, textAlign: 'center', fontSize: 16 }}>
          Your face template has been removed from the server. To use face attendance again, ask the administrator for a new
          registration code and register again.
        </Text>
      </View>
      <View style={{ flex: 1 }} />
      <Button title="Done" onPress={() => navigation.popToTop()} />
    </Screen>
  );
}
