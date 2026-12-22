import * as THREE from 'three';
import { audioReactive } from './RealModelEngine.js';

/**
 * Full-Power Three.js Bio-Hazard Atmospheric Backdrop:
 * 1. Floating 3D T-Virus Energy Orbs (glowing neon-green wireframe icosahedra + plasma cores + orbiting rings!).
 * 2. 1,450+ Vibrant Glowing Green/Cyan/Ember Bio-Spore Bokeh Dots (larger, brighter, denser, audio-reactive).
 * 3. Animated GLSL Cyber-Wave Tactical Floor Grid with traveling neon radar scan rings.
 */
export class BgAtmosphere {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 120);
    this.camera.position.set(0, 1.8, 9.2);

    this.mouseX = 0;
    this.mouseY = 0;
    this.scrollNorm = 0;
    this.virusOrbs = [];
    this.clock = new THREE.Clock();

    this._buildVirusOrbs();
    this._buildBokehParticles();
    this._buildWaveGrid();

    window.addEventListener('resize', () => this._onResize());
    window.addEventListener('pointermove', (e) => {
      this.mouseX = (e.clientX / window.innerWidth - 0.5) * 2;
      this.mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
    });
    window.addEventListener(
      'scroll',
      () => {
        const maxS = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        this.scrollNorm = window.scrollY / maxS;
      },
      { passive: true }
    );

    this._animate();
  }

  _createBiohazardGeometry() {
    // Classic Zombie Plague Biohazard (☣) emblem: 3 sharp interlocking crescent lobes (1 top, 2 bottom) + central ring!
    const shapes = [];
    const angles = [Math.PI * 0.5, Math.PI * 0.5 + (Math.PI * 2) / 3, Math.PI * 0.5 + (Math.PI * 4) / 3];

    // Exact crescent-lobe helper: intersection of outer circle minus offset inner circle!
    const R1 = 0.54; // outer circle radius
    const D1 = 0.44; // outer center distance from origin
    const R2 = 0.41; // inner cutout radius
    const D2 = 0.59; // inner cutout center distance (shifted outward to open the sharp horns!)
    const dd = D2 - D1;
    // Law of cosines for intersection angle on outer circle (centered at D1) & inner circle (centered at D2)
    const cosA1 = Math.max(-1, Math.min(1, (R1 * R1 + dd * dd - R2 * R2) / (2 * R1 * dd)));
    const a1 = Math.acos(cosA1);
    const cosA2 = Math.max(-1, Math.min(1, (R2 * R2 + dd * dd - R1 * R1) / (2 * R2 * dd)));
    const a2 = Math.acos(cosA2);

    for (const ang of angles) {
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const ox = ca * D1;
      const oy = sa * D1;
      const ix = ca * D2;
      const iy = sa * D2;

      const s = new THREE.Shape();
      // Outer arc sweeping from (ang + a1) around the back to (ang + 2*PI - a1)
      const stepsOuter = 36;
      const start1 = ang + a1;
      const end1 = ang + Math.PI * 2 - a1;
      for (let k = 0; k <= stepsOuter; k++) {
        const th = start1 + ((end1 - start1) * k) / stepsOuter;
        const px = ox + Math.cos(th) * R1;
        const py = oy + Math.sin(th) * R1;
        if (k === 0) s.moveTo(px, py);
        else s.lineTo(px, py);
      }
      // Inner cutout arc returning from (ang + PI + a2) back to (ang + PI - a2)
      const stepsInner = 28;
      const start2 = ang + Math.PI + a2;
      const end2 = ang + Math.PI - a2;
      for (let k = 0; k <= stepsInner; k++) {
        const th = start2 + ((end2 - start2) * k) / stepsInner;
        s.lineTo(ix + Math.cos(th) * R2, iy + Math.sin(th) * R2);
      }
      s.closePath();
      shapes.push(s);
    }

    // Central connecting biohazard ring (3 curved segments between the lobes)
    const rRingOut = 0.34;
    const rRingIn = 0.23;
    const ringShape = new THREE.Shape();
    ringShape.absarc(0, 0, rRingOut, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, rRingIn, 0, Math.PI * 2, true);
    ringShape.holes.push(hole);
    shapes.push(ringShape);

    const extrude = new THREE.ExtrudeGeometry(shapes, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.025,
      bevelSegments: 2,
      curveSegments: 20,
    });
    extrude.center();
    return extrude;
  }

  _buildVirusOrbs() {
    // 7 floating 3D Zombie Plague Biohazard (☣) emblems drifting & spinning across 3D parallax depth!
    const specs = [
      { pos: [-7.0, 3.0, -6.5], scale: 1.15, col: 0x4ade80, edgeCol: 0x86efac, speed: 0.36 },
      { pos: [7.6, -1.7, -5.8], scale: 1.05, col: 0x22c55e, edgeCol: 0x4ade80, speed: 0.44 },
      { pos: [-8.6, -2.6, -9.2], scale: 1.45, col: 0x16a34a, edgeCol: 0x4ade80, speed: 0.28 },
      { pos: [6.2, 4.1, -10.2], scale: 1.32, col: 0x4ade80, edgeCol: 0x38bdf8, speed: 0.32 },
      { pos: [-2.6, 4.7, -12.8], scale: 1.50, col: 0x22c55e, edgeCol: 0x86efac, speed: 0.24 },
      { pos: [2.2, -3.2, -11.2], scale: 0.95, col: 0x4ade80, edgeCol: 0xfb923c, speed: 0.48 },
      { pos: [9.4, 1.5, -13.8], scale: 1.68, col: 0x22c55e, edgeCol: 0x4ade80, speed: 0.22 },
    ];

    const bioGeo = this._createBiohazardGeometry();
    const edgeGeo = new THREE.EdgesGeometry(bioGeo, 26);
    const coreRingGeo = new THREE.RingGeometry(0.14, 0.21, 24);
    const haloRingGeo = new THREE.TorusGeometry(1.18, 0.016, 8, 48);

    specs.forEach((sp, idx) => {
      const grp = new THREE.Group();
      grp.position.set(sp.pos[0], sp.pos[1], sp.pos[2]);
      grp.scale.setScalar(sp.scale);

      // Glowing translucent emerald 3D Biohazard body
      const body = new THREE.Mesh(
        bioGeo,
        new THREE.MeshBasicMaterial({
          color: sp.col,
          transparent: true,
          opacity: 0.24,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      grp.add(body);

      // Razor-sharp neon outline edges tracing the ☣ silhouette!
      const edges = new THREE.LineSegments(
        edgeGeo,
        new THREE.LineBasicMaterial({
          color: sp.edgeCol,
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      grp.add(edges);

      // Subtle crimson-amber infected center accent (matches the red core in classic ZP Biohazard!)
      const core = new THREE.Mesh(
        coreRingGeo,
        new THREE.MeshBasicMaterial({
          color: 0xdc2626,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      grp.add(core);

      // Thin outer containment halo ring
      const ringA = new THREE.Mesh(
        haloRingGeo,
        new THREE.MeshBasicMaterial({
          color: sp.edgeCol,
          transparent: true,
          opacity: 0.22,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      grp.add(ringA);

      const ringB = new THREE.Mesh(
        haloRingGeo,
        new THREE.MeshBasicMaterial({
          color: sp.col,
          transparent: true,
          opacity: 0.14,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      ringB.scale.setScalar(1.14);
      ringB.rotation.set(Math.PI * 0.42, 0.35, idx * 0.4);
      grp.add(ringB);

      this.scene.add(grp);
      this.virusOrbs.push({
        grp,
        core,
        ringA,
        ringB,
        basePos: new THREE.Vector3(...sp.pos),
        baseScale: sp.scale,
        speed: sp.speed,
        phase: idx * 1.37,
      });
    });
  }

  _buildBokehParticles() {
    // Rich, dense, glowing neon-green bio-spore dots & floating embers!
    const count = 1450;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);

    const cGreenBright = new THREE.Color('#4ade80');
    const cGreenVivid = new THREE.Color('#22c55e');
    const cMint = new THREE.Color('#86efac');
    const cCyan = new THREE.Color('#38bdf8');
    const cEmber = new THREE.Color('#fb923c');

    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 34;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 20;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 22 - 4;

      const r = Math.random();
      const c =
        r < 0.44 ? cGreenBright :
        r < 0.72 ? cGreenVivid :
        r < 0.85 ? cMint :
        r < 0.94 ? cCyan : cEmber;
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
      // Mix of crisp bright spores and larger glowing green bokeh orbs
      sizes[i] = Math.random() < 0.16 ? (52.0 + Math.random() * 54.0) : (22.0 + Math.random() * 34.0);
      phases[i] = Math.random() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    this.particleMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.75) },
        uBass: { value: 0 },
      },
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aPhase;
        uniform float uTime;
        uniform float uPixelRatio;
        uniform float uBass;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          vec3 p = position;
          p.y += sin(uTime * 0.52 + aPhase + p.x * 0.22) * 0.55;
          p.x += cos(uTime * 0.36 + aPhase * 1.3) * 0.38;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float twinkle = 0.62 + 0.38 * sin(uTime * 2.1 + aPhase * 2.7);
          float pulse = 1.0 + uBass * 0.72;
          gl_PointSize = clamp((aSize * pulse * uPixelRatio) / max(-mv.z, 1.4), 2.5, 32.0);
          vColor = aColor;
          vAlpha = twinkle * smoothstep(-28.0, -3.5, mv.z) * (0.72 + uBass * 0.38);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          if (d > 0.5) discard;
          float core = smoothstep(0.5, 0.05, d);
          float hot = pow(max(0.0, 1.0 - d * 2.1), 2.6);
          gl_FragColor = vec4(vColor * (1.2 + hot * 0.9), core * vAlpha);
        }
      `,
    });

    this.particles = new THREE.Points(geo, this.particleMat);
    this.scene.add(this.particles);
  }

  _buildWaveGrid() {
    const geo = new THREE.PlaneGeometry(48, 48, 72, 72);
    geo.rotateX(-Math.PI / 2);

    this.gridMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uBass: { value: 0 },
        uColorA: { value: new THREE.Color('#4ade80') },
        uColorB: { value: new THREE.Color('#22c55e') },
      },
      vertexShader: `
        uniform float uTime;
        uniform float uBass;
        varying vec3 vWorld;
        varying float vWave;
        void main() {
          vec3 p = position;
          float dist = length(p.xz);
          float wave = sin(p.x * 0.32 + uTime * 0.75) * cos(p.z * 0.32 - uTime * 0.55) * (0.30 + uBass * 0.45);
          wave += sin(dist * 0.55 - uTime * 1.5) * (0.16 + uBass * 0.28);
          p.y += wave;
          vWave = wave;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBass;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec3 vWorld;
        varying float vWave;

        void main() {
          vec2 g = abs(fract(vWorld.xz * 0.75 - 0.5) - 0.5) / fwidth(vWorld.xz * 0.75);
          float line = 1.0 - min(min(g.x, g.y), 1.0);
          float dist = length(vWorld.xz);
          float fade = smoothstep(24.0, 3.2, dist);

          float ringPos = mod(uTime * 4.5, 24.0);
          float scan = exp(-pow(dist - ringPos, 2.0) * 0.32) * (0.85 + uBass * 1.1);

          vec3 col = mix(uColorB, uColorA, clamp(0.5 + vWave * 0.9, 0.0, 1.0));
          float alpha = line * fade * (0.24 + scan * 0.55 + uBass * 0.16);
          if (alpha < 0.006) discard;
          gl_FragColor = vec4(col * (1.1 + scan * 0.9), alpha);
        }
      `,
    });

    this.gridMesh = new THREE.Mesh(geo, this.gridMat);
    this.gridMesh.position.set(0, -3.9, -4);
    this.scene.add(this.gridMesh);
  }

  _onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.particleMat.uniforms.uPixelRatio.value = Math.min(window.devicePixelRatio || 1, 1.75);
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const t = this.clock.getElapsedTime();
    const bass = audioReactive.bass;

    this.particleMat.uniforms.uTime.value = t;
    this.particleMat.uniforms.uBass.value = bass;
    this.gridMat.uniforms.uTime.value = t;
    this.gridMat.uniforms.uBass.value = bass;

    // Animate 3D T-Virus orbs drifting + spinning + pulsing to the BGM beat!
    for (const orb of this.virusOrbs) {
      orb.grp.rotation.y = t * orb.speed + orb.phase;
      orb.grp.rotation.x = Math.sin(t * orb.speed * 0.7 + orb.phase) * 0.35;
      orb.grp.position.y = orb.basePos.y + Math.sin(t * 0.65 + orb.phase) * 0.45 + (this.scrollNorm - 0.3) * 1.6;
      orb.grp.position.x = orb.basePos.x + Math.cos(t * 0.42 + orb.phase) * 0.25;
      const sc = orb.baseScale * (1.0 + Math.sin(t * 1.8 + orb.phase) * 0.04 + bass * 0.18);
      orb.grp.scale.setScalar(sc);
      orb.ringA.rotation.z = t * (orb.speed * 1.6);
      orb.ringB.rotation.x = -t * (orb.speed * 1.2);
    }

    this.particles.rotation.y = t * 0.018 + this.scrollNorm * 0.35;
    this.camera.position.x += (this.mouseX * 0.75 - this.camera.position.x) * 0.035;
    this.camera.position.y += (1.8 - this.mouseY * 0.38 - this.scrollNorm * 0.55 - this.camera.position.y) * 0.035;
    this.camera.lookAt(0, -0.25, -3);
    this.renderer.render(this.scene, this.camera);
  }
}
