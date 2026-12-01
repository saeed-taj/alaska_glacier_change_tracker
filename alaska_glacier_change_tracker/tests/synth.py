"""Tiny fake glacier world (UTM 6N, 10 m pixels) so the pipeline can be tested without GEE or TensorFlow."""
import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
import yaml
from rasterio.transform import from_origin
from shapely.geometry import box

CRS = "EPSG:32606"
X0, Y1, N = 500000, 7003000, 300                      # 3 km x 3 km, 300 x 300 pixels
RGI_ID = "RGI2000-v7.0-G-01-TEST"


def _write(path, arr):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(path, "w", driver="GTiff", height=N, width=N, count=1, dtype="float32", crs=CRS,
                       transform=from_origin(X0, Y1, 10, 10)) as d:
        d.write(arr.astype("float32"), 1)


def write_elevation(path):
    _write(path, np.tile(np.linspace(1000, 2000, N), (N, 1)))


def write_confidence(path):
    conf = np.full((N, N), 0.9)
    conf[:, :60] = 0.3                                # a low-confidence strip
    _write(path, conf)


def write_pred(path):
    big = box(X0 + 800, Y1 - 2000, X0 + 2000, Y1 - 800)             # 1.2 km x 1.2 km = 1.44 km2, inside the RGI zone
    tiny = box(X0 + 900, Y1 - 900, X0 + 930, Y1 - 870)              # 900 m2 fragment
    far = box(X0 + 10, Y1 - 150, X0 + 400, Y1 - 10)                 # outside the RGI zone: must be clipped away
    gpd.GeoDataFrame(geometry=[big, tiny, far], crs=CRS).to_file(path)


def write_rgi(path):
    poly = box(X0 + 500, Y1 - 2500, X0 + 2500, Y1 - 500)
    gpd.GeoDataFrame({"rgi_id": [RGI_ID], "glac_name": ["Test"], "area_km2": [4.0], "zmed_m": [1500.0],
                      "src_date": [pd.Timestamp("2009-08-04")], "glims_id": [None]},
                     geometry=[poly], crs=CRS).to_file(path, driver="GPKG")


def write_yaml(path, name="testglac"):
    Path(path).write_text(yaml.safe_dump({"glaciers": {name: {"rgi_id": RGI_ID, "buffered_bbox_wgs84": [0, 0, 1, 1]}}}))
