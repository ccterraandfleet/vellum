/* WORLD STATE — the single source of truth.
 *
 * Everything on screen is BUILT FROM THIS. That is the whole reason a village can
 * become a fortress or burn down and look different: the stage is not a fixed scene,
 * it is a function of this object.
 */

let propSeq = 100;

export function newWorld() {
  return {
    location: 'village_a',
    name: 'Village A',
    fortification: 0,
    condition: 'intact',      // intact | damaged | burned | ruined
    turn: 0,
    entities: [
      { id: 'pc', kind: 'player', pos: [0, 0, 0], holds: ['sword'], companions: [], hp: 20 },
      { id: 'v1', kind: 'villager', pos: [1.7, 0, 0.8], holds: [], hp: 6 },
      { id: 'v2', kind: 'villager', pos: [2.4, 0, -0.5], holds: ['sword'], hp: 6 },
      { id: 'v3', kind: 'villager', pos: [3.0, 0, 1.0], holds: ['sword'], hp: 6 },
      { id: 'v4', kind: 'villager', pos: [3.6, 0, 0.2], holds: ['sword'], hp: 6 },
      { id: 'v5', kind: 'villager', pos: [2.1, 0, 1.7], holds: ['sword'], hp: 6 },
    ],
    props: [
      { id: 'p1', kind: 'hut', pos: [6.6, 0, 3.2] },
      { id: 'p2', kind: 'hut', pos: [-6.2, 0, 3.6] },
      { id: 'p3', kind: 'hut', pos: [0.6, 0, -6.4] },
      { id: 'p4', kind: 'well', pos: [-2.6, 0, -1.6] },
      { id: 'p5', kind: 'barrels', pos: [4.2, 0, -2.4] },
      { id: 'p6', kind: 'barrels', pos: [-4.4, 0, -3.4] },
      { id: 'p7', kind: 'tent', pos: [5.8, 0, -4.6] },
    ],
    log: [],
  };
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function matches(e, where) {
  if (!where || typeof where !== 'object') return true;
  for (const k of Object.keys(where)) {
    const want = where[k];
    if (k === 'holds') {
      if (!Array.isArray(e.holds) || !e.holds.includes(want)) return false;
    } else if (k === 'kind') {
      if (e.kind !== want && !(want === 'villager' && e.kind === 'companion')) return false;
    } else if (k === 'id') {
      if (e.id !== want) return false;
    } else if (e[k] !== want) return false;
  }
  return true;
}

/* Resolve a target: a plain id, or a selector that the ENGINE expands.
 * The model never has to count; it says "everything holding a sword" and this
 * does the enumeration, so accuracy does not depend on the model's arithmetic. */
export function select(world, sel) {
  if (!sel) return [];
  if (typeof sel === 'string') return world.entities.some((e) => e.id === sel) ? [sel] : [];
  if (typeof sel !== 'object') return [];

  let list = world.entities.filter((e) => matches(e, sel.where));

  if (sel.nearest) {
    const pc = world.entities.find((e) => e.id === 'pc');
    const p = pc ? pc.pos : [0, 0, 0];
    const d = (e) => Math.hypot(e.pos[0] - p[0], e.pos[2] - p[2]);
    list = list.sort((a, b) => d(a) - d(b)).slice(0, sel.n ?? 1);
  }
  if (typeof sel.limit === 'number') list = list.slice(0, sel.limit);

  return list.map((e) => e.id);
}

export function entity(world, id) {
  return world.entities.find((e) => e.id === id) || null;
}

/* Apply permanent change. Returns a short list of human-readable changes for the log. */
export function applyDeltas(world, d) {
  const changes = [];
  if (!d || typeof d !== 'object') return changes;
  const pc = entity(world, 'pc');

  if (typeof d.fortification === 'number' && d.fortification !== 0) {
    const before = world.fortification;
    world.fortification = clamp(world.fortification + d.fortification, 0, 5);
    if (world.fortification !== before) changes.push(`fortification ${world.fortification}/5`);
  }

  if (d.condition && d.condition !== world.condition) {
    const ok = ['intact', 'damaged', 'burned', 'ruined'];
    if (ok.includes(d.condition)) {
      world.condition = d.condition;
      changes.push(`village ${d.condition}`);
    }
  }

  for (const g of d.gain_gear || []) {
    if (pc && !pc.holds.includes(g)) { pc.holds.push(g); changes.push(`+${g}`); }
  }
  for (const g of d.lose_gear || []) {
    if (pc) { const n = pc.holds.length; pc.holds = pc.holds.filter((h) => h !== g); if (pc.holds.length < n) changes.push(`-${g}`); }
  }

  for (const c of d.gain_companions || []) {
    const e = entity(world, c);
    if (e && !pc.companions.includes(c)) {
      pc.companions.push(c);
      if (e.kind === 'villager') e.kind = 'companion';
      changes.push(`joined: ${c}`);
    }
  }
  for (const c of d.lose_companions || []) {
    if (pc) {
      pc.companions = pc.companions.filter((x) => x !== c);
      const e = entity(world, c);
      if (e && e.kind === 'companion') e.kind = 'villager';
      changes.push(`left: ${c}`);
    }
  }

  for (const p of d.add_props || []) {
    if (!p || !p.kind) continue;
    world.props.push({
      id: `p${++propSeq}`,
      kind: p.kind,
      pos: Array.isArray(p.pos) && p.pos.length === 3 ? p.pos : [0, 0, 0],
    });
    changes.push(`+${p.kind}`);
  }
  for (const r of d.remove_props || []) {
    const n = world.props.length;
    world.props = world.props.filter((p) => p.id !== r);
    if (world.props.length < n) changes.push(`-prop ${r}`);
  }

  world.turn++;
  if (d.note) changes.push(String(d.note).slice(0, 90));
  return changes;
}

/* The compact view the director sees. Keeping it small is what keeps it fast. */
export function digest(world) {
  return {
    location: world.location,
    name: world.name,
    fortification: world.fortification,
    condition: world.condition,
    entities: world.entities.map((e) => ({
      id: e.id, kind: e.kind, pos: e.pos.map((n) => Math.round(n * 10) / 10),
      holds: e.holds, hp: e.hp,
    })),
    props: world.props.map((p) => ({ id: p.id, kind: p.kind })),
  };
}
