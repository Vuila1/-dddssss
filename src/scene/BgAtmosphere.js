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

  _buildVirusOrbs() {
    // 7 floating 3D T-Virus / Bio-Hazard Energy Orbs placed across depth & screen flanks!
    const specs = [
      { pos: [-7.2, 3.1, -6.5], scale: 1.05, col: 0x4ade80, ringCol: 0x22c55e, speed: 0.42 },
      { pos: [7.8, -1.6, -5.8], scale: 0.92, col: 0x22c55e, ringCol: 0x38bdf8, speed: 0.54 },
      { pos: [-8.8, -2.5, -9.0], scale: 1.35, col: 0x10b981, ringCol: 0x4ade80, speed: 0.34 },
      { pos: [6.4, 4.2, -10.5], scale: 1.25, col: 0x38bdf8, ringCol: 0x4ade80, speed: 0.38 },
      { pos: [-2.8, 4.8, -13.0], scale: 1.45, col: 0x4ade80, ringCol: 0x86efac, speed: 0.28 },
      { pos: [2.4, -3.1, -11.5], scale: 0.85, col: 0x4ade80, ringCol: 0xfb923c, speed: 0.62 },
      { pos: [9.6, 1.4, -14.0], scale: 1.65, col: 0x22c55e, ringCol: 0x38bdf8, speed: 0.24 },
    ];

    const icoOuter = new THREE.IcosahedronGeometry(0.95, 1);
    const icoCore = new THREE.IcosahedronGeometry(0.46, 2);
    const spikeGeo = new THREE.OctahedronGeometry(0.11, 0);
    const ringGeo = new THREE.TorusGeometry(1.28, 0.018, 10, 48);

    // Precompute 12 icosahedron vertex directions for T-Virus protein spikes
    const spikeDirs = [];
    const phi = (1 + Math.sqrt(5)) / 2;
    for (const [x, y, z] of [
      [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
      [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
      [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1],
    ]) {
      spikeDirs.push(new THREE.Vector3(x, y, z).normalize());
    }

    specs.forEach((sp, idx) => {
      const grp = new THREE.Group();
      grp.position.set(sp.pos[0], sp.pos[1], sp.pos[2]);
      grp.scale.setScalar(sp.scale);

      // Glowing wireframe capsid shell
      const shell = new THREE.Mesh(
        icoOuter,
        new THREE.MeshBasicMaterial({
          color: sp.col,
          wireframe: true,
          transparent: true,
          opacity: 0.34,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      grp.add(shell);

      // Pulsing translucent T-Virus plasma core
      const core = new THREE.Mesh(
        icoCore,
        new THREE.MeshBasicMaterial({
          color: sp.col,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      grp.add(core);

      // Virus protein spikes sticking out along capsid vertices
      const spikeMat = new THREE.MeshBasicMaterial({
        color: 0x86efac,
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      for (const dir of spikeDirs) {
        const sk = new THREE.Mesh(spikeGeo, spikeMat);
        sk.position.copy(dir).multiplyScalar(1.06);
        sk.lookAt(dir.clone().multiplyScalar(2.0));
        grp.add(sk);
      }

      // Dual tilted orbital containment rings
      const ringA = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: sp.ringCol,
          transparent: true,
          opacity: 0.32,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      ringA.rotation.set(Math.PI * 0.35, idx * 0.7, 0);
      grp.add(ringA);

      const ringB = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: sp.col,
          transparent: true,
          opacity: 0.22,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      ringB.scale.setScalar(1.16);
      ringB.rotation.set(-Math.PI * 0.42, 0.5, idx * 0.5);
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
