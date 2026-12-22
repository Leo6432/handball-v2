/**
 * Dev page of the athletes: npx vite --port 5182, then /dev/characters.html
 * Parameters: set=line|kits|heads|hair|ages, cam=wide|full|bust|face|back, who=index, lod=0..2, pose=stand|defend|shoot|bind, effort=0..1, face=happy.., shot=1 (no interface, stops
 * after some images and sets document.title to "ready"). window.dev gives access to everything from the console.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { CharacterSpec } from '../src/shared/contracts';
import type { Kit, KitPattern, Look } from '../src/shared/types';
import type { Expression } from '../src/render/types';
import { createCharacterFactory } from '../src/render/characters/factory';
import type { Athlete } from '../src/render/characters/character';
import { DEFEND, SHOOT, STAND, writePose } from '../src/render/characters/pose';
import type { PoseList } from '../src/render/characters/pose';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const kit = (shirt: string, shirt2: string, accent: string, shorts: string, number: string, pattern: KitPattern, socks = shirt): Kit => ({ shirt, shirt2, accent, shorts, socks, number, pattern });

const KITS: Kit[] = [
  kit('#0b3d91', '#1b6fd8', '#f2b705', '#0b3d91', '#ffffff', 'sides'), kit('#c8102e', '#7d0a1d', '#ffffff', '#16181d', '#ffffff', 'hoops'), kit('#f5f7fa', '#1b57b8', '#e2231a', '#f5f7fa', '#10285a', 'center'),
  kit('#0f7a4a', '#f1f1ec', '#f1f1ec', '#0f7a4a', '#ffffff', 'halves'), kit('#f28c1c', '#1b1b3a', '#1b1b3a', '#1b1b3a', '#1b1b3a', 'stripes'), kit('#16181d', '#c8102e', '#c8102e', '#16181d', '#ffffff', 'sash'),
  kit('#5b1a7a', '#d3307a', '#ffffff', '#3b1052', '#ffffff', 'gradient'), kit('#ffffff', '#c8102e', '#c8102e', '#ffffff', '#c8102e', 'chevron'), kit('#8fd0ef', '#17335f', '#17335f', '#17335f', '#17335f', 'shoulders'),
  kit('#7a1021', '#5c0a18', '#d9b45a', '#7a1021', '#f0d9a0', 'plain'),
];
const GK = kit('#9adb3c', '#6cae2a', '#111111', '#17181c', '#111111', 'sides');
const spec = (i: number, height: number, weight: number, born: string, look: Look | null, k: Kit, role: CharacterSpec['role'] = 'player', n = 0): CharacterSpec => ({
  data: { label: ['Vasseur', 'Lindqvist', 'Petrović', 'Krüger', 'Oliveira', 'Dahl', 'Marín', 'Horvat'][i % 8], height, weight, born, hand: i % 4 === 3 ? 'L' : 'R' }, id: `dev ${q.get('seed') ?? 'a'} ${i}`, look, kit: k,
  num: n || [7, 24, 10, 19, 33, 5, 11, 44][i % 8], role, captain: i === 0, monogram: 'HBC',
});

const SETS: Record<string, () => CharacterSpec[]> = {
  line: () => [
    spec(0, 196, 98, '1996-04-02', null, KITS[0]), spec(1, 183, 80, '2003-02-11', null, KITS[1]), spec(2, 201, 108, '1993-08-20', null, KITS[2]), spec(3, 188, 88, '1999-01-15', null, KITS[3]),
    spec(4, 192, 102, '1990-06-01', null, KITS[4]), spec(5, 178, 76, '2005-10-09', null, KITS[5]), spec(6, 194, 92, '1997-12-24', null, KITS[6]), spec(7, 205, 112, '1995-05-30', null, KITS[8]),
    spec(8, 198, 101, '1992-03-03', null, GK, 'keeper', 1), spec(9, 184, 82, '1984-07-07', null, KITS[0], 'referee'), spec(10, 182, 88, '1976-07-07', null, KITS[0], 'coach'),
  ],
  kits: () => KITS.map((k, i) => spec(i, 190, 91, '1998-01-01', null, k)),
  heads: () => Array.from({ length: num('n', 12) }, (_, i) => spec(i, 185 + (i * 7) % 19, 82 + (i * 11) % 24, `${1986 + (i * 5) % 20}-05-05`, null, KITS[i % KITS.length])),
  tones: () => [1, 2, 3, 4, 5, 6].map((skin, i) => spec(i, 190, 92, '1998-01-01', { skin }, KITS[i])),
  hair: () => (['bald', 'buzz', 'short', 'medium', 'long', 'bun', 'curly', 'afro', 'dreads'] as const).map((hair, i) => spec(i, 190, 91, '1998-01-01', { hair, skin: hair === 'afro' || hair === 'dreads' ? 5 : 2, beard: (['none', 'stubble', 'short', 'full'] as const)[i % 4] }, KITS[i % KITS.length])),
};
const POSES: Record<string, PoseList> = { stand: STAND, defend: DEFEND, shoot: SHOOT, bind: [] };

const scene = new THREE.Scene();
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(num('ratio', Math.min(2, devicePixelRatio)));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = num('exposure', 1.0);
document.body.prepend(renderer.domElement);
const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 80);
const controls = new OrbitControls(camera, renderer.domElement);

/** neutral hall: rows of lamps under a dark roof, pale floor, coloured stands */
function hall(): THREE.Scene {
  const s = new THREE.Scene();
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: number, k: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide })); m.position.set(x, y, z); s.add(m); };
  box(50, 0.1, 30, 0, -0.05, 0, 0xb08458, 0.55); box(60, 0.1, 40, 0, 14, 0, 0x30343c, 0.25);
  for (const z of [-20, 20]) box(60, 14, 0.1, 0, 7, z, 0x3a4252, 0.35);
  for (const x of [-30, 30]) box(0.1, 14, 40, x, 7, 0, 0x3a4252, 0.35);
  for (let i = -2; i <= 2; i++) for (const z of [-7.5, -2.5, 2.5, 7.5]) box(4.2, 0.1, 0.9, i * 8.5, 12.4, z, 0xfff6ea, 17);
  return s;
}
const pm = new THREE.PMREMGenerator(renderer);
scene.environment = pm.fromScene(hall(), 0, 0.1, 100).texture;
scene.environmentIntensity = num('env', 0.62);
scene.background = new THREE.Color(q.get('bg') ?? '#5c626c');
const key = new THREE.DirectionalLight(0xfff4e6, num('key', 2.2)), fill = new THREE.DirectionalLight(0xe6eeff, num('fill', 0.9));
key.position.set(-4, 9, 6); fill.position.set(6, 7, -4);
key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.012; key.shadow.radius = 2;
scene.add(key, key.target, fill);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x9a8468, roughness: 0.5 }));
floor.receiveShadow = true; scene.add(floor);

