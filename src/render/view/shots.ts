/**
 * Pictures of the television direction: close-ups, line-ups, benches and the angles of the replays. A shot chooses its place when it
 * begins (free line of sight, faces towards the lens), then follows its subject with the hand of an operator.
 */
import * as THREE from 'three';
import { COURT } from '../../shared/constants';
import { clamp, clamp01, lerp, segmentDistance, smooth, wrapAngle } from '../../shared/math';
import type { FrameState } from '../../shared/types';
import { aimAt, createPose, fovForHeight, fovOfTan, Spring, sway, tanHalf } from './framing';
import type { CameraPose } from './framing';

/** what a shot can ask about the people of the hall */
export interface Cast {
  head(id: number | string, out: THREE.Vector3): boolean;
  place(id: number | string): { x: number; y: number; z: number } | null;
}

export interface ShotContext {
  frame: FrameState;
  cast: Cast;
  aspect: number;
  /** no movement of the hand (setting for people who are sensitive to motion) */
  calm: boolean;
}

export interface Shot {
  readonly name: string;
  /** first image: takes its place */
  start(c: ShotContext): void;
  /** `t` = seconds since the start of the shot, `dt` = real time of this image */
  update(c: ShotContext, t: number, dt: number): CameraPose;
  /** somebody has stood between the lens and the subject for a moment: time to show something else */
  readonly spoiled?: boolean;
}

/** limits of the zone where a camera may stand: in front of the boards */
const EDGE_X = 22.6, EDGE_Z = 11.7;

const v = new THREE.Vector3();

/** how much the athletes hide a point seen from a camera: 0 = free line of sight */
export function hidden(frame: FrameState, x: number, y: number, z: number, tx: number, ty: number, tz: number, except: readonly number[]): number {
  let cost = 0;
  for (const p of frame.players) {
    if (!p.on || except.includes(p.slot)) continue;
    const s = segmentDistance(p.x, p.z, x, z, tx, tz);
    if (s.t < 0.02) { if (Math.hypot(p.x - x, p.z - z) < 1.1) cost += 2; continue; }
    if (s.t > 0.98 || lerp(y, ty, s.t) > p.y + 2.05) continue;
    cost += clamp01((0.62 - s.d) / 0.35) * (1.2 - s.t * 0.4);
  }
  for (const r of frame.referees) {
    const s = segmentDistance(r.x, r.z, x, z, tx, tz);
    if (s.t > 0.02 && s.t < 0.98) cost += clamp01((0.6 - s.d) / 0.35) * 0.8;
  }
  return cost;
}

/**
 * How much people between the lens and the subject fill the picture, now and a moment later. `half` = half of the width of the picture
 * at one metre. Somebody close to the lens is worse than somebody close to the subject.
 */
function clutter(frame: FrameState, x: number, z: number, tx: number, tz: number, half: number, except: readonly number[]): number {
  const d = Math.max(0.1, Math.hypot(tx - x, tz - z)), ux = (tx - x) / d, uz = (tz - z) / d;
  let cost = 0;
  const body = (px: number, pz: number) => {
    const along = (px - x) * ux + (pz - z) * uz, across = Math.abs((pz - z) * ux - (px - x) * uz);
    if (along > -0.4 && along < d * 0.86 && across < Math.max(0, along) * half + 0.5) cost += clamp01(1.25 - along / (d * 0.86)) * 0.45;
  };
  for (const p of frame.players) if (p.on && !except.includes(p.slot)) for (const t of [0, 0.8, 1.7]) body(p.x + p.vx * t, p.z + p.vz * t);
  for (const r of frame.referees) for (const t of [0, 1.2]) body(r.x + r.vx * t, r.z + r.vz * t);
  return cost;
}

/** counts the time during which a subject is hidden */
class Patience {
  private time = 0;
  reset(): void { this.time = 0; }
  update(blocked: boolean, dt: number): void { this.time = blocked ? this.time + dt : Math.max(0, this.time - dt * 0.5); }
  get over(): boolean { return this.time > 0.3; }
}

