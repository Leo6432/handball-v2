/**
 * Hidden extra: a toy cannon on the shoulder of the player driven by a human.
 * With the ball it throws the ball at the goal; without the ball it throws foam balls that knock the opponents over for a moment, as fast as the
 * button is pressed, or in a burst while it is held. The C key takes it out and fires; it puts itself away when nobody fires any more.
 */
import { angleDiff, clamp } from '../shared/math';
import { BALL, COURT, GRAVITY } from '../shared/constants';
import { other } from '../shared/court';
import { isDown } from '../shared/actions';
import { Phase } from '../shared/types';
import { endAct, fall } from './actions';
import { chooseAim } from './ai/carrier';
import { freeBall } from './hands';
import { heightOf } from './skills';
import { bodyPoint, releaseCannon } from './throws';
import { emit, first, holderOf, isKeeper, plays } from './world';
import type { PlayerInput } from '../shared/types';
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
/** seconds between two throws, of the kick that is seen, without a throw before it is put away; speed of the foam, its longest life, how far it is aimed, seconds on the floor for the victim, most foam in the air */
const RELOAD = 0.06, KICK = 0.3, AWAY = 5, SPEED = 32, LIFE = 1.5, RANGE = 27, REST = 0.7, MOST = 24;

/** 1 just after a throw .. 0 at rest */
export const cannonHeat = (w: World, p: Pilot) => clamp(1 - (w.time - p.firedAt) / KICK, 0, 1);

/** nobody fires any more: the cannon goes away by itself */
export function restCannon(w: World, p: Pilot): void {
  if (p.cannon && !p.aiming && w.time - p.cannonAt > AWAY) p.cannon = false;
}

/** moments when nobody plays */
const QUIET: readonly Phase[] = [Phase.Intro, Phase.HalfTime, Phase.Timeout, Phase.FullTime];

/** Takes the cannon out if needed, and throws. True when the player has it. */
export function fireCannon(w: World, index: number): boolean {
  const p = w.pilots[index], a = p && p.slot >= 0 ? w.athletes[p.slot] : null;
  if (!a || !plays(a) || isKeeper(a) || QUIET.includes(w.phase)) return false;
  p.cannon = true;
  p.cannonAt = w.time;
  if (isDown(a.act) || w.time - p.firedAt < RELOAD) return true;
  const mine = w.ball.owner === a.slot, r = w.restart;
  if (mine && !w.live && !(r && r.ready && r.taker === a.slot)) return true;
  p.firedAt = w.time;
  if (mine) throwBallAtGoal(w, a, p);
  else throwFoam(w, a, p);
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

/** Without the ball: PlayerInput.aimHigh / aimSide give a direction on the floor (x, z) when the mouse points, otherwise the stick does. */
export function aimFoam(w: World, a: Athlete, p: Pilot, input: PlayerInput): void {
  p.direct = Math.hypot(input.aimSide, input.aimHigh) > 0.5;
  p.heading = p.direct ? Math.atan2(input.aimSide, input.aimHigh) : Math.hypot(input.mx, input.mz) > 0.3 ? Math.atan2(input.mz, input.mx) : null;
  p.foe = victim(w, a, p)?.slot ?? -1;
}

function throwFoam(w: World, a: Athlete, p: Pilot): void {
  const yaw = p.heading ?? a.yaw;
  bodyPoint(a, MUZZLE, mouth);
  const v = victim(w, a, p);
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

/** The opponent under the mouse, or the one in the direction of the stick; without any wish the closest. The one who has the ball comes first. */
function victim(w: World, a: Athlete, p: Pilot): Athlete | null {
  const yaw = p.heading ?? a.yaw, free = p.heading === null;
  const h = holderOf(w), start = first(other(a.side));
  let best: Athlete | null = null, bestV = Infinity;
  for (let s = start; s < start + 7; s++) {
    const o = w.athletes[s];
    if (!plays(o) || isDown(o.act)) continue;
    const d = Math.hypot(o.x - a.x, o.z - a.z), off = Math.abs(angleDiff(yaw, Math.atan2(o.z - a.z, o.x - a.x)));
    if (d > RANGE || off > (free ? Math.PI : p.direct ? 0.08 + Math.atan2(0.9, d) : o === h ? 1.1 : 0.6)) continue;
    const v = p.direct ? off : off * (free ? 0.3 : 1.5) + d * 0.07 - (o === h ? 1.2 : 0);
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
