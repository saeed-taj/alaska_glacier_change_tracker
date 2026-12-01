import { describe, expect, it } from "vitest";
import proj4 from "proj4";
import { boundary, buildMesh, compareStats, composeTexture, epsgOf, projectRings, rasterize, utmDef, type Raster } from "./geo";

const count = (m: Uint8Array) => m.reduce((s, v) => s + v, 0);
const square = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

describe("rasterize", () => {
  it("fills pixels whose centre is inside", () => expect(count(rasterize([square(2, 2, 6, 5)], 10, 8))).toBe(12)); // cols 2-5 x rows 2-4
  it("leaves holes empty (even-odd)", () => expect(count(rasterize([square(1, 1, 9, 7), square(3, 3, 5, 5)], 10, 8))).toBe(8 * 6 - 4));
  it("clips to the grid", () => expect(count(rasterize([square(-5, -5, 3, 3)], 10, 8))).toBe(9));
  it("handles concave shapes", () => {
    const l = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 6], [0, 6]];
    expect(count(rasterize([l], 8, 8))).toBe(6 * 2 + 2 * 4);
  });
});

describe("projection", () => {
  it("maps lon/lat back to the pixel it came from", () => {
    const [lon, lat] = proj4(utmDef(32606), "EPSG:4326").forward([501005, 7002995]);
    const [[p]] = projectRings([[[lon, lat]]], { epsg: 32606, xmin: 500000, ymax: 7003000, res: 10 });
    expect(p[0]).toBeCloseTo(100.5, 3); expect(p[1]).toBeCloseTo(0.5, 3);
  });
  it("builds UTM definitions and rejects other CRSs", () => {
    expect(epsgOf("EPSG:32606")).toBe(32606);
    expect(utmDef(32706)).toContain("+south");
    expect(() => utmDef(3857)).toThrow();
  });
});

describe("boundary and compare", () => {
  it("a filled 3x3 block has 8 boundary pixels", () => {
    const m = rasterize([square(1, 1, 4, 4)], 5, 5);
    expect(count(boundary(m, 5, 5))).toBe(8);
  });
  it("counts gained and lost area on the grid", () => {
    const a = rasterize([square(0, 0, 4, 4)], 10, 10), b = rasterize([square(2, 0, 7, 4)], 10, 10);
    const s = compareStats(a, b, { res: 10 }, 2003, 2013);                        // pixel = 100 m2 = 0.0001 km2
    expect(s.lost).toBeCloseTo(8 * 0.0001); expect(s.gained).toBeCloseTo(12 * 0.0001);
    expect(s.areaA).toBeCloseTo(16 * 0.0001); expect(s.areaB).toBeCloseTo(20 * 0.0001); expect(s.net).toBeCloseTo(4 * 0.0001);
  });
});

const raster = (w: number, h: number, f: (c: number, r: number) => number): Raster => {
  const values = new Float32Array(w * h);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) values[r * w + c] = f(c, r);
  return { width: w, height: h, values, nodata: -9999, xmin: 0, ymax: 0, res: 10, epsg: 32606 };
};

describe("buildMesh", () => {
  const r = raster(4, 3, (c, row) => (c === 0 && row === 0 ? -9999 : 1000 + c * 100));
  it("puts north at -z, heights above the lowest valid pixel, and skips triangles touching no-data", () => {
    const m = buildMesh(r, 1);
    expect(m.positions[2]).toBeLessThan(m.positions[3 * 4 + 2]);                  // row 0 is further north than row 1
    expect(m.base).toBe(1000); expect(m.top).toBe(1300); expect(m.positions[3 * 3 + 1]).toBeCloseTo(0.3);
    expect(Array.from(m.index)).not.toContain(0);                                // vertex 0 has no elevation
    expect(m.index.length).toBeLessThan(6 * 6); expect(m.index.length % 3).toBe(0);
  });
  it("faces every triangle up", () => {
    const m = buildMesh(raster(5, 5, (c, row) => 1000 + c + row), 1);
    for (let t = 0; t < m.index.length; t += 3) {
      const p = [0, 1, 2].map((k) => Array.from(m.positions.subarray(3 * m.index[t + k], 3 * m.index[t + k] + 3)));
      const u = p[1].map((v, i) => v - p[0][i]), v = p[2].map((x, i) => x - p[0][i]);
      expect(u[2] * v[0] - u[0] * v[2]).toBeGreaterThan(0);                      // y component of u x v
    }
  });
  it("half resolution uses about a quarter of the vertices", () => {
    expect(buildMesh(raster(101, 101, () => 1), 2).positions.length / 3).toBe(51 * 51);
  });
});

describe("composeTexture", () => {
  const e = raster(6, 6, (c, r) => (c === 5 ? -9999 : 1000 + r * 10));
  it("leaves no-data transparent and tints inside the outline", () => {
    const a = rasterize([square(1, 1, 4, 4)], 6, 6);
    const t = composeTexture({ elev: e, a, mode: "outline" });
    expect(t[(0 * 6 + 5) * 4 + 3]).toBe(0);                                      // nodata column
    expect(t[(0 * 6 + 0) * 4 + 3]).toBe(255);
    const inside = (2 * 6 + 2) * 4, outside = (0 * 6 + 0) * 4;
    expect(t[inside + 2]).toBeGreaterThan(t[outside + 2]);                       // blue overlay raises the blue channel
  });
  it("paints gained and lost areas in different colours", () => {
    const big = raster(12, 12, (_c, r) => 1000 + r * 10);
    const a = rasterize([square(0, 0, 8, 8)], 12, 12), b = rasterize([square(4, 0, 12, 8)], 12, 12);
    const t = composeTexture({ elev: big, a, b, mode: "outline" });
    const px = (c: number, r: number) => Array.from(t.subarray((r * 12 + c) * 4, (r * 12 + c) * 4 + 3));
    expect(px(2, 4)[0]).toBeGreaterThan(px(2, 4)[2]);                            // only in the earlier year (lost): red wins
    expect(px(9, 4)[2]).toBeGreaterThan(px(9, 4)[0]);                            // only in the later year (gained): blue wins
  });
});
