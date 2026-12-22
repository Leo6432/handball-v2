/**
 * Dev page of the hall (npx vite --config dev/arena.vite.config.ts, then http://localhost:5184/dev/arena.html).
 *
 * Keys: C next camera ; Q quality ; G goal of the home team ; H goal of the visitors ; I entrance of the players ; T time-out ; B shot into the net ; P pause
 *
 * Parameters:
 *   cam=tv|close|behind|player|keeper|goal|corner|above|floor|stand|crowd|bench|table|cube|roof|end|high|kop    pos=x,y,z  look=x,y,z  fov=30   any other place
 *   cap=13000  league=ehfcl|starligue|hbl|wc2027  seed=1  full=0.92 (attendance)  home=0..3 away=0..3 (teams of the tests)
 *   q=low|medium|high|ultra   direct=1 (canvas with its own depth buffer: 'low' draws directly)
 *   mood=play|goal|goalaway|intro|timeout|half|clap|miss     at=<seconds since the event>     focus=<metres> aperture=1
 *   net=<seconds>             a ball is thrown into the right goal this long ago
 *   t=<seconds>               reproducible picture: runs without drawing up to this time, draws, then sets window.shotReady
 *   people=0                  empty court    real=1  characters of the game when they exist
 *   off=ao,bloom,crowd,...    hides a part (names of the meshes)
 */
import * as THREE from 'three';
import { sampleConfig } from '../tests/fixtures/sample';
import { createArena } from '../src/render/arena';
import { createPostFx } from '../src/render/post';
import { loadAnimations } from '../src/render/anim/animator';
import type { Quality } from '../src/shared/contracts';
import { Act } from '../src/shared/actions';
import { SKIN_BONES } from '../src/shared/skeleton';
import { createFrame } from '../src/shared/frame';
import { Phase, Stance } from '../src/shared/types';
import type { FrameState, MatchEvent } from '../src/shared/types';
import type { Animator, AnimContext, Rig } from '../src/render/types';
import { Mannequins, rigOf } from './arena.people';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const vec3 = (k: string) => (q.has(k) ? new THREE.Vector3(...(q.get(k)!.split(',').map(Number) as [number, number, number])) : null);
if (q.has('bare')) document.body.classList.add('bare');

const canvas = document.getElementById('view') as HTMLCanvasElement, info = document.getElementById('info')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, depth: q.has('direct'), powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.info.autoReset = false;

const match = sampleConfig({ home: num('home', 0), away: num('away', 1), seed: num('seed', 1) });
const [home, away] = match.teams;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#05070b');
const camera = new THREE.PerspectiveCamera(30, 1, 0.12, 160);

/* ---------------- match of puppets ---------------- */

const frame: FrameState = createFrame();
/** x forward, z: places of an attack on the right goal */
const PLACES: [number, number, number, number, number][] = [
  // x, z, vx, vz, yaw
  [-18.6, 0.2, 0, 0, 0], [16.2, -8.4, 0.4, 0.6, 0.6], [9.4, -5.2, 2.2, 0.8, 0.3], [8.1, 0.4, 1.4, 0.2, 0.1], [9.9, 5.4, 2.6, -1.2, -0.4], [16.6, 8.3, 0.3, -0.5, -0.8], [13.4, 1.1, 0, 0.2, 2.6],
  [19.3, 0.3, 0, 0, Math.PI], [15.2, -6.1, 0, 0, 2.9], [13.4, -3.3, 0.4, 0, 2.9], [12.6, -0.6, -0.4, 0, Math.PI], [12.9, 2.6, -0.6, 0.3, 3.3], [13.9, 4.9, 0, 0, 3.5], [15.8, 6.6, 0, 0, 3.6],
];
frame.players.forEach((p, i) => {
  const [x, z, vx, vz, yaw] = PLACES[i], team = match.teams[p.side], s = team.squad[i % 7];
  Object.assign(p, { pid: team.lineup[p.pos] ?? s.pid, num: s.num, on: true, x, z, vx, vz, wx: vx, wz: vz, yaw, stance: i % 7 === 0 ? Stance.Keeper : p.side ? (i > 8 && i < 13 ? Stance.DefenceHigh : Stance.Defence) : Stance.Attack, lx: 8.6, ly: 1.4, lz: 0.4 });
});
Object.assign(frame.referees[0], { x: 5.6, z: -6.6, yaw: 0.6 }); Object.assign(frame.referees[1], { x: 21.4, z: 3.6, yaw: 2.6 });
Object.assign(frame.ball, { x: 8.6, y: 1.5, z: 0.6, state: 'held', owner: 3 });
frame.players[3].ball = true; frame.possession = 0;
frame.phase = Phase.Play; frame.clock = { period: 2, seconds: 1284, running: true };
frame.teams[0].score = 24; frame.teams[1].score = 23;
frame.teams[1].suspensions = [{ pid: away.squad[9].pid, num: away.squad[9].num, left: 87 }];

