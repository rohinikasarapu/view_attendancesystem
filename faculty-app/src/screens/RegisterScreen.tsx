import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ApiError } from '../api/client';
import { api } from '../api/endpoints';
import { Button, Card, ErrorBanner, Field, Heading, Muted, Screen } from '../components/ui';
import { getDeviceId } from '../device/deviceId';
import type { RootStackParamList } from '../navigation/types';
import { colors, spacing } from '../theme';

export default function RegisterScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'Register'>) {
  const [facultyId, setFacultyId] = useState('');
  const [name, setName] = useState('');
  const [department, setDepartment] = useState('');
  const [code, setCode] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (facultyId.trim().length < 2 || name.trim().length < 2 || department.trim().length < 2) {
      setError('Enter your faculty ID, full name and department exactly as the administrator recorded them.');
      return;
    }
    if (code.trim().length < 4) {
      setError('Enter the registration code you received from the administrator.');
      return;
    }
    if (!consent) {
      setError('You must agree to the biometric data notice to register.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.register({
        facultyId: facultyId.trim(),
        facultyName: name.trim(),
        department: department.trim(),
        registrationCode: code.trim(),
        consent: true,
        deviceId: await getDeviceId(),
      });
      navigation.navigate('Enroll', {
        enrollmentToken: res.enrollmentToken,
        facultyId: res.facultyId,
        facultyName: res.facultyName,
        department: res.department,
      });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Registration failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Card>
        <Heading>Faculty registration</Heading>
        <Muted>One-time setup. Your details must match the institution's authorised faculty list.</Muted>
      </Card>
      <Card>
        <ErrorBanner message={error} />
        <Field label="Faculty ID" value={facultyId} onChangeText={setFacultyId} autoCapitalize="characters" maxLength={32} />
        <Field label="Full name" value={name} onChangeText={setName} autoCapitalize="words" maxLength={120} />
        <Field label="Department" value={department} onChangeText={setDepartment} autoCapitalize="words" maxLength={100} />
        <Field label="Registration code" value={code} onChangeText={setCode} autoCapitalize="characters" maxLength={32} placeholder="From the administrator" />

        <View style={{ backgroundColor: colors.primarySoft, borderRadius: 12, padding: spacing.md, marginBottom: spacing.md }}>
          <Text style={{ fontWeight: '800', color: colors.primaryDark, marginBottom: 4 }}>Biometric data notice</Text>
          <Text style={{ color: colors.text, fontSize: 13, lineHeight: 19 }}>
            We turn your face into a numeric template that is stored encrypted on the institution's server and used only to
            verify your attendance. Photos are not stored. You can delete your template at any time from the start screen
            (attendance history is kept). Templates of rejected registrations are removed automatically.
          </Text>
        </View>
        <Pressable
          onPress={() => setConsent(c => !c)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: consent }}
          style={{ flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md }}>
          <View
            style={{
              width: 26, height: 26, borderRadius: 7, borderWidth: 2, borderColor: colors.primary,
              backgroundColor: consent ? colors.primary : colors.white, alignItems: 'center', justifyContent: 'center', marginRight: 10,
            }}>
            {consent ? <Text style={{ color: colors.white, fontWeight: '900' }}>✓</Text> : null}
          </View>
          <Text style={{ flex: 1, color: colors.text }}>I consent to my face template being stored and used for attendance.</Text>
        </Pressable>
        <Button title="Continue to face registration" onPress={submit} loading={busy} />
      </Card>
    </Screen>
  );
}
