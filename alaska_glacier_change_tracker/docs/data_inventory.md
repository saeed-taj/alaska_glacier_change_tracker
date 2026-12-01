## technical path (refined, decision-gate version)
## Phase 0 – Foundations (1–2 weeks)

Create clean repo structure (config/, src/, notebooks/, docs/, data/ gitignored).

Earth Engine auth + Cloud project.

Pick storage (local + cloud bucket; avoid free-tier limits for large GeoTIFFs).

Clone GlaViTU repo, inspect license of weights, run their demo inference to confirm environment.
Phase 1 – Glacier definition

RGI 7.0 Alaska → extract Gulkana, Wolverine, Mendenhall (IDs, area, terminus type).

Write config/glaciers.yaml (ID, name, buffered bbox, available reference data).

Also note from the paper: optical is late-summer Landsat (or Sentinel-2 in some tests). Your season window 07-20 → 09-20 is appropriate.

## Phase 2 – Data inspection & decision preparation

Download only the small demo / independent Alaska test subset first.

Confirm your three glaciers are outside the exact training tiles (or mark them for exclusion from any fine-tune evaluation).

Compute or load band mean/std from training tiles only → save JSON.


## Phase 3 – Zero-shot baseline (do this first)

Load pretrained Optical+DEM GlaViTU.

Build GEE composites + DEM + slope for the three glaciers, multiple years (start with 5–8 well-spaced years including overlap with NSIDC/USGS).

Run tiled inference with overlap, stitch, clip to RGI+buffer.

prediction raster (rectangle)
        ∩
RGI outline (polygon, optionally grown by 200–500 m)
        =
final glacier mask (only Gulkana)

Produce area (nominal / low-confidence / high-confidence) + quality flags.

Decision gate:

Landsat vs Sentinel agreement in overlap years?
Area vs NSIDC up to 2020 and USGS where available?
Visual QA on clean-ice vs debris vs lake terminus?

If good → skip training, go to validation + viewer.

If systematically bad → proceed to light fine-tune.

Buffer in yaml = larger rectangle around the glacier so GEE download and model context are complete.
RGI outline = used after inference to cut the prediction to only that glacier.
Clip = spatial mask with the polygon (rasterio.mask / similar), not concatenate.
GEE output = GeoTIFF rasters → then pickle for the model (same as demo).
BBOX → download; RGI → clip after prediction.


## Phase 4 – Optional fine-tune (only if gate fails)

Fine-tune the pretrained model (not from-scratch U-Net) on a mixed subset: AWA tiles + a few tiles that already contain L8/S2.

Low LR, few epochs, freeze most of the network or unfreeze last 2–3 blocks only.

Recalibrate confidence on the validation set after fine-tuning.

Save versioned artifact (model + stats + config).

Optional parallel experiment: small PyTorch U-Net for learning and open-source comparison (not required for GSoC core).


## Phase 5 – Full inference pipeline

CLI: glacier run --id gulkana --years 2000-2025 with caching, resume, scene logging (dates, cloud %, sensor).

Export stitched GeoTIFFs + per-year stats table.
Phase 6 – Validation & uncertainty

Quantitative table vs USGS / NSIDC / GLIMS.

Honest write-up of failure modes (especially Mendenhall).

Uncertainty bands from calibrated softmax.


## Phase 7 – Viewer (static prototype)

Heightmap from DEM + satellite drape, year slider, outlines, area chart with uncertainty, optional Hugoniot elevation-change layer.

Pure static web page (precomputed GeoJSON / PNG / JSON) — no server needed.
Phase 8 – Release hygiene

Tests (band order, normalization, DEM alignment, smoke test) in GitHub Actions.

README + model card + data sources + known limits.

One-command reproducibility.
GSoC / MLOps framing advice

Proposal language: Emphasize “reproducible multi-temporal segmentation + measured area change + uncertainty + interactive viewer for three well-studied Alaskan glaciers.” Explicitly say Releases 2–3 are post-GSoC.
Mentor expectation: Show you already understand the literature, the pretrained model, the sensor issues, and the need to start small.
MLOps: Treat every year/glacier as a cached, versioned artifact. Log every scene used. Make the pipeline resumable. Prefer static outputs for the viewer so storage and deployment stay simple.
Your existing HKH work: Mention it as evidence of capability, but do not assume the exact pipeline transfers; re-evaluate datasets and preprocessing for Alaska.


## for gulkana after clean_tiny_polygon:
before: 22 polygons, total km²: 121.0308
after: 13 polygons, total km²: 121.0138

# problem was 

