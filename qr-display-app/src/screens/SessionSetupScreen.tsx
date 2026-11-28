import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ApiError } from '../api/client';
import { api, Classroom, SessionType } from '../api/endpoints';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, Chip, ErrorBanner, Field, Heading, Loading, Muted, Screen } from '../components/ui';
import type { RootStackParamList } from '../navigation/types';
import { colors, spacing } from '../theme';

const MIN_MINUTES = 15;
const MAX_MINUTES = 240;

const fmt = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export default function SessionSetupScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'SessionSetup'>) {
  const { token } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [department, setDepartment] = useState<string | null>(null);
  const [classroomId, setClassroomId] = useState<string | null>(null);
  const [sessionType, setSessionType] = useState<SessionType>('checkin');
  const [minutes, setMinutes] = useState(60);
  const [busy, setBusy] = useState(false);

  // First-time setup helper: add a classroom from the app.
  const [newId, setNewId] = useState('');
  const [newName, setNewName] = useState('');
  const [newDept, setNewDept] = useState('');
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    if (!token) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.classrooms(token);
      setClassrooms(res.classrooms);
      setDepartment(prev => prev ?? res.departments[0] ?? null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load classrooms.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const departments = useMemo(() => [...new Set(classrooms.map(c => c.department))], [classrooms]);
  const rooms = useMemo(() => classrooms.filter(c => c.department === department), [classrooms, department]);

  // Start time is "now": the session is activated the moment the button is pressed.
  const start = useMemo(() => new Date(), []);
  const end = useMemo(() => new Date(start.getTime() + minutes * 60000), [start, minutes]);

  const addClassroom = async () => {
    if (!token) {
      return;
    }
    if (!newId.trim() || !newName.trim() || newDept.trim().length < 2) {
      setError('Enter a classroom ID, name and department.');
      return;
    }
    setAdding(true);
    setError(null);
    try {
      await api.addClassroom(token, { classroomId: newId.trim(), name: newName.trim(), department: newDept.trim() });
      setNewId('');
      setNewName('');
      setDepartment(newDept.trim());
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not add the classroom.');
    } finally {
      setAdding(false);
    }
  };

  const startSession = async () => {
    if (!token || !department || !classroomId) {
      setError('Choose a department and a classroom first.');
      return;
    }
    setBusy(true);
    setError(null);
    let createdId: string | null = null;
    try {
      const now = new Date();
      const created = await api.createSession(token, {
        department,
        classroomId,
        startTime: now.toISOString(),
        endTime: new Date(now.getTime() + minutes * 60000).toISOString(),
        sessionType,
      });
      createdId = created.session.sessionId;
      await api.startSession(token, createdId);
      navigation.replace('QRDisplay', { sessionId: createdId });
    } catch (e) {
      if (createdId) {
        // Don't leave a half-created session behind.
        api.endSession(token, createdId).catch(() => undefined);
      }
      setError(e instanceof ApiError ? e.message : 'Could not start the session.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <Loading label="Loading classrooms…" />;
  }

  return (
    <Screen>
      <ErrorBanner message={error} />

      {classrooms.length === 0 ? (
        <Card>
          <Heading>Add your first classroom</Heading>
          <Muted>No classrooms exist yet. Add one to continue.</Muted>
          <View style={{ height: spacing.md }} />
          <Field label="Classroom ID" value={newId} onChangeText={setNewId} autoCapitalize="characters" placeholder="e.g. R101" />
          <Field label="Name" value={newName} onChangeText={setNewName} autoCapitalize="words" placeholder="e.g. Room 101" />
          <Field label="Department" value={newDept} onChangeText={setNewDept} autoCapitalize="words" placeholder="e.g. CSE" />
          <Button title="Add classroom" onPress={addClassroom} loading={adding} />
        </Card>
      ) : (
        <>
          <Card>
            <Heading>Session type</Heading>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              <Chip label="Check-in (arrival)" selected={sessionType === 'checkin'} onPress={() => setSessionType('checkin')} />
              <Chip label="Check-out (departure)" selected={sessionType === 'checkout'} onPress={() => setSessionType('checkout')} />
            </View>
          </Card>

          <Card>
            <Heading>Department</Heading>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {departments.map(d => (
                <Chip
                  key={d}
                  label={d}
                  selected={d === department}
                  onPress={() => {
                    setDepartment(d);
                    setClassroomId(null);
                  }}
                />
              ))}
            </View>
          </Card>

          <Card>
            <Heading>Classroom</Heading>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {rooms.map(c => (
                <Chip key={c.classroomId} label={`${c.classroomId} · ${c.name}`} selected={c.classroomId === classroomId} onPress={() => setClassroomId(c.classroomId)} />
              ))}
            </View>
          </Card>

          <Card>
            <Heading>{sessionType === 'checkout' ? 'Check-out session' : 'Check-in session'}</Heading>
            <Text style={{ color: colors.text, fontSize: 15, marginBottom: spacing.sm }}>Starts: now ({fmt(start)})</Text>
            <Text style={{ color: colors.text, fontSize: 15 }}>Ends: {fmt(end)}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: spacing.md }}>
              <Pressable
                accessibilityLabel="Shorten session by 15 minutes"
                onPress={() => setMinutes(m => Math.max(MIN_MINUTES, m - 15))}
                style={stepper}>
                <Text style={stepperText}>−</Text>
              </Pressable>
              <Text style={{ flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '800', color: colors.primaryDark }}>
                {minutes} min
              </Text>
              <Pressable
                accessibilityLabel="Extend session by 15 minutes"
                onPress={() => setMinutes(m => Math.min(MAX_MINUTES, m + 15))}
                style={stepper}>
                <Text style={stepperText}>+</Text>
              </Pressable>
            </View>
          </Card>

          <Button title={sessionType === 'checkout' ? 'Start Check-out' : 'Start Attendance'} onPress={startSession} loading={busy} disabled={!classroomId} />
        </>
      )}
    </Screen>
  );
}

const stepper = {
  width: 52,
  height: 52,
  borderRadius: 14,
  backgroundColor: colors.primarySoft,
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
};
const stepperText = { fontSize: 26, fontWeight: '800' as const, color: colors.primary };
