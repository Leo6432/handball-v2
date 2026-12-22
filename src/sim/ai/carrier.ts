/** Decisions of the player who has the ball: shot, pass, run into a gap, feint. */
import { ACTIONS, Act, isShot } from '../../shared/actions';
import { COURT, DT, GOAL, RULES } from '../../shared/constants';
import { goalDistance, other, worldX, worldZ } from '../../shared/court';
import { clamp, clamp01, lerp } from '../../shared/math';
import { Stance } from '../../shared/types';
import { passRisk } from '../sense';
import { aimPass } from '../throws';
import type { Point } from '../throws';
import { stepLength } from '../move';
import { heightOf } from '../skills';
import { TUNING, first, isKeeper, plays } from '../world';
import type { Athlete, PassRequest, ShotRequest, World } from '../world';
import { chanceNow, openness, shotChance } from '../xg';
import { lineDepth } from './defence';
import { playing, widthFor } from './plan';
import { goTo, yawTo } from './steer';

const meet: Point = { x: 0, y: 0, z: 0 };

/* ------------------------------------------------------------------ */
/* Value of the situations                                             */
/* ------------------------------------------------------------------ */

/**
 * What the possession is worth if the team goes on playing: a shot must be better than that. High while the block of
 * the defence is fresh, lower and lower when the attack lasts.
 */
export function patience(w: World): number {
  const k = w.attack, c = w.clock, side = k.side === 1 ? 1 : 0;
  if ((c.length - c.seconds) / c.rate < 4) return 0.08; // last seconds of the period
  if (k.passive > 0) return 0.16 + 0.035 * k.passive;
  const tempo = w.teams[side].tactics.tempo - 0.5;
  if (!playing(w, side)) return k.fast ? 0.62 : 0.78; // nobody shoots while the team takes its places, except from a gift
  return lerp(0.75 - 0.08 * tempo, 0.4, clamp01((k.quiet - 9 + 8 * tempo) / 26));
}

/**
 * Marking 0..1 of a point of the court by the opponents of `a`, `time` seconds from now: they see the ball coming and
 * move towards the danger.
 */
function marking(w: World, a: Athlete, x: number, z: number, time: number): number {
  let free = 1;
  const start = first(other(a.side));
  for (let i = start + 1; i < start + 7; i++) {
    const o = w.athletes[i];
    if (!plays(o)) continue;
    const way = Math.hypot(o.x - x, o.z - z), d = Math.max(Math.min(way, 0.8), way - o.skill.shuffle * Math.max(0, time - (o.off > 0 ? 0.7 : 0.3)));
    if (d < 2.4) free *= 1 - 0.88 * clamp01((2.4 - d) / 1.6);
  }
  return 1 - free;
}

/** chance of the shot that a team mate would have after a pass that he takes at (x, z) in `time` seconds */
function promise(w: World, r: Athlete, x: number, z: number, time: number): number {
  const dir = w.teams[r.side].dir;
  if (r.pos === 'LW' || r.pos === 'RW') { // he will run to a better angle
    const width = widthFor(w, r.side, z);
    if (Math.abs(width) > 5) {
      const s = Math.sign(width);
      return shotChance(w, r, worldX(4.3, dir), worldZ(s * 6.1, dir), marking(w, r, worldX(5, dir), worldZ(s * 6.7, dir), time + 0.45), 0);
    }
  }
  if (r.pos === 'PV') return shotChance(w, r, x, z, marking(w, r, x, z, time + 0.35), 0);
  const gx = COURT.halfLength * dir - x, l = Math.max(0.1, Math.hypot(gx, z)), run = 1.7; // two steps and a jump
  const sx = x + (gx / l) * run, sz = z - (z / l) * run;
  return shotChance(w, r, sx, sz, marking(w, r, sx, sz, time + 0.5), 0);
}

