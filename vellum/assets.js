/* ASSETS — everything real.
 *
 * The village is built from the same CC0 PBR sets and rigged characters already
 * used by the Realms builds, rather than from primitives. That is the difference
 * between a prototype and something that reads as high definition: real albedo,
 * real normal detail, a real sky driving real reflections.
 */
import * as THREE from './lib/three.module.js';
import { GLTFLoader } from './lib/GLTFLoader.js';
import { RGBELoader } from './lib/RGBELoader.js';

const BASE = 'https://ccterraandfleet.github.io/Realms/';
const TEX = BASE + 'preview/marches-graphics-20261118/assets/';

export const SRC = {
  hdr: BASE + 'poly/duel/fp/env/sky_1k.hdr',
  knight: BASE + 'poly/duel/chiv/knight.glb',
  barrels: TEX + 'wooden_barrels_01/model.gltf',
  grass: TEX + 'grass_medium_01/model.gltf',
  fern: TEX + 'fern_02/model.gltf',
};

/* Texture sets: [albedo, normal, roughness] under one folder. */
const SETS = {
  grass: 'grass',
  stone: 'stone',
  wall: 'wall',
  roof: 'roof',
  wood: 'wood',
  road: 'road',
};

function configure(t, { srgb = false, repeat = 1, aniso = 8 } = {}) {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat !== 1) t.repeat.set(repeat, repeat);
  t.anisotropy = aniso;
  return t;
}

export async function loadAssets(onStep = () => {}) {
  const tl = new THREE.TextureLoader();
  const gl = new GLTFLoader();
  const rl = new RGBELoader();

  onStep('sky');
  const hdrP = rl.loadAsync(SRC.hdr);

  onStep('characters');
  const knightP = gl.loadAsync(SRC.knight);

  const sets = {};
  const names = Object.keys(SETS);
  onStep('materials');
  await Promise.all(names.map(async (key) => {
    const dir = SETS[key];
    const [map, normal, rough] = await Promise.all([
      tl.loadAsync(`${TEX}${dir}/color.webp`).then((t) => configure(t, { srgb: true })),
      tl.loadAsync(`${TEX}${dir}/normal.webp`).then((t) => configure(t)).catch(() => null),
      tl.loadAsync(`${TEX}${dir}/rough.webp`).then((t) => configure(t)).catch(() => null),
    ]);
    sets[key] = { map, normal, rough };
  }));

  const [hdr, knight] = await Promise.all([hdrP, knightP]);

  // Optional scatter props: if one fails the scene still builds without it.
  const optional = {};
  for (const [key, url] of [['barrels', SRC.barrels], ['grass', SRC.grass], ['fern', SRC.fern]]) {
    try { optional[key] = await gl.loadAsync(url); } catch { optional[key] = null; }
  }

  return { hdr, knight, sets, optional };
}

/* A PBR material from one of the sets, tiled to a given world size. */
export function pbr(sets, key, { repeat = 1, color = 0xffffff, rough = null, metal = 0, normalScale = 1 } = {}) {
  const s = sets[key];
  const m = new THREE.MeshStandardMaterial({
    color,
    metalness: metal,
    roughness: rough ?? 0.85,
    map: s.map ? s.map.clone() : null,
    normalMap: s.normal ? s.normal.clone() : null,
    roughnessMap: s.rough ? s.rough.clone() : null,
  });
  if (m.map) { m.map.repeat.set(repeat, repeat); m.map.needsUpdate = true; }
  if (m.normalMap) {
    m.normalMap.repeat.set(repeat, repeat);
    m.normalMap.normalScale = new THREE.Vector2(normalScale, normalScale);
    m.normalMap.needsUpdate = true;
  }
  if (m.roughnessMap) { m.roughnessMap.repeat.set(repeat, repeat); m.roughnessMap.needsUpdate = true; }
  return m;
}
