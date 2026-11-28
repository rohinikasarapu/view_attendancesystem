module.exports = {
  presets: ['module:@react-native/babel-preset'],
  // Required so 'worklet' functions (frame processing) are compiled for the worklet runtime.
  plugins: ['react-native-worklets/plugin'],
};