/** smooth point followed by the lens */
class Follow {
  private readonly sx = new Spring();
  private readonly sy = new Spring();
  private readonly sz = new Spring();
  readonly at = new THREE.Vector3();
  set(x: number, y: number, z: number): void { this.sx.set(x); this.sy.set(y); this.sz.set(z); this.at.set(x, y, z); }
  step(x: number, y: number, z: number, omega: number, dt: number, omegaY = omega): THREE.Vector3 {
    return this.at.set(this.sx.step(x, omega, dt), this.sy.step(y, omegaY, dt), this.sz.step(z, omega, dt));
  }
}

/** movement of a camera on a shoulder; `k` = about one per cent of the picture */
function handheld(p: CameraPose, time: number, seed: number, k: number, calm: boolean): void {
  if (calm) return;
  const a = tanHalf(p.fov) * 0.012 * k;
  p.yaw += sway(time * 1.25, seed) * a; p.pitch += sway(time * 1.4, seed + 3) * a * 0.8; p.roll = sway(time * 0.8, seed + 7) * 0.004 * k;
}

/* ------------------------------------------------------------------ */
/* Close-ups                                                           */
/* ------------------------------------------------------------------ */

export interface CloseUpOptions {
  /** metres of the subject visible from the top to the bottom of the picture: 0.7 face, 1.4 bust, 2.4 whole body */
  height: number;
  /** slow zoom: final height / first height */
  push?: number;
  /** cameras at the edge of the court (long lens, far background) or near him (presentation) */
  near?: boolean;
  /** height of the lens; default 1.6 m */
  eye?: number;
  /** side of the face, radians around him; used by near shots */
  turn?: number;
  length?: number;
  aperture?: number;
}

/** face or bust of somebody (slot, pid, 'coach-0'...), chosen among the places where a real camera could stand */
export class CloseUp implements Shot {
  readonly name = 'closeUp';
  private readonly pose = createPose();
  private readonly look = new Follow();
  private readonly seed: number;
  private readonly from = new THREE.Vector3();
  /** the camera walks with somebody who moves (near shots) */
  private readonly walk = new Follow();
  private readonly first = new THREE.Vector3();
  private readonly patience = new Patience();
  private slot = -1;

  constructor(readonly who: number | string, private readonly o: CloseUpOptions) { this.seed = typeof who === 'number' ? who + 1 : 21; }

  private yaw(c: ShotContext): number | null {
    if (typeof this.who === 'number') return c.frame.players[this.who]?.yaw ?? null;
    const p = c.frame.players.find((q) => q.on && q.pid === this.who);
    return p ? p.yaw : null;
  }

  private subject(c: ShotContext): THREE.Vector3 {
    if (!c.cast.head(this.who, v)) v.set(0, 1.7, 0);
    return v;
  }

  start(c: ShotContext): void {
    const s = this.subject(c).clone();
    const yaw = this.yaw(c) ?? -Math.PI / 2;
    const slot = this.slot = typeof this.who === 'number' ? this.who : c.frame.players.findIndex((q) => q.on && q.pid === this.who);
    this.patience.reset();
    const eyeY = this.o.eye ?? 1.6;
    if (this.o.near) {
      const a = yaw + (this.o.turn ?? 0.35), d = clamp(this.o.height / 2 / tanHalf(27), 1.25, 4.5);
      this.from.set(s.x + Math.cos(a) * d, eyeY, s.z + Math.sin(a) * d);
    } else {
      let best = Infinity;
      const place = (x: number, z: number) => {
        const d = Math.hypot(x - s.x, z - s.z);
        const face = Math.abs(wrapAngle(Math.atan2(z - s.z, x - s.x) - yaw));
        const cost = Math.abs(d - 8.5) * 0.11 + (d < 3.2 ? 3 : 0) + Math.max(0, face - 0.45) * 1.25 + hidden(c.frame, x, eyeY, z, s.x, s.y - 0.15, s.z, [slot]) * 1.6 + clutter(c.frame, x, z, s.x, s.z, (this.o.height * c.aspect * 0.42) / d, [slot]);
        if (cost < best) { best = cost; this.from.set(x, eyeY, z); }
      };
      for (let x = -19; x <= 19; x += 2) { place(x, -EDGE_Z + 0.4); place(x, EDGE_Z - 0.9); }
      for (let z = -9; z <= 9; z += 2) { place(EDGE_X - 0.3, z); place(-EDGE_X + 0.3, z); }
    }
    this.look.set(s.x, s.y, s.z);
    this.walk.set(s.x, s.y, s.z);
    this.first.copy(s);
  }

