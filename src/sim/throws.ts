/** Passes and shots: from the request of a brain to the velocity and the spin of the ball at the release. */
import { Act } from '../shared/actions';
import { BALL, COURT, GOAL, GRAVITY, REF_HEIGHT } from '../shared/constants';
import { goalDistance, inGoalArea, other, pushOutOfArea } from '../shared/court';
import { HAND_AT_KEY, HAND_CARRY } from '../shared/handpoints';
import { clamp, clamp01, lerp } from '../shared/math';
import { pathOf, solveBounce, solveLaunch, solveTimed } from './ball';
import type { Launch } from './ball';
import { ballThrown } from './flow';
import { heightOf } from './skills';
import { TUNING, byQuality, emit, first, isKeeper, plays } from './world';
import type { Athlete, Flight, PassRequest, ShotDetail, ShotRequest, World } from './world';
import { shotInfo } from './xg';

export interface Point { x: number; y: number; z: number; }

const hand: Point = { x: 0, y: 0, z: 0 };
const meet: Point = { x: 0, y: 0, z: 0 };
const spin: Point = { x: 0, y: 0, z: 0 };
const launch: Launch = { vx: 0, vy: 0, vz: 0, time: 0 };
const flat = { x: 0, z: 0 };

/** Point given in the frame of the reference athlete [forward, up, right] -> world, for this body and this hand. */
export function bodyPoint(a: Athlete, p: readonly [number, number, number], out: Point): Point {
  const k = heightOf(a) / REF_HEIGHT;
  const right = p[2] * (a.member.data.hand === 'L' ? -k : k), ahead = p[0] * k;
  const c = Math.cos(a.yaw), s = Math.sin(a.yaw);
  out.x = a.x + c * ahead - s * right;
  out.y = a.y + p[1] * k;
  out.z = a.z + s * ahead + c * right;
  return out;
}

/** centre of the ball at the key instant of a throwing action */
export const releasePoint = (a: Athlete, act: Act, out: Point) => bodyPoint(a, HAND_AT_KEY[act] ?? HAND_CARRY, out);

/** A thrower who is held keeps his hand on his side of the defender: the ball never starts inside the body of an opponent. */
function clearHand(w: World, a: Athlete, p: Point): void {
  const room = TUNING.block.trunk + BALL.radius + 0.04;
  for (let i = first(other(a.side)); i < first(other(a.side)) + 7; i++) {
    const o = w.athletes[i];
    if (!plays(o) || Math.abs(o.x - p.x) > room || p.y > o.y + heightOf(o)) continue;
    for (let k = 0; k < 6 && Math.hypot(p.x - o.x, p.z - o.z) < room; k++) { p.x += (a.x - p.x) * 0.2; p.z += (a.z - p.z) * 0.2; }
  }
}

/** Where an athlete will be in t seconds if he goes on with the run he wants. */
export function futureOf(a: Athlete, t: number, out: { x: number; z: number }): { x: number; z: number } {
  const dx = a.wx - a.vx, dz = a.wz - a.vz;
  const change = Math.max(0.05, Math.hypot(dx, dz) / Math.max(3, a.skill.accel * 0.75)); // time to reach the wanted velocity
  const k = Math.min(t, change);
  let x = a.vx * k + (dx * k * k) / (2 * change) + a.wx * (t - k);
  let z = a.vz * k + (dz * k * k) / (2 * change) + a.wz * (t - k);
  if (a.human < 0 && !a.air) { // a brain stops where it wanted to go
    const left = Math.hypot(a.mind.x - a.x, a.mind.z - a.z) + 0.35;
    const run = Math.hypot(x, z);
    if (run > left) { x *= left / run; z *= left / run; }
  }
  out.x = a.x + x;
  out.z = a.z + z;
  return out;
}

/* ------------------------------------------------------------------ */
/* Pass                                                                */
/* ------------------------------------------------------------------ */

const GESTURE_ERROR: Partial<Record<Act, number>> = {
  [Act.PassStand]: 0.85, [Act.PassJump]: 1.1, [Act.PassBounce]: 1.1, [Act.PassWrist]: 1.15, [Act.PassBehind]: 1.6, [Act.PassLong]: 1.05,
};

/** usual speed of a pass of d metres, m/s */
export function passSpeed(a: Athlete, d: number, loft = 0, factor = 1): number {
  const T = TUNING.pass, q = passQuality(a);
  const usual = T.speed[0] + T.speed[1] * d - T.speed[2] * d * d;
  return clamp(usual * factor * (1 - T.loftSlow * loft), 5, byQuality(T.max, q));
}

