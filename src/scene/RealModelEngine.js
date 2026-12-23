import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * Shared audio-reactive telemetry updated by main.js Web Audio API AnalyserNode.
 */
export const audioReactive = { energy: 0, bass: 0 };

/**
 * Shared GLB loader + cache so every real CS2 model is downloaded only once.
 */
const gltfLoader = new GLTFLoader();
const modelPromiseCache = new Map();

const MODEL_CACHE_VER = 'v11';

export function loadCachedGLB(url) {
  const bustUrl = url.includes('?') ? `${url}&${MODEL_CACHE_VER}` : `${url}?${MODEL_CACHE_VER}`;
  if (!modelPromiseCache.has(bustUrl)) {
    const p = new Promise((resolve, reject) => {
      gltfLoader.load(
        bustUrl,
        (gltf) => resolve(gltf.scene),
        undefined,
        (err) => {
          modelPromiseCache.delete(bustUrl);
          reject(err);
        }
      );
    });
    modelPromiseCache.set(bustUrl, p);
  }
  return modelPromiseCache.get(bustUrl).then((src) => src.clone(true));
}

/**
 * Procedural radial soft glow texture (for additive muzzle flash, rocket exhaust, smoke puffs).
 */
let _softGlowTex = null;
function getSoftGlowTexture() {
  if (_softGlowTex) return _softGlowTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  g.addColorStop(0.25, 'rgba(255,235,190,0.85)');
  g.addColorStop(0.55, 'rgba(255,160,60,0.32)');
  g.addColorStop(1.0, 'rgba(0,0,0,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  _softGlowTex = new THREE.CanvasTexture(c);
  _softGlowTex.colorSpace = THREE.SRGBColorSpace;
  return _softGlowTex;
}

let _smokeTex = null;
function getSmokeTexture() {
  if (_smokeTex) return _smokeTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  g.addColorStop(0.0, 'rgba(235,245,255,0.85)');
  g.addColorStop(0.45, 'rgba(190,210,232,0.45)');
  g.addColorStop(1.0, 'rgba(120,145,175,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  _smokeTex = new THREE.CanvasTexture(c);
  _smokeTex.colorSpace = THREE.SRGBColorSpace;
  return _smokeTex;
}

/**
 * Rich 7-Panel HDR Studio PMREM Environment so brushed gunmetal, titanium, gold,
 * chrome barrels, and wet zombie skin reflect realistic Source-2-grade specular bands!
 */
export function createStudioEnv(renderer) {
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x0d1522);

    const addPanel = (color, w, h, pos, rot) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
      );
      m.position.set(pos[0], pos[1], pos[2]);
      m.rotation.set(rot[0], rot[1], rot[2]);
      envScene.add(m);
    };

    // Overhead warm-white main softbox (crisp top-edge metallic reflections!)
    addPanel(new THREE.Color(5.2, 4.9, 4.4), 24, 9, [0, 14, 1], [Math.PI * 0.5, 0, 0]);
    // Sharp narrow chrome specular strip (creates razor-sharp glint across gun barrels!)
    addPanel(new THREE.Color(6.5, 6.8, 7.2), 28, 2.2, [0, 10, 11], [Math.PI * 0.34, 0, 0]);
    // Right warm key diffuser
    addPanel(new THREE.Color(3.6, 3.2, 2.6), 16, 12, [16, 6, 9], [0, -Math.PI * 0.36, 0]);
    // Left cool steel-cyan rim light strip
    addPanel(new THREE.Color(1.5, 3.1, 4.6), 18, 11, [-16, 5, -7], [0, Math.PI * 0.64, 0]);
    // NCT signature emerald-green edge accent panel
    addPanel(new THREE.Color(0.8, 3.2, 1.5), 14, 6, [-12, 2, 12], [0, Math.PI * 0.25, 0]);
    // Front fill bar so dark gunmetal details stay readable
    addPanel(new THREE.Color(2.2, 2.3, 2.5), 14, 6, [4, 3, 17], [0, Math.PI, 0]);
    // Subtle warm-slate lower bounce (prevents pitch-black undersides on cylindrical barrels!)
    addPanel(new THREE.Color(0.65, 0.78, 0.95), 26, 26, [0, -11, 0], [-Math.PI * 0.5, 0, 0]);

    const envRT = pmrem.fromScene(envScene, 0.035);
    pmrem.dispose();
    return envRT.texture;
  } catch {
    return null;
  }
}

