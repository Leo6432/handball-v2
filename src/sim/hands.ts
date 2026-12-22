/** Hands and ball: holding, dribbling, catching, picking up, intercepting, blocking. */
import { Act } from '../shared/actions';
import { BALL, DT, GRAVITY, REF_HEIGHT } from '../shared/constants';
import { inGoalArea } from '../shared/court';
import { HAND_CARRY, HAND_COCKED, HAND_DRIBBLE } from '../shared/handpoints';
import { clamp, clamp01, smooth } from '../shared/math';
import { Stance } from '../shared/types';
import { handsFree, startAct } from './actions';
import { pathIndex, pathOf } from './ball';
import { ballCaught, shotStopped } from './flow';
import { touchKeeper } from './keeper';
import { heightOf } from './skills';
import { bodyPoint, releasePoint } from './throws';
import type { Point } from './throws';
import { TUNING, byQuality, emit, isKeeper, plays } from './world';
import type { Athlete, BallPath, Flight, World } from './world';

const R = BALL.radius;
const p0: Point = { x: 0, y: 0, z: 0 };
const p1: Point = { x: 0, y: 0, z: 0 };

/* ------------------------------------------------------------------ */
/* Ownership                                                           */
/* ------------------------------------------------------------------ */

/** The ball is now in the hands of this athlete. */
export function takeBall(w: World, a: Athlete): void {
  const b = w.ball, before = b.flight, touched = b.touch;
  const speed = Math.hypot(b.vx - a.vx, b.vy, b.vz - a.vz);
  b.owner = a.slot;
  b.touch = a.slot;
  b.state = 'held';
  b.stateT = 0;
  b.flight = null;
  b.inGoal = 0;
  b.rev++;
  b.sx = b.sy = b.sz = 0;
  a.ballT = 0; a.holdT = 0; a.steps = 0; a.stride = 0; a.dribble = 0; a.bouncePhase = 0;
  emit(w, 'catch', { side: a.side, pid: a.member.pid, x: b.x, y: b.y, z: b.z, value: speed });
  ballCaught(w, a, before, touched);
}

/** The ball leaves the hands without a throw (fumble, steal, whistle): it falls with this velocity. */
export function freeBall(w: World, vx: number, vy: number, vz: number, state: 'loose' | 'dead' = 'loose'): void {
  const b = w.ball;
  if (b.owner >= 0) w.athletes[b.owner].dribble = 0;
  b.owner = -1;
  b.flight = null;
  b.state = state;
  b.stateT = 0;
  b.judged = false;
  b.vx = vx; b.vy = vy; b.vz = vz;
  b.rev++;
}

/* ------------------------------------------------------------------ */
/* Holding and dribbling                                               */
/* ------------------------------------------------------------------ */

/** The held or dribbled ball follows its owner; counts the seconds. Called after the bodies have moved. */
export function carryBall(w: World, dt: number): void {
  const b = w.ball;
  b.stateT += dt;
  if (b.owner < 0) return;
  const a = w.athletes[b.owner];
  a.ballT += dt;
  if (a.dribble === 1) { bounceBall(w, a, dt); return; }
  a.holdT += dt;
  if (wantsDribble(a)) {
    a.dribble = 1;
    a.bouncePhase = 0.84; // the hand is about to push
    b.state = 'dribble';
    b.stateT = 0;
  }
  holdPoint(a, p0);
  follow(b, a, p0, dt, TUNING.carry.settle);
}

/** eases the ball to a point that moves with the athlete */
function follow(b: World['ball'], a: Athlete, to: Point, dt: number, time: number): void {
  const k = 1 - Math.exp(-dt / time);
  const x = b.x + a.vx * dt, z = b.z + a.vz * dt;
  const nx = x + (to.x - x) * k, ny = b.y + (to.y - b.y) * k, nz = z + (to.z - z) * k;
  b.vx = (nx - b.x) / dt; b.vy = (ny - b.y) / dt; b.vz = (nz - b.z) / dt;
  b.x = nx; b.y = ny; b.z = nz;
}

