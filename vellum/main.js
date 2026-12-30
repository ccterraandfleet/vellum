import { newWorld, digest, applyDeltas } from './world.js';
import { loadAssets } from './assets.js';
import { createStage } from './stage.js';
import { createPerformer } from './performer.js';
import { askDirector } from './api.js';

const canvas = document.getElementById('view');
const el = (id) => document.getElementById(id);
const input = el('act');
const goBtn = el('go');

let stage = null;
let performer = null;
const world = newWorld();
let mode = 'op';
let busy = false;

function setBoot(text, done = false) {
  const b = el('boot');
  if (!b) return;
  if (done) { b.style.opacity = '0'; b.style.pointerEvents = 'none'; return; }
  const s = b.querySelector('.msg');
  if (s) s.textContent = text;
}

function paintPanel() {
  el('wname').textContent = world.name;
  el('wcond').textContent = world.condition;
  el('wfort').textContent = `${world.fortification} / 5`;
  el('wbar').style.width = `${(world.fortification / 5) * 100}%`;

  const pc = world.entities.find((e) => e.id === 'pc');
  const counts = {};
  for (const h of pc.holds) counts[h] = (counts[h] || 0) + 1;
  const comps = pc.companions || [];
  const g = el('gear');
  g.innerHTML = '';
  const keys = Object.keys(counts);
  for (const k of keys) {
    const s = document.createElement('span');
    s.className = 'tag';
    s.textContent = counts[k] > 1 ? `${k} ×${counts[k]}` : k;
    g.appendChild(s);
  }
  if (comps.length) {
    const s = document.createElement('span');
    s.className = 'tag c';
    s.textContent = `${comps.length} companion${comps.length > 1 ? 's' : ''}`;
    g.appendChild(s);
  }
  if (!keys.length && !comps.length) {
    const s = document.createElement('span');
    s.className = 'tag';
    s.textContent = 'empty handed';
    g.appendChild(s);
  }
}

function say(text, check) {
  const s = el('say');
  s.innerHTML = '';
  const p = document.createElement('div');
  p.textContent = text;
  s.appendChild(p);
  if (check) {
    const d = document.createElement('span');
    d.className = 'die' + (check.success ? '' : ' bad');
    d.innerHTML = `d20 <b>${check.d20}</b> vs DC ${check.dc} — ${check.success ? 'success' : 'failure'}`;
    s.appendChild(d);
  }
  s.classList.add('on');
}

function rebuild() {
  stage.build(world);
  stage.dressAll(world);
  paintPanel();
}

async function act(text) {
  const action = String(text || input.value || '').trim();
  if (!action || busy || !performer) return;
  busy = true;
  goBtn.disabled = true;
  input.value = '';

  const pc = stage.chars.get('pc');
  if (pc) pc.play('interact', { loop: false, fade: 0.1 });

  const res = await askDirector(digest(world), action, mode);
  window.__vellum.last = res;

  applyDeltas(world, res.deltas);
  rebuild();
  performer.play(res.beats);
  if (res.camera?.focus) stage.focusOn(res.camera.focus, res.camera.shot || 'medium');

  say(res.narration || action, res.check);
  el('lat').textContent = `${res.clientMs ?? res.ms}ms`;

  busy = false;
  goBtn.disabled = false;
  input.focus();
}

goBtn.addEventListener('click', () => act());
input.addEventListener('keydown', (e) => { if (e.key === 'Enter') act(); });
document.querySelectorAll('#mode button').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('#mode button').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    mode = b.dataset.m;
  });
});
document.querySelectorAll('#chips button').forEach((b) => {
  b.addEventListener('click', () => act(b.textContent));
});
addEventListener('resize', () => stage && stage.resize());

/* ── boot ─────────────────────────────────────────────────────── */
window.__vellum = {
  act, world, get busy() { return busy; }, setMode(m) { mode = m; },
  get stage() { return stage; }, get performer() { return performer; }, rebuild,
  get ready() { return !!performer; }, last: null,
};

(async function boot() {
  try {
    setBoot('loading world');
    const assets = await loadAssets((step) => setBoot(`loading ${step}`));
    setBoot('building stage');
    stage = createStage(canvas, assets);
    performer = createPerformer(stage, world);
    rebuild();
    stage.focusOn('pc', 'wide');
    stage.resize();
    setBoot('', true);
    document.body.classList.add('live');

    let last = performance.now();
    let frames = 0, fpsAt = performance.now(), slow = 0;
    function frame(now) {
      const raw = (now - last) / 1000;
      const dt = Math.max(0, Math.min(0.2, raw));   // never negative, never a huge jump
      last = now;
      frames++;
      if (now - fpsAt > 1000) {
        const fps = (frames * 1000) / (now - fpsAt);
        window.__vellum.fps = Math.round(fps);
        // one-way quality step down: a slow machine keeps a readable frame rate
        if (fps < 22 && !window.__vellum.degraded) {
          slow++;
          if (slow >= 2) { window.__vellum.degraded = true; stage.setQuality('low'); stage.renderer.setPixelRatio(1); stage.resize(); }
        }
        frames = 0; fpsAt = now;
      }
      performer.update(dt);
      stage.update(dt, now / 1000);
      stage.render();
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    input.focus();
  } catch (e) {
    setBoot('failed: ' + String(e).slice(0, 120));
    window.__vellum.bootError = String(e);
  }
})();
