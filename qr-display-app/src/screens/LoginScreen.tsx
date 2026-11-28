import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, ErrorBanner, Field, Screen } from '../components/ui';
import { colors, spacing } from '../theme';

export default function LoginScreen() {
  const { signIn } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (username.trim().length < 3 || password.length < 8) {
      setError('Enter your username and a password of at least 8 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn(username, password);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Sign-in failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <View style={{ alignItems: 'center', marginVertical: spacing.xl }}>
        <View
          style={{
            width: 84,
            height: 84,
            borderRadius: 24,
            backgroundColor: colors.primary,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Text style={{ color: colors.white, fontSize: 34, fontWeight: '900' }}>QR</Text>
        </View>
        <Text style={{ fontSize: 24, fontWeight: '800', color: colors.primaryDark, marginTop: spacing.md }}>
          Classroom QR Display
        </Text>
        <Text style={{ color: colors.muted, marginTop: spacing.xs }}>Administrator sign-in</Text>
      </View>
      <Card>
        <ErrorBanner message={error} />
        <Field label="Username" value={username} onChangeText={setUsername} placeholder="admin username" />
        <Field label="Password" value={password} onChangeText={setPassword} secure placeholder="••••••••" />
        <Button title="Sign in" onPress={submit} loading={busy} />
      </Card>
    </Screen>
  );
}
