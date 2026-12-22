/**
 * Top view of a running match, to check the shapes, the runs and the rules without the 3D view.
 *
 * URL: ?seed=3 &teams=0,1 (index or id of the fictional teams) &half=1800 (real seconds of a half) &t=65 (starts at this
 * instant) &speed=2 &crop=1 (half court around the ball) &tasks=1 (task of each brain) &pause=1.
 * tools/sim/film.mjs drives the page through `window.sim`.
 */
import { Act } from '../src/shared/actions';
import { arcPoint } from '../src/shared/court';
import { Phase } from '../src/shared/types';
import type { MatchEvent } from '../src/shared/types';
import { Match } from '../src/sim/match';
import { sampleConfig, sampleDatabase } from '../tests/fixtures/sample';

const params = new URLSearchParams(location.search);
const number = (key: string, value: number) => Number(params.get(key) ?? value);
const input = (id: string) => document.getElementById(id) as HTMLInputElement;

const options = { seed: number('seed', 3), half: number('half', 1800), teams: params.get('teams') ?? '0,1', crop: params.has('crop'), tasks: params.has('tasks') };
const COLORS = ['#3d8bff', '#ff5a4d'], KEEPERS = ['#8bd13f', '#b07cff'];
/** ticks of history drawn behind the players and the ball */
const TRAIL = 75;
const HIDDEN = new Set(['step', 'contact', 'dribble', 'bounce', 'phase']);

/* ------------------------------------------------------------------ */
/* Match                                                               */
/* ------------------------------------------------------------------ */

interface Past { x: number[]; z: number[]; }

let match: Match;
let trails: Past[] = [];
let log: MatchEvent[] = [];

function teamIndex(text: string, db: ReturnType<typeof sampleDatabase>): number {
  const byId = db.teams.findIndex((t) => t.id === text);
  return byId >= 0 ? byId : Math.min(db.teams.length - 1, Math.max(0, Number(text) || 0));
}

function restart(): void {
  const db = sampleDatabase(), [home, away] = options.teams.split(',').map((t) => teamIndex(t.trim(), db));
  match = new Match(sampleConfig({ db, home, away, seed: options.seed, halfSeconds: options.half }));
  match.skipIntro();
  trails = Array.from({ length: 15 }, () => ({ x: [], z: [] }));
  log = [];
}

function tick(): void {
  match.step([]);
  log.push(...match.drainEvents());
  const f = match.frame;
  for (let i = 0; i < 15; i++) {
    const p = i < 14 ? f.players[i] : f.ball, t = trails[i];
    t.x.push(p.x); t.z.push(p.z);
    if (t.x.length > TRAIL) { t.x.shift(); t.z.shift(); }
  }
}

function seek(t: number): void {
  if (t * 60 < match.frame.tick) restart();
  while (match.frame.tick < t * 60 && !match.result) tick();
}

/* ------------------------------------------------------------------ */
/* Drawing                                                             */
/* ------------------------------------------------------------------ */

interface Box { x: number; y: number; w: number; h: number; }

/** Draws the present instant in a rectangle of the canvas. The camera side (+z) is at the bottom, x to the right. */
function draw(c: CanvasRenderingContext2D, box: Box, crop: boolean, tasks: boolean): void {
  const f = match.frame, w = match.world, head = 15;
  const end = f.ball.x >= 0 ? 1 : -1;
  const x0 = crop ? (end > 0 ? -1.5 : -22.5) : -22.5, x1 = crop ? (end > 0 ? 22.5 : 1.5) : 22.5, z0 = -11.6, z1 = 11.6;
  const k = Math.min(box.w / (x1 - x0), (box.h - head) / (z1 - z0));
  const ox = box.x + (box.w - k * (x1 - x0)) / 2, oy = box.y + head;
  const X = (x: number) => ox + (x - x0) * k, Y = (z: number) => oy + (z - z0) * k;
  c.save();
  c.beginPath(); c.rect(box.x, box.y, box.w, box.h); c.clip();
  c.fillStyle = '#1b2029'; c.fillRect(box.x, box.y, box.w, box.h);
  court(c, X, Y, k);

  const flight = w.ball.flight;
  c.lineWidth = 1;
  for (let i = 0; i < 15; i++) trail(c, trails[i], X, Y, i === 14 ? '#ffb02e' : COLORS[i < 7 ? 0 : 1]);
  if (flight) {
    c.strokeStyle = flight.kind === 'shot' ? '#ffffff' : '#ffd98a';
    c.setLineDash([4, 3]);
    c.beginPath(); c.moveTo(X(flight.x0), Y(flight.z0)); c.lineTo(X(flight.x), Y(flight.z)); c.stroke();
    c.setLineDash([]);
  }
  for (let i = 0; i < 14; i++) player(c, i, X, Y, k, tasks);
  for (const r of f.referees) { c.fillStyle = '#e8e8e8'; c.beginPath(); c.arc(X(r.x), Y(r.z), 0.22 * k, 0, 7); c.fill(); }

  const b = f.ball, r = Math.max(2.5, 0.16 * k * (1 + b.y * 0.35));
  c.fillStyle = b.shot ? '#ffffff' : '#ffa51e'; c.strokeStyle = '#000'; c.lineWidth = 1;
  c.beginPath(); c.arc(X(b.x), Y(b.z), r, 0, 7); c.fill(); c.stroke();
  c.fillStyle = '#ffd98a'; c.font = '9px system-ui'; c.textAlign = 'left';
  c.fillText(b.y.toFixed(1), X(b.x) + r + 2, Y(b.z) - r);

  header(c, box);
  c.restore();
}

