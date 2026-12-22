/** Legs of the brains: go to a point, stop there, walk around the others. */
import { COURT, GOAL } from '../../shared/constants';
import { angleDiff, clamp } from '../../shared/math';
import { Stance } from '../../shared/types';
import { speedLimit } from '../move';
import type { Athlete, World } from '../world';

export interface GoOptions {
  sprint?: boolean;
  /** share of the top speed, 1 by default */
  pace?: number;
  /** direction of the chest; undefined = direction of the run or ball (see Intent.face) */
  face?: number | null;
  stance?: Stance;
  /** arrives at speed instead of stopping at the point */
  through?: boolean;
  /** does not walk around the others (duel, screen) */
  straight?: boolean;
}

export const yawTo = (a: { x: number; z: number }, x: number, z: number) => Math.atan2(z - a.z, x - a.x);

/** Fills the movement of the intent. Returns the distance to the point. */
export function goTo(w: World, a: Athlete, x: number, z: number, o: GoOptions = {}): number {
  const i = a.intent;
  i.sprint = o.sprint ?? false;
  i.stance = o.stance ?? Stance.Attack;
  i.face = o.face === undefined ? null : o.face;
  a.mind.x = x;
  a.mind.z = z;
  if (aroundGoal(a, x, z)) { x = way.x; z = way.z; o = { ...o, through: true }; }
  const dx = x - a.x, dz = z - a.z, d = Math.hypot(dx, dz);
  if (d < 0.1 || (d < 0.25 && Math.hypot(a.vx, a.vz) < 0.25)) { i.mx = 0; i.mz = 0; return d; }
  let ux = dx / d, uz = dz / d;
  const top = Math.max(0.5, speedLimit(w, a, ux, uz));
  // braking distance, with some margin for the time constant of the legs
  const v = o.through ? top : Math.min(top, Math.sqrt(2 * 0.42 * a.skill.brake * Math.max(0, d - 0.04)));
  const pace = Math.min(o.pace ?? 1, v / top);
  if (!o.straight && d > 0.6) {
    const turn = around(w, a, ux, uz, Math.min(d, 1.7));
    if (turn !== 0) { const c = Math.cos(turn), s = Math.sin(turn), nx = ux * c - uz * s; uz = ux * s + uz * c; ux = nx; }
  }
  i.mx = ux * pace;
  i.mz = uz * pace;
  return d;
}

export function stay(a: Athlete, stance: Stance, face: number | null = null): void {
  const i = a.intent;
  i.mx = i.mz = 0;
  i.sprint = false;
  i.stance = stance;
  i.face = face;
  a.mind.x = a.x;
  a.mind.z = a.z;
}

const way = { x: 0, z: 0 };
/** the net with the space of a body around it (x from the goal line outwards), and the corners where one walks around it */
const NET = { x0: 0.05, x1: GOAL.depthBottom + 0.22, z: GOAL.halfWidth + 0.22 };
const CORNERS: readonly (readonly [number, number])[] = [[-0.5, 2.1], [-0.5, -2.1], [1.7, 2.1], [1.7, -2.1]];

/** The goal is an obstacle for those who fetch a ball behind it or in the net. True when `way` is a point to pass first. */
function aroundGoal(a: Athlete, x: number, z: number): boolean {
  const end = a.x >= 0 ? 1 : -1, ax = a.x * end - COURT.halfLength, tx = x * end - COURT.halfLength;
  if (ax < 0 && tx < 0) return false;
  const inside = (dx: number, dz: number) => dx > -0.1 && dx < GOAL.depthBottom && Math.abs(dz) < GOAL.halfWidth;
  const inNet = inside(ax, a.z);
  if (inNet !== inside(tx, z) && (inNet || ax > 0)) return pass(end, -0.7, inNet ? a.z * 0.9 : Math.sign(a.z) * (Math.abs(a.z) > 1.4 ? 1.9 : 1), ax, a.z, inNet);
  if (inNet || ax <= 0 && inside(tx, z) || !crossesNet(ax, a.z, tx, z)) return false;
  return corner(end, ax, a.z, tx, z);
}

/** goes to a point in front of the goal, around the net when he is outside of it */
function pass(end: number, x: number, z: number, ax: number, az: number, direct: boolean): boolean {
  if (!direct && crossesNet(ax, az, x, z)) return corner(end, ax, az, x, z);
  way.x = end * (COURT.halfLength + x); way.z = z;
  return true;
}

/** corner of the net on the shortest way to the point */
function corner(end: number, ax: number, az: number, tx: number, tz: number): boolean {
  let best = Infinity;
  for (const [cx, cz] of CORNERS) {
    if (crossesNet(ax, az, cx, cz)) continue;
    const d = Math.hypot(cx - ax, cz - az) + Math.hypot(tx - cx, tz - cz) + (crossesNet(cx, cz, tx, tz) ? 8 : 0);
    if (d < best) { best = d; way.x = end * (COURT.halfLength + cx); way.z = cz; }
  }
  return best < Infinity;
}

/** does the straight way from a to b go through the net? (segment against a box) */
function crossesNet(ax: number, az: number, bx: number, bz: number): boolean {
  let from = 0, to = 1;
  for (const [p, d, low, high] of [[ax, bx - ax, NET.x0, NET.x1], [az, bz - az, -NET.z, NET.z]] as const) {
    if (Math.abs(d) < 1e-6) { if (p <= low || p >= high) return false; continue; }
    const u = (low - p) / d, v = (high - p) / d;
    from = Math.max(from, Math.min(u, v));
    to = Math.min(to, Math.max(u, v));
  }
  return from < to;
}

/** angle to add to the direction (ux, uz) to walk around the closest body in the way */
function around(w: World, a: Athlete, ux: number, uz: number, look: number): number {
  let turn = 0, best = look;
  for (const o of w.athletes) {
    if (!o.on || o === a) continue;
    const dx = o.x - a.x, dz = o.z - a.z;
    const ahead = dx * ux + dz * uz;
    if (ahead < 0.15 || ahead > best) continue;
    const side = dz * ux - dx * uz; // > 0: on his right
    if (Math.abs(side) > 0.62) continue;
    best = ahead;
    turn = -(side >= 0 ? 1 : -1) * clamp((0.75 - Math.abs(side)) / ahead, 0, 1.1);
  }
  return turn;
}

/** true when the chest is turned towards the point within `angle` radians */
export const faces = (a: Athlete, x: number, z: number, angle: number) => Math.abs(angleDiff(a.yaw, yawTo(a, x, z))) < angle;
