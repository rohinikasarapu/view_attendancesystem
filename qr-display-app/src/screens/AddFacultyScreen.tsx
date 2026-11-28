import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError } from '../api/client';
import { api } from '../api/endpoints';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, ErrorBanner, Field, Heading, Muted, Screen } from '../components/ui';
import { colors, spacing } from '../theme';

export default function AddFacultyScreen() {
  const { token } = useAuth();
  const [facultyId, setFacultyId] = useState('');
  const [name, setName] = useState('');
  const [department, setDepartment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ facultyId: string; code: string } | null>(null);

  const [resetId, setResetId] = useState('');
  const [resetBusy, setResetBusy] = useState(false);

  const add = async () => {
    if (!token) {
      return;
    }
    if (facultyId.trim().length < 2 || name.trim().length < 2 || department.trim().length < 2) {
      setError('Enter the faculty ID, full name and department.');
      return;
    }
    setBusy(true);
    setError(null);
    setIssued(null);
    try {
      const res = await api.addAuthorizedFaculty(token, {
        facultyId: facultyId.trim(),
        facultyName: name.trim(),
        department: department.trim(),
      });
      setIssued({ facultyId: res.facultyId, code: res.registrationCode });
      setFacultyId('');
      setName('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not add the faculty member.');
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!token || resetId.trim().length < 2) {
      setError('Enter the faculty ID to issue a new code for.');
      return;
    }
    setResetBusy(true);
    setError(null);
    setIssued(null);
    try {
      const res = await api.resetRegistrationCode(token, resetId.trim());
      setIssued({ facultyId: res.facultyId, code: res.registrationCode });
      setResetId('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not issue a new code.');
    } finally {
      setResetBusy(false);
    }
  };

  return (
    <Screen>
      <ErrorBanner message={error} />

      {issued ? (
        <Card style={{ backgroundColor: colors.successSoft }}>
          <Heading>Registration code for {issued.facultyId}</Heading>
          <Text selectable style={{ fontSize: 36, fontWeight: '900', letterSpacing: 4, color: colors.success, marginVertical: spacing.sm }}>
            {issued.code}
          </Text>
          <Muted>
            Shown only once. Give it to the faculty member privately. It works for a single registration and is not stored in
            readable form.
          </Muted>
        </Card>
      ) : null}

      <Card>
        <Heading>Add authorised faculty</Heading>
        <Muted>Only people on this list can register their face.</Muted>
        <View style={{ height: spacing.md }} />
        <Field label="Faculty ID" value={facultyId} onChangeText={setFacultyId} autoCapitalize="characters" />
        <Field label="Full name" value={name} onChangeText={setName} autoCapitalize="words" />
        <Field label="Department" value={department} onChangeText={setDepartment} autoCapitalize="words" />
        <Button title="Add and generate code" onPress={add} loading={busy} />
      </Card>

      <Card>
        <Heading>Lost or used code?</Heading>
        <Muted>Issue a new registration code for someone already on the list (for example after a biometric data deletion).</Muted>
        <View style={{ height: spacing.md }} />
        <Field label="Faculty ID" value={resetId} onChangeText={setResetId} autoCapitalize="characters" />
        <Button title="Issue new code" variant="secondary" onPress={reset} loading={resetBusy} />
      </Card>
    </Screen>
  );
}
