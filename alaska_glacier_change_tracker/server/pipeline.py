"""The one-click pipeline: make sure packages/<glacier>/<year>/ exists locally, doing as little work as possible.

Order of attempts (cheapest first):
    1. package already on local disk                      -> nothing to do
    2. package in the DagsHub bucket                      -> download it
    3. otherwise compute it:
         fetch (skipped if data/raw/<glacier>/<year>/optical.tif exists)
         -> compile_features + GlaViTU inference + polygonise      (Python 3.10 / TF env)
         -> clean_tiny_polygon.py -> clipping.py                   (writes the 4 package files)
         -> enrich meta.json -> move into packages/ -> upload to DagsHub in the background

Every heavy step is a SUBPROCESS, so the API process never imports TensorFlow, Earth Engine or GDAL-heavy code.
"""
import functools
import hashlib
import json
import logging
import shutil
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from . import config, storage
from .catalog import catalog

from huggingface_hub import hf_hub_download

log = logging.getLogger("pipeline")
SetStep = Callable[[str], None]


class PipelineError(RuntimeError):
    """A step failed in a way the user should see (it ends up in the job's `error` field)."""


# ---- subprocess helper ---------------------------------------------------------------
def _tail(path, n: int = 12) -> str:
    try:
        return "".join(Path(path).read_text(errors="replace").splitlines(keepends=True)[-n:]).strip()
    except OSError:
        return ""


