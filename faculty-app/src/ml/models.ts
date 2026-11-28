import { useTensorflowModel, TensorflowModel } from 'react-native-fast-tflite';
import { EMBEDDING_CONFIG } from './embedding';
import { ANTI_SPOOF } from '../config';

export type LoadedModels = {
  status: 'loading' | 'ready' | 'error';
  error?: string;
  embedding?: TensorflowModel;
  antiSpoof?: TensorflowModel;
};

/**
 * Loads both on-device models (bundled in assets/models) and checks their tensor shapes against what the
 * rest of the pipeline assumes, so a wrong model file fails loudly at start-up instead of producing
 * embeddings the backend would reject (or, worse, silently mis-recognise).
 *
 * The delegate list is empty on purpose = CPU only. GPU/NNAPI delegates can change floating-point
 * results slightly, and the same person must produce matching embeddings on different phones.
 */
export function useModels(): LoadedModels {
  const emb = useTensorflowModel(require('../../assets/models/face_embedding.tflite'), []);
  const spoof = useTensorflowModel(require('../../assets/models/anti_spoof.tflite'), []);

  if (emb.state === 'error' || spoof.state === 'error') {
    const err = emb.state === 'error' ? emb.error : spoof.state === 'error' ? spoof.error : undefined;
    return { status: 'error', error: `Could not load the face models: ${err?.message ?? 'unknown error'}` };
  }
  if (emb.state !== 'loaded' || spoof.state !== 'loaded') {
    return { status: 'loading' };
  }

  const eIn = emb.model.inputs[0]?.shape ?? [];
  const eOut = emb.model.outputs[0]?.shape ?? [];
  if (eIn.join('x') !== `1x${EMBEDDING_CONFIG.INPUT}x${EMBEDDING_CONFIG.INPUT}x3` || eOut[eOut.length - 1] !== EMBEDDING_CONFIG.DIM) {
    return {
      status: 'error',
      error: `Face embedding model has shape ${eIn.join('x')} -> ${eOut.join('x')}, expected 1x${EMBEDDING_CONFIG.INPUT}x${EMBEDDING_CONFIG.INPUT}x3 -> ${EMBEDDING_CONFIG.DIM}.`,
    };
  }
  const sIn = spoof.model.inputs[0]?.shape ?? [];
  if (sIn.join('x') !== `1x${ANTI_SPOOF.INPUT}x${ANTI_SPOOF.INPUT}x3`) {
    return { status: 'error', error: `Anti-spoof model has input shape ${sIn.join('x')}, expected 1x${ANTI_SPOOF.INPUT}x${ANTI_SPOOF.INPUT}x3.` };
  }
  return { status: 'ready', embedding: emb.model, antiSpoof: spoof.model };
}
