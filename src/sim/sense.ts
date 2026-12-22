/** What everybody can see: distances, marking, danger of a pass. Refreshed once per tick, shared by all the brains. */
import { isDown } from '../shared/actions';
import { COURT } from '../shared/constants';
import { goalDistance } from '../shared/court';
import { clamp01 } from '../shared/math';
import { armsTop } from './hands';
import { heightAt } from './throws';
import { TUNING, byQuality, first, plays } from './world';
import type { Athlete, World } from './world';

const FAR = 99;

export function sense(w: World): void {
  const S = TUNING.sense;
  for (const a of w.athletes) {
    if (!a.on) continue;
    const dir = w.teams[a.side].dir;
    a.goalD = goalDistance(a.x, a.z, dir);
    a.ownD = goalDistance(a.x, a.z, -dir);
    a.opp = a.guard = -1;
    a.oppD = a.guardD = FAR;
    let gx = COURT.halfLength * dir - a.x, gz = -a.z;
    const gl = Math.max(0.1, Math.hypot(gx, gz));
    gx /= gl; gz /= gl;
    let free = 1;
    const start = first(a.side === 0 ? 1 : 0);
    for (let i = start; i < start + 7; i++) {
      const o = w.athletes[i];
      if (!plays(o)) continue;
      const dx = o.x - a.x, dz = o.z - a.z, d = Math.hypot(dx, dz);
      if (d < a.oppD) { a.oppD = d; a.opp = i; }
      const ahead = d > 0.01 ? (dx * gx + dz * gz) / d : 1; // 1 = exactly on the way to the goal
      if (ahead > 0.45 && d < a.guardD) { a.guardD = d; a.guard = i; }
      if (d < S.far) {
        const weight = (ahead > 0.1 ? 1 : S.behind) * (isDown(o.act) ? 0.1 : o.off > 0 ? 0.4 : 1);
        free *= 1 - 0.88 * weight * clamp01((S.far - d) / (S.far - S.near));
      }
    }
    a.pressure = 1 - free;
  }
}

/**
 * Risk (0..1) that an opponent of `a` touches a pass from (ax, ay, az) to (bx, by, bz) flying at `speed` m/s.
 * Same reasoning as the interception itself: reaction, way of the ball, reach of the arms.
 */
export function passRisk(w: World, a: Athlete, ay: number, bx: number, by: number, bz: number, speed: number): number {
  const T = TUNING.intercept;
  const dx = bx - a.x, dz = bz - a.z, l = Math.max(0.1, Math.hypot(dx, dz));
  const ux = dx / l, uz = dz / l;
  let safe = 1;
  const start = first(a.side === 0 ? 1 : 0);
  for (let i = start; i < start + 7; i++) {
    const o = w.athletes[i];
    if (!plays(o) || isDown(o.act)) continue;
    const along = Math.min(l + 0.3, (o.x - a.x) * ux + (o.z - a.z) * uz);
    if (along < 0.2) continue;
    const t = along / speed;
    // where he will be, if he goes on
    const ox = o.x + o.vx * t * 0.7 - a.x, oz = o.z + o.vz * t * 0.7 - a.z;
    const d = Math.abs(ox * uz - oz * ux);
    if (d > 2.6) continue;
    const y = heightAt(ay, by, l, Math.min(along, l), speed);
    const q = o.skill.q.int;
    if (y > o.skill.reachUp + 0.12) continue;
    const time = Math.max(0, t - byQuality(T.react, q));
    const hand = 0.3 + Math.min(o.skill.reachOut - 0.2, time * T.arm) + Math.min(1.1, time * 2.2);
    const wall = d < 0.34 && y < Math.max(armsTop(o), o.y + 1.65) ? 0.8 : 0; // straight into the body or the raised arms
    const touch = time > 0 ? byQuality(T.touch, q) * clamp01((hand - d) / 0.45) : 0;
    safe *= 1 - Math.max(wall, touch);
  }
  return 1 - safe;
}