export const passQuality = (a: Athlete) => (isKeeper(a) ? a.skill.qk.rel : a.skill.q.pas);

/** Meeting point of a pass thrown from (px, py, pz): where the receiver will be when the ball arrives. Returns the flight time. */
export function aimPass(w: World, a: Athlete, req: PassRequest, px: number, py: number, pz: number, out: Point): number {
  const T = TUNING.pass, r = w.athletes[req.to], h = heightOf(r);
  const loft = req.loft ?? 0;
  const height = req.act === Act.PassBounce ? T.low : loft > 0.55 ? T.high : T.chest;
  let t = 0.5;
  for (let k = 0; k < 3; k++) {
    if (req.at) { out.x = req.at.x; out.y = req.at.y; out.z = req.at.z; } else {
      futureOf(r, t * (req.lead ?? 1), flat);
      const end = r.x >= 0 ? 1 : -1;
      if (!r.air && !isKeeper(r) && !inGoalArea(r.x, r.z, end)) pushOutOfArea(flat.x, flat.z, end, 0.3, flat);
      flat.x = clamp(flat.x, -COURT.halfLength + 0.5, COURT.halfLength - 0.5);
      flat.z = clamp(flat.z, -COURT.halfWidth + 0.8, COURT.halfWidth - 0.8);
      // the ball is taken in front of the body, a little on the side of the run
      let ox = px - flat.x, oz = pz - flat.z;
      const l = Math.max(0.1, Math.hypot(ox, oz)), v = Math.hypot(r.vx, r.vz);
      ox = ox / l + (v > 0.5 ? (r.vx / v) * 0.45 : 0);
      oz = oz / l + (v > 0.5 ? (r.vz / v) * 0.45 : 0);
      const n = Math.max(0.3, Math.hypot(ox, oz));
      out.x = flat.x + (ox / n) * T.ahead;
      out.z = flat.z + (oz / n) * T.ahead;
      out.y = r.y + h * height;
    }
    const d = Math.hypot(out.x - px, out.z - pz);
    t = d / passSpeed(a, d, loft, req.speed);
  }
  return t;
}

export function releasePass(w: World, a: Athlete, req: PassRequest): void {
  const T = TUNING.pass, rng = w.rng;
  releasePoint(a, req.act, hand);
  clearHand(w, a, hand);
  let time = aimPass(w, a, req, hand.x, hand.y, hand.z, meet);
  const x = meet.x, y = meet.y, z = meet.z;

  // error: an angle, so it grows with the distance
  const run = Math.hypot(a.vx, a.vz) / a.skill.sprint;
  const care = w.live ? (1 + T.errorPressure * a.pressure) * (rng.chance(T.slip) ? T.slipError : 1) : 0.6; // nobody disturbs a dead ball
  const sigma = byQuality(T.error, passQuality(a)) * (GESTURE_ERROR[req.act] ?? 1) * (1 + T.errorRun * run) * care;
  const dx = x - hand.x, dz = z - hand.z, d = Math.max(0.5, Math.hypot(dx, dz));
  const side = rng.gauss() * sigma * d, deep = rng.gauss() * sigma * d * 0.6;
  meet.x += (-dz * side + dx * deep) / d;
  meet.z += (dx * side + dz * deep) / d;
  meet.y = Math.max(0.35, meet.y + rng.gauss() * sigma * d * 0.6);

  const bounce = req.act === Act.PassBounce;
  spin.x = (-dz / d) * T.spin; spin.y = 0; spin.z = (dx / d) * T.spin; // backspin of the fingers
  if (bounce) {
    solveBounce(hand.x, hand.y, hand.z, meet.x, meet.y, meet.z, Math.max(9, d / time), T.bounceAt, 0, 0, 0, launch);
    spin.x = spin.z = 0;
  } else {
    solveTimed(hand.x, hand.y, hand.z, meet.x, meet.y, meet.z, Math.max(0.12, time), spin.x, spin.y, spin.z, launch);
  }
  time = launch.time;
  const f = throwBall(w, a, 'pass', req.act, req.to, x, y, z, time);
  f.bounce = bounce;
  a.tx = x; a.ty = y; a.tz = z;
  emit(w, 'pass', { side: a.side, pid: a.member.pid, other: w.athletes[req.to].member.pid, x: hand.x, y: hand.y, z: hand.z, value: f.speed });
  ballThrown(w, f);
}

/* ------------------------------------------------------------------ */
/* Shot                                                                */
/* ------------------------------------------------------------------ */