const events: MatchEvent[] = [];
function mood(name: string): void {
  if (name === 'goal' || name === 'goalaway') {
    const side = name === 'goal' ? 0 : 1, team = match.teams[side];
    frame.teams[side].score++; frame.phase = Phase.Goal; frame.phaseT = 0;
    events.push({ tick: frame.tick, type: 'goal', side, pid: team.lineup.RB, value: 104, x: side ? -20 : 20, y: 1.2, z: 0.6, data: { zone: 'neuf', act: Act.None, xg: 0.4, count: 6, score: [frame.teams[0].score, frame.teams[1].score] } });
  } else if (name === 'intro') {
    frame.phase = Phase.Intro; frame.phaseT = 0; frame.clock = { period: 1, seconds: 0, running: false }; frame.teams[0].score = frame.teams[1].score = 0; frame.teams[1].suspensions = [];
    frame.players.forEach((p, i) => Object.assign(p, { x: (p.side ? 1 : -1) * (1.6 + (i % 7) * 1.15), z: -1.6, vx: 0, vz: 0, wx: 0, wz: 0, yaw: Math.PI / 2, stance: Stance.Relaxed, ball: false }));
    Object.assign(frame.referees[0], { x: -0.45, z: -1.6, yaw: Math.PI / 2 }); Object.assign(frame.referees[1], { x: 0.45, z: -1.6, yaw: Math.PI / 2 });
    Object.assign(frame.ball, { x: 0, y: 0.0945, z: 0, state: 'dead', owner: -1 });
  } else if (name === 'timeout') { frame.phase = Phase.Timeout; frame.phaseT = 0; events.push({ tick: 0, type: 'timeout', side: 0 }); }
  else if (name === 'half') { frame.phase = Phase.HalfTime; frame.phaseT = 0; events.push({ tick: 0, type: 'buzzer' }); }
  else if (name === 'miss') events.push({ tick: 0, type: 'save', side: 1, pid: away.lineup.GK, other: home.lineup.RB, data: { hold: false } });
  else if (name === 'clap') { frame.phase = Phase.Play; frame.clock.seconds = 1740; }
}

/* ---------------- cameras ---------------- */

interface View { p: [number, number, number]; to: [number, number, number]; fov: number; }
const VIEWS: Record<string, View> = {
  tv: { p: [1.5, 9.2, 22.5], to: [11.5, 0.7, 0.3], fov: 25 }, close: { p: [8.5, 5.4, 15.9], to: [12.5, 1.1, 0], fov: 30 }, wide: { p: [0, 10.5, 24], to: [0, 0.2, -1.5], fov: 48 },
  behind: { p: [0.5, 4.3, 0.6], to: [16, 0.9, 0], fov: 44 }, player: { p: [4.4, 2.3, 0.9], to: [14, 1.3, 0], fov: 56 }, keeper: { p: [23.1, 2.35, 0], to: [12, 1.1, 0], fov: 60 },
  goal: { p: [15.2, 1.7, 3.2], to: [20.4, 1.0, 0], fov: 42 }, backgoal: { p: [22.9, 1.5, 2.6], to: [17, 1.1, -0.6], fov: 55 }, corner: { p: [-20, 8.5, 17], to: [6, 0, -4], fov: 50 },
  above: { p: [16, 8.8, 0.5], to: [18, 0, 0], fov: 60 }, floor: { p: [6.4, 0.5, 4.2], to: [12.4, 0.9, -0.6], fov: 40 }, lines: { p: [11.5, 1.6, 3.6], to: [14, 0, 0.2], fov: 45 },
  stand: { p: [2, 2.6, -8], to: [-1, 3.4, -20], fov: 48 }, crowd: { p: [0, 9.2, 22.5], to: [6, 5.5, -20], fov: 16 }, kop: { p: [-14, 3, 3], to: [-30, 5, -4], fov: 45 },
  bench: { p: [1.5, 2.4, 6.4], to: [-7.4, 0.6, 12.4], fov: 42 }, table: { p: [0.6, 1.9, 7.8], to: [0, 0.8, 12.3], fov: 46 }, cube: { p: [2, 1.8, 10], to: [0, 12, -2], fov: 42 },
  roof: { p: [-6, 1.8, 9], to: [6, 15, -12], fov: 62 }, end: { p: [-16, 6.5, 0], to: [20, 2.2, 0], fov: 46 }, high: { p: [30, 17, 30], to: [-3, 0, -3], fov: 60 }, far: { p: [0, 4, -11.5], to: [0, 5, 20], fov: 62 },
};
const order = Object.keys(VIEWS);
let view = q.get('cam') ?? 'tv';
const follow = { x: 0, t: 0 };
function place(time: number): void {
  const v = VIEWS[view] ?? VIEWS.tv;
  camera.position.set(...v.p);
  const to = vec3('look') ?? new THREE.Vector3(...v.to), p = vec3('pos');
  if (p) camera.position.copy(p);
  else if (view === 'tv' && !q.has('t')) { follow.x = Math.sin(time * 0.3) * 11; camera.position.x = follow.x * 0.14; to.x = follow.x; } // moving point
  camera.fov = num('fov', v.fov);
  camera.updateProjectionMatrix();
  camera.lookAt(to);
  camera.updateMatrixWorld();
}