  update(c: ShotContext, t: number, dt: number): CameraPose {
    const p = this.pose, s = this.subject(c);
    const near = !!this.o.near;
    const k = smooth(clamp01(t / (this.o.length ?? 4)));
    const height = this.o.height * lerp(1, this.o.push ?? 0.92, k);
    const at = this.look.step(s.x, s.y, s.z, near ? 7 : 6, dt, 5);
    p.x = this.from.x; p.y = this.from.y; p.z = this.from.z;
    if (near) {
      const w = this.walk.step(s.x, s.y, s.z, 3.5, dt);
      const ox = this.from.x - this.first.x, oz = this.from.z - this.first.z;
      p.x = w.x + ox * lerp(1, 0.94, k); p.z = w.z + oz * lerp(1, 0.94, k);
    }
    // eyes on the upper third
    const drop = height * 0.17;
    p.fov = clamp(fovForHeight(p, at.x, at.y, at.z, height), 3.5, 60);
    aimAt(p, at.x, at.y - drop, at.z);
    p.focus = Math.hypot(at.x - p.x, at.y - p.y, at.z - p.z);
    p.aperture = this.o.aperture ?? (near ? 1.1 : 1);
    handheld(p, t, this.seed, near ? 0.8 : 1.5, c.calm);
    this.patience.update(hidden(c.frame, p.x, p.y, p.z, s.x, s.y, s.z, [this.slot]) > 0.75, dt);
    return p;
  }

  get spoiled(): boolean { return this.patience.over; }
}

/** the `count` athletes who stand closest together: a team spread over the whole court makes an empty picture */
export function densest(frame: FrameState, slots: readonly number[], count: number): number[] {
  const on = slots.filter((s) => frame.players[s]?.on);
  if (on.length <= count) return on;
  let best = Infinity, group = on.slice(0, count);
  for (const s of on) {
    const a = frame.players[s];
    const near = on.map((o) => ({ o, d: Math.hypot(frame.players[o].x - a.x, frame.players[o].z - a.z) })).sort((x, y) => x.d - y.d).slice(0, count);
    const size = near.reduce((sum, n) => sum + n.d, 0);
    if (size < best) { best = size; group = near.map((n) => n.o); }
  }
  return group;
}

/** several people: a team that celebrates, a time-out; the frame contains them all */
export class GroupShot implements Shot {
  readonly name = 'group';
  private readonly pose = createPose();
  private readonly look = new Follow();
  private readonly size = new Spring(4);
  private angle = 0;
  private distance = 8;
  private slots: number[] = [];
  private who: readonly (number | string)[];
  private readonly patience = new Patience();

  /** `most`: largest half width of the picture in metres; `pick`: shows only so many athletes, those who are together at that moment */
  constructor(private readonly all: readonly (number | string)[], private readonly o: { eye: number; margin?: number; drift?: number; most?: number; aperture?: number; pick?: number }) { this.who = all; }

  private measure(c: ShotContext): { x: number; y: number; z: number; r: number } {
    let n = 0, x = 0, z = 0;
    for (const id of this.who) { const p = c.cast.place(id); if (p) { x += p.x; z += p.z; n++; } }
    if (!n) return { x: 0, y: 1, z: 0, r: 4 };
    x /= n; z /= n;
    let r = 0;
    for (const id of this.who) { const p = c.cast.place(id); if (p) r += Math.hypot(p.x - x, p.z - z); }
    return { x, y: 1.15, z, r: clamp((r / n) * 1.5 + 0.7, 1.2, this.o.most ?? 5) };
  }

