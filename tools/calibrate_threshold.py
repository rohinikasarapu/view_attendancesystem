#!/usr/bin/env python3
"""
Calibrate FACE_MATCH_THRESHOLD for YOUR faculty population and cameras.

Usage:
  pip install ai-edge-litert opencv-python-headless numpy pillow
  python3 tools/calibrate_threshold.py PHOTO_DIR [--model faculty-app/assets/models/face_embedding.tflite]
  python3 tools/calibrate_threshold.py --selftest

PHOTO_DIR layout: one sub-folder per person, 5+ photos each, ideally captured with the SAME phones/lighting
the pilot will use (front camera, indoors). Need at least 20 people for a meaningful estimate.

It mirrors the app's preprocessing (square crop = face box * 1.25 -> 112x112 RGB -> (x-127.5)/128 ->
L2-normalise) and reports the cosine-similarity distributions for same-person (genuine) and
different-person (impostor) pairs, then suggests thresholds for target false-accept rates.

Face detection here is OpenCV's Haar cascade (rough). For best results use images that are already
tight face crops, or capture them from the app. Use --no-detect to skip detection for pre-cropped images.
"""
import argparse, os, sys, itertools
import numpy as np

CROP_SCALE, SIZE, MEAN, STD = 1.25, 112, 127.5, 128.0


def l2(v):
    return v / np.linalg.norm(v)


def load_embedder(path):
    try:
        from ai_edge_litert.interpreter import Interpreter
    except ImportError:
        from tflite_runtime.interpreter import Interpreter
    it = Interpreter(model_path=path)
    it.allocate_tensors()
    i, o = it.get_input_details()[0], it.get_output_details()[0]
    def embed(rgb112):
        x = ((rgb112.astype(np.float32) - MEAN) / STD)[None]
        it.set_tensor(i['index'], x)
        it.invoke()
        return l2(it.get_tensor(o['index'])[0].copy())
    return embed


def crop_face(img_rgb, detect):
    import cv2
    h, w = img_rgb.shape[:2]
    if detect:
        casc = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
        faces = casc.detectMultiScale(cv2.cvtColor(img_rgb, cv2.COLOR_RGB2GRAY), 1.1, 5, minSize=(60, 60))
        if len(faces) != 1:
            return None
        x, y, fw, fh = faces[0]
    else:
        x, y, fw, fh = 0, 0, w, h
    size = max(fw, fh) * CROP_SCALE
    cx, cy = x + fw / 2, y + fh / 2
    x0, y0 = int(round(cx - size / 2)), int(round(cy - size / 2))
    s = int(round(size))
    canvas = np.zeros((s, s, 3), np.uint8)
    sx0, sy0, sx1, sy1 = max(0, x0), max(0, y0), min(w, x0 + s), min(h, y0 + s)
    canvas[sy0 - y0:sy1 - y0, sx0 - x0:sx1 - x0] = img_rgb[sy0:sy1, sx0:sx1]
    return cv2.resize(canvas, (SIZE, SIZE), interpolation=cv2.INTER_AREA)


def analyse(embs):
    """embs: dict person -> (n, d) array of L2-normalised embeddings."""
    gen, imp = [], []
    people = list(embs)
    for p in people:
        gen += [float(a @ b) for a, b in itertools.combinations(embs[p], 2)]
    for p, q in itertools.combinations(people, 2):
        imp += (embs[p] @ embs[q].T).ravel().tolist()
    gen, imp = np.array(gen), np.array(imp)
    print(f"people: {len(people)}   genuine pairs: {len(gen)}   impostor pairs: {len(imp)}")
    pct = lambda a, q: float(np.percentile(a, q))
    print(f"genuine  mean {gen.mean():.3f}  p5 {pct(gen,5):.3f}  p1 {pct(gen,1):.3f}  min {gen.min():.3f}")
    print(f"impostor mean {imp.mean():.3f}  p95 {pct(imp,95):.3f}  p99.9 {pct(imp,99.9):.3f}  max {imp.max():.3f}")
    print("\n  target FAR   threshold   genuine accept rate (TAR)")
    out = {}
    for far in (1e-2, 1e-3, 1e-4):
        if len(imp) * far < 1:
            print(f"  {far:>9g}   (need more data: {int(1/far)}+ impostor pairs)")
            continue
        thr = float(np.quantile(imp, 1 - far))
        tar = float((gen >= thr).mean())
        out[far] = (thr, tar)
        print(f"  {far:>9g}   {thr:9.3f}   {tar*100:6.1f}%")
    print("\nSet FACE_MATCH_THRESHOLD at (or above) the FAR 1e-3 value, then check TAR is acceptable (>95%).")
    print("1:N identification across the whole faculty is stricter than pairwise; keep FACE_MATCH_MARGIN >= 0.05.")
    return gen, imp, out


def selftest():
    rng = np.random.default_rng(1)
    d = 192
    embs = {}
    for p in range(40):
        base = l2(rng.normal(size=d))
        embs[f"p{p}"] = np.array([l2(base + 0.45 * l2(rng.normal(size=d))) for _ in range(6)])
    gen, imp, out = analyse(embs)
    assert gen.mean() > 0.7 and abs(imp.mean()) < 0.05, "synthetic clusters should separate"
    assert 1e-3 in out and out[1e-3][1] > 0.8
    print("\nselftest OK (statistics code only; this is synthetic data, not a calibration)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('photos', nargs='?')
    ap.add_argument('--model', default=os.path.join(os.path.dirname(__file__), '..', 'faculty-app', 'assets', 'models', 'face_embedding.tflite'))
    ap.add_argument('--no-detect', action='store_true')
    ap.add_argument('--selftest', action='store_true')
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    if not a.photos:
        ap.error('PHOTO_DIR required (or --selftest)')
    from PIL import Image
    embed = load_embedder(a.model)
    embs, skipped = {}, 0
    for person in sorted(os.listdir(a.photos)):
        d = os.path.join(a.photos, person)
        if not os.path.isdir(d):
            continue
        vecs = []
        for f in sorted(os.listdir(d)):
            try:
                img = np.array(Image.open(os.path.join(d, f)).convert('RGB'))
            except Exception:
                continue
            c = crop_face(img, not a.no_detect)
            if c is None:
                skipped += 1
                continue
            vecs.append(embed(c))
        if len(vecs) >= 3:
            embs[person] = np.array(vecs)
    print(f"usable people: {len(embs)}   photos skipped (no single face): {skipped}")
    if len(embs) < 20:
        sys.exit("Need at least 20 people with 3+ usable photos each for a meaningful calibration.")
    analyse(embs)


if __name__ == '__main__':
    main()
