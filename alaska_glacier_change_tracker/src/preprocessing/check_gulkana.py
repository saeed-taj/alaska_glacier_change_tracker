import rasterio, numpy as np

paths = {"optical": "alaska_glacier_change_tracker/data/raw/gulkana/2015/optical.tif",
         "elevation": "alaska_glacier_change_tracker/data/raw/gulkana/static/elevation.tif",
         "slope": "alaska_glacier_change_tracker/data/raw/gulkana/static/slope.tif"}

for name, p in paths.items():
    with rasterio.open(p) as src:
        a = src.read().astype("float64")
        if src.nodata is not None:
            a[a == src.nodata] = np.nan
        print(f"== {name}: {p}")
        print(f"   bands={src.count} size={src.width}x{src.height} dtype={src.dtypes[0]} crs={src.crs}")
        print(f"   pixel size={src.res} bounds={tuple(round(b, 1) for b in src.bounds)}")
        print(f"   NaN/nodata fraction={np.isnan(a).mean():.3f}")
        for i, b in enumerate(a, 1):
            print(f"   band {i}: min={np.nanmin(b):.3f} max={np.nanmax(b):.3f} mean={np.nanmean(b):.3f}")