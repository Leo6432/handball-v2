/**
 * Goalkeeper: place between the ball and the goal, reading of the shot, save, rebound.
 *
 * A save is never drawn at random: the keeper reads the point where the ball will pass, with an error and after a
 * reaction time, his hand or foot travels there at a real speed, and the ball meets it or not (`limbs`).
 */
import { ACTIONS, Act, saveVariant } from '../shared/actions';
import { BALL, COURT, DT, GOAL } from '../shared/constants';
import { goalAngle, goalDistance } from '../shared/court';
import { clamp, clamp01, invLerp, lerp } from '../shared/math';
import { Stance } from '../shared/types';
import { bodyFree, endAct, startAct } from './actions';
import { pathIndex, pathOf } from './ball';
import { shotStopped } from './flow';
import { freeBall, takeBall } from './hands';
import { heightOf } from './skills';
import { TUNING, byQuality, emit, holderOf } from './world';
import type { Athlete, Flight, KeeperMind, World } from './world';

const R = BALL.radius;

export const createKeeperMind = (): KeeperMind =>
  ({ flight: -1, goAt: 0, hitAt: 0, x: 0, y: 0, z: 0, hx: 0, hy: 0, hz: 0, speed: 0, done: false });

/* ------------------------------------------------------------------ */
/* Placement                                                           */
/* ------------------------------------------------------------------ */

/** Point where the keeper wants to stand for a ball at (bx, bz): on the bisector of the angle of the goal. */
export function guardPoint(w: World, a: Athlete, bx: number, bz: number, out: { x: number; z: number }): { x: number; z: number } {
  const T = TUNING.keeper, end = -w.teams[a.side].dir, gx = COURT.halfLength * end;
  const d1 = Math.hypot(bx - gx, bz + GOAL.halfWidth), d2 = Math.hypot(bx - gx, bz - GOAL.halfWidth);
  const foot = -GOAL.halfWidth + (2 * GOAL.halfWidth * d1) / (d1 + d2);
  const d = goalDistance(bx, bz, end), open = clamp01(goalAngle(bx, bz, end) / 0.33);
  const ahead = lerp(T.outWing, lerp(T.outNear, T.outFar, invLerp(6, 9, d)), open) * (d > 14 ? 1.25 : 1);
  const dx = bx - gx, dz = bz - foot, l = Math.max(0.5, Math.hypot(dx, dz)), k = Math.min(ahead, l * 0.5) / l;
  out.x = gx + dx * k;
  out.z = foot + dz * k;
  return out;
}

/** without an order the goalkeeper of a human still dives, but late, s */
const LATE = 0.16;

const place = { x: 0, z: 0 };

/** Intent of a goalkeeper while the ball is in play and not in his hands. */
export function thinkKeeper(w: World, a: Athlete): void {
  const i = a.intent, b = w.ball, end = -w.teams[a.side].dir;
  i.sprint = false;
  i.stance = Stance.Keeper;
  i.face = Math.atan2(b.z - a.z, b.x - a.x);
  i.look = null;
  const ours = w.possession === a.side, far = goalDistance(b.x, b.z, end);
  if (ours && far > 18) { place.x = end * (COURT.halfLength - 3.5); place.z = b.z * 0.12; } // ready for a long ball behind the defence
  else guardPoint(w, a, b.x, b.z, place);
  const dx = place.x - a.x, dz = place.z - a.z, d = Math.hypot(dx, dz);
  i.sprint = d > (ours ? 3 : TUNING.keeper.hurry) && far < 22;
  const speed = d < 0.05 ? 0 : clamp01(d / 0.55);
  i.mx = (dx / Math.max(d, 0.01)) * speed;
  i.mz = (dz / Math.max(d, 0.01)) * speed;
  star(w, a);
}

