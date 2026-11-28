# On-device models

The faculty app bundles two TensorFlow Lite models. Both run **on the phone**; no face image ever leaves the device, only the 192-number embedding and the liveness trace.

| File | Purpose | Input | Output | SHA-256 |
|---|---|---|---|---|
| `face_embedding.tflite` | MobileFaceNet face embedding | `[1,112,112,3]` float32, RGB, `(x-127.5)/128` | `[1,192]` | `b67366e0…ac2847` |
| `anti_spoof.tflite` | MiniFASNet (scale 2.7) presentation-attack detector | `[1,80,80,3]` float32, **BGR**, raw 0–255 | `[1,3]`, index 1 = live | `5d573d20…49d4dd` |

Shapes are checked at app start-up (`src/ml/models.ts`); a wrong file shows an error instead of producing bad embeddings.

## Sources and licences (verify before production)

- `face_embedding.tflite` is the MobileFaceNet export shipped in the open-source repository `estebanuri/face_recognition`.
- `anti_spoof.tflite` is the MiniFASNet conversion shipped in `shubham0204/OnDevice-Face-Recognition-Android`, derived from minivision's *Silent-Face-Anti-Spoofing* (Apache-2.0).

I could not confirm each file's redistribution licence from this environment. **Check both licences, and decide whether these models meet your accuracy needs, before a production rollout.** To swap a model, keep the same input/output contract (or update `src/ml/embedding.ts`, `src/config.ts` and the backend `FACE_EMBEDDING_DIM`).

## Important

- Embeddings from different models are **not comparable**. If you change `face_embedding.tflite`, every faculty member must re-register.
- The embedding model runs on the **CPU** delegate on purpose, so the same person produces matching embeddings on different phones.
- These are general-purpose public models, not tuned to your cameras or population. Calibrate the match threshold (see the root README, "Calibrating face matching") and measure spoof detection with your own printed photos and screen replays before relying on it.