/**
 * Upgrade standard glTF materials into cinema-grade MeshPhysicalMaterial preserving ALL real CS2 PBR maps
 * (BaseColor, Normal, ORM Roughness/Metalness/AO, Emissive, Alpha) + Anisotropy 8x + Clearcoat/Sheen!
 */
export function upgradeToPhysicalPBR(root, kind = 'weapon', maxAnisotropy = 8) {
  const aniso = Math.max(1, Math.min(8, maxAnisotropy || 8));

  root.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const srcMats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const upgraded = srcMats.map((m) => {
      if (!m || (!m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial)) return m;

      const isWeapon = kind === 'weapon';
      const hasOrm = Boolean(m.roughnessMap || m.metalnessMap);

      const phys = new THREE.MeshPhysicalMaterial({
        name: m.name,
        color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
        map: m.map || null,
        normalMap: m.normalMap || null,
        normalScale: new THREE.Vector2(isWeapon ? 1.18 : 1.24, isWeapon ? 1.18 : 1.24),
        roughnessMap: m.roughnessMap || null,
        metalnessMap: m.metalnessMap || null,
        aoMap: m.aoMap || null,
        aoMapIntensity: isWeapon ? 0.88 : 0.92,
        emissive: m.emissive ? m.emissive.clone() : new THREE.Color(0x000000),
        emissiveMap: m.emissiveMap || null,
        emissiveIntensity: m.emissiveMap ? (isWeapon ? 1.85 : 1.65) : (m.emissiveIntensity ?? 1.0),
        metalness: hasOrm ? 1.0 : (isWeapon ? Math.max(m.metalness ?? 0.55, 0.42) : Math.min(m.metalness ?? 0.08, 0.25)),
        roughness: hasOrm ? 1.0 : (isWeapon ? Math.min(Math.max(m.roughness ?? 0.34, 0.16), 0.62) : Math.min(Math.max(m.roughness ?? 0.68, 0.42), 0.86)),
        alphaMap: m.alphaMap || null,
        alphaTest: m.alphaTest || 0,
        transparent: Boolean(m.transparent),
        opacity: m.opacity ?? 1.0,
        side: m.side ?? THREE.DoubleSide,
        envMapIntensity: isWeapon ? 1.85 : 1.02,
      });

      if (isWeapon) {
        // Gunmetal clearcoat oil sheen + subtle anodized iridescence on high-metal surfaces
        phys.clearcoat = 0.36;
        phys.clearcoatRoughness = 0.20;
        phys.ior = 1.55;
        phys.reflectivity = 0.88;
        phys.iridescence = 0.10;
        phys.iridescenceIOR = 1.35;
      } else {
        // Organic zombie skin & tattered cloth sheen + subtle damp specular clearcoat
        phys.sheen = 0.42;
        phys.sheenRoughness = 0.62;
        phys.sheenColor = new THREE.Color(0x94a3b8);
        phys.clearcoat = 0.16;
        phys.clearcoatRoughness = 0.36;
      }

      // Crisp 8x anisotropic filtering & correct sRGB color spaces on every map
      for (const tex of [phys.map, phys.normalMap, phys.roughnessMap, phys.metalnessMap, phys.aoMap, phys.emissiveMap]) {
        if (tex) {
          tex.anisotropy = aniso;
          tex.needsUpdate = true;
        }
      }
      if (phys.map) phys.map.colorSpace = THREE.SRGBColorSpace;
      if (phys.emissiveMap) phys.emissiveMap.colorSpace = THREE.SRGBColorSpace;

      return phys;
    });

    obj.material = Array.isArray(obj.material) ? upgraded : upgraded[0];
  });
}

function normalizeModel(root, targetExtent = 2.4, kind = 'weapon', maxAnisotropy = 8) {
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

  upgradeToPhysicalPBR(root, kind, maxAnisotropy);

  wrapper.updateMatrixWorld(true);
  const finalBox = new THREE.Box3().setFromObject(wrapper);
  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);
  const sphere = new THREE.Sphere();
  finalBox.getBoundingSphere(sphere);

  return { wrapper, finalSize, radius: Math.max(sphere.radius, 0.5) };
}