/** place of the ball in the hand: in front of the chest, behind the head before a throw, at the release point at the key */
function holdPoint(a: Athlete, out: Point): Point {
  const throwing = (a.act >= Act.PassStand && a.act <= Act.PassLong) || (a.act >= Act.ShotStand && a.act <= Act.ShotKempa);
  if (!throwing || a.keyed) return bodyPoint(a, HAND_CARRY, out);
  const u = clamp01(a.actT / a.actKey);
  const big = a.act >= Act.ShotStand || a.act === Act.PassLong || a.act === Act.PassStand || a.act === Act.PassJump;
  releasePoint(a, a.act, p1);
  const start = big ? HAND_COCKED : HAND_CARRY;
  bodyPoint(a, start, out);
  const k = big ? smooth(clamp01((u - 0.6) / 0.4)) : smooth(u);
  out.x += (p1.x - out.x) * k; out.y += (p1.y - out.y) * k; out.z += (p1.z - out.z) * k;
  return out;
}

const needsHands = (a: Athlete) => a.intent.act !== null && a.intent.act.k !== 'emote';

/** Starts to bounce the ball: when the brain asks for it, or by itself before the third step of a run. */
function wantsDribble(a: Athlete): boolean {
  if (a.dribble !== 0 || a.air || needsHands(a) || !handsFree(a) || a.intent.dribble === false || a.ballT < 0.12) return false;
  const run = Math.hypot(a.wx, a.wz);
  if (a.intent.dribble) return run > 0.6;
  return run > 2.2 && a.steps >= TUNING.carry.autoSteps && (a.guardD > 2.4 || a.steps >= 2);
}

/** One bounce: the ball falls, comes up beside the running hand, is pushed again. */
function bounceBall(w: World, a: Athlete, dt: number): void {
  const T = TUNING.carry, b = w.ball;
  const k = heightOf(a) / REF_HEIGHT, top = a.y + HAND_DRIBBLE[1] * k, drop = top - R;
  const busy = needsHands(a) || a.intent.dribble === false;
  const before = a.bouncePhase;
  const down = before < 0.5;
  const phase = before + (dt * (busy ? 1.3 : 1) * 0.5) / (down ? T.fall : T.rise + T.push);
  a.bouncePhase = phase % 1;
  const speed = Math.hypot(a.vx, a.vz);
  bodyPoint(a, HAND_DRIBBLE, p0);
  p0.x += Math.cos(a.yaw) * speed * 0.035; p0.z += Math.sin(a.yaw) * speed * 0.035; // pushed in front when running
  follow(b, a, p0, dt, 0.05);
  const push = drop / T.fall - (GRAVITY * T.fall) / 2;
  if (before < 0.5 && phase >= 0.5) {
    emit(w, 'dribble', { side: a.side, pid: a.member.pid, x: b.x, y: 0, z: b.z, value: push + GRAVITY * T.fall });
  }
  const q = a.bouncePhase;
  if (q < 0.5) {
    const t = (q / 0.5) * T.fall;
    b.y = top - push * t - (GRAVITY / 2) * t * t;
    b.vy = -push - GRAVITY * t;
  } else {
    const t = ((q - 0.5) / 0.5) * (T.rise + T.push), up = drop / T.rise + (GRAVITY * T.rise) / 2;
    if (t < T.rise) { b.y = R + up * t - (GRAVITY / 2) * t * t; b.vy = up - GRAVITY * t; } else {
      b.y = top + 0.04 * Math.sin((Math.PI * (t - T.rise)) / T.push); // the hand goes with it
      b.vy = 0;
    }
  }
  const inHand = q > 0.5 + (0.5 * T.rise) / (T.rise + T.push) || phase >= 1;
  const stopped = a.intent.dribble !== true && speed < 0.9 && Math.hypot(a.wx, a.wz) < 0.5;
  if (inHand && (busy || stopped)) {
    a.dribble = 2;
    a.holdT = 0; a.steps = 0; a.stride = 0;
    b.state = 'held';
    b.stateT = 0;
  }
}

/* ------------------------------------------------------------------ */
/* Catching                                                            */
/* ------------------------------------------------------------------ */

/** ticks during which hands can prepare for a ball: the nominal time of a catch */
const SOON = 14;

