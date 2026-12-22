import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/**
 * Shared GLB loader + cache so every real CS2 model is downloaded only once.
 */
const gltfLoader = new GLTFLoader();
const modelPromiseCache = new Map();

export function loadCachedGLB(url) {
  if (!modelPromiseCache.has(url)) {
    const p = new Promise((resolve, reject) => {
      gltfLoader.load(
        url,
        (gltf) => resolve(gltf.scene),
        undefined,
        (err) => {
          modelPromiseCache.delete(url);
          reject(err);
        }
      );
    });
    modelPromiseCache.set(url, p);
  }
  return modelPromiseCache.get(url).then((src) => src.clone(true));
}

/**
 * Normalize & center any loaded CS2 .glb so it fits cleanly inside a target bounding box.
 */
function normalizeModel(root, targetExtent = 2.4, kind = 'weapon') {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = targetExtent / maxDim;

  const wrapper = new THREE.Group();
  root.position.sub(center);
  wrapper.add(root);
  wrapper.scale.setScalar(scale);

  // Enhance material response for dark studio lighting without blowing out textures
  root.traverse((obj) => {
    if (obj.isMesh && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if ('envMapIntensity' in m) m.envMapIntensity = 1.15;
        if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
        if (m.emissiveMap) m.emissiveMap.colorSpace = THREE.SRGBColorSpace;
        // Ensure subtle PBR legibility on dark CS2 materials
        if (kind === 'weapon' && typeof m.metalness === 'number') {
          m.roughness = Math.min(Math.max(m.roughness ?? 0.42, 0.22), 0.72);
        }
      }
    }
  });

  // Compute post-scale tight bounding sphere radius for exact camera auto-fit
  wrapper.updateMatrixWorld(true);
  const finalBox = new THREE.Box3().setFromObject(wrapper);
  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);
  const sphere = new THREE.Sphere();
  finalBox.getBoundingSphere(sphere);

  return { wrapper, finalSize, radius: Math.max(sphere.radius, 0.5) };
}

function addStudioLights(scene, accentHex = 0x4ade80) {
  const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 1.35);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff7ed, 2.35);
  key.position.set(4.5, 5.5, 5.5);
  scene.add(key);

  const rim = new THREE.DirectionalLight(accentHex, 1.65);
  rim.position.set(-5.0, 2.5, -4.0);
  scene.add(rim);

  const fill = new THREE.DirectionalLight(0x93c5fd, 0.95);
  fill.position.set(-3.5, -1.5, 4.0);
  scene.add(fill);
}

/**
 * Bounded Interactive 3D Stage (Hero / Showcase / Inspector Modal).
 * Always fits the loaded GLB cleanly INSIDE its container frame — zero overflow!
 */
