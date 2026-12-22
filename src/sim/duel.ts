/**
 * Duel between the carrier of the ball and the defenders: hold, feints, steals, fouls.
 * The hold (`grip` 0..1) slows the attacker down and spoils his gestures; when it is firm the referee whistles.
 */
import { Act, isDown } from '../shared/actions';
import { clamp, clamp01 } from '../shared/math';
import { callFoul } from './flow';
import { freeBall } from './hands';
import { TUNING, emit, first, holderOf, isKeeper, plays } from './world';
import type { Athlete, World } from './world';

/** Contacts of the tick, then the hold on the carrier. Called after the bodies have moved. */
export function updateDuels(w: World, dt: number): void {
  readContacts(w, dt);
  const h = holderOf(w);
  for (const a of w.athletes) {
    if (a.on && a !== h && a.grip > 0) a.grip = Math.max(0, a.grip - TUNING.duel.open * dt);
  }
  if (h && w.live && !isKeeper(h)) holdCarrier(w, h, dt);
}

/** publishes who touches whom, and the shocks */
function readContacts(w: World, dt: number): void {
  for (const a of w.athletes) {
    a.contactT = a.contact >= 0 ? a.contactT + dt : 0;
    a.contact = -1;
  }
  for (let i = 0; i < w.touching; i++) {
    const c = w.contacts[i], a = w.athletes[c.a], b = w.athletes[c.b];
    if (a.side === b.side) continue;
    a.contact = b.slot;
    b.contact = a.slot;
    if (c.speed > 1.6) emit(w, 'contact', { side: b.side, pid: b.member.pid, other: a.member.pid, x: (a.x + b.x) / 2, y: 1.2, z: (a.z + b.z) / 2, value: clamp01(c.speed / 6) });
  }
}

/** strength of the defender compared with the attacker, about -1 .. 1 */
const advantage = (d: Athlete, a: Athlete) =>
  0.65 * d.skill.q.def + 0.35 * d.skill.q.fo - 0.45 * a.skill.q.fo - 0.55 * a.skill.q.dri;

/** The closest defender in front of the carrier takes hold of him. */
function holdCarrier(w: World, a: Athlete, dt: number): void {
  const T = TUNING.duel;
  let best: Athlete | null = null, bestD = Infinity;
  const start = first(a.side === 0 ? 1 : 0);
  for (let i = start; i < start + 7; i++) {
    const d = w.athletes[i];
    if (!plays(d) || isKeeper(d) || d.off > 0 || d.air || isDown(d.act)) continue;
    const dist = Math.hypot(d.x - a.x, d.z - a.z);
    // open arms reach further than a body in the way
    if (dist < bestD && dist < (d.act === Act.Tackle ? T.tackleReach : T.reach)) { bestD = dist; best = d; }
  }
  if (!best) {
    a.grip = Math.max(0, a.grip - T.open * dt);
    a.gripT = 0;
    return;
  }
  const speed = T.close * (1 + T.closeSkill * advantage(best, a)) * (best.act === Act.Tackle ? 1.9 : 1) * (a.air ? 0.6 : 1);
  a.grip = Math.min(1, a.grip + Math.max(0.5, speed) * dt);
  a.gripBy = best.slot;
  best.member.energy = Math.max(0, best.member.energy - TUNING.stamina.duel * dt * w.clock.rate);
  a.member.energy = Math.max(0, a.member.energy - TUNING.stamina.duel * dt * w.clock.rate);
  a.gripT = a.grip < T.whistleGrip ? 0 : a.gripT + dt;
  // both arms around him: the pass or the throw that he had begun does not leave any more
  if (a.gripT >= (best.act === Act.Tackle ? T.whistleTackle : T.whistleTime)) foul(w, a, best);
}

/** the attacker cannot play any more: free throw, or more when the gesture was dangerous or destroyed a clear chance */
function foul(w: World, a: Athlete, d: Athlete): void {
  const behind = Math.cos(a.yaw) * (d.x - a.x) + Math.sin(a.yaw) * (d.z - a.z) < -0.1;
  const harsh = w.teams[d.side].tactics.aggression;
  const severity = clamp(0.12 + 0.5 * w.rng.next() + (a.air ? 0.22 : 0) + (behind ? 0.12 : 0) + 0.2 * (harsh - 0.5), 0, 1);
  a.grip = 0;
  a.gripT = 0;
  callFoul(w, a, d, severity);
}

/* ------------------------------------------------------------------ */
/* Key instants of the gestures (called by actions.ts)                  */
/* ------------------------------------------------------------------ */

/** The defender in front may follow the fake: he is off balance, on the wrong side. */
export function feintKey(w: World, a: Athlete): void {
  const T = TUNING.duel;
  if (a.guard < 0 || a.guardD > 2.3) return;
  const d = w.athletes[a.guard];
  if (isKeeper(d) || d.off > 0) return;
  const q = a.skill.q.dri - 0.7 * d.skill.q.def - 0.3 * d.skill.q.vis;
  if (!w.rng.chance(clamp(T.feint + T.feintSkill * q, 0.08, 0.85))) return;
  d.off = T.beaten * w.rng.range(0.8, 1.25);
  a.grip = 0;
  if (a.act === Act.FeintShot) return;
  // sent to the side of the fake, opposite to the escape
  const side = a.act === Act.FeintRight || a.act === Act.SpinRight ? -1 : 1;
  d.vx += -Math.sin(a.yaw) * side * 1.5;
  d.vz += Math.cos(a.yaw) * side * 1.5;
}

/** The arms close on the opponent. */
export function tackleKey(w: World, d: Athlete): void {
  const r = d.req;
  if (!w.live || r?.k !== 'tackle' || w.ball.owner !== r.on) return;
  const a = w.athletes[r.on];
  if (Math.hypot(a.x - d.x, a.z - d.z) > TUNING.duel.tackleReach || d.off > 0) return;
  a.grip = Math.min(1, a.grip + 0.55);
  a.gripBy = d.slot;
}

/** A hand on a dribbled ball, rarely on a held one. */
export function stealKey(w: World, d: Athlete): void {
  const b = w.ball, a = holderOf(w);
  if (!w.live || !a || a.side === d.side || Math.hypot(b.x - d.x, b.z - d.z) > d.skill.reachOut + 0.1) return;
  const p = (a.dribble === 1 ? 0.34 : 0.07) + 0.3 * (d.skill.q.int - a.skill.q.dri);
  if (!w.rng.chance(clamp(p, 0.02, 0.65))) return;
  b.touch = d.slot;
  const vx = (d.x - a.x) * 1.5 + w.rng.gauss() * 1.6, vz = (d.z - a.z) * 1.5 + w.rng.gauss() * 1.6;
  freeBall(w, vx, 1, vz);
}