  start(c: ShotContext): void {
    const slots = this.all.filter((w): w is number => typeof w === 'number');
    this.slots = this.o.pick ? densest(c.frame, slots, this.o.pick) : slots;
    this.who = [...this.slots, ...this.all.filter((w) => typeof w !== 'number')];
    const m = this.measure(c);
    let best = Infinity;
    this.patience.reset();
    this.distance = this.reach(m.r);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2, x = m.x + Math.cos(a) * this.distance, z = m.z + Math.sin(a) * this.distance;
      const out = Math.max(0, Math.abs(x) - EDGE_X) + Math.max(0, Math.abs(z) - EDGE_Z);
      const faces = this.who.reduce<number>((sum, id) => { const f = typeof id === 'number' ? c.frame.players[id] : null; return sum + (f ? Math.max(0, -Math.cos(a - f.yaw)) : 0); }, 0) / this.who.length;
      const cost = out * 0.7 + faces * 1.4 + clutter(c.frame, x, z, m.x, m.z, (m.r * 1.1) / this.distance, this.slots) * 1.3;
      if (cost < best) { best = cost; this.angle = a; }
    }
    this.look.set(m.x, m.y, m.z); this.size.set(m.r);
  }

  update(c: ShotContext, t: number, dt: number): CameraPose {
    const p = this.pose, m = this.measure(c);
    const at = this.look.step(m.x, m.y, m.z, 2.2, dt), r = this.size.step(m.r, 1.4, dt);
    const a = this.angle + (this.o.drift ?? 0.05) * t * (c.calm ? 0.4 : 1);
    this.distance = this.reach(r);
    p.x = clamp(at.x + Math.cos(a) * this.distance, -EDGE_X, EDGE_X); p.y = this.o.eye; p.z = clamp(at.z + Math.sin(a) * this.distance, -EDGE_Z, EDGE_Z);
    aimAt(p, at.x, at.y + 0.1, at.z);
    const d = Math.hypot(at.x - p.x, at.z - p.z);
    p.fov = clamp(fovOfTan(Math.max((r * (this.o.margin ?? 1.1)) / c.aspect, 1.25) / d), 12, 62);
    p.focus = d; p.aperture = this.o.aperture ?? 0.7;
    handheld(p, t, 11, 1.1, c.calm);
    // somebody who walks close in front of the lens
    this.patience.update(c.frame.players.some((q) => q.on && !this.slots.includes(q.slot) && Math.hypot(q.x - p.x, q.z - p.z) < 1.7 && (q.x - p.x) * (at.x - p.x) + (q.z - p.z) * (at.z - p.z) > 0), dt);
    return p;
  }

  private reach(r: number): number { return clamp(r * 2.6, 3.6, 13); }
  get spoiled(): boolean { return this.patience.over; }
}

/** the camera travels along the line of a team, face after face */
export class LineUp implements Shot {
  readonly name = 'lineUp';
  private readonly pose = createPose();
  private readonly eye = new Spring(1.7);
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private yaw = Math.PI / 2;

  constructor(private readonly slots: readonly number[], private readonly length: number, private readonly backwards: boolean) {}

  start(c: ShotContext): void {
    const list = this.slots.map((s) => c.frame.players[s]).filter((p) => p?.on);
    if (!list.length) return;
    // direction of the line = largest distance between two of them
    let far = -1;
    for (const p of list) for (const q of list) {
      const d = Math.hypot(p.x - q.x, p.z - q.z);
      if (d > far) { far = d; this.a.set(p.x, 0, p.z); this.b.set(q.x, 0, q.z); }
    }
    if ((this.a.x > this.b.x) !== this.backwards) { const t = this.a.clone(); this.a.copy(this.b); this.b.copy(t); }
    let cx = 0, sx = 0;
    for (const p of list) { cx += Math.cos(p.yaw); sx += Math.sin(p.yaw); }
    this.yaw = Math.atan2(sx, cx);
    this.eye.set(1.72);
  }

  update(c: ShotContext, t: number, dt: number): CameraPose {
    const p = this.pose, k = clamp01(t / this.length);
    const u = lerp(k, smooth(k), 0.5);
    const lx = this.b.x - this.a.x, lz = this.b.z - this.a.z, l = Math.hypot(lx, lz) || 1;
    const fx = Math.cos(this.yaw), fz = Math.sin(this.yaw);
    const s = lerp(-0.16, 0.82, u), away = 1.95;
    p.x = this.a.x + lx * s + fx * away; p.z = this.a.z + lz * s + fz * away; p.y = this.eye.step(1.7, 2, dt);
    // looks ahead along the line: the faces come into the light one after the other
    aimAt(p, this.a.x + lx * s + (lx / l) * 1.9 + fx * 0.05, 1.63, this.a.z + lz * s + (lz / l) * 1.9 + fz * 0.05);
    p.fov = 31; p.focus = 2.6; p.aperture = 1.15; p.roll = 0;
    handheld(p, t, 5, 0.6, c.calm);
    return p;
  }
}

