/* ACTOR — a real rigged character driving real motion capture.
 *
 * The knight model carries 76 clips, so every verb the director can name has a
 * genuine performance behind it: PickUp for grabbing, Spellcast_Raise for magic,
 * the full 1H/2H melee set for attacks, Death_A, Cheer, Dodge, Block. Nothing here
 * is hand-posed.
 */
import * as THREE from './lib/three.module.js';
import { clone as cloneSkinned } from './lib/SkeletonUtils.js';

/* Verb language -> actual clip on the model. */
export const CLIPS = {
  idle: 'Idle',
  walk: 'Walking_A',
  walkSlow: 'Walking_C',
  run: 'Running_A',
  pickup: 'PickUp',
  cast: 'Spellcast_Raise',
  castLong: 'Spellcast_Long',
  castShoot: 'Spellcast_Shoot',
  spell: 'Spellcasting',
  slash: '1H_Melee_Attack_Slice_Horizontal',
  chop: '1H_Melee_Attack_Chop',
  stab: '1H_Melee_Attack_Stab',
  heavy: '2H_Melee_Attack_Chop',
  spin: '2H_Melee_Attack_Spin',
  punch: 'Unarmed_Melee_Attack_Punch_A',
  kick: 'Unarmed_Melee_Attack_Kick',
  throw: 'Throw',
  block: 'Block',
  hit: 'Hit_A',
  hitB: 'Hit_B',
  death: 'Death_A',
  cheer: 'Cheer',
  dodge: 'Dodge_Backward',
  interact: 'Interact',
  use: 'Use_Item',
  jump: 'Jump_Full_Short',
  lie: 'Lie_Down',
};

const TINT = {
  player: 0xffffff,
  villager: 0xcdbba4,
  companion: 0x9fd6cc,
  foe: 0xd6a8a0,
};

let shadowTex = null;
function contactShadow() {
  if (!shadowTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const rg = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    rg.addColorStop(0, 'rgba(0,0,0,0.55)');
    rg.addColorStop(0.55, 'rgba(0,0,0,0.22)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, 128, 128);
    shadowTex = new THREE.CanvasTexture(c);
  }
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(1.5, 1.5),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.85 })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.012;
  m.renderOrder = 1;
  return m;
}

export function makeActor(gltf, kind = 'villager', opts = {}) {
  const root = new THREE.Group();
  const model = cloneSkinned(gltf.scene);

  // normalise to a real human height regardless of the export's units
  const box = new THREE.Box3().setFromObject(model);
  const h = box.max.y - box.min.y || 1;
  const targetH = opts.height ?? 1.78;
  const s = targetH / h;
  model.scale.setScalar(s);
  box.setFromObject(model);
  model.position.y = -box.min.y;

  const tint = TINT[kind] ?? TINT.villager;
  const seen = new Set();
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    o.frustumCulled = false;              // skinned bounds lie; culling pops limbs
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    o.material = mats.map((m) => {
      if (!m || seen.has(m.uuid + kind)) return m;
      const c = m.clone();
      c.color = c.color ? c.color.clone().multiply(new THREE.Color(tint)) : new THREE.Color(tint);
      if (c.roughness !== undefined) c.roughness = Math.min(1, (c.roughness ?? 0.8) * 1.02);
      c.envMapIntensity = 1.0;
      seen.add(m.uuid + kind);
      return c;
    });
    if (o.material.length === 1) o.material = o.material[0];
  });

  root.add(model);

  // find the right hand so carried items sit in it
  let hand = null;
  model.traverse((o) => {
    if (hand || !o.isBone) return;
    if (/right.?hand|hand.?r\b|mixamorig:?RightHand/i.test(o.name)) hand = o;
  });

  const mixer = new THREE.AnimationMixer(model);
  const actions = new Map();
  for (const clip of gltf.animations) {
    const a = mixer.clipAction(clip);
    a.clampWhenFinished = false;
    actions.set(clip.name, a);
  }

  let currentKey = null;
  let currentAction = null;
  const shadow = contactShadow();
  root.add(shadow);

  function play(key, { loop = THREE.LoopRepeat, fade = 0.16, timeScale = 1, clamp = false } = {}) {
    const clipName = CLIPS[key] || (actions.has(key) ? key : null) || CLIPS.idle;
    const next = actions.get(clipName) || actions.get(CLIPS.idle);
    if (!next) return null;
    if (currentAction === next && loop === THREE.LoopRepeat) {
      next.timeScale = timeScale;
      return next;
    }
    next.reset();
    next.timeScale = timeScale;
    next.setLoop(loop, loop === THREE.LoopOnce ? 1 : Infinity);
    next.clampWhenFinished = clamp || loop === THREE.LoopOnce;
    next.enabled = true;
    next.setEffectiveWeight(1);
    if (currentAction && currentAction !== next) {
      next.crossFadeFrom(currentAction, fade, true);
    }
    next.play();
    currentAction = next;
    currentKey = key;
    return next;
  }

  play('idle');

  const held = [];
  function hold(obj) {
    (hand || model).add(obj);
    held.push(obj);
  }
  function clearHeld() {
    for (const o of held) o.parent && o.parent.remove(o);
    held.length = 0;
  }

  return {
    root, model, kind, mixer, actions, hand, play, hold, clearHeld,
    get clipKey() { return currentKey; },
    update(dt) {
      mixer.update(dt);
      // keep the contact shadow on the ground even if the body bobs
      shadow.position.y = 0.012 - root.position.y;
    },
  };
}