const GESTURE_SPEED: Partial<Record<Act, number>> = {
  [Act.ShotStand]: TUNING.shot.stand, [Act.ShotJump]: TUNING.shot.jump, [Act.ShotWing]: TUNING.shot.wing, [Act.ShotHip]: TUNING.shot.hip,
  [Act.ShotDive]: TUNING.shot.dive, [Act.Shot7m]: TUNING.shot.seven, [Act.ShotKempa]: TUNING.shot.kempa,
};

/** speed of the ball in km/h for a full gesture of this athlete */
export function shotSpeed(a: Athlete, act: Act, power: number): number {
  const T = TUNING.shot;
  const run = clamp01(Math.hypot(a.vx, a.vz) / 6) * T.runUp;
  const full = (byQuality(T.kmh, a.skill.q.pui) + run) * (GESTURE_SPEED[act] ?? 1);
  return full * lerp(T.soft, 1, clamp01(power)) * (1 - 0.18 * a.grip);
}

/** skill used from this place: long shots, 6 m, wing, 7 m */
export function zoneQuality(a: Athlete, zone: ShotDetail['info']['zone']): number {
  const q = a.skill.q;
  const place = zone === 'neuf' || zone === 'loin' ? q.loin : zone === 'aile' ? q.aile : zone === 'sept' ? q.m7 : q.six;
  return 0.5 * place + 0.5 * q.pre;
}

/** error at the goal (1 sigma, metres) */
export function shotError(a: Athlete, distance: number, quality: number, power: number): number {
  const T = TUNING.shot;
  return (T.error[0] + T.error[1] * distance) * byQuality(T.errorSkill, quality)
    * (1 + T.errorPressure * a.pressure) * (1 + T.errorHeld * a.grip + (a.off > 0 ? 0.3 : 0))
    * (1 + T.errorTired * (1 - a.member.energy)) * (1 + T.errorPower * (clamp01(power) - 0.5));
}

export function releaseShot(w: World, a: Athlete, req: ShotRequest): void {
  const T = TUNING.shot, rng = w.rng;
  const end = w.teams[a.side].dir;
  releasePoint(a, req.act, hand);
  clearHand(w, a, hand);
  const info = shotInfo(w, a, req);
  const goalX = COURT.halfLength * end;
  const distance = Math.hypot(goalX - hand.x, req.z - hand.z);
  const sigma = shotError(a, distance, zoneQuality(a, info.zone), req.power) * (a.human >= 0 ? T.errorHuman : 1);
  const z = req.z + rng.gauss() * sigma;
  const y = Math.max(BALL.radius, req.y + rng.gauss() * sigma * T.errorUp);

  const ux = (goalX - hand.x) / distance, uz = (z - hand.z) / distance;
  spin.x = -uz * T.back; spin.y = 0; spin.z = ux * T.back;
  let kmh = shotSpeed(a, req.act, req.power) * (1 + rng.gauss() * 0.015);
  if (req.lob) {
    solveTimed(hand.x, hand.y, hand.z, goalX, y, z, lobTime(a, distance), spin.x, 0, spin.z, launch);
  } else if (req.spin) {
    const turn = T.spinRate * clamp(req.spin, -1, 1) * end;
    spin.x = ux * turn; spin.z = uz * turn;
    solveBounce(hand.x, hand.y, hand.z, goalX, y, z, T.spinSpeed, 0.72, spin.x, 0, spin.z, launch);
  } else if (req.bounce) {
    spin.x *= -0.3; spin.z *= -0.3;
    solveBounce(hand.x, hand.y, hand.z, goalX, y, z, kmh / 3.6, 0.8, spin.x, 0, spin.z, launch);
  } else {
    solveLaunch(hand.x, hand.y, hand.z, goalX, y, z, kmh / 3.6, spin.x, 0, spin.z, launch);
  }
  kmh = Math.hypot(launch.vx, launch.vy, launch.vz) * 3.6;
  launchShot(w, a, req, info, goalX, y, z, kmh);
}

/** the ball leaves `hand` with `launch` and `spin`: a shot for everybody, the goalkeeper and the statistics included */
function launchShot(w: World, a: Athlete, req: ShotRequest, info: ShotDetail['info'], goalX: number, y: number, z: number, kmh: number): void {
  const end = w.teams[a.side].dir;
  const f = throwBall(w, a, 'shot', req.act, -1, goalX, y, z, launch.time);
  f.bounce = !!(req.bounce || req.spin);
  const goalkeeper = w.athletes[first(other(a.side))];
  const guarded = plays(goalkeeper) && goalDistance(goalkeeper.x, goalkeeper.z, end) < COURT.goalArea + 1.5;
  f.shot = {
    info, kmh, aimZ: req.z, aimY: req.y, keeper: guarded ? goalkeeper.slot : -1, outcome: 'flying',
    onTarget: Math.abs(z) < GOAL.halfWidth - BALL.radius * 0.5 && y < GOAL.height - BALL.radius * 0.5,
    assist: assistOf(w, a),
  };
  a.tx = goalX; a.ty = req.y; a.tz = req.z;
  emit(w, 'shot', { side: a.side, pid: a.member.pid, x: hand.x, y: hand.y, z: hand.z, value: kmh, data: info });
  ballThrown(w, f);
}