/* ------------------------------------------------------------------ */
/* Pass                                                                */
/* ------------------------------------------------------------------ */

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
    if (d < 1.6 || d > 24) continue;
    const ways = r.pos === 'PV' && r.goalD < 9 ? PIVOT_PASSES : COMMON_PASSES;
    for (const act of ways) {
      const loft = act === Act.PassStand && ways === PIVOT_PASSES ? 0.6 : 0;
      const req: PassRequest = { k: 'pass', to: i, act: act === Act.PassRun && Math.hypot(a.vx, a.vz) < 1.4 ? Act.PassStand : act, loft };
      const wait = ACTIONS[req.act].key, x = a.x + a.vx * wait, z = a.z + a.vz * wait;
      const time = aimPass(w, a, req, x, a.y + my, z, meet);
      const speed = Math.max(4, Math.hypot(meet.x - x, meet.z - z) / Math.max(0.1, time));
      let risk = passRisk(w, a, wait, act === Act.PassBounce ? 1.1 : a.y + my, meet.x, act === Act.PassBounce ? 0.5 : meet.y, meet.z, speed);
      if (act === Act.PassBounce) risk = risk * 0.85 + 0.03;
      risk = clamp01(risk + Math.max(0, d - 9) * 0.02);
      const rw = widthFor(w, a.side, meet.z);
      let v = Math.max(promise(w, r, meet.x, meet.z, time + 0.3), base - 0.03);
      if (d < 9 && r.goalD < 13) v += Math.sign(rw - width) === p.way ? 0.05 : 0; // the ball goes from hand to hand
      if (i === w.attack.passer) v -= 0.05;
      if (i === p.next) v += 0.04;
      if (r.human >= 0 && w.pilots[r.human].calls) v += 0.3;
      v = (1 - risk) * v - risk * 0.6 + w.rng.gauss() * 0.03 * (1.3 - clamp01(a.skill.q.vis));
      if (v > choice.value) { choice.value = v; choice.req = req; }
    }
  }
  return choice;
}

const PIVOT_PASSES: readonly Act[] = [Act.PassBounce, Act.PassStand], COMMON_PASSES: readonly Act[] = [Act.PassRun];

/* ------------------------------------------------------------------ */
/* Shot                                                                */
/* ------------------------------------------------------------------ */

/** points of the goal that a shooter tries: [side of the goal, height] */
const AIMS: readonly (readonly [number, number])[] = [[-1, 0.28], [1, 0.28], [-1, 1.62], [1, 1.62], [-1, 0.95], [1, 0.95], [-0.35, 1.72], [0.35, 1.72]];

/** half width that a goalkeeper covers without moving, by height of the ball when it passes him */
const covered = (y: number) => (y < 0.45 ? 0.42 : y < 1.55 ? 0.5 : y < 1.95 ? 0.36 : y < 2.2 ? 0.2 : 0.05);

/**
 * Point of the goal with the largest hole beside the goalkeeper, seen from the hand of the shooter. The margin to the
 * posts and the quality of the choice follow his accuracy.
 */
export function chooseAim(w: World, a: Athlete, out: { z: number; y: number }): void {
  const end = w.teams[a.side].dir, gx = COURT.halfLength * end, hand = a.y + heightOf(a) * 1.05;
  const g = w.athletes[first(other(a.side))], q = clamp01(a.skill.q.pre), side = GOAL.halfWidth - 0.42 + 0.06 * q;
  let best = -Infinity;
  for (const [s, y] of AIMS) {
    const z = s * side, dx = gx - a.x, dz = z - a.z, l = Math.max(0.5, Math.hypot(dx, dz));
    let hole = 0.9;
    if (g.on) {
      const kx = g.x + g.vx * 0.12 - a.x, kz = g.z + g.vz * 0.12 - a.z, along = clamp01((kx * dx + kz * dz) / (l * l));
      hole = Math.abs(kx * dz - kz * dx) / l - covered(hand + (y - hand) * along);
    }
    const v = Math.min(0.9, hole) + w.rng.gauss() * (0.3 - 0.16 * q);
    if (v > best) { best = v; out.z = z; out.y = y; }
  }
}

