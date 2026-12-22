import * as THREE from 'three';
import { audioReactive } from './RealModelEngine.js';

/**
 * Custom GLSL WebGL2 Atmospheric Backdrop:
 * 1. Soft Circular Bokeh Bio-Spore & Ember Particle Nebula (depth-attenuated, audio-reactive).
 * 2. Animated Cyber-Wave Tactical Grid Floor with rolling neon scan pulses & horizon fog fade.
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
    this.clock = new THREE.Clock();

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

  _buildBokehParticles() {
    const count = 560;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);

    const cGreen = new THREE.Color('#4ade80');
    const cCyan = new THREE.Color('#38bdf8');
    const cEmber = new THREE.Color('#fb923c');

    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 30;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 18;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 20 - 5;

      const r = Math.random();
      const c = r < 0.62 ? cGreen : r < 0.86 ? cCyan : cEmber;
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
      sizes[i] = 16.0 + Math.random() * 34.0;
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
          p.y += sin(uTime * 0.45 + aPhase + p.x * 0.25) * 0.45;
          p.x += cos(uTime * 0.32 + aPhase * 1.3) * 0.28;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float twinkle = 0.65 + 0.35 * sin(uTime * 1.8 + aPhase * 2.7);
          float pulse = 1.0 + uBass * 0.55;
          gl_PointSize = clamp((aSize * pulse * uPixelRatio) / max(-mv.z, 1.5), 2.0, 22.0);
          vColor = aColor;
          vAlpha = twinkle * smoothstep(-26.0, -4.0, mv.z) * (0.48 + uBass * 0.32);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          if (d > 0.5) discard;
          float core = smoothstep(0.5, 0.04, d);
          float halo = pow(1.0 - d * 2.0, 2.2);
          gl_FragColor = vec4(vColor * (1.1 + halo * 0.5), core * vAlpha);
        }
      `,
    });

    this.particles = new THREE.Points(geo, this.particleMat);
    this.scene.add(this.particles);
  }

  _buildWaveGrid() {
    const geo = new THREE.PlaneGeometry(46, 46, 72, 72);
    geo.rotateX(-Math.PI / 2);

    this.gridMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uBass: { value: 0 },
        uColorA: { value: new THREE.Color('#22c55e') },
        uColorB: { value: new THREE.Color('#38bdf8') },
      },
      vertexShader: `
        uniform float uTime;
        uniform float uBass;
        varying vec3 vWorld;
        varying float vWave;
        void main() {
          vec3 p = position;
          float dist = length(p.xz);
          float wave = sin(p.x * 0.32 + uTime * 0.7) * cos(p.z * 0.32 - uTime * 0.55) * (0.28 + uBass * 0.42);
          wave += sin(dist * 0.55 - uTime * 1.45) * (0.14 + uBass * 0.25);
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
          float fade = smoothstep(23.0, 3.5, dist);

          // Traveling radar scan pulse ring across the tactical grid
          float ringPos = mod(uTime * 4.2, 24.0);
          float scan = exp(-pow(dist - ringPos, 2.0) * 0.35) * (0.65 + uBass * 0.85);

          vec3 col = mix(uColorB, uColorA, clamp(0.5 + vWave * 0.9, 0.0, 1.0));
          float alpha = line * fade * (0.18 + scan * 0.45 + uBass * 0.14);
          if (alpha < 0.006) discard;
          gl_FragColor = vec4(col * (1.0 + scan * 0.8), alpha);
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

    this.particles.rotation.y = t * 0.015 + this.scrollNorm * 0.35;
    this.camera.position.x += (this.mouseX * 0.65 - this.camera.position.x) * 0.035;
    this.camera.position.y += (1.8 - this.mouseY * 0.35 - this.scrollNorm * 0.55 - this.camera.position.y) * 0.035;
    this.camera.lookAt(0, -0.3, -3);
    this.renderer.render(this.scene, this.camera);
  }
}
