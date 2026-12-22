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
 * Hero Big Floating Bazooka (with live 3D Rocket Launch + Recoil + Smoke Trail like v1!)
 * that smoothly glides on scroll from Hero -> Mid-page Showcase moment -> Docks 100% EXACTLY
 * into the Bazooka NCT card inside #arsenal (becoming a calm static card model once docked!).
 */
export class HeroBazookaRocketGlide {
  constructor(heroAnchorEl, getTargetCardViewportFn) {
    this.heroAnchorEl = heroAnchorEl;
    this.getTargetCardViewport = getTargetCardViewportFn;
    this.gunGroup = null;
    this.pivot = new THREE.Group();
    this.loaded = false;
    this.dockProgress = 0; // 0 = Hero (big + firing rockets), 1 = docked inside Weapon Card #1 (calm!)
    this.recoil = 0;
    this.rocketTimer = 0.8;
    this.activeRockets = [];
    this.smokeParticles = [];
    this._lastW = 0;
    this._lastH = 0;

    this.stageWrap = document.createElement('div');
    this.stageWrap.id = 'bazooka-glide-wrap';
    document.body.appendChild(this.stageWrap);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'bounded-webgl-canvas';
    this.stageWrap.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const envTex = createStudioEnv(this.renderer);
    if (envTex) this.scene.environment = envTex;
    addStudioLights(this.scene, 0x4ade80);
    this.scene.add(this.pivot);

    // Subtle glowing muzzle flash light
    this.muzzleLight = new THREE.PointLight(0xff8c2b, 0, 5.5);
    this.pivot.add(this.muzzleLight);

    this.camera = new THREE.PerspectiveCamera(35, 1.3, 0.05, 80);
    this.camera.position.set(0, 0.28, 4.4);
    this.camera.lookAt(0, 0, 0);

    this.clock = new THREE.Clock();
    this._loadBazooka();
    this._animate();
  }

  async _loadBazooka() {
    try {
      const raw = await loadCachedGLB('./models/bazooka.glb');
      const { wrapper, finalSize, radius } = normalizeModel(raw, 2.55, 'weapon');
      this.gunGroup = wrapper;
      this.finalSize = finalSize;
      this.radius = radius;
      this.pivot.add(wrapper);
      this.loaded = true;
      const cardVp = this.getTargetCardViewport();
      const loader = cardVp?.querySelector('.model-loading');
      if (loader) loader.remove();
    } catch (err) {
      console.error('[HeroBazookaRocketGlide] failed', err);
    }
  }