/** The shooter in the air looks at the goalkeeper once more before the arm swings. */
export function adjustShot(w: World, a: Athlete): void {
  const r = a.req, left = a.actKey - a.actT;
  if (r?.k !== 'shot' || a.keyed || r.lob || r.spin || left > TUNING.shot.swing + DT || left < TUNING.shot.swing) return;
  chooseAim(w, a, target);
  a.intent.act = { k: 'release', z: target.z, y: r.act === Act.ShotHip ? Math.min(target.y, 1.1) : target.y };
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

/**
 * Direction towards the 6 m line with the most space between the defenders. `lane.clear` = distance between him and the
 * closest one when he passes, if they close the gap as fast as they can.
 */
function findLane(w: World, a: Athlete): void {
  const dir = w.teams[a.side].dir, my = widthFor(w, a.side, a.z), start = first(other(a.side));
  const pace = Math.max(4.2, Math.hypot(a.vx, a.vz) + 0.6);
  lane.clear = -Infinity;
  let best = -Infinity;
  for (let k = -4; k <= 4; k++) {
    const width = clamp(my * 0.85 + k * 0.65, -6.8, 6.8);
    const tx = worldX(lineDepth(width, 6.3), dir), tz = worldZ(width, dir);
    const dx = tx - a.x, dz = tz - a.z, l = Math.max(0.1, Math.hypot(dx, dz));
    let clear = 4;
    for (let i = start + 1; i < start + 7; i++) {
      const o = w.athletes[i];
      if (!plays(o)) continue;
      const along = ((o.x - a.x) * dx + (o.z - a.z) * dz) / l;
      if (along < -0.3) continue;
      const at = Math.min(along, l), t = Math.max(0, at) / pace;
      const side = Math.hypot(o.x - a.x - (dx / l) * at, o.z - a.z - (dz / l) * at);
      clear = Math.min(clear, side - o.skill.shuffle * 0.8 * Math.max(0, t - (o.off > 0 ? 0.55 : 0.18)));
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
  const p = w.plans[a.side], m = a.mind, i = a.intent;
  if (a.ballT < 0.03) caught(w, a);
  i.dribble = a.goalD > 12.5 ? null : false;
  findLane(w, a);
  const through = lane.clear > 0.72 && a.goalD < 11.5 && a.grip < 0.3;
  const v = Math.hypot(a.vx, a.vz), left = stepsLeft(a, v), legs = (left * stepLength(v)) / Math.max(0.6, v);
  runWithBall(w, a, through, a.dribble === 2 && left < 0.2 + 0.31 * v); // 0.31 step for each m/s to stop
  if (isShot(a.act)) { adjustShot(w, a); return; }
  if (i.act !== null || (a.act !== Act.None && !a.keyed)) return;

  if (w.live && shootNow(w, a, through, legs)) { i.act = shotFor(w, a); return; }
  if (p.next < 0 && a.ballT > 0.12) p.next = bestPass(w, a).req?.to ?? -1; // the receiver starts his run before the pass
  const urgent = a.grip > 0.25 || legs < 0.42 || a.holdT > 2;
  if (!urgent) {
    if (through) return;
    if (w.time < m.until) { fake(w, a); return; }
    if ((w.tick + a.slot) % 5 !== 0) return;
  }
  const c = bestPass(w, a);
  if (c.req && c.value > (a.holdT > 2.5 ? -0.2 : 0.14)) i.act = c.req;
  else if (a.dribble === 0) i.dribble = true; // three more steps
}

/** steps (with fractions) before the referee whistles the fourth one */
const stepsLeft = (a: Athlete, speed: number) => (a.dribble === 1 ? 9 : RULES.steps + 1 - a.steps - a.stride / stepLength(speed));

/** first instant with the ball: how long he will attract the defenders before he passes */
function caught(w: World, a: Athlete): void {
  const p = w.plans[a.side], width = widthFor(w, a.side, a.z);
  const calm = playing(w, a.side) ? 0 : a.pos === 'CB' ? 1.1 : 0.5; // the centre back organises
  a.mind.until = w.time + calm + (a.pos === 'PV' ? 0.15 : w.rng.range(0.3, 0.8));
  if (Math.abs(width) > 4 && a.pos !== 'PV') p.way = width > 0 ? -1 : 1;
  p.next = -1;
}

/** Runs into the gap when there is one, otherwise towards the defenders to fix them, up to the free throw line. */
function runWithBall(w: World, a: Athlete, through: boolean, stop: boolean): void {
  const dir = w.teams[a.side].dir, now = playing(w, a.side);
  const depth = through ? 6.5 : Math.max(now ? 8.7 : 11.3, a.goalD - 0.4);
  const width = now && a.goalD < 13 ? lane.width : widthFor(w, a.side, a.z) * 0.85;
  const pace = stop ? 0 : through || w.attack.fast ? 1 : now ? 0.95 : 0.6;
  goTo(w, a, worldX(lineDepth(width, depth), dir), worldZ(width, dir), {
    pace, sprint: through, through: true, face: yawTo(a, COURT.halfLength * dir, a.z * 0.25), stance: Stance.Attack, straight: true,
  });
}

/** a feint against a defender who is close */
function fake(w: World, a: Athlete): void {
  if (a.guardD > 1.7 || a.steps > 1 || a.grip > 0.2 || !w.rng.chance(0.012 + 0.03 * clamp01(a.skill.q.dri))) return;
  a.intent.act = { k: 'feint', act: widthFor(w, a.side, a.z) > lane.width ? Act.FeintLeft : Act.FeintRight };
}

/** Shoots when the chance is worth more than the possession and will not be better one step later. */
function shootNow(w: World, a: Athlete, through: boolean, legs: number): boolean {
  if (isKeeper(a)) return false;
  const now = chanceNow(w, a), wait = patience(w) - (a.pos === 'PV' && a.goalD < 8 ? 0.14 : 0);
  if (now < wait || (a.goalD > 11.5 && now < 0.6)) return false;
  const speed = Math.hypot(a.vx, a.vz), line = a.goalD - COURT.goalArea;
  return !(through && legs > 0.5 && a.pressure < 0.4 && line > 0.35 + speed * 0.22); // still room to get closer
}
