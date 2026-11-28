import React, { useEffect } from 'react';
import { Animated, BackHandler, Easing, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Button, Card, Screen } from '../components/ui';
import type { RootStackParamList } from '../navigation/types';
import { useFlow } from '../state/FlowContext';
import { colors, spacing } from '../theme';

const Row = ({ label, value }: { label: string; value: string }) => (
  <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8 }}>
    <Text style={{ color: colors.muted, fontWeight: '600' }}>{label}</Text>
    <Text style={{ color: colors.text, fontWeight: '700', flexShrink: 1, textAlign: 'right', marginLeft: spacing.md }}>{value}</Text>
  </View>
);

export default function SuccessScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'Success'>) {
  const { attendance: a, alreadyMarked, action } = route.params;
  const isOut = action === 'checkout';
  const { clearSession } = useFlow();
  const scale = React.useRef(new Animated.Value(0.3)).current;

  useEffect(() => {
    Animated.spring(scale, { toValue: 1, friction: 5, useNativeDriver: true, easing: Easing.out(Easing.ease) } as never).start();
  }, [scale]);

  const done = React.useCallback(() => {
    clearSession();
    navigation.popToTop();
  }, [clearSession, navigation]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      done();
      return true;
    });
    return () => sub.remove();
  }, [done]);

  const when = new Date(a.checkInTime);
  const tone = alreadyMarked ? colors.warning : colors.success;
  return (
    <Screen>
      <View style={{ alignItems: 'center', marginVertical: spacing.lg }}>
        <Animated.View
          style={{
            width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center', transform: [{ scale }],
            backgroundColor: alreadyMarked ? colors.warningSoft : colors.successSoft,
          }}>
          <Text style={{ fontSize: 48, color: tone }}>{alreadyMarked ? '!' : '✓'}</Text>
        </Animated.View>
        <Text style={{ fontSize: 22, fontWeight: '900', color: tone, marginTop: spacing.md, textAlign: 'center' }}>
          {isOut
            ? alreadyMarked ? 'Check-out Already Marked.' : 'Check-out Successfully Marked!'
            : alreadyMarked ? 'Attendance Already Marked.' : 'Attendance Successfully Marked!'}
        </Text>
      </View>
      <Card>
        <Row label="Faculty name" value={a.facultyName} />
        <Row label="Faculty ID" value={a.facultyId} />
        <Row label="Department" value={a.department} />
        <Row label="Classroom" value={a.classroomId} />
        <Row label="Date" value={a.attendanceDate} />
        <Row label="Check-in time" value={when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} />
        {a.checkOutTime ? (
          <Row label="Check-out time" value={new Date(a.checkOutTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} />
        ) : null}
        {a.workMinutes != null ? (
          <Row label="Time on campus" value={`${Math.floor(a.workMinutes / 60)} h ${a.workMinutes % 60} min`} />
        ) : null}
        <Row label="Status" value={a.status} />
      </Card>
      <Button title="Done" onPress={done} />
    </Screen>
  );
}