export class BoundedModelViewer {
  constructor(container, { autoRotate = true, allowZoom = true, accent = 0x4ade80, pad = 1.38 } = {}) {
    this.container = container;
    this.pad = pad;
    this.accent = accent;
    this.currentGroup = null;
    this.currentUrl = null;
    this.loadSeq = 0;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'bounded-webgl-canvas';
    this.container.prepend(this.renderer.domElement);

    this.scene = new THREE.Scene();
    addStudioLights(this.scene, accent);

    // Subtle glowing pedestal ring right under the model
    const ringGeo = new THREE.RingGeometry(1.15, 1.21, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
    });
    this.pedestalRing = new THREE.Mesh(ringGeo, ringMat);
    this.pedestalRing.rotation.x = -Math.PI / 2;
    this.pedestalRing.position.y = -1.15;
    this.scene.add(this.pedestalRing);

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.05, 80);
    this.camera.position.set(0, 0.4, 5.2);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.enableZoom = allowZoom;
    this.controls.autoRotate = autoRotate;
    this.controls.autoRotateSpeed = 1.5;
    this.controls.minDistance = 1.5;
    this.controls.maxDistance = 12;

    this.clock = new THREE.Clock();
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this.container);
    this.resize();
    this._animate();
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    if (this._lastFit) {
      this._fitCamera(this._lastFit.finalSize, this._lastFit.radius, this._lastFit.kind, false);
    }
  }

  _fitCamera(finalSize, radius, kind, resetAngle = true) {
    this._lastFit = { finalSize, radius, kind };
    const aspect = this.camera.aspect || 1;
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);

    // Exact Box3 perspective distance so model NEVER clips horizontally or vertically!
    const distH = (finalSize.y * 0.5) / Math.tan(vFov / 2);
    const distW = (Math.max(finalSize.x, finalSize.z) * 0.5) / Math.tan(hFov / 2);
    const distS = radius / Math.sin(Math.min(vFov, hFov) / 2);
    const dist = Math.max(distH, distW, distS * 0.88) * this.pad;

    this.controls.minDistance = dist * 0.55;
    this.controls.maxDistance = dist * 2.1;

    if (resetAngle) {
      const elev = kind === 'zombie' ? 0.14 : 0.22;
      const azim = kind === 'zombie' ? 0.22 : -0.45;
      this.camera.position.set(
        Math.sin(azim) * dist,
        Math.sin(elev) * dist,
        Math.cos(azim) * dist
      );
      this.controls.target.set(0, 0, 0);
      this.controls.update();
    }
    this.pedestalRing.position.y = -(finalSize.y * 0.5) - 0.14;
    const ringScale = Math.max(0.65, Math.min(1.4, Math.max(finalSize.x, finalSize.z) * 0.52));
    this.pedestalRing.scale.setScalar(ringScale);
  }

  async loadModel(url, { kind = 'weapon', onLoading } = {}) {
    if (this.currentUrl === url && this.currentGroup) return;
    const seq = ++this.loadSeq;
    this.currentUrl = url;
    if (onLoading) onLoading(true);

    try {
      const raw = await loadCachedGLB(url);
      if (seq !== this.loadSeq) return;

      if (this.currentGroup) {
        this.scene.remove(this.currentGroup);
        this.currentGroup = null;
      }

      const { wrapper, finalSize, radius } = normalizeModel(raw, 2.5, kind);
      this.currentGroup = wrapper;
      this.scene.add(wrapper);
      this._fitCamera(finalSize, radius, kind, true);
    } catch (err) {
      console.error('[BoundedModelViewer] failed to load', url, err);
    } finally {
      if (seq === this.loadSeq && onLoading) onLoading(false);
    }
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const t = this.clock.getElapsedTime();
    if (this.currentGroup) {
      this.currentGroup.position.y = Math.sin(t * 1.6) * 0.045;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}

/**
 * Single Shared Scissor-Rendered WebGL Engine for ALL Weapon & Zombie Cards!
 * Uses ONLY 1 WebGL context to render 18+ real 3D .glb models smoothly with lazy IntersectionObserver loading.
 */
export class CardModelShelf {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'cards-scissor-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(this.canvas);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setScissorTest(true);

    this.slots = new Map(); // element -> slot state
    this.clock = new THREE.Clock();

    this._io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const slot = this.slots.get(e.target);
          if (!slot) continue;
          slot.visible = e.isIntersecting;
          if (e.isIntersecting && !slot.loading && !slot.loaded) {
            this._loadSlot(slot);
          }
        }
      },
      { rootMargin: '220px 0px' }
    );

    window.addEventListener('resize', () => this._resize());
    this._resize();
    this._animate();
  }

  _resize() {
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  register(el, { url, kind = 'weapon', accent = 0x4ade80 }) {
    const scene = new THREE.Scene();
    addStudioLights(scene, accent);

    const camera = new THREE.PerspectiveCamera(34, 1.6, 0.05, 50);
    camera.position.set(0, 0.25, 4.4);

    const slot = {
      el,
      url,
      kind,
      scene,
      camera,
      wrapper: null,
      visible: false,
      loaded: false,
      loading: false,
      hovered: false,
      spinY: kind === 'zombie' ? 0.2 : -0.45,
      basePhase: Math.random() * Math.PI * 2,
    };

    el.addEventListener('pointerenter', () => { slot.hovered = true; });
    el.addEventListener('pointerleave', () => { slot.hovered = false; });

    this.slots.set(el, slot);
    this._io.observe(el);
  }

  clearContainer(parentEl) {
    for (const [el, slot] of this.slots.entries()) {
      if (parentEl.contains(el)) {
        this._io.unobserve(el);
        this.slots.delete(el);
      }
    }
  }

  async _loadSlot(slot) {
    slot.loading = true;
    const loaderBadge = slot.el.querySelector('.model-loading');
    try {
      const raw = await loadCachedGLB(slot.url);
      if (!this.slots.has(slot.el)) return;
      const { wrapper, finalSize, radius } = normalizeModel(raw, 2.35, slot.kind);
      slot.wrapper = wrapper;
      slot.finalSize = finalSize;
      slot.radius = radius;
      slot.scene.add(wrapper);
      slot.loaded = true;
      if (loaderBadge) loaderBadge.remove();
    } catch (err) {
      if (loaderBadge) loaderBadge.textContent = 'Lỗi tải 3D';
      console.error('[CardModelShelf] failed', slot.url, err);
    } finally {
      slot.loading = false;
    }
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    const w = window.innerWidth;
    const h = window.innerHeight;

    this.renderer.setScissorTest(false);
    this.renderer.clear();
    this.renderer.setScissorTest(true);

    for (const slot of this.slots.values()) {
      if (!slot.visible || !slot.loaded || !slot.wrapper) continue;
      const rect = slot.el.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4 || rect.bottom < 0 || rect.top > h || rect.right < 0 || rect.left > w) {
        continue;
      }

      const aspect = rect.width / rect.height;
      if (Math.abs(slot.camera.aspect - aspect) > 0.01) {
        slot.camera.aspect = aspect;
        slot.camera.updateProjectionMatrix();
      }

      // Auto-fit camera cleanly inside this card's exact aspect ratio
      const vFov = THREE.MathUtils.degToRad(slot.camera.fov);
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
      const fs = slot.finalSize;
      const distH = (fs.y * 0.5) / Math.tan(vFov / 2);
      const distW = (Math.max(fs.x, fs.z) * 0.5) / Math.tan(hFov / 2);
      const dist = Math.max(distH, distW, slot.radius * 1.45) * 1.28;
      slot.camera.position.set(0, slot.kind === 'zombie' ? 0.18 : 0.28, dist);
      slot.camera.lookAt(0, 0, 0);

      // Smooth turntable rotation (faster on hover)
      slot.spinY += dt * (slot.hovered ? 1.55 : 0.52);
      slot.wrapper.rotation.y = slot.spinY;
      slot.wrapper.position.y = Math.sin(t * 1.9 + slot.basePhase) * 0.04;

      const left = Math.floor(rect.left);
      const bottom = Math.floor(h - rect.bottom);
      const rw = Math.floor(rect.width);
      const rh = Math.floor(rect.height);

      this.renderer.setViewport(left, bottom, rw, rh);
      this.renderer.setScissor(left, bottom, rw, rh);
      this.renderer.render(slot.scene, slot.camera);
    }
  }
}