/** Close shooter about to throw: no time to react, he spreads arms and legs in front of him. */
function star(w: World, a: Athlete): void {
  const s = holderOf(w);
  if (!s || s.side === a.side || s.act < Act.ShotStand || s.act > Act.ShotKempa || s.keyed || !bodyFree(a)) return;
  const left = s.actKey - s.actT, d = Math.hypot(s.x - a.x, s.z - a.z);
  if (left > 0.17 || d > 4.2 || goalDistance(s.x, s.z, -w.teams[a.side].dir) > 6.2) return;
  startAct(a, Act.SaveStar, { key: left + 0.1 });
  a.tx = s.x; a.ty = 1.2; a.tz = s.z;
  w.keepers[a.side].goAt = w.time;
}

/* ------------------------------------------------------------------ */
/* Reading and move                                                    */
/* ------------------------------------------------------------------ */

/** Reads a new shot, starts the save at the end of the reaction time, moves the hand. Called before the actions. */
export function updateKeepers(w: World): void {
  const f = w.ball.flight;
  for (const m of w.keepers) {
    const a = w.athletes[m === w.keepers[0] ? 0 : 7];
    if (!a.on) continue;
    if ((a.act === Act.Save || a.act === Act.SaveStar) && w.live && a.actT > a.actKey + TUNING.keeper.up && !(f?.shot && w.time < f.t1)) endAct(a); // the rebound may come back
    if (f && f.shot && f.shot.keeper === a.slot && m.flight !== f.id) {
      if (w.series && a.human >= 0 && a.act === Act.Save) m.flight = f.id; // he has already chosen his corner
      else { read(w, a, m, f); if (w.series && a.human >= 0) m.goAt += LATE; }
    }
    if (!f || m.flight !== f.id || m.done || w.time < m.goAt) continue;
    if (a.act !== Act.Save && bodyFree(a)) dive(w, a, m);
    if (a.act === Act.Save) reachOut(w, a, m);
  }
}

/** Where and when the ball will pass him, as he understands it. */
function read(w: World, a: Athlete, m: KeeperMind, f: Flight): void {
  const T = TUNING.keeper, rng = w.rng, q = a.skill.qk;
  m.flight = f.id;
  m.done = false;
  const zone = f.shot!.info.zone;
  const place = zone === 'aile' ? q.aile : zone === 'sept' ? q.m7 : zone === 'six' || zone === 'contre' ? q.duel : q.loin;
  const skill = (place + q.pla) / 2;

  const path = pathOf(w), i0 = pathIndex(path, w.time);
  const dx = f.x - f.x0, dz = f.z - f.z0, l = Math.max(0.1, Math.hypot(dx, dz)), ux = dx / l, uz = dz / l;
  let i = i0;
  const top = a.skill.reachUp + 0.25;
  while (i < path.n - 1) {
    const past = (path.x[i] - a.x) * ux + (path.z[i] - a.z) * uz >= 0;
    if (past && (path.y[i] < top || Math.abs(path.x[i]) > COURT.halfLength - 0.1)) break; // a lob is taken where it comes down
    i++;
  }
  m.hitAt = path.t0 + i * DT;
  const error = byQuality(T.error, skill);
  let side = (path.z[i] - a.z) * ux - (path.x[i] - a.x) * uz; // > 0 = to the right of the shooter
  side += rng.gauss() * error;
  m.y = clamp(path.y[i] + rng.gauss() * error, 0.05, 2.6);
  let react = byQuality(T.react, q.ref) * rng.range(0.92, 1.1);
  if (rng.chance(byQuality(T.cue, skill))) react -= T.cueGain;
  else if (rng.chance(byQuality(T.fooled, skill))) react += T.fooledCost;
  const depth = (path.x[i] - a.x) * ux + (path.z[i] - a.z) * uz;
  m.x = a.x + ux * depth - uz * side;
  m.z = a.z + uz * depth + ux * side;
  m.goAt = w.time + Math.max(0.02, react);
  m.speed = byQuality(T.hand, (q.ref + q.det) / 2);
}

