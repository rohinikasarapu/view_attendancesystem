import React from 'react';
import { Text } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, Heading, Muted, Screen } from '../components/ui';
import type { RootStackParamList } from '../navigation/types';
import { colors } from '../theme';

export default function HomeScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'Home'>) {
  const { admin, signOut } = useAuth();
  return (
    <Screen>
      <Card>
        <Heading>Welcome{admin ? `, ${admin.username}` : ''}</Heading>
        <Muted>Start an attendance session on this device and show the QR code on the classroom display.</Muted>
      </Card>
      <Button title="Start attendance session" onPress={() => navigation.navigate('SessionSetup')} />
      <Button title="Faculty approvals" variant="secondary" onPress={() => navigation.navigate('Approvals')} />
      <Button title="Add faculty / registration code" variant="secondary" onPress={() => navigation.navigate('AddFaculty')} />
      <Text style={{ height: 16 }} />
      <Button title="Sign out" variant="secondary" onPress={signOut} />
      <Text style={{ color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 8 }}>
        Keep this device plugged in during a session.
      </Text>
    </Screen>
  );
}
