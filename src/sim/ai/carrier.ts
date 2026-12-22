/** Decisions of the player who has the ball: shot, pass, run into a gap, feint. */
import { Act } from '../../shared/actions';
import { COURT, GOAL } from '../../shared/constants';
import { goalDistance, other, worldX, worldZ } from '../../shared/court';
import { clamp, clamp01 } from '../../shared/math';
import { Stance } from '../../shared/types';
import { passRisk } from '../sense';
import { aimPass, passSpeed } from '../throws';
import type { Point } from '../throws';
import { heightOf } from '../skills';
import { first, isKeeper, plays } from '../world';
import type { Athlete, PassRequest, ShotRequest, World } from '../world';
import { chanceNow, openness, shotChance } from '../xg';
import { lineDepth } from './defence';
import { widthFor } from './plan';
import { goTo, yawTo } from './steer';

const meet: Point = { x: 0, y: 0, z: 0 };

/** what a possession is worth now without a clear chance: the team waits for something better, less and less */
export function patience(w: World): number {
  const k = w.attack, c = w.clock;
  if ((c.length - c.seconds) / c.rate < 4) return 0.08; // last seconds of the period
  if (k.passive > 0) return 0.18 + 0.035 * k.passive;
  const tempo = w.teams[k.side === 1 ? 1 : 0].tactics.tempo;
  return clamp(0.56 - 0.0065 * Math.max(0, k.t - 6) - 0.05 * (tempo - 0.5), 0.3, 0.6);
}

/** marking 0..1 of a point of the court by the opponents of `a` */
function marking(w: World, a: Athlete, x: number, z: number): number {
  let free = 1;
  const start = first(other(a.side));
  for (let i = start + 1; i < start + 7; i++) {
    const o = w.athletes[i];
    if (!plays(o)) continue;
    const d = Math.hypot(o.x - x, o.z - z);
    if (d < 2.6) free *= 1 - 0.85 * clamp01((2.6 - d) / 1.8) * (o.off > 0 ? 0.5 : 1);
  }
  return 1 - free;
}

/** chance of the shot that a team mate would have after a pass that he takes at (x, z) */
function promise(w: World, r: Athlete, x: number, z: number): number {
  const dir = w.teams[r.side].dir;
  if (r.pos === 'LW' || r.pos === 'RW') { // he will run to a better angle
    const width = widthFor(w, r.side, z);
    if (Math.abs(width) > 5.5) { x = worldX(4.7, dir); z = worldZ(Math.sign(width) * 6.2, dir); }
    return shotChance(w, r, x, z, marking(w, r, worldX(5.2, dir), worldZ(Math.sign(width) * 6.6, dir)), 0);
  }
  if (r.pos === 'PV') return shotChance(w, r, x, z, marking(w, r, x, z) * 0.9, 0) * 0.94;
  const gx = COURT.halfLength * dir - x, l = Math.max(0.1, Math.hypot(gx, z)), run = 1.6; // two steps and a jump
  const sx = x + (gx / l) * run, sz = z - (z / l) * run;
  return shotChance(w, r, sx, sz, marking(w, r, sx, sz), 0);
}

export interface PassChoice { req: PassRequest | null; value: number; }
const choice: PassChoice = { req: null, value: 0 };

