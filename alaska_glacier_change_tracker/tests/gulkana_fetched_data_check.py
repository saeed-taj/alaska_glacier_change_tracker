import rasterio
for p in [
    "data/raw/gulkana/static/elevation.tif",
    "data/raw/gulkana/static/slope.tif",
    "data/raw/gulkana/2015/optical.tif",
]:
    with rasterio.open(p) as s:
        a = s.read(masked=True)
        print(p, s.count, s.dtypes[0], s.shape, s.res, s.crs, float(a.min()), float(a.max()), s.nodata)