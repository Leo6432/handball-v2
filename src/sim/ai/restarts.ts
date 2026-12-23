/** What the players do while the ball is not in play: after a goal, around a throw, before the match, in the breaks. */
import { Act } from '../../shared/actions';
import { COURT } from '../../shared/constants';
import { goalDistance } from '../../shared/court';
import { Phase, Stance } from '../../shared/types';
import { guardPoint } from '../keeper';
import { TUNING, isKeeper, plays } from '../world';
import type { Athlete, PassRequest, Restart, World } from '../world';
import { attackPlace } from './attack';
import { bestPass, chooseAim } from './carrier';
import { defendSpot } from './defence';
import { goTo, stay, yawTo } from './steer';
import { getBack, longPass, runForward } from './transition';

const point = { x: 0, z: 0 };
const aim = { z: 0, y: 0 };

export function thinkStoppage(w: World, a: Athlete): void {
  const r = w.restart;
  if (w.phase === Phase.Timeout) { gather(w, a); return; }
  if (!r) { waitForPeriod(w, a); return; }
  if (w.fetcher === a.slot) { fetch(w, a); return; }
  if (r.side === a.side) {
    if (r.taker === a.slot) take(w, a, r);
    else if (w.ball.owner === a.slot) handOver(w, a, r);
    else if (isKeeper(a)) keeperHome(w, a);
    else support(w, a, r);
  } else if (isKeeper(a)) guard(w, a, r);
  else oppose(w, a, r);
}

/* ------------------------------------------------------------------ */
/* The team that throws                                                */
/* ------------------------------------------------------------------ */

/** goes to the ball: the hands pick it up by themselves when it is close */
function fetch(w: World, a: Athlete): void {
  const b = w.ball;
  a.mind.task = 'fetch';
  goTo(w, a, b.x + b.vx * 0.3, b.z + b.vz * 0.3, { pace: 0.9, stance: Stance.Relaxed, sprint: Math.hypot(b.x - a.x, b.z - a.z) > 6 });
}

/** brings the ball to the thrower: long throw of the goalkeeper to the centre after a goal */
function handOver(w: World, a: Athlete, r: Restart): void {
  const t = w.athletes[r.taker], d = Math.hypot(t.x - a.x, t.z - a.z), i = a.intent;
  a.mind.task = 'handOver';
  const inside = Math.abs(a.x) > COURT.halfLength - 1.2 && Math.abs(a.z) < 2; // first out of the net
  goTo(w, a, a.x + (a.x < 0 ? 1 : -1) * 2, a.z * 0.5, { pace: inside ? 1 : 0.5, face: yawTo(a, t.x, t.z), stance: Stance.Relaxed });
  const waiting = !inside && (Math.hypot(t.x - r.x, t.z - r.z) < 6 || w.phaseT > 6);
  if (i.act === null && a.act === Act.None && waiting && a.ballT > 0.25) i.act = { k: 'pass', to: t.slot, act: d > 12 ? Act.PassLong : Act.PassStand };
}

function take(w: World, a: Athlete, r: Restart): void {
  const i = a.intent, dir = w.teams[a.side].dir, mine = w.ball.owner === a.slot;
  a.mind.task = 'take';
  i.dribble = false;
  if (r.kind === 'goalThrow') { goalThrow(w, a, r); return; }
  const goalYaw = yawTo(a, COURT.halfLength * dir, 0);
  if (!mine) { // the ball is on its way
    const back = w.ball.flight?.to === a.slot || r.kind === 'throwOff';
    goTo(w, a, r.x - (r.kind === 'throwOff' ? dir * 0.3 : 0), r.z, { face: back ? yawTo(a, w.ball.x, w.ball.z) : goalYaw, stance: Stance.Attack });
    return;
  }
  goTo(w, a, r.x, r.z, { face: goalYaw, pace: 0.9, stance: Stance.Attack });
  if (!r.ready || i.act !== null || a.act !== Act.None) return;
  if (r.kind === 'sevenMetre') {
    if (w.time - r.readyAt > 0.9 + 0.7 * Math.abs(a.mind.mood)) { chooseAim(w, a, aim); i.act = { k: 'shot', act: Act.Shot7m, z: aim.z, y: aim.y, power: 0.9 }; }
    return;
  }
  const late = w.time - r.readyAt > 1.5;
  const c = bestPass(w, a);
  if (c.req && (c.value > 0.25 || late)) i.act = c.req;
  else if (late) i.act = toNearest(w, a);
}