/** Looks at the predicted path of a free ball: receivers, interceptors and pickers start their gesture in time. */
export function prepareHands(w: World): void {
  const b = w.ball, f = b.flight;
  if (b.owner >= 0 || (f && f.kind === 'shot')) return; // shots belong to the goalkeeper and to the blocks
  const path = pathOf(w), now = pathIndex(path, w.time);
  for (const a of w.athletes) {
    if (!plays(a) || !handsFree(a)) continue;
    if (f) {
      if (a.slot === f.from) continue;
      if (a.side !== f.side) { if (w.live) tryIntercept(w, a, f, path, now); continue; }
      if (a.slot !== f.to && w.time < f.t1 + 0.15) continue; // the others let the ball go to its receiver
    } else if (!w.live && a.slot !== w.fetcher) continue;
    if (mayTouch(w, a)) tryCatch(w, a, path, now);
  }
}

/** a ball on the floor of a goal area belongs to the goalkeeper */
function mayTouch(w: World, a: Athlete): boolean {
  if (isKeeper(a) || !w.live) return true;
  const b = w.ball, end = b.x >= 0 ? 1 : -1;
  if (b.y < 0.3 && inGoalArea(b.x, b.z, end)) return false;
  return a.air || !inGoalArea(a.x, a.z, a.x >= 0 ? 1 : -1);
}

const spot = { i: -1, d: 0 };

/** When and how close the ball passes: first comfortable instant, otherwise the closest one, during the next SOON ticks. */
function closest(a: Athlete, path: BallPath, now: number, easy: number, reach: number): boolean {
  spot.i = -1;
  spot.d = reach;
  const top = a.skill.reachUp * TUNING.catch.high + a.y;
  const last = Math.min(SOON, path.n - 1 - now);
  for (let i = 0; i <= last; i++) {
    const y = path.y[now + i];
    if (y > top) continue;
    const t = i * DT;
    const d = Math.hypot(path.x[now + i] - a.x - a.vx * t, path.z[now + i] - a.z - a.vz * t);
    if (d < spot.d - 0.004) { spot.d = d; spot.i = i; }
    if (d < easy) return true;
  }
  return spot.i >= 0 && spot.i < last; // at the last sample he waits: the ball still comes closer
}

function tryCatch(w: World, a: Athlete, path: BallPath, now: number): void {
  const T = TUNING.catch, b = w.ball;
  if (!closest(a, path, now, T.easy * 0.85, a.skill.reachOut + 0.12)) return;
  const k = now + spot.i, y = path.y[k];
  const flat = Math.hypot(b.vx, b.vz);
  if (y < T.pickupHeight && flat < 7 && spot.d < T.pickup) {
    if (a.air) return;
    startAct(a, Act.Pickup);
    // the hands go down in the time of the gesture: the ball is where it will be then
    const at = Math.min(path.n - 1, now + Math.round(a.actKey / DT));
    a.tx = path.x[at]; a.ty = path.y[at]; a.tz = path.z[at];
    return;
  }
  if (y < T.low) return;
  startAct(a, Act.Catch, { key: Math.max(0.05, spot.i * DT), variant: y - a.y > heightOf(a) * 0.92 ? 1 : y - a.y < heightOf(a) * 0.5 ? 2 : 0 });
  a.tx = path.x[k]; a.ty = y; a.tz = path.z[k];
}

/** Key instant of a catch: the ball is in the hands, or slips. */
export function catchKey(w: World, a: Athlete): void {
  const T = TUNING.catch, b = w.ball;
  if (b.owner >= 0) return;
  const stretch = Math.hypot(b.x - a.x, b.z - a.z);
  if (stretch > a.skill.reachOut + 0.3 || Math.abs(b.y - a.ty) > 0.45) return; // deflected in the meantime
  const speed = Math.hypot(b.vx - a.vx, b.vy, b.vz - a.vz);
  const blind = Math.cos(a.yaw) * (b.x - a.x) + Math.sin(a.yaw) * (b.z - a.z) < -0.12 ? 1 : 0;
  const own = b.flight !== null && b.flight.side === a.side;
  const risk = T.fumble + T.fumbleStretch * Math.max(0, stretch - T.easy) + T.fumbleSpeed * Math.max(0, speed - 17)
    + T.fumblePressure * a.pressure + T.fumbleBlind * blind + (own ? 0 : 0.12);
  const q = isKeeper(a) ? 0.7 : (a.skill.q.pas + a.skill.q.dri) / 2;
  if (w.live && w.rng.chance(risk * (1 - T.skill * clamp(q, 0, 1)))) fumble(w, a);
  else takeBall(w, a);
}