/** Starts the gesture towards the point that was read. */
function dive(w: World, a: Athlete, m: KeeperMind): void {
  const right = -Math.sin(a.yaw) * (m.x - a.x) + Math.cos(a.yaw) * (m.z - a.z);
  const ahead = Math.cos(a.yaw) * (m.x - a.x) + Math.sin(a.yaw) * (m.z - a.z);
  const variant = saveVariant(right, m.y, ahead < -0.5);
  startAct(a, Act.Save, { key: clamp(m.hitAt - w.time, 0.1, 0.6), variant });
  a.tx = m.x; a.ty = m.y; a.tz = m.z;
  // the legs push when the arm alone is too short
  const far = Math.hypot(m.x - a.x, m.z - a.z) - TUNING.keeper.reach * 0.75;
  if (far > 0) {
    const l = Math.max(0.1, Math.hypot(m.x - a.x, m.z - a.z)), v = 1.6 + 1.5 * clamp01(a.skill.qk.det);
    a.drive.on = true;
    a.drive.vx = ((m.x - a.x) / l) * v; a.drive.vz = ((m.z - a.z) / l) * v;
    a.drive.acc = 16;
  }
  const s = Math.sign(right) || 1, low = m.y < 0.75;
  m.hx = a.x - Math.sin(a.yaw) * s * (low ? 0.2 : 0.4);
  m.hz = a.z + Math.cos(a.yaw) * s * (low ? 0.2 : 0.4);
  m.hy = low ? 0.1 : 1.3;
}

/** The hand (or the foot) travels to its target at its own speed, within the length of the arm. */
function reachOut(w: World, a: Athlete, m: KeeperMind): void {
  if (a.drive.on && w.time > m.hitAt + 0.05) a.drive.on = false;
  const dx = m.x - m.hx, dy = m.y - m.hy, dz = m.z - m.hz, d = Math.hypot(dx, dy, dz), step = m.speed * DT;
  if (d <= step) { m.hx = m.x; m.hy = m.y; m.hz = m.z; } else { m.hx += (dx / d) * step; m.hy += (dy / d) * step; m.hz += (dz / d) * step; }
  const far = Math.hypot(m.hx - a.x, m.hz - a.z), most = TUNING.keeper.reach;
  if (far > most) { m.hx = a.x + ((m.hx - a.x) * most) / far; m.hz = a.z + ((m.hz - a.z) * most) / far; }
}

/** Save asked by a human for a point of the goal line (manual goalkeeper). */
export function startSave(w: World, a: Athlete, z: number, y: number): void {
  const m = w.keepers[a.side], f = w.ball.flight;
  m.x = a.x + (COURT.halfLength * Math.sign(a.x) - a.x) * 0.2;
  m.y = y;
  m.z = lerp(a.z, z, 0.85);
  m.goAt = w.time;
  m.hitAt = f?.shot ? Math.max(w.time + 0.12, f.t1 - 0.04) : w.time + ACTIONS[Act.Save].key;
  m.speed = byQuality(TUNING.keeper.hand, a.skill.qk.ref);
  m.flight = f?.id ?? -1;
  m.done = false;
  dive(w, a, m);
}

/* ------------------------------------------------------------------ */
/* Contact with the ball                                               */
/* ------------------------------------------------------------------ */

/** distance from the ball to the segment a-b */
function segment(b: World['ball'], ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const t = clamp01(((b.x - ax) * dx + (b.y - ay) * dy + (b.z - az) * dz) / Math.max(1e-6, dx * dx + dy * dy + dz * dz));
  return Math.hypot(b.x - ax - dx * t, b.y - ay - dy * t, b.z - az - dz * t);
}

