import './style.css';
import { NctScene3D } from './scene/NctScene3D.js';
import { MODEL_SHOWCASE, WEAPONS, ZOMBIES } from './data/serverContent.js';

const $ = (id) => document.getElementById(id);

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

// 1. Initialize Three.js 3D Engine
const canvas = $('bg-canvas');
const scene3d = new NctScene3D(canvas);
scene3d.bindDragElement($('dragZone'));

// 2. Model Switcher Logic
function selectModel(idx) {
  const item = MODEL_SHOWCASE[idx] || MODEL_SHOWCASE[0];
  scene3d.setModel(item.id);
  $('activeModelLabel').textContent = item.label;
  $('scBadge').textContent = item.badge;
  $('scTitle').textContent = item.title;
  $('scDesc').textContent = item.desc;
  $('scSpecs').innerHTML = item.specs
    .map(
      (s) => `
      <div class="spec-item">
        <span class="spec-k">${s.k}</span>
        <span class="spec-v">${s.v}</span>
      </div>`
    )
    .join('');

  document.querySelectorAll('.model-tab').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.model) === item.id);
  });
}

document.querySelectorAll('.model-tab').forEach((btn) => {
  btn.addEventListener('click', () => selectModel(Number(btn.dataset.model)));
});
selectModel(0);

// 3. Render Filterable Weapons Grid
function renderWeapons(category = 'all') {
  const list = category === 'all' ? WEAPONS : WEAPONS.filter((w) => w.cat === category);
  $('weaponGrid').innerHTML = list
    .map(
      (w) => `
      <article class="item-card glass">
        <div>
          <span class="item-tag acc-${w.accent}">${w.tag}</span>
          <h3>${w.name}</h3>
          <p>${w.desc}</p>
        </div>
        <div class="chips">
          ${w.stats.map((s) => `<span class="chip">${s}</span>`).join('')}
        </div>
      </article>`
    )
    .join('');
}

$('weaponFilters').addEventListener('click', (e) => {
  const btn = e.target.closest('.filter-btn');
  if (!btn) return;
  document.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  renderWeapons(btn.dataset.cat);
});
renderWeapons('all');

// 4. Render Zombie Classes Grid
$('zombieGrid').innerHTML = ZOMBIES.map(
  (z) => `
  <article class="item-card glass">
    <div>
      <span class="item-tag acc-${z.accent}">${z.role}</span>
      <h3>${z.name}</h3>
      <p>${z.desc}</p>
    </div>
    <div class="chips">
      <span class="chip">⚡ ${z.skill}</span>
    </div>
  </article>`
).join('');

// 5. Live Safe Public Telemetry Poll (zero origin IP / zero secrets)
async function pollLiveStatus() {
  const endpoints = ['/api/v1/public-status', 'https://nct2.online/api/v1/public-status'];
  let data = null;
  for (const url of endpoints) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) {
        data = await res.json();
        break;
      }
    } catch {
      // fallback to next endpoint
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
    ? `Counter-Strike 2 Build v${data.patch_version} • 32 Slot 64-Tick`
    : '32 Slot 64-Tick • 100% Steam Workshop';

  $('stMap').textContent = online ? `${data.map_label || data.map}` : '—';
  $('stPlayers').textContent = `${data.humans} / ${data.max_players}`;
  $('stTimeLeft').textContent = online ? fmtMMSS(data.time_left_sec) : '—';
  $('stUptime').textContent = online && data.cs2_uptime_sec > 0 ? fmtUptime(data.cs2_uptime_sec) : 'Offline';
}

pollLiveStatus();
setInterval(pollLiveStatus, 15000);