/** Best pass of the moment: chance that it creates, risk that it is lost, rhythm of the circulation. */
export function bestPass(w: World, a: Athlete, only = -1): PassChoice {
  const p = w.plans[a.side], base = patience(w), my = heightOf(a) * 0.93;
  choice.req = null;
  choice.value = -1;
  const width = widthFor(w, a.side, a.z);
  for (let i = first(a.side) + 1; i < first(a.side) + 7; i++) {
    const r = w.athletes[i];
    if (r === a || !plays(r) || r.air || (only >= 0 && only !== i)) continue;
    const d = Math.hypot(r.x - a.x, r.z - a.z);
    if (d < 1.6 || d > 26) continue;
    const ways: readonly Act[] = r.pos === 'PV' ? [Act.PassBounce, Act.PassStand] : [Act.PassRun];
    for (const act of ways) {
      const loft = act === Act.PassStand && r.pos === 'PV' ? 0.6 : 0;
      const req: PassRequest = { k: 'pass', to: i, act: act === Act.PassRun && Math.hypot(a.vx, a.vz) < 1.4 ? Act.PassStand : act, loft };
      const time = aimPass(w, a, req, a.x, a.y + my, a.z, meet);
      const speed = Math.max(4, Math.hypot(meet.x - a.x, meet.z - a.z) / Math.max(0.1, time));
      let risk = passRisk(w, a, act === Act.PassBounce ? 1.1 : a.y + my, meet.x, act === Act.PassBounce ? 0.5 : meet.y, meet.z, speed);
      if (act === Act.PassBounce) risk = risk * 0.85 + 0.04;
      const rw = widthFor(w, a.side, meet.z);
      let v = Math.max(promise(w, r, meet.x, meet.z), base - 0.03);
      if (Math.sign(rw - width) === p.way) v += 0.05;
      if (i === w.attack.passer) v -= 0.05;
      if (i === p.next) v += 0.03;
      if (r.human >= 0 && w.pilots[r.human].calls) v += 0.3;
      v = (1 - risk) * v - risk * 0.4 + w.rng.gauss() * 0.035 * (1.3 - clamp01(a.skill.q.vis));
      if (v > choice.value) { choice.value = v; choice.req = req; }
    }
  }
  return choice;
}

/* ------------------------------------------------------------------ */
/* Shot                                                                */
/* ------------------------------------------------------------------ */

/** Point of the goal: far from the goalkeeper, with a margin that follows the accuracy of the shooter. */
export function chooseAim(w: World, a: Athlete, out: { z: number; y: number }): void {
  const end = w.teams[a.side].dir, gx = COURT.halfLength * end;
  const g = w.athletes[first(other(a.side))];
  const shadow = g.on && Math.abs(g.x - a.x) > 0.3 ? a.z + ((g.z - a.z) * (gx - a.x)) / (g.x - a.x) : 0;
  const q = clamp01(a.skill.q.pre), side = GOAL.halfWidth - 0.4 + 0.08 * q;
  let best = -Infinity;
  for (let k = 0; k < 6; k++) {
    const z = k % 2 ? side : -side, y = k < 2 ? 0.3 : k < 4 ? 1.62 : 0.95;
    const v = Math.min(1.9, Math.abs(z - shadow)) + (k < 4 ? 0.12 : 0) + w.rng.gauss() * (0.55 - 0.25 * q);
    if (v > best) { best = v; out.z = z; out.y = y; }
  }
}

const target = { z: 0, y: 0 };

/** Request of a shot adapted to the place and to the defender. */
export function shotFor(w: World, a: Athlete): ShotRequest {
  const rng = w.rng, d = a.goalD, end = w.teams[a.side].dir, open = openness(a.x, a.z, end);
  chooseAim(w, a, target);
  let act = Act.ShotJump;
  if (d < 9 && open < 0.85 && Math.abs(a.z) > 3.5) act = Act.ShotWing;
  else if (d < 8 && a.pressure > 0.55 && rng.chance(0.3)) act = Act.ShotDive;
  else if (d >= 8 && rng.chance(0.14 + 0.12 * a.pressure)) act = rng.chance(0.5) ? Act.ShotStand : Act.ShotHip;
  const req: ShotRequest = { k: 'shot', act, z: target.z, y: act === Act.ShotHip ? Math.min(target.y, 1.1) : target.y, power: d > 8 ? rng.range(0.88, 1) : rng.range(0.7, 0.95) };
  const g = w.athletes[first(other(a.side))], out = g.on ? goalDistance(g.x, g.z, end) : 0;
  if (d < 9 && out > 1.4 && rng.chance(0.05 + 0.08 * clamp01(a.skill.q.pre))) { req.lob = true; req.y = 1.55; req.z *= 0.6; }
  else if (act === Act.ShotWing && rng.chance(0.08)) { req.spin = -Math.sign(a.z); req.y = 0.4; }
  else if (req.y < 0.5 && rng.chance(0.3)) { req.bounce = true; req.y = 0.5; }
  return req;
}

/* ------------------------------------------------------------------ */
/* Run with the ball                                                   */
/* ------------------------------------------------------------------ */

const lane = { width: 0, clear: 0 };