/** crane or fixed wide picture: slow movement between two places */
export class Crane implements Shot {
  readonly name: string;
  private readonly pose = createPose();
  constructor(name: string, private readonly a: readonly number[], private readonly b: readonly number[], private readonly length: number) { this.name = name; }
  start(): void { /* its places are given */ }
  /** places: x, y, z of the camera, x, y, z of the point it looks at, field of view */
  update(c: ShotContext, t: number): CameraPose {
    const p = this.pose, k = smooth(clamp01(t / this.length)), m = (i: number) => lerp(this.a[i], this.b[i], k);
    p.x = m(0); p.y = m(1); p.z = m(2);
    aimAt(p, m(3), m(4), m(5));
    p.fov = m(6) * clamp(1.65 / c.aspect, 0.9, 1.25); p.focus = null; p.roll = 0;
    handheld(p, t, 2, 0.35, c.calm);
    return p;
  }
}

/* ------------------------------------------------------------------ */
/* Replays                                                             */
/* ------------------------------------------------------------------ */

/** summary of the action to show again */
export interface Action {
  kind: 'goal' | 'save';
  /** instants in the memory: release of the ball, and goal or save */
  release: number;
  key: number;
  shooter: number;
  keeper: number;
  /** +1 / -1: the goal is on x = 20 * out */
  out: number;
  /** place of the shooter at the release, and of the ball at the key */
  sx: number; sz: number;
  bx: number; by: number; bz: number;
  zone: string;
  lob: boolean;
  kempa: boolean;
}

export type AngleName = 'behindGoal' | 'lowSide' | 'keeper' | 'above' | 'behindShooter' | 'goalCorner' | 'goalLine';

/** time of the memory shown by the image: the angles know what is coming */
export interface AngleContext extends ShotContext { now: number; }

/** an instant of the action, used to choose the place of the camera */
export interface Moment { frame: FrameState; time: number; }

/** places tried for an angle: [side, along the court, across the court], the first one is the ideal */
type Place = readonly [number, number, number];
const both = (list: readonly (readonly [number, number])[]): Place[] => list.flatMap(([a, w]) => [[1, a, w], [-1, a, w]] as Place[]);
const PLACES: Record<AngleName, Place[]> = {
  behindGoal: both([[2.9, 0.75], [2.7, 0.2], [2.7, 1.5], [3.4, 2.4]]),
  lowSide: both([[1.9, 4.9], [0.6, 5.2], [3.2, 5.6], [1.6, 3.7], [-1, 4.6], [3.6, 7.2], [1.2, 6.8]]),
  keeper: both([[2.1, 0.72], [2.3, 0.35], [2, 1.15]]),
  above: [[1, 0, 0]],
  behindShooter: both([[3.2, 0.85], [3, 1.4], [4, 0.5], [3.8, 2]]),
  goalCorner: [[1, 0, 0]],
  goalLine: both([[1.1, 7.4], [2.6, 7.2], [0.3, 8.4], [3.8, 6.4]]),
};

export class ReplayAngle {
  readonly pose = createPose();
  private readonly look = new Follow();
  private readonly place = new Follow();
  private readonly zoom = new Spring(Math.log(tanHalf(34)));
  private chosen: Place;
  private fresh = true;

  constructor(readonly name: AngleName, private readonly a: Action) { this.chosen = PLACES[name][0]; }

