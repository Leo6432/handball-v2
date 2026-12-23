/** Human controllers: which athlete they drive, and buttons -> intent. */
import { Act } from '../shared/actions';
import { COURT, GOAL } from '../shared/constants';
import { POS_INDEX, other } from '../shared/court';
import { angleDiff, clamp, clamp01, lerp } from '../shared/math';
import { Btn, NO_INPUT, Phase, Stance } from '../shared/types';
import type { AttackPlay, Controller, DefenceSystem, PlayerInput } from '../shared/types';
import { bestPass, chooseAim, shotFor } from './ai/carrier';
import { runToBall } from './ai/chase';
import { passRisk } from './sense';
import { seriesKeeper, seriesSlot } from './series';
import { aimFoam, cannonHeat, fireCannon, restCannon } from './cannon';
import { TUNING, banished, first, holderOf, inOwnArea, isKeeper, plays } from './world';
import type { Athlete, PassRequest, Pilot, World } from './world';

const PLAYS: readonly AttackPlay[] = ['auto', 'circulation', 'croise', 'ecran', 'rentree', 'isolation', 'kempa'];
const SYSTEMS: readonly DefenceSystem[] = ['6-0', '5-1', '3-2-1', '4-2', 'man'];

/** a throw that the human does not make is made by the brain after this time, s */
const THROW_PATIENCE = 4, KEEPER_PATIENCE = 8;

export const createPilot = (controller: Controller): Pilot => ({
  controller, slot: -1, btn: 0, loading: -1, charge: 0, aim: null, switchedAt: 0, passing: -1, calls: false, cannon: false, firedAt: -9, cannonAt: -9, aiming: false, heading: null, direct: false, foe: -1,
});

/** Called when the controllers change: the athletes go back to the brain first. */
export function setPilots(w: World, controllers: readonly Controller[]): void {
  w.pilots = controllers.map(createPilot);
  for (const a of w.athletes) a.human = -1;
}

/** Chooses the athlete of each controller, then turns the inputs into intents. */
export function updateHumans(w: World, inputs: readonly PlayerInput[]): void {
  for (let k = 0; k < w.pilots.length; k++) {
    const p = w.pilots[k], input = inputs[k] ?? NO_INPUT;
    choose(w, p, k, (input.btn & Btn.Pass) !== 0 && (p.btn & Btn.Pass) === 0);
    menuButtons(w, p, input);
    const a = p.slot >= 0 ? w.athletes[p.slot] : null;
    restCannon(w, p);
    if (a && humanDrives(w, a)) {
      const cannon = p.cannon && !isKeeper(a); // the toy cannon is out: the button of the shot throws with it
      const target = p.aim;
      act(w, a, p, cannon ? { ...input, btn: input.btn & ~Btn.Shoot } : input);
      if (cannon) holdCannon(w, a, p, k, input, target); else { p.aiming = false; p.foe = -1; }
    }
    else { p.loading = -1; p.charge = 0; p.passing = -1; p.aiming = false; p.foe = -1; if (p.aim) p.aim = null; }
    p.btn = input.btn;
  }
}

/** Toy cannon: with the ball it is aimed like a shot and throws when the button is released; without it the foam leaves at once, in a burst while the button is held. */
function holdCannon(w: World, a: Athlete, p: Pilot, index: number, input: PlayerInput, target: [number, number] | null): void {
  const down = (input.btn & Btn.Shoot) !== 0;
  if (w.ball.owner !== a.slot) {
    p.aiming = false;
    aimFoam(w, a, p, input);
    if (down) fireCannon(w, index);
    return;
  }
  p.foe = -1;
  if (pressed(p, input, Btn.Shoot)) p.aiming = true;
  if (!p.aiming) return;
  p.aim = target;
  p.aim = aimPoint(w, a, p, input);
  p.charge = 1 - cannonHeat(w, p);
  if (down) return;
  fireCannon(w, index);
  p.aiming = false; p.aim = null; p.charge = 0;
}

/** The human moves his player while the ball is live, and when he has a throw to make. */
export function humanDrives(w: World, a: Athlete): boolean {
  if (a.human < 0 || a.out) return false;
  if (w.series && (w.series.done || isKeeper(a))) return seriesKeeper(w, a) && (w.live || w.phase === Phase.SevenMetre);
  if (w.live) return !isKeeper(a) || w.ball.owner === a.slot || w.pilots[a.human].controller.manualKeeper === true;
  const r = w.restart;
  return r !== null && r.ready && r.taker === a.slot && w.time - r.readyAt < (r.kind === 'goalThrow' ? KEEPER_PATIENCE : THROW_PATIENCE) && w.phase !== Phase.Goal;
}