/** Direction towards the 6 m line with the most space between the defenders. */
function findLane(w: World, a: Athlete): void {
  const dir = w.teams[a.side].dir, my = widthFor(w, a.side, a.z);
  lane.clear = -Infinity;
  let best = -Infinity;
  for (let k = -4; k <= 4; k++) {
    const width = clamp(my * 0.85 + k * 0.65, -6.8, 6.8);
    const tx = worldX(lineDepth(width, 6.3), dir), tz = worldZ(width, dir);
    const dx = tx - a.x, dz = tz - a.z, l = Math.max(0.1, Math.hypot(dx, dz));
    let clear = 4;
    const start = first(other(a.side));
    for (let i = start + 1; i < start + 7; i++) {
      const o = w.athletes[i];
      if (!plays(o)) continue;
      const along = clamp(((o.x - a.x) * dx + (o.z - a.z) * dz) / l, 0, l);
      clear = Math.min(clear, Math.hypot(o.x - a.x - (dx / l) * along, o.z - a.z - (dz / l) * along) + (o.off > 0 ? 0.5 : 0));
    }
    const v = clear - Math.abs(k) * 0.07;
    if (v > best) { best = v; lane.width = width; lane.clear = clear; }
  }
}

/* ------------------------------------------------------------------ */
/* Whole decision                                                      */
/* ------------------------------------------------------------------ */

/** Intent of the carrier in a positional attack or at the end of a fast break. */
export function carry(w: World, a: Athlete): void {
  const i = a.intent, p = w.plans[a.side], dir = w.teams[a.side].dir, m = a.mind;
  const goalYaw = yawTo(a, COURT.halfLength * dir, a.z * 0.25);
  i.dribble = a.goalD > 12.5 ? null : false;
  if (a.ballT < 0.03) { // just caught: how long he will attract the defenders
    m.until = w.time + w.rng.range(0.3, 0.75) + (a.pos === 'PV' ? -0.25 : 0);
    if (Math.abs(widthFor(w, a.side, a.z)) > 4 && a.pos !== 'PV') p.way = widthFor(w, a.side, a.z) > 0 ? -1 : 1;
    p.next = -1;
  }
  findLane(w, a);
  const breakThrough = lane.clear > 1.05 && a.goalD < 11 && a.grip < 0.3;
  const wait = patience(w), now = chanceNow(w, a);
  const depth = breakThrough ? 6.3 : Math.max(8.6, a.goalD - 0.4);
  const x = worldX(lineDepth(lane.width, depth), dir), z = worldZ(lane.width, dir);
  const tired = a.dribble !== 1 && a.steps >= 3; // no step left
  goTo(w, a, x, z, { pace: tired ? 0 : 1, sprint: breakThrough, through: true, face: goalYaw, stance: Stance.Attack, straight: true });
  if (i.act !== null || (a.act !== Act.None && !a.keyed)) return;

  if (w.live && shootNow(w, a, now, wait, breakThrough)) { i.act = shotFor(w, a); return; }
  const urgent = a.grip > 0.25 || tired || a.holdT > 2.1;
  if (p.next < 0 && a.ballT > 0.12) p.next = bestPass(w, a).req?.to ?? -1;
  if (breakThrough && !urgent) return;
  if (w.time < m.until && !urgent) {
    if (a.guardD < 1.7 && a.steps <= 1 && a.grip < 0.2 && w.rng.chance(0.012 + 0.03 * clamp01(a.skill.q.dri))) {
      const left = widthFor(w, a.side, a.z) > lane.width;
      i.act = { k: 'feint', act: left ? Act.FeintLeft : Act.FeintRight };
    }
    return;
  }
  const c = bestPass(w, a);
  if (c.req && (c.value > 0.12 || urgent)) i.act = c.req;
  else if (a.dribble === 0) i.dribble = true;
}

/** Shoots when the chance is good enough and will not be better one step later. */
function shootNow(w: World, a: Athlete, now: number, wait: number, breakThrough: boolean): boolean {
  if (isKeeper(a) || now < wait) return false;
  if (a.goalD > 11.5 && now < 0.6) return false;
  const speed = Math.hypot(a.vx, a.vz), line = a.goalD - COURT.goalArea;
  if (breakThrough && a.steps < 3 && a.pressure < 0.4 && line > 0.35 + speed * 0.22) return false; // still room to get closer
  return true;
}
