/** Probability that a shot becomes a goal, from its situation. Used by the brains, the events and the statistics. */
import { Act } from '../shared/actions';
import { COURT } from '../shared/constants';
import { goalAngle, goalDistance, other } from '../shared/court';
import { clamp, clamp01 } from '../shared/math';
import type { ShotInfo, ShotZone } from '../shared/types';
import { Phase } from '../shared/types';
import type { Athlete, ShotRequest, World } from './world';
import { isKeeper } from './world';

/** success of a free shooter of a good team against a good goalkeeper, by distance to the goal line [m, probability] */
const BY_DISTANCE: readonly (readonly [number, number])[] = [
  [3, 0.84], [5, 0.79], [6, 0.74], [7, 0.64], [8, 0.52], [9, 0.43], [10, 0.36], [11, 0.28], [13, 0.17], [16, 0.08], [24, 0.02],
];

function byDistance(d: number): number {
  const t = BY_DISTANCE;
  if (d <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (d < t[i][0]) return t[i - 1][1] + ((t[i][1] - t[i - 1][1]) * (d - t[i - 1][0])) / (t[i][0] - t[i - 1][0]);
  }
  return t[t.length - 1][1];
}

/** share of the goal seen from this place: 1 in front, small in the corner */
export const openness = (x: number, z: number, end: number) => clamp01(goalAngle(x, z, end) / 0.33);

/** nobody protects the goal at the end `end` */
export function goalIsEmpty(w: World, end: number): boolean {
  const g = w.athletes[w.teams[0].dir === end ? 7 : 0]; // slot of the goalkeeper who defends this end
  return !g.on || goalDistance(g.x, g.z, end) > COURT.goalArea + 1.5;
}

/**
 * Chance of a goal for a shot released from (x, z). `pressure` 0..1 = defenders around (hurried gesture, blocked ball),
 * `held` 0..1 = grip of a defender.
 */
export function shotChance(w: World, a: Athlete, x: number, z: number, pressure: number, held: number): number {
  const end = w.teams[a.side].dir;
  const d = goalDistance(x, z, end);
  const open = openness(x, z, end);
  if (goalIsEmpty(w, end)) return clamp(0.96 - 0.012 * d - 0.35 * pressure, 0.1, 0.97) * (0.4 + 0.6 * open);
  const q = a.skill.q;
  const place = open < 0.8 && d < 8 ? q.aile : d < 7.6 ? q.six : q.loin;
  const g = w.athletes[other(a.side) * 7];
  const guard = isKeeper(g) ? (d > 7.6 ? g.skill.qk.loin : open < 0.8 ? g.skill.qk.aile : g.skill.qk.duel) : 0;
  let p = byDistance(d) * (0.18 + 0.82 * open * (2 - open));
  p += 0.2 * ((place + q.pre) / 2 - 0.65) - 0.16 * ((guard + g.skill.qk.ref) / 2 - 0.65);
  p *= 1 - (d > 7.6 ? 0.5 : 0.34) * pressure;
  return clamp(p * (1 - 0.5 * held), 0.01, 0.95);
}

/** chance of the shot that this athlete could take now, with the usual step and jump towards the goal */
export function chanceNow(w: World, a: Athlete): number {
  const end = w.teams[a.side].dir;
  const ahead = 1.1 + 0.18 * Math.hypot(a.vx, a.vz); // the jump brings him closer
  const gx = COURT.halfLength * end - a.x, gz = -a.z * 0.6, l = Math.max(0.1, Math.hypot(gx, gz));
  return shotChance(w, a, a.x + (gx / l) * ahead, a.z + (gz / l) * ahead, a.pressure, a.grip);
}

export function shotZone(w: World, a: Athlete, act: Act): ShotZone {
  if (act === Act.Shot7m || w.phase === Phase.SevenMetre) return 'sept';
  const end = w.teams[a.side].dir, d = goalDistance(a.x, a.z, end);
  if (d > 13) return 'loin';
  if (w.attack.fast) return 'contre';
  if (act === Act.ShotWing || (openness(a.x, a.z, end) < 0.8 && d < 7.6)) return 'aile';
  return d < 7.6 ? 'six' : 'neuf';
}

/** description of a shot at its release, published in the events */
export function shotInfo(w: World, a: Athlete, req: ShotRequest): ShotInfo {
  const zone = shotZone(w, a, req.act), end = w.teams[a.side].dir;
  const info: ShotInfo = { zone, act: req.act, xg: zone === 'sept' ? 0.76 : shotChance(w, a, a.x, a.z, a.pressure, a.grip) };
  if (req.lob) info.lob = true;
  if (req.spin) info.spin = true;
  if (goalIsEmpty(w, end)) info.emptyGoal = true;
  return info;
}
