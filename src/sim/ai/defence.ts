/**
 * Zone defence: a line of six in front of the goal area that slides with the ball. One player steps out to the carrier,
 * his two neighbours close the gaps beside him, the others stay between their opponent and the ball.
 */
import { Act, isShot } from '../../shared/actions';
import { goalDistance, other, worldX, worldZ } from '../../shared/court';
import { clamp, clamp01, lerp } from '../../shared/math';
import { Stance } from '../../shared/types';
import type { Side } from '../../shared/types';
import { futureOf } from '../throws';
import { byQuality, holderOf } from '../world';
import type { Athlete, World } from '../world';
import { courtPlayers, threatOf, widthFor } from './plan';
import type { TeamPlan } from './plan';
import { goTo, yawTo } from './steer';

/** usual width of each defender of a block of 6, 5, 4 players, from the left to the right of the attackers */
const HOMES: Record<number, readonly number[]> = { 6: [-6, -3.7, -1.25, 1.25, 3.7, 6], 5: [-5.5, -2.7, 0, 2.7, 5.5], 4: [-4.4, -1.5, 1.5, 4.4] };

/** numbers of the 6-0, metres */
const BLOCK = {
  /** distance of the line to the goal, and of a defender who steps out to a back, to a wing */
  line: 6.75, stepBack: 9.1, stepWing: 7.3,
  /** the block slides by this share of the width of the ball */
  slide: 0.25,
  /** distance between the player who steps out and his neighbours */
  cover: 1.6,
};

const point = { x: 0, z: 0 };
const defenders: Athlete[] = [], attackers: Athlete[] = [];

/** depth of the line at `radius` metres of the goal for a width: straight in front of the goal, bent on the sides */
export function lineDepth(width: number, radius: number): number {
  const out = Math.max(0, Math.abs(width) - 1.5);
  return Math.sqrt(Math.max(1, radius * radius - out * out));
}

/* ------------------------------------------------------------------ */
/* Who looks after whom                                                */
/* ------------------------------------------------------------------ */

/** Both lines are read from left to right. The marks are kept as long as a change does not help clearly. */
export function assignMarks(w: World, side: Side): void {
  const p = w.plans[side], att = other(side);
  const width = (a: Athlete) => widthFor(w, att, a.z);
  courtPlayers(w, side, defenders).sort((a, b) => width(a) - width(b));
  courtPlayers(w, att, attackers).sort((a, b) => width(a) - width(b));
  while (attackers.length > defenders.length) { // inferiority: the attacker farthest from the ball is left alone
    const left = attackers[0], right = attackers[attackers.length - 1];
    if (Math.abs(width(left) - p.ballWidth) > Math.abs(width(right) - p.ballWidth)) attackers.shift(); else attackers.pop();
  }
  const shift = Math.floor((defenders.length - attackers.length) / 2);
  const markOf = (i: number) => attackers[clamp(i - shift, 0, attackers.length - 1)];
  let now = 0, before = 0, valid = p.line.length === defenders.length;
  for (let i = 0; i < defenders.length; i++) {
    const d = defenders[i], old = p.marks[d.index], o = old >= 0 ? w.athletes[old] : null;
    if (attackers.length) now += Math.abs(width(d) - width(markOf(i)));
    if (!o || !attackers.includes(o) || !p.line.includes(d.slot)) valid = false;
    else before += Math.abs(width(d) - width(o));
  }
  if (valid && now > before - 1.4) return;
  p.marks.fill(-1);
  p.line.length = 0;
  for (let i = 0; i < defenders.length; i++) {
    p.marks[defenders[i].index] = attackers.length ? markOf(i).slot : -1;
    p.line.push(defenders[i].slot);
  }
}

/* ------------------------------------------------------------------ */
/* Places                                                              */
/* ------------------------------------------------------------------ */

/** Place of a defender in the block for the present position of the ball. */
export function defendSpot(w: World, a: Athlete, out: { x: number; z: number }): { x: number; z: number } {
  const p = w.plans[a.side], att = other(a.side), dir = w.teams[att].dir, t = threatOf(w);
  const i = Math.max(0, p.line.indexOf(a.slot)), home = (HOMES[p.line.length] ?? HOMES[6])[i] ?? 0;
  const m = p.marks[a.index] >= 0 ? w.athletes[p.marks[a.index]] : null;
  spot.width = home * 0.95 + clamp(p.ballWidth, -7, 7) * BLOCK.slide;
  spot.radius = BLOCK.line;
  if (m) followMark(w, p, m, home);
  const danger = t !== null && t.side === att && t.goalD < 12.5;
  if (danger && p.press === a.slot) stepOut(w, t, home);
  else if (danger && p.press >= 0) closeGap(w, p, i, m);
  out.x = worldX(lineDepth(spot.width, spot.radius), dir);
  out.z = worldZ(clamp(spot.width, -8.8, 8.8), dir);
  return out;
}