sol:
ran gulkana_check_again.py and got this file :

RGI outline area      :   17.6 km²
predicted inside RGI  :   16.6 km²   -> 94% of the RGI glacier is covered
IoU with RGI outline  : 0.86
predicted total       :   18.4 km²

predicted ice by distance outside the RGI outline:
   + 100 m ring :   1.8 km²
   + 250 m ring :   0.0 km²
   + 500 m ring :   0.0 km²
   +1000 m ring :   0.0 km²

   now good to go 

2003:
Polygons: 10 | CRS: EPSG:32606
Total glacier area: 171.06 km²

python src/clipping/clean_tiny_polygon.py
before: 10 polygons, total km²: 171.0561
after: 8 polygons, total km²: 171.0524

python src/clipping/clipping.py
RGI columns: ['rgi_id', 'o1region', 'o2region', 'glims_id', 'anlys_id', 'subm_id', 'src_date', 'cenlon', 'cenlat', 'utm_zone', 'area_km2', 'primeclass', 'conn_lvl', 'surge_type', 'term_type', 'glac_name', 'is_rgi6', 'termlon', 'termlat', 'zmin_m', 'zmax_m', 'zmed_m', 'zmean_m', 'slope_deg', 'aspect_deg', 'aspect_sec', 'dem_source', 'lmax_m', 'geometry']
RGI2000-v7.0-G-01-05299: predicted 20.6 km² | RGI 17.6 km² (RGI date 2009-08-04T00:00:00)
wrote: ['confidence.tif', 'elevation.tif', 'meta.json', 'outline.geojson']

2004: 
Polygons: 16 | CRS: EPSG:32606
Total glacier area: 120.21 km²

 python src/clipping/clean_tiny_polygon.py
before: 16 polygons, total km²: 120.2111
after: 14 polygons, total km²: 120.2107

python src/clipping/clipping.py
RGI columns: ['rgi_id', 'o1region', 'o2region', 'glims_id', 'anlys_id', 'subm_id', 'src_date', 'cenlon', 'cenlat', 'utm_zone', 'area_km2', 'primeclass', 'conn_lvl', 'surge_type', 'term_type', 'glac_name', 'is_rgi6', 'termlon', 'termlat', 'zmin_m', 'zmax_m', 'zmed_m', 'zmean_m', 'slope_deg', 'aspect_deg', 'aspect_sec', 'dem_source', 'lmax_m', 'geometry']
RGI2000-v7.0-G-01-05299: predicted 17.8 km² | RGI 17.6 km² (RGI date 2009-08-04T00:00:00)
wrote: ['confidence.tif', 'elevation.tif', 'meta.json', 'outline.geojson']

2005:
Polygons: 26 | CRS: EPSG:32606
Total glacier area: 118.81 km²

python src/clipping/clean_tiny_polygon.py
before: 26 polygons, total km²: 118.8078
after: 17 polygons, total km²: 118.7936

python src/clipping/clipping.py
RGI columns: ['rgi_id', 'o1region', 'o2region', 'glims_id', 'anlys_id', 'subm_id', 'src_date', 'cenlon', 'cenlat', 'utm_zone', 'area_km2', 'primeclass', 'conn_lvl', 'surge_type', 'term_type', 'glac_name', 'is_rgi6', 'termlon', 'termlat', 'zmin_m', 'zmax_m', 'zmed_m', 'zmean_m', 'slope_deg', 'aspect_deg', 'aspect_sec', 'dem_source', 'lmax_m', 'geometry']
RGI2000-v7.0-G-01-05299: predicted 17.5 km² | RGI 17.6 km² (RGI date 2009-08-04T00:00:00)
wrote: ['confidence.tif', 'elevation.tif', 'meta.json', 'outline.geojson']

2006:
Polygons: 12 | CRS: EPSG:32606
Total glacier area: 187.47 km²

python src/clipping/clean_tiny_polygon.py
before: 12 polygons, total km²: 187.4719
after: 4 polygons, total km²: 187.4632

 python src/clipping/clipping.py
RGI columns: ['rgi_id', 'o1region', 'o2region', 'glims_id', 'anlys_id', 'subm_id', 'src_date', 'cenlon', 'cenlat', 'utm_zone', 'area_km2', 'primeclass', 'conn_lvl', 'surge_type', 'term_type', 'glac_name', 'is_rgi6', 'termlon', 'termlat', 'zmin_m', 'zmax_m', 'zmed_m', 'zmean_m', 'slope_deg', 'aspect_deg', 'aspect_sec', 'dem_source', 'lmax_m', 'geometry']
RGI2000-v7.0-G-01-05299: predicted 20.7 km² | RGI 17.6 km² (RGI date 2009-08-04T00:00:00)
wrote: ['confidence.tif', 'elevation.tif', 'meta.json', 'outline.geojson']

