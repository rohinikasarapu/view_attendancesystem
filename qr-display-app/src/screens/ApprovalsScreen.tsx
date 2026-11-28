import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError } from '../api/client';
import { api, PendingFaculty } from '../api/endpoints';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, ErrorBanner, Field, Loading, Muted, Screen } from '../components/ui';
import { colors, spacing } from '../theme';

export default function ApprovalsScreen() {
  const { token } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<PendingFaculty[]>([]);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    if (!token) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setItems((await api.pending(token)).faculty);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load pending registrations.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const approve = async (id: string) => {
    if (!token) {
      return;
    }
    setWorkingId(id);
    setError(null);
    try {
      await api.approve(token, id);
      setItems(list => list.filter(f => f.facultyId !== id));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Approval failed.');
    } finally {
      setWorkingId(null);
    }
  };

  const reject = async (id: string) => {
    if (!token) {
      return;
    }
    if (reason.trim().length < 3) {
      setError('Enter a short reason for rejecting (at least 3 characters).');
      return;
    }
    setWorkingId(id);
    setError(null);
    try {
      await api.reject(token, id, reason.trim());
      setItems(list => list.filter(f => f.facultyId !== id));
      setRejecting(null);
      setReason('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Rejection failed.');
    } finally {
      setWorkingId(null);
    }
  };

  if (loading) {
    return <Loading label="Loading registrations…" />;
  }

  return (
    <Screen>
      <ErrorBanner message={error} />
      <Muted>Approve a registration only after confirming the person in front of you is the named faculty member.</Muted>
      <View style={{ height: spacing.md }} />
      {items.length === 0 ? (
        <Card>
          <Text style={{ color: colors.text, fontWeight: '700' }}>No registrations are waiting for approval.</Text>
        </Card>
      ) : (
        items.map(f => (
          <Card key={f.facultyId}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: colors.primaryDark }}>{f.facultyName}</Text>
            <Text style={{ color: colors.muted, marginBottom: spacing.md }}>
              {f.facultyId} · {f.department}
            </Text>
            {rejecting === f.facultyId ? (
              <>
                <Field label="Reason for rejection" value={reason} onChangeText={setReason} autoCapitalize="words" maxLength={300} />
                <Button title="Confirm rejection" variant="danger" onPress={() => reject(f.facultyId)} loading={workingId === f.facultyId} />
                <Button title="Cancel" variant="secondary" onPress={() => { setRejecting(null); setReason(''); }} />
              </>
            ) : (
              <>
                <Button title="Approve" onPress={() => approve(f.facultyId)} loading={workingId === f.facultyId} />
                <Button title="Reject" variant="secondary" onPress={() => setRejecting(f.facultyId)} disabled={workingId !== null} />
              </>
            )}
          </Card>
        ))
      )}
      <Button title="Refresh" variant="secondary" onPress={load} />
    </Screen>
  );
}
