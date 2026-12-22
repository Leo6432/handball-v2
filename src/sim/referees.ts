/** The two referees: one behind the attack, one beside the goal; their gestures. */
import { ACTIONS, Act } from '../shared/actions';
import { COURT } from '../shared/constants';
import { angleDiff, clamp, damp } from '../shared/math';
import type { RefereeBody, World } from './world';

const RUN = 5.2;

/** Shows a gesture: `lead` = the referee who took the decision (the closest to the ball), otherwise his colleague. */
export function gesture(w: World, act: Act, arg = 0, lead = true): void {
  const near = closestReferee(w), r = w.referees[lead ? near : 1 - near], d = ACTIONS[act];
  r.act = act;
  r.actT = 0;
  r.actKey = d.key;
  r.actDur = d.dur;
  r.arg = arg;
}

function closestReferee(w: World): 0 | 1 {
  const b = w.ball, [r, s] = w.referees;
  return Math.hypot(r.x - b.x, r.z - b.z) <= Math.hypot(s.x - b.x, s.z - b.z) ? 0 : 1;
}

export function updateReferees(w: World, dt: number): void {
  const b = w.ball, side = w.possession;
  const end = side < 0 ? 0 : w.teams[side as 0 | 1].dir;
  // the goal referee of one half is the court referee of the other half
  for (const r of w.referees) {
    const mine = r === w.referees[0] ? 1 : -1; // half in which he is behind the goal line
    let x: number, z: number;
    if (end === 0) { x = mine * 1.2; z = 0.8; } else if (mine === end) {
      x = end * (COURT.halfLength + 0.7);
      z = b.z > 0 ? -3.4 : 3.4; // on the free side of the goal
      if (b.x * end < 2) x = end * 11;
    } else {
      x = clamp(b.x - end * 6, -17, 17);
      z = clamp(b.z * 0.35 + 4.5, -8, 8);
    }
    walk(r, x, z, Math.atan2(b.z - r.z, b.x - r.x), dt);
    if (r.act !== Act.None) {
      r.actT += dt;
      if (r.actT >= r.actDur && !(ACTIONS[r.act].hold && w.attack.passive > 0)) { r.act = Act.None; r.actT = r.actKey = r.actDur = 0; }
    }
  }
}

function walk(r: RefereeBody, x: number, z: number, look: number, dt: number): void {
  const dx = x - r.x, dz = z - r.z, d = Math.hypot(dx, dz);
  const v = d < 0.4 ? 0 : Math.min(RUN, d * 1.6);
  r.vx = damp(r.vx, d > 0.01 ? (dx / d) * v : 0, 4, dt);
  r.vz = damp(r.vz, d > 0.01 ? (dz / d) * v : 0, 4, dt);
  r.x += r.vx * dt;
  r.z += r.vz * dt;
  const run = Math.hypot(r.vx, r.vz);
  const yaw = run > 3.2 ? Math.atan2(r.vz, r.vx) : look; // turns his back to the ball only when he sprints
  r.yaw += angleDiff(r.yaw, yaw) * (1 - Math.exp(-6 * dt));
}