const spot = { width: 0, radius: 0 };

/** beside the pivot on the side of the ball; closer to a back or a wing when the ball is near him */
function followMark(w: World, p: TeamPlan, m: Athlete, home: number): void {
  const mw = widthFor(w, m.side, m.z), near = clamp01(1 - Math.abs(mw - p.ballWidth) / 7);
  if (m.pos === 'PV' && m.goalD < 9) {
    spot.width = mw + clamp(p.ballWidth - mw, -0.6, 0.6);
    spot.radius = clamp(m.goalD + 0.15, 6.3, 7.4);
    return;
  }
  spot.width = lerp(spot.width, mw * 0.93, 0.15 + 0.35 * near);
  spot.radius = Math.abs(home) < 5 ? BLOCK.line + 0.7 * near : 6.45;
}

/** between the carrier and the goal, as far as the block allows */
function stepOut(w: World, t: Athlete, home: number): void {
  futureOf(t, 0.2, point);
  const dir = w.teams[t.side].dir, width = widthFor(w, t.side, point.z), d = goalDistance(point.x, point.z, dir);
  const wing = Math.abs(width) > 6.2 || Math.abs(home) > 5.8 && Math.abs(width) > 5.5;
  spot.radius = clamp(d - 0.62, 6.3, wing ? BLOCK.stepWing : BLOCK.stepBack);
  // on the way to the goal; against a wing he protects the inside
  const share = clamp01((d - spot.radius) / Math.max(1, d));
  spot.width = wing ? width - Math.sign(width) * 0.75 : width * (1 - 0.8 * share);
}

/** The neighbours of the player who steps out come closer to him: no gap for the carrier, more room for their opponents. */
function closeGap(w: World, p: TeamPlan, i: number, m: Athlete | null): void {
  const j = p.line.indexOf(p.press), gap = i - j;
  if (Math.abs(gap) !== 1) return;
  const front = widthFor(w, other(w.athletes[p.press].side), w.athletes[p.press].z);
  const width = front + gap * BLOCK.cover;
  if (m && m.pos === 'PV' && m.goalD < 9) { spot.width = clamp(spot.width, Math.min(front, width) - 0.4, Math.max(front, width) + 0.4); return; }
  spot.width = lerp(spot.width, width, 0.62);
  spot.radius = Math.max(spot.radius, BLOCK.line + 0.25);
}

/* ------------------------------------------------------------------ */
/* Intent                                                              */
/* ------------------------------------------------------------------ */

/** Intent of a court player of the team without the ball, once the defence is in place. */
export function defend(w: World, a: Athlete): void {
  const h = holderOf(w), presses = w.plans[a.side].press === a.slot;
  defendSpot(w, a, point);
  const d = goTo(w, a, point.x, point.z, { stance: Stance.Defence, face: yawTo(a, w.ball.x, w.ball.z), straight: true });
  a.intent.sprint = d > 2.6;
  if (h && h.side !== a.side) disturb(w, a, h, presses);
}

/** Arms: high in front of a shooter, block, hold. */
function disturb(w: World, a: Athlete, h: Athlete, presses: boolean): void {
  const i = a.intent, d = Math.hypot(h.x - a.x, h.z - a.z);
  const between = a.ownD < h.goalD;
  if (d < 3.6 && between && h.goalD < 11) i.stance = Stance.DefenceHigh;
  if (i.act !== null || a.off > 0) return;
  if (isShot(h.act) && !h.keyed && between && d < 3.4) {
    const left = h.actKey - h.actT;
    if (a.mind.seen !== w.flights + 1 && left < 0.36 && left > 0.1) { // one decision for each shot
      a.mind.seen = w.flights + 1;
      if (w.rng.chance(byQuality([0.45, 0.85], a.skill.q.con))) i.act = { k: 'block', jump: h.act !== Act.ShotStand && h.act !== Act.ShotHip };
    }
  } else if (presses && d < 1 && a.act === Act.None && h.grip > 0.1 && h.grip < 0.5 && w.rng.chance(0.018)) i.act = { k: 'tackle', on: h.slot };
}
