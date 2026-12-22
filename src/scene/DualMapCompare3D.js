import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { loadCachedGLB, createStudioEnv } from './RealModelEngine.js';

/**
 * Synchronized 360° Dual-Map 3D Cutaway Comparator (placed below <footer>).
 * - Renders TWO real 3D GLB maps (zm_flood_cs16.glb LEFT vs zm_flood_cs2.glb RIGHT)
 *   using ONE shared PerspectiveCamera + ONE shared OrbitControls + Scissor Split!
 * - All walls use THREE.FrontSide (inward-pointing normals), so outer walls facing the camera
 *   AUTOMATICALLY VANISH (dollhouse cutaway!) while far interior walls stay 100% solid!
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

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setScissorTest(true);
    this.renderer.domElement.className = 'map3d-canvas';
    this.stageEl.prepend(this.renderer.domElement);

    // Shared Camera & OrbitControls locked strictly to map center (0, 0, 0)
    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 150);
    this.defaultCamPos = new THREE.Vector3(9.4, 6.2, 10.4);
    this.camera.position.copy(this.defaultCamPos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.enablePan = false;
    this.controls.target.set(0, -0.35, 0);
    this.controls.minDistance = 5.5;
    this.controls.maxDistance = 24.0;
    this.controls.maxPolarAngle = Math.PI * 0.48; // stay above water floor so cutaway stays dramatic
    this.controls.minPolarAngle = 0.18;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.85;

    // Scene A (LEFT): Classic CS 1.6 GoldSrc zm_flood (flat radiosity lighting + cool overcast backdrop)
    this.sceneOld = new THREE.Scene();
    this.sceneOld.background = new THREE.Color(0x0b1118);
    this.sceneOld.add(new THREE.AmbientLight(0xd8e2ec, 1.45));
    const sun16 = new THREE.DirectionalLight(0xfff8e7, 0.95);
    sun16.position.set(10, 18, 8);
    this.sceneOld.add(sun16);
    const fill16 = new THREE.DirectionalLight(0x9fb5c8, 0.45);
    fill16.position.set(-12, 8, -10);
    this.sceneOld.add(fill16);

    // Scene B (RIGHT): NCT CS2 HD Source 2 zm_flood (golden sunlight + PMREM IBL + rich PBR contrast)
    this.sceneNew = new THREE.Scene();
    this.sceneNew.background = new THREE.Color(0x0c1522);
    const envTex = createStudioEnv(this.renderer);
    if (envTex) this.sceneNew.environment = envTex;

    const hemi2 = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.05);
    this.sceneNew.add(hemi2);
    const sun2 = new THREE.DirectionalLight(0xffebd0, 2.55);
    sun2.position.set(12, 16, 9);
    this.sceneNew.add(sun2);
    const rim2 = new THREE.DirectionalLight(0x38bdf8, 0.85);
    rim2.position.set(-14, 9, -11);
    this.sceneNew.add(rim2);
    const warmBounce = new THREE.PointLight(0xffb454, 8, 18);
    warmBounce.position.set(2.5, 1.2, 2.5);
    this.sceneNew.add(warmBounce);

    // Subtle ground halo ring under the 3D map diorama in both scenes
    for (const [sc, col] of [[this.sceneOld, 0xfb923c], [this.sceneNew, 0x4ade80]]) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(6.75, 6.88, 96),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.25, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = -1.78;
      sc.add(ring);
    }

    this._bindSplitControls();
    if (btnReset) {
      btnReset.addEventListener('click', () => {
        this.camera.position.copy(this.defaultCamPos);
        this.controls.target.set(0, -0.35, 0);
        this.controls.update();
      });
    }
    if (btnAutoRot) {
      btnAutoRot.addEventListener('click', () => {
        this.controls.autoRotate = !this.controls.autoRotate;
        btnAutoRot.classList.toggle('active', this.controls.autoRotate);
        btnAutoRot.textContent = this.controls.autoRotate ? '⏸ Tạm dừng xoay' : '▶ Tự xoay 360°';
      });
    }

    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this.stageEl);
    this.resize();

    // Lazy-load both 3D maps when user scrolls near the bottom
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
      this.splitRatio = Math.max(0.05, Math.min(0.95, (clientX - rect.left) / rect.width));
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

      // Enforce THREE.FrontSide cutaway culling on EVERY wall so camera-blocking walls vanish automatically!
      const prepCutaway = (root, isCs2) => {
        root.traverse((obj) => {
          if (obj.isMesh && obj.material) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              m.side = THREE.FrontSide;
              if (m.map) {
                m.map.colorSpace = THREE.SRGBColorSpace;
                m.map.anisotropy = 8;
              }
              if (isCs2 && 'envMapIntensity' in m) {
                m.envMapIntensity = m.name === 'cs2_water' ? 1.85 : 0.85;
              }
              m.needsUpdate = true;
            }
          }
        });
      };

      prepCutaway(mOld, false);
      prepCutaway(mNew, true);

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

    this.controls.update();

    const splitPx = Math.floor(w * this.splitRatio);

    // Full viewport so projection matrix is 100% IDENTICAL across both halves!
    this.renderer.setViewport(0, 0, w, h);

    // LEFT HALF: CS 1.6 Gốc
    if (splitPx > 0) {
      this.renderer.setScissor(0, 0, splitPx, h);
      this.renderer.render(this.sceneOld, this.camera);
    }

    // RIGHT HALF: NCT CS2 HD
    if (w - splitPx > 0) {
      this.renderer.setScissor(splitPx, 0, w - splitPx, h);
      this.renderer.render(this.sceneNew, this.camera);
    }
  }
}