  /**
   * Chooses the place with the best view of the shooter, then of the ball, during the whole action.
   * Returns the cost of the angle: 0 = everything is visible.
   */
  prepare(moments: readonly Moment[]): number {
    const a = this.a, own = this.name === 'keeper' || this.name === 'behindGoal' || this.name === 'goalCorner' ? [a.shooter, a.keeper] : [a.shooter];
    let best = Infinity, chosen = this.chosen;
    PLACES[this.name].forEach((place, i) => {
      this.chosen = place;
      let cost = Math.floor(i / 2) * 0.14;
      for (const { frame, time } of moments) {
        const p = this.position(frame), shooter = frame.players[a.shooter], b = frame.ball;
        if (time <= a.release + 0.03) cost += hidden(frame, p.x, p.y, p.z, shooter.x, shooter.y + 1.5, shooter.z, own) * 0.55;
        else cost += hidden(frame, p.x, p.y, p.z, clamp(b.x, -20.5, 20.5), Math.max(0.3, b.y), clamp(b.z, -4, 4), [a.shooter, a.keeper]) * 0.45;
        // somebody just in front of the lens fills the picture, wherever the camera looks
        for (const q of frame.players) if (q.on && !own.includes(q.slot) && Math.hypot(q.x - p.x, q.z - p.z) < 1.5) cost += 0.9;
        cost += (Math.max(0, Math.abs(p.z) - EDGE_Z) + Math.max(0, Math.abs(p.x) - 24)) * 0.5;
      }
      // from the side of the goal, the shot comes towards the lens
      if (this.name === 'goalLine' && Math.sign(a.sz || 1) === place[0]) cost += 0.6;
      if (cost < best) { best = cost; chosen = place; }
    });
    this.chosen = chosen;
    return best;
  }

  private readonly at = { x: 0, y: 0, z: 0 };

  private position(frame: FrameState): { x: number; y: number; z: number } {
    const a = this.a, p = this.at, goalX = COURT.halfLength * a.out, [s, along, wide] = this.chosen;
    const shooter = frame.players[a.shooter] ?? frame.players[0], keeper = frame.players[a.keeper] ?? frame.players[7];
    switch (this.name) {
      case 'behindGoal':
        p.x = goalX + a.out * along; p.y = 1.5; p.z = clamp(a.sz * 0.28, -1.1, 1.1) + s * wide;
        break;
      case 'lowSide':
        p.x = clamp(a.sx + a.out * along, -21, 21); p.y = 0.82; p.z = clamp(a.sz + s * wide, -EDGE_Z + 0.3, EDGE_Z - 0.3);
        break;
      case 'keeper':
        p.x = Math.abs(keeper.x) > 17.6 ? goalX + a.out * 0.3 : keeper.x + a.out * along; p.y = 1.78; p.z = clamp(keeper.z + s * wide, -1.25, 1.25);
        break;
      case 'above':
        p.x = lerp(a.sx, goalX, 0.62); p.y = 8.8; p.z = a.sz * 0.42;
        break;
      case 'behindShooter': {
        const dx = goalX - shooter.x, dz = -shooter.z * 0.8, l = Math.hypot(dx, dz) || 1;
        p.x = shooter.x - (dx / l) * along - (dz / l) * wide * s; p.y = 1.62 + shooter.y * 0.4; p.z = shooter.z - (dz / l) * along + (dx / l) * wide * s;
        break;
      }
      case 'goalCorner':
        p.x = goalX + a.out * 0.66; p.y = 1.76; p.z = (a.bz > 0 ? -1 : 1) * 1.26;
        break;
      case 'goalLine':
        p.x = goalX - a.out * along; p.y = 1.05; p.z = s * wide;
        break;
    }
    return p;
  }

