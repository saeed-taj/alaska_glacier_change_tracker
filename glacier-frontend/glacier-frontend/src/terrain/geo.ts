// Pure terrain maths: no DOM, no WebGL, so every function here is unit-tested.
import proj4 from "proj4";

export interface Raster {
  width: number; height: number; values: Float32Array; nodata: number | null;
  xmin: number; ymax: number; res: number; epsg: number;   // top-left corner and pixel size in metres (UTM)
}
export type Ring = number[][];

export const epsgOf = (crs: string): number => Number(String(crs).replace(/^EPSG:/i, ""));

export function utmDef(epsg: number): string {
  const north = epsg >= 32601 && epsg <= 32660, south = epsg >= 32701 && epsg <= 32760;
  if (!north && !south) throw new Error(`Unsupported CRS EPSG:${epsg} (expected a WGS84 UTM zone)`);
  return `+proj=utm +zone=${epsg % 100}${south ? " +south" : ""} +datum=WGS84 +units=m +no_defs`;
}

const valid = (v: number, nodata: number | null) => Number.isFinite(v) && v !== nodata;

export function geojsonRings(gj: any): Ring[] {
  return (gj?.features ?? []).flatMap((f: any) =>
    f.geometry?.type === "Polygon" ? f.geometry.coordinates : f.geometry?.type === "MultiPolygon" ? f.geometry.coordinates.flat() : []);
}

/** lon/lat rings -> pixel coordinates of the raster grid (x to the right, y downwards, row 0 = north). */
export function projectRings(rings: Ring[], r: Pick<Raster, "epsg" | "xmin" | "ymax" | "res">): Ring[] {
  const fwd = proj4("EPSG:4326", utmDef(r.epsg));
  return rings.map((ring) => ring.map(([lon, lat]) => {
    const [e, n] = fwd.forward([lon, lat]);
    return [(e - r.xmin) / r.res, (r.ymax - n) / r.res];
  }));
}

/** Even-odd scanline fill: holes (inner rings) come out empty. A pixel is inside when its CENTRE is inside. */
export function rasterize(rings: Ring[], w: number, h: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  const edges: number[][] = [];                         // [yTop, yBottom, xAtTop, dx/dy]
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [x0, y0] = ring[i], [x1, y1] = ring[(i + 1) % ring.length];
      if (y0 === y1) continue;
      edges.push(y0 < y1 ? [y0, y1, x0, (x1 - x0) / (y1 - y0)] : [y1, y0, x1, (x0 - x1) / (y0 - y1)]);
    }
  }
  for (let r = 0; r < h; r++) {
    const yc = r + 0.5, xs: number[] = [];
    for (const [yt, yb, x0, k] of edges) if (yt <= yc && yc < yb) xs.push(x0 + (yc - yt) * k);
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const c0 = Math.max(0, Math.ceil(xs[i] - 0.5)), c1 = Math.min(w, Math.ceil(xs[i + 1] - 0.5));
      if (c1 > c0) mask.fill(1, r * w + c0, r * w + c1);
    }
  }
  return mask;
}

export function boundary(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (mask[i] && (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w])) out[i] = 1;
  }
  return out;
}

export function thicken(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(mask);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mask[y * w + x]) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) out[yy * w + xx] = 1;
    }
  }
  return out;
}

export interface CompareStats { yearA: number; yearB: number; areaA: number; areaB: number; gained: number; lost: number; net: number }

/** a = earlier year, b = later year. Counted on the 10 m grid, so these are raster estimates. */
export function compareStats(a: Uint8Array, b: Uint8Array, r: Pick<Raster, "res">, yearA: number, yearB: number): CompareStats {
  let both = 0, lost = 0, gained = 0;
  for (let i = 0; i < a.length; i++) { if (a[i] && b[i]) both++; else if (a[i]) lost++; else if (b[i]) gained++; }
  const km2 = (n: number) => (n * r.res * r.res) / 1e6;
  return { yearA, yearB, areaA: km2(both + lost), areaB: km2(both + gained), gained: km2(gained), lost: km2(lost), net: km2(gained - lost) };
}

// ---- colours -------------------------------------------------------------------------------------------
type RGB = [number, number, number];
const ramp = (stops: [number, RGB][], t: number): RGB => {
  t = Math.min(1, Math.max(0, t));
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1], [t1, c1] = stops[i], k = (t - t0) / (t1 - t0 || 1);
      return [c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k];
    }
  }
  return stops[stops.length - 1][1];
};

// Natural alpine hypsometric ramp (fallback when no ortho)
export const hypso = (t: number) => ramp([
  [0.00, [62,  92,  58]],
  [0.18, [98, 112,  72]],
  [0.38, [140, 128,  96]],
  [0.58, [168, 155, 132]],
  [0.78, [198, 190, 178]],
  [1.00, [236, 238, 242]],
], t);

export const iceColor = (t: number): RGB => ramp([
  [0.0, [210, 228, 245]],
  [0.5, [232, 242, 252]],
  [1.0, [248, 252, 255]],
], t);

export const confColor = (t: number) => ramp([[0, [207, 34, 46]], [0.5, [212, 167, 44]], [1, [26, 127, 55]]], t);

