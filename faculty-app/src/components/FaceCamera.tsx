import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Camera, useCameraDevice } from 'react-native-vision-camera';
import { Loading } from './ui';
import { useFaceStream, type FaceSample } from '../ml/useFaceStream';
import { useFlow } from '../state/FlowContext';
import { colors } from '../theme';

type Props = {
  active: boolean;
  onSample: (s: FaceSample) => void;
  children?: React.ReactNode;
  /** Colour of the oval guide: neutral, good or bad. */
  guide?: 'neutral' | 'good' | 'bad';
};

/** Front camera preview with the face-analysis pipeline attached and a face-position oval. */
export default function FaceCamera({ active, onSample, children, guide = 'neutral' }: Props) {
  const { models } = useFlow();
  const device = useCameraDevice('front');
  const output = useFaceStream(models, onSample);

  if (!device) {
    return <Loading label="Opening front camera…" />;
  }
  const ring = guide === 'good' ? colors.success : guide === 'bad' ? colors.danger : colors.white;
  return (
    <View style={styles.root}>
      <Camera style={StyleSheet.absoluteFill} device={device} isActive={active} outputs={[output]} />
      <View pointerEvents="none" style={styles.ovalWrap}>
        <View style={[styles.oval, { borderColor: ring }]} />
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  ovalWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  oval: { width: '68%', aspectRatio: 0.78, borderRadius: 999, borderWidth: 4 },
});
