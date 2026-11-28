import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '../auth/AuthContext';
import { Loading } from '../components/ui';
import AddFacultyScreen from '../screens/AddFacultyScreen';
import ApprovalsScreen from '../screens/ApprovalsScreen';
import HomeScreen from '../screens/HomeScreen';
import LoginScreen from '../screens/LoginScreen';
import QRDisplayScreen from '../screens/QRDisplayScreen';
import SessionSetupScreen from '../screens/SessionSetupScreen';
import { colors } from '../theme';
import type { RootStackParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function RootNavigator() {
  const { loading, token } = useAuth();

  if (loading) {
    return <Loading label="Starting…" />;
  }

  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.white,
        headerTitleStyle: { fontWeight: '800' },
        contentStyle: { backgroundColor: colors.background },
      }}>
      {token ? (
        <>
          <Stack.Screen name="Home" component={HomeScreen} options={{ title: 'QR Display' }} />
          <Stack.Screen name="SessionSetup" component={SessionSetupScreen} options={{ title: 'Start session' }} />
          <Stack.Screen
            name="QRDisplay"
            component={QRDisplayScreen}
            options={{ headerShown: false, gestureEnabled: false }}
          />
          <Stack.Screen name="Approvals" component={ApprovalsScreen} options={{ title: 'Faculty approvals' }} />
          <Stack.Screen name="AddFaculty" component={AddFacultyScreen} options={{ title: 'Add faculty' }} />
        </>
      ) : (
        <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
      )}
    </Stack.Navigator>
  );
}
