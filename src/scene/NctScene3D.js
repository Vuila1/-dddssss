import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export class NctScene3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.activeModel = 0;
    this.scrollProgress = 0;
    this.mouse = { x: 0, y: 0, tx: 0, ty: 0 };
    this.drag = { active: false, lastX: 0, lastY: 0, rotY: 0, rotX: 0, targetRotY: 0, targetRotX: 0 };
    this.clock = new THREE.Clock();
    this.lightningTimer = 0;

    this._initRenderer();
    this._initScene();
    this._initLights();
    this._initAtmosphere();
    this._buildModels();
    this._initComposer();
    this._bindEvents();
    this._animate();
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x04070d);
    this.scene.fog = new THREE.FogExp2(0x04070d, 0.055);

    this.camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 80);
    this.camera.position.set(0, 0.3, 7.2);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Root rig that moves with scroll & mouse drag
    this.stageRoot = new THREE.Group();
    this.scene.add(this.stageRoot);
  }

  _initLights() {
    const hemi = new THREE.HemisphereLight(0x88b4ff, 0x09101a, 0.65);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xeef6ff, 2.2);
    key.position.set(5, 7, 6);
    this.scene.add(key);

    this.neonRim = new THREE.PointLight(0x4ade80, 14, 18, 1.6);
    this.neonRim.position.set(-3.4, 2.2, 3.0);
    this.scene.add(this.neonRim);

    this.emberFill = new THREE.PointLight(0xf97316, 10, 16, 1.7);
    this.emberFill.position.set(3.8, -1.6, 2.5);
    this.scene.add(this.emberFill);

    const coolBack = new THREE.PointLight(0x38bdf8, 8, 16, 1.8);
    coolBack.position.set(0.5, 2.8, -4.5);
    this.scene.add(coolBack);
  }

  _initAtmosphere() {
    // Subtle tactical cyber-grid floor far below
    const grid = new THREE.GridHelper(44, 44, 0x1e3a2f, 0x0d1b26);
    grid.position.y = -3.4;
    grid.material.transparent = true;
    grid.material.opacity = 0.28;
    this.scene.add(grid);
    this.grid = grid;

    // 850 floating emerald bio-spores + warm embers
    const count = 850;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    const cGreen = new THREE.Color(0x4ade80);
    const cEmber = new THREE.Color(0xfb923c);
    const cCyan = new THREE.Color(0x38bdf8);

    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 28;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 16;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 20 - 2;
      speeds[i] = 0.25 + Math.random() * 0.75;
      const r = Math.random();
      const pick = r < 0.62 ? cGreen : r < 0.88 ? cEmber : cCyan;
      col[i * 3] = pick.r;
      col[i * 3 + 1] = pick.g;
      col[i * 3 + 2] = pick.b;
    }

    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.particleSpeeds = speeds;

    const pMat = new THREE.PointsMaterial({
      size: 0.055,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.particles = new THREE.Points(pGeo, pMat);
    this.scene.add(this.particles);

    // Subtle orbital neon ring framing the centerpiece
    const ringGeo = new THREE.TorusGeometry(2.55, 0.012, 16, 120);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.42,
    });
    this.haloRing = new THREE.Mesh(ringGeo, ringMat);
    this.haloRing.rotation.x = Math.PI * 0.42;
    this.stageRoot.add(this.haloRing);
  }

  _buildModels() {
    this.models = [
      this._buildBazookaModel(),
      this._buildBiohazardCoreModel(),
      this._buildJanusTeslaModel(),
    ];
    this.models.forEach((m, idx) => {
      m.visible = idx === 0;
      m.scale.setScalar(idx === 0 ? 1 : 0.001);
      this.stageRoot.add(m);
    });
  }

  _buildBazookaModel() {
    const group = new THREE.Group();

    // Shared CS2 AK-47 Satin Steel & Ordnance PBR Materials
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x3a414c,
      metalness: 0.86,
      roughness: 0.30,
    });
    const darkSteelMat = new THREE.MeshStandardMaterial({
      color: 0x1b2028,
      metalness: 0.82,
      roughness: 0.36,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x16191f,
      metalness: 0.15,
      roughness: 0.78,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd9a84e,
      metalness: 0.92,
      roughness: 0.22,
    });
    const crimsonTipMat = new THREE.MeshStandardMaterial({
      color: 0xc8232c,
      metalness: 0.55,
      roughness: 0.28,
    });
    const neonGreenMat = new THREE.MeshStandardMaterial({
      color: 0x4ade80,
      emissive: 0x22c55e,
      emissiveIntensity: 2.2,
      metalness: 0.3,
      roughness: 0.2,
    });
    const lensMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x0284c7,
      emissiveIntensity: 1.6,
      metalness: 0.95,
      roughness: 0.08,
    });

    const gun = new THREE.Group();
    gun.rotation.y = -0.35;
    gun.rotation.z = 0.08;
    group.add(gun);

    // 1. Main Launch Tube (along X axis)
    const mainTube = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 3.9, 32), steelMat);
    mainTube.rotation.z = Math.PI / 2;
    gun.add(mainTube);

    // Mid ribbed heat sleeve
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.275, 0.275, 1.35, 32), darkSteelMat);
    sleeve.rotation.z = Math.PI / 2;
    sleeve.position.x = 0.22;
    gun.add(sleeve);

    // Reinforcement strap collars
    [-1.15, -0.45, 0.92, 1.55].forEach((x) => {
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.285, 0.285, 0.13, 32), darkSteelMat);
      collar.rotation.z = Math.PI / 2;
      collar.position.x = x;
      gun.add(collar);
    });

    // Front muzzle crown & recessed bore
    const frontCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.25, 0.24, 32), darkSteelMat);
    frontCrown.rotation.z = Math.PI / 2;
    frontCrown.position.x = 2.02;
    gun.add(frontCrown);

    const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.15, 28), new THREE.MeshBasicMaterial({ color: 0x040609 }));
    bore.rotation.z = Math.PI / 2;
    bore.position.x = 2.08;
    gun.add(bore);

    // Rear Venturi exhaust cone
    const venturi = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.39, 0.56, 32), darkSteelMat);
    venturi.rotation.z = Math.PI / 2;
    venturi.position.x = -2.18;
    gun.add(venturi);

    // Top Picatinny Rail + machined slots
    const railBase = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.08, 0.14), darkSteelMat);
    railBase.position.set(0.22, 0.29, 0);
    gun.add(railBase);
    for (let i = 0; i < 12; i++) {
      const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.04, 0.155), steelMat);
      tooth.position.set(-0.56 + i * 0.14, 0.34, 0);
      gun.add(tooth);
    }

    // 2. Precision 28-segment CNC Military Tactical Optic (left mount)
    const scopeGroup = new THREE.Group();
    scopeGroup.position.set(0.45, 0.18, 0.42);
    gun.add(scopeGroup);

    const mountArm = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.10, 0.34), darkSteelMat);
    mountArm.position.set(0, -0.10, -0.18);
    scopeGroup.add(mountArm);

    const scopeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.92, 28), darkSteelMat);
    scopeTube.rotation.z = Math.PI / 2;
    scopeGroup.add(scopeTube);

    const objBell = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.105, 0.36, 28), steelMat);
    objBell.rotation.z = Math.PI / 2;
    objBell.position.x = 0.56;
    scopeGroup.add(objBell);

    const eyeBell = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.135, 0.30, 28), gripMat);
    eyeBell.rotation.z = Math.PI / 2;
    eyeBell.position.x = -0.52;
    scopeGroup.add(eyeBell);

    // Elevation & windage CNC turrets
    const topTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.058, 0.12, 20), steelMat);
    topTurret.position.set(0.02, 0.13, 0);
    scopeGroup.add(topTurret);

    const sideTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.052, 0.10, 20), steelMat);
    sideTurret.rotation.x = Math.PI / 2;
    sideTurret.position.set(0.02, 0, 0.12);
    scopeGroup.add(sideTurret);

    // Glowing sapphire optical lens
    const lensFront = new THREE.Mesh(new THREE.CircleGeometry(0.125, 28), lensMat);
    lensFront.rotation.y = Math.PI / 2;
    lensFront.position.x = 0.745;
    scopeGroup.add(lensFront);

    // 3. Heavy Receiver-to-BoxMag Feed Bridge + Tall BoxMag + 5 Colored Brass/Crimson Mini-Rockets
    const feedBridge = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.24, 0.42), steelMat);
    feedBridge.position.set(-0.22, -0.10, -0.34);
    gun.add(feedBridge);

    const boxMag = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.62, 0.36), darkSteelMat);
    boxMag.position.set(-0.22, -0.44, -0.54);
    gun.add(boxMag);

    // 5 visible colored mini-rockets seated cleanly in the BoxMag upper feed tray
    for (let r = 0; r < 5; r++) {
      const round = new THREE.Group();
      round.position.set(-0.22, -0.17, -0.40 - r * 0.07);
      const casing = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.44, 16), brassMat);
      casing.rotation.z = Math.PI / 2;
      round.add(casing);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.15, 16), crimsonTipMat);
      tip.rotation.z = -Math.PI / 2;
      tip.position.x = 0.295;
      round.add(tip);
      gun.add(round);
    }

    // 4. Angled Pistol Grip + Trigger Guard + Forward Grip
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.56, 0.14), gripMat);
    grip.position.set(-0.62, -0.46, 0);
    grip.rotation.z = -0.24;
    gun.add(grip);

    const guard = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.022, 10, 20, Math.PI), darkSteelMat);
    guard.position.set(-0.42, -0.30, 0);
    guard.rotation.z = Math.PI;
    gun.add(guard);

    const foregrip = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.076, 0.52, 20), gripMat);
    foregrip.position.set(0.68, -0.46, 0);
    gun.add(foregrip);

    // 5. Engraved Neon NCT Emblem Plate on the side of the tube
    const texLoader = new THREE.TextureLoader();
    const logoTex = texLoader.load('./assets/nct-emblem.png');
    logoTex.colorSpace = THREE.SRGBColorSpace;
    const emblemMat = new THREE.MeshBasicMaterial({
      map: logoTex,
      transparent: true,
      side: THREE.DoubleSide,
    });
    const emblem = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.56), emblemMat);
    emblem.position.set(-0.80, 0.02, 0.255);
    gun.add(emblem);

    // Neon accent trim ring around front sleeve
    const neonTrim = new THREE.Mesh(new THREE.TorusGeometry(0.282, 0.012, 12, 48), neonGreenMat);
    neonTrim.rotation.y = Math.PI / 2;
    neonTrim.position.x = 0.92;
    gun.add(neonTrim);

    // 6. Hovering Live 3D Homing Warhead flying ahead of the muzzle!
    const rocket = new THREE.Group();
    rocket.position.set(2.85, 0.04, 0);
    const rBody = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.72, 20), brassMat);
    rBody.rotation.z = Math.PI / 2;
    rocket.add(rBody);
    const rNose = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.34, 20), crimsonTipMat);
    rNose.rotation.z = -Math.PI / 2;
    rNose.position.x = 0.52;
    rocket.add(rNose);
    for (let f = 0; f < 4; f++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.015), darkSteelMat);
      fin.position.set(-0.28, 0, 0);
      fin.rotation.x = (f * Math.PI) / 2;
      rocket.add(fin);
    }
    const thrusterMat = new THREE.MeshBasicMaterial({ color: 0xfb923c });
    const thruster = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.42, 16), thrusterMat);
    thruster.rotation.z = Math.PI / 2;
    thruster.position.x = -0.56;
    rocket.add(thruster);
    gun.add(rocket);

    this.bazookaRocket = rocket;
    this.bazookaThruster = thruster;
    this.bazookaGun = gun;
    return group;
  }

  _buildBiohazardCoreModel() {
    const group = new THREE.Group();

    // Custom GLSL pulsing Fresnel toxic biohazard core
    const coreMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorA: { value: new THREE.Color(0x052e16) },
        uColorB: { value: new THREE.Color(0x4ade80) },
      },
      vertexShader: `
        uniform float uTime;
        varying vec3 vNormal;
        varying vec3 vViewPos;
        varying float vPulse;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          float w = sin(position.x * 5.0 + uTime * 2.6) * cos(position.y * 5.0 - uTime * 2.1) * 0.05;
          vPulse = w;
          vec3 displaced = position + normal * w;
          vec4 mv = modelViewMatrix * vec4(displaced, 1.0);
          vViewPos = -mv.xyz;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec3 vNormal;
        varying vec3 vViewPos;
        varying float vPulse;
        void main() {
          vec3 viewDir = normalize(vViewPos);
          float fresnel = pow(1.0 - max(dot(vNormal, viewDir), 0.0), 2.4);
          vec3 col = mix(uColorA, uColorB, clamp(fresnel * 1.4 + vPulse * 4.0 + 0.25, 0.0, 1.0));
          gl_FragColor = vec4(col * (1.2 + fresnel * 1.4), 1.0);
        }
      `,
    });
    this.bioCoreMat = coreMat;
    const coreSphere = new THREE.Mesh(new THREE.IcosahedronGeometry(0.92, 4), coreMat);
    group.add(coreSphere);

    const armorMat = new THREE.MeshStandardMaterial({ color: 0x1e2530, metalness: 0.9, roughness: 0.25 });
    const glowMat = new THREE.MeshStandardMaterial({
      color: 0x4ade80,
      emissive: 0x22c55e,
      emissiveIntensity: 2.3,
      roughness: 0.2,
    });

    this.bioRings = [];
    const ringSpecs = [
      { r: 1.45, t: 0.055, mat: armorMat, rx: 0.4, ry: 0.2 },
      { r: 1.62, t: 0.022, mat: glowMat, rx: -0.7, ry: 0.5 },
      { r: 1.92, t: 0.045, mat: armorMat, rx: 1.1, ry: -0.6 },
    ];
    ringSpecs.forEach((s) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(s.r, s.t, 16, 96), s.mat);
      ring.rotation.set(s.rx, s.ry, 0);
      group.add(ring);
      this.bioRings.push(ring);
    });

    // 3 biohazard outer petals
    const petals = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      const arc = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.06, 12, 36, Math.PI * 1.42), glowMat);
      arc.position.set(Math.cos(a) * 0.72, Math.sin(a) * 0.72, 0);
      arc.rotation.z = a + Math.PI * 0.29;
      petals.add(arc);
    }
    petals.position.z = 1.08;
    group.add(petals);
    this.bioPetals = petals;
    return group;
  }

  _buildJanusTeslaModel() {
    const group = new THREE.Group();

    const obsidianMat = new THREE.MeshStandardMaterial({ color: 0x171c24, metalness: 0.88, roughness: 0.26 });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xca8a04,
      emissiveIntensity: 1.35,
      metalness: 0.92,
      roughness: 0.18,
    });

    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.78, 0), goldMat);
    group.add(crystal);
    this.janusCrystal = crystal;

    const blades = new THREE.Group();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI * 2) / 6;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.55, 0.42), obsidianMat);
      fin.position.set(Math.cos(a) * 1.38, 0, Math.sin(a) * 1.38);
      fin.rotation.y = -a;
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.38, 0.06), goldMat);
      strip.position.set(-0.11, 0, 0);
      fin.add(strip);
      blades.add(fin);
    }
    group.add(blades);
    this.janusBlades = blades;

    // 4 dynamic jagged yellow-gold Tesla lightning bolts
    this.teslaBolts = [];
    const boltMat = new THREE.LineBasicMaterial({ color: 0xfef08a });
    for (let b = 0; b < 4; b++) {
      const pts = [];
      for (let s = 0; s <= 10; s++) pts.push(new THREE.Vector3());
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const line = new THREE.Line(geo, boltMat);
      group.add(line);
      this.teslaBolts.push(line);
    }
    return group;
  }

  _updateTeslaBolts() {
    this.teslaBolts.forEach((line, idx) => {
      const posAttr = line.geometry.attributes.position;
      const a0 = (idx * Math.PI) / 2 + Math.random() * 0.7;
      const a1 = a0 + 1.2 + Math.random() * 1.2;
      const r = 1.28;
      const p0 = new THREE.Vector3(Math.cos(a0) * r, (Math.random() - 0.5) * 1.1, Math.sin(a0) * r);
      const p1 = new THREE.Vector3(Math.cos(a1) * r, (Math.random() - 0.5) * 1.1, Math.sin(a1) * r);
      for (let s = 0; s <= 10; s++) {
        const t = s / 10;
        const p = new THREE.Vector3().lerpVectors(p0, p1, t);
        if (s > 0 && s < 10) {
          p.x += (Math.random() - 0.5) * 0.28;
          p.y += (Math.random() - 0.5) * 0.28;
          p.z += (Math.random() - 0.5) * 0.28;
        }
        posAttr.setXYZ(s, p.x, p.y, p.z);
      }
      posAttr.needsUpdate = true;
    });
  }

  _initComposer() {
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.52,
      0.38,
      0.72
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
  }

  setModel(index) {
    this.activeModel = Math.max(0, Math.min(this.models.length - 1, Number(index) || 0));
    this.models.forEach((m, i) => {
      if (i === this.activeModel) m.visible = true;
    });
  }

  bindDragElement(el) {
    if (!el) return;
    const start = (x, y) => {
      this.drag.active = true;
      this.drag.lastX = x;
      this.drag.lastY = y;
    };
    const move = (x, y) => {
      if (!this.drag.active) return;
      const dx = x - this.drag.lastX;
      const dy = y - this.drag.lastY;
      this.drag.lastX = x;
      this.drag.lastY = y;
      this.drag.targetRotY += dx * 0.0085;
      this.drag.targetRotX = Math.max(-0.65, Math.min(0.65, this.drag.targetRotX + dy * 0.0065));
    };
    const end = () => {
      this.drag.active = false;
    };

    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      start(e.clientX, e.clientY);
    });
    el.addEventListener('pointermove', (e) => move(e.clientX, e.clientY));
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  _bindEvents() {
    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      this.composer.setSize(w, h);
    });

    window.addEventListener('pointermove', (e) => {
      this.mouse.tx = (e.clientX / window.innerWidth) * 2 - 1;
      this.mouse.ty = -(e.clientY / window.innerHeight) * 2 + 1;
    });

    const onScroll = () => {
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      this.scrollProgress = Math.max(0, Math.min(1, window.scrollY / maxScroll));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;

    // Smooth mouse & drag damping
    this.mouse.x += (this.mouse.tx - this.mouse.x) * 0.05;
    this.mouse.y += (this.mouse.ty - this.mouse.y) * 0.05;
    this.drag.rotY += (this.drag.targetRotY - this.drag.rotY) * 0.09;
    this.drag.rotX += (this.drag.targetRotX - this.drag.rotX) * 0.09;

    // Scroll choreography:
    // 0.00 (Hero): model sits to the right so Vietnamese headline stays crisp on left
    // 0.16..0.32 (3D Showcase): model glides dead-center & closer for interactive 360 inspection
    // >0.35 (Content sections): shifts gracefully into atmospheric depth
    const isMobile = window.innerWidth < 960;
    const p = this.scrollProgress;
    let targetX = isMobile ? 0 : 1.75;
    let targetY = isMobile ? -0.3 : 0.05;
    let targetZ = isMobile ? 8.6 : 6.8;

    if (p > 0.07 && p < 0.34) {
      const k = Math.sin(((p - 0.07) / 0.27) * Math.PI);
      targetX = (isMobile ? 0 : 1.75) * (1 - k);
      targetY = 0.28 * k;
      targetZ = (isMobile ? 8.0 : 5.6) + (1 - k) * 1.0;
    } else if (p >= 0.34) {
      const k = Math.min(1, (p - 0.34) / 0.35);
      targetX = (isMobile ? 0 : 1.75) * (1 - k * 1.45);
      targetY = -0.25 * k;
      targetZ = 7.4 + k * 2.2;
    }

    this.stageRoot.position.x += (targetX - this.stageRoot.position.x) * 0.06;
    this.stageRoot.position.y += (targetY + Math.sin(t * 1.2) * 0.08 - this.stageRoot.position.y) * 0.06;
    this.camera.position.z += (targetZ - this.camera.position.z) * 0.06;
    this.camera.position.x += (this.mouse.x * 0.45 - this.camera.position.x) * 0.04;
    this.camera.position.y += (0.25 + this.mouse.y * 0.32 - this.camera.position.y) * 0.04;
    this.camera.lookAt(0, 0, 0);

    // Smooth scale morph between the 3 interactive models
    this.models.forEach((m, idx) => {
      const targetS = idx === this.activeModel ? 1.0 : 0.001;
      const cur = m.scale.x;
      const next = cur + (targetS - cur) * 0.1;
      m.scale.setScalar(next);
      if (idx !== this.activeModel && next < 0.015) m.visible = false;
      m.rotation.y = t * 0.26 + this.drag.rotY + this.mouse.x * 0.25;
      m.rotation.x = this.drag.rotX - this.mouse.y * 0.14;
    });

    // Model-specific live animations
    if (this.bazookaRocket && this.models[0].visible) {
      this.bazookaRocket.position.x = 2.75 + Math.sin(t * 3.4) * 0.16;
      this.bazookaRocket.rotation.x = t * 3.2;
      this.bazookaThruster.scale.set(1, 0.85 + Math.sin(t * 28) * 0.25, 1);
    }
    if (this.bioCoreMat && this.models[1].visible) {
      this.bioCoreMat.uniforms.uTime.value = t;
      this.bioRings[0].rotation.x += dt * 0.55;
      this.bioRings[1].rotation.y -= dt * 0.78;
      this.bioRings[2].rotation.z += dt * 0.42;
      this.bioPetals.rotation.z = -t * 0.45;
    }
    if (this.janusCrystal && this.models[2].visible) {
      this.janusCrystal.rotation.y = t * 1.4;
      this.janusCrystal.rotation.x = Math.sin(t * 1.8) * 0.35;
      this.janusBlades.rotation.y = -t * 0.55;
      this.lightningTimer += dt;
      if (this.lightningTimer >= 0.065) {
        this.lightningTimer = 0;
        this._updateTeslaBolts();
      }
    }

    // Accent lights color shift subtly by active model
    const rimTarget = this.activeModel === 2 ? 0xfacc15 : 0x4ade80;
    this.neonRim.color.lerp(new THREE.Color(rimTarget), 0.06);
    this.haloRing.material.color.lerp(new THREE.Color(rimTarget), 0.06);
    this.haloRing.rotation.z = t * 0.14;

    // Rising atmospheric bio-spores & embers
    const pArr = this.particles.geometry.attributes.position.array;
    for (let i = 0; i < this.particleSpeeds.length; i++) {
      pArr[i * 3 + 1] += this.particleSpeeds[i] * dt * 0.55;
      if (pArr[i * 3 + 1] > 8.0) pArr[i * 3 + 1] = -8.0;
    }
    this.particles.geometry.attributes.position.needsUpdate = true;
    this.particles.rotation.y = t * 0.025;

    this.composer.render();
  }
}
