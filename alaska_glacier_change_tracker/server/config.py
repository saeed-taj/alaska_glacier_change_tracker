"""Every path and tunable in one place.

Override anything with an environment variable (or a .env file in the folder where you start uvicorn).
Other modules read these as `config.NAME` at call time, so tests can monkeypatch them.
"""
import os
import sys
from datetime import date
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()


def _path(name: str, default) -> Path:
    return Path(os.environ.get(name, str(default))).expanduser().resolve()

# ---- where things live -------------------------------------------------------
PROJECT_DIR = _path("PROJECT_DIR", Path(__file__).resolve().parents[1])        # folder that contains server/, src/, config/, data/
GLAVITU_DIR = _path("GLAVITU_DIR", PROJECT_DIR.parent / "scalable_glacier_mapping")   # authors' repo (sibling folder) + your run_clean_inference.py
GLACIERS_YAML = _path("GLACIERS_YAML", PROJECT_DIR / "config" / "glaciers.yaml")
RGI_FILE = _path("RGI_FILE", PROJECT_DIR / "data" / "reference" / "rgi7_alaska_targets.gpkg")
WEIGHTS = _path("WEIGHTS", GLAVITU_DIR / "weights" / "glavitu_global_weights.h5")

RAW_DIR = PROJECT_DIR / "data" / "raw"          # fetch_rasters.py output (optical per year + static DEM)
PACKAGES_DIR = PROJECT_DIR / "packages"         # final per-year packages served to the frontend
WORK_DIR = PROJECT_DIR / "work"                 # scratch space, one folder per running job
LOG_DIR = PROJECT_DIR / "logs"
CATALOG_FILE = PROJECT_DIR / "data" / "catalog.json"

# ---- which Python runs what --------------------------------------------------
# PY_ML must be the Python 3.10 / TensorFlow < 2.16 environment. PY_FETCH needs earthengine-api.
# Simplest: install earthengine-api into the 3.10 env too and point both variables at it.
PY_FETCH = os.environ.get("PY_FETCH", sys.executable)
PY_ML = os.environ.get("PY_ML", sys.executable)

# connecting to the hugging face to fetch the model weights while inference
HF_MODEL_REPO = os.environ.get("HF_MODEL_REPO")
HF_MODEL_FILENAME = os.environ.get(
    "HF_MODEL_FILENAME", "glavitu_global_weights.h5"
)
HF_TOKEN = os.environ.get("HF_TOKEN")  # needed only for a private repo


TIMEOUT_FETCH = int(os.environ.get("TIMEOUT_FETCH", 30 * 60))   # seconds
TIMEOUT_ML = int(os.environ.get("TIMEOUT_ML", 90 * 60))

# ---- pipeline parameters (all of them are written into every meta.json) -----
MODEL_NAME = "GlaViTU (global weights)"
PIXEL_SIZE_M = 10
PATCH_PX = 384
SMOOTHING = 3
BATCH_SIZE = 4
MIN_AREA_M2 = 5000
CLIP_BUFFER_M = 1000   # initially 100 and wasn't gives good visuals so, trying 1000

MIN_YEAR = int(os.environ.get("MIN_YEAR", 2003))
MAX_YEAR = date.today().year

# ---- DagsHub bucket ------------------------------------------------------------
DAGSHUB_REPO = os.environ.get("DAGSHUB_REPO", "saeed-taj/glacier_inference_cache")
BUCKET = DAGSHUB_REPO.split("/")[-1]

CORS_ORIGINS = os.environ.get("CORS_ORIGINS", "http://localhost:5173").split(",")