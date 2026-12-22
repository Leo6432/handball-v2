/**
 * Geometry of the court, shared by the simulation, the AI, the renderer and the HUD.
 * `end` = +1 for the goal on x = +20, -1 for the goal on x = -20.
 */
import { COURT, GOAL } from './constants';
import type { Pos, Side } from './types';

/** distance on the floor to the goal line segment between the posts: < 6 = inside the goal area, < 9 = inside the free throw line */
export function goalDistance(x: number, z: number, end: number): number {
  const dx = COURT.halfLength - x * end;
  const dz = Math.max(0, Math.abs(z) - GOAL.halfWidth);
  // a point behind the goal line is measured to the line itself
  return Math.hypot(dx, dz);
}

export const inGoalArea = (x: number, z: number, end: number) => goalDistance(x, z, end) < COURT.goalArea;

/** closest point outside the goal area (margin included); returns the same point when it is already outside */
export function pushOutOfArea(x: number, z: number, end: number, margin = 0, out: { x: number; z: number } = { x: 0, z: 0 }) {
  const r = COURT.goalArea + margin;
  const d = goalDistance(x, z, end);
  out.x = x;
  out.z = z;
  if (d >= r) return out;
  const cz = Math.max(-GOAL.halfWidth, Math.min(GOAL.halfWidth, z)); // closest point of the goal segment
  let dx = x - COURT.halfLength * end;
  let dz = z - cz;
  const l = Math.hypot(dx, dz);
  if (l < 1e-6) { dx = -end; dz = 0; } else { dx /= l; dz /= l; }
  out.x = COURT.halfLength * end + dx * r;
  out.z = cz + dz * r;
  return out;
}

/** point of the line at `radius` metres of the goal, for a lateral parameter s in -1..1 (from one side of the goal to the other) */
export function arcPoint(end: number, radius: number, s: number, out: { x: number; z: number } = { x: 0, z: 0 }) {
  const quarter = (Math.PI / 2) * radius;
  const total = quarter + GOAL.halfWidth; // half of the length of the line
  const l = Math.max(-1, Math.min(1, s)) * total;
  if (Math.abs(l) <= GOAL.halfWidth) {
    out.x = end * (COURT.halfLength - radius);
    out.z = l;
  } else {
    const a = (Math.abs(l) - GOAL.halfWidth) / radius;
    out.x = end * (COURT.halfLength - radius * Math.cos(a));
    out.z = Math.sign(l) * (GOAL.halfWidth + radius * Math.sin(a));
  }
  return out;
}

/** opening angle (radians) of the goal seen from a point of the floor: 0 in the corner, large in front of the goal */
export function goalAngle(x: number, z: number, end: number): number {
  const gx = COURT.halfLength * end;
  const a = Math.atan2(GOAL.halfWidth - z, (gx - x) * end);
  const b = Math.atan2(-GOAL.halfWidth - z, (gx - x) * end);
  return Math.abs(a - b);
}

export const inCourt = (x: number, z: number, margin = 0) =>
  Math.abs(x) <= COURT.halfLength + margin && Math.abs(z) <= COURT.halfWidth + margin;

/**
 * Team axes. `dir` = direction of attack (+1 or -1 on x).
 *   depth = metres from the opponent goal line (0 = goal line, 20 = centre line, 40 = own goal line)
 *   width = metres to the RIGHT of the attackers (right wing > 0, left wing < 0)
 */
export const depthOf = (x: number, dir: number) => COURT.halfLength - x * dir;
export const widthOf = (z: number, dir: number) => z * dir;
export const worldX = (depth: number, dir: number) => (COURT.halfLength - depth) * dir;
export const worldZ = (width: number, dir: number) => width * dir;

/** usual places in positional attack, as [depth, width] */
export const ATTACK_SPOTS: Record<Pos, [number, number]> = {
  GK: [35.5, 0],
  LW: [2.6, -9.0],
  LB: [10.2, -5.2],
  CB: [10.6, 0],
  RB: [10.2, 5.2],
  RW: [2.6, 9.0],
  PV: [6.6, 0.8],
};

/** index in the team (slot % 7) of each position */
export const POS_INDEX: Record<Pos, number> = { GK: 0, LW: 1, LB: 2, CB: 3, RB: 4, RW: 5, PV: 6 };
export const POSITIONS: readonly Pos[] = ['GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV'];
export const slotOf = (side: Side, pos: Pos) => side * 7 + POS_INDEX[pos];
export const sideOf = (slot: number): Side => (slot < 7 ? 0 : 1);
export const other = (side: Side): Side => (side === 0 ? 1 : 0);

/** rotation about Y of a model that faces +Z, for a yaw of the simulation (yaw 0 = +x, PI/2 = +z) */
export const modelRotation = (yaw: number) => Math.PI / 2 - yaw;

export const POS_LABEL: Record<Pos, { short: string; name: string }> = {
  GK: { short: 'GB', name: 'Gardien' },
  LW: { short: 'ALG', name: 'Ailier gauche' },
  LB: { short: 'ARG', name: 'Arrière gauche' },
  CB: { short: 'DC', name: 'Demi-centre' },
  RB: { short: 'ARD', name: 'Arrière droit' },
  RW: { short: 'ALD', name: 'Ailier droit' },
  PV: { short: 'PVT', name: 'Pivot' },
};
