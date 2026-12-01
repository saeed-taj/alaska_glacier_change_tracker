"""API contract with the pipeline replaced by a stub (no files, no GEE, no TF)."""
import os
import time
from pathlib import Path

import pytest

from . import synth


@pytest.fixture
def client(tmp_path, monkeypatch):
    synth.write_yaml(tmp_path / "g.yaml")
    monkeypatch.setenv("PROJECT_DIR", str(tmp_path))
    monkeypatch.setenv("GLACIERS_YAML", str(tmp_path / "g.yaml"))
    import importlib
    from server import config
    importlib.reload(config)
    from server import app as app_mod
    importlib.reload(app_mod)
    from fastapi.testclient import TestClient

    def stub(glacier, year, set_step):
        set_step("fetching")
        time.sleep(0.05)
        d = config.PACKAGES_DIR / glacier / str(year)
        d.mkdir(parents=True)
        for f in ("outline.geojson", "confidence.tif", "elevation.tif"):
            (d / f).write_bytes(b"x")
        (d / "meta.json").write_text('{"results": {"area_km2_predicted": 1.0}}')
        return "computed"

    app_mod.jobs._runner = stub
    monkeypatch.setattr(app_mod.catalog, "_path", tmp_path / "catalog.json")   # never write into the project folder
    with TestClient(app_mod.app) as c:
        yield c


def test_flow(client):
    assert client.get("/api/glaciers").json()[0]["id"] == "testglac"
    assert client.get("/api/glaciers/nope/years").status_code == 404
    assert client.post("/api/glaciers/testglac/years/1900/process").status_code == 422
    assert client.get("/api/glaciers/testglac/years/2013").status_code == 404          # not computed yet

    first = client.post("/api/glaciers/testglac/years/2013/process")
    second = client.post("/api/glaciers/testglac/years/2013/process")                  # double click
    assert first.status_code == 202 and first.json()["created"] is True
    assert second.json()["job_id"] == first.json()["job_id"] and second.json()["created"] is False

    jid = first.json()["job_id"]
    for _ in range(100):
        job = client.get(f"/api/jobs/{jid}").json()
        if job["status"] in ("ready", "failed"):
            break
        time.sleep(0.02)
    assert job["status"] == "ready" and job["source"] == "computed"

    done = client.post("/api/glaciers/testglac/years/2013/process")
    assert done.status_code == 200 and done.json() == {"status": "ready"}
    body = client.get("/api/glaciers/testglac/years/2013").json()
    assert body["files"]["meta.json"] == "/files/testglac/2013/meta.json"
    assert client.get(body["files"]["meta.json"]).status_code == 200                   # static serving works
    assert client.get("/api/jobs/doesnotexist").status_code == 404
