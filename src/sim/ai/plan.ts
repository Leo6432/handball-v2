/** Memory of the brain of a team: what the seven players must agree on. */
import { COURT, DT } from '../../shared/constants';
import { depthOf, widthOf } from '../../shared/court';
import { damp } from '../../shared/math';
import type { Side } from '../../shared/types';
import { futureOf } from '../throws';
import { first, holderOf, isKeeper, plays } from '../world';
import type { Athlete, World } from '../world';

export interface TeamPlan {
  /** attack: slot that will receive the next pass and already starts his run, -1 = not decided */
  next: number;
  /** attack: the ball travels to the right (+1) or to the left (-1) of the attackers */
  way: 1 | -1;
  /** attack: the players have reached their places, the positional play can start */
  settled: boolean;
  /** attack: World.time until which the team organises itself far from the defence, then until which it plays at speed */
  calm: number;
  play: number;
  /** width of the ball, smoothed: the shapes slide with it, in the axes of the attackers */
  ballWidth: number;
  /** defence: marks[index] = slot of the opponent looked after by the defender `index`, -1 = none */
  marks: number[];
  /** defence: slots of the block, from the left to the right of the attackers */
  line: number[];
  /** defence: slot of the defender who steps out to the carrier, -1 = nobody */
  press: number;
}

export const createPlan = (): TeamPlan =>
  ({ next: -1, way: 1, settled: false, calm: 0, play: 0, ballWidth: 0, marks: [-1, -1, -1, -1, -1, -1, -1], line: [], press: -1 });

/** depth (metres to the goal line that is attacked) and width (to the right of the attackers), for the attack of `side` */
export const depthFor = (w: World, side: Side, x: number) => depthOf(x, w.teams[side].dir);
export const widthFor = (w: World, side: Side, z: number) => widthOf(z, w.teams[side].dir);

/** Court players of a side who take part, in slot order. The list is reused by the next call. */
const list: Athlete[] = [];
export function courtPlayers(w: World, side: Side, out: Athlete[] = list): Athlete[] {
  out.length = 0;
  for (let i = first(side); i < first(side) + 7; i++) {
    const a = w.athletes[i];
    if (plays(a) && !isKeeper(a)) out.push(a);
  }
  return out;
}

/** The attacker who has the ball, or will have it when the pass in the air is understood by everybody. */
export function threatOf(w: World): Athlete | null {
  const f = w.ball.flight;
  if (f && f.kind === 'pass' && w.time - f.t0 > 0.12) return w.athletes[f.to];
  return holderOf(w);
}

export function updatePlan(w: World, side: Side): void {
  const p = w.plans[side], f = w.ball.flight;
  const attacker: Side = w.possession === -1 ? side : w.possession;
  const z = f && f.kind === 'pass' && w.time - f.t0 > 0.12 ? f.z : w.ball.z;
  p.ballWidth = damp(p.ballWidth, widthFor(w, attacker, z), 6, DT);
  if (w.possession === side) { p.press = -1; settle(w, p, side); return; }
  p.next = -1;
  p.settled = false;
  p.press = presser(w, p, side);
}

/** Rhythm of the positional attack: everybody takes his place, a short rest to choose a play, the play itself, and again. */
function settle(w: World, p: TeamPlan, side: Side): void {
  if (w.attack.fast) return;
  if (!p.settled) {
    let near = 0;
    for (const a of courtPlayers(w, side)) if (a.goalD < 13.5) near++;
    p.settled = near >= 5 || w.attack.t > 9;
    if (p.settled) p.play = w.time;
  }
  if (p.settled && w.time >= p.play) rest(w, side, 1);
}

/** The team slows down for a moment, `share` of the usual time, before its next play. */
export function rest(w: World, side: Side, share: number): void {
  const p = w.plans[side], slow = 1.5 - w.teams[side].tactics.tempo;
  p.calm = w.time + w.rng.range(1.2, 4) * slow * share;
  p.play = p.calm + w.rng.range(6, 11);
}

/** Does the team play at speed now? In a hurry it does not rest. */
export function playing(w: World, side: Side): boolean {
  const p = w.plans[side];
  return w.attack.fast || (p.settled && w.time > p.calm) || w.attack.passive > 0 || (w.clock.length - w.clock.seconds) / w.clock.rate < 8;
}

const ahead = { x: 0, z: 0 };

/** The defender who can stand first between the carrier and the goal; the one who marks him keeps a small priority. */
function presser(w: World, p: TeamPlan, side: Side): number {
  const t = threatOf(w);
  if (!t || t.side === side || isKeeper(t)) return -1;
  futureOf(t, 0.25, ahead);
  const gx = COURT.halfLength * w.teams[t.side].dir - ahead.x, gz = -ahead.z * 0.7, l = Math.max(0.1, Math.hypot(gx, gz));
  const x = ahead.x + (gx / l) * 0.9, z = ahead.z + (gz / l) * 0.9;
  let best = -1, bestD = Infinity;
  for (const a of courtPlayers(w, side)) {
    const d = Math.hypot(a.x - x, a.z - z) + (a.off > 0 ? 1.4 : 0) - (p.marks[a.index] === t.slot ? 0.8 : 0) - (p.press === a.slot ? 0.4 : 0);
    if (d < bestD) { bestD = d; best = a.slot; }
  }
  return best;
}
