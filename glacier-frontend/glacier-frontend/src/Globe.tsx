import { useEffect, useRef, useState } from "react";
import type { Glacier } from "./api";

/** Approximate centroids for known Alaska benchmarks (used when API has no bbox). */
const FALLBACK: Record<string, { lon: number; lat: number }> = {
  gulkana: { lon: -145.42, lat: 63.28 },
  wolverine: { lon: -148.91, lat: 60.39 },
  mendenhall: { lon: -134.55, lat: 58.48 },
};

function coords(g: Glacier): { lon: number; lat: number } | null {
  if (g.bbox && g.bbox.length >= 4) {
    const [w, s, e, n] = g.bbox;
    return { lon: (w + e) / 2, lat: (s + n) / 2 };
  }
  return FALLBACK[g.id] ?? null;
}

/**
 * Explore mode: dark Cesium globe with glacier pins.
 * Start far out so the user can orbit/zoom. Click a pin → fly in → Inspect.
 */
export default function Globe({
  glaciers,
  selectedId,
  onSelect,
  onArrived,
}: {
  glaciers: Glacier[];
  selectedId: string;
  onSelect: (id: string) => void;
  onArrived: (id: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<any>(null);
  const entitiesRef = useRef<Map<string, any>>(new Map());
  const [ready, setReady] = useState(false);
  const flying = useRef(false);

  // Create viewer once
  useEffect(() => {
    let viewer: any;
    let cancelled = false;

    (async () => {
      const Cesium = await import("cesium");
      await import("cesium/Build/Cesium/Widgets/widgets.css");
      if (cancelled || !container.current) return;

      const token = import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined;
      if (token) Cesium.Ion.defaultAccessToken = token;

      viewer = new Cesium.Viewer(container.current, {
        animation: false,
        timeline: false,
        baseLayerPicker: false,
        geocoder: false,
        homeButton: false,
        sceneModePicker: false,
        navigationHelpButton: false,
        fullscreenButton: false,
        infoBox: false,
        selectionIndicator: false,
        creditContainer: document.createElement("div"),
        // Keep default controllers: rotate / zoom / pan all work
        terrain: token ? Cesium.Terrain.fromWorldTerrain() : undefined,
      });

      viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString("#0b1220");
      viewer.scene.backgroundColor = Cesium.Color.fromCssColorString("#070a10");
      if (viewer.scene.skyAtmosphere) {
        viewer.scene.skyAtmosphere.hueShift = -0.05;
        viewer.scene.skyAtmosphere.saturationShift = -0.1;
        viewer.scene.skyAtmosphere.brightnessShift = -0.2;
      }
      viewer.scene.globe.enableLighting = false;
      viewer.scene.globe.showGroundAtmosphere = true;
      viewer.scene.fog.enabled = true;
      viewer.scene.fog.density = 0.00015;

      // Make sure the canvas receives mouse/wheel events
      const canvas = viewer.scene.canvas as HTMLCanvasElement;
      canvas.style.outline = "none";
      canvas.tabIndex = 0;

      // Satellite basemap (no Ion required)
      viewer.imageryLayers.removeAll();
      viewer.imageryLayers.addImageryProvider(
        new Cesium.UrlTemplateImageryProvider({
          url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
          maximumLevel: 17,
          credit: "Esri, Maxar, Earthstar Geographics, and the GIS User Community",
        }),
      );

      // Start FAR out — whole-Earth context, Alaska roughly in view
      viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(-140, 40, 18_000_000),
        orientation: {
          heading: 0,
          pitch: Cesium.Math.toRadians(-90), // look straight at the globe
          roll: 0,
        },
      });

      // Only handle pin clicks; leave zoom/rotate/pan to Cesium defaults
      viewer.screenSpaceEventHandler.setInputAction((click: any) => {
        const picked = viewer.scene.pick(click.position);
        const id = picked?.id?._glacierId;
        if (typeof id === "string") {
          onSelect(id);
          flyToGlacier(viewer, Cesium, id, glaciers, onArrived, flying);
        }
      }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

      viewerRef.current = viewer;
      setReady(true);
    })().catch((e) => console.error("Cesium failed to start:", e));

    return () => {
      cancelled = true;
      setReady(false);
      if (viewer && !viewer.isDestroyed()) viewer.destroy();
      viewerRef.current = null;
      entitiesRef.current.clear();
    };
    // onSelect/onArrived/glaciers used only inside click handler after mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync pins when viewer is ready or glacier list changes
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !ready) return;
    let cancelled = false;

    (async () => {
      const Cesium = await import("cesium");
      if (cancelled || viewer.isDestroyed()) return;

      for (const e of entitiesRef.current.values()) viewer.entities.remove(e);
      entitiesRef.current.clear();

      for (const g of glaciers) {
        const c = coords(g);
        if (!c) continue;

        const isSelected = g.id === selectedId;
        const entity = viewer.entities.add({
          id: `glacier-${g.id}`,
          position: Cesium.Cartesian3.fromDegrees(c.lon, c.lat, 1500),
          point: {
            pixelSize: isSelected ? 16 : 13,
            color: Cesium.Color.fromCssColorString(isSelected ? "#60a5fa" : "#3b82f6"),
            outlineColor: Cesium.Color.WHITE,
            outlineWidth: 2,
            // No terrain without Ion → use NONE so the pin is always visible
            heightReference: Cesium.HeightReference.NONE,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
            scaleByDistance: new Cesium.NearFarScalar(1.5e5, 1.4, 1.2e7, 0.6),
          },
          label: {
            text: g.name,
            font: "600 14px Inter, system-ui, sans-serif",
            fillColor: Cesium.Color.WHITE,
            outlineColor: Cesium.Color.fromCssColorString("#070a10"),
            outlineWidth: 4,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -18),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString("#0c0e12cc"),
            backgroundPadding: new Cesium.Cartesian2(10, 6),
            scaleByDistance: new Cesium.NearFarScalar(1.5e5, 1.0, 1.2e7, 0.5),
          },
        });
        (entity as any)._glacierId = g.id;
        entitiesRef.current.set(g.id, entity);
      }

      viewer.scene.requestRender?.();
    })();

    return () => { cancelled = true; };
  }, [glaciers, selectedId, ready]);

  return (
    <div className="globe-wrap">
      <div className="globe" ref={container} />
      <div className="globe-hint">
        <span>Drag to rotate · scroll to zoom · click a pin to inspect</span>
        <span className="globe-credit">Imagery © Esri · Globe powered by Cesium</span>
      </div>
    </div>
  );
}

/** Fly in only when the user clicks a pin (not on initial page load). */
function flyToGlacier(
  viewer: any,
  Cesium: any,
  id: string,
  glaciers: Glacier[],
  onArrived: (id: string) => void,
  flying: { current: boolean },
) {
  const g = glaciers.find((x) => x.id === id);
  const c = g ? coords(g) : FALLBACK[id];
  if (!c || flying.current) return;

  flying.current = true;
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(c.lon, c.lat, 420_000),
    orientation: {
      heading: Cesium.Math.toRadians(15),
      pitch: Cesium.Math.toRadians(-55),
      roll: 0,
    },
    duration: 2.2,
    complete: () => {
      flying.current = false;
      setTimeout(() => onArrived(id), 500);
    },
    cancel: () => {
      flying.current = false;
    },
  });
}