def _run(cmd, cwd, log_file, timeout) -> None:
    cmd = [str(c) for c in cmd]
    name = Path(cmd[1]).name
    log_file.write(f"\n$ {' '.join(cmd)}\n")
    log_file.flush()
    try:
        proc = subprocess.run(cmd, cwd=str(cwd), stdout=log_file, stderr=subprocess.STDOUT, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise PipelineError(f"{name} timed out after {timeout}s")
    if proc.returncode != 0:
        raise PipelineError(f"{name} failed (exit {proc.returncode}). Last output:\n{_tail(log_file.name)}")


#  steps
def _fetch(glacier: str, year: int, log_file) -> Path:
    raw = config.RAW_DIR / glacier
    optical = raw / str(year) / "optical.tif"
    static = raw / "static"
    have_static = (static / "elevation.tif").exists() and (static / "slope.tif").exists()
    if optical.exists() and have_static:
        return optical                                       # already fetched: skip Earth Engine entirely

    _run([config.PY_FETCH, "src/gee/fetch_rasters.py", "fetch",
          "--config", config.GLACIERS_YAML, "--glacier", glacier, "--years", year, "--out", config.RAW_DIR],
         config.PROJECT_DIR, log_file, config.TIMEOUT_FETCH)

    # fetch_rasters.py catches its own errors and still exits 0, so the exit code proves nothing:
    # check for the actual output instead.
    if not optical.exists():
        manifest = raw / str(year) / "manifest.json"
        status = json.loads(manifest.read_text()).get("status") if manifest.exists() else "unknown"
        if status == "no_scenes":
            raise PipelineError(f"No usable Landsat scenes for {glacier} {year} (season/cloud filter)")
        raise PipelineError(f"Earth Engine fetch produced no optical.tif for {glacier} {year} (status: {status})")
    if not (static / "elevation.tif").exists():
        raise PipelineError(f"Static DEM missing for {glacier}")
    return optical


def _infer(glacier: str, optical: Path, work: Path, log_file) -> Path:
    static = config.RAW_DIR / glacier / "static"
    feats, out = work / "features.pickle", work / "inference"
    ml = dict(cwd=config.GLAVITU_DIR, log_file=log_file, timeout=config.TIMEOUT_ML)
    _run([config.PY_ML, "compile_features.py", "--optical", optical, "--elevation", static / "elevation.tif",
          "--slope", static / "slope.tif", "--output", feats], **ml)
    _run([config.PY_ML, "run_clean_inference.py", feats, "-o", out, "-w", _resolve_weights(),
          "--smoothing", config.SMOOTHING, "--batch_size", config.BATCH_SIZE], **ml)
    _run([config.PY_ML, "utils/geo/polygonise.py", out / "outlines.tif", out / "glacier.shp"], **ml)
    feats.unlink(missing_ok=True)                            # hundreds of MB we no longer need
    return out


def _clean(infer_dir: Path, work: Path, log_file) -> Path:
    out = work / "clean"
    _run([config.PY_ML, "src/clipping/clean_tiny_polygon.py", "--input", infer_dir / "glacier.shp",
          "--output-dir", out, "--min-area-m2", config.MIN_AREA_M2],
         config.PROJECT_DIR, log_file, config.TIMEOUT_ML)
    return out


def _clip(glacier: str, year: int, clean_dir: Path, infer_dir: Path, work: Path, log_file) -> Path:
    pkg = work / "package"
    _run([config.PY_ML, "src/clipping/clipping.py", "--glacier", glacier, "--year", year,
          "--pred", clean_dir / "glacier_clean.shp", "--confidence", infer_dir / "confidence.tif",
          "--elevation", config.RAW_DIR / glacier / "static" / "elevation.tif",
          "--rgi-file", config.RGI_FILE, "--config", config.GLACIERS_YAML,
          "--buffer-m", config.CLIP_BUFFER_M, "--out-dir", pkg],
         config.PROJECT_DIR, log_file, config.TIMEOUT_ML)
    return pkg


def _ortho(glacier: str, optical: Path, pkg: Path, log_file) -> None:
    stretch_file = config.RAW_DIR / glacier / "static" / "stretch.json"
    cmd = [config.PY_ML, "src/clipping/make_ortho.py", "--optical", optical,
           "--like", pkg / "elevation.tif", "--out", pkg / "ortho.jpg"]
    if stretch_file.exists():                      # later years: reuse the glacier's stretch
        s = json.loads(stretch_file.read_text())
        cmd += ["--lo", s["lo"], "--hi", s["hi"]]
    _run(cmd, config.PROJECT_DIR, log_file, config.TIMEOUT_ML)
    if not stretch_file.exists():                  # first year: its values become the reference
        s = json.loads((pkg / "ortho.jpg.stretch.json").read_text())
        stretch_file.write_text(json.dumps({"lo": s["lo"], "hi": s["hi"]}))


# ---- provenance for meta.json ----------------------------------------------------------------
@functools.lru_cache(maxsize=1)
def _weights_sha256():
    try:
        h = hashlib.sha256()
        with open(_resolve_weights(), "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        return h.hexdigest()
    except OSError:
        return None

@functools.lru_cache(maxsize=1)
def _resolve_weights() -> Path:
    if config.HF_MODEL_REPO:
        return Path(
            hf_hub_download(
                repo_id=config.HF_MODEL_REPO,
                filename=config.HF_MODEL_FILENAME,
                token=config.HF_TOKEN,
            )
        )

    if config.WEIGHTS.is_file():
        return config.WEIGHTS

    raise PipelineError(
        "Model weights not found: configure HF_MODEL_REPO or WEIGHTS."
    )


def _git_commit(path):
    try:
        out = subprocess.run(["git", "-C", str(path), "rev-parse", "--short", "HEAD"],
                             capture_output=True, text=True, timeout=10)
        return out.stdout.strip() or None
    except (OSError, subprocess.SubprocessError):
        return None


def _quality_flags(manifest: dict) -> list:
    """Cheap, explainable flags. Heuristics, not verdicts: researchers decide what to trust."""
    flags = []
    if "LE07" in manifest.get("sensors", []):
        flags.append("landsat7_slc_off")
    n = manifest.get("n_scenes")
    if n is not None and n < 2:
        flags.append("single_scene")
    if manifest.get("valid_fraction", 1.0) < 0.9:
        flags.append("low_valid_fraction")
    return flags


def _finalize(glacier: str, year: int, pkg: Path, clean_dir: Path, t0: float) -> None:
    """clipping.py wrote the geospatial results; add everything else a researcher needs to reproduce them."""
    missing = [f for f in storage.FILES if not (pkg / f).exists()]
    if missing:
        raise PipelineError(f"clipping.py did not write: {', '.join(missing)}")

    core = json.loads((pkg / "meta.json").read_text())
    clean_stats = json.loads((clean_dir / "clean_stats.json").read_text())
    manifest_path = config.RAW_DIR / glacier / str(year) / "manifest.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
    imagery = {k: v for k, v in manifest.items() if k not in ("glacier", "year")}
    texture = json.loads((pkg / "ortho.jpg.stretch.json").read_text())   # new

    meta = {
        "schema_version": core["schema_version"],
        "glacier": core["glacier"],
        "year": core["year"],
        "results": core["results"],
        "rgi": core["rgi"],
        "quality": {"flags": _quality_flags(manifest), "warnings": manifest.get("warnings", [])},
        "imagery": imagery,
        "texture" : texture,
        "model": {
            "name": config.MODEL_NAME,
            "weights_file": config.WEIGHTS.name,
            "weights_sha256": _weights_sha256(),
            "glavitu_commit": _git_commit(config.GLAVITU_DIR),
            "patch_px": config.PATCH_PX,
            "median_smoothing": config.SMOOTHING,
            "input_pixel_size_m": config.PIXEL_SIZE_M,
        },
        "postprocessing": {**clean_stats, **core["postprocessing"]},
        "grid": core["grid"],
        "software": core["software"],
        "processing": {
            "processed_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "runtime_s": round(time.time() - t0, 1),
            "pipeline_commit": _git_commit(config.PROJECT_DIR),
        },
        "files": list(storage.FILES),
    }
    (pkg / "meta.json").write_text(json.dumps(meta, indent=2))


def _publish(pkg: Path, glacier: str, year: int) -> None:
    final = storage.local_dir(glacier, year)
    final.parent.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(final, ignore_errors=True)
    shutil.move(str(pkg), str(final))                        # one rename: the year is never half-visible
    meta = json.loads((final / "meta.json").read_text())
    catalog.set_ready(glacier, year, meta, synced=False)
    storage.upload_async(glacier, year, on_synced=lambda: catalog.set_synced(glacier, year))


# ---- entry point ------------------------------------------------------------------------------
def ensure_package(glacier: str, year: int, set_step: SetStep) -> str:
    """Returns where the package came from: "local" | "dagshub" | "computed". Raises on failure."""
    if storage.local_ready(glacier, year):
        return "local"

    set_step("checking_cache")
    try:
        in_bucket = storage.remote_has(glacier, year)
    except Exception:
        # Bucket unreachable or credentials wrong: log it loudly, then compute instead of failing the user.
        log.exception("DagsHub check failed; falling back to computing %s %s", glacier, year)
        in_bucket = False
    if in_bucket:
        set_step("downloading")
        storage.download_package(glacier, year)
        meta = json.loads((storage.local_dir(glacier, year) / "meta.json").read_text())
        catalog.set_ready(glacier, year, meta, synced=True)
        return "dagshub"

    t0 = time.time()
    work = config.WORK_DIR / glacier / str(year)
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True)
    config.LOG_DIR.mkdir(parents=True, exist_ok=True)
    with open(config.LOG_DIR / f"{glacier}_{year}.log", "w") as log_file:
        set_step("fetching")
        optical = _fetch(glacier, year, log_file)
        set_step("inferring")
        infer_dir = _infer(glacier, optical, work, log_file)
        set_step("cleaning")
        clean_dir = _clean(infer_dir, work, log_file)
        set_step("clipping")
        pkg = _clip(glacier, year, clean_dir, infer_dir, work, log_file)
        set_step("texturing")
        _ortho(glacier, optical, pkg, log_file)
        _finalize(glacier, year, pkg, clean_dir, t0)
        _publish(pkg, glacier, year)
    shutil.rmtree(work, ignore_errors=True)                  # kept on failure so you can inspect it
    return "computed"
