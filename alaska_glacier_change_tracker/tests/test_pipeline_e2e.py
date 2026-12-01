"""Whole orchestration with Earth Engine and TensorFlow faked; clean_tiny_polygon.py and clipping.py run for real."""
import json
from pathlib import Path

import pytest

from server import config, pipeline, storage
from server.catalog import Catalog

from . import synth

ROOT = Path(__file__).resolve().parents[1]
G, Y = "testglac", 2013


@pytest.fixture
def env(tmp_path, monkeypatch):
    for name, value in dict(PROJECT_DIR=ROOT, GLAVITU_DIR=tmp_path / "glavitu", RAW_DIR=tmp_path / "raw",
                            PACKAGES_DIR=tmp_path / "packages", WORK_DIR=tmp_path / "work", LOG_DIR=tmp_path / "logs",
                            GLACIERS_YAML=tmp_path / "g.yaml", RGI_FILE=tmp_path / "rgi.gpkg",
                            WEIGHTS=tmp_path / "w.h5").items():
        monkeypatch.setattr(config, name, value)
    synth.write_yaml(config.GLACIERS_YAML)
    synth.write_rgi(config.RGI_FILE)
    config.WEIGHTS.write_bytes(b"weights")
    pipeline._weights_sha256.cache_clear()

    state = {"fetch_status": "ok", "calls": [], "uploads": []}
    real_run = pipeline._run

    def fake_run(cmd, cwd, log_file, timeout):
        cmd = [str(c) for c in cmd]
        name = Path(cmd[1]).name
        state["calls"].append(name)
        if name == "fetch_rasters.py":
            d = config.RAW_DIR / G
            synth.write_elevation(d / "static" / "elevation.tif")
            (d / "static" / "slope.tif").write_bytes(b"x")
            (d / str(Y)).mkdir(parents=True, exist_ok=True)
            manifest = {"glacier": G, "year": Y, "sensors": ["LC08"], "n_scenes": 3, "valid_fraction": 0.97,
                        "cloud_cover": [1, 2, 3], "warnings": [], "status": state["fetch_status"]}
            (d / str(Y) / "manifest.json").write_text(json.dumps(manifest))
            if state["fetch_status"] == "ok":
                (d / str(Y) / "optical.tif").write_bytes(b"x")
        elif name == "compile_features.py":
            Path(cmd[cmd.index("--output") + 1]).write_bytes(b"x")
        elif name == "run_clean_inference.py":
            out = Path(cmd[cmd.index("-o") + 1])
            out.mkdir(parents=True, exist_ok=True)
            synth.write_confidence(out / "confidence.tif")
            (out / "outlines.tif").write_bytes(b"x")
        elif name == "polygonise.py":
            synth.write_pred(Path(cmd[-1]))
        else:
            real_run(cmd, cwd, log_file, timeout)                 # clean_tiny_polygon.py / clipping.py for real

    monkeypatch.setattr(pipeline, "_run", fake_run)
    monkeypatch.setattr(pipeline, "catalog", Catalog(tmp_path / "catalog.json"))
    monkeypatch.setattr(storage, "remote_has", lambda g, y: False)
    monkeypatch.setattr(storage, "upload_async", lambda g, y, on_synced=None: state["uploads"].append((g, y)))
    return state


def test_compute_then_cache(env):
    steps = []
    assert pipeline.ensure_package(G, Y, steps.append) == "computed"
    assert steps == ["checking_cache", "fetching", "inferring", "cleaning", "clipping"]
    assert env["calls"] == ["fetch_rasters.py", "compile_features.py", "run_clean_inference.py", "polygonise.py",
                            "clean_tiny_polygon.py", "clipping.py"]

    pkg = storage.local_dir(G, Y)
    assert storage.local_ready(G, Y)
    meta = json.loads((pkg / "meta.json").read_text())
    assert list(meta) == ["schema_version", "glacier", "year", "results", "rgi", "quality", "imagery", "model",
                          "postprocessing", "grid", "software", "processing", "files"]
    assert meta["imagery"]["n_scenes"] == 3 and "glacier" not in meta["imagery"]
    assert meta["model"]["weights_sha256"] and meta["model"]["patch_px"] == 384
    assert meta["postprocessing"]["tile_polygons_before"] == 3 and meta["postprocessing"]["clip_buffer_m"] == 100
    assert meta["quality"]["flags"] == []
    assert meta["processing"]["runtime_s"] >= 0
    assert env["uploads"] == [(G, Y)]                                  # background upload was requested
    assert pipeline.catalog.years(G)[Y]["status"] == "ready"
    assert not (config.WORK_DIR / G / str(Y)).exists()                 # scratch space cleaned up

    env["calls"].clear()
    assert pipeline.ensure_package(G, Y, lambda s: None) == "local"    # second click: nothing runs
    assert env["calls"] == []


def test_raw_cache_skips_earth_engine(env):
    pipeline.ensure_package(G, Y, lambda s: None)
    import shutil
    shutil.rmtree(storage.local_dir(G, Y))                             # package gone, raw rasters still cached
    env["calls"].clear()
    pipeline.ensure_package(G, Y, lambda s: None)
    assert "fetch_rasters.py" not in env["calls"]


def test_no_scenes_gives_a_readable_error(env):
    env["fetch_status"] = "no_scenes"
    with pytest.raises(pipeline.PipelineError, match="No usable Landsat scenes"):
        pipeline.ensure_package(G, Y, lambda s: None)
    assert not storage.local_ready(G, Y)                               # nothing half-published


def test_failed_step_reports_log_tail(env, monkeypatch):
    real = pipeline._run

    def bad(cmd, cwd, log_file, timeout):
        if Path(str(cmd[1])).name == "clipping.py":
            log_file.write("Traceback...\nValueError: boom\n")
            log_file.flush()
            raise pipeline.PipelineError("clipping.py failed (exit 1). Last output:\nValueError: boom")
        real(cmd, cwd, log_file, timeout)

    monkeypatch.setattr(pipeline, "_run", bad)
    with pytest.raises(pipeline.PipelineError, match="boom"):
        pipeline.ensure_package(G, Y, lambda s: None)