/* ---------------- start ---------------- */

const arena = createArena(renderer), post = createPostFx(renderer);
let quality = (q.get('q') ?? 'high') as Quality;
arena.setQuality(quality); post.setQuality(quality);
const size = () => { post.setSize(innerWidth, innerHeight, Math.min(2, num('ratio', devicePixelRatio))); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
size(); addEventListener('resize', size);

const t0 = performance.now();
await arena.load({ home: home.team, away: away.team, homeKit: home.kit, awayKit: away.kit, league: q.get('league') ?? 'ehfcl', capacity: num('cap', 13000), attendance: num('full', 0.92), seed: num('seed', 1) });
const loading = Math.round(performance.now() - t0);
scene.add(arena.group);
scene.environment = arena.environment;

const people: { animator: Animator; bones: Float32Array; rig: Rig; clip?: string; at?: number[] }[] = [];
let bodies: Mannequins | null = null;
const context: AnimContext = { ball: frame.ball, players: frame.players, time: 0, detail: true };
const ball = new THREE.Mesh(new THREE.SphereGeometry(0.0945, 24, 16), new THREE.MeshStandardMaterial({ color: '#e8d23a', roughness: 0.6 }));
ball.castShadow = true; scene.add(ball);
if (q.get('people') !== '0') {
  const factory = await loadAnimations();
  const outfits = [];
  const skins = ['#c68f6e', '#8d5a3c', '#d9a583', '#5c3a28', '#cf9b7a'];
  for (let i = 0; i < 16; i++) {
    const rig = rigOf(i < 14 ? [1.96, 1.84, 1.95, 1.88, 1.94, 1.83, 1.97][i % 7] : 1.82);
    const kit = i > 13 ? null : i % 7 === 0 ? match.teams[i < 7 ? 0 : 1].gkKit : match.teams[i < 7 ? 0 : 1].kit;
    people.push({ animator: factory(rig, i % 7 === 4 || i % 7 === 5 ? 'L' : 'R'), bones: new Float32Array(SKIN_BONES.length * 16), rig });
    outfits.push({ shirt: kit?.shirt ?? '#e6d21c', shorts: kit?.shorts ?? '#15161a', skin: skins[i % 5] });
  }
  arena.benchSeats.forEach((seats, side) => seats.slice(0, 9).forEach((at, i) => {
    const rig = rigOf(1.9);
    people.push({ animator: factory(rig, 'R'), bones: new Float32Array(SKIN_BONES.length * 16), rig, clip: i % 3 ? 'sit_1' : 'sit_2', at });
    outfits.push({ shirt: match.teams[side].kit.shirt, shorts: match.teams[side].kit.shorts, skin: skins[(i * 3) % 5] });
  }));
  arena.coachSpots.forEach((at, i) => { const rig = rigOf(1.8); people.push({ animator: factory(rig, 'R'), bones: new Float32Array(SKIN_BONES.length * 16), rig, clip: i ? 'coach_arms' : 'coach_idle', at }); outfits.push({ shirt: '#1c2230', shorts: '#23262e', skin: skins[i] }); });
  bodies = new Mannequins(outfits, people.map((p) => p.bones), people.map((p) => p.rig));
  scene.add(bodies.mesh);
}
const hidden = (q.get('off') ?? '').split(',').filter(Boolean);
if (hidden.length) scene.traverse((o) => { if (hidden.includes(o.name)) o.visible = false; });

/* ---------------- life ---------------- */

let time = 0;
const shot = { t: -1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
function shoot(): void { Object.assign(shot, { t: 0, x: 15, y: 1.6, z: 0.9, vx: 27, vy: -0.6, vz: -1.6 }); }
function fly(dt: number): void {
  if (shot.t < 0) return;
  shot.t += dt;
  // soft wall of the simulation
  const deep = shot.x - 20 - 0.95;
  if (deep > 0) { shot.vx += (-deep * 900 - shot.vx * 10) * dt; shot.vy *= 1 - 5 * dt; shot.vz *= 1 - 5 * dt; if (shot.vx < 0) shot.vx = Math.max(shot.vx, -2.2); }
  shot.vy -= 9.81 * dt; shot.x += shot.vx * dt; shot.y += shot.vy * dt; shot.z += shot.vz * dt;
  if (shot.y < 0.0945) { shot.y = 0.0945; shot.vy = Math.abs(shot.vy) * 0.6; shot.vx *= 0.8; shot.vz *= 0.8; }
  if (shot.t > 1.2) { shot.vx *= 0.96; shot.vz *= 0.96; }
  Object.assign(frame.ball, { x: shot.x, y: shot.y, z: shot.z, vx: shot.vx, vy: shot.vy, vz: shot.vz, owner: -1, state: 'air' }); frame.players[3].ball = false;
}
const cpu = { update: 0, prepare: 0, n: 0 };
function step(dt: number): void {
  time += dt; frame.tick += Math.round(dt * 60); frame.phaseT += dt; context.time = time;
  if (frame.clock.running) frame.clock.seconds += dt * 4;
  for (const s of frame.teams[1].suspensions) s.left = Math.max(0, s.left - dt * 4);
  fly(dt);
  if (people.length) {
    people.forEach((p, i) => {
      if (i < 14) p.animator.update(frame.players[i], context, dt, p.bones);
      else if (i < 16) p.animator.updateReferee(frame.referees[i - 14], context, dt, p.bones);
      else p.animator.playClip(p.clip!, p.at![0], p.at![1], p.at![2] - (p.clip!.startsWith('sit') ? 0.35 : 0), p.at![3], dt, p.bones);
    });
    const hand = new THREE.Vector3();
    if (shot.t < 0 && people[3].animator.heldBall(hand)) Object.assign(frame.ball, { x: hand.x, y: hand.y, z: hand.z });
  }
  ball.position.set(frame.ball.x, frame.ball.y, frame.ball.z);
  place(time);
  const a = performance.now();
  arena.touchNet(frame.ball.x, frame.ball.y, frame.ball.z, frame.ball.vx, frame.ball.vy, frame.ball.vz);
  arena.update(frame, events, dt, camera);
  cpu.update += performance.now() - a; cpu.n++;
  events.length = 0;
}
function draw(dt: number): void {
  bodies?.update();
  renderer.info.reset();
  post.setFocus(q.has('focus') ? num('focus', 8) : null, num('aperture', 1));
  const a = performance.now();
  arena.prepare(renderer, scene, camera);
  cpu.prepare = performance.now() - a;
  post.render(scene, camera, dt);
}
const describe = () => `${view} ${quality}  load ${loading} ms  calls ${renderer.info.render.calls}  triangles ${Math.round(renderer.info.render.triangles / 1000)}k  textures ${renderer.info.memory.textures}  geometries ${renderer.info.memory.geometries}  programs ${renderer.info.programs?.length}  update ${(cpu.update / Math.max(1, cpu.n)).toFixed(2)} ms  prepare ${cpu.prepare.toFixed(1)} ms`;
Object.assign(window, { describe, arena, renderer, scene, camera, post, THREE });

if (q.has('t')) {
  const moment = q.get('mood') ?? 'play', at = num('at', 1), end = num('t', 2), net = num('net', -1);
  let done = false, thrown = false;
  for (let t = 0; t < end; t += 1 / 30) {
    if (!done && t >= end - at) { mood(moment); done = true; }
    if (net >= 0 && !thrown && t >= end - net) { shoot(); thrown = true; }
    step(1 / 30);
  }
  // the first images also load the ambient occlusion
  for (let i = 0; i < 3; i++) { draw(1 / 30); await new Promise((r) => setTimeout(r, i ? 60 : 900)); }
  draw(1 / 30);
  info.textContent = describe();
  Object.assign(window, { shotReady: true, step: (s: number) => { for (let t = 0; t < s; t += 1 / 30) step(1 / 30); draw(1 / 30); info.textContent = describe(); } });
} else {
  let last = performance.now(), paused = false;
  addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'c') view = order[(order.indexOf(view) + 1) % order.length];
    if (k === 'q') { const list: Quality[] = ['low', 'medium', 'high', 'ultra']; quality = list[(list.indexOf(quality) + 1) % 4]; arena.setQuality(quality); post.setQuality(quality); }
    if (k === 'g') mood('goal'); if (k === 'h') mood('goalaway'); if (k === 'i') mood('intro'); if (k === 't') mood('timeout'); if (k === 'b') shoot(); if (k === 'p') paused = !paused;
  });
  const loop = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!paused) step(dt);
    draw(dt);
    info.textContent = describe();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
