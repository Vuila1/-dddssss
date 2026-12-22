import * as THREE from 'three';

/**
 * Subtle ambient WebGL particle + perspective grid backdrop.
 * Zero giant models clipping behind text panels!
 */
export class BgAtmosphere {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 100);
    this.camera.position.set(0, 1.4, 8.5);

    this.mouseX = 0;
    this.mouseY = 0;
    this.clock = new THREE.Clock();

    this._buildParticles();
    this._buildGrid();

    window.addEventListener('resize', () => this._onResize());
    window.addEventListener('pointermove', (e) => {
      this.mouseX = (e.clientX / window.innerWidth - 0.5) * 2;
      this.mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
    });

    this._animate();
  }

  _buildParticles() {
    const count = 420;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const cGreen = new THREE.Color('#4ade80');
    const cCyan = new THREE.Color('#38bdf8');
    const cEmber = new THREE.Color('#fb923c');

    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 26;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 16;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 18 - 4;

      const r = Math.random();
      const c = r < 0.62 ? cGreen : r < 0.85 ? cCyan : cEmber;
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

    const mat = new THREE.PointsMaterial({
      size: 0.055,
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.particles = new THREE.Points(geo, mat);
    this.scene.add(this.particles);
  }

  _buildGrid() {
    const grid = new THREE.GridHelper(32, 34, 0x16a34a, 0x0f1f30);
    grid.position.y = -3.8;
    grid.material.transparent = true;
    grid.material.opacity = 0.22;
    this.grid = grid;
    this.scene.add(grid);
  }

  _onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const t = this.clock.getElapsedTime();
    this.particles.rotation.y = t * 0.018;
    this.particles.position.y = Math.sin(t * 0.35) * 0.25;
    this.camera.position.x += (this.mouseX * 0.45 - this.camera.position.x) * 0.03;
    this.camera.position.y += (1.4 - this.mouseY * 0.25 - this.camera.position.y) * 0.03;
    this.camera.lookAt(0, 0, -2);
    this.renderer.render(this.scene, this.camera);
  }
}
