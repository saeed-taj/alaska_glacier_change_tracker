"""Create a visual orthophoto (ortho.jpg) from the 6-band optical.tif.

Uses the clipped elevation.tif as the target grid so the texture lines up
pixel-for-pixel with the 3D mesh.
"""
import argparse
import json
from pathlib import Path

import numpy as np
import rasterio
from rasterio.warp import reproject, Resampling
from PIL import Image, ImageFilter, ImageEnhance


def make_ortho(
    optical: Path,
    like: Path,
    out: Path,
    rgb_bands: str = "3,2,1",
    lo: float | None = None,
    hi: float | None = None,
    gamma: float = 0.85,
    max_px: int = 4096,
    saturation: float = 1.15,
) -> dict:
    with rasterio.open(like) as ref:
        H, W = ref.height, ref.width
        dst_tf, dst_crs = ref.transform, ref.crs

    band_idxs = [int(x) for x in rgb_bands.split(",")]
    if len(band_idxs) != 3:
        raise ValueError("--rgb-bands must be three 1-based indices, e.g. 3,2,1")

    rgb = np.zeros((3, H, W), np.float32)

    with rasterio.open(optical) as src:
        if src.count < max(band_idxs):
            raise ValueError(f"{optical} has only {src.count} bands, need at least {max(band_idxs)}")
        for i, b in enumerate(band_idxs):
            reproject(
                source=rasterio.band(src, b),
                destination=rgb[i],
                src_transform=src.transform,
                src_crs=src.crs,
                dst_transform=dst_tf,
                dst_crs=dst_crs,
                resampling=Resampling.cubic,
                src_nodata=0,
                dst_nodata=0
            )

    # valid = any band > 0 (GEE unmask(0))
    valid = np.any(rgb > 1e-6, axis=0) & np.all(np.isfinite(rgb), axis=0)

    if not valid.any():
        raise ValueError("no valid pixels after reproject – check optical vs elevation extent")

    if lo is None or hi is None:
        lo, hi = np.percentile(rgb[:, valid], [2.0, 98.0])

    # stretch + gamma
    img = np.clip((rgb - lo) / (hi - lo + 1e-8), 0, 1)
    img = img ** gamma
    img[:, ~valid] = 0.12          # dark neutral for gaps

    # HWC uint8
    arr = (np.transpose(img, (1, 2, 0)) * 255).astype(np.uint8)
    im = Image.fromarray(arr)

    if max(im.size) > max_px:
        im.thumbnail((max_px, max_px), Image.Resampling.LANCZOS)

    # mild sharpen + slight saturation boost (helps snow/rock separation)
    im = im.filter(ImageFilter.UnsharpMask(radius=1.1, percent=55, threshold=2))
    if saturation != 1.0:
        im = ImageEnhance.Color(im).enhance(saturation)

    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    im.save(out, quality=92, optimize=True, subsampling=0)

    meta = {
        "lo": float(lo),
        "hi": float(hi),
        "gamma": float(gamma),
        "saturation": float(saturation),
        "rgb_bands": rgb_bands,
        "size": list(im.size),
    }
    (out.with_suffix(out.suffix + ".stretch.json")).write_text(json.dumps(meta, indent=2))
    return meta


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--optical", required=True)
    p.add_argument("--like", required=True, help="clipped elevation.tif (target grid)")
    p.add_argument("--out", required=True, help="ortho.jpg")
    p.add_argument("--rgb-bands", default="3,2,1")
    p.add_argument("--lo", type=float, default=None)
    p.add_argument("--hi", type=float, default=None)
    p.add_argument("--gamma", type=float, default=0.85)
    p.add_argument("--max-px", type=int, default=4096)
    p.add_argument("--saturation", type=float, default=1.15)
    a = p.parse_args()

    m = make_ortho(
        Path(a.optical), Path(a.like), Path(a.out),
        rgb_bands=a.rgb_bands, lo=a.lo, hi=a.hi,
        gamma=a.gamma, max_px=a.max_px, saturation=a.saturation,
    )
    print("wrote", a.out, m)