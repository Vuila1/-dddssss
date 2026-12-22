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

export function createStudioEnv(renderer) {
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x161f2e);

    const addPanel = (color, w, h, pos, rot) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
      );
      m.position.set(pos[0], pos[1], pos[2]);
      m.rotation.set(rot[0], rot[1], rot[2]);
      envScene.add(m);
    };
    addPanel(new THREE.Color(3.4, 3.2, 2.8), 26, 12, [0, 14, 2], [Math.PI * 0.5, 0, 0]);
    addPanel(new THREE.Color(2.6, 2.5, 2.3), 18, 12, [15, 7, 10], [0, -Math.PI * 0.35, 0]);
    addPanel(new THREE.Color(1.3, 2.1, 3.0), 18, 12, [-15, 6, -9], [0, Math.PI * 0.65, 0]);
    addPanel(new THREE.Color(1.6, 1.6, 1.6), 14, 8, [4, 4, 16], [0, Math.PI, 0]);

    const envRT = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();
    return envRT.texture;
  } catch {
    return null;
  }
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

  root.traverse((obj) => {
    if (obj.isMesh && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if ('envMapIntensity' in m) m.envMapIntensity = kind === 'weapon' ? 1.25 : 0.75;
        if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
        if (m.emissiveMap) m.emissiveMap.colorSpace = THREE.SRGBColorSpace;
        if (kind === 'weapon' && typeof m.roughness === 'number') {
          m.roughness = Math.min(Math.max(m.roughness, 0.16), 0.78);
        }
      }
    }
  });

  wrapper.updateMatrixWorld(true);
  const finalBox = new THREE.Box3().setFromObject(wrapper);
  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);
  const sphere = new THREE.Sphere();
  finalBox.getBoundingSphere(sphere);

  return { wrapper, finalSize, radius: Math.max(sphere.radius, 0.5) };
}

function addStudioLights(scene, accentHex = 0x4ade80) {
  const hemi = new THREE.HemisphereLight(0xdbeafe, 0x111827, 1.3);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff7ed, 2.25);
  key.position.set(4.5, 5.5, 6.0);
  scene.add(key);

  const rim = new THREE.DirectionalLight(accentHex, 1.5);
  rim.position.set(-5.0, 2.5, -4.0);
  scene.add(rim);

  const fill = new THREE.DirectionalLight(0x93c5fd, 0.9);
  fill.position.set(-3.5, -1.0, 4.5);
  scene.add(fill);
}

/**
 * Seamless Scroll-Gliding Hero -> Showcase 3D Stage!
 * - In Hero: floats FREELY (no border box!) on the right side over heroAnchorEl.
 * - As user scrolls down to #showcase: glides smoothly and docks 100% pixel-perfectly INSIDE
 *   showcaseZoneEl (.drag-zone), enabling full 360° OrbitControls without EVER clipping right panel!
 */