function court(c: CanvasRenderingContext2D, X: (x: number) => number, Y: (z: number) => number, k: number): void {
  c.fillStyle = '#28455c'; c.fillRect(X(-20), Y(-10), 40 * k, 20 * k);
  const p = { x: 0, z: 0 };
  for (const end of [-1, 1]) {
    for (const [radius, dash] of [[6, false], [9, true]] as const) {
      c.beginPath();
      for (let i = 0; i <= 60; i++) { arcPoint(end, radius, i / 30 - 1, p); c.lineTo(X(p.x), Y(Math.max(-10, Math.min(10, p.z)))); }
      if (!dash) { c.fillStyle = '#35607f'; c.fill(); }
      c.setLineDash(dash ? [5, 4] : []);
      c.strokeStyle = '#d5dde6'; c.lineWidth = 1; c.stroke();
      c.setLineDash([]);
    }
    line(c, X(13 * end), Y(-0.5), X(13 * end), Y(0.5));
    line(c, X(16 * end), Y(-0.08), X(16 * end), Y(0.08));
    c.strokeStyle = '#ffffff'; c.lineWidth = 2;
    c.strokeRect(Math.min(X(20 * end), X(21.1 * end)), Y(-1.5), 1.1 * k, 3 * k);
  }
  c.strokeStyle = '#d5dde6'; c.lineWidth = 1;
  c.strokeRect(X(-20), Y(-10), 40 * k, 20 * k);
  line(c, X(0), Y(-10), X(0), Y(10));
}

function line(c: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
}

function trail(c: CanvasRenderingContext2D, t: Past, X: (x: number) => number, Y: (z: number) => number, color: string): void {
  c.strokeStyle = color; c.globalAlpha = 0.55; c.lineWidth = 1.2;
  c.beginPath();
  for (let i = 0; i < t.x.length; i++) c.lineTo(X(t.x[i]), Y(t.z[i]));
  c.stroke();
  c.globalAlpha = 1;
}

function player(c: CanvasRenderingContext2D, i: number, X: (x: number) => number, Y: (z: number) => number, k: number, tasks: boolean): void {
  const p = match.frame.players[i];
  if (!p.on) return;
  const x = X(p.x), y = Y(p.z), r = Math.max(5, 0.36 * k);
  c.strokeStyle = 'rgba(255,255,255,0.45)'; c.lineWidth = 1;
  line(c, x, y, X(p.x + p.wx * 0.25), Y(p.z + p.wz * 0.25));
  c.fillStyle = p.pos === 'GK' ? KEEPERS[i < 7 ? 0 : 1] : COLORS[i < 7 ? 0 : 1];
  c.globalAlpha = p.y > 0.02 ? 0.65 : 1;
  c.beginPath(); c.arc(x, y, r * (1 + p.y * 0.4), 0, 7); c.fill();
  c.globalAlpha = 1;
  c.strokeStyle = p.ball ? '#ffb02e' : p.contact >= 0 ? '#111' : 'rgba(0,0,0,0.5)'; c.lineWidth = p.ball ? 2.5 : 1; c.stroke();
  c.strokeStyle = '#ffffff'; c.lineWidth = 2;
  line(c, x + Math.cos(p.yaw) * r * 0.55, y + Math.sin(p.yaw) * r * 0.55, x + Math.cos(p.yaw) * r * 1.7, y + Math.sin(p.yaw) * r * 1.7);
  c.fillStyle = '#fff'; c.font = `bold ${Math.max(8, r)}px system-ui`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(p.pos, x, y);
  c.textBaseline = 'alphabetic'; c.font = '9px system-ui';
  if (p.act !== Act.None) { c.fillStyle = '#ffffff'; c.fillText(Act[p.act], x, y - r - 3); }
  if (tasks) { c.fillStyle = '#9fb4c9'; c.fillText(match.world.athletes[i].mind.task, x, y + r + 9); }
}