/** Hidden toy cannon (cannon.ts): the ball leaves from the shoulder, straight and very fast. */
export function releaseCannon(w: World, a: Athlete, mouth: readonly [number, number, number], z: number, y: number): void {
  const T = TUNING.shot, end = w.teams[a.side].dir, goalX = COURT.halfLength * end;
  bodyPoint(a, mouth, hand);
  clearHand(w, a, hand);
  const req: ShotRequest = { k: 'shot', act: Act.ShotStand, z, y, power: 1 }, info = shotInfo(w, a, req);
  const distance = Math.hypot(goalX - hand.x, z - hand.z), sigma = T.cannonError * distance;
  const atZ = z + w.rng.gauss() * sigma, atY = Math.max(BALL.radius, y + w.rng.gauss() * sigma);
  spin.x = -((atZ - hand.z) / distance) * T.back; spin.y = 0; spin.z = ((goalX - hand.x) / distance) * T.back;
  solveLaunch(hand.x, hand.y, hand.z, goalX, atY, atZ, T.cannon / 3.6, spin.x, 0, spin.z, launch);
  emit(w, 'cannon', { side: a.side, pid: a.member.pid, x: hand.x, y: hand.y, z: hand.z });
  launchShot(w, a, req, info, goalX, atY, atZ, Math.hypot(launch.vx, launch.vy, launch.vz) * 3.6);
}

/** a lob goes over the goalkeeper and falls under the bar: the flight time gives the height of the arc */
function lobTime(a: Athlete, distance: number): number {
  const T = TUNING.shot;
  const v = byQuality(T.lob, a.skill.q.pre);
  return clamp(distance / v, 0.62, 1.25) + 0.12;
}

/** last passer, when the shooter did not keep the ball for long */
function assistOf(w: World, a: Athlete): string | undefined {
  const k = w.attack;
  if (k.passer < 0 || k.passer === a.slot || Math.floor(k.passer / 7) !== a.side) return undefined;
  return a.ballT < 3.2 ? w.athletes[k.passer].member.pid : undefined;
}

/* ------------------------------------------------------------------ */
/* Release                                                             */
/* ------------------------------------------------------------------ */

/** The ball leaves the hand with `launch` and `spin`. Everybody else needs some time to understand it. */
function throwBall(w: World, a: Athlete, kind: Flight['kind'], act: Act, to: number, x: number, y: number, z: number, time: number): Flight {
  const b = w.ball;
  b.x = hand.x; b.y = hand.y; b.z = hand.z;
  b.vx = launch.vx; b.vy = launch.vy; b.vz = launch.vz;
  b.sx = spin.x; b.sy = spin.y; b.sz = spin.z;
  b.state = 'air';
  b.stateT = 0;
  b.owner = -1;
  b.touch = a.slot;
  b.inGoal = 0;
  b.judged = false;
  b.entering = Math.abs(b.x) > COURT.halfLength || Math.abs(b.z) > COURT.halfWidth;
  b.rev++;
  a.dribble = 0;
  const f: Flight = {
    kind, id: ++w.flights, from: a.slot, side: a.side, act, to, t0: w.time, x0: hand.x, y0: hand.y, z0: hand.z,
    x, y, z, t1: w.time + time, speed: Math.hypot(b.vx, b.vy, b.vz), bounce: false, shot: null,
  };
  b.flight = f;
  const react = TUNING.intercept.react;
  for (const o of w.athletes) {
    const late = o.slot === to ? 0.04 : byQuality(react, o.skill.q.int) + w.rng.gauss() * TUNING.intercept.reactNoise + (o.off > 0 ? 0.12 : 0);
    o.readAt = w.time + Math.max(0.04, late);
  }
  pathOf(w);
  return f;
}

/** height gained by a throw between the hand and a wall of arms at `d` metres, used to choose between a tense and a high pass */
export function heightAt(fromY: number, toY: number, total: number, d: number, speed: number): number {
  const t = d / speed, T = total / speed;
  return fromY + ((toY - fromY) * d) / total + (GRAVITY / 2) * t * (T - t);
}