const BLUE: RGB = [9, 105, 218], RED: RGB = [207, 34, 46], GREY: RGB = [150, 170, 200];
const EDGE_B: RGB = [10, 48, 105], EDGE_A: RGB = [164, 14, 38];
const ICE_EDGE: RGB = [30, 80, 160];

export interface Layers {
  elev: Raster;
  a: Uint8Array | null;
  b?: Uint8Array | null;
  conf?: Raster | null;
  mode: "outline" | "confidence";
  /** Optional true-color orthophoto already resized to elev.width x elev.height (RGBA or RGB). */
  ortho?: Uint8ClampedArray | Uint8Array | null;
}

/** One RGBA image on the DEM grid.
 *  Base = ortho (if provided) else hypsometric tint.
 *  Then outline / confidence / compare overlays are painted on top. */
export function composeTexture({ elev, a, b, conf, mode, ortho }: Layers): Uint8Array {
  const { width: w, height: h, values, nodata } = elev;
  const out = new Uint8Array(w * h * 4);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < values.length; i++) if (valid(values[i], nodata)) { if (values[i] < lo) lo = values[i]; if (values[i] > hi) hi = values[i]; }
  const span = hi > lo ? hi - lo : 1;
  const useConf = mode === "confidence" && !b && !!conf && conf.width === w && conf.height === h;
  const edgeA = a ? thicken(boundary(a, w, h), w, h) : null;
  const edgeB = b ? thicken(boundary(b, w, h), w, h) : null;
  const mix = (c: RGB, o: RGB, k: number): RGB => [c[0] + (o[0] - c[0]) * k, c[1] + (o[1] - c[1]) * k, c[2] + (o[2] - c[2]) * k];

  const hasOrtho = !!ortho && ortho.length >= w * h * 3;
  const orthoChannels = hasOrtho ? (ortho!.length >= w * h * 4 ? 4 : 3) : 0;

  for (let i = 0; i < w * h; i++) {
    if (!valid(values[i], nodata)) continue;
    const elevT = (values[i] - lo) / span;
    let c: RGB;

    if (hasOrtho) {
      const o = i * orthoChannels;
      c = [ortho![o], ortho![o + 1], ortho![o + 2]];
    } else {
      c = hypso(elevT);
    }

    const inA = !!a && a[i] === 1, inB = !!b && b[i] === 1;

    if (b) {
      // Compare mode: tint the real texture
      if (inA && inB) c = mix(c, GREY, 0.22);
      else if (inA) c = mix(c, RED, 0.55);
      else if (inB) c = mix(c, BLUE, 0.55);
      if (edgeA && edgeA[i]) c = EDGE_A;
      if (edgeB && edgeB[i]) c = EDGE_B;
    } else if (inA) {
      if (useConf && valid(conf!.values[i], conf!.nodata)) {
        c = mix(c, confColor(conf!.values[i]), 0.70);
      } else if (!hasOrtho) {
        // Only apply artificial ice tint when we have no real ortho
        c = mix(c, iceColor(elevT), 0.65);
      }
      // With real ortho the ice already looks correct; just draw a clean edge
      if (edgeA && edgeA[i]) c = ICE_EDGE;
    }

    out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = 255;
  }
  return out;
}

// ---- mesh ----------------------------------------------------------------------------------------------
/** Height grid -> triangle mesh in kilometres. x = east, z = SOUTH (so north points away from the camera), y = up.
 *  Vertices without elevation (outside the RGI zone) are left out, so the terrain follows the zone's shape. */
export function buildMesh(r: Raster, step: number) {
  const nx = Math.floor((r.width - 1) / step) + 1, ny = Math.floor((r.height - 1) / step) + 1;
  let base = Infinity, top = -Infinity;
  for (let i = 0; i < r.values.length; i++) {
    const v = r.values[i];
    if (valid(v, r.nodata)) { if (v < base) base = v; if (v > top) top = v; }
  }
  if (!Number.isFinite(base)) throw new Error("elevation raster has no valid pixels");
  const positions = new Float32Array(nx * ny * 3), uvs = new Float32Array(nx * ny * 2), ok = new Uint8Array(nx * ny);
  const km = r.res / 1000;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = i * step, row = j * step, k = j * nx + i, v = r.values[row * r.width + c];
    positions[3 * k] = (c + 0.5 - r.width / 2) * km;
    positions[3 * k + 2] = (row + 0.5 - r.height / 2) * km;
    if (valid(v, r.nodata)) { positions[3 * k + 1] = (v - base) / 1000; ok[k] = 1; }
    uvs[2 * k] = (c + 0.5) / r.width;
    uvs[2 * k + 1] = (row + 0.5) / r.height;      // row 0 = north = first row of the texture
  }
  const index = new Uint32Array((nx - 1) * (ny - 1) * 6);
  let n = 0;
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    if (ok[a] && ok[c] && ok[b]) { index[n++] = a; index[n++] = c; index[n++] = b; }
    if (ok[b] && ok[c] && ok[d]) { index[n++] = b; index[n++] = c; index[n++] = d; }
  }
  return { positions, uvs, index: index.subarray(0, n), base, top, extentKm: Math.max(r.width, r.height) * km, heightKm: (top - base) / 1000 };
}
