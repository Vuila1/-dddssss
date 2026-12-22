import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { loadCachedGLB } from './RealModelEngine.js';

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
 * - Looking down: ~82% transparent so sunlit mossy cobblestones & crisp building shadows shine cleanly through!
 * - Grazing angles: gentle animated ripples, subtle Fresnel sky reflection & sparkling sun glints (zero white glare!).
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
      uSunCol: { value: new THREE.Color('#fff1d0') },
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

        vec3 n = normalize(vec3((h0 - hx) * 1.8, 1.0, (h0 - hz) * 1.8));
        vec3 v = normalize(cameraPosition - vWorldPos);

        // Fresnel: crystal clear looking straight into riverbed, soft sky sheen at grazing angles
        float ndv = max(dot(n, v), 0.0);
        float fresnel = pow(1.0 - ndv, 3.2);

        // Subtle animated caustics shimmer
        float caustic = smoothstep(0.35, 0.92, h0 * 0.5 + 0.5) * 0.14;

        // Crisp sun micro-sparkles on wave crests (clamped so never washes out white!)
        vec3 halfV = normalize(uSunDir + v);
        float spec = pow(max(dot(n, halfV), 0.0), 96.0) * 0.55;

        vec3 col = mix(uWaterTint, uSkyCol, fresnel * 0.52) + uSunCol * (spec + caustic);
        float alpha = clamp(0.16 + fresnel * 0.42 + spec * 0.35, 0.14, 0.62);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Full-Bleed 100vw x 100vh Synchronized 360° Dual-Map 3D Cutaway Comparator (placed below <footer>).
 * - LEFT half: real 3D zm_flood_cs16.glb (chateau.wad + itsitaly.wad + CS 1.6 sky)
 * - RIGHT half: real 3D zm_flood_cs2.glb (CS2 pak01_dir.vpk PBR + real PCFSoftShadowMap sun shadows + animated clear Source 2 water + sunlit CS2 sky!)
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
    this.clock = new THREE.Clock();

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setScissorTest(true);
    this.renderer.domElement.className = 'map3d-canvas';
    this.stageEl.prepend(this.renderer.domElement);

    // Camera starts at South slightly-West low noclip angle (matches real CS2 zm_flood noclip screenshots!)
    this.camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.1, 220);
    this.defaultCamPos = new THREE.Vector3(-1.4, 2.35, 13.4);
    this.camera.position.copy(this.defaultCamPos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.enablePan = false;
    this.controls.enableZoom = true;
    this.controls.target.set(0.2, -0.35, -0.2);
    this.controls.minDistance = 6.0;
    this.controls.maxDistance = 24.0;
    this.controls.maxPolarAngle = Math.PI * 0.52;
    this.controls.minPolarAngle = 0.16;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.65;

    // SCENE A (LEFT): Classic CS 1.6 GoldSrc zm_flood (flat radiosity lighting, no harsh real-time shadows)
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

    // SCENE B (RIGHT): NCT CS2 HD Source 2 zm_flood + real crisp sun shadows onto riverbed + sunlit sky!
    this.sceneNew = new THREE.Scene();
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

    const fill2 = new THREE.DirectionalLight(0xa6c8ff, 0.48);
    fill2.position.set(10, 7, 11);
    this.sceneNew.add(fill2);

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
          // Replace static water with animated crystal-clear Fresnel Source 2 water shader!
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
          if (m.map) {
            m.map.colorSpace = THREE.SRGBColorSpace;
            m.map.anisotropy = 8;
          }
        }
      });

      this.sceneOld.add(mOld);
      this.sceneNew.add(mNew);

      if (this.loaderEl) this.loaderEl.style.display = 'none';
    } catch (err) {
      console.error('[DualMapCompare3D] failed to load 3D maps', err);
      if (this.loaderEl) this.loaderEl.textContent = 'Không tải được bản đồ 3D';
    }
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

    this.waterMat.uniforms.uTime.value = this.clock.getElapsedTime();
    this.controls.update();

    const splitPx = Math.floor(w * this.splitRatio);
    this.renderer.setViewport(0, 0, w, h);

    // LEFT: CS 1.6 Gốc
    if (splitPx > 0) {
      this.renderer.setScissor(0, 0, splitPx, h);
      this.renderer.render(this.sceneOld, this.camera);
    }

    // RIGHT: NCT CS2 HD (with real sun shadows & animated clear water!)
    if (w - splitPx > 0) {
      this.renderer.setScissor(splitPx, 0, w - splitPx, h);
      this.renderer.render(this.sceneNew, this.camera);
    }
  }
}