/** Distance between the ball and the closest limb of the keeper in his present posture, minus the thickness of this limb. */
function limbs(w: World, a: Athlete, m: KeeperMind): number {
  const T = TUNING.keeper, b = w.ball, h = heightOf(a), y = a.y;
  let d = segment(b, a.x, y + 0.45, a.z, a.x, y + h * 0.9, a.z) - T.trunkRadius;
  const rx = -Math.sin(a.yaw), rz = Math.cos(a.yaw); // his right
  if (a.act === Act.Save && a.actT < a.actKey + 0.25) {
    const low = m.y < 0.75, from = y + (low ? 0.8 : h * 0.8);
    d = Math.min(d, segment(b, a.x, from, a.z, m.hx, m.hy, m.hz) - T.handRadius);
    const s = Math.sign(rx * (m.hx - a.x) + rz * (m.hz - a.z)) || 1; // the other arm stays half open
    return Math.min(d, segment(b, a.x, y + h * 0.78, a.z, a.x - rx * s * 0.45, y + 1.25, a.z - rz * s * 0.45) - T.handRadius);
  }
  const open = a.act === Act.SaveStar ? clamp01(a.actT / Math.max(0.1, a.actKey)) : 0;
  for (let s = -1; s <= 1; s += 2) {
    const arm = lerp(0.48, 0.95, open), leg = lerp(0.24, 0.8, open);
    d = Math.min(d, segment(b, a.x + rx * s * 0.18, y + h * 0.8, a.z + rz * s * 0.18, a.x + rx * s * arm, y + lerp(1.2, 1.75, open), a.z + rz * s * arm) - T.handRadius);
    d = Math.min(d, segment(b, a.x + rx * s * 0.1, y + 0.85, a.z + rz * s * 0.1, a.x + rx * s * leg, y + lerp(0.05, 0.25, open), a.z + rz * s * leg) - T.handRadius);
  }
  return d;
}

/** Contact of a shot with the keeper after a small step of the ball. True when the flight changed. */
export function touchKeeper(w: World, a: Athlete, f: Flight): boolean {
  const m = w.keepers[a.side];
  if (m.done && m.flight === f.id) return false;
  const gap = limbs(w, a, m) - R;
  if (gap > 0) return false;
  m.flight = f.id;
  m.done = true;
  save(w, a, f, clamp01(-gap / 0.07));
  return true;
}

/** `full` 1 = in the middle of the hand, 0 = fingertips. */
function save(w: World, a: Athlete, f: Flight, full: number): void {
  const T = TUNING.keeper, b = w.ball, rng = w.rng, end = -w.teams[a.side].dir;
  const v = Math.hypot(b.vx, b.vy, b.vz);
  b.touch = a.slot;
  if (rng.chance(0.35 * (1 - full))) { // brushed: slowed down and turned a little, it may still go in
    const out = Math.sign(b.z - a.z) || 1;
    b.vx *= 0.72; b.vz = b.vz * 0.72 + out * rng.range(0.4, 2.2); b.vy = b.vy * 0.72 + rng.range(0.3, 2.4);
    return;
  }
  const shooter = w.athletes[f.from];
  const front = Math.abs(b.y - 1.2) < 0.55 && Math.hypot(b.x - a.x, b.z - a.z) < 0.6;
  const hold = rng.chance(T.hold * full * (front ? 1 : 0.35) * clamp01((34 - v) / 16));
  emit(w, 'save', { side: a.side, pid: a.member.pid, other: shooter.member.pid, x: b.x, y: b.y, z: b.z, value: v * 3.6, data: { hold } });
  shotStopped(w, f, 'save');
  if (hold) { takeBall(w, a); return; }
  // rebound: aside and up, sometimes behind the goal, sometimes back into the court
  const side = Math.sign(b.z - a.z) || (rng.chance(0.5) ? 1 : -1);
  const away = v * rng.range(0.12, 0.34), back = rng.chance(0.42) ? end * rng.range(1, 4.5) : -end * rng.range(1.5, 6);
  freeBall(w, back, rng.range(0.6, 3.6), side * (1.2 + away));
}
