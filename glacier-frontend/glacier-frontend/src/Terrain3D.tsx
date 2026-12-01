import { useEffect, useRef, useState } from "react";
import { getConfidence, getOrtho, getOutline, getTerrain, gridKey, type YearData } from "./api";
import { compareStats, composeTexture, geojsonRings, projectRings, rasterize, type CompareStats, type Raster } from "./terrain/geo";
import { TerrainScene } from "./terrain/scene";

const km2 = (v: number) => `${v.toFixed(2)} km²`;

export default function Terrain3D({
  data, compare, fullscreen, onToggleFs,
}: {
  data: YearData;
  compare: YearData | null;
  fullscreen?: boolean;
  onToggleFs?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const scene = useRef<TerrainScene | null>(null);
  const [layer, setLayer] = useState<"outline" | "confidence">("outline");
  const [exag, setExag] = useState(1.8);
  const [full, setFull] = useState(false);
  const [terrain, setTerrain] = useState<Raster | null>(null);
  const [stats, setStats] = useState<CompareStats | null>(null);
  const [note, setNote] = useState("Loading terrain…");
  const [ready, setReady] = useState(false);
  const [hasOrtho, setHasOrtho] = useState(false);

  const sameGrid = !!compare && gridKey(compare) === gridKey(data);
  const cmp = compare && sameGrid ? compare : null;

  useEffect(() => {
    try { scene.current = new TerrainScene(box.current!); } catch (e) { setNote(`3D view unavailable: ${e}`); }
    return () => { scene.current?.dispose(); scene.current = null; };
  }, []);

  // Resize when entering/leaving fullscreen
  useEffect(() => {
    scene.current?.resize();
  }, [fullscreen]);

  const key = gridKey(data);
  useEffect(() => {
    let off = false;
    getTerrain(data).then((r) => {
      if (off) return;
      scene.current?.setTerrain(r, full ? 1 : 2);
      setTerrain(r);
      setNote("");
    }).catch((e) => !off && setNote(`Could not load the terrain: ${e}`));
    return () => { off = true; };
  }, [key, full]);

  useEffect(() => {
    if (!terrain) return;
    let off = false;
    (async () => {
      const [gjA, gjB, conf, ortho] = await Promise.all([
        getOutline(data),
        cmp ? getOutline(cmp) : null,
        layer === "confidence" && !cmp ? getConfidence(data) : null,
        getOrtho(data, terrain.width, terrain.height),
      ]);
      if (off) return;
      setHasOrtho(!!ortho);
      const mask = (gj: any) => rasterize(projectRings(geojsonRings(gj), terrain), terrain.width, terrain.height);
      const mine = mask(gjA), other = gjB ? mask(gjB) : null;
      const mineFirst = !cmp || data.meta.year <= cmp.meta.year;
      const a = mineFirst ? mine : other!, b = other ? (mineFirst ? other : mine) : null;
      scene.current?.setTexture(
        composeTexture({ elev: terrain, a: other ? a : mine, b, conf, mode: layer, ortho }),
        terrain.width,
        terrain.height,
      );
      setStats(b && cmp ? compareStats(a, b, terrain, Math.min(data.meta.year, cmp.meta.year), Math.max(data.meta.year, cmp.meta.year)) : null);
      setReady(true);
    })().catch((e) => !off && setNote(`Could not draw the layers: ${e}`));
    return () => { off = true; };
  }, [terrain, data, cmp, layer]);

  useEffect(() => { scene.current?.setExaggeration(exag); }, [exag, terrain]);

  const dem = data.meta?.imagery?.dem ?? "DEM";

  return (
    <>
      <div className="stage-toolbar">
        <label>
          <input type="radio" checked={layer === "outline"} onChange={() => setLayer("outline")} />
          Outline
        </label>
        <label title={cmp ? "Confidence is single-year only" : ""}>
          <input type="radio" checked={layer === "confidence"} onChange={() => setLayer("confidence")} disabled={!!cmp} />
          Confidence
        </label>
        <label>
          Vertical ×{exag.toFixed(1)}
          <input type="range" min={1} max={5} step={0.1} value={exag} onChange={(e) => setExag(Number(e.target.value))} />
        </label>
        <label>
          <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
          Full detail
        </label>
        <span className="spacer" />
        <button type="button" onClick={() => scene.current?.resetView()}>Reset view</button>
        {onToggleFs && (
          <button type="button" onClick={onToggleFs}>{fullscreen ? "Exit full screen" : "Full screen"}</button>
        )}
      </div>

      <div className="terrain">
        <div className="gl" ref={box} />
        {(!ready || note) && <p className="overlay muted">{note || "Drawing layers…"}</p>}
      </div>

      <div className="stage-footer">
        {compare && !sameGrid && <p className="error">The two years use different grids and cannot be compared.</p>}
        {cmp && stats && (
          <div className="legend">
            <span><span className="sw" style={{ background: "#cf222e" }} /> lost since {stats.yearA}: {km2(stats.lost)}</span>
            <span><span className="sw" style={{ background: "#3b82f6" }} /> gained: {km2(stats.gained)}</span>
            <span><span className="sw" style={{ background: "#96aac8" }} /> unchanged</span>
            <p>
              Outline area {stats.yearA}: {km2(stats.areaA)} → {stats.yearB}: {km2(stats.areaB)}
              {" "}(net {stats.net >= 0 ? "+" : ""}{stats.net.toFixed(2)} km²)
            </p>
          </div>
        )}
        {!cmp && layer === "confidence" && (
          <div className="legend">
            <span><span className="sw" style={{ background: "#cf222e" }} /> low</span>
            <span><span className="sw" style={{ background: "#d4a72c" }} /> medium</span>
            <span><span className="sw" style={{ background: "#1a7f37" }} /> high confidence</span>
          </div>
        )}
        <p className="muted" style={{ margin: "4px 0 0" }}>
          {dem} surface{hasOrtho ? " · real orthophoto texture" : ""}. Drag to orbit · scroll to zoom · right-drag to pan
          {fullscreen ? " · Esc to exit full screen" : ""}.
        </p>
      </div>
    </>
  );
}