/* ------------------------------------------------------------------ */
/* Choice of the player                                                */
/* ------------------------------------------------------------------ */

function choose(w: World, p: Pilot, index: number, asks: boolean): void {
  const side = p.controller.side, start = first(side);
  if (!w.live && !asks && p.slot >= 0 && banished(w.athletes[p.slot])) return; // two minutes: he stays with his player until the bench
  let slot = p.slot;
  if (w.series) {
    const mates = w.pilots.filter((o) => o.controller.side === side);
    slot = seriesSlot(w, side, mates.indexOf(p), mates.length);
  } else if (p.controller.locked) slot = start + POS_INDEX[p.controller.locked];
  else {
    const h = holderOf(w), f = w.ball.flight, r = w.restart;
    const wanted = h && h.side === side ? h.slot : f && f.kind === 'pass' && f.side === side ? f.to : r && r.side === side ? r.taker : -1;
    const taken = (s: number) => w.pilots.some((o, i) => i !== index && o.slot === s);
    if (wanted >= 0) { if (!taken(wanted)) slot = wanted; } else if (slot < 0 || !plays(w.athletes[slot]) || (asks && w.possession !== side) || w.time - p.switchedAt > 1.2) {
      const next = closestDefender(w, p, taken, asks);
      if (next >= 0) slot = next;
    }
  }
  if (slot === p.slot && slot >= 0 && w.athletes[slot].human === index) return;
  if (p.slot >= 0 && w.athletes[p.slot].human === index) w.athletes[p.slot].human = -1;
  p.slot = slot;
  p.switchedAt = w.time;
  p.loading = -1;
  p.passing = -1;
  if (slot >= 0) { w.athletes[slot].human = index; w.athletes[slot].intent.act = null; }
}