2007:
Polygons: 31 | CRS: EPSG:32606
Total glacier area: 94.61 km²

python src/clipping/clean_tiny_polygon.py
before: 31 polygons, total km²: 94.6103
after: 20 polygons, total km²: 94.5861

python src/clipping/clipping.py
RGI columns: ['rgi_id', 'o1region', 'o2region', 'glims_id', 'anlys_id', 'subm_id', 'src_date', 'cenlon', 'cenlat', 'utm_zone', 'area_km2', 'primeclass', 'conn_lvl', 'surge_type', 'term_type', 'glac_name', 'is_rgi6', 'termlon', 'termlat', 'zmin_m', 'zmax_m', 'zmed_m', 'zmean_m', 'slope_deg', 'aspect_deg', 'aspect_sec', 'dem_source', 'lmax_m', 'geometry']
RGI2000-v7.0-G-01-05299: predicted 15.7 km² | RGI 17.6 km² (RGI date 2009-08-04T00:00:00)
wrote: ['confidence.tif', 'elevation.tif', 'meta.json', 'outline.geojson']

2008:
Polygons: 7 | CRS: EPSG:32606
Total glacier area: 130.57 km²

python src/clipping/clean_tiny_polygon.py
before: 7 polygons, total km²: 130.574
after: 4 polygons, total km²: 130.5728

python src/clipping/clipping.py
RGI columns: ['rgi_id', 'o1region', 'o2region', 'glims_id', 'anlys_id', 'subm_id', 'src_date', 'cenlon', 'cenlat', 'utm_zone', 'area_km2', 'primeclass', 'conn_lvl', 'surge_type', 'term_type', 'glac_name', 'is_rgi6', 'termlon', 'termlat', 'zmin_m', 'zmax_m', 'zmed_m', 'zmean_m', 'slope_deg', 'aspect_deg', 'aspect_sec', 'dem_source', 'lmax_m', 'geometry']
RGI2000-v7.0-G-01-05299: predicted 18.6 km² | RGI 17.6 km² (RGI date 2009-08-04T00:00:00)
wrote: ['confidence.tif', 'elevation.tif', 'meta.json', 'outline.geojson']

2009:
Polygons: 22 | CRS: EPSG:32606
Total glacier area: 122.03 km²

python src/clipping/clean_tiny_polygon.py
before: 22 polygons, total km²: 122.0322
after: 15 polygons, total km²: 122.0175

python src/clipping/clipping.py
RGI columns: ['rgi_id', 'o1region', 'o2region', 'glims_id', 'anlys_id', 'subm_id', 'src_date', 'cenlon', 'cenlat', 'utm_zone', 'area_km2', 'primeclass', 'conn_lvl', 'surge_type', 'term_type', 'glac_name', 'is_rgi6', 'termlon', 'termlat', 'zmin_m', 'zmax_m', 'zmed_m', 'zmean_m', 'slope_deg', 'aspect_deg', 'aspect_sec', 'dem_source', 'lmax_m', 'geometry']
RGI2000-v7.0-G-01-05299: predicted 17.7 km² | RGI 17.6 km² (RGI date 2009-08-04T00:00:00)
wrote: ['confidence.tif', 'elevation.tif', 'meta.json', 'outline.geojson']

2013:
Polygons: 19 | CRS: EPSG:32606
Total glacier area: 140.54 km²

python src/clipping/clean_tiny_polygon.py
before: 19 polygons, total km²: 140.5448
after: 9 polygons, total km²: 140.5333

python src/clipping/clipping.py
RGI columns: ['rgi_id', 'o1region', 'o2region', 'glims_id', 'anlys_id', 'subm_id', 'src_date', 'cenlon', 'cenlat', 'utm_zone', 'area_km2', 'primeclass', 'conn_lvl', 'surge_type', 'term_type', 'glac_name', 'is_rgi6', 'termlon', 'termlat', 'zmin_m', 'zmax_m', 'zmed_m', 'zmean_m', 'slope_deg', 'aspect_deg', 'aspect_sec', 'dem_source', 'lmax_m', 'geometry']
RGI2000-v7.0-G-01-05299: predicted 19.3 km² | RGI 17.6 km² (RGI date 2009-08-04T00:00:00)
wrote: ['confidence.tif', 'elevation.tif', 'meta.json', 'outline.geojson']


