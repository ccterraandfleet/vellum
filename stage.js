/* STAGE — the high-definition renderer for Vellum.
 *
 * Built from real PBR texture sets and a real HDRI, then graded through a cinematic
 * chain (bloom -> ACES -> saturation/vignette/grain -> SMAA). The village is still
 * derived entirely from world state, so fortifying or burning it still rebuilds it.
 */
import * as THREE from './lib/three.module.js';
import { EffectComposer } from './lib/EffectComposer.js';
import { RenderPass } from './lib/RenderPass.js';
import { ShaderPass } from './lib/ShaderPass.js';
import { UnrealBloomPass } from './lib/UnrealBloomPass.js';
import { SMAAPass } from './lib/SMAAPass.js';
import { pbr } from './assets.js';
import { makeActor } from './actor.js';

const GROUND_R = 15;

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uExposure: { value: 1.06 },
    uContrast: { value: 1.055 },
    uSat: { value: 1.07 },
    uVignette: { value: 0.46 },
    uGrain: { value: 0.011 },
    uTime: { value: 0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uExposure,uContrast,uSat,uVignette,uGrain,uTime;
    varying vec2 vUv;
    vec3 aces(vec3 x){
      const float a=2.51,b=0.03,c=2.43,d=0.59,e=0.14;
      return clamp((x*(a*x+b))/(x*(c*x+d)+e),0.0,1.0);
    }
    void main(){
      vec3 col = texture2D(tDiffuse,vUv).rgb * uExposure;
      col = aces(col);
      col = (col-0.5)*uContrast + 0.5;
      float l = dot(col, vec3(0.2126,0.7152,0.0722));
      col = mix(vec3(l), col, uSat);
      float d = distance(vUv, vec2(0.5));
      col *= 1.0 - uVignette*smoothstep(0.34,0.88,d);
      float g = fract(sin(dot(vUv+uTime, vec2(12.9898,78.233)))*43758.5453);
      col += (g-0.5)*uGrain;
      gl_FragColor = vec4(pow(max(col,0.0), vec3(1.0/2.2)), 1.0);
    }`,
};

export function createStage(canvas, assets) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // the chain grades; the renderer must not tone map a second time
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 400);

  // ── sky: a real HDRI drives background AND reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const hdr = assets.hdr;
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const envRT = pmrem.fromEquirectangular(hdr);
  scene.environment = envRT.texture;
  scene.background = hdr;
  scene.backgroundIntensity = 1.0;
  scene.environmentIntensity = 0.95;
  scene.fog = new THREE.Fog(0x9fb0c4, 42, 130);

  // ── light: sun placed to agree with the HDRI's own bright region
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.5);
  sun.position.set(-11, 17, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 70;
  const sc = sun.shadow.camera;
  sc.left = -22; sc.right = 22; sc.top = 22; sc.bottom = -22;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.028;
  scene.add(sun, sun.target);

  scene.add(new THREE.HemisphereLight(0xbcd2ea, 0x5a4a35, 0.45));

  // ── post chain (proven order from the Realms renderer)
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.34, 0.62, 0.9);
  composer.addPass(bloom);
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  const smaa = new SMAAPass(1, 1);
  composer.addPass(smaa);

  const worldRoot = new THREE.Group();
  scene.add(worldRoot);
  const propRoot = new THREE.Group();
  const charRoot = new THREE.Group();
  worldRoot.add(propRoot, charRoot);

  const chars = new Map();
  const fires = [];
  let groundGroup = null;

  function disposeGroup(g) {
    while (g.children.length) {
      const c = g.children.pop();
      c.traverse?.((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          const list = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of list) {
            for (const k of ['map', 'normalMap', 'roughnessMap', 'alphaMap']) if (m[k]) m[k].dispose();
            m.dispose();
          }
        }
      });
      g.remove(c);
    }
  }

  const S = assets.sets;

  function mat(key, repeat, extra = {}) { return pbr(S, key, { repeat, ...extra }); }

  // ── props, all real materials
  function hut(burned) {
    const g = new THREE.Group();
    const wallM = mat('wall', 3, { color: burned ? 0x4a423a : 0xffffff });
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.1, 2.3), wallM);
    body.position.y = 1.05; body.castShadow = body.receiveShadow = true;
    g.add(body);
    // exposed timber frame reads as construction, not a plain box
    const beamM = mat('wood', 2, { color: burned ? 0x3a2e24 : 0xffffff });
    for (const x of [-1.26, 1.26]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.15, 0.16), beamM);
      b.position.set(x, 1.06, 1.16); b.castShadow = true; g.add(b);
      const b2 = b.clone(); b2.position.z = -1.16; g.add(b2);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(2.62, 0.17, 0.17), beamM);
    lintel.position.set(0, 1.92, 1.16); lintel.castShadow = true; g.add(lintel);
    const roofM = mat('roof', 4, { color: burned ? 0x40342c : 0xffffff });
    const roof = new THREE.Mesh(new THREE.ConeGeometry(2.15, 1.5, 4), roofM);
    roof.position.y = 2.85; roof.rotation.y = Math.PI / 4; roof.castShadow = true;
    g.add(roof);
    if (burned) { roof.position.y = 2.35; roof.rotation.z = 0.36; roof.scale.set(0.8, 0.62, 0.8); }
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.3, 0.1), mat('wood', 1, { color: 0x5a4432 }));
    door.position.set(0, 0.65, 1.17); g.add(door);
    return g;
  }

  function wallSeg() {
    const g = new THREE.Group();
    const m = mat('stone', 3, { normalScale: 1.2 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(3.1, 2.2, 0.72), m);
    body.position.y = 1.1; body.castShadow = body.receiveShadow = true;
    g.add(body);
    for (let i = -3; i <= 3; i++) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.42, 0.72), m);
      c.position.set(i * 0.43, 2.4, 0); c.castShadow = true; g.add(c);
    }
    return g;
  }

  function tower() {
    const g = new THREE.Group();
    const m = mat('stone', 3);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.14, 4.0, 18), m);
    body.position.y = 2.0; body.castShadow = body.receiveShadow = true;
    g.add(body);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(1.42, 1.9, 18), mat('roof', 3));
    roof.position.y = 4.9; roof.castShadow = true;
    g.add(roof);
    return g;
  }

  function well() {
    const g = new THREE.Group();
    const m = mat('stone', 2);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.74, 0.85, 20), m);
    ring.position.y = 0.42; ring.castShadow = ring.receiveShadow = true; g.add(ring);
    const wm = mat('wood', 1);
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.13, 1.5, 0.13), wm);
      p.position.set(s * 0.6, 1.3, 0); p.castShadow = true; g.add(p);
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.35, 10), wm);
    bar.rotation.z = Math.PI / 2; bar.position.y = 2.0; bar.castShadow = true; g.add(bar);
    return g;
  }

  function fire() {
    const g = new THREE.Group();
    const outer = new THREE.Mesh(
      new THREE.ConeGeometry(0.42, 1.3, 9),
      new THREE.MeshBasicMaterial({ color: 0xff6a1e, transparent: true, opacity: 0.85 })
    );
    outer.position.y = 0.65; g.add(outer);
    const inner = new THREE.Mesh(
      new THREE.ConeGeometry(0.22, 0.8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffd98a })
    );
    inner.position.y = 0.46; g.add(inner);
    const l = new THREE.PointLight(0xff7a2a, 9, 11, 2);
    l.position.y = 1.0; g.add(l);
    fires.push({ light: l, outer, inner, seed: Math.random() * 10 });
    return g;
  }

  function rubble() {
    const g = new THREE.Group();
    const m = mat('stone', 2, { color: 0x6a6058 });
    for (let i = 0; i < 9; i++) {
      const s = 0.18 + Math.random() * 0.3;
      const b = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.7, s * 1.2), m);
      b.position.set((Math.random() - 0.5) * 2.2, s * 0.34, (Math.random() - 0.5) * 2.2);
      b.rotation.y = Math.random() * Math.PI;
      b.castShadow = b.receiveShadow = true;
      g.add(b);
    }
    return g;
  }

  function barrels() {
    const src = assets.optional.barrels;
    if (!src) return rubble();
    const g = new THREE.Group();
    const inner = src.scene.clone(true);
    inner.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
    const box = new THREE.Box3().setFromObject(inner);
    const h = box.max.y - box.min.y || 1;
    inner.scale.setScalar(1.1 / h);
    box.setFromObject(inner);
    inner.position.y = -box.min.y;
    g.add(inner);
    return g;
  }

  function tent() {
    const g = new THREE.Group();
    const t = new THREE.Mesh(new THREE.ConeGeometry(1.3, 1.7, 8), mat('wood', 2, { color: 0xb0a088 }));
    t.position.y = 0.85; t.castShadow = t.receiveShadow = true; g.add(t);
    return g;
  }

  const BUILDERS = { hut, wall: wallSeg, tower, well, fire, rubble, barrels, tent };

  // ── ground
  function buildGround(world) {
    if (groundGroup) { disposeGroup(worldRoot); worldRoot.add(propRoot, charRoot); groundGroup = null; }
    const burned = world.condition === 'burned' || world.condition === 'ruined';
    groundGroup = new THREE.Group();

    const gmat = mat('grass', 26, { color: burned ? 0x6a6050 : 0xffffff });
    const g = new THREE.Mesh(new THREE.CircleGeometry(GROUND_R * 2.6, 96), gmat);
    g.rotation.x = -Math.PI / 2;
    g.receiveShadow = true;
    groundGroup.add(g);

    // a worn cobbled square where the action happens
    const square = new THREE.Mesh(new THREE.CircleGeometry(6.4, 64), mat('road', 9, { color: burned ? 0x6a6258 : 0xffffff }));
    square.rotation.x = -Math.PI / 2;
    square.position.y = 0.012;
    square.receiveShadow = true;
    groundGroup.add(square);

    worldRoot.add(groundGroup);
    worldRoot.add(propRoot, charRoot);
  }

  function build(world) {
    fires.length = 0;
    disposeGroup(propRoot);
    disposeGroup(charRoot);
    chars.clear();
    buildGround(world);

    const burned = world.condition === 'burned' || world.condition === 'ruined';

    for (const p of world.props) {
      const mk = BUILDERS[p.kind];
      if (!mk) continue;
      const m = mk(burned && (p.kind === 'hut' || p.kind === 'well' || p.kind === 'barrels'));
      m.position.set(p.pos[0], 0, p.pos[2]);
      m.rotation.y = ((p.pos[0] * 7.3 + p.pos[2] * 3.1) % (Math.PI * 2));
      propRoot.add(m);
    }

    // scatter: real grass and ferns, instanced from the CC0 sets
    for (const key of ['grass', 'fern']) {
      const src = assets.optional[key];
      if (!src) continue;
      const proto = src.scene;
      const count = key === 'grass' ? 120 : 46;
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = 5.5 + Math.random() * 13;
        const inst = proto.clone(true);
        inst.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        inst.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
        inst.rotation.y = Math.random() * Math.PI * 2;
        inst.scale.setScalar(0.7 + Math.random() * 0.7);
        propRoot.add(inst);
      }
    }

    const f = world.fortification | 0;
    if (f > 0) {
      const segs = Math.min(22, 8 + f * 3);
      const radius = GROUND_R * (0.78 - f * 0.05);
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        if (Math.abs(a - Math.PI / 2) < 0.3) continue;
        const w = wallSeg();
        w.position.set(Math.cos(a) * radius, 0, Math.sin(a) * radius);
        w.rotation.y = -a + Math.PI / 2;
        propRoot.add(w);
      }
      const towers = Math.min(7, f + 1);
      for (let i = 0; i < towers; i++) {
        const a = (i / towers) * Math.PI * 2 + 0.35;
        const t = tower();
        t.position.set(Math.cos(a) * radius, 0, Math.sin(a) * radius);
        propRoot.add(t);
      }
    }

    if (burned) {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.7;
        const fr = fire();
        fr.position.set(Math.cos(a) * (4 + i * 0.9), 0, Math.sin(a) * (4 + i * 0.9));
        propRoot.add(fr);
      }
    }

    for (const e of world.entities) {
      const a = makeActor(assets.knight, e.kind);
      a.root.position.set(e.pos[0], 0, e.pos[2]);
      a.root.userData.id = e.id;
      charRoot.add(a.root);
      chars.set(e.id, a);
    }

    return chars;
  }

  function dressAll(world) {
    for (const e of world.entities) {
      const a = chars.get(e.id);
      if (!a) continue;
      a.clearHeld();
      if ((e.holds || []).includes('sword')) {
        const g = new THREE.Group();
        const steel = new THREE.MeshStandardMaterial({ color: 0xd8dee6, roughness: 0.24, metalness: 0.95 });
        const grip = new THREE.MeshStandardMaterial({ color: 0x2e2318, roughness: 0.85 });
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.86, 0.012), steel);
        blade.position.y = 0.5; blade.castShadow = true; g.add(blade);
        const guard = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.04), steel);
        g.add(guard);
        const h = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.17, 8), grip);
        h.position.y = -0.1; g.add(h);
        g.position.set(0, 0, 0.02);
        g.rotation.set(-0.35, 0, 0.15);
        a.hold(g);
      }
    }
  }

  // ── camera
  let camPos = new THREE.Vector3(0, 6, 14);
  let camTgt = new THREE.Vector3(0, 1, 0);
  const wantPos = camPos.clone();
  const wantTgt = camTgt.clone();

  function focusOn(id, shot = 'medium') {
    const a = chars.get(id) || chars.get('pc');
    const p = a ? a.root.position : new THREE.Vector3();
    const t = new THREE.Vector3(p.x, 1.05, p.z);
    const dist = shot === 'close' ? 4.2 : shot === 'wide' ? 19 : 9.0;
    const height = shot === 'close' ? 1.9 : shot === 'wide' ? 9.5 : 4.2;
    wantTgt.copy(t);
    wantPos.set(p.x + dist * 0.52, height, p.z + dist * 0.86);
  }

  function resize() {
    const w = canvas.clientWidth || innerWidth;
    const h = canvas.clientHeight || innerHeight;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    bloom.setSize(w, h);
    smaa.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  let tAcc = 0;
  function update(dt, t) {
    tAcc += dt;
    const k = Math.min(1, dt * 2.1);
    camPos.lerp(wantPos, k);
    camTgt.lerp(wantTgt, k);
    camera.position.copy(camPos);
    camera.lookAt(camTgt);
    for (const a of chars.values()) a.update(dt);
    for (const f of fires) {
      const fl = 0.72 + Math.sin(t * 11 + f.seed) * 0.17 + Math.sin(t * 23.7 + f.seed * 3) * 0.08;
      f.light.intensity = 9 * fl;
      f.outer.scale.set(1, fl * 1.15, 1);
      f.inner.scale.set(1, fl * 1.25, 1);
    }
    grade.uniforms.uTime.value = tAcc;
  }

  function render() { composer.render(); }

  return {
    renderer, scene, camera, build, dressAll, focusOn, resize, update, render, chars,
    get propRoot() { return propRoot; }, get charRoot() { return charRoot; },
    setQuality(q) { bloom.enabled = q !== 'low'; grade.enabled = q !== 'low'; },
  };
}
