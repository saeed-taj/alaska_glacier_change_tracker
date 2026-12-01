import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { buildMesh, type Raster } from "./geo";

// Owns everything WebGL: renderer, camera, orbit controls and ONE terrain mesh.
// Geometry is built once per glacier; year / layer / compare only swaps the texture.
export class TerrainScene {
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.01, 2000);
  private controls: OrbitControls;
  private mesh: THREE.Mesh | null = null;
  private tex: THREE.DataTexture | null = null;
  private ro: ResizeObserver;
  private raf = 0;
  private extent = 10;
  private heightKm = 1;
  private exag = 1.8;

  constructor(private el: HTMLElement) {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = false;
    el.appendChild(this.renderer.domElement);

    // Deep alpine sky + soft fog
    this.scene.background = new THREE.Color(0x0a1424);
    this.scene.fog = new THREE.FogExp2(0x0a1424, 0.009);

    // Lighting – warm key from high sun, cool fill, soft rim
    this.scene.add(new THREE.AmbientLight(0xc8d8f0, 0.38));

    const hemi = new THREE.HemisphereLight(0xb8d4f0, 0x3a2a18, 0.45);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1e0, 1.95);
    key.position.set(-1.6, 1.9, -1.1);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0x9ec8ff, 0.48);
    fill.position.set(1.4, 0.5, 0.9);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xddeeff, 0.32);
    rim.position.set(0.2, 0.35, 1.6);
    this.scene.add(rim);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.rotateSpeed = 0.65;
    this.controls.zoomSpeed = 0.9;
    this.controls.addEventListener("change", () => this.invalidate());
    this.controls.addEventListener("start", () => this.invalidate());

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();

    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      if (this.controls.update()) this.renderer.render(this.scene, this.camera);
    };
    this.raf = requestAnimationFrame(loop);
  }

  invalidate() {
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  setTerrain(r: Raster, step: number) {
    this.disposeMesh();
    const m = buildMesh(r, step);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(m.uvs, 2));
    g.setIndex(new THREE.BufferAttribute(m.index, 1));
    g.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      map: this.tex,
      roughness: 0.72,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.55,
    });

    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.scale.y = this.exag;
    this.scene.add(this.mesh);

    this.extent = m.extentKm;
    this.heightKm = m.heightKm;
    this.camera.near = this.extent * 0.006;
    this.camera.far = this.extent * 50;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = this.extent * 0.10;
    this.controls.maxDistance = this.extent * 5.0;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.target.set(0, this.heightKm * this.exag * 0.22, 0);
    this.resetView();
  }

  setTexture(rgba: Uint8Array, w: number, h: number) {
    const t = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
    t.needsUpdate = true;
    this.tex?.dispose();
    this.tex = t;
    if (this.mesh) {
      const mat = this.mesh.material as THREE.MeshStandardMaterial;
      mat.map = t;
      mat.needsUpdate = true;
    }
    this.invalidate();
  }

  setExaggeration(x: number) {
    this.exag = x;
    if (this.mesh) this.mesh.scale.y = x;
    this.invalidate();
  }

  resetView() {
    const e = this.extent;
    const h = this.heightKm * this.exag;
    this.camera.position.set(e * 0.12, e * 0.48 + h * 0.85, e * 1.05);
    this.controls.target.set(0, h * 0.18, 0);
    this.controls.update();
    this.invalidate();
  }

  private disposeMesh() {
    if (!this.mesh) return;
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh = null;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.disposeMesh();
    this.tex?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