/** nobody is well placed: the ball goes to the closest team mate */
function toNearest(w: World, a: Athlete): PassRequest | null {
  let to = -1, best = Infinity;
  for (const r of w.athletes) {
    if (r === a || r.side !== a.side || !plays(r) || isKeeper(r)) continue;
    const d = Math.hypot(r.x - a.x, r.z - a.z);
    if (d < best) { best = d; to = r.slot; }
  }
  return to < 0 ? null : { k: 'pass', to, act: best > 13 ? Act.PassLong : Act.PassStand };
}

/** The goalkeeper has the ball outside of his area while the match runs: he gives it to somebody at once. */
export function keeperPass(w: World, a: Athlete): void {
  stay(a, Stance.Attack, yawTo(a, 0, a.z * 0.3));
  if (a.intent.act === null && a.act === Act.None && a.ballT > 0.2) a.intent.act = bestPass(w, a).req ?? toNearest(w, a);
}

/** Restart of the goalkeeper: at once to a free player ahead, otherwise to a back when the team is ready. */
function goalThrow(w: World, a: Athlete, r: Restart): void {
  const i = a.intent, dir = w.teams[a.side].dir;
  goTo(w, a, dir * -(COURT.halfLength - 4.6), a.z * 0.6, { face: yawTo(a, 0, a.z * 0.3), pace: r.ready ? 0.8 : 1, stance: Stance.Relaxed });
  if (!r.ready || i.act !== null || a.act !== Act.None || a.ballT < 0.2 || w.tick % 5) return;
  const req = longPass(w, a, w.phaseT < 2 ? 0.62 : 0.5);
  if (req) { i.act = req; return; }
  if (w.phaseT < 1.6) return;
  const c = bestPass(w, a);
  if (c.req && (c.value > 0.3 || w.phaseT > 4)) i.act = c.req;
  else if (w.phaseT > 6) i.act = toNearest(w, a);
}

function keeperHome(w: World, a: Athlete): void {
  a.mind.task = 'keeper';
  goTo(w, a, -w.teams[a.side].dir * (COURT.halfLength - 4.5), 0, { pace: 0.7, face: yawTo(a, w.ball.x, w.ball.z), stance: Stance.Keeper });
}

/** team mates of the thrower */
function support(w: World, a: Athlete, r: Restart): void {
  const dir = w.teams[a.side].dir, back = yawTo(a, w.ball.x, w.ball.z);
  a.mind.task = 'support';
  if (r.kind === 'throwOff') { // behind the centre line
    const width = [0, -8, -4.4, -1.5, 4.4, 8, 1.8][a.index];
    goTo(w, a, -dir * (r.ready ? 0.7 : 1.3), dir * width, { face: r.ready ? null : back, stance: Stance.Attack, pace: 0.95 });
    return;
  }
  if (r.kind === 'goalThrow' || a.goalD > 16) { runForward(w, a); return; }
  const s = attackPlace(w, a), far = COURT.freeThrow + 0.35, d = goalDistance(s.x, s.z, dir);
  if (d < far) outside(s, dir, far + (r.kind === 'sevenMetre' ? 0.6 : 0));
  goTo(w, a, s.x, s.z, { face: back, stance: Stance.Attack, pace: 0.8 });
}

/** moves a point straight away from the goal until it is at `far` metres */
function outside(p: { x: number; z: number }, dir: number, far: number): void {
  for (let k = 0; k < 40 && goalDistance(p.x, p.z, dir) < far; k++) p.x -= dir * 0.25;
}

/* ------------------------------------------------------------------ */
/* The other team                                                      */
/* ------------------------------------------------------------------ */

function guard(w: World, a: Athlete, r: Restart): void {
  const b = w.ball, end = -w.teams[a.side].dir;
  a.mind.task = 'keeper';
  if (r.kind === 'sevenMetre') { point.x = end * (COURT.halfLength - TUNING.keeper.outSeven); point.z = 0; }
  else guardPoint(w, a, b.x, b.z, point);
  goTo(w, a, point.x, point.z, { face: yawTo(a, b.x, b.z), stance: Stance.Keeper });
}