function addStudioLights(scene, accentHex = 0x4ade80) {
  const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 1.15);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff6e8, 2.65);
  key.position.set(4.5, 6.0, 6.2);
  scene.add(key);

  const rim = new THREE.DirectionalLight(accentHex, 1.85);
  rim.position.set(-5.2, 2.8, -4.2);
  scene.add(rim);

  const fill = new THREE.DirectionalLight(0x93c5fd, 1.05);
  fill.position.set(-3.8, -1.2, 4.8);
  scene.add(fill);

  const kicker = new THREE.DirectionalLight(0xfde68a, 0.55);
  kicker.position.set(2.5, -3.2, -3.5);
  scene.add(kicker);

  return { hemi, key, rim, fill, kicker };
}

/**
 * Hero Big Floating Bazooka with:
 * - Full CS2 PBR ORM + MeshPhysicalMaterial clearcoat steel + glowing NCT logo
 * - Live 3D Rocket Launch + Volumetric Additive Muzzle Flash + Expanding Shockwave Ring + Smoke Plume + Recoil!
 * - Interactive Cursor Parallax Tilt + Sweeping Metallic Specular Glint + Audio-Reactive Rim Pulse!
 * - Smooth Scroll Glide that docks 100% pixel-perfectly INSIDE #bazookaCardViewport (becoming calm once docked!).
 */