  _spawnRocket() {
    // 3D Brass-body + Red-warhead Mini-Rocket with glowing engine exhaust!
    const rocket = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, 0.34, 14),
      new THREE.MeshStandardMaterial({ color: 0xd4a442, metalness: 0.85, roughness: 0.25 })
    );
    body.rotation.z = Math.PI / 2;
    rocket.add(body);

    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.06, 0.16, 14),
      new THREE.MeshStandardMaterial({ color: 0xdc2626, metalness: 0.4, roughness: 0.3 })
    );
    cone.rotation.z = Math.PI / 2;
    cone.position.x = -0.24; // bazooka barrel points along -X in baked bazooka_smd!
    rocket.add(cone);

    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.055, 0.28, 10),
      new THREE.MeshBasicMaterial({ color: 0xffa030, transparent: true, opacity: 0.92 })
    );
    flame.rotation.z = -Math.PI / 2;
    flame.position.x = 0.28;
    rocket.add(flame);

    // Spawn at muzzle (-X tip of bazooka in pivot local space)
    rocket.position.set(-1.32, 0.08, 0.0);
    this.pivot.add(rocket);
    this.activeRockets.push({ mesh: rocket, flame, life: 0, maxLife: 1.05, speed: 4.8 });

    // Kick recoil backward (+X) + muzzle flash burst
    this.recoil = 0.22;
    this.muzzleLight.position.set(-1.45, 0.08, 0.0);
    this.muzzleLight.intensity = 6.5;
  }

  _spawnSmokePuff(pos) {
    const puff = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.55 })
    );
    puff.position.copy(pos);
    puff.position.x += 0.24;
    puff.position.y += (Math.random() - 0.5) * 0.05;
    puff.position.z += (Math.random() - 0.5) * 0.05;
    this.pivot.add(puff);
    this.smokeParticles.push({ mesh: puff, age: 0, maxAge: 0.55 });
  }

  _updateProjectiles(dt) {
    // Only fire rockets while floating freely in Hero / gliding down (NOT when docked statically in weapon card!)
    if (this.loaded && this.dockProgress < 0.55) {
      this.rocketTimer -= dt;
      if (this.rocketTimer <= 0) {
        this._spawnRocket();
        this.rocketTimer = 2.6;
      }
    }

    // Update recoil & muzzle light decay
    this.recoil = Math.max(0, this.recoil - dt * 1.15);
    this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 28.0);
    if (this.gunGroup) {
      this.gunGroup.position.x = this.recoil * 0.8;
    }

    // Update rockets
    for (let i = this.activeRockets.length - 1; i >= 0; i--) {
      const r = this.activeRockets[i];
      r.life += dt;
      r.mesh.position.x -= r.speed * dt;
      r.flame.scale.set(1, 0.85 + Math.random() * 0.45, 1);
      if (Math.random() < 0.65 && this.dockProgress < 0.75) {
        this._spawnSmokePuff(r.mesh.position);
      }
      if (r.life >= r.maxLife || this.dockProgress > 0.82) {
        this.pivot.remove(r.mesh);
        this.activeRockets.splice(i, 1);
      }
    }

    // Update white smoke trail puffs
    for (let i = this.smokeParticles.length - 1; i >= 0; i--) {
      const s = this.smokeParticles[i];
      s.age += dt;
      const k = s.age / s.maxAge;
      s.mesh.scale.setScalar(1 + k * 2.4);
      s.mesh.position.y += dt * 0.22;
      s.mesh.material.opacity = Math.max(0, (1 - k) * 0.52);
      if (s.age >= s.maxAge || this.dockProgress > 0.85) {
        this.pivot.remove(s.mesh);
        s.mesh.geometry.dispose();
        s.mesh.material.dispose();
        this.smokeParticles.splice(i, 1);
      }
    }
  }

  _updateGlideRect() {
    const hr = this.heroAnchorEl.getBoundingClientRect();
    const cardVp = this.getTargetCardViewport();
    const vh = window.innerHeight || 900;
    const vw = window.innerWidth || 1440;

    if (!cardVp) return false;
    const cr = cardVp.getBoundingClientRect();

    // Scroll progress:
    // 0.0 = Hero top (big free-floating Bazooka on the right, wider & taller for rocket flight!)
    // 0.45 = Mid-page (#why): glides smoothly toward center-right
    // 1.0 = Reaches #arsenal: docks 100% pixel-perfectly INSIDE the Bazooka NCT weapon card viewport!
    const heroCenterY = hr.top + hr.height * 0.5;
    const cardCenterY = cr.top + cr.height * 0.5;
    const totalTravel = Math.max(200, cardCenterY - heroCenterY);
    const rawT = (vh * 0.48 - heroCenterY) / totalTravel;
    const t = Math.max(0, Math.min(1, rawT));
    this.dockProgress = t;

    // Smooth cubic ease
    const s = t * t * (3 - 2 * t);

    // Start frame: slightly wider hero canvas so firing rocket has generous room to fly across!
    const heroLeft = Math.max(0, hr.left - 80);
    const heroTop = hr.top - 24;
    const heroW = Math.min(vw - heroLeft, hr.width + 110);
    const heroH = hr.height + 48;

    // Mid waypoint gentle curve so it feels alive like v1 before snapping cleanly into Card #1!
    const arcX = Math.sin(s * Math.PI) * -42;

    const left = heroLeft + (cr.left - heroLeft) * s + arcX;
    const top = heroTop + (cr.top - heroTop) * s;
    const width = heroW + (cr.width - heroW) * s;
    const height = heroH + (cr.height - heroH) * s;

    const outOfView = top + height < -30 || top > vh + 30;
    this.stageWrap.style.visibility = outOfView ? 'hidden' : 'visible';
    if (outOfView) return false;

    this.stageWrap.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
    this.stageWrap.style.width = `${Math.max(1, width).toFixed(1)}px`;
    this.stageWrap.style.height = `${Math.max(1, height).toFixed(1)}px`;

    const rw = Math.round(width);
    const rh = Math.round(height);
    if (Math.abs(rw - this._lastW) > 2 || Math.abs(rh - this._lastH) > 2) {
      this._lastW = rw;
      this._lastH = rh;
      this.camera.aspect = Math.max(0.2, rw / Math.max(1, rh));
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(rw, rh, false);
    }

    // Fit camera distance dynamically: larger dramatic presence in Hero -> crisp card-fit when docked!
    if (this.finalSize) {
      const aspect = this.camera.aspect || 1.3;
      const vFov = THREE.MathUtils.degToRad(this.camera.fov);
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
      const distH = (this.finalSize.y * 0.5) / Math.tan(vFov / 2);
      const distW = (Math.max(this.finalSize.x, this.finalSize.z) * 0.5) / Math.tan(hFov / 2);
      const pad = 1.24 + s * 0.22; // Hero big (1.24) -> Card neat fit (1.46)
      const dist = Math.max(distH, distW, this.radius * 1.35) * pad;
      this.camera.position.set(0, 0.22, dist);
      this.camera.lookAt(0, 0, 0);
    }

    return true;
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;
    const visible = this._updateGlideRect();
    if (!visible) return;

    this._updateProjectiles(dt);

    // Pose transition:
    // Hero (t=0): angled hero showcase pose (shows glowing green NCT logo + firing barrel!)
    // Docked (t=1): calm subtle sway matching all other weapon cards!
    const s = this.dockProgress;
    const heroYaw = -0.32 + Math.sin(elapsed * 0.55) * 0.14;
    const heroPitch = 0.08 + Math.cos(elapsed * 0.7) * 0.04;
    const cardYaw = -0.22 + Math.sin(elapsed * 0.65) * 0.24;

    this.pivot.rotation.y = heroYaw + (cardYaw - heroYaw) * s;
    this.pivot.rotation.x = heroPitch * (1 - s);
    this.pivot.position.y = Math.sin(elapsed * 1.7) * (0.07 * (1 - s) + 0.03 * s);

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
 * Single Shared Scissor-Rendered WebGL Engine for ALL Weapon & Zombie Cards!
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
