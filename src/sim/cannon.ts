/**
 * Hidden extra of the matches played on one device: a toy cannon on the shoulder of the player driven by a human.
 * With the ball it throws the ball at the goal; without the ball it throws foam balls that knock the opponents over for a moment.
 */
import { angleDiff } from '../shared/math';
import { BALL, COURT, GRAVITY } from '../shared/constants';
import { other } from '../shared/court';
import { isDown } from '../shared/actions';
import { endAct, fall } from './actions';
import { chooseAim } from './ai/carrier';
import { freeBall } from './hands';
import { heightOf } from './skills';
import { bodyPoint, releaseCannon } from './throws';
import { emit, first, holderOf, plays } from './world';
import type { Athlete, Pilot, World } from './world';

/** Foam ball in the air or on the floor. */
export interface Shell {
  id: number;
  side: 0 | 1;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  t: number;
  /** it touched somebody or the floor: it does nothing more */
  spent: boolean;
}

/** mouth of the cannon, on the shoulder that does not throw: [forward, up, right] of the reference athlete */
export const MUZZLE = [0.62, 1.66, -0.24] as const;
/** seconds between two throws, speed of the foam, its longest life, how far it is aimed, seconds on the floor for the victim */
const RELOAD = 0.65, SPEED = 30, LIFE = 2.4, RANGE = 27, REST = 0.7, MOST = 8;

export function toggleCannon(w: World, index: number): boolean {
  const p = w.pilots[index];
  if (!p) return false;
  p.cannon = !p.cannon;
  return p.cannon;
}

/** 1 just after a throw .. 0 loaded again */
export const cannonHeat = (w: World, p: Pilot) => Math.max(0, 1 - (w.time - p.firedAt) / RELOAD);

export function fireCannon(w: World, index: number): boolean {
  const p = w.pilots[index], a = p && p.slot >= 0 ? w.athletes[p.slot] : null;
  if (!a || !p.cannon || !plays(a) || isDown(a.act) || cannonHeat(w, p) > 0) return false;
  const mine = w.ball.owner === a.slot, r = w.restart;
  if (!w.live && !(mine && r && r.ready && r.taker === a.slot)) return false;
  p.firedAt = w.time;
  if (mine) throwBallAtGoal(w, a, p);
  else throwFoam(w, a);
  return true;
}

const aim = { z: 0, y: 0 };

function throwBallAtGoal(w: World, a: Athlete, p: Pilot): void {
  if (p.aim) [aim.z, aim.y] = p.aim; else chooseAim(w, a, aim);
  p.loading = p.passing = -1;
  a.intent.act = null;
  endAct(a);
  releaseCannon(w, a, MUZZLE, aim.z, aim.y);
}

const mouth = { x: 0, y: 0, z: 0 };

function throwFoam(w: World, a: Athlete): void {
  const i = a.intent, yaw = Math.hypot(i.mx, i.mz) > 0.3 ? Math.atan2(i.mz, i.mx) : a.yaw;
  bodyPoint(a, MUZZLE, mouth);
  const v = victim(w, a, yaw);
  let dx = Math.cos(yaw), dz = Math.sin(yaw), dy = 0.02;
  if (v) {
    const t = Math.hypot(v.x - mouth.x, v.z - mouth.z) / SPEED, x = v.x + v.vx * t - mouth.x, z = v.z + v.vz * t - mouth.z, l = Math.max(0.3, Math.hypot(x, z));
    dx = x / l; dz = z / l;
    dy = (v.y + 1.15 - mouth.y) / l + (GRAVITY / 2) * l / (SPEED * SPEED);
  }
  const list = w.shells;
  if (list.length >= MOST) list.shift();
  list.push({ id: ++w.flights, side: a.side, x: mouth.x, y: mouth.y, z: mouth.z, vx: dx * SPEED, vy: dy * SPEED, vz: dz * SPEED, t: 0, spent: false });
  emit(w, 'cannon', { side: a.side, pid: a.member.pid, x: mouth.x, y: mouth.y, z: mouth.z });
}

/** the opponent in front of the player; the one who has the ball first */
function victim(w: World, a: Athlete, yaw: number): Athlete | null {
  const h = holderOf(w), start = first(other(a.side));
  let best: Athlete | null = null, bestV = Infinity;
  for (let s = start; s < start + 7; s++) {
    const o = w.athletes[s];
    if (!plays(o) || isDown(o.act)) continue;
    const d = Math.hypot(o.x - a.x, o.z - a.z), off = Math.abs(angleDiff(yaw, Math.atan2(o.z - a.z, o.x - a.x)));
    if (d > RANGE || off > (o === h ? 1.1 : 0.6)) continue;
    const v = off * 1.5 + d * 0.07 - (o === h ? 1.2 : 0);
    if (v < bestV) { bestV = v; best = o; }
  }
  return best;
}

export function updateCannon(w: World, dt: number): void {
  const list = w.shells;
  for (let k = list.length - 1; k >= 0; k--) {
    const s = list[k];
    s.t += dt;
    if (s.t > LIFE) { list.splice(k, 1); continue; }
    // two halves of a step: a fast ball does not go through a body
    for (let h = 0; h < 2; h++) {
      s.vy -= GRAVITY * dt * 0.5;
      s.x += s.vx * dt * 0.5; s.y += s.vy * dt * 0.5; s.z += s.vz * dt * 0.5;
      if (s.y < BALL.radius) {
        s.y = BALL.radius; s.vy = Math.abs(s.vy) * 0.45;
        s.vx *= 0.6; s.vz *= 0.6;
        s.spent = true;
      }
      if (!s.spent) touch(w, s);
    }
    if (Math.abs(s.x) > COURT.halfLength + 6 || Math.abs(s.z) > COURT.halfWidth + 4) { s.vx *= -0.3; s.vz *= -0.3; s.spent = true; } // boards and stands
  }
}

function touch(w: World, s: Shell): void {
  const start = first(other(s.side));
  for (let i = start; i < start + 7; i++) {
    const o = w.athletes[i];
    if (!plays(o) || isDown(o.act) || Math.hypot(o.x - s.x, o.z - s.z) > 0.42 || s.y < o.y || s.y > o.y + heightOf(o)) continue;
    const l = Math.hypot(s.vx, s.vz) || 1, ux = s.vx / l, uz = s.vz / l;
    emit(w, 'contact', { side: s.side, pid: '', other: o.member.pid, x: s.x, y: s.y, z: s.z, value: 1 });
    if (w.live) {
      if (w.ball.owner === o.slot) freeBall(w, o.vx * 0.4 + ux * 1.5, 1.2, o.vz * 0.4 + uz * 1.5);
      o.intent.act = null;
      fall(w, o, ux, uz, REST);
      o.vx += ux * 2.6; o.vz += uz * 2.6;
    }
    s.vx *= -0.16; s.vz *= -0.16; s.vy = 1.6;
    s.spent = true;
    return;
  }
}
