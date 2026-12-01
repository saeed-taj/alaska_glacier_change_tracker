import proj4 from "proj4";
import { epsgOf, utmDef, type Raster } from "./terrain/geo";

// The only file that knows how to talk to the backend. Components import functions from here and never call fetch().
// With VITE_MOCK=1 every function answers from made-up data instead, so the UI runs without the backend.

export type Status = "ready" | "processing" | "not_processed";
export interface Glacier { id: string; name: string; rgi_id?: string | null; bbox?: number[] | null }
export interface YearRow {
  year: number; status: Status;
  area_km2_predicted?: number | null; area_km2_rgi?: number | null; synced?: boolean;
}
export interface Job { job_id: string; status: "queued" | "running" | "ready" | "failed"; step: string; error?: string | null; source?: string | null }
export type Meta = any;
export interface YearData { meta: Meta; files: Record<string, string> }

export const MOCK = import.meta.env.VITE_MOCK === "1";
export const STEPS = ["queued", "checking_cache", "downloading", "fetching", "inferring", "cleaning", "clipping", "texturing", "ready"];

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function http<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) throw new HttpError(r.status, (await r.text()).slice(0, 300));
  return r.json();
}

export const listGlaciers = (): Promise<Glacier[]> => (MOCK ? mock.glaciers() : http("/api/glaciers"));
export const listYears = (g: string): Promise<YearRow[]> => (MOCK ? mock.years(g) : http(`/api/glaciers/${g}/years`));
export const getYear = (g: string, y: number): Promise<YearData> => (MOCK ? mock.year(g, y) : http(`/api/glaciers/${g}/years/${y}`));
export const startProcess = (g: string, y: number): Promise<Job | { status: "ready"; job_id?: undefined }> =>
  MOCK ? mock.start(g, y) : http(`/api/glaciers/${g}/years/${y}/process`, { method: "POST" });
export const getJob = (id: string): Promise<Job> => (MOCK ? mock.job(id) : http(`/api/jobs/${id}`));

export const fileUrl = (d: YearData, name: string) =>
  `${d.files[name]}?v=${encodeURIComponent(d.meta?.processing?.processed_at ?? "")}`;
export const getOutline = (d: YearData): Promise<any> =>
  MOCK ? mock.outline(d.meta.year) : http(fileUrl(d, "outline.geojson"));

// ---- rasters (elevation / confidence) -----------------------------------------------------------------------
async function loadRaster(url: string, meta: Meta): Promise<Raster> {
  const { fromArrayBuffer } = await import("geotiff");
  const r = await fetch(url);
  if (!r.ok) throw new HttpError(r.status, `could not load ${url}`);
  const img = await (await fromArrayBuffer(await r.arrayBuffer())).getImage();
  const [vals] = await img.readRasters();
  const [xmin, , , ymax] = img.getBoundingBox();
  return {
    width: img.getWidth(), height: img.getHeight(), nodata: img.getGDALNoData(), xmin, ymax,
    values: vals instanceof Float32Array ? vals : Float32Array.from(vals as ArrayLike<number>),
    res: Math.abs(img.getResolution()[0]), epsg: epsgOf(meta.grid.crs),
  };
}

const terrainCache = new Map<string, Promise<Raster>>();
export const gridKey = (d: YearData) => JSON.stringify([d.meta?.grid, d.meta?.imagery?.dem]);
export function getTerrain(d: YearData): Promise<Raster> {
  const key = gridKey(d);
  if (!terrainCache.has(key)) {
    const p = MOCK ? mock.raster(d.meta, "terrain") : loadRaster(fileUrl(d, "elevation.tif"), d.meta);
    p.catch(() => terrainCache.delete(key));
    terrainCache.set(key, p);
  }
  return terrainCache.get(key)!;
}

const confCache = new Map<string, Promise<Raster>>();
export function getConfidence(d: YearData): Promise<Raster> {
  const key = `${d.files["confidence.tif"]}|${d.meta?.processing?.processed_at}`;
  if (!confCache.has(key)) {
    const p = MOCK ? mock.raster(d.meta, "conf") : loadRaster(fileUrl(d, "confidence.tif"), d.meta);
    p.catch(() => confCache.delete(key));
    confCache.set(key, p);
    if (confCache.size > 4) confCache.delete(confCache.keys().next().value as string);
  }
  return confCache.get(key)!;
}

