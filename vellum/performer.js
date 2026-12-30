/* PERFORMER — turns a scene program into real performance.
 *
 * Each beat picks a genuine animation clip off the rigged character (PickUp,
 * Spellcast_Raise, the 1H melee set, Death_A...) and moves the body in the world.
 * Taking an item physically travels from the loser's hand to the winner's.
 */
import * as THREE from './lib/three.module.js';
import { select, entity } from './world.js';

const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const V = () => new THREE.Vector3();

export function createPerformer(stage, world) {
  const actions = [];
  const sparks = [];
  let beats = [];
  let started = new Set();
  let t = 0;
  let busy = false;
  /* Beats run on the wall clock, never on frame count. On a slow device the story
     must still take the same number of seconds, not crawl in slow motion. */
  let startAt = 0;

  const rig = (id) => stage.chars.get(id) || null;
  const posOf = (id) => (rig(id) ? rig(id).root.position.clone() : new THREE.Vector3());

  function handOf(id) {
    const a = rig(id);
    if (!a) return new THREE.Vector3();
    if (a.hand) { a.hand.updateWorldMatrix(true, false); return a.hand.getWorldPosition(V()); }
    return a.root.position.clone().setY(1.1);
  }

  /* ── effects ─────────────────────────────────────────────────── */
  function fade(obj, v) {
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) { m.transparent = true; m.opacity = v; }
    }
    if (obj.children) for (const c of obj.children) fade(c, v);
  }

  function spark(from, to, color = 0x9fd8ff, dur = 0.5, arc = 0.9) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 8, 6),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 })
    );
    m.position.copy(from);
    stage.scene.add(m);
    sparks.push({ m, from: from.clone(), to: to.clone(), t: 0, dur, arc });
  }

  function burst(p, color = 0xcfe8ff, n = 14) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      spark(p.clone(), p.clone().add(new THREE.Vector3(Math.cos(a) * 0.9, Math.random() * 1.1, Math.sin(a) * 0.9)), color, 0.4 + Math.random() * 0.3, 0.25);
    }
  }

  function transferItem(fromId, toId, itemKind, dur = 0.55, delay = 0) {
    const to = rig(toId);
    if (!to) return;
    const a = handOf(fromId);
    const b = handOf(toId);
    let mesh;
    if (itemKind === 'sword') {
      mesh = new THREE.Group();
      const steel = new THREE.MeshStandardMaterial({ color: 0xd8dee6, roughness: 0.24, metalness: 0.95 });
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.8, 0.012), steel);
      blade.position.y = 0.46; mesh.add(blade);
      const guard = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, 0.04), steel);
      mesh.add(guard);
    } else {
      mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.1, 0.1),
        new THREE.MeshStandardMaterial({ color: 0xd8c07a, roughness: 0.45, metalness: 0.5 })
      );
    }
    mesh.position.copy(a);
    stage.scene.add(mesh);
    sparks.push({ m: mesh, from: a, to: b, t: -delay, dur, arc: 0.95, spin: true,
      onDone: () => stage.scene.remove(mesh) });
  }

  function updateSparks(dt) {
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.t += dt;
      if (s.t < 0) continue;
      const k = clamp01(s.t / s.dur);
      const p = s.from.clone().lerp(s.to, ease(k));
      p.y += Math.sin(k * Math.PI) * s.arc;
      s.m.position.copy(p);
      if (s.spin) { s.m.rotation.x += dt * 10; s.m.rotation.y += dt * 7; }
      fade(s.m, Math.max(0, 1 - k * k));
      if (k >= 1) {
        if (s.onDone) { try { s.onDone(); } catch { /* ignore */ } }
        stage.scene.remove(s.m);
        s.m.traverse?.((o) => o.geometry && o.geometry.dispose());
        sparks.splice(i, 1);
      }
    }
  }

  /* ── animation helpers ───────────────────────────────────────── */
  function oneShot(actor, key, fallbackDur = 1) {
    const a = actor.play(key, { loop: THREE.LoopOnce, fade: 0.12, clamp: true });
    const d = a?.getClip?.().duration ?? fallbackDur;
    const hold = Math.max(0.35, Math.min(fallbackDur, d));
    setTimeout(() => { if (actor.clipKey === key) actor.play('idle', { fade: 0.25 }); }, hold * 1000);
    return d;
  }

  function locomotion(actor, key) {
    if (actor.clipKey !== key) actor.play(key, { fade: 0.18 });
  }

  function faceTo(actor, p) {
    const dx = p.x - actor.root.position.x;
    const dz = p.z - actor.root.position.z;
    if (Math.abs(dx) + Math.abs(dz) > 0.02) actor.root.rotation.y = Math.atan2(dx, dz);
  }

  function walkTo(actor, dest, dur) {
    const start = actor.root.position.clone();
    const total = start.distanceTo(dest);
    let e = 0;
    locomotion(actor, total / dur > 2.4 ? 'run' : 'walk');
    return {
      update(dt) {
        e += dt;
        const k = clamp01(e / dur);
        actor.root.position.lerpVectors(start, dest, ease(k));
        const dx = dest.x - start.x, dz = dest.z - start.z;
        if (Math.abs(dx) + Math.abs(dz) > 0.02) actor.root.rotation.y = Math.atan2(dx, dz);
        if (k >= 1) actor.play('idle', { fade: 0.2 });
        return k >= 1;
      },
    };
  }

  function shouldTake(b) {
    if (b.params && b.params.take === true) return true;
    const txt = JSON.stringify(b.params || {}) + ' ' + String(b.spell || b.effect || '');
    return /steal|snatch|disarm|pluck|loot|seize|take|grab|strip|pry/i.test(txt);
  }

  function takeFrom(targets, actorId, stagger = 0.1) {
    const pe = entity(world, 'pc');
    targets.forEach((tid, i) => {
      if (tid === actorId) return;
      const te = entity(world, tid);
      if (!te || !te.holds || !te.holds.length) return;
      const held = te.holds.slice();
      held.forEach((item) => transferItem(tid, actorId, item, 0.6, i * stagger));
      te.holds = [];
      const tr = rig(tid);
      if (tr) tr.clearHeld();
      if (pe && actorId === 'pc') held.forEach((h) => pe.holds.push(h));
      if (tr) setTimeout(() => oneShot(tr, 'hit', 0.7), i * 100);
    });
  }

  function startBeat(b) {
    const actorId = select(world, b.actor)[0] || 'pc';
    const actor = rig(actorId);
    if (!actor) return;
    const verb = String(b.verb || '').toLowerCase();
    const dur = Math.max(0.25, Number(b.dur) || 1);
    const targets = select(world, b.target);
    const tp = targets.length ? posOf(targets[0]) : null;

    switch (verb) {
      case 'move': case 'walk': case 'follow': case 'flee': {
        let dest = tp;
        if (!dest && b.target && Array.isArray(b.target.pos)) dest = new THREE.Vector3(...b.target.pos);
        if (!dest) dest = actor.root.position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 6, 0, (Math.random() - 0.5) * 6));
        if (verb === 'flee') {
          const away = actor.root.position.clone().sub(dest).setY(0);
          dest = actor.root.position.clone().add(away.normalize().multiplyScalar(5));
        }
        if (verb === 'follow') {
          const pc = posOf('pc');
          const d = pc.clone().sub(actor.root.position).setY(0);
          dest = d.length() > 2.2 ? pc.clone().sub(d.normalize().multiplyScalar(2.0)) : actor.root.position.clone();
        }
        const stop = verb === 'follow' ? 0.2 : 1.6;
        const dv = dest.clone().sub(actor.root.position).setY(0);
        if (dv.length() > stop) {
          actions.push(walkTo(actor, actor.root.position.clone().add(dv.normalize().multiplyScalar(dv.length() - stop)), dur));
        }
        break;
      }

      case 'grab': case 'carry': {
        faceTo(actor, tp || actor.root.position.clone().add(new THREE.Vector3(0, 0, 2)));
        oneShot(actor, 'pickup', dur);
        takeFrom(targets, actorId, 0.1);
        break;
      }

      case 'release': {
        targets.forEach((tid) => { const tr = rig(tid); if (tr) tr.play('idle', { fade: 0.2 }); });
        actor.play('idle', { fade: 0.2 });
        break;
      }

      case 'cast': {
        oneShot(actor, 'cast', dur);
        const h = handOf(actorId);
        burst(h, 0xd8f0ff, 12);
        targets.forEach((tid, i) => {
          const p = posOf(tid).setY(1.0);
          for (let k = 0; k < 3; k++) spark(h, p, 0xa8d8ff, 0.5, 0.8 + k * 0.3);
          const tr = rig(tid);
          if (tr) setTimeout(() => oneShot(tr, 'hit', 0.7), i * 100);
        });
        if (shouldTake(b)) takeFrom(targets, actorId, 0.12);
        break;
      }

      case 'throw': case 'slash': case 'strike': case 'block': {
        faceTo(actor, tp || actor.root.position.clone().add(new THREE.Vector3(0, 0, 2)));
        const key = verb === 'block' ? 'block'
          : /throw/i.test(verb) ? 'throw'
            : (b.params && /stab/i.test(JSON.stringify(b.params))) ? 'stab'
              : (b.params && /chop|heavy/i.test(JSON.stringify(b.params))) ? 'chop' : 'slash';
        oneShot(actor, key, dur);
        setTimeout(() => {
          if (!tp) return;
          const h = handOf(actorId);
          spark(h, tp.clone().setY(1.05), 0xffd0a0, 0.24, 0.2);
          burst(tp.clone().setY(1.05), 0xffb060, 8);
          targets.forEach((tid) => { const tr = rig(tid); if (tr) oneShot(tr, 'hit', 0.7); });
        }, Math.min(dur * 320, 420));
        break;
      }

      case 'lift': {
        oneShot(actor, 'cast', dur);
        targets.forEach((tid) => {
          const tr = rig(tid);
          if (!tr) return;
          const p0 = tr.root.position.clone();
          let e = 0;
          actions.push({
            update(dt) {
              e += dt;
              const k = clamp01(e / dur);
              tr.root.position.set(p0.x, ease(k) * 1.5, p0.z);
              tr.play('hit', { fade: 0.15 });
              return k >= 1;
            },
          });
        });
        break;
      }

      case 'fall': {
        targets.forEach((tid) => { const tr = rig(tid); if (tr) tr.play('death', { loop: THREE.LoopOnce, fade: 0.15, clamp: true }); });
        break;
      }

      case 'flinch': {
        targets.forEach((tid) => { const tr = rig(tid); if (tr) oneShot(tr, 'hit', 0.8); });
        break;
      }

      case 'cheer': {
        (targets.length ? targets : [actorId]).forEach((tid) => {
          const tr = rig(tid);
          if (tr) tr.play('cheer', { loop: THREE.LoopOnce, fade: 0.15, clamp: true });
        });
        break;
      }

      case 'dodge': {
        oneShot(actor, 'dodge', dur);
        break;
      }

      case 'look': case 'speak': {
        faceTo(actor, tp || posOf('pc'));
        break;
      }

      case 'swarm': {
        const from = actor.root.position.clone().setY(1.4);
        const to = (tp || from.clone().add(new THREE.Vector3(0, 0, 4))).clone().setY(1.0);
        oneShot(actor, 'castShoot', dur);
        for (let i = 0; i < 30; i++) {
          const j = new THREE.Vector3((Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 1.4);
          spark(from.clone().add(j), to.clone().add(j), 0x9fe8c0, 0.5 + Math.random() * 0.4, 0.5);
        }
        break;
      }

      case 'spawn': case 'build': case 'raise': case 'burn': {
        oneShot(actor, verb === 'burn' ? 'castShoot' : 'cast', dur);
        if (tp) burst(tp.clone().setY(1.0), verb === 'burn' ? 0xff8040 : 0xffd090, 12);
        break;
      }

      case 'mount': case 'interact': case 'use': {
        oneShot(actor, 'interact', dur);
        break;
      }

      default: {
        oneShot(actor, 'cast', dur);
        if (tp) burst(tp.clone().setY(1.0), 0xffc070, 8);
      }
    }
  }

  function play(beatList) {
    beats = Array.isArray(beatList) ? beatList.slice() : [];
    started = new Set();
    t = 0;
    startAt = performance.now();
    busy = true;
  }

  function update(dt) {
    if (startAt) t = (performance.now() - startAt) / 1000;
    updateSparks(dt);
    for (let i = 0; i < beats.length; i++) {
      if (!started.has(i) && t >= (Number(beats[i].t0) || 0)) {
        started.add(i);
        try { startBeat(beats[i]); }
        catch (e) { (window.__beatErrors ||= []).push(beats[i].verb + ': ' + e.message); }
      }
    }
    for (let i = actions.length - 1; i >= 0; i--) {
      let done = false;
      try { done = actions[i].update(dt); } catch { done = true; }
      if (done) actions.splice(i, 1);
    }
    if (busy && started.size >= beats.length && actions.length === 0 && t > 0.7) busy = false;
  }

  return { play, update, get busy() { return busy; }, get time() { return t; } };
}