/** Defender best placed against the ball. Automatic changes need a clear advantage. */
function closestDefender(w: World, p: Pilot, taken: (slot: number) => boolean, asks: boolean): number {
  const side = p.controller.side, b = w.ball;
  let best = -1, bestV = Infinity;
  for (let s = first(side) + 1; s < first(side) + 7; s++) {
    const a = w.athletes[s];
    if (!plays(a) || taken(s)) continue;
    const behind = a.x * w.teams[side].dir > b.x * w.teams[side].dir + 0.5 ? 3 : 0; // already passed by the ball
    const v = Math.hypot(a.x - b.x, a.z - b.z) + behind + (s === p.slot ? (asks ? 2 : -1.6) : 0);
    if (v < bestV) { bestV = v; best = s; }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

const pressed = (p: Pilot, i: PlayerInput, b: Btn) => (i.btn & b) !== 0 && (p.btn & b) === 0;
const released = (p: Pilot, i: PlayerInput, b: Btn) => (i.btn & b) === 0 && (p.btn & b) !== 0;

function menuButtons(w: World, p: Pilot, i: PlayerInput): void {
  const t = w.teams[p.controller.side];
  if (pressed(p, i, Btn.Timeout)) t.timeoutWanted = true;
  if (!pressed(p, i, Btn.Tactic)) return;
  if (w.possession === t.side) t.tactics.play = PLAYS[(PLAYS.indexOf(t.tactics.play) + 1) % PLAYS.length];
  else t.tactics.defence = SYSTEMS[(SYSTEMS.indexOf(t.tactics.defence) + 1) % SYSTEMS.length];
}

function act(w: World, a: Athlete, p: Pilot, input: PlayerInput): void {
  const i = a.intent, f = w.ball.flight, stick = Math.hypot(input.mx, input.mz);
  i.look = null;
  i.dribble = p.controller.assist > 0 ? null : (input.btn & Btn.Sprint) !== 0 ? true : null;
  p.calls = false;
  if (f && f.to === a.slot && p.controller.assist > 0) { runToBall(w, a); return; } // the pass is on its way to him
  if (w.phase === Phase.SevenMetre && w.restart?.taker === a.slot) { sevenMetre(w, a, p, input); return; }
  if (!w.live) { input = { ...input, btn: input.btn & ~(Btn.Jump | Btn.Sprint | (isKeeper(a) ? Btn.Feint : 0)) }; i.dribble = false; } // his throw: no jump, no dribble, and move.ts keeps him at his place
  i.mx = input.mx; i.mz = input.mz;
  i.sprint = (input.btn & Btn.Sprint) !== 0 && stick > 0.3;
  a.mind.x = a.x + input.mx * 6; a.mind.z = a.z + input.mz * 6;
  if (w.ball.owner === a.slot) withBall(w, a, p, input);
  else if (w.possession === a.side) {
    i.stance = Stance.Attack;
    i.face = i.sprint ? null : Math.atan2(w.ball.z - a.z, w.ball.x - a.x);
    p.calls = (input.btn & Btn.Pass) !== 0;
  } else withoutBall(w, a, p, input);
}

/** The thrower keeps his feet behind the line: he can only aim, fake a throw and throw. */
function sevenMetre(w: World, a: Athlete, p: Pilot, input: PlayerInput): void {
  const i = a.intent;
  withBall(w, a, p, { ...input, mx: 0, mz: 0, btn: input.btn & ~(Btn.Pass | Btn.Jump | Btn.Sprint) });
  i.mx = i.mz = 0; i.sprint = false; i.dribble = false;
  i.face = Math.atan2(-a.z, COURT.halfLength * w.teams[a.side].dir - a.x);
  a.mind.x = a.x; a.mind.z = a.z;
}

function withBall(w: World, a: Athlete, p: Pilot, input: PlayerInput): void {
  const i = a.intent, dir = w.teams[a.side].dir;
  i.stance = Stance.Attack;
  i.face = i.sprint || a.goalD > 14 ? null : Math.atan2(-a.z * 0.7, COURT.halfLength * dir - a.x);
  // shot: the gesture starts with the button, the ball leaves with its release
  if (pressed(p, input, Btn.Shoot)) {
    p.loading = 0;
    const r = w.phase === Phase.SevenMetre ? { ...shotFor(w, a), act: Act.Shot7m, lob: false, spin: undefined, bounce: false } : w.live ? shotFor(w, a) : { ...shotFor(w, a), act: Act.ShotStand };
    if (input.btn & Btn.Special) { r.lob = true; r.spin = undefined; r.y = 1.6; } else { r.lob = false; r.spin = undefined; }
    i.act = { ...r, hold: true };
  }
  if (p.loading >= 0) {
    p.loading += 1 / 60;
    p.charge = clamp01(0.45 + p.loading * 1.1);
    p.aim = aimPoint(w, a, p, input);
    if (released(p, input, Btn.Shoot) || (a.keyed && a.act !== Act.None)) {
      const s = i.act?.k === 'shot' ? i.act : null;
      if (s) i.act = { ...s, z: p.aim[0], y: p.aim[1], power: p.charge, hold: false }; // released before the gesture could start
      else i.act = { k: 'release', z: p.aim[0], y: p.aim[1], power: p.charge };
      p.loading = -1;
    }
    return;
  }
  p.charge = 0;
  if (p.aim) p.aim = null;
  if (pressed(p, input, Btn.Pass)) p.passing = 0;
  else if (p.passing >= 0) {
    p.passing += 1 / 60;
    if (released(p, input, Btn.Pass) || p.passing > 0.6) {
      i.act = choosePass(w, a, input, p.passing > 0.24, (input.btn & Btn.Special) !== 0);
      p.passing = -1;
    }
  }
  if (pressed(p, input, Btn.Feint)) i.act = { k: 'feint', act: feintOf(a, input) };
  if (pressed(p, input, Btn.Jump)) i.act = { k: 'jump' };
}

/** side of the stick seen by the player; without a direction he fakes a shot */
function feintOf(a: Athlete, input: PlayerInput): Act {
  if (Math.hypot(input.mx, input.mz) < 0.35) return Act.FeintShot;
  const d = angleDiff(a.yaw, Math.atan2(input.mz, input.mx));
  return d >= 0 ? Act.FeintRight : Act.FeintLeft;
}

const goalPoint = { z: 0, y: 0 };

/** The stick aims inside the goal; without a wish the assistance takes the corner away from the goalkeeper. */
function aimPoint(w: World, a: Athlete, p: Pilot, input: PlayerInput): [number, number] {
  if (Math.abs(input.aimSide) + Math.abs(input.aimHigh) < 0.15) {
    if (p.aim) return p.aim;
    chooseAim(w, a, goalPoint);
    return [goalPoint.z, goalPoint.y];
  }
  const margin = 0.12 + 0.12 * p.controller.assist;
  return [clamp(input.aimSide, -1, 1) * (GOAL.halfWidth - margin), lerp(0.2, GOAL.height - margin, (clamp(input.aimHigh, -1, 1) + 1) / 2)];
}

/** Team mate in the direction of the stick; without a direction, the best pass of the moment. */
function choosePass(w: World, a: Athlete, input: PlayerInput, long: boolean, bounce: boolean): PassRequest | null {
  const stick = Math.hypot(input.mx, input.mz);
  let to = -1, bestV = -Infinity;
  if (stick < 0.3) {
    const c = bestPass(w, a);
    if (c.req) return bounce ? { ...c.req, act: Act.PassBounce, loft: 0 } : c.req;
  }
  const yaw = stick < 0.3 ? a.yaw : Math.atan2(input.mz, input.mx);
  for (let s = first(a.side); s < first(a.side) + 7; s++) {
    const r = w.athletes[s];
    if (r === a || !plays(r) || (isKeeper(r) && inOwnArea(w, r))) continue; // the rules forbid the pass to the goalkeeper in his area
    const dx = r.x - a.x, dz = r.z - a.z, d = Math.hypot(dx, dz), off = Math.abs(angleDiff(yaw, Math.atan2(dz, dx)));
    if (d < 1 || off > 1.2) continue;
    const v = -off * 2.2 - Math.abs(d - (long ? 16 : 6)) * 0.05 - passRisk(w, a, 0.18, 1.75, r.x, 1.4, r.z, 14) * 0.5;
    if (v > bestV) { bestV = v; to = s; }
  }
  if (to < 0) return bestPass(w, a).req;
  const r = w.athletes[to], d = Math.hypot(r.x - a.x, r.z - a.z);
  const act = bounce ? Act.PassBounce : a.air ? Act.PassJump : d > 13 ? Act.PassLong : Math.hypot(a.vx, a.vz) > 1.4 ? Act.PassRun : Act.PassStand;
  return { k: 'pass', to, act, loft: long ? 0.6 : 0 };
}

function withoutBall(w: World, a: Athlete, p: Pilot, input: PlayerInput): void {
  const i = a.intent, b = w.ball;
  if (w.series) { guardGoal(w, a, p, input); return; }
  const h = holderOf(w), close = h !== null && h.side === other(a.side) && Math.hypot(h.x - a.x, h.z - a.z) < 2.6;
  i.stance = (input.btn & Btn.Feint) !== 0 ? Stance.DefenceHigh : Stance.Defence;
  i.face = i.sprint ? null : Math.atan2(b.z - a.z, b.x - a.x);
  if (pressed(p, input, Btn.Feint)) i.act = { k: 'block', jump: true };
  if ((input.btn & Btn.Shoot) !== 0 && close && !isKeeper(a)) { // button kept down: he closes on the carrier and takes hold of him as soon as he can
    if (a.act === Act.None) i.act = { k: 'tackle', on: h.slot };
    const dx = h.x + h.vx * 0.15 - a.x, dz = h.z + h.vz * 0.15 - a.z, l = Math.max(0.1, Math.hypot(dx, dz));
    i.mx = dx / l; i.mz = dz / l; i.sprint = false;
    i.face = Math.atan2(h.z - a.z, h.x - a.x);
    return;
  }
  if (pressed(p, input, Btn.Special)) i.act = { k: 'steal' };
  if (isKeeper(a) && (input.aimSide || input.aimHigh) && pressed(p, input, Btn.Shoot)) {
    i.act = { k: 'save', z: input.aimSide * GOAL.halfWidth, y: lerp(0.1, GOAL.height - 0.1, (input.aimHigh + 1) / 2) };
  }
  if (p.controller.assist === 2 && h && close && Math.hypot(input.mx, input.mz) < 0.2) { // stays in front of the carrier
    const T = TUNING.duel, dx = h.x - a.x, dz = h.z - a.z, l = Math.max(0.1, Math.hypot(dx, dz));
    if (l > T.reach * 0.7) { i.mx = (dx / l) * 0.7; i.mz = (dz / l) * 0.7; }
  }
}

/** Goalkeeper of a series: the stick chooses a corner, the button of the shot dives there; the best ones guess before the ball leaves. */
function guardGoal(w: World, a: Athlete, p: Pilot, input: PlayerInput): void {
  const i = a.intent, b = w.ball;
  i.mx = 0;
  i.mz = Math.abs(a.z) < GOAL.halfWidth - 0.4 || a.z * input.mz < 0 ? input.mz * 0.45 : 0;
  i.sprint = false;
  i.stance = Stance.Keeper;
  i.face = Math.atan2(b.z - a.z, b.x - a.x);
  p.aim = [input.aimSide * GOAL.halfWidth, lerp(0.1, GOAL.height - 0.1, (input.aimHigh + 1) / 2)];
  if (pressed(p, input, Btn.Shoot)) i.act = { k: 'save', z: p.aim[0], y: p.aim[1] };
}