export function pickupKey(w: World, a: Athlete): void {
  const T = TUNING.catch, b = w.ball;
  if (b.owner >= 0 || b.y > a.y + 0.9 || Math.hypot(b.x - a.x, b.z - a.z) > T.pickup + 0.25) return;
  if (w.live && w.rng.chance(0.03 + 0.1 * a.pressure)) fumble(w, a);
  else takeBall(w, a);
}

function fumble(w: World, a: Athlete): void {
  const b = w.ball, rng = w.rng;
  emit(w, 'fumble', { side: a.side, pid: a.member.pid, x: b.x, y: b.y, z: b.z });
  b.touch = a.slot;
  freeBall(w, b.vx * 0.22 + rng.gauss() * 1.1 + a.vx * 0.4, 0.8 + rng.next() * 1.4, b.vz * 0.22 + rng.gauss() * 1.1 + a.vz * 0.4);
}

/* ------------------------------------------------------------------ */
/* Interception                                                        */
/* ------------------------------------------------------------------ */

/** A defender near the way of a pass throws an arm at it, if he understood it early enough. */
function tryIntercept(w: World, a: Athlete, f: Flight, path: BallPath, now: number): void {
  const T = TUNING.intercept;
  if (a.triedFlight === f.id || w.time < a.readAt || a.off > 0 || !mayTouch(w, a)) return;
  if (!closest(a, path, now, 0.1, a.skill.reachOut + 0.14)) return;
  const t = spot.i * DT, k = now + spot.i;
  if (path.y[k] < TUNING.catch.low || Math.max(0, spot.d - 0.32) / T.arm > t) return;
  a.triedFlight = f.id;
  const stretch = clamp01((spot.d - 0.35) / 0.6), fast = clamp01((f.speed - 12) / 14);
  if (!w.rng.chance(byQuality(T.touch, a.skill.q.int) * (1 - 0.45 * stretch) * (1 - 0.3 * fast))) return;
  startAct(a, Act.Steal, { key: Math.max(0.05, t) });
  a.tx = path.x[k]; a.ty = path.y[k]; a.tz = path.z[k];
}

/** The hand meets a pass at the key of the gesture: the ball stays in it or is only deflected. */
export function handOnPass(w: World, a: Athlete): boolean {
  const b = w.ball, f = b.flight;
  if (!f || f.kind !== 'pass' || f.side === a.side) return false;
  if (Math.hypot(b.x - a.tx, b.y - a.ty, b.z - a.tz) > 0.6) return true;
  const near = 1 - clamp01((Math.hypot(b.x - a.x, b.z - a.z) - 0.3) / 0.7), slow = 1 - clamp01((f.speed - 10) / 16);
  if (w.rng.chance(TUNING.intercept.clean * (0.5 + 0.5 * near + 0.4 * slow))) { takeBall(w, a); return true; }
  b.touch = a.slot;
  scatter(w, 0.4, 0.7);
  freeBall(w, b.vx, b.vy, b.vz);
  return true;
}

/** keeps a share of the speed of the ball and turns it by a random angle (1 = anywhere in front of the hand) */
function scatter(w: World, keep: number, spread: number): void {
  const b = w.ball, rng = w.rng;
  const v = Math.hypot(b.vx, b.vy, b.vz) * keep;
  const turn = rng.gauss() * spread, up = 0.25 + rng.next() * 0.6 * spread;
  const back = rng.chance(0.55) ? -1 : 1, l = Math.max(0.1, Math.hypot(b.vx, b.vz));
  const dx = (b.vx / l) * back, dz = (b.vz / l) * back, c = Math.cos(turn), s = Math.sin(turn);
  b.vx = (dx * c - dz * s) * v; b.vz = (dx * s + dz * c) * v; b.vy = up * v;
  b.sx *= 0.3; b.sy *= 0.3; b.sz *= 0.3;
}

