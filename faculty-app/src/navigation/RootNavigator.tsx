import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import DataDeletedScreen from '../screens/DataDeletedScreen';
import DiagnosticsScreen from '../screens/DiagnosticsScreen';
import EnrollScreen from '../screens/EnrollScreen';
import IdentifyScreen from '../screens/IdentifyScreen';
import LivenessScreen from '../screens/LivenessScreen';
import RegisterScreen from '../screens/RegisterScreen';
import RegistrationDoneScreen from '../screens/RegistrationDoneScreen';
import ScanQrScreen from '../screens/ScanQrScreen';
import SuccessScreen from '../screens/SuccessScreen';
import WelcomeScreen from '../screens/WelcomeScreen';
import { colors } from '../theme';
import type { RootStackParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function RootNavigator() {
  return (
    <Stack.Navigator
      initialRouteName="Welcome"
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.white,
        headerTitleStyle: { fontWeight: '800' },
        contentStyle: { backgroundColor: colors.background },
      }}>
      <Stack.Screen name="Welcome" component={WelcomeScreen} options={{ headerShown: false }} />
      <Stack.Screen name="Register" component={RegisterScreen} options={{ title: 'Register' }} />
      <Stack.Screen name="Enroll" component={EnrollScreen} options={{ title: 'Register your face' }} />
      <Stack.Screen name="RegistrationDone" component={RegistrationDoneScreen} options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="Identify" component={IdentifyScreen} options={{ title: 'Mark attendance' }} />
      <Stack.Screen name="Liveness" component={LivenessScreen} options={{ title: 'Liveness check', gestureEnabled: false }} />
      <Stack.Screen name="ScanQr" component={ScanQrScreen} options={{ title: 'Scan QR', gestureEnabled: false }} />
      <Stack.Screen name="Success" component={SuccessScreen} options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="DataDeleted" component={DataDeletedScreen} options={{ headerShown: false }} />
      <Stack.Screen name="Diagnostics" component={DiagnosticsScreen} options={{ title: 'Camera diagnostics' }} />
    </Stack.Navigator>
  );
}
