"""
Clean inference for GlaViTU (optical + DEM) on a features pickle made by compile_features.py.

Does the same job as the authors' deploy.py, but never touches configs/data.py
(deploy.py imports it, and that file tries to open training H5 datasets you don't have).

Needs Keras 2 (TensorFlow < 2.16): the released weights are loaded the authors' way, by layer position.
"""
import argparse
import os
import pickle
import types

import numpy as np
import rasterio
import scipy.ndimage
from tqdm import tqdm

import keras
import models.mapping

PATCH = 384

# Only what the model builder needs from the data config - no dataset files involved.``
DATA_CFG = types.SimpleNamespace(
    input_shapes={"optical": (PATCH, PATCH, 6), "dem": (PATCH, PATCH, 2)},
    n_outputs=2,
)
MODEL_ARGS = {
    "last_activation": "softmax",
    "dropout": 0.0,
    "inference_dropout": False,
    "name": "GlaViTU",
    "use_deepsupervision": True,
}


def gaussian_kernel(size, mu=0, sigma=1):
    x, y = np.meshgrid(np.linspace(-1, 1, size), np.linspace(-1, 1, size))
    d = np.sqrt(x ** 2 + y ** 2)
    return np.exp(-(d - mu) ** 2 / 2 / sigma ** 2) / np.sqrt(2 / np.pi) / sigma


def apply_model(model, features, patch_size=PATCH, batch_size=4):
    """Sliding window (50% overlap), Gaussian-weighted blending of patch probabilities."""
    h, w, _ = features["optical"].shape
    acc = np.zeros((h, w, 2), np.float32)
    cnt = np.zeros((h, w, 1), np.float32)
    kernel = gaussian_kernel(patch_size)[..., None].astype(np.float32)
    keys = [k for k in features if k not in ("lat", "lon")]

    coords = [(r, c)
              for r in range(0, h - patch_size + 1, patch_size // 2)
              for c in range(0, w - patch_size + 1, patch_size // 2)]

    for i in tqdm(range(0, len(coords), batch_size), desc="inference"):
        chunk = coords[i:i + batch_size]
        batch = {k: np.stack([features[k][r:r + patch_size, c:c + patch_size, :]
                              for r, c in chunk]).astype(np.float32) for k in keys}
        probs = model.predict(batch, verbose=0)
        for (r, c), p in zip(chunk, probs):
            acc[r:r + patch_size, c:c + patch_size] += kernel * p
            cnt[r:r + patch_size, c:c + patch_size] += kernel
    return acc / np.maximum(cnt, 1e-8)


def shannon_confidence(p, eps=1e-6, n_classes=2):
    p = np.clip(p, eps, 1 - eps)
    return 1 - (-np.sum(p * np.log(p) / np.log(n_classes), axis=-1))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("input", help="features .pickle from compile_features.py")
    ap.add_argument("-o", "--output", default="gulkana_output")
    ap.add_argument("-w", "--weights", default="weights/glavitu_global_weights.h5")
    ap.add_argument("--smoothing", type=int, default=3, help="median filter size (0 = off)")
    ap.add_argument("--batch_size", type=int, default=4)
    args = ap.parse_args()

    os.makedirs(args.output, exist_ok=True)

    if not keras.__version__.startswith("2."):
        raise SystemExit(f"Keras {keras.__version__} found; this needs Keras 2 (TensorFlow < 2.16). "
                         "Run it with the Python 3.10 environment.")

    # GlaViTU returns (training model, inference model). They share layers, but only the training
    # model has the deep-supervision head, so the weights (saved from it) must be loaded onto IT;
    # then we predict with the inference model. (Loading onto the inference model directly gives
    # "expected 4 layers, found 5 saved layers".)
    train_model, model = models.mapping.GlaViTU(
        input_shapes=DATA_CFG.input_shapes, n_outputs=DATA_CFG.n_outputs, **MODEL_ARGS)
    train_model.load_weights(args.weights)   # by position; raises on any shape mismatch
    print("Weights loaded into all", len([l for l in train_model.layers if l.weights]), "weighted layers.")

    with open(args.input, "rb") as f:
        features, attrs = pickle.load(f)
    h, w = attrs["height"], attrs["width"]
    ph, pw = attrs["pad_height"], attrs["pad_width"]
    meta = attrs["meta"]
    print("optical", features["optical"].shape, "dem", features["dem"].shape)

    probs = apply_model(model, features, batch_size=args.batch_size)[ph:ph + h, pw:pw + w]
    pred = np.argmax(probs, axis=-1).astype(np.uint8)
    if args.smoothing:
        pred = scipy.ndimage.median_filter(pred, size=args.smoothing)
    conf = shannon_confidence(probs).astype(np.float32)

    meta.update(count=1, dtype="uint8")
    with rasterio.open(os.path.join(args.output, "outlines.tif"), "w", **meta) as dst:
        dst.write(pred, 1)
    meta.update(dtype="float32")
    with rasterio.open(os.path.join(args.output, "confidence.tif"), "w", **meta) as dst:
        dst.write(conf, 1)
    print(f"Saved {args.output}/outlines.tif and {args.output}/confidence.tif")