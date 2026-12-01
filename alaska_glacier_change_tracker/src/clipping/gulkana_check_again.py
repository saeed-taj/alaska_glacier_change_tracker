import geopandas as gpd

RGI_FILE = "data/reference/rgi7_alaska_targets.gpkg"
RGI_ID   = "RGI2000-v7.0-G-01-05299"
PRED     = "packages/gulkana/2015/outline.geojson"

rgi = gpd.read_file(RGI_FILE)
g_df = rgi[rgi["rgi_id"] == RGI_ID]
pred = gpd.read_file(PRED)

# same projected CRS in metres
crs = g_df.estimate_utm_crs()
g = g_df.to_crs(crs).dissolve().geometry.iloc[0]
p = pred.to_crs(crs).dissolve().geometry.iloc[0]

km2 = lambda geom: geom.area / 1e6
inter = p.intersection(g)
union = p.union(g)

print(f"RGI outline area      : {km2(g):6.1f} km²")
print(f"predicted inside RGI  : {km2(inter):6.1f} km²   -> {km2(inter) / km2(g):.0%} of the RGI glacier is covered")
print(f"IoU with RGI outline  : {km2(inter) / km2(union):.2f}")
print(f"predicted total       : {km2(p):6.1f} km²")

print("\npredicted ice by distance outside the RGI outline:")
prev = g
for b in (100, 250, 500, 1000):
    ring = p.intersection(g.buffer(b)).difference(prev)
    print(f"   +{b:>4} m ring : {km2(ring):5.1f} km²")
    prev = g.buffer(b)