  update(c: AngleContext, dt: number): CameraPose {
    const a = this.a, p = this.pose, frame = c.frame, ball = frame.ball;
    const goalX = COURT.halfLength * a.out;
    const shooter = frame.players[a.shooter], keeper = frame.players[a.keeper];
    // 0 = the shooter is the subject, 1 = the ball and the goalkeeper
    const f = smooth(clamp01((c.now - a.release + 0.02) / Math.max(0.12, a.key - a.release)));
    let tx = shooter.x, ty = shooter.y + 1.25, tz = shooter.z, height = 3, focus: 'shooter' | 'ball' = f < 0.45 ? 'shooter' : 'ball', omega = 7, aperture = 0.8;
    const bx = clamp(ball.x, -20.9, 20.9), by = clamp(ball.y, 0.1, 3), bz = clamp(ball.z, -9, 9);
    let fov = 0;
    switch (this.name) {
      case 'behindGoal':
        tx = lerp(shooter.x, bx, f * 0.7); ty = lerp(shooter.y + 1.35, 1.15, f); tz = lerp(shooter.z * 0.8, (bz + keeper.z) * 0.35, f);
        fov = lerp(31, 44, f); aperture = 0.55; omega = 8;
        break;
      case 'lowSide':
        tx = lerp(shooter.x + a.out * 0.5, bx, f); ty = lerp(shooter.y + 1.25, 1.15, f); tz = lerp(shooter.z, bz, f);
        height = lerp(3.1, 3.6, f); omega = lerp(8, 13, f); aperture = 0.9;
        break;
      case 'keeper':
        tx = lerp(shooter.x, bx, f * 0.5); ty = lerp(shooter.y + 1.3, 1.25, f); tz = lerp(shooter.z, bz, f * 0.6);
        fov = 47; aperture = 0.6; omega = 7;
        break;
      case 'above':
        tx = lerp((a.sx + goalX) / 2, goalX - a.out * 2.4, f * 0.5); ty = 0.6; tz = lerp(a.sz * 0.5, a.bz * 0.4, f);
        fov = 50; focus = 'ball'; aperture = 0.2; omega = 4;
        break;
      case 'behindShooter':
        tx = goalX; ty = 1.1; tz = lerp(shooter.z * 0.18, a.bz * 0.5, f);
        fov = 41; aperture = 0.45; omega = 6;
        break;
      case 'goalCorner':
        tx = lerp(shooter.x, bx, f * 0.35); ty = lerp(shooter.y + 1.2, 1.2, f); tz = lerp(shooter.z, bz, f * 0.5);
        fov = 62; aperture = 0.25; omega = 7;
        break;
      case 'goalLine':
        tx = lerp(goalX - a.out * 1.6, goalX - a.out * 0.5, f); ty = 1.15; tz = keeper.z * 0.5;
        height = 3.3; focus = 'ball'; aperture = 0.8; omega = 5;
        break;
    }
    const q = this.position(frame);
    // slow motion slows the hand of the operator too
    const step = dt * 0.7;
    const at = this.fresh ? (this.look.set(tx, ty, tz), this.look.at) : this.look.step(tx, ty, tz, omega, step);
    const from = this.fresh ? (this.place.set(q.x, q.y, q.z), this.place.at) : this.place.step(q.x, q.y, q.z, 4, step);
    p.x = from.x; p.y = Math.max(0.3, from.y); p.z = from.z;
    aimAt(p, at.x, at.y, at.z);
    if (this.name === 'above') { p.pitch = clamp(p.pitch, -1.45, -1.05); p.yaw = a.out > 0 ? 0 : Math.PI; }
    const wanted = Math.log(tanHalf(clamp(fov || fovForHeight(p, tx, ty, tz, height), 9, 66)));
    if (this.fresh) this.zoom.set(wanted); else this.zoom.step(wanted, 4, step);
    // on a narrow screen the lens opens so that the goal and the athletes stay in the picture
    p.fov = fovOfTan(Math.exp(this.zoom.x) * clamp(1.6 / c.aspect, 1, 1.35));
    const target = focus === 'shooter' ? { x: shooter.x, y: shooter.y + 1.4, z: shooter.z } : { x: bx, y: by, z: bz };
    const distance = Math.hypot(target.x - p.x, target.y - p.y, target.z - p.z);
    p.focus = this.fresh || p.focus === null ? distance : p.focus + (distance - p.focus) * (1 - Math.exp(-9 * step));
    p.aperture = aperture;
    p.roll = 0;
    if (this.name === 'lowSide' || this.name === 'behindShooter') handheld(p, c.now * 1.5, 3, 0.7, c.calm);
    this.fresh = false;
    return p;
  }
}

/** order of preference of the angles for each kind of action */
export function anglesFor(a: Action): AngleName[] {
  if (a.kind === 'save') return a.zone === 'aile' ? ['goalCorner', 'behindGoal', 'above', 'goalLine'] : ['behindGoal', 'goalLine', 'keeper', 'lowSide'];
  if (a.kempa) return ['lowSide', 'above', 'behindGoal'];
  if (a.lob) return ['lowSide', 'goalLine', 'behindGoal'];
  switch (a.zone) {
    case 'aile': return ['goalCorner', 'above', 'behindGoal', 'behindShooter'];
    case 'six': return ['lowSide', 'keeper', 'behindGoal', 'above'];
    case 'contre': return ['behindShooter', 'lowSide', 'behindGoal'];
    case 'sept': return ['behindGoal', 'lowSide', 'goalCorner'];
    case 'loin': return ['behindShooter', 'behindGoal'];
    default: return ['lowSide', 'behindGoal', 'keeper', 'behindShooter'];
  }
}
