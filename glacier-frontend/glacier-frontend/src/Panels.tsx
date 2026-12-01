import { fileUrl, type YearData } from "./api";

const f = (v: any, d = 2, unit = "") => (v == null ? "–" : `${Number(v).toFixed(d)}${unit}`);
const Row = ({ k, v }: { k: string; v: any }) => <tr><th>{k}</th><td>{v}</td></tr>;
const WHY: Record<string, string> = {
  single_scene: "Built from a single scene, so no cloud or stripe filling from a median",
  landsat7_slc_off: "Landsat 7 with scan-line gaps; the composite may have holes",
  low_valid_fraction: "Less than 90% of the tile has valid pixels",
};
const sceneDate = (id: string) => { const s = id.slice(-8); return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : id; };

export default function Panels({ data }: { data: YearData }) {
  const m = data.meta, r = m.results ?? {}, ag = r.rgi_agreement, im = m.imagery ?? {}, q = m.quality ?? {};
  return (
    <div className="panels">
      <section>
        <h3>Results</h3>
        <table><tbody>
          <Row k="Predicted area" v={f(r.area_km2_predicted, 2, " km²")} />
          <Row k="RGI v7 area" v={`${f(r.area_km2_rgi, 2, " km²")} (outline dated ${m.rgi?.src_date?.slice(0, 10) ?? "n/a"})`} />
          <Row k="Difference vs RGI baseline" v={`${f(r.area_diff_km2, 2, " km²")} (${f(r.area_diff_pct, 1, "%")})`} />
          <Row k="Polygons / perimeter" v={`${r.n_polygons ?? "–"} / ${f(r.perimeter_km, 1, " km")}`} />
          <Row k="Elevation under outline" v={r.elevation_m ? `${r.elevation_m.min}–${r.elevation_m.max} m (median ${r.elevation_m.median})` : "–"} />
          <Row k="Mean confidence" v={r.confidence ? `${f(r.confidence.mean, 2)} (${f(r.confidence.low_conf_fraction * 100, 1, "%")} below 0.5)` : "–"} />
        </tbody></table>
        <p className="muted">The difference is against a fixed 2009 outline, not a measurement of change. Compare years with each other.</p>
      </section>

      {ag && (
        <section>
          <h3>Agreement with RGI</h3>
          <table><tbody>
            <Row k="Overlap" v={f(ag.overlap_km2, 2, " km²")} />
            <Row k="Predicted outside RGI" v={`${f(ag.predicted_outside_rgi_km2, 2, " km²")} (within the ${ag.clip_buffer_m} m clip buffer)`} />
            <Row k="RGI not predicted" v={f(ag.rgi_not_predicted_km2, 2, " km²")} />
            <Row k="IoU / Dice" v={`${f(ag.iou, 2)} / ${f(ag.dice, 2)}`} />
          </tbody></table>
        </section>
      )}

      <section>
        <h3>Imagery and data quality</h3>
        {(q.flags ?? []).map((fl: string) => <p key={fl} className="badge warn">{WHY[fl] ?? fl}</p>)}
        {!(q.flags ?? []).length && <p className="badge ok">No quality flags</p>}
        <table><tbody>
          <Row k="Sensor" v={(im.sensors ?? []).join(", ") || "–"} />
          <Row k="Scenes used" v={`${im.n_scenes ?? "–"} (cloud cover ${(im.cloud_cover ?? []).join(", ")}%)`} />
          <Row k="Acquisition" v={(im.scene_ids ?? []).map(sceneDate).join(", ") || "–"} />
          <Row k="Valid pixels" v={im.valid_fraction != null ? f(im.valid_fraction * 100, 0, "%") : "–"} />
          <Row k="Terrain (DEM)" v={`${im.dem ?? "–"}, static surface`} />
        </tbody></table>
      </section>

      <section>
        <h3>Downloads</h3>
        <p>{Object.keys(data.files).map((n) => <a key={n} href={fileUrl(data, n)} download className="dl">{n}</a>)}</p>
        <p className="muted">Model: {m.model?.name ?? "–"} · processed {m.processing?.processed_at?.slice(0, 10) ?? "–"}</p>
      </section>
    </div>
  );
}
