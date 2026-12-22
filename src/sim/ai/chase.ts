/** Going to a ball in the air or on the floor: who goes, and where he can take it first. */
import { DT } from '../../shared/constants';
import { inGoalArea } from '../../shared/court';
import { Stance } from '../../shared/types';
import { pathIndex, pathOf } from '../ball';
import { TUNING, isKeeper, plays } from '../world';
import type { Athlete, World } from '../world';
import { goTo, yawTo } from './steer';

/** slots that go to a free ball, per side: the fastest one, and a second one when they are close */
const chase: [number[], number[]] = [[], []];

export const chases = (a: Athlete) => chase[a.side].includes(a.slot);

/** seconds before this athlete can touch the free ball, Infinity when he never can in the predicted time */
function reachTime(w: World, a: Athlete): number {
  const p = pathOf(w), now = pathIndex(p, w.time);
  for (let k = now; k < p.n; k += 3) {
    const t = (k - now) * DT;
    if (p.y[k] > a.skill.reachUp) continue;
    if (Math.hypot(p.x[k] - a.x, p.z[k] - a.z) < TUNING.catch.easy + a.skill.run * 1.1 * Math.max(0, t - 0.25)) return t;
  }
  const last = p.n - 1;
  return 2.5 + Math.hypot(p.x[last] - a.x, p.z[last] - a.z) / a.skill.sprint;
}

export function chooseChasers(w: World): void {
  chase[0].length = chase[1].length = 0;
  const b = w.ball;
  if (!w.live || b.owner >= 0 || (b.flight && b.state === 'air')) return;
  const end = b.x >= 0 ? 1 : -1, area = inGoalArea(b.x, b.z, end) && b.y < 0.6;
  for (let side = 0; side < 2; side++) {
    let best = -1, second = -1, tBest = Infinity, tSecond = Infinity;
    for (const a of w.athletes) {
      if (a.side !== side || !plays(a) || a.off > 0) continue;
      if (area !== isKeeper(a)) continue; // the floor of the goal area belongs to the goalkeeper, the rest to the others
      const t = reachTime(w, a);
      if (t < tBest) { second = best; tSecond = tBest; best = a.slot; tBest = t; } else if (t < tSecond) { second = a.slot; tSecond = t; }
    }
    if (best >= 0) chase[side].push(best);
    if (second >= 0 && tSecond < tBest + 0.25) chase[side].push(second);
  }
}

/** Runs to the point where he can take the ball first, and arrives there with the ball. */
export function runToBall(w: World, a: Athlete): void {
  const p = pathOf(w), now = pathIndex(p, w.time), b = w.ball, i = a.intent;
  const l = Math.max(0.1, Math.hypot(b.vx, b.vz)), ux = b.vx / l, uz = b.vz / l;
  const behind = l > 3 ? 0.3 : 0; // the ball is taken in front of the body
  const speed = Math.hypot(a.vx, a.vz);
  let at = now, closest = Infinity;
  for (let k = now; k < p.n; k += k < now + 16 ? 1 : 3) {
    if (p.y[k] > a.skill.reachUp * 0.92) continue;
    const t = (k - now) * DT;
    const need = Math.hypot(p.x[k] + ux * behind - a.x, p.z[k] + uz * behind - a.z);
    const late = need - Math.min(a.skill.sprint, speed + a.skill.accel * 0.45 * t) * t;
    if (late < closest) { closest = late; at = k; }
    if (late < 0.25) break;
  }
  const x = p.x[at] + ux * behind, z = p.z[at] + uz * behind;
  const need = Math.hypot(x - a.x, z - a.z) / Math.max(0.12, (at - now) * DT);
  goTo(w, a, x, z, { sprint: need > a.skill.run * 0.9, face: yawTo(a, b.x, b.z), stance: Stance.Attack, through: true, straight: true });
  if (!b.flight) return;
  // a pass: his speed is chosen to meet the ball, not to wait for it
  const pace = Math.min(1, need / Math.max(1, i.sprint ? a.skill.sprint : a.skill.run)), m = Math.hypot(i.mx, i.mz);
  if (m > 0.01) { i.mx *= pace / m; i.mz *= pace / m; }
}