/* ------------------------------------------------------------------ */
/* Bodies and arms in the way                                          */
/* ------------------------------------------------------------------ */

/** Contact of the flying ball with the athletes, after a small step (see stepBall). True when the flight changed. */
export function touchBodies(w: World): boolean {
  const b = w.ball, f = b.flight;
  for (const a of w.athletes) {
    if (!a.on) continue;
    const dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz;
    if (d2 > 3.2) continue;
    if (f && a.slot === f.from && w.time - f.t0 < 0.4) continue;
    if (f && f.shot && f.shot.keeper === a.slot) {
      if (touchKeeper(w, a, f)) return true;
      continue;
    }
    if (d2 > 0.25) continue;
    if (f) {
      if (a.side !== f.side && w.live && touchDefender(w, a, f, dx, dz, Math.sqrt(d2))) return true;
    } else if (bounceOffBody(w, a, dx, dz, Math.sqrt(d2))) return true;
  }
  return false;
}

/** height reached by the raised arms of a defender, 0 when they are down */
export function armsTop(a: Athlete): number {
  if (a.act === Act.Block && a.actT > 0.08 && a.actT < Math.max(0.75, a.actDown)) return a.y + a.skill.reachUp;
  return a.intent.stance === Stance.DefenceHigh && a.act === Act.None ? a.y + a.skill.reachUp * 0.95 : 0;
}

function touchDefender(w: World, a: Athlete, f: Flight, dx: number, dz: number, d: number): boolean {
  const T = TUNING.block, b = w.ball;
  const shoulder = a.y + heightOf(a) * 0.82;
  const away = dx * b.vx + dz * b.vz >= 0;
  // the thrower brings his hand around a defender who touches him: only a throw straight into the body is stopped there
  if (w.time - f.t0 < 0.09 && Math.abs(dx * b.vz - dz * b.vx) > T.trunk * Math.hypot(b.vx, b.vz)) return false;
  if (d < T.trunk + R && b.y < shoulder && !away) { blocked(w, a, f, 0.35); return true; }
  const top = armsTop(a);
  if (a.triedFlight === f.id || !away || b.y < shoulder || b.y > top + R * 0.6 || d > T.arms + R) return false;
  a.triedFlight = f.id;
  if (!w.rng.chance(byQuality(T.touch, f.shot ? a.skill.q.con : a.skill.q.int))) return false;
  if (f.shot && w.rng.chance(T.brush)) { brushed(w); return true; }
  blocked(w, a, f, T.keep);
  return true;
}

function blocked(w: World, a: Athlete, f: Flight, keep: number): void {
  const b = w.ball;
  b.touch = a.slot;
  scatter(w, keep, 0.75);
  freeBall(w, b.vx, b.vy, b.vz);
  if (f.shot) {
    emit(w, 'block', { side: a.side, pid: a.member.pid, other: w.athletes[f.from].member.pid, x: b.x, y: b.y, z: b.z });
    shotStopped(w, f, 'block');
  }
}

/** fingertips on the ball: it goes on, a little slower and somewhere else than the goalkeeper expects */
function brushed(w: World): void {
  const T = TUNING.block, b = w.ball;
  const turn = w.rng.gauss() * 0.06, c = Math.cos(turn), s = Math.sin(turn);
  const vx = (b.vx * c - b.vz * s) * T.brushKeep, vz = (b.vx * s + b.vz * c) * T.brushKeep;
  b.vx = vx; b.vz = vz;
  b.vy = b.vy * T.brushKeep + w.rng.range(-0.4, 1.2);
}

/** a ball that bounces around freely hits legs and backs */
function bounceOffBody(w: World, a: Athlete, dx: number, dz: number, d: number): boolean {
  const b = w.ball;
  if (d > TUNING.block.trunk + R || b.y > a.y + heightOf(a) * 0.85 || d < 1e-4) return false;
  if (a.act === Act.Pickup || a.act === Act.Catch || a.act === Act.Steal || Math.hypot(b.vx, b.vz) < 4) return false;
  const nx = dx / d, nz = dz / d, vn = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
  if (vn >= 0) return false;
  b.vx -= 1.4 * vn * nx; b.vz -= 1.4 * vn * nz;
  b.touch = a.slot;
  return true;
}