const factory = createCharacterFactory();
let people: Athlete[] = [];
let specs: CharacterSpec[] = [];
let poseName = q.get('pose') ?? 'stand', lod = num('lod', 0) as 0 | 1 | 2, turn = num('turn', 0), effort = num('effort', 0.25);
const gap = () => num('gap', 1.05);

function place(): void {
  people.forEach((p, i) => {
    writePose(p.rig, POSES[poseName], p.bones, (i - (people.length - 1) / 2) * gap(), poseName === 'shoot' ? 0.35 : 0, 0, turn * Math.PI / 180, poseName === 'defend' ? 0.17 : 0);
    p.setLod(lod); p.setEffort(effort); p.update();
  });
}
function build(name: string): void {
  for (const p of people) p.dispose();
  specs = SETS[name]();
  const only = q.get('who');
  if (only) specs = only.split(',').map((i) => specs[+i]);
  const t = performance.now();
  people = specs.map((s) => factory.create(s) as Athlete);
  (window as unknown as { buildMs: number }).buildMs = (performance.now() - t) / specs.length;
  for (const p of people) scene.add(p.object);
  place();
  look(q.get('cam') ?? 'wide', num('at', Math.floor(people.length / 2)));
}
function look(cam: string, at: number): void {
  const p = people[Math.min(at, people.length - 1)], h = p.rig.height, x = (people.indexOf(p) - (people.length - 1) / 2) * gap();
  const head = h * 0.925, a = num('angle', 0) * Math.PI / 180;
  const set = (d: number, y: number, fov: number, dy = 0, cx = x) => { camera.fov = fov; camera.position.set(cx + Math.sin(a) * d, y + dy, Math.cos(a) * d + 0.03); controls.target.set(cx, y, 0.03); };
  if (cam === 'wide') set(num('dist', people.length * gap() / camera.aspect / 0.5 + 1.2), 1.0, 30, 0.25, 0);
  else if (cam === 'row') set(people.length * gap() / camera.aspect / 0.26, h * 0.92, 15, 0, 0);
  else if (cam === 'full') set(6.4, h * 0.5, 20, 0.15);
  else if (cam === 'bust') set(2.6, h * 0.79, 20);
  else if (cam === 'face') set(1.75, head, 11);
  else if (cam === 'legs') set(3.4, h * 0.22, 20, 0.2);
  else if (cam === 'feet') set(2.0, 0.1, 18, 0.5);
  else if (cam === 'hand') set(1.8, h * 0.46, 18);
  controls.update();
}
function size(): void { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', size);
size();

function ui(): void {
  const box = document.getElementById('ui')!;
  const button = (t: string, f: () => void) => { const b = document.createElement('button'); b.textContent = t; b.onclick = f; box.append(b); };
  const select = (list: string[], v: string, f: (v: string) => void) => { const s = document.createElement('select'); for (const o of list) s.add(new Option(o, o, false, o === v)); s.onchange = () => f(s.value); box.append(s); };
  select(Object.keys(SETS), q.get('set') ?? 'line', build);
  select(Object.keys(POSES), poseName, (v) => { poseName = v; place(); });
  for (const l of [0, 1, 2] as const) button(`LOD ${l}`, () => { lod = l; place(); });
  select(['neutral', 'effort', 'happy', 'angry', 'sad', 'shout'], 'neutral', (v) => people.forEach((p) => p.setExpression(v as Expression, 1)));
  button('Effort +', () => { effort = Math.min(1, effort + 0.25); place(); }); button('Effort -', () => { effort = Math.max(0, effort - 0.25); place(); });
  for (const c of ['wide', 'full', 'bust', 'face', 'legs', 'feet']) button(c, () => { look(c, sel); });
  let sel = 0;
  button('Suivant', () => { sel = (sel + 1) % people.length; look('bust', sel); });
  button('Demi-tour', () => { turn += 180; place(); });
}

async function start(): Promise<void> {
  factory.setQuality((q.get('quality') ?? 'high') as 'high');
  const t = performance.now();
  await factory.load();
  const loadMs = performance.now() - t;
  build(q.get('set') ?? 'line');
  Object.assign(window, { dev: { THREE, scene, camera, renderer, people: () => people, factory, controls, build, look, place, specs: () => specs } });
  const shot = q.has('shot');
  if (!shot) ui(); else for (const id of ['ui', 'info']) document.getElementById(id)!.style.display = 'none';
  const e = q.get('face');
  if (e) for (const p of people) p.freeze(e as Expression, num('amount', 1));
  let frames = 0;
  const draw = () => {
    for (const p of people) p.update();
    renderer.render(scene, camera);
    if (++frames === 2) document.title = 'ready';
    const s = people.reduce((a, p) => { const b = p.stats(); return { triangles: a.triangles + b.triangles, calls: a.calls + b.calls }; }, { triangles: 0, calls: 0 });
    (window as unknown as { stats: unknown }).stats = { load: Math.round(loadMs), build: (window as unknown as { buildMs: number }).buildMs, each: people.map((p) => p.stats()), textures: renderer.info.memory.textures };
    document.getElementById('info')!.textContent = `${people.length} athlètes, ${Math.round(s.triangles / people.length)} triangles et ${(s.calls / people.length).toFixed(1)} appels par athlète\nchargement ${loadMs.toFixed(0)} ms, création ${(window as unknown as { buildMs: number }).buildMs.toFixed(1)} ms`;
    if (!shot) requestAnimationFrame(draw); else if (frames < 2) requestAnimationFrame(draw);
  };
  draw();
}
start().catch((e) => { document.title = 'error'; console.error(e); });
