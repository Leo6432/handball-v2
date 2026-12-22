/** Fast break of the team that won the ball, retreat of the other one. */
import { ACTIONS, Act } from '../../shared/actions';
import { COURT } from '../../shared/constants';
import { other, worldX, worldZ } from '../../shared/court';
import { clamp } from '../../shared/math';
import { Stance } from '../../shared/types';
import type { Pos } from '../../shared/types';
import { passRisk } from '../sense';
import { aimPass } from '../throws';
import type { Point } from '../throws';
import { first, holderOf, isKeeper, plays } from '../world';
import type { Athlete, PassRequest, World } from '../world';
import { carry } from './carrier';
import { defend, defendSpot } from './defence';
import { depthFor, widthFor } from './plan';
import { goTo, yawTo } from './steer';

const meet: Point = { x: 0, y: 0, z: 0 };
const point = { x: 0, z: 0 };

/** lanes of the first and second waves: [depth, width] */
const LANES: Record<Pos, readonly [number, number]> = {
  GK: [35, 0], LW: [6.8, -7.4], LB: [10.2, -4.6], CB: [11, -0.4], RB: [10.2, 4.6], RW: [6.8, 7.4], PV: [7, 1.2],
};

/**
 * Attackers without the ball run into the space, each in his lane. The wings and the pivot go first; the backs stay
 * close enough to the ball to help the carrier.
 */
export function runForward(w: World, a: Athlete): void {
  const dir = w.teams[a.side].dir, [depth, width] = LANES[a.pos], my = depthFor(w, a.side, a.x), ball = depthFor(w, a.side, w.ball.x);
  const first = a.pos === 'LW' || a.pos === 'RW' || a.pos === 'PV', fast = w.attack.fast;
  const goal = Math.max(depth, ball - (first ? (fast ? 26 : 15) : 9));
  // along his side first, then towards the goal
  const x = worldX(my > goal + 9 ? my - 9 : goal, dir), z = worldZ(my > 16 ? width * 1.12 : width, dir);
  const running = my > goal + 1.5;
  goTo(w, a, clamp(x, -19, 19), clamp(z, -9.3, 9.3), {
    sprint: running && fast, pace: fast ? 1 : 0.75, through: running, stance: Stance.Attack,
    face: running && my > 14 ? null : yawTo(a, w.ball.x, w.ball.z),
  });
}

/** Best team mate ahead of the carrier: free, reachable, closer to the goal. */
export function longPass(w: World, a: Athlete, least: number): PassRequest | null {
  const my = isKeeper(a) ? 1.9 : 1.8;
  let best: PassRequest | null = null, bestV = least;
  for (let i = first(a.side) + 1; i < first(a.side) + 7; i++) {
    const r = w.athletes[i];
    if (r === a || !plays(r) || r.air) continue;
    const d = Math.hypot(r.x - a.x, r.z - a.z), ahead = a.goalD - r.goalD;
    if (ahead < 3 || d > 32) continue;
    const req: PassRequest = { k: 'pass', to: i, act: d > 13 ? Act.PassLong : Act.PassRun, loft: d > 13 ? 0.15 : 0 };
    const wait = ACTIONS[req.act].key, x = a.x + a.vx * wait, z = a.z + a.vz * wait;
    const time = aimPass(w, a, req, x, a.y + my, z, meet);
    const risk = passRisk(w, a, wait, a.y + my, meet.x, meet.y, meet.z, Math.hypot(meet.x - x, meet.z - z) / Math.max(0.1, time));
    const v = (1 - risk) * (0.35 + 0.02 * ahead + 0.25 * (1 - r.pressure)) - risk * 0.6 - (d > 20 ? 0.08 : 0);
    if (v > bestV) { bestV = v; best = req; }
  }
  return best;
}

/** Carrier in the open court: passes to a player ahead, otherwise runs with the ball. */
export function carryForward(w: World, a: Athlete): void {
  if (a.goalD < 11.5) { carry(w, a); return; }
  const i = a.intent, dir = w.teams[a.side].dir, width = widthFor(w, a.side, a.z);
  const free = a.guardD > 4;
  i.dribble = true;
  goTo(w, a, worldX(8, dir), worldZ(width * 0.6, dir), { sprint: free || a.guardD > 2.5, pace: a.guardD < 2 ? 0.6 : 1, through: true, stance: Stance.Attack });
  if (i.act !== null || a.act !== Act.None || a.ballT < 0.2) return;
  if (w.tick % 6 !== a.slot % 6) return;
  const req = longPass(w, a, free ? 0.55 : a.guardD < 2 || a.grip > 0.2 ? 0.05 : 0.42);
  if (req) i.act = req;
  else if ((a.guardD < 2 || a.grip > 0.2) && a.holdT < 2) { // nobody ahead: he waits for his team
    w.attack.fast = false;
  }
}

/** Defenders who are not in their half yet sprint back; the closest one slows the carrier down. */
export function getBack(w: World, a: Athlete): void {
  if (a.ownD < 11.5) { defend(w, a); return; }
  const h = holderOf(w);
  defendSpot(w, a, point);
  if (h && h.side !== a.side && closestInFront(w, a, h)) {
    const dir = w.teams[h.side].dir, gx = COURT.halfLength * dir - h.x, l = Math.max(0.1, Math.hypot(gx, h.z));
    point.x = h.x + (gx / l) * 1.6 + h.vx * 0.35;
    point.z = h.z - (h.z / l) * 1.6 + h.vz * 0.35;
  }
  const far = Math.hypot(point.x - a.x, point.z - a.z);
  goTo(w, a, point.x, point.z, { sprint: far > 4 && w.attack.fast, stance: far > 3 ? Stance.Relaxed : Stance.Defence, face: far > 4 ? null : yawTo(a, w.ball.x, w.ball.z), through: far > 6 });
}

/** is he the best placed defender between the carrier and the goal? */
function closestInFront(w: World, a: Athlete, h: Athlete): boolean {
  let best = -1, bestD = 9;
  for (let i = first(other(h.side)) + 1; i < first(other(h.side)) + 7; i++) {
    const d = w.athletes[i];
    if (!plays(d) || d.ownD > h.goalD + 0.5) continue;
    const dist = Math.hypot(d.x - h.x, d.z - h.z);
    if (dist < bestD) { bestD = dist; best = i; }
  }
  return best === a.slot;
}