export class HeroToShowcaseGlideViewer {
  constructor(heroAnchorEl, showcaseZoneEl, { loaderEl, accent = 0x4ade80 } = {}) {
    this.heroAnchorEl = heroAnchorEl;
    this.showcaseZoneEl = showcaseZoneEl;
    this.loaderEl = loaderEl;
    this.currentGroup = null;
    this.currentUrl = null;
    this.loadSeq = 0;
    this.docked = false;
    this._lastW = 0;
    this._lastH = 0;

    // Floating container that glides from Hero right-half -> Showcase .drag-zone interior
    this.stageWrap = document.createElement('div');
    this.stageWrap.id = 'glide-stage-wrap';
    document.body.appendChild(this.stageWrap);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'bounded-webgl-canvas';
    this.stageWrap.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const envTex = createStudioEnv(this.renderer);
    if (envTex) this.scene.environment = envTex;
    addStudioLights(this.scene, accent);

    // Subtle pedestal ring (fades in smoothly when docked inside Showcase frame!)
    const ringGeo = new THREE.RingGeometry(1.12, 1.18, 64);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
    });
    this.pedestalRing = new THREE.Mesh(ringGeo, this.ringMat);
    this.pedestalRing.rotation.x = -Math.PI / 2;
    this.pedestalRing.position.y = -1.15;
    this.scene.add(this.pedestalRing);

    this.camera = new THREE.PerspectiveCamera(35, 1.2, 0.05, 80);
    this.camera.position.set(0, 0.4, 5.2);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.enableZoom = false; // enabled only when docked in Showcase so page scrolling stays natural!
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 1.35;

    this.clock = new THREE.Clock();
    this._animate();
  }

  _fitCamera(finalSize, radius, kind, resetAngle = true) {
    this._lastFit = { finalSize, radius, kind };
    const aspect = this.camera.aspect || 1;
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);

    const distH = (finalSize.y * 0.5) / Math.tan(vFov / 2);
    const distW = (Math.max(finalSize.x, finalSize.z) * 0.5) / Math.tan(hFov / 2);
    const distS = radius / Math.sin(Math.min(vFov, hFov) / 2);
    const dist = Math.max(distH, distW, distS * 0.88) * 1.36;

    this.controls.minDistance = dist * 0.58;
    this.controls.maxDistance = dist * 2.0;

    if (resetAngle) {
      const elev = kind === 'zombie' ? 0.10 : 0.18;
      const azim = kind === 'zombie' ? 0.20 : -0.34;
      this.camera.position.set(Math.sin(azim) * dist, Math.sin(elev) * dist, Math.cos(azim) * dist);
      this.controls.target.set(0, 0, 0);
      this.controls.update();
    }
    this.pedestalRing.position.y = -(finalSize.y * 0.5) - 0.14;
    const ringScale = Math.max(0.65, Math.min(1.4, Math.max(finalSize.x, finalSize.z) * 0.5));
    this.pedestalRing.scale.setScalar(ringScale);
  }

  async loadModel(url, { kind = 'weapon', yawOffset = 0 } = {}) {
    if (this.currentUrl === url && this.currentGroup) return;
    const seq = ++this.loadSeq;
    this.currentUrl = url;
    if (this.loaderEl) this.loaderEl.style.display = 'flex';

    try {
      const raw = await loadCachedGLB(url);
      if (seq !== this.loadSeq) return;
      if (this.currentGroup) {
        this.scene.remove(this.currentGroup);
        this.currentGroup = null;
      }
      const { wrapper, finalSize, radius } = normalizeModel(raw, 2.5, kind);
      wrapper.rotation.y = yawOffset;
      this.currentGroup = wrapper;
      this.scene.add(wrapper);
      this._fitCamera(finalSize, radius, kind, true);
    } catch (err) {
      console.error('[HeroToShowcaseGlideViewer] load failed', url, err);
    } finally {
      if (seq === this.loadSeq && this.loaderEl) this.loaderEl.style.display = 'none';
    }
  }

  _updateGlideLayout() {
    const hr = this.heroAnchorEl.getBoundingClientRect();
    const sr = this.showcaseZoneEl.getBoundingClientRect();
    const vh = window.innerHeight || 900;

    // Progress t: 0 when Hero anchor is in view -> 1 when Showcase drag-zone reaches comfortable center
    const startY = hr.top + hr.height * 0.5;
    const endY = sr.top + sr.height * 0.5;
    const span = Math.max(120, endY - startY);
    const rawT = (vh * 0.52 - startY) / span;
    const t = Math.max(0, Math.min(1, rawT));
    // Smoothstep easing for buttery glide into the Showcase frame
    const s = t * t * (3 - 2 * t);

    // Lerp screen-space rect cleanly from Hero free-floating zone -> exact interior of Showcase .drag-zone!
    const left = hr.left + (sr.left - hr.left) * s;
    const top = hr.top + (sr.top - hr.top) * s;
    const width = hr.width + (sr.width - hr.width) * s;
    const height = hr.height + (sr.height - hr.height) * s;

    // Hide cleanly once user scrolls past Showcase
    const outOfView = top + height < -40 || top > vh + 40;
    this.stageWrap.style.visibility = outOfView ? 'hidden' : 'visible';
    if (outOfView) return false;

    this.stageWrap.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
    this.stageWrap.style.width = `${Math.max(1, width).toFixed(1)}px`;
    this.stageWrap.style.height = `${Math.max(1, height).toFixed(1)}px`;

    // Interactive orbit when docked inside Showcase frame (t > 0.72), pointer-passthrough in Hero!
    const isDocked = t > 0.72;
    this.stageWrap.style.pointerEvents = isDocked ? 'auto' : 'none';
    this.controls.enableZoom = false; // keep mousewheel scrolling the page smoothly; drag rotates 360°!
    this.ringMat.opacity = 0.28 * s;

    const rw = Math.round(width);
    const rh = Math.round(height);
    if (Math.abs(rw - this._lastW) > 2 || Math.abs(rh - this._lastH) > 2) {
      this._lastW = rw;
      this._lastH = rh;
      this.camera.aspect = Math.max(0.2, rw / Math.max(1, rh));
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(rw, rh, false);
      if (this._lastFit) {
        this._fitCamera(this._lastFit.finalSize, this._lastFit.radius, this._lastFit.kind, false);
      }
    }
    return true;
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const visible = this._updateGlideLayout();
    if (!visible) return;
    const t = this.clock.getElapsedTime();
    if (this.currentGroup) {
      this.currentGroup.position.y = Math.sin(t * 1.6) * 0.045;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}

/**
 * Bounded Interactive 3D Viewer (used by Full 360° Inspector Modal).
 */
export class BoundedModelViewer {
  constructor(container, { autoRotate = true, allowZoom = true, accent = 0x4ade80, pad = 1.35 } = {}) {
    this.container = container;
    this.pad = pad;
    this.currentGroup = null;
    this.currentUrl = null;
    this.loadSeq = 0;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'bounded-webgl-canvas';
    this.container.prepend(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const envTex = createStudioEnv(this.renderer);
    if (envTex) this.scene.environment = envTex;
    addStudioLights(this.scene, accent);

    const ringGeo = new THREE.RingGeometry(1.12, 1.18, 64);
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

    this.camera = new THREE.PerspectiveCamera(35, 1, 0.05, 80);
    this.camera.position.set(0, 0.4, 5.2);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.enableZoom = allowZoom;
    this.controls.autoRotate = autoRotate;
    this.controls.autoRotateSpeed = 1.35;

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

    const distH = (finalSize.y * 0.5) / Math.tan(vFov / 2);
    const distW = (Math.max(finalSize.x, finalSize.z) * 0.5) / Math.tan(hFov / 2);
    const distS = radius / Math.sin(Math.min(vFov, hFov) / 2);
    const dist = Math.max(distH, distW, distS * 0.88) * this.pad;

    this.controls.minDistance = dist * 0.55;
    this.controls.maxDistance = dist * 2.1;

    if (resetAngle) {
      const elev = kind === 'zombie' ? 0.10 : 0.18;
      const azim = kind === 'zombie' ? 0.22 : -0.36;
      this.camera.position.set(Math.sin(azim) * dist, Math.sin(elev) * dist, Math.cos(azim) * dist);
      this.controls.target.set(0, 0, 0);
      this.controls.update();
    }
    this.pedestalRing.position.y = -(finalSize.y * 0.5) - 0.14;
    const ringScale = Math.max(0.65, Math.min(1.4, Math.max(finalSize.x, finalSize.z) * 0.5));
    this.pedestalRing.scale.setScalar(ringScale);
  }

  async loadModel(url, { kind = 'weapon', yawOffset = 0, onLoading } = {}) {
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
      wrapper.rotation.y = yawOffset;
      this.currentGroup = wrapper;
      this.scene.add(wrapper);
      this._fitCamera(finalSize, radius, kind, true);
    } catch (err) {
      console.error('[BoundedModelViewer] failed', url, err);
    } finally {
      if (seq === this.loadSeq && onLoading) onLoading(false);
    }
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const t = this.clock.getElapsedTime();
    if (this.currentGroup) {
      this.currentGroup.position.y = Math.sin(t * 1.6) * 0.04;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}

/**
 * Single Shared Scissor-Rendered WebGL Engine for ALL 18 Weapon & Zombie Cards!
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
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setScissorTest(true);

    this.envTex = createStudioEnv(this.renderer);
    this.slots = new Map();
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
      { rootMargin: '380px 0px' }
    );

    window.addEventListener('resize', () => this._resize());
    this._resize();
    this._animate();
  }

  _resize() {
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  register(el, { url, kind = 'weapon', accent = 0x4ade80, yawOffset = 0 }) {
    const scene = new THREE.Scene();
    if (this.envTex) scene.environment = this.envTex;
    addStudioLights(scene, accent);

    const camera = new THREE.PerspectiveCamera(34, 1.6, 0.05, 50);
    camera.position.set(0, 0.2, 4.4);

    const slot = {
      el,
      url,
      kind,
      yawOffset,
      scene,
      camera,
      wrapper: null,
      visible: false,
      loaded: false,
      loading: false,
      hovered: false,
      hoverSpin: 0,
      basePhase: Math.random() * Math.PI * 2,
    };

    const card = el.closest('.item-card') || el;
    card.addEventListener('pointerenter', () => { slot.hovered = true; });
    card.addEventListener('pointerleave', () => { slot.hovered = false; });

    this.slots.set(el, slot);
    this._io.observe(el);
  }

  clearContainer(parentEl) {
    for (const [el] of this.slots.entries()) {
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
    this.renderer.setClearColor(0x000000, 0);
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

      const vFov = THREE.MathUtils.degToRad(slot.camera.fov);
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
      const fs = slot.finalSize;
      const distH = (fs.y * 0.5) / Math.tan(vFov / 2);
      const distW = (Math.max(fs.x, fs.z) * 0.5) / Math.tan(hFov / 2);
      const pad = slot.kind === 'zombie' ? 1.36 : 1.44;
      const dist = Math.max(distH, distW, slot.radius * 1.42) * pad;
      slot.camera.position.set(0, slot.kind === 'zombie' ? 0.14 : 0.24, dist);
      slot.camera.lookAt(0, 0, 0);

      if (slot.hovered) {
        slot.hoverSpin += dt * 1.45;
      } else {
        const target = Math.round(slot.hoverSpin / (Math.PI * 2)) * (Math.PI * 2);
        slot.hoverSpin += (target - slot.hoverSpin) * Math.min(1, dt * 4.5);
      }
      const idleSway =
        slot.kind === 'zombie'
          ? Math.sin(t * 0.75 + slot.basePhase) * 0.40
          : -0.22 + Math.sin(t * 0.65 + slot.basePhase) * 0.26;

      slot.wrapper.rotation.y = slot.yawOffset + idleSway + slot.hoverSpin;
      slot.wrapper.position.y = Math.sin(t * 1.8 + slot.basePhase) * 0.035;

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