function header(c: CanvasRenderingContext2D, box: Box): void {
  const f = match.frame, w = match.world, s = f.clock.seconds;
  const mm = `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const last = log.filter((e) => !HIDDEN.has(e.type)).slice(-3).map((e) => `${e.type}${typeof e.data === 'string' && e.data ? `(${e.data})` : ''}`).join(' ');
  c.fillStyle = '#0d1016'; c.fillRect(box.x, box.y, box.w, 14);
  c.fillStyle = '#e8edf4'; c.font = '10px ui-monospace, monospace'; c.textAlign = 'left';
  c.fillText(`${(f.tick / 60).toFixed(2)}s  P${f.clock.period} ${mm}  ${f.teams[0].score}-${f.teams[1].score}  ${Phase[f.phase]}  att ${w.attack.side} ${w.attack.t.toFixed(1)}s${w.attack.fast ? ' fast' : ''}${f.passive ? ` passive ${f.passive}` : ''}  ${last}`, box.x + 4, box.y + 10);
}

/* ------------------------------------------------------------------ */
/* Contact sheets for tools/sim/film.mjs                                */
/* ------------------------------------------------------------------ */

const attackStarts: number[] = [];

/** Runs forward until the wanted attack or event; returns its first and last instants in seconds. */
function find(kind: 'attack' | string, index: number): [number, number] {
  restart();
  let n = 0, side: number = -1, start = 0;
  attackStarts.length = 0;
  while (!match.result) {
    tick();
    const t = match.frame.tick / 60, k = match.world.attack.side;
    if (kind === 'attack') {
      if (k === side) continue;
      if (side >= 0 && n === index) return [start, t + 0.3];
      if (k >= 0) { n++; start = t; attackStarts.push(t); }
      side = k;
    } else if (log.length) {
      for (const e of log) if (e.type === kind && ++n === index) return [Math.max(0, t - 4), t + 0.5];
      log.length = 0;
    }
  }
  return [0, 0];
}

function sheet(times: number[], cols: number, width: number, crop: boolean, tasks: boolean): string {
  const canvas = document.createElement('canvas'), rows = Math.ceil(times.length / cols);
  const height = Math.round(crop ? (width * 23.2) / 24 : (width * 23.2) / 45) + 15;
  canvas.width = cols * (width + 6); canvas.height = rows * (height + 6);
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#000'; c.fillRect(0, 0, canvas.width, canvas.height);
  times.forEach((t, i) => {
    seek(t);
    draw(c, { x: (i % cols) * (width + 6), y: Math.floor(i / cols) * (height + 6), w: width, h: height }, crop, tasks);
  });
  return canvas.toDataURL('image/png');
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

const view = document.getElementById('view') as HTMLCanvasElement;
const logBox = document.getElementById('log')!;
const speed = document.getElementById('speed') as HTMLSelectElement;
let paused = params.has('pause'), before = performance.now(), debt = 0;

function render(): void {
  const ratio = window.devicePixelRatio || 1;
  const width = Math.round(view.clientWidth * ratio), height = Math.round(view.clientHeight * ratio);
  if (view.width !== width || view.height !== height) { view.width = width; view.height = height; }
  draw(view.getContext('2d')!, { x: 0, y: 0, w: width, h: height }, options.crop, options.tasks);
  const name = (pid?: string) => (pid ? (match.config.teams.flatMap((t) => t.squad).find((s) => s.pid === pid)?.num ?? '') : '');
  logBox.textContent = log.filter((e) => !HIDDEN.has(e.type)).slice(-60).reverse()
    .map((e) => `${(e.tick / 60).toFixed(1).padStart(7)} ${e.side ?? ' '} ${String(name(e.pid)).padStart(3)} ${e.type} ${e.value?.toFixed(1) ?? ''} ${typeof e.data === 'string' ? e.data : ''}`).join('\n');
  if (document.activeElement !== input('time')) input('time').value = (match.frame.tick / 60).toFixed(0);
}

function loop(now: number): void {
  const elapsed = Math.min(0.1, (now - before) / 1000);
  before = now;
  if (!paused) {
    debt += elapsed * 60 * Number(speed.value);
    while (debt >= 1) { tick(); debt--; }
    render();
  }
  requestAnimationFrame(loop);
}

function change(apply: () => void): void {
  const t = match.frame.tick / 60;
  apply();
  restart();
  seek(t);
  render();
}

input('seed').value = String(options.seed);
input('teams').value = options.teams;
input('half').value = String(options.half);
input('crop').checked = options.crop;
input('tasks').checked = options.tasks;
speed.value = params.get('speed') ?? '1';
input('play').textContent = paused ? 'Play' : 'Pause';
input('play').onclick = () => { paused = !paused; input('play').textContent = paused ? 'Play' : 'Pause'; };
input('step').onclick = () => { paused = true; input('play').textContent = 'Play'; tick(); render(); };
input('time').onchange = () => { seek(Number(input('time').value)); render(); };
input('seed').onchange = () => change(() => { options.seed = Number(input('seed').value); });
input('teams').onchange = () => change(() => { options.teams = input('teams').value; });
input('half').onchange = () => change(() => { options.half = Number(input('half').value); });
input('crop').onchange = () => { options.crop = input('crop').checked; render(); };
input('tasks').onchange = () => { options.tasks = input('tasks').checked; render(); };
document.getElementById('bar')!.onsubmit = (e) => e.preventDefault();

restart();
seek(number('t', 0));
render();
requestAnimationFrame(loop);
Object.assign(window, { sim: { seek, find, sheet, render } });