export class HeroBazookaRocketGlide {
  constructor(heroAnchorEl, getTargetCardViewportFn, { gateAnchorEl = null, onLoaded = null } = {}) {
    this.heroAnchorEl = heroAnchorEl;
    this.getTargetCardViewport = getTargetCardViewportFn;
    this.gateAnchorEl = gateAnchorEl;
    this.onLoaded = onLoaded;
    this.gateActive = Boolean(gateAnchorEl);
    this.gateBlend = this.gateActive ? 1.0 : 0.0; // 1 = centered over Biohazard gate emblem, 0 = normal Hero->Card glide!
    this.gunGroup = null;
    this.pivot = new THREE.Group();
    this.loaded = false;
    this.dockProgress = 0;
    this.recoil = 0;
    this.rocketLaunched = false;
    this.rocketEmergence = 0; // 0 = inside barrel, 1 = permanently hovering right in front of muzzle!
    this.hoverRocket = null;
    this.smokeTimer = 0;
    this.smokeParticles = [];
    this.shockwaves = [];
    this.mouseX = 0;
    this.mouseY = 0;
    this._lastW = 0;
    this._lastH = 0;

    this.stageWrap = document.createElement('div');
    this.stageWrap.id = 'bazooka-glide-wrap';
    document.body.appendChild(this.stageWrap);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.24;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'bounded-webgl-canvas';
    this.stageWrap.appendChild(this.renderer.domElement);

    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.scene = new THREE.Scene();
    const envTex = createStudioEnv(this.renderer);
    if (envTex) this.scene.environment = envTex;
    this.lights = addStudioLights(this.scene, 0x4ade80);
    this.scene.add(this.pivot);

    // Sweeping specular glint light that glides along the brushed gunmetal barrel
    this.glintLight = new THREE.PointLight(0xe0f2fe, 2.2, 6.5);
    this.scene.add(this.glintLight);

    // Dynamic scorching orange muzzle flash light
    this.muzzleLight = new THREE.PointLight(0xff8c2b, 0, 7.0);
    this.pivot.add(this.muzzleLight);

    // Volumetric soft additive muzzle halo sprite centered on exact bazooka_bore tip!
    const glowMat = new THREE.SpriteMaterial({
      map: getSoftGlowTexture(),
      color: 0xffb347,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.muzzleSprite = new THREE.Sprite(glowMat);
    this.muzzleSprite.position.set(-1.30, 0.204, 0.091);
    this.muzzleSprite.scale.set(0.72, 0.72, 1);
    this.pivot.add(this.muzzleSprite);

    this.camera = new THREE.PerspectiveCamera(36, window.innerWidth / Math.max(1, window.innerHeight), 0.05, 80);
    this.camera.position.set(0, 0.15, 6.4);
    this.camera.lookAt(0, 0, 0);

    // Keep canvas FULL-VIEWPORT 100vw x 100vh UNBOUNDED (never clips Bazooka or rocket inside a rectangle!)
    this._resizeFull();
    window.addEventListener('resize', () => this._resizeFull());

    window.addEventListener('pointermove', (e) => {
      this.mouseX = (e.clientX / window.innerWidth - 0.5) * 2;
      this.mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
    });

    this.clock = new THREE.Clock();
    this._loadBazooka();
    this._animate();
  }

  _resizeFull() {
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    this.camera.aspect = vw / vh;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(vw, vh, false);
  }

  async _loadBazooka() {
    try {
      const [raw, rawRocket] = await Promise.all([
        loadCachedGLB('./models/bazooka.glb'),
        loadCachedGLB('./models/bazooka_rocket.glb').catch(() => null),
      ]);
      const { wrapper, finalSize, radius } = normalizeModel(raw, 2.55, 'weapon', this.maxAniso);
      this.gunGroup = wrapper;
      this.finalSize = finalSize;
      this.radius = radius;
      this.pivot.add(wrapper);
      this._buildHoverRocket(rawRocket);
      this.loaded = true;
      if (this.onLoaded) this.onLoaded();
      const cardVp = this.getTargetCardViewport();
      const loader = cardVp?.querySelector('.model-loading');
      if (loader) loader.remove();
    } catch (err) {
      console.error('[HeroBazookaRocketGlide] failed', err);
      if (this.onLoaded) this.onLoaded();
    }
  }

  releaseGate() {
    this.gateActive = false;
  }

  _buildHoverRocket(rawRocket = null) {
    // Permanent 3D Bullet-Time Hovering Rocket using REAL CS2 p_bazooka_rocket.glb PBR model!
    const rocket = new THREE.Group();
    const fadeMats = [];

    if (rawRocket) {
      // Exact 1:1 CS2 p_bazooka_rocket.vmdl proportion (warhead fits cleanly inside Bazooka bore, steel fins sleeker than outer tube)
      const { wrapper: rocketMesh } = normalizeModel(rawRocket, 0.78, 'weapon', this.maxAniso);
      rocketMesh.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m.name && m.name.toLowerCase().includes('redbtn')) {
            // CS2 bazooka_redbtn.vmat: F_SELF_ILLUM 1, g_flSelfIllumScale 1.4, glowing crimson thruster core
            m.emissive = new THREE.Color(0xff2416);
            m.emissiveIntensity = 1.65;
          }
          m.transparent = false;
          m.opacity = 1;
          fadeMats.push(m);
        }
      });
      rocket.add(rocketMesh);
    } else {
      const fallbackMat = new THREE.MeshPhysicalMaterial({
        color: 0xe5b84e, metalness: 0.9, roughness: 0.22, clearcoat: 0.4, transparent: true, opacity: 1,
      });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.48, 16), fallbackMat);
      body.rotation.z = Math.PI / 2;
      rocket.add(body);
      fadeMats.push(fallbackMat);
    }

    // Subtle in-game CS2 thruster glow + tight jet behind real glowing red nozzle (+0.39 X) without burying the red exhaust cap!
    const flameOuterMat = new THREE.MeshBasicMaterial({
      color: 0xff7a24,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.044, 0.24, 16), flameOuterMat);
    flame.rotation.z = -Math.PI / 2;
    flame.position.x = 0.52;
    rocket.add(flame);

    const flameCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffe8b0,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flameCore = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.14, 12), flameCoreMat);
    flameCore.rotation.z = -Math.PI / 2;
    flameCore.position.x = 0.47;
    rocket.add(flameCore);

    const auraMat = new THREE.SpriteMaterial({
      map: getSoftGlowTexture(),
      color: 0xff6e28,
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const aura = new THREE.Sprite(auraMat);
    aura.position.x = 0.44;
    aura.scale.set(0.36, 0.36, 1);
    rocket.add(aura);

    rocket.position.set(-0.98, 0.204, 0.091);
    this.pivot.add(rocket);
    this.hoverRocket = { mesh: rocket, flame, flameCore, aura, fadeMats, flameOuterMat, flameCoreMat, auraMat };
  }

  _triggerMuzzleShot() {
    // One crisp launch kick + shockwave ring when the rocket emerges into bullet-time hover!
    const ringGeo = new THREE.RingGeometry(0.07, 0.12, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffc069,
      transparent: true,
      opacity: 0.76,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.y = Math.PI / 2;
    ring.position.set(-1.30, 0.204, 0.091);
    this.pivot.add(ring);
    this.shockwaves.push({ mesh: ring, age: 0, maxAge: 0.65 });

    this.recoil = 0.16;
    this.muzzleLight.position.set(-1.38, 0.204, 0.091);
    this.muzzleLight.intensity = 5.5;
    this.muzzleSprite.material.opacity = 0.62;
    this.muzzleSprite.scale.set(0.52, 0.52, 1);
  }

  _spawnSmokePuff(pos) {
    const puff = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getSmokeTexture(),
        color: 0xdbeafe,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      })
    );
    puff.position.copy(pos);
    puff.position.x += 0.42;
    puff.position.y += (Math.random() - 0.5) * 0.035;
    puff.position.z += (Math.random() - 0.5) * 0.035;
    const baseS = 0.12 + Math.random() * 0.06;
    puff.scale.set(baseS, baseS, 1);
    this.pivot.add(puff);
    this.smokeParticles.push({ mesh: puff, baseS, age: 0, maxAge: 0.72 });
  }

  _updateProjectiles(dt, elapsed) {
    if (this.loaded && this.hoverRocket) {
      // Wait until the user clicks through the Biohazard entry gate before launching the Hero rocket!
      const inHero = this.dockProgress < 0.45 && !this.gateActive && this.gateBlend < 0.35;
      if (inHero && !this.rocketLaunched) {
        this.rocketLaunched = true;
        this._triggerMuzzleShot();
      } else if (!inHero && this.dockProgress > 0.78) {
        // Reset so scrolling back up to Hero fires it smoothly out into hover again!
        this.rocketLaunched = false;
      }

      // Smoothly emerge from inside barrel (-0.94) to permanent bullet-time hover right at muzzle (-1.66)!
      const targetEmergence = inHero ? 1.0 : 0.0;
      const rate = inHero ? 1.55 : 4.2;
      this.rocketEmergence += (targetEmergence - this.rocketEmergence) * Math.min(1, dt * rate);

      const e = 1 - Math.pow(1 - Math.max(0, Math.min(1, this.rocketEmergence)), 2.4);
      const bobX = Math.sin(elapsed * 2.6) * 0.025 * e;
      const bobY = Math.cos(elapsed * 2.1) * 0.014 * e;

      const hr = this.hoverRocket;
      hr.mesh.visible = this.rocketEmergence > 0.04;
      hr.mesh.position.set(-0.98 + (-1.78 - -0.98) * e + bobX, 0.204 + bobY, 0.091);
      hr.mesh.rotation.x = elapsed * 1.4; // slow bullet-time rifling spin!
      const flick = 0.82 + Math.sin(elapsed * 26) * 0.14 + Math.random() * 0.08;
      hr.flame.scale.set(1, flick, 1);
      if (hr.flameCore) hr.flameCore.scale.set(1, 0.86 + Math.cos(elapsed * 32) * 0.14, 1);
      hr.aura.scale.setScalar(0.34 + Math.sin(elapsed * 18) * 0.05);

      const visAlpha = Math.max(0, Math.min(1, (this.rocketEmergence - 0.08) / 0.35)) * (1 - Math.max(0, (this.dockProgress - 0.35) / 0.35));
      const wantTrans = visAlpha < 0.99;
      for (const m of hr.fadeMats) {
        if (m.transparent !== wantTrans) {
          m.transparent = wantTrans;
          m.needsUpdate = true;
        }
        m.opacity = visAlpha;
      }
      hr.flameOuterMat.opacity = visAlpha * 0.52;
      hr.flameCoreMat.opacity = visAlpha * 0.72;
      hr.auraMat.opacity = visAlpha * 0.56;

      // Subtle continuous smoke wisps curling from the hovering rocket's thruster
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0 && visAlpha > 0.55) {
        this._spawnSmokePuff(hr.mesh.position);
        this.smokeTimer = 0.14;
      }
    }

    this.recoil = Math.max(0, this.recoil - dt * 0.95);
    this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 16.0);
    this.muzzleSprite.material.opacity = Math.max(0, this.muzzleSprite.material.opacity - dt * 3.2);
    if (this.gunGroup) {
      this.gunGroup.position.x = this.recoil * 0.75;
    }

    // Expanding muzzle shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.age += dt;
      const k = sw.age / sw.maxAge;
      sw.mesh.scale.setScalar(1.0 + k * 3.0);
      sw.mesh.position.x -= dt * 0.28;
      sw.mesh.material.opacity = Math.max(0, (1 - k) * 0.7);
      if (sw.age >= sw.maxAge || this.dockProgress > 0.8) {
        this.pivot.remove(sw.mesh);
        sw.mesh.geometry.dispose();
        sw.mesh.material.dispose();
        this.shockwaves.splice(i, 1);
      }
    }

    // Soft volumetric smoke puffs
    for (let i = this.smokeParticles.length - 1; i >= 0; i--) {
      const s = this.smokeParticles[i];
      s.age += dt;
      const k = s.age / s.maxAge;
      const sc = s.baseS * (1 + k * 3.4);
      s.mesh.scale.set(sc, sc, 1);
      s.mesh.position.y += dt * 0.26;
      s.mesh.material.opacity = Math.max(0, (1 - k) * 0.54);
      if (s.age >= s.maxAge || this.dockProgress > 0.85) {
        this.pivot.remove(s.mesh);
        s.mesh.material.dispose();
        this.smokeParticles.splice(i, 1);
      }
    }
  }

  _updateGlideRect(dt = 0.016) {
    const hr = this.heroAnchorEl.getBoundingClientRect();
    const cardVp = this.getTargetCardViewport();
    const vh = window.innerHeight || 900;
    const vw = window.innerWidth || 1440;

    if (!cardVp) return false;
    const cr = cardVp.getBoundingClientRect();

    // Smoothly blend out of the fullscreen Biohazard entry gate -> Hero background!
    const targetGate = this.gateActive ? 1.0 : 0.0;
    this.gateBlend += (targetGate - this.gateBlend) * Math.min(1, dt * 4.8);
    if (!this.gateActive && this.gateBlend < 0.005) this.gateBlend = 0;

    const heroCenterY = hr.top + hr.height * 0.5;
    const cardCenterY = cr.top + cr.height * 0.5;
    const totalTravel = Math.max(200, cardCenterY - heroCenterY);
    const rawT = (vh * 0.48 - heroCenterY) / totalTravel;
    const t = Math.max(0, Math.min(1, rawT));
    this.dockProgress = t;

    // Layer switch:
    // - On Entry Gate: z-index: 125 (floats live right over the glowing spinning Biohazard emblem!)
    // - In Hero & mid-glide: z-index: 1 (BEHIND <main> text layer, completely open & unbounded!)
    // - Once docked inside Card #1: z-index: 4 (sits cleanly inside #bazookaCardViewport above card glass!)
    if (this.gateBlend > 0.08) {
      this.stageWrap.style.zIndex = '125';
    } else {
      this.stageWrap.style.zIndex = t > 0.78 ? '4' : '1';
    }

    const heroSection = this.heroAnchorEl.closest('#hero') || this.heroAnchorEl;
    const hsr = heroSection.getBoundingClientRect();
    const cardOffTop = cr.bottom < -40;
    const heroOffBottom = hsr.top > vh + 80;
    const outOfView = this.gateBlend <= 0.01 && (cardOffTop || heroOffBottom);
    this.stageWrap.style.visibility = outOfView ? 'hidden' : 'visible';
    if (outOfView) return false;

    const s = t * t * (3 - 2 * t);

    const camZ = this.camera.position.z;
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const worldH = 2 * Math.tan(vFov / 2) * camZ;
    const worldW = worldH * (vw / Math.max(1, vh));

    // Start (Hero background): large sweeping open presence behind text on BOTH desktop & mobile!
    const heroScreenX = vw > 1080 ? vw * 0.68 : vw * 0.56;
    const heroScreenY = vw > 1080 ? Math.min(vh * 0.47, hr.top + hr.height * 0.52) : vh * 0.34;
    const heroTargetWpx = vw > 1080 ? Math.min(vw * 0.56, 820) : Math.min(vw * 0.88, 360);

    const cardScreenX = cr.left + cr.width * 0.5;
    const cardScreenY = cr.top + cr.height * 0.5;
    const cardTargetWpx = cr.width * 0.80;

    const arcX = Math.sin(s * Math.PI) * -55;
    let screenX = heroScreenX + (cardScreenX - heroScreenX) * s + arcX;
    let screenY = heroScreenY + (cardScreenY - heroScreenY) * s;
    let targetWpx = heroTargetWpx + (cardTargetWpx - heroTargetWpx) * s;

    // Blend toward the Biohazard emblem center while the entry gate is open!
    if (this.gateBlend > 0.001 && this.gateAnchorEl) {
      const gr = this.gateAnchorEl.getBoundingClientRect();
      const gateX = gr.width > 10 ? gr.left + gr.width * 0.5 : vw * 0.5;
      const gateY = gr.height > 10 ? gr.top + gr.height * 0.5 : vh * 0.44;
      const gateWpx = Math.min(vw * 0.72, 460);
      const gb = this.gateBlend * this.gateBlend * (3 - 2 * this.gateBlend);
      screenX = screenX + (gateX - screenX) * gb;
      screenY = screenY + (gateY - screenY) * gb;
      targetWpx = targetWpx + (gateWpx - targetWpx) * gb;
    }

    const worldX = (screenX / vw - 0.5) * worldW;
    const worldY = (0.5 - screenY / vh) * worldH;

    const baseWidth = this.finalSize ? Math.max(this.finalSize.x, 1.0) : 2.55;
    const desiredWorldW = (targetWpx / vw) * worldW;
    const pivotScale = desiredWorldW / baseWidth;

    this.pivot.position.x = worldX;
    this._baseWorldY = worldY;
    this.pivot.scale.setScalar(pivotScale);

    return true;
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;
    const visible = this._updateGlideRect(dt);
    if (!visible) return;

    this._updateProjectiles(dt, elapsed);

    this.glintLight.position.set(this.pivot.position.x + Math.sin(elapsed * 0.85) * 2.4, (this._baseWorldY || 0) + 1.4, 2.6);
    this.lights.rim.intensity = 1.85 + audioReactive.bass * 1.25;

    const s = this.dockProgress;
    const gb = this.gateBlend;
    const heroYaw = -0.26 + Math.sin(elapsed * 0.55) * 0.14 + this.mouseX * 0.14;
    const heroPitch = 0.08 + Math.cos(elapsed * 0.7) * 0.04 + this.mouseY * 0.08;
    const cardYaw = -0.22 + Math.sin(elapsed * 0.65) * 0.24;
    const gateYaw = -0.34 + Math.sin(elapsed * 0.9) * 0.32 + this.mouseX * 0.22;

    const normalYaw = heroYaw + (cardYaw - heroYaw) * s;
    this.pivot.rotation.y = normalYaw + (gateYaw - normalYaw) * gb;
    this.pivot.rotation.x = heroPitch * (1 - s) * (1 - gb) + (0.08 + this.mouseY * 0.12) * gb;
    this.pivot.position.y = (this._baseWorldY || 0) + Math.sin(elapsed * 1.7) * (0.09 * (1 - s) + 0.03 * s);

    this.renderer.render(this.scene, this.camera);
  }
}

