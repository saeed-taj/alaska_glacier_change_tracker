import json
import subprocess
import sys
from pathlib import Path

import geopandas as gpd

from . import synth

ROOT = Path(__file__).resolve().parents[1]


def run(*args):
    return subprocess.run([sys.executable, *map(str, args)], cwd=ROOT, capture_output=True, text=True)


def test_clean_then_clip(tmp_path):
    synth.write_pred(tmp_path / "glacier.shp")
    r = run("src/clipping/clean_tiny_polygon.py", "--input", tmp_path / "glacier.shp",
            "--output-dir", tmp_path / "clean", "--min-area-m2", 5000)
    assert r.returncode == 0, r.stderr
    stats = json.loads((tmp_path / "clean" / "clean_stats.json").read_text())
    assert (stats["tile_polygons_before"], stats["tile_polygons_after"]) == (3, 2)   # the 900 m2 fragment is gone

    synth.write_confidence(tmp_path / "conf.tif")
    synth.write_elevation(tmp_path / "elev.tif")
    synth.write_rgi(tmp_path / "rgi.gpkg")
    synth.write_yaml(tmp_path / "g.yaml")
    r = run("src/clipping/clipping.py", "--glacier", "testglac", "--year", 2013,
            "--pred", tmp_path / "clean" / "glacier_clean.shp", "--confidence", tmp_path / "conf.tif",
            "--elevation", tmp_path / "elev.tif", "--rgi-file", tmp_path / "rgi.gpkg",
            "--config", tmp_path / "g.yaml", "--out-dir", tmp_path / "pkg")
    assert r.returncode == 0, r.stderr

    pkg = tmp_path / "pkg"
    assert sorted(p.name for p in pkg.iterdir()) == ["confidence.tif", "elevation.tif", "meta.json", "outline.geojson"]
    meta = json.loads((pkg / "meta.json").read_text())
    res = meta["results"]
    assert abs(res["area_km2_predicted"] - 1.44) < 0.01              # only the big polygon; "far" was clipped away
    assert abs(res["area_km2_pixel_count"] - 1.44) < 0.05
    assert res["n_polygons"] == 1
    ag = res["rgi_agreement"]                                          # pred box lies fully inside the RGI box
    assert (ag["overlap_km2"], ag["predicted_outside_rgi_km2"], ag["rgi_not_predicted_km2"]) == (1.44, 0.0, 2.56)
    assert abs(ag["iou"] - 0.36) < 1e-3 and abs(ag["dice"] - 0.5294) < 1e-3
    assert res["area_km2_rgi"] == 4.0 and res["area_diff_km2"] < 0
    assert 1100 < res["elevation_m"]["min"] < res["elevation_m"]["median"] < res["elevation_m"]["max"] < 1700
    assert abs(sum(b["area_km2"] for b in res["hypsometry"]["bands"]) - res["area_km2_pixel_count"]) < 1e-3
    assert res["confidence"]["low_conf_fraction"] == 0                # the 0.3 strip is outside the glacier
    assert meta["rgi"]["glac_name"] == "Test" and meta["rgi"]["src_date"].startswith("2009-08-04")
    assert meta["rgi"]["glims_id"] is None                            # None survives JSON
    assert meta["grid"]["pixel_size_m"] == 10 and meta["schema_version"] == 1
    assert len(gpd.read_file(pkg / "outline.geojson")) == 1


def test_clean_rejects_empty_prediction(tmp_path):
    gpd.GeoDataFrame(geometry=[], crs=synth.CRS).to_file(tmp_path / "empty.shp")
    r = run("src/clipping/clean_tiny_polygon.py", "--input", tmp_path / "empty.shp", "--output-dir", tmp_path / "o")
    assert r.returncode != 0


def test_rgi_agreement_with_known_overlap(tmp_path):
    from shapely.geometry import box
    # RGI box: x 500..2500, y 500..2500 (m from the corner). Prediction: x 420..1500, y 800..1500.
    # overlap 1000x700 = 0.7 km2, outside 80x700 = 0.056 km2, RGI not predicted 4 - 0.7 = 3.3 km2
    pred = gpd.GeoDataFrame(geometry=[box(synth.X0 + 420, synth.Y1 - 1500, synth.X0 + 1500, synth.Y1 - 800)], crs=synth.CRS)
    pred.to_file(tmp_path / "p.shp")
    synth.write_confidence(tmp_path / "c.tif")
    synth.write_elevation(tmp_path / "e.tif")
    synth.write_rgi(tmp_path / "rgi.gpkg")
    r = run("src/clipping/clipping.py", "--glacier", "testglac", "--year", 2013, "--pred", tmp_path / "p.shp",
            "--confidence", tmp_path / "c.tif", "--elevation", tmp_path / "e.tif", "--rgi-file", tmp_path / "rgi.gpkg",
            "--rgi-id", synth.RGI_ID, "--out-dir", tmp_path / "pkg")
    assert r.returncode == 0, r.stderr
    ag = json.loads((tmp_path / "pkg" / "meta.json").read_text())["results"]["rgi_agreement"]
    assert abs(ag["overlap_km2"] - 0.7) < 0.002
    assert abs(ag["predicted_outside_rgi_km2"] - 0.056) < 0.002
    assert abs(ag["rgi_not_predicted_km2"] - 3.3) < 0.002
    assert abs(ag["overlap_km2"] + ag["predicted_outside_rgi_km2"] - 0.756) < 0.002      # = predicted area
    assert abs(ag["iou"] - 0.1726) < 0.002 and abs(ag["dice"] - 0.2944) < 0.002
