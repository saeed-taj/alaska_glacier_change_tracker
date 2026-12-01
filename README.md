# Alaska Glacier Change Tracker

An on-demand workflow and web application for exploring glacier outlines and terrain across years. The project combines Landsat imagery retrieval through Google Earth Engine, GlaViTU inference, geospatial post-processing, a FastAPI backend, and a React/Cesium frontend.

The repository is a monorepo: clone it once to get the application, inference source, and frontend. Model weights are not stored in Git; the backend downloads them from Hugging Face when inference is first requested.

![Project pipeline](alaska_glacier_change_tracker/assets/image.png)

## Project status

- The backend is configured for Gulkana, Wolverine, and Mendenhall glaciers.
- The frontend is implemented and can run against the API or in mock mode.
- The full 2003–present time series has not been generated and scientifically reviewed for every glacier.
- Area and overlap comparisons against RGI v7 are reference checks, not proof of year-specific ground truth or validated glacier change.

![Project prototype](alaska_glacier_change_tracker/assets/image_03.png)

## Repository layout

```text
.
├── alaska_glacier_change_tracker/  # FastAPI app, processing pipeline, config, tests and data
├── scalable_glacier_mapping/       # GlaViTU inference source and project adapter
├── glacier-frontend/
│   └── glacier-frontend/           # React, Vite, TypeScript and Cesium app
├── README.md
└── .gitignore
```

Keep the three project directories as siblings. The backend defaults to finding `scalable_glacier_mapping/` next to `alaska_glacier_change_tracker/`. Do not move the inference directory without updating `GLAVITU_DIR`.

## Requirements

The commands below are for Linux/macOS shells. Windows users may need to adapt activation commands.

- Git
- Python 3.13 for the API environment (the current local setup uses Python 3.13.7)
- Conda or Miniconda and Python 3.10 for the inference environment
- Node.js 18 or newer (Node.js 20 LTS recommended) and npm
- A Google Earth Engine account and Cloud project to fetch imagery
- Access to the Hugging Face model repository; a token is required only if that repository is private
- DagsHub credentials are optional for remote package-cache reads and uploads

The inference environment must use Python 3.10 and TensorFlow below 2.16 so the model runs with Keras 2. The current local inference environment uses Python 3.10.22. CPU inference is possible but may be slow; GPU support depends on the local TensorFlow/CUDA setup.

## First-time setup

### 1. Clone the monorepo

```bash
git clone https://github.com/saeed-taj/alaska_glacier_change_tracker.git alaska-glacier-project
cd alaska-glacier-project
```

If cloning from another remote or a mentor-provided fork, substitute that repository URL. No separate clone or submodule initialization is needed for the frontend or inference source.

### 2. Create the API environment

```bash
python3.13 -m venv glacier_map
source glacier_map/bin/activate
python -m pip install --upgrade pip
python -m pip install \
  fastapi "uvicorn[standard]" python-dotenv pyyaml \
  huggingface_hub dagshub boto3
deactivate
```

This is the lightweight environment for the API process. TensorFlow and the geospatial inference stack belong in the separate environment below.

### 3. Create the inference and imagery environment

The following Conda environment uses the Python/TensorFlow compatibility required by the inference adapter:

```bash
conda create -y -p "$PWD/venv310" -c conda-forge \
  python=3.10 "tensorflow<2.16" h5py scikit-learn rioxarray geopandas \
  tqdm matplotlib opencv rasterio pyproj scipy pyyaml pillow
conda activate "$PWD/venv310"
python -m pip install earthengine-api python-dotenv
```

Install Earth Engine in this environment because the same interpreter will run imagery fetching. Keep this environment separate from the API environment.

### 4. Configure credentials and paths

Copy the example configuration, then edit it:

```bash
cp alaska_glacier_change_tracker/.env.example \
   alaska_glacier_change_tracker/.env
```

Set the paths to this clone and the Python executable inside `venv310`. To print the interpreter path:

```bash
conda activate "$PWD/venv310"
python -c "import sys; print(sys.executable)"
```

Edit `alaska_glacier_change_tracker/.env` and set at least:

```dotenv
PROJECT_DIR=/absolute/path/to/alaska-glacier-project/alaska_glacier_change_tracker
GLAVITU_DIR=/absolute/path/to/alaska-glacier-project/scalable_glacier_mapping
PY_FETCH=/absolute/path/to/alaska-glacier-project/venv310/bin/python
PY_ML=/absolute/path/to/alaska-glacier-project/venv310/bin/python

HF_MODEL_REPO=wajahattaj/glavitu-alaska
HF_MODEL_FILENAME=glavitu_global_weights.h5
# Set HF_TOKEN only if the Hugging Face model repository is private.
HF_TOKEN=

EE_PROJECT=your-google-cloud-earth-engine-project-id
DAGSHUB_REPO=saeed-taj/glacier_inference_cache
# Optional: add a DagsHub user token to enable authenticated cache sync.
DAGSHUB_USER_TOKEN=
```

Use the exact model filename and repo ID configured on Hugging Face. Do not commit `.env`, HF tokens, Earth Engine credentials, or DagsHub tokens. The `.env` file is ignored by Git.

