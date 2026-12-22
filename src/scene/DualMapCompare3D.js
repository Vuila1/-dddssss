import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { loadCachedGLB, createStudioEnv, upgradeToPhysicalPBR } from './RealModelEngine.js';

/**
 * Procedural atmospheric SkyDome matching the real CS2 Italy sunlit sky (bright horizon + pastel blue/pink clouds)
 * and classic CS 1.6 grnplsnt daylight sky!
 */
function createSkyDome({ topHex, midHex, horizonHex, sunHex, cloudTintHex, cloudStrength = 0.35 }) {
  const geo = new THREE.SphereGeometry(95, 48, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(topHex) },
      uMid: { value: new THREE.Color(midHex) },
      uHorizon: { value: new THREE.Color(horizonHex) },
      uSun: { value: new THREE.Color(sunHex) },
      uCloudTint: { value: new THREE.Color(cloudTintHex) },
      uCloudStrength: { value: cloudStrength },
      uSunDir: { value: new THREE.Vector3(-0.58, 0.42, -0.69).normalize() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uTop;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uSun;
      uniform vec3 uCloudTint;
      uniform float uCloudStrength;
      uniform vec3 uSunDir;
      varying vec3 vDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          v += amp * noise(p);
          p = p * 2.05 + vec2(13.1, 7.7);
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.2, 1.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(-0.04, 0.24, h));
        col = mix(col, uTop, smoothstep(0.22, 0.82, h));

        if (d.y > 0.01) {
          vec2 uv = d.xz / (d.y + 0.28) * 1.45;
          float c = fbm(uv + vec2(2.3, -1.7));
          float mask = smoothstep(0.42, 0.78, c) * smoothstep(0.01, 0.16, d.y) * uCloudStrength;
          col = mix(col, uCloudTint, mask);
        }

        float sunAmt = max(dot(d, uSunDir), 0.0);
        col += uSun * pow(sunAmt, 10.0) * 0.45;
        col += vec3(1.0, 0.98, 0.95) * pow(sunAmt, 96.0) * 0.75;

        if (d.y < 0.0) {
          col = mix(uHorizon, vec3(0.95, 0.97, 1.0), smoothstep(0.0, -0.35, d.y));
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

/**
 * Animated Source 2 Crystal-Clear Shallow Water Shader for CS2 zm_flood!
 */
function createCs2WaterMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(-0.55, 0.62, -0.56).normalize() },
      uSkyCol: { value: new THREE.Color('#c7daf8') },
      uWaterTint: { value: new THREE.Color('#193424') },
      uSunCol: { value: new THREE.Color('#fff2d2') },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSkyCol;
      uniform vec3 uWaterTint;
      uniform vec3 uSunCol;
      varying vec3 vWorldPos;

      float wave(vec2 p, float t) {
        float w = sin(p.x * 3.1 + t * 1.15) * 0.35;
        w += sin(p.y * 4.2 - t * 0.95 + p.x * 1.3) * 0.30;
        w += sin((p.x - p.y) * 6.8 + t * 1.55) * 0.20;
        w += cos((p.x * 2.1 + p.y * 5.7) - t * 1.3) * 0.15;
        return w;
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float e = 0.04;
        float h0 = wave(p, uTime);
        float hx = wave(p + vec2(e, 0.0), uTime);
        float hz = wave(p + vec2(0.0, e), uTime);

        vec3 n = normalize(vec3((h0 - hx) * 1.9, 1.0, (h0 - hz) * 1.9));
        vec3 v = normalize(cameraPosition - vWorldPos);

        float ndv = max(dot(n, v), 0.0);
        float fresnel = pow(1.0 - ndv, 3.2);

        // Animated underwater sun caustics web
        float c1 = sin(p.x * 5.2 + uTime * 1.3) * cos(p.y * 5.4 - uTime * 1.1);
        float c2 = sin((p.x + p.y) * 4.1 - uTime * 0.9);
        float caustic = pow(max(0.0, (c1 + c2) * 0.5 + 0.5), 3.0) * 0.20;

        vec3 halfV = normalize(uSunDir + v);
        float spec = pow(max(dot(n, halfV), 0.0), 108.0) * 0.62;

        vec3 col = mix(uWaterTint, uSkyCol, fresnel * 0.52) + uSunCol * (spec + caustic);
        float alpha = clamp(0.15 + fresnel * 0.42 + spec * 0.36, 0.13, 0.60);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Floating golden sunlit dust motes for the CS2 HD side (gives Source 2 atmospheric depth!).
 */
function createSunlitDustMotes() {
  const count = 180;
  const pos = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 11.2;
    pos[i * 3 + 1] = -1.2 + Math.random() * 3.4;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 8.4;
    phase[i] = Math.random() * Math.PI * 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      attribute float aPhase;
      uniform float uTime;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        p.y += sin(uTime * 0.55 + aPhase) * 0.16;
        p.x += cos(uTime * 0.35 + aPhase * 1.4) * 0.14;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(28.0 / max(-mv.z, 2.0), 1.5, 5.5);
        vAlpha = 0.25 + 0.25 * sin(uTime * 1.4 + aPhase * 2.0);
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float a = smoothstep(0.5, 0.05, d) * vAlpha;
        gl_FragColor = vec4(1.0, 0.96, 0.84, a);
      }
    `,
  });
  return { points: new THREE.Points(geo, mat), mat };
}

/**
 * Synchronized 1:1 Character & Zombie Cast placed at REAL zm_flood.bsp spawn entities
 * (`info_player_start` & `info_player_deathmatch`) at EXACT 1:1 real-to-map player scale
 * (72 GoldSrc units * 12 / 1996 = 0.433 glTF units; Minh Beo = 0.46)!
 */
const MAP_CHARACTER_CAST = [
  // REAL info_player_start CT spawns (Wooden House Roof + South Flooded Courtyard!)
  {
    id: 'ct_roof_1',
    oldUrl: './models/cs16_ct.glb',
    newUrl: './models/cs2_ct.glb',
    pos: [4.768, -0.764, 3.192], // info_player_start (1791, -1289, 176)
    yaw: -2.25,
    height: 0.433,
    kind: 'human',
  },
  {
    id: 'ct_south_right',
    oldUrl: './models/cs16_ct.glb',
    newUrl: './models/cs2_ct.glb',
    pos: [0.397, -1.539, 3.198], // info_player_start (1064, -1290, 52)
    yaw: -2.95,
    height: 0.433,
    kind: 'human',
  },
  {
    id: 't_south_right',
    oldUrl: './models/cs16_t.glb',
    newUrl: './models/cs2_t.glb',
    pos: [1.100, -1.539, 3.222], // info_player_start (1181, -1294, 52)
    yaw: -2.75,
    height: 0.433,
    kind: 'human',
  },
  {
    id: 'ct_south_left',
    oldUrl: './models/cs16_ct.glb',
    newUrl: './models/cs2_ct.glb',
    pos: [-0.565, -1.539, 3.198], // info_player_start (904, -1290, 52)
    yaw: 2.85,
    height: 0.433,
    kind: 'human',
  },
  {
    id: 't_mid_center',
    oldUrl: './models/cs16_t.glb',
    newUrl: './models/cs2_t.glb',
    pos: [-1.160, -1.539, 0.655], // info_player_start (805, -867, 51)
    yaw: 0.35,
    height: 0.433,
    kind: 'human',
  },
  // REAL info_player_deathmatch Zombie spawns across the flooded arena!
  {
    id: 'zm_boomer_spawn',
    oldUrl: './models/cs16_zm_boomer.glb',
    newUrl: './models/zm_boomer.glb',
    pos: [-1.383, -1.539, -1.004], // info_player_deathmatch (768, -591, 52)
    yaw: 0.30,
    height: 0.46,
    kind: 'zombie',
  },
  {
    id: 'zm_china_spawn',
    oldUrl: './models/cs16_zm_china.glb',
    newUrl: './models/zm_china.glb',
    pos: [-2.086, -1.539, -1.028], // info_player_deathmatch (651, -587, 52)
    yaw: 0.45,
    height: 0.433,
    kind: 'zombie',
  },
  {
    id: 'zm_stamper_spawn',
    oldUrl: './models/cs16_zm_stamper.glb',
    newUrl: './models/zm_stamper.glb',
    pos: [-2.224, -1.539, 0.048], // info_player_deathmatch (628, -766, 51)
    yaw: 0.52,
    height: 0.433,
    kind: 'zombie',
  },
  {
    id: 'zm_boomer_south',
    oldUrl: './models/cs16_zm_boomer.glb',
    newUrl: './models/zm_boomer.glb',
    pos: [0.601, -1.539, 4.124], // info_player_start (1098, -1444, 52)
    yaw: -2.85,
    height: 0.46,
    kind: 'zombie',
  },
  {
    id: 'zm_china_south',
    oldUrl: './models/cs16_zm_china.glb',
    newUrl: './models/zm_china.glb',
    pos: [-0.084, -1.539, 4.070], // info_player_start (984, -1435, 52)
    yaw: 3.05,
    height: 0.433,
    kind: 'zombie',
  },
];

function placeStandingActor(rawModel, { pos, yaw, height, isCs2, maxAniso }) {
  rawModel.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rawModel);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const curH = Math.max(size.y, 0.001);
  const s = height / curH;

  const holder = new THREE.Group();
  // Shift model so its bottom feet touch exact Y=0 and X/Z centered
  rawModel.position.set(-center.x, -box.min.y, -center.z);
  holder.add(rawModel);
  holder.scale.setScalar(s);

  const root = new THREE.Group();
  root.add(holder);
  root.position.set(pos[0], pos[1], pos[2]);
  root.rotation.y = yaw;

  if (isCs2) {
    upgradeToPhysicalPBR(rawModel, 'zombie', maxAniso);
    rawModel.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
  } else {
    // Classic CS 1.6 GoldSrc pixel-art look: NearestFilter, flat matte lighting, zero shadows
    rawModel.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m.map) {
            m.map.colorSpace = THREE.SRGBColorSpace;
            m.map.magFilter = THREE.NearestFilter;
            m.map.minFilter = THREE.NearestMipmapLinearFilter;
            m.map.needsUpdate = true;
          }
          if ('roughness' in m) m.roughness = 0.92;
          if ('metalness' in m) m.metalness = 0.02;
        }
      }
    });
  }

  return root;
}

/**
 * Full-Bleed 100vw x 100vh Synchronized 360° Dual-Map 3D Cutaway Comparator (below <footer>).
 * - LEFT half: real 3D zm_flood_cs16.glb + CS 1.6 Urban CT, Terrorist T, & Old GoldSrc Zombies!
 * - RIGHT half: real 3D zm_flood_cs2.glb + CS2 HD SAS CT, Phoenix T, & NCT CS2 HD Zombies + real sun shadows + animated clear Source 2 water + sunlit dust motes!
 */
export class DualMapCompare3D {
  constructor(stageEl, { dividerEl, handleEl, loaderEl, btnReset, btnAutoRot } = {}) {
    this.stageEl = stageEl;
    this.dividerEl = dividerEl;
    this.handleEl = handleEl;
    this.loaderEl = loaderEl;
    this.splitRatio = 0.5;
    this.draggingSplit = false;
    this.loaded = false;
    this.visible = false;
    this.waterMat = createCs2WaterMaterial();
    this.actorPairs = [];
    this.clock = new THREE.Clock();

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setScissorTest(true);
    this.renderer.domElement.className = 'map3d-canvas';
    this.stageEl.prepend(this.renderer.domElement);

    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.envTex = createStudioEnv(this.renderer);

    this.camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.08, 220);
    this.defaultCamPos = new THREE.Vector3(-1.1, 2.05, 11.4);
    this.camera.position.copy(this.defaultCamPos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.enablePan = false;
    this.controls.enableZoom = true;
    this.controls.target.set(0.0, -0.55, 0.4);
    this.controls.minDistance = 2.0;
    this.controls.maxDistance = 22.0;
    this.controls.maxPolarAngle = Math.PI * 0.52;
    this.controls.minPolarAngle = 0.16;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.65;

    // SCENE A (LEFT): Classic CS 1.6 GoldSrc zm_flood + CS 1.6 characters & old zombies
    this.sceneOld = new THREE.Scene();
    this.sceneOld.add(
      createSkyDome({
        topHex: '#7fa4c4',
        midHex: '#b4cbd8',
        horizonHex: '#e2ebf0',
        sunHex: '#fff5dc',
        cloudTintHex: '#d8e3e8',
        cloudStrength: 0.25,
      })
    );
    this.sceneOld.add(new THREE.AmbientLight(0xd8e0e6, 1.55));
    const sun16 = new THREE.DirectionalLight(0xfff6e0, 0.85);
    sun16.position.set(8, 16, 10);
    this.sceneOld.add(sun16);

    // SCENE B (RIGHT): NCT CS2 HD Source 2 zm_flood + CS2 CT/T + NCT HD Zombies + Real Sun Shadows + Sunlit Dust Motes!
    this.sceneNew = new THREE.Scene();
    if (this.envTex) this.sceneNew.environment = this.envTex;
    this.sceneNew.add(
      createSkyDome({
        topHex: '#89b1f5',
        midHex: '#d5c9ee',
        horizonHex: '#f8fbff',
        sunHex: '#ffd7b8',
        cloudTintHex: '#fff0f3',
        cloudStrength: 0.45,
      })
    );
    const hemi2 = new THREE.HemisphereLight(0xdbe8ff, 0x3b352c, 0.92);
    this.sceneNew.add(hemi2);

    const sun2 = new THREE.DirectionalLight(0xfff2dc, 2.55);
    sun2.position.set(-11, 14, -10);
    sun2.castShadow = true;
    sun2.shadow.mapSize.set(2048, 2048);
    sun2.shadow.camera.near = 2;
    sun2.shadow.camera.far = 48;
    sun2.shadow.camera.left = -9;
    sun2.shadow.camera.right = 9;
    sun2.shadow.camera.top = 9;
    sun2.shadow.camera.bottom = -9;
    sun2.shadow.bias = -0.0008;
    sun2.shadow.normalBias = 0.03;
    this.sceneNew.add(sun2);

    const fill2 = new THREE.DirectionalLight(0xa6c8ff, 0.52);
    fill2.position.set(10, 7, 11);
    this.sceneNew.add(fill2);

    this.dustMotes = createSunlitDustMotes();
    this.sceneNew.add(this.dustMotes.points);

    this._bindSplitControls();
    if (btnReset) {
      btnReset.addEventListener('click', () => {
        this.camera.position.copy(this.defaultCamPos);
        this.controls.target.set(0.2, -0.35, -0.2);
        this.controls.update();
      });
    }
    if (btnAutoRot) {
      btnAutoRot.addEventListener('click', () => {
        this.controls.autoRotate = !this.controls.autoRotate;
        btnAutoRot.classList.toggle('active', this.controls.autoRotate);
        btnAutoRot.textContent = this.controls.autoRotate ? '⏸ Dừng xoay' : '▶ Xoay 360°';
      });
    }

    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this.stageEl);
    this.resize();

    this._io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          this.visible = e.isIntersecting;
          if (e.isIntersecting && !this.loaded) {
            this.loaded = true;
            this._loadMaps();
          }
        }
      },
      { rootMargin: '500px 0px' }
    );
    this._io.observe(this.stageEl);

    this._animate();
  }

  _bindSplitControls() {
    const updateSplit = (clientX) => {
      const rect = this.stageEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      this.splitRatio = Math.max(0.04, Math.min(0.96, (clientX - rect.left) / rect.width));
      this.stageEl.style.setProperty('--map-split', `${(this.splitRatio * 100).toFixed(2)}%`);
    };

    const startDrag = (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.draggingSplit = true;
      this.controls.enabled = false;
      if (this.handleEl && e.pointerId !== undefined) {
        try { this.handleEl.setPointerCapture(e.pointerId); } catch {}
      }
      updateSplit(e.clientX);
    };

    const moveDrag = (e) => {
      if (!this.draggingSplit) return;
      e.preventDefault();
      updateSplit(e.clientX);
    };

    const endDrag = () => {
      if (!this.draggingSplit) return;
      this.draggingSplit = false;
      this.controls.enabled = true;
    };

    if (this.handleEl) this.handleEl.addEventListener('pointerdown', startDrag);
    if (this.dividerEl) this.dividerEl.addEventListener('pointerdown', startDrag);
    window.addEventListener('pointermove', moveDrag);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
  }

  async _loadMaps() {
    try {
      const [mOld, mNew] = await Promise.all([
        loadCachedGLB('./models/zm_flood_cs16.glb'),
        loadCachedGLB('./models/zm_flood_cs2.glb'),
      ]);

      mOld.traverse((obj) => {
        if (obj.isMesh && obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            m.side = THREE.FrontSide;
            if (m.map) {
              m.map.colorSpace = THREE.SRGBColorSpace;
              m.map.anisotropy = 8;
            }
            if (m.name === 'cs16_!cxwaterc') {
              m.depthWrite = false;
              obj.renderOrder = 2;
            }
          }
        }
      });

      mNew.traverse((obj) => {
        if (!obj.isMesh) return;
        const m = obj.material;
        if (m && m.name === 'cs2_water') {
          obj.material = this.waterMat;
          obj.castShadow = false;
          obj.receiveShadow = false;
          obj.renderOrder = 3;
          return;
        }
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (m) {
          m.side = THREE.FrontSide;
          if ('envMapIntensity' in m) m.envMapIntensity = 0.42;
          if (m.normalMap) m.normalScale?.set(1.22, 1.22);
          if (m.map) {
            m.map.colorSpace = THREE.SRGBColorSpace;
            m.map.anisotropy = this.maxAniso;
          }
        }
      });

      this.sceneOld.add(mOld);
      this.sceneNew.add(mNew);

      if (this.loaderEl) this.loaderEl.style.display = 'none';

      // Stream synchronized CS 1.6 vs CS2 characters & old vs new zombies right into zm_flood!
      this._loadCharacterCast();
    } catch (err) {
      console.error('[DualMapCompare3D] failed to load 3D maps', err);
      if (this.loaderEl) this.loaderEl.textContent = 'Không tải được bản đồ 3D';
    }
  }

  async _loadCharacterCast() {
    await Promise.allSettled(
      MAP_CHARACTER_CAST.map(async (spec, idx) => {
        try {
          const [oldRaw, newRaw] = await Promise.all([
            loadCachedGLB(spec.oldUrl),
            loadCachedGLB(spec.newUrl),
          ]);
          const oldActor = placeStandingActor(oldRaw, {
            pos: spec.pos,
            yaw: spec.yaw,
            height: spec.height,
            isCs2: false,
            maxAniso: this.maxAniso,
          });
          const newActor = placeStandingActor(newRaw, {
            pos: spec.pos,
            yaw: spec.yaw,
            height: spec.height,
            isCs2: true,
            maxAniso: this.maxAniso,
          });
          this.sceneOld.add(oldActor);
          this.sceneNew.add(newActor);
          this.actorPairs.push({
            oldActor,
            newActor,
            baseYaw: spec.yaw,
            phase: idx * 1.15,
          });
        } catch (err) {
          console.warn('[DualMapCompare3D] skipped actor pair', spec.id, err);
        }
      })
    );
  }

  resize() {
    const w = Math.max(1, this.stageEl.clientWidth);
    const h = Math.max(1, this.stageEl.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    if (!this.visible) return;

    const w = this.stageEl.clientWidth;
    const h = this.stageEl.clientHeight;
    if (w < 4 || h < 4) return;

    const elapsed = this.clock.getElapsedTime();
    this.waterMat.uniforms.uTime.value = elapsed;
    this.dustMotes.mat.uniforms.uTime.value = elapsed;

    // Synchronized subtle idle breathing / head-turn sway on both CS 1.6 and CS2 cast 1:1!
    for (const pair of this.actorPairs) {
      const sway = Math.sin(elapsed * 1.25 + pair.phase) * 0.08;
      const breath = 1.0 + Math.sin(elapsed * 2.1 + pair.phase) * 0.015;
      pair.oldActor.rotation.y = pair.baseYaw + sway;
      pair.newActor.rotation.y = pair.baseYaw + sway;
      pair.oldActor.scale.y = breath;
      pair.newActor.scale.y = breath;
    }

    this.controls.update();

    const splitPx = Math.floor(w * this.splitRatio);
    this.renderer.setViewport(0, 0, w, h);

    // LEFT: CS 1.6 Gốc (map + CS 1.6 CT/T + old GoldSrc Zombies)
    if (splitPx > 0) {
      this.renderer.setScissor(0, 0, splitPx, h);
      this.renderer.render(this.sceneOld, this.camera);
    }

    // RIGHT: NCT CS2 HD (map + CS2 CT/T + NCT HD Zombies + sun shadows + clear water + sunlit dust)
    if (w - splitPx > 0) {
      this.renderer.setScissor(splitPx, 0, w - splitPx, h);
      this.renderer.render(this.sceneNew, this.camera);
    }
  }
}
