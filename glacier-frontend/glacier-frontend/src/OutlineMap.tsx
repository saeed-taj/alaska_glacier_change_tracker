import { useEffect, useState } from "react";
import { getOutline, type YearData } from "./api";

type Ring = number[][];
const rings = (gj: any): Ring[] =>
  (gj?.features ?? []).flatMap((f: any) =>
    f.geometry.type === "Polygon" ? f.geometry.coordinates : f.geometry.type === "MultiPolygon" ? f.geometry.coordinates.flat() : []);

// Draws the outline as plain SVG, no map library. The GeoJSON is in lon/lat, so longitude is scaled by cos(latitude)
// to keep the shape from being stretched. The 3D / basemap view replaces this later.
export default function OutlineMap({ data }: { data: YearData }) {
  const [gj, setGj] = useState<any>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let off = false;
    setGj(null); setFailed(false);
    getOutline(data).then((g) => !off && setGj(g)).catch(() => !off && setFailed(true));
    return () => { off = true; };
  }, [data]);

  if (failed) return <p className="muted">Could not load the outline.</p>;
  const rs = rings(gj);
  if (!rs.length) return <p className="muted">Loading outline…</p>;

  const all = rs.flat();
  const lons = all.map((p) => p[0]), lats = all.map((p) => p[1]);
  const minLon = Math.min(...lons), maxLat = Math.max(...lats), minLat = Math.min(...lats);
  const kx = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const w = (Math.max(...lons) - minLon) * kx, h = maxLat - minLat;
  const S = 360 / Math.max(w, h), P = 16;
  const d = rs.map((r) => "M" + r.map(([lo, la]) => `${(P + (lo - minLon) * kx * S).toFixed(1)},${(P + (maxLat - la) * S).toFixed(1)}`).join("L") + "Z").join("");

  return (
    <svg viewBox={`0 0 ${w * S + 2 * P} ${h * S + 2 * P}`} className="outline" role="img" aria-label="Predicted glacier outline">
      <path d={d} fillRule="evenodd" className="shape" />
    </svg>
  );
}