Authenticate Earth Engine once for the account that will run the pipeline:

```bash
conda activate "$PWD/venv310"
earthengine authenticate
```

The configured `EE_PROJECT` must be a Google Cloud project enabled for Earth Engine and accessible to that account. The application uses the included reference file at `alaska_glacier_change_tracker/data/reference/rgi7_alaska_targets.gpkg` by default.

### 5. Install frontend packages

```bash
cd glacier-frontend/glacier-frontend
npm ci
```

## Run the application

Start the backend from the application directory so it loads that directory's `.env`:

```bash
cd alaska_glacier_change_tracker
source ../glacier_map/bin/activate
uvicorn server.app:app --host 127.0.0.1 --port 8000 --workers 1
```

The backend API is at `http://127.0.0.1:8000`. Check it with:

```bash
curl http://127.0.0.1:8000/api/health
```

In another terminal, run the frontend:

```bash
cd glacier-frontend/glacier-frontend
npm run dev
```

Open the Vite URL shown in the terminal (normally `http://localhost:5173`). In development, Vite proxies `/api` and `/files` requests to the backend on port 8000.

To explore the frontend without the backend:

```bash
cd glacier-frontend/glacier-frontend
npm run dev:mock
```

An optional `VITE_CESIUM_ION_TOKEN` improves Cesium terrain availability. The interface still runs without it.

## Request an inference job

The API lists configured glaciers and accepts on-demand processing requests. For example:

```bash
curl -X POST \
  'http://127.0.0.1:8000/api/glaciers/gulkana/years/2016/process' \
  -H 'accept: application/json' \
  -d ''
```

The response contains a `job_id`. Poll the job endpoint until its status is `ready` or `failed`:

```bash
curl 'http://127.0.0.1:8000/api/jobs/<job_id>'
```

The first request for a year may take a long time. It can fetch Landsat imagery, download the model weights to the Hugging Face cache, run inference, and create the output package. Earth Engine authentication and the configured Cloud project are required when imagery is not already cached.

## Processing and storage behavior

For each glacier/year, the backend:

1. Reuses a complete local result package if one exists.
2. Checks DagsHub for a cached package. If the remote cache is unavailable, it logs the failure and continues by computing the result.
3. Reuses local imagery when available; otherwise fetches it from Earth Engine.
4. Runs feature compilation, GlaViTU inference, polygon cleanup, clipping, and orthophoto generation in subprocesses.
5. Writes the result locally and attempts to upload the package to DagsHub in the background.

The model is resolved lazily from Hugging Face by the backend and passed to the inference script as a local file path. Hugging Face caches the downloaded file outside the Git repository. The weights should not be added to Git.

Generated data is local and can require substantial disk space:

- Raw imagery: `alaska_glacier_change_tracker/data/raw/`
- Intermediate work: `alaska_glacier_change_tracker/work/`
- Logs: `alaska_glacier_change_tracker/logs/`
- Processed packages: `alaska_glacier_change_tracker/packages/`

These are runtime data, not source code. Large demo rasters and the RGI source archive are also excluded from the repository. The configured GeoPackage reference file is included.

Each completed package contains `outline.geojson`, `confidence.tif`, `elevation.tif`, `ortho.jpg`, and `meta.json`. Metadata records imagery provenance, model/weight checksum, processing parameters, quality flags, and comparison statistics.

## API reference

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Check API status |
| `GET` | `/api/glaciers` | List configured glaciers |
| `GET` | `/api/glaciers/{glacier}/years` | List year availability |
| `GET` | `/api/glaciers/{glacier}/years/{year}` | Get a local result and its file URLs |
| `POST` | `/api/glaciers/{glacier}/years/{year}/process` | Load or compute a result |
| `GET` | `/api/jobs/{job_id}` | Get processing-job status |

## Tests and frontend build

Run the API, catalog, and job tests from the API environment:

```bash
source glacier_map/bin/activate
python -m pip install pytest httpx
cd alaska_glacier_change_tracker
python -m pytest tests/test_api.py tests/test_catalog.py tests/test_jobs.py
```

The full pipeline and script tests also execute geospatial processing and require the inference environment's geospatial dependencies.

Build the frontend with:

```bash
cd glacier-frontend/glacier-frontend
npm run build
```

## Scientific interpretation and limitations

The configured targets are Gulkana, Wolverine, and Mendenhall. RGI v7 is used as a reference inventory, not as exact ground truth for every Landsat acquisition year. Differences can reflect real glacier change, acquisition timing, seasonal snow, sensor characteristics, outline conventions, or processing settings.

The project is intended to make provenance and quality information visible. IoU, Dice, area differences, and confidence values are useful diagnostics, but they do not by themselves validate a prediction or establish a temporal glacier-change trend. Review the imagery, outputs, and metadata before drawing scientific conclusions.

## Licensing and attribution

The inference source includes its own license and attribution; retain those files when redistributing the monorepo. Confirm the applicable terms for the pretrained model weights and other datasets before redistributing them. The weights are hosted on Hugging Face and are not included in this repository.
