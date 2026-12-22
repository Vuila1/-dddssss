import './style.css';
import { BgAtmosphere } from './scene/BgAtmosphere.js';
import { HeroBazookaRocketGlide, BoundedModelViewer, CardModelShelf, audioReactive } from './scene/RealModelEngine.js';
import { DualMapCompare3D } from './scene/DualMapCompare3D.js';
import { WEAPONS, ZOMBIES } from './data/serverContent.js';

const $ = (id) => document.getElementById(id);

const ACCENT_HEX = {
  green: 0x4ade80,
  ember: 0xfb923c,
  gold: 0xfacc15,
  cyan: 0x38bdf8,
  purple: 0xc084fc,
};

function fmtUptime(sec) {
  sec = Math.max(0, Math.floor(Number(sec) || 0));
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (d > 0) return `${d}d ${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function fmtMMSS(sec) {
  if (sec === null || sec === undefined || Number.isNaN(Number(sec))) return '—';
  sec = Math.max(0, Math.floor(Number(sec)));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// 0. Background Music + Web Audio API Analyser feeding Three.js Audio-Reactive Shaders!
function initBgmAudio() {
  const audio = $('bgmAudio');
  const btn = $('bgmToggleBtn');
  const label = $('bgmLabel');
  if (!audio || !btn) return;

  audio.volume = 0.38;
  let userMuted = localStorage.getItem('nct_bgm_muted') === '1';
  let audioCtx = null;
  let analyser = null;
  let freqData = null;

  function ensureAnalyser() {
    if (analyser) {
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
      const src = audioCtx.createMediaElementSource(audio);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.82;
      src.connect(analyser);
      analyser.connect(audioCtx.destination);
      freqData = new Uint8Array(analyser.frequencyBinCount);
    } catch {
      // Fallback: plain HTMLAudio playback still works smoothly!
    }
  }

  function syncUi() {
    const playing = !audio.paused && !audio.muted;
    btn.classList.toggle('playing', playing);
    btn.classList.toggle('waiting', !playing && !userMuted);
    if (label) {
      label.textContent = playing ? 'Nhạc nền' : userMuted ? 'Đã tắt' : 'Bật nhạc';
    }
  }

  async function startPlayback() {
    ensureAnalyser();
    try {
      await audio.play();
      syncUi();
      return true;
    } catch {
      syncUi();
      return false;
    }
  }

  // Pump live bass/energy into Three.js scenes smoothly
  function tickAudioReactive() {
    requestAnimationFrame(tickAudioReactive);
    if (analyser && freqData && !audio.paused) {
      analyser.getByteFrequencyData(freqData);
      let bassSum = 0;
      for (let i = 0; i < 8; i++) bassSum += freqData[i];
      let totalSum = 0;
      for (let i = 0; i < 32; i++) totalSum += freqData[i];
      const targetBass = (bassSum / (8 * 255));
      const targetEnergy = (totalSum / (32 * 255));
      audioReactive.bass += (targetBass - audioReactive.bass) * 0.18;
      audioReactive.energy += (targetEnergy - audioReactive.energy) * 0.14;
    } else {
      audioReactive.bass *= 0.92;
      audioReactive.energy *= 0.92;
    }
  }
  tickAudioReactive();

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!audio.paused) {
      audio.pause();
      userMuted = true;
      localStorage.setItem('nct_bgm_muted', '1');
      syncUi();
    } else {
      userMuted = false;
      localStorage.setItem('nct_bgm_muted', '0');
      startPlayback();
    }
  });

  // When the Biohazard Click-to-Enter Gate is present, wait for the user's enter click to launch BGM cleanly!
  if (!$('entryGate') && !userMuted) {
    startPlayback();
  } else {
    syncUi();
  }
  return {
    unlockAndPlay() {
      userMuted = false;
      localStorage.setItem('nct_bgm_muted', '0');
      return startPlayback();
    },
  };
}

const bgmCtrl = initBgmAudio();

// 1. Custom GLSL Audio-Reactive Atmospheric Backdrop
new BgAtmosphere($('bg-canvas'));

// 2. Shared Scissor-Rendered 3D Card Shelf (Full CS2 PBR ORM + MeshPhysicalMaterial)
const cardShelf = new CardModelShelf();

// 3. Full 360° Armory Inspector Modal (with Real Three.js UnrealBloomPass!)
let modalViewer = null;
const modal = $('inspectorModal');

function openInspector({ title, tag, desc, modelUrl, kind, accent, yawOffset = 0 }) {
  const accentHex = ACCENT_HEX[accent] || 0x4ade80;
  $('modalTitle').textContent = title;
  $('modalTag').textContent = tag;
  $('modalDesc').textContent = desc;
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';

  if (!modalViewer) {
    modalViewer = new BoundedModelViewer($('modalViewport'), {
      autoRotate: true,
      allowZoom: true,
      accent: accentHex,
      pad: 1.32,
    });
  }
  setTimeout(() => modalViewer.resize(), 30);
  modalViewer.loadModel(modelUrl, {
    kind,
    yawOffset,
    accent: accentHex,
    onLoading: (busy) => {
      const el = $('modalLoader');
      if (el) el.style.display = busy ? 'flex' : 'none';
    },
  });
}

function closeInspector() {
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
}
$('modalClose').addEventListener('click', closeInspector);
$('inspectorBackdrop').addEventListener('click', closeInspector);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modal.classList.contains('open')) closeInspector();
});

// 4. Render All Weapons Grid (Bazooka card #1 receives the gliding Hero Bazooka!)
const weaponGrid = $('weaponGrid');
weaponGrid.innerHTML = WEAPONS.map(
  (w) => `
  <article class="item-card glass" data-wid="${w.id}">
    <div class="card-3d-viewport" ${w.id === 'bazooka' ? 'id="bazookaCardViewport"' : ''} data-model-url="${w.modelUrl}" data-kind="weapon" data-accent="${w.accent}" data-yaw="${w.yawOffset || 0}">
      <span class="model-loading">Đang tải 3D...</span>
    </div>
    <div class="card-body">
      <div class="card-head-row">
        <span class="item-tag acc-${w.accent}">${w.tag}</span>
        <button type="button" class="inspect-pill" aria-label="Xoay 360° ${w.name}">↻ 360°</button>
      </div>
      <h3>${w.name}</h3>
      <p>${w.desc}</p>
    </div>
  </article>`
).join('');

weaponGrid.querySelectorAll('.card-3d-viewport').forEach((vp) => {
  if (vp.id === 'bazookaCardViewport') return;
  cardShelf.register(vp, {
    url: vp.dataset.modelUrl,
    kind: 'weapon',
    accent: ACCENT_HEX[vp.dataset.accent] || 0x4ade80,
    yawOffset: Number(vp.dataset.yaw) || 0,
  });
});

weaponGrid.addEventListener('click', (e) => {
  const card = e.target.closest('.item-card');
  if (!card) return;
  const w = WEAPONS.find((item) => item.id === card.dataset.wid);
  if (w) {
    openInspector({
      title: w.name,
      tag: `${w.tag} • MODEL 3D`,
      desc: w.desc,
      modelUrl: w.modelUrl,
      kind: 'weapon',
      accent: w.accent,
      yawOffset: w.yawOffset || 0,
    });
  }
});

// 5. Hero Big Rocket-Firing Bazooka -> Starts live over Biohazard Entry Gate -> Glides into Hero -> Docks in Card #1!
let bazookaLoaded = false;
const heroBazooka = new HeroBazookaRocketGlide(
  $('heroModelAnchor'),
  () => $('bazookaCardViewport'),
  {
    gateAnchorEl: $('entryEmblemStage'),
    onLoaded: () => {
      bazookaLoaded = true;
    },
  }
);

// 5b. Loading & Click-to-Enter Gate (Biohazard ☣ + Live 3D Bazooka + Instant BGM Unlock!)
(function initEntryGate() {
  const gate = $('entryGate');
  const fill = $('entryProgressFill');
  const pctEl = $('entryPercent');
  const statusEl = $('entryStatusText');
  const enterBtn = $('entryEnterBtn');
  if (!gate) {
    document.body.classList.remove('gate-locked');
    heroBazooka.releaseGate();
    return;
  }

  let progress = 0;
  let gateReady = false;
  let entered = false;

  const tickLoad = () => {
    if (entered) return;
    const cap = bazookaLoaded ? 100 : 88;
    const step = bazookaLoaded ? 7.5 : 3.2;
    progress = Math.min(cap, progress + step);
    if (fill) fill.style.width = `${Math.round(progress)}%`;
    if (pctEl) pctEl.textContent = `${Math.round(progress)}%`;

    if (progress >= 100 && bazookaLoaded) {
      gateReady = true;
      gate.classList.add('ready');
      if (enterBtn) enterBtn.disabled = false;
      if (statusEl) statusEl.textContent = 'HỆ THỐNG 3D SẴN SÀNG';
      return;
    }
    requestAnimationFrame(tickLoad);
  };
  requestAnimationFrame(tickLoad);

  function enterSite() {
    if (!gateReady || entered) return;
    entered = true;
    // Start BGM cleanly inside the user click gesture (100% bypasses browser autoplay blocks!)
    if (bgmCtrl && bgmCtrl.unlockAndPlay) {
      bgmCtrl.unlockAndPlay();
    }
    heroBazooka.releaseGate();
    document.body.classList.remove('gate-locked');
    gate.classList.add('dismissed');
    setTimeout(() => gate.remove(), 700);
  }

  gate.addEventListener('click', enterSite);
  if (enterBtn) enterBtn.addEventListener('click', (e) => { e.stopPropagation(); enterSite(); });
  window.addEventListener('keydown', (e) => {
    if (!entered && gateReady && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      enterSite();
    }
  });
})();

// 6. Render Zombie Classes Grid
const zombieGrid = $('zombieGrid');
zombieGrid.innerHTML = ZOMBIES.map(
  (z) => `
  <article class="item-card zombie-card glass" data-zid="${z.id}">
    <div class="card-3d-viewport zombie-viewport" data-model-url="${z.modelUrl}" data-kind="zombie" data-accent="${z.accent}" data-yaw="${z.yawOffset || 0}">
      <span class="model-loading">Đang tải 3D...</span>
    </div>
    <div class="card-body">
      <div class="card-head-row">
        <span class="item-tag acc-${z.accent}">${z.role}</span>
        <button type="button" class="inspect-pill" aria-label="Xoay 360° ${z.name}">↻ 360°</button>
      </div>
      <h3>${z.name}</h3>
      <p>${z.desc}</p>
    </div>
  </article>`
).join('');

zombieGrid.querySelectorAll('.card-3d-viewport').forEach((vp) => {
  cardShelf.register(vp, {
    url: vp.dataset.modelUrl,
    kind: 'zombie',
    accent: ACCENT_HEX[vp.dataset.accent] || 0x4ade80,
    yawOffset: Number(vp.dataset.yaw) || 0,
  });
});

zombieGrid.addEventListener('click', (e) => {
  const card = e.target.closest('.item-card');
  if (!card) return;
  const z = ZOMBIES.find((item) => item.id === card.dataset.zid);
  if (z) {
    openInspector({
      title: z.name,
      tag: `${z.role} • MODEL 3D`,
      desc: z.desc,
      modelUrl: z.modelUrl,
      kind: 'zombie',
      accent: z.accent,
      yawOffset: z.yawOffset || 0,
    });
  }
});

// 7. Full-Bleed 100vw x 100vh Synchronized 360° Dual-Map 3D Cutaway + CS 1.6 vs CS2 Cast!
new DualMapCompare3D($('map3dStage'), {
  dividerEl: $('map3dDivider'),
  handleEl: $('map3dHandle'),
  loaderEl: $('map3dLoader'),
  btnReset: $('map3dReset'),
  btnAutoRot: $('map3dAutoRot'),
});

// 8. Live Safe Public Telemetry Poll
async function pollLiveStatus() {
  const endpoints = [
    'https://api.nct2.online/api/v1/public-status',
    '/api/v1/public-status',
    'https://nct2.online/api/v1/public-status',
  ];
  let data = null;
  for (const url of endpoints) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) {
        data = await res.json();
        break;
      }
    } catch {
      // try fallback
    }
  }

  if (!data || !data.ok) {
    $('navLiveDot').classList.add('off');
    $('navLiveText').textContent = 'DEV BUILD';
    $('srvHeadline').textContent = 'NCT ZMP Mod CS2 — Đang Phát Triển';
    $('srvSub').textContent = 'Vào Discord để cập nhật tiến độ & lịch mở server chính thức';
    return;
  }

  const online = Boolean(data.online);
  $('navLiveDot').classList.toggle('off', !online);
  $('srvDot').classList.toggle('off', !online);
  $('navLiveText').textContent = online
    ? `ONLINE • ${data.humans}/${data.max_players} • ${data.map}`
    : 'BẢO TRÌ / DEV';

  $('heroPlayers').textContent = `${data.humans} / ${data.max_players}`;
  $('srvBadge').textContent = online ? 'ONLINE' : 'BẢO TRÌ';
  $('srvHeadline').textContent = online
    ? 'NCT ZMP Mod CS2 — Đang Chạy Trực Tiếp'
    : 'NCT ZMP Mod CS2 — Đang Bảo Trì / Cập Nhật';
  $('srvSub').textContent = data.patch_version
    ? `Counter-Strike 2 Build v${data.patch_version} • 32 Slot`
    : '32 Slot • 100% Steam Workshop';

  $('stMap').textContent = online ? `${data.map_label || data.map}` : '—';
  $('stPlayers').textContent = `${data.humans} / ${data.max_players}`;
  $('stTimeLeft').textContent = online ? fmtMMSS(data.time_left_sec) : '—';
  $('stUptime').textContent = online && data.cs2_uptime_sec > 0 ? fmtUptime(data.cs2_uptime_sec) : 'Offline';
}

pollLiveStatus();
setInterval(pollLiveStatus, 15000);