function oppose(w: World, a: Athlete, r: Restart): void {
  a.mind.task = 'oppose';
  if (r.kind === 'throwOff') { afterOurGoal(w, a); return; }
  if (a.ownD > 12 || r.kind === 'goalThrow') { getBack(w, a); return; }
  defendSpot(w, a, point);
  const end = -w.teams[a.side].dir;
  if (r.kind === 'sevenMetre') outside(point, end, COURT.freeThrow + 0.7);
  const dx = point.x - r.x, dz = point.z - r.z, d = Math.hypot(dx, dz), far = TUNING.flow.distance + 0.15;
  if (r.kind === 'sevenMetre') { // behind the line of nine metres and beside the thrower, never between him and the goal
    if (d < far) point.z = r.z + ((point.z === r.z ? a.z : point.z) >= r.z ? 1 : -1) * Math.sqrt(Math.max(0, far * far - dx * dx));
  } else if (d < far) { // three metres from the thrower, on the side of the goal
    const gx = COURT.halfLength * end - r.x, l = Math.max(0.1, Math.hypot(gx, r.z));
    const side = a.z - r.z >= 0 ? 0.5 : -0.5;
    const ux = gx / l, uz = -r.z / l;
    point.x = r.x + (ux * Math.cos(side) - uz * Math.sin(side)) * far;
    point.z = r.z + (ux * Math.sin(side) + uz * Math.cos(side)) * far;
  }
  goTo(w, a, point.x, point.z, { face: yawTo(a, w.ball.x, w.ball.z), stance: d < far + 1 ? Stance.DefenceHigh : Stance.Defence });
}

/** a moment of joy, then everybody goes back */
function afterOurGoal(w: World, a: Athlete): void {
  const s = w.shot, scorer = s !== null && s.from === a.slot;
  if (scorer && w.phase === Phase.Goal && w.phaseT > 0.35 && w.phaseT < 0.5 && a.intent.act === null && !a.air) {
    a.intent.act = { k: 'emote', act: Act.Celebrate, v: w.rng.int(8) };
  }
  defendSpot(w, a, point);
  goTo(w, a, point.x, point.z, { stance: Stance.Relaxed, pace: scorer ? 0.8 : 0.95, face: a.ownD < 12 ? yawTo(a, w.ball.x, w.ball.z) : null });
}

/* ------------------------------------------------------------------ */
/* Breaks                                                              */
/* ------------------------------------------------------------------ */

function waitForPeriod(w: World, a: Athlete): void {
  a.mind.task = 'wait';
  if (w.phase === Phase.Intro) { stay(a, Stance.Wait, Math.PI / 2); return; }
  if (w.phase === Phase.FullTime && w.result && a.intent.act === null && a.act === Act.None && w.phaseT > 0.4) {
    if (w.result.winner === a.side) a.intent.act = { k: 'emote', act: Act.Celebrate, v: w.rng.int(8) };
    else if (w.phaseT < 4) a.intent.act = { k: 'emote', act: Act.Dejected, v: w.rng.int(3) };
  }
  if (w.phase === Phase.HalfTime) goTo(w, a, (a.side === 0 ? -1 : 1) * (4 + a.index), 8.6, { pace: 0.45, stance: Stance.Relaxed });
  else stay(a, Stance.Relaxed);
}

/** time-out: around the coach, in front of the bench */
function gather(w: World, a: Athlete): void {
  const side = -w.teams[a.side].dir, angle = (a.index / 7) * Math.PI * 1.3 - 0.3;
  const x = side * 7 + Math.cos(angle) * 1.5, z = 8.4 + Math.sin(angle) * -1.1;
  a.mind.task = 'timeout';
  goTo(w, a, x, z, { stance: Stance.Relaxed, face: yawTo(a, side * 7, 9.6), pace: 0.8 });
}

/** suspended or replaced: leaves by the substitution zone */
export function leave(w: World, a: Athlete): void {
  a.mind.task = 'leave';
  goTo(w, a, -w.teams[a.side].dir * 2.2, COURT.halfWidth + 0.8, { stance: Stance.Leaving, pace: a.next ? 0.9 : 1, through: true });
}