/** Load ortho.jpg and resize it to exactly the DEM width/height so it can be used as a texture base. */
export async function getOrtho(d: YearData, targetW: number, targetH: number): Promise<Uint8ClampedArray | null> {
  if (MOCK) return mock.ortho(targetW, targetH);
  const url = d.files["ortho.jpg"];
  if (!url) return null;
  try {
    const r = await fetch(fileUrl(d, "ortho.jpg"));
    if (!r.ok) return null;
    const blob = await r.blob();
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d")!;
    // Draw so that the image covers the full DEM grid (ortho was already clipped to the same grid)
    ctx.drawImage(bmp, 0, 0, targetW, targetH);
    bmp.close();
    return ctx.getImageData(0, 0, targetW, targetH).data;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- mock data
const MIN_YEAR = 2003;
const MAX_YEAR = new Date().getFullYear();
const RGI = 17.567;
const done = new Set<string>();
const started = new Map<string, number>();
const area = (y: number) => +(20.7 - (y - 2003) * 0.12 + ((y * 7) % 5) * 0.05).toFixed(2);
const isReady = (g: string, y: number) => (y <= 2013 && ![2010, 2011, 2012].includes(y)) || done.has(`${g}${y}`);
const MOCK_GRID = () => {
  const [e, n] = proj4("EPSG:4326", utmDef(32606)).forward([-145.4, 63.2]);
  return { epsg: 32606, xmin: Math.round(e - 4000), ymax: Math.round(n + 4000), res: 20, w: 400, h: 400 };
};
const wait = <T,>(v: T) => new Promise<T>((res) => setTimeout(() => res(v), 120));

const mock = {
  glaciers: () => wait([
    { id: "gulkana", name: "Gulkana", bbox: [-145.55, 63.22, -145.28, 63.35] },
    { id: "wolverine", name: "Wolverine", bbox: [-149.05, 60.35, -148.75, 60.45] },
    { id: "mendenhall", name: "Mendenhall", bbox: [-134.65, 58.42, -134.45, 58.55] },
  ]),
  years: (g: string) => wait(Array.from({ length: MAX_YEAR - MIN_YEAR + 1 }, (_, i): YearRow => {
    const year = MIN_YEAR + i;
    const key = `${g}${year}`;
    if (isReady(g, year)) return { year, status: "ready", area_km2_predicted: area(year), area_km2_rgi: RGI, synced: true };
    return { year, status: started.has(key) ? "processing" : "not_processed" };
  })),
  year: async (g: string, y: number): Promise<YearData> => {
    if (!isReady(g, y)) throw new HttpError(404, "not available locally");
    const a = area(y), d = a - RGI;
    const meta = {
      schema_version: 1, glacier: { name: g, rgi_id: "RGI2000-v7.0-G-01-MOCK" }, year: y,
      results: {
        area_km2_predicted: a, area_km2_rgi: RGI, area_diff_km2: d, area_diff_pct: (d / RGI) * 100,
        rgi_agreement: { overlap_km2: 16.18, predicted_outside_rgi_km2: 3.13, rgi_not_predicted_km2: 1.37, iou: 0.78, dice: 0.88, clip_buffer_m: 100 },
        n_polygons: 1, perimeter_km: 39.5, elevation_m: { min: 1250, median: 1906, mean: 1891, max: 2442 },
        confidence: { mean: 0.9, low_conf_fraction: 0.03 },
      },
      quality: { flags: y === 2007 ? ["single_scene"] : [], warnings: y === 2007 ? ["single scene: no cloud/stripe filling from the median"] : [] },
      imagery: { sensors: [y <= 2011 ? "LT05" : "LC08"], n_scenes: y === 2007 ? 1 : 3, cloud_cover: [5, 9, 12], valid_fraction: 1, dem: "aw3d30", scene_ids: [`LT05_066016_${y}0816`] },
      grid: { crs: "EPSG:32606", pixel_size_m: 20, shape: [400, 400], bounds: [MOCK_GRID().xmin, MOCK_GRID().ymax - 8000, MOCK_GRID().xmin + 8000, MOCK_GRID().ymax] },
      model: { name: "GlaViTU (global weights)" }, processing: { processed_at: "2026-11-20T00:00:00+00:00" },
    };
    const files = Object.fromEntries(
      ["outline.geojson", "confidence.tif", "elevation.tif", "meta.json", "ortho.jpg"].map((f) => [f, `/files/${g}/${y}/${f}`])
    );
    return wait({ meta, files });
  },
  outline: (y: number) => {
    const s = Math.sqrt(area(y)) * 0.004;
    const ring = Array.from({ length: 64 }, (_, i) => {
      const t = (i / 64) * 2 * Math.PI, r = 1 + 0.3 * Math.sin(3 * t) + 0.15 * Math.cos(5 * t);
      return [-145.4 + r * Math.cos(t) * s * 1.6, 63.2 + r * Math.sin(t) * s];
    });
    ring.push(ring[0]);
    return wait({ type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } }] });
  },
  raster: async (_meta: Meta, kind: "terrain" | "conf"): Promise<Raster> => {
    const { epsg, xmin, ymax, res, w, h } = MOCK_GRID();
    const values = new Float32Array(w * h);
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const u = c / w, v = r / h;
      const dx = u - 0.5, dy = v - 0.48;
      const inZone = dx * dx + dy * dy * 1.15 <= 0.28;
      if (!inZone) { values[r * w + c] = -9999; continue; }
      if (kind === "conf") {
        values[r * w + c] = 0.92 - 0.45 * Math.abs(Math.sin(u * 11 + v * 6)) ** 3;
        continue;
      }
      const ridge = 180 * Math.exp(-((u - 0.42) ** 2) / 0.018) * Math.exp(-((v - 0.35) ** 2) / 0.04);
      const ridge2 = 120 * Math.exp(-((u - 0.62) ** 2) / 0.012) * Math.exp(-((v - 0.28) ** 2) / 0.03);
      const valley = -90 * Math.exp(-((u - 0.5) ** 2) / 0.04) * Math.exp(-((v - 0.55) ** 2) / 0.08);
      const noise = 55 * Math.sin(u * 14.3) * Math.cos(v * 11.7) + 30 * Math.sin(u * 27 + v * 19);
      const slope = 1250 + 980 * (1 - v) * (0.75 + 0.25 * u);
      values[r * w + c] = slope + ridge + ridge2 + valley + noise;
    }
    return wait({ width: w, height: h, values, nodata: -9999, xmin, ymax, res, epsg });
  },
  ortho: (w: number, h: number): Promise<Uint8ClampedArray> => {
    // Simple synthetic rocky/snowy texture for mock mode
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h;
      const elev = 0.4 + 0.5 * (1 - v) + 0.1 * Math.sin(u * 12) * Math.cos(v * 9);
      const snow = elev > 0.55 ? 1 : elev > 0.4 ? (elev - 0.4) / 0.15 : 0;
      const r = Math.round(90 + 40 * elev + 110 * snow);
      const g = Math.round(95 + 35 * elev + 105 * snow);
      const b = Math.round(80 + 30 * elev + 120 * snow);
      const i = (y * w + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
    return wait(data);
  },
  start: (g: string, y: number) => {
    if (isReady(g, y)) return wait({ status: "ready" as const });
    started.set(`${g}${y}`, Date.now());
    return wait({ job_id: `${g}:${y}`, status: "running" as const, step: "queued" });
  },
  job: (id: string): Promise<Job> => {
    const [g, y] = id.split(":");
    const n = Math.floor((Date.now() - (started.get(`${g}${y}`) ?? 0)) / 1200);
    if (n >= STEPS.length - 1) { done.add(`${g}${y}`); started.delete(`${g}${y}`); return wait({ job_id: id, status: "ready", step: "ready", source: "computed" }); }
    return wait({ job_id: id, status: "running", step: STEPS[n] });
  },
};