/**
 * Cinema Armory 360° Inspector Modal with REAL Three.js Post-Processing (EffectComposer + UnrealBloomPass)!
 * Glowing NCT logos, Dragon Cannon embers, Balrog flames, Paladin energy & Zombie eyes radiate true HDR bloom!
 */
export class BoundedModelViewer {
  constructor(container, { autoRotate = true, allowZoom = true, accent = 0x4ade80, pad = 1.32 } = {}) {
    this.container = container;
    this.pad = pad;
    this.currentGroup = null;
    this.currentUrl = null;
    this.loadSeq = 0;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'bounded-webgl-canvas';
    this.container.prepend(this.renderer.domElement);

    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060c17);
    this.scene.fog = new THREE.FogExp2(0x060c17, 0.055);
    const envTex = createStudioEnv(this.renderer);
    if (envTex) this.scene.environment = envTex;
    this.lights = addStudioLights(this.scene, accent);

    // Orbiting specular highlight light for crisp interactive metallic sheen
    this.orbitLight = new THREE.PointLight(accent, 2.2, 8.0);
    this.scene.add(this.orbitLight);

    // Double counter-rotating holographic pedestal rings
    this.pedestalGroup = new THREE.Group();
    this.pedestalOuter = new THREE.Mesh(
      new THREE.RingGeometry(1.12, 1.18, 64),
      new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.42, side: THREE.DoubleSide })
    );
    this.pedestalOuter.rotation.x = -Math.PI / 2;
    this.pedestalGroup.add(this.pedestalOuter);

    this.pedestalInner = new THREE.Mesh(
      new THREE.RingGeometry(0.84, 0.87, 48, 1, 0, Math.PI * 1.45),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.36, side: THREE.DoubleSide })
    );
    this.pedestalInner.rotation.x = -Math.PI / 2;
    this.pedestalGroup.add(this.pedestalInner);
    this.pedestalGroup.position.y = -1.15;
    this.scene.add(this.pedestalGroup);

    this.camera = new THREE.PerspectiveCamera(35, 1, 0.05, 80);
    this.camera.position.set(0, 0.4, 5.2);

    // Real Three.js EffectComposer + UnrealBloomPass + OutputPass
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(800, 460), 0.38, 0.52, 0.84);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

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

  setAccent(accentHex) {
    this.lights.rim.color.setHex(accentHex);
    this.orbitLight.color.setHex(accentHex);
    this.pedestalOuter.material.color.setHex(accentHex);
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(w, h);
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

    this.controls.minDistance = dist * 0.5;
    this.controls.maxDistance = dist * 2.1;

    if (resetAngle) {
      const elev = kind === 'zombie' ? 0.10 : 0.18;
      const azim = kind === 'zombie' ? 0.22 : -0.36;
      this.camera.position.set(Math.sin(azim) * dist, Math.sin(elev) * dist, Math.cos(azim) * dist);
      this.controls.target.set(0, 0, 0);
      this.controls.update();
    }
    this.pedestalGroup.position.y = -(finalSize.y * 0.5) - 0.14;
    const ringScale = Math.max(0.65, Math.min(1.4, Math.max(finalSize.x, finalSize.z) * 0.5));
    this.pedestalGroup.scale.setScalar(ringScale);
  }

  async loadModel(url, { kind = 'weapon', yawOffset = 0, accent = 0x4ade80, onLoading } = {}) {
    this.setAccent(accent);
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
      const { wrapper, finalSize, radius } = normalizeModel(raw, 2.5, kind, this.maxAniso);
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
    this.pedestalInner.rotation.z = t * 0.65;
    this.orbitLight.position.set(Math.cos(t * 0.9) * 2.8, 1.1, Math.sin(t * 0.9) * 2.8);
    this.controls.update();
    this.composer.render();
  }
}

/**
 * Single Shared Scissor-Rendered WebGL Engine for ALL Weapon & Zombie Cards!
 * Upgraded to full MeshPhysicalMaterial + 8x Anisotropy + 7-panel HDR Studio PMREM!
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
    this.renderer.toneMappingExposure = 1.20;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setScissorTest(true);

    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();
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
    const lights = addStudioLights(scene, accent);

    const camera = new THREE.PerspectiveCamera(34, 1.6, 0.05, 50);
    camera.position.set(0, 0.2, 4.4);

    const slot = {
      el,
      url,
      kind,
      yawOffset,
      scene,
      lights,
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
      const { wrapper, finalSize, radius } = normalizeModel(raw, 2.35, slot.kind, this.maxAniso);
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
        slot.hoverSpin += dt * 1.55;
        slot.lights.rim.intensity = 2.6;
      } else {
        const target = Math.round(slot.hoverSpin / (Math.PI * 2)) * (Math.PI * 2);
        slot.hoverSpin += (target - slot.hoverSpin) * Math.min(1, dt * 4.5);
        slot.lights.rim.intensity = 1.85 + audioReactive.bass * 0.65;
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
