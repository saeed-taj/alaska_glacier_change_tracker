# Open 3D Glacier Change Tracker — frontend

```bash
npm install
npm run dev:mock     # synthetic data + Cesium globe
npm run dev          # real API (uvicorn on :8000)
npm run build
```

## Modes

| Mode | What you see |
|------|----------------|
| **Explore** | Dark Cesium globe, glacier pins, fly-to |
| **Inspect** | Your DEM + ortho 3D, year strip, metrics |

Flow: open app → Earth → click pin (or select glacier + Inspect) → fly → local 3D analysis.

## Optional Cesium Ion token

For higher-quality world terrain:

```bash
export VITE_CESIUM_ION_TOKEN=your_token
```

Without a token the app still runs (Esri World Imagery tiles + ellipsoid).

## Package files (Inspect)

```
outline.geojson  confidence.tif  elevation.tif  ortho.jpg  meta.json
```

## Stack

- React + Vite + TypeScript
- Cesium (Explore)
- Three.js (Inspect mesh)
- geotiff.js + proj4

Attribution: Esri World Imagery on the globe; your orthophoto on the local mesh.
