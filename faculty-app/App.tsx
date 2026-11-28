import React from 'react';
import { StatusBar } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import RootNavigator from './src/navigation/RootNavigator';
import { FlowProvider } from './src/state/FlowContext';

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <FlowProvider>
        <NavigationContainer>
          <RootNavigator />
        </NavigationContainer>
      </FlowProvider>
    </SafeAreaProvider>
  );
}
