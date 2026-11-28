import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import FaceCamera from './FaceCamera';
import { Button } from './ui';
import { ApiError } from '../api/client';
import type { Challenge, LivenessPayload } from '../api/endpoints';
import { ACTION_TEXT, LivenessRecorder, type LivenessAction, type TraceFrame } from '../ml/liveness';
import type { FaceSample } from '../ml/useFaceStream';
import { colors, radius, spacing } from '../theme';

type Props = {
  /** Must be referentially stable (useCallback). Called again on every retry: each challenge is single-use. */
  fetchChallenge: () => Promise<Challenge>;
  /** Sends the trace to the backend. Throw to show an error and allow a retry. */
  onResult: (payload: LivenessPayload) => Promise<void>;
  onCancel: () => void;
  /** Called when the failure can't be fixed by retrying here (e.g. identity ticket expired). */
  onFatal?: (e: ApiError) => void;
};

const MAX_RUN_MS = 25000; // server window is 30 s; stop early so the trace always fits
const MAX_FACE_LOST_MS = 500; // server rejects gaps over 700 ms
const MIN_EMBEDDINGS = 3;
const MAX_EMBEDDINGS = 6;

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

export default function LivenessCapture({ fetchChallenge, onResult, onCancel, onFatal }: Props) {
  const [phase, setPhase] = useState<'loading' | 'running' | 'submitting' | 'failed'>('loading');
  const [sequence, setSequence] = useState<LivenessAction[]>([]);
  const [step, setStep] = useState(0);
  const [hint, setHint] = useState('Look straight at the camera');
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [faceOk, setFaceOk] = useState(false);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const recorder = useRef<LivenessRecorder | null>(null);
  const challengeId = useRef('');
  const embeddings = useRef<number[][]>([]);
  const lastEmbedAt = useRef(0);
  const startedAt = useRef(0);
  const lastRecordedAt = useRef(0);
  const lastT = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    setError(null);
    (async () => {
      try {
        const c = await fetchChallenge();
        if (cancelled) {
          return;
        }
        challengeId.current = c.challengeId;
        recorder.current = new LivenessRecorder(c.sequence);
        embeddings.current = [];
        lastEmbedAt.current = 0;
        lastRecordedAt.current = 0;
        lastT.current = 0;
        startedAt.current = Date.now();
        setSequence(c.sequence);
        setStep(0);
        setHint('Look straight at the camera');
        setPhase('running');
      } catch (e) {
        if (!cancelled) {
          if (e instanceof ApiError && ['TICKET_EXPIRED', 'TICKET_INVALID'].includes(e.code) && onFatal) {
            onFatal(e);
            return;
          }
          setError(errorText(e));
          setPhase('failed');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, fetchChallenge, onFatal]);

  const fail = useCallback((message: string) => {
    if (phaseRef.current !== 'running') {
      return;
    }
    phaseRef.current = 'failed';
    setError(message);
    setPhase('failed');
  }, []);

  const finish = useCallback(async () => {
    const r = recorder.current;
    if (!r || phaseRef.current !== 'running') {
      return;
    }
    phaseRef.current = 'submitting';
    setPhase('submitting');
    try {
      await onResult({
        challengeId: challengeId.current,
        frames: r.frames,
        embeddings: embeddings.current.slice(0, MAX_EMBEDDINGS),
      });
    } catch (e) {
      if (e instanceof ApiError && ['TICKET_EXPIRED', 'TICKET_INVALID'].includes(e.code) && onFatal) {
        onFatal(e);
        return;
      }
      setError(errorText(e));
      setPhase('failed');
    }
  }, [onResult, onFatal]);

  const onSample = useCallback(
    (s: FaceSample) => {
      const r = recorder.current;
      if (phaseRef.current !== 'running' || !r) {
        return;
      }
      if (s.t - startedAt.current > MAX_RUN_MS) {
        fail('Time ran out. Please try again.');
        return;
      }

      setFaceOk(s.faceCount === 1);
      if (s.faceCount !== 1) {
        if (lastRecordedAt.current && s.t - lastRecordedAt.current > MAX_FACE_LOST_MS) {
          fail(s.faceCount === 0 ? 'Your face left the camera view. Please try again.' : 'Only one person may be in view. Please try again.');
        } else {
          setHint(s.faceCount === 0 ? 'Keep your face in the oval' : 'Only one person in view, please');
        }
        return;
      }

      // Server requires strictly increasing timestamps.
      const t = Math.max(s.t, lastT.current + 1);
      lastT.current = t;
      const frame: TraceFrame = { t, yaw: s.yaw, pitch: s.pitch, lEye: s.lEye, rEye: s.rEye, spoof: s.spoof };
      const res = r.feed(frame);
      if (res.broken) {
        fail('Tracking was interrupted. Please try again.');
        return;
      }
      lastRecordedAt.current = t;

      if (res.stepJustCompleted) {
        setStep(res.stepIndex);
      }

      // Identity continuity samples: only from near-neutral, eyes-open frames, spaced out.
      if (
        s.embedding &&
        embeddings.current.length < MAX_EMBEDDINGS &&
        Math.abs(s.yaw) < 10 &&
        Math.abs(s.pitch) < 8 &&
        s.lEye > 0.6 &&
        s.rEye > 0.6 &&
        t - lastEmbedAt.current > 900
      ) {
        embeddings.current.push(s.embedding);
        lastEmbedAt.current = t;
      }

      if (r.completed) {
        if (embeddings.current.length >= MIN_EMBEDDINGS) {
          finish();
        } else {
          setHint('Great! Look straight and hold still…');
        }
      } else if (res.needsNeutral) {
        setHint('Look straight at the camera');
      } else {
        setHint(ACTION_TEXT[r.sequence[res.stepIndex]]);
      }
    },
    [fail, finish],
  );

  return (
    <View style={styles.root}>
      <FaceCamera active={phase !== 'failed'} onSample={onSample} guide={faceOk ? 'good' : 'neutral'}>
        <View style={styles.top} pointerEvents="none">
          <Text style={styles.stepText}>
            {phase === 'running' ? `Step ${Math.min(step + 1, sequence.length)} of ${sequence.length}` : 'Liveness check'}
          </Text>
          <View style={styles.dots}>
            {sequence.map((a, i) => (
              <View key={`${a}-${i}`} style={[styles.dot, i < step && { backgroundColor: colors.success }, i === step && phase === 'running' && { backgroundColor: colors.white }]} />
            ))}
          </View>
        </View>

        <View style={styles.bottom}>
          {phase === 'loading' ? (
            <ActivityIndicator color={colors.white} size="large" />
          ) : phase === 'submitting' ? (
            <>
              <ActivityIndicator color={colors.white} size="large" />
              <Text style={styles.instruction}>Verifying…</Text>
            </>
          ) : phase === 'failed' ? (
            <>
              <Text style={[styles.instruction, { color: '#FECACA' }]}>{error}</Text>
              <View style={{ width: '100%', marginTop: spacing.md }}>
                <Button title="Try again" onPress={() => setAttempt(a => a + 1)} />
                <Button title="Cancel" variant="secondary" onPress={onCancel} />
              </View>
            </>
          ) : (
            <Text style={styles.instruction}>{hint}</Text>
          )}
        </View>
      </FaceCamera>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  top: { position: 'absolute', top: spacing.lg, left: 0, right: 0, alignItems: 'center' },
  stepText: { color: colors.white, fontSize: 16, fontWeight: '800', textShadowColor: '#000', textShadowRadius: 6 },
  dots: { flexDirection: 'row', marginTop: spacing.sm },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.35)', marginHorizontal: 5 },
  bottom: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    bottom: spacing.lg,
    backgroundColor: 'rgba(15,23,42,0.82)',
    borderRadius: radius.card,
    padding: spacing.md,
    alignItems: 'center',
    minHeight: 96,
    justifyContent: 'center',
  },
  instruction: { color: colors.white, fontSize: 22, fontWeight: '800', textAlign: 'center' },
});
