/**
 * Course of the match: phases, clock, restarts, faults and fouls, possession.
 *
 * The physics reports facts (`World.signals`, `ballThrown`, `ballCaught`, `callFoul`), this file decides what they mean.
 * Every stoppage creates a `Restart`; the brains bring the thrower and the ball to its place; when the referee is
 * satisfied `restart.ready` is true and the throw of the thrower puts the ball back into play.
 */
import { Act, isPass, isShot } from '../shared/actions';
import { BOMB, COURT, RULES } from '../shared/constants';
import { goalDistance, inGoalArea, other, pushOutOfArea, slotOf } from '../shared/court';
import { clamp } from '../shared/math';
import { Phase, Stance } from '../shared/types';
import type { GoalInfo, Side } from '../shared/types';
import { endAct } from './actions';
import { freeBall, takeBall } from './hands';
import { stepLength } from './move';
import { gesture } from './referees';
import { startSeries, throwOver, updateSeries } from './series';
import { refreshSkills } from './skills';
import { buildResult } from './stats';
import { TUNING, banished, clockStep, emit, first, holderOf, inOwnArea, isKeeper, plays } from './world';
import type { Athlete, Flight, Member, Restart, RestartKind, ShotOutcome, World } from './world';
import { shotChance } from './xg';

const T = TUNING.flow;

const PHASE_OF: Record<RestartKind, Phase> = {
  throwOff: Phase.ThrowOff, freeThrow: Phase.FreeThrow, throwIn: Phase.ThrowIn, goalThrow: Phase.GoalThrow, sevenMetre: Phase.SevenMetre,
};

export function setPhase(w: World, phase: Phase): void {
  w.phase = phase;
  w.phaseT = 0;
  emit(w, 'phase', { data: phase });
}

/* ------------------------------------------------------------------ */
/* Tick                                                                */
/* ------------------------------------------------------------------ */

/** Clock, waiting times, end of the periods. First step of a tick. */
export function updateFlow(w: World, dt: number): void {
  w.phaseT += dt;
  if (w.live) { w.attack.t += dt; w.attack.quiet += dt; }
  tickClock(w);
  if (w.series && w.phase !== Phase.FullTime) updateSeries(w); else benches(w);
  switch (w.phase) {
    case Phase.Intro: if (w.phaseT > T.intro) kickOff(w); break;
    case Phase.HalfTime: if (w.phaseT > T.halfTime) nextPeriod(w); break;
    case Phase.Timeout: if (w.phaseT > T.timeout) endTimeout(w); break;
    case Phase.Play: watchAttack(w); break;
    case Phase.FullTime: case Phase.Shootout: break;
    default: takeTimeout(w); prepareRestart(w);
  }
}

/** Facts of the physics, handling faults. Last step of a tick. */
export function judge(w: World): void {
  const s = w.signals;
  if (s.frame && w.ball.flight?.shot) shotStopped(w, w.ball.flight, 'frame');
  if (w.live && s.goal !== 0) { goalScored(w, s.goal); return; }
  if (w.live && s.out !== '') { ballOut(w); return; }
  settleFlight(w);
  if (!w.live) return;
  watchHolder(w);
  if (w.ball.state === 'loose' && w.ball.stateT > T.looseLimit) deadBall(w);
}

function tickClock(w: World): void {
  const c = w.clock;
  if (!c.running) return;
  const step = clockStep(w);
  c.seconds += step;
  for (const t of w.teams) {
    for (const s of t.suspensions) s.left -= step;
    if (t.suspensions.some((s) => s.left <= 0)) endSuspensions(w, t.side);
  }
  if (c.seconds >= c.length) {
    c.seconds = c.length;
    if (!falling(w)) endPeriod(w);
  }
}

/* ------------------------------------------------------------------ */
/* Periods                                                             */
/* ------------------------------------------------------------------ */

/** Players walk in and line up side by side in front of the main stand. */
export function startMatch(w: World): void {
  for (const a of w.athletes) {
    a.x = (a.side === 0 ? -1 : 1) * (1.6 + a.index * 1.15);
    a.z = 5.2;
    a.yaw = Math.PI / 2;
    a.intent.stance = Stance.Wait;
  }
  w.ball.state = 'dead';
  setPhase(w, Phase.Intro);
  // practice begins at once
  const { mode } = w.config, me = w.config.controllers[0]?.side ?? 0;
  if (mode === 'trainingShoot') startSeries(w, 'shoot', me);
  else if (mode === 'trainingKeeper') startSeries(w, 'keeper', other(me));
}

/** end of the presentation, also asked by Match.skipIntro */
export function kickOff(w: World): void {
  if (w.phase !== Phase.Intro) return;
  if (w.config.mode === 'shootout') { startSeries(w, 'shootout', w.firstThrow); return; }
  startPeriod(w, w.firstThrow);
}

/** Everybody in his own half, ball in the hands of the thrower at the centre. */
function startPeriod(w: World, side: Side): void {
  for (const t of w.teams) makeSubstitutions(w, t.side);
  for (const a of w.athletes) {
    const dir = w.teams[a.side].dir, row = LINE_UP[a.index];
    a.x = -dir * row[0]; a.z = dir * row[1];
    a.vx = a.vz = a.y = 0;
    a.air = false;
    a.yaw = dir > 0 ? 0 : Math.PI;
    endAct(a);
    a.grip = a.off = 0;
    refreshSkills(a, w.teams[a.side].edge);
  }
  w.clock.running = false;
  w.attack.side = -1;
  award(w, 'throwOff', side, 0, 0);
  giveBall(w, w.athletes[w.restart!.taker]);
}

/** places for the throw-off that starts a period: [distance to the centre line, to the right of the attack] */
const LINE_UP: readonly (readonly [number, number])[] = [[17, 0], [1.4, -8], [2.2, -4.2], [0.2, 0], [2.2, 4.2], [1.4, 8], [1.2, 1.8]];

function endPeriod(w: World): void {
  const c = w.clock;
  emit(w, 'buzzer', { value: c.period });
  emit(w, 'whistle', { data: 'stop' });
  c.running = false;
  w.live = false;
  w.restart = null;
  w.fetcher = -1;
  const tie = w.teams[0].score === w.teams[1].score;
  if (c.period === 1) w.halfScore = [w.teams[0].score, w.teams[1].score];
  if (c.period % 2 === 1 || (tie && w.config.knockout)) { setPhase(w, Phase.HalfTime); return; }
  w.result = buildResult(w);
  setPhase(w, Phase.FullTime);
  emit(w, 'end', {});
}

/** Change of ends; the team that did not start the match throws first, then the teams take turns. Level after extra time: seven metre throws. */
function nextPeriod(w: World): void {
  const c = w.clock;
  if (c.period >= 4) { startSeries(w, 'shootout', w.rng.chance(0.5) ? 0 : 1); return; }
  c.period++;
  c.seconds = 0;
  c.length = c.period > 2 ? RULES.extraHalf : RULES.half;
  for (const t of w.teams) {
    t.dir = t.dir === 1 ? -1 : 1;
    for (const m of t.members) m.energy = Math.min(1, m.energy + TUNING.stamina.halfTime);
  }
  startPeriod(w, c.period % 2 === 0 ? other(w.firstThrow) : w.firstThrow);
}

/* ------------------------------------------------------------------ */
/* Restarts                                                            */
/* ------------------------------------------------------------------ */

/** Stops the play and gives the ball to `side` for a throw at (x, z). */
export function award(w: World, kind: RestartKind, side: Side, x: number, z: number): void {
  if (w.series && !w.series.opening) { throwOver(w, false); return; }
  const b = w.ball, h = holderOf(w);
  w.live = false;
  w.possession = side;
  if (h) {
    if (h.side !== side) freeBall(w, h.vx * 0.3, -0.5, h.vz * 0.3, 'dead'); // he must put it down at once
    else if (h.dribble === 1) { h.dribble = 2; b.state = 'held'; }
  } else {
    b.flight = null;
    b.state = 'dead';
  }
  const tempo = w.teams[side].tactics.tempo, quick = w.rng.chance(0.25 + 0.5 * tempo) ? 1 : 0;
  const wait = kind === 'throwOff' ? T.throwOff[quick] : kind === 'freeThrow' ? T.freeThrow[quick] : kind === 'sevenMetre' ? T.sevenMetre : kind === 'throwIn' ? T.throwIn : 0.1;
  w.restart = {
    kind, side, x, z, taker: chooseTaker(w, kind, side, x, z), earliest: wait, ready: false, readyAt: 0,
    whistle: kind === 'throwOff' || kind === 'sevenMetre',
  };
  for (const a of w.athletes) {
    a.grip = a.gripT = 0;
    if (!a.keyed && (isPass(a.act) || isShot(a.act))) a.req = null; // he heard the whistle: the gesture ends without a throw
  }
  setPhase(w, PHASE_OF[kind]);
}

function chooseTaker(w: World, kind: RestartKind, side: Side, x: number, z: number): number {
  const h = holderOf(w);
  if (kind === 'goalThrow') return first(side);
  if (kind === 'throwOff') return nearestTo(w, side, 0, 0, (a) => (a.index === 3 ? -6 : a.index === 6 ? -4 : 0));
  if (kind === 'sevenMetre') {
    const chosen = w.teams[side].setup.sevenShooter;
    return nearestTo(w, side, x, z, (a) => (a.member.pid === chosen ? -200 : -60 * a.skill.q.m7));
  }
  if (h && h.side === side && !isKeeper(h)) return h.slot; // the one who has the ball plays at once
  return nearestTo(w, side, w.ball.x, w.ball.z, (a) => Math.hypot(a.x - x, a.z - z) * 0.4);
}

/** closest court player of a side to a point; `extra` = metres added for some of them */
function nearestTo(w: World, side: Side, x: number, z: number, extra: (a: Athlete) => number): number {
  let best = first(side) + 3, bestD = Infinity;
  for (let i = first(side) + 1; i < first(side) + 7; i++) {
    const a = w.athletes[i];
    if (!plays(a)) continue;
    const d = Math.hypot(a.x - x, a.z - z) + extra(a);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/** Watches the thrower: ball in the hands, right place, waiting time over. */
function prepareRestart(w: World): void {
  const r = w.restart;
  if (!r || w.phase === Phase.Timeout) return;
  const b = w.ball;
  let t = w.athletes[r.taker];
  if (!plays(t)) { r.taker = chooseTaker(w, r.kind, r.side, r.x, r.z); t = w.athletes[r.taker]; }
  const h = holderOf(w);
  if (h && h.side !== r.side) { // caught during the whistle: he puts it down
    freeBall(w, h.vx * 0.3, -0.5, h.vz * 0.3, 'dead');
    return;
  }
  if (h && !r.ready) t = settleTaker(w, r, t, h);
  const free = h === null && !b.flight;
  w.fetcher = free ? chooseFetcher(w, r, t) : -1;
  if (r.kind === 'sevenMetre' && b.owner !== t.slot && !b.flight && w.phaseT > T.ballBoy && inPlace(w, r, t)) giveBall(w, t); // the referee hands him a ball
  if (free && b.stateT > T.rescue) giveBall(w, w.athletes[w.fetcher]);
  if (r.ready || b.owner !== t.slot) return;
  if (w.phase === Phase.Goal) { // the ball is back: the throw-off itself begins
    setPhase(w, Phase.ThrowOff);
    return;
  }
  if (w.phaseT < r.earliest || !inPlace(w, r, t) || (t.act !== Act.None && t.act !== Act.Catch)) return;
  if (r.kind === 'throwOff' && !ownHalf(w, r.side)) return;
  if (r.kind === 'sevenMetre' && !areaClear(w, r)) return;
  if (w.phaseT < T.leaving && w.athletes.some(banished)) return; // the punished player leaves the court first
  r.ready = true;
  r.readyAt = w.time;
  if (r.whistle) { emit(w, 'whistle', { side: r.side, data: 'start', x: r.x, z: r.z }); gesture(w, Act.RefWhistle); }
}

/** the thrower stands where the rules want him; the referee is less strict when it takes too long */
function inPlace(w: World, r: Restart, t: Athlete): boolean {
  if (r.kind === 'goalThrow') return Math.abs(t.x) < COURT.halfLength - 0.3 && inGoalArea(t.x, t.z, -w.teams[r.side].dir);
  if (r.kind === 'sevenMetre' && w.phaseT < T.patience + 4) return Math.hypot(t.x - r.x, t.z - r.z) < 0.35 && Math.hypot(t.vx, t.vz) < 0.25; // both feet still
  const near = r.kind === 'throwOff' ? 1.1 : w.phaseT < T.patience ? 0.45 : 3;
  return Math.hypot(t.x - r.x, t.z - r.z) < near;
}

/** The player who has the ball throws when he is near the place; when he is far, somebody else goes there and gets a pass. */
function settleTaker(w: World, r: Restart, t: Athlete, h: Athlete): Athlete {
  if (r.kind === 'goalThrow' || r.kind === 'sevenMetre' || isKeeper(h)) return t;
  const d = Math.hypot(h.x - r.x, h.z - r.z);
  if (h !== t && r.kind !== 'throwOff' && d < 6) r.taker = h.slot;
  else if (h === t && d > 11) r.taker = nearestTo(w, r.side, r.x, r.z, (a) => (a === h ? 99 : 0));
  return w.athletes[r.taker];
}

/** Who brings the ball back: the goalkeeper when it is in the net or behind the goal, otherwise the closest player. */
function chooseFetcher(w: World, r: Restart, taker: Athlete): number {
  if (r.kind === 'goalThrow') return taker.slot;
  const b = w.ball, far = (a: Athlete) => Math.hypot(a.x - b.x, a.z - b.z);
  const keeper = w.athletes[first(r.side)];
  if (r.kind === 'throwOff' && plays(keeper) && far(keeper) < far(taker) + 4) return keeper.slot;
  return nearestTo(w, r.side, b.x, b.z, (a) => (a !== taker ? 0 : r.kind === 'sevenMetre' ? 99 : -4)); // the thrower of a penalty goes to his place
}

/** at a throw-off the team mates of the thrower wait behind the centre line */
function ownHalf(w: World, side: Side): boolean {
  if (w.phaseT > 4) return true;
  const dir = w.teams[side].dir;
  for (let i = first(side) + 1; i < first(side) + 7; i++) {
    const a = w.athletes[i];
    if (plays(a) && a.x * dir > 0.4) return false;
  }
  return true;
}

/** at a seven metre throw everybody but the thrower and the goalkeeper waits behind the line of nine metres */
function areaClear(w: World, r: Restart): boolean {
  if (w.phaseT > T.patience + 4) return true;
  const end = w.teams[r.side].dir, keeper = first(other(r.side));
  return w.athletes.every((a) => a.slot === r.taker || a.slot === keeper || !plays(a) || goalDistance(a.x, a.z, end) > COURT.freeThrow - 0.05);
}

/** puts the ball into the hands of an athlete: start of a period, or a ball that nobody could bring back */
export function giveBall(w: World, a: Athlete): void {
  const b = w.ball;
  b.x = a.x + Math.cos(a.yaw) * 0.35; b.y = 1.2; b.z = a.z + Math.sin(a.yaw) * 0.35;
  b.vx = a.vx; b.vy = 0; b.vz = a.vz;
  takeBall(w, a);
}

/* ------------------------------------------------------------------ */
/* Hooks of the throws and catches                                     */
/* ------------------------------------------------------------------ */

/** The ball left a hand (throws.ts). */
export function ballThrown(w: World, f: Flight): void {
  const r = w.restart, k = w.attack;
  if (r && r.ready && f.from === r.taker) restartThrown(w);
  if (!w.live) return;
  if (f.kind === 'pass') {
    if (k.passive === 1) { fault(w, w.athletes[f.from], 'passive'); return; }
    if (k.passive > 0) k.passive--;
    k.passes++;
    k.passer = f.from;
    k.passAt = w.time;
    k.chain.push(f.from);
    if (k.chain.length > 8) k.chain.shift();
  } else {
    w.shot = f;
    k.quiet = 0;
    k.passive = 0;
  }
}

function restartThrown(w: World): void {
  const r = w.restart!;
  w.restart = null;
  w.fetcher = -1;
  w.live = true;
  w.clock.running = w.series === null;
  if (r.kind === 'throwOff') emit(w, 'throwOff', { side: r.side, x: r.x, z: r.z });
  if (w.attack.side !== r.side) startAttack(w, r.side, r.kind === 'goalThrow' || r.kind === 'throwOff');
  setPhase(w, Phase.Play);
}

/** The ball is in the hands of an athlete (hands.ts). `f` = the throw that ends, null when the ball was free. */
export function ballCaught(w: World, a: Athlete, f: Flight | null, touched: number): void {
  if (!w.live) return;
  const k = w.attack;
  if (k.side !== a.side) {
    const loser = k.holder >= 0 ? w.athletes[k.holder] : null;
    const shotJust = w.shot !== null && w.shot.side !== a.side && w.shot.t0 > k.passAt && w.shot.shot!.outcome !== 'flying';
    if (loser && loser.side === k.side && !shotJust) {
      emit(w, 'turnover', { side: loser.side, pid: loser.member.pid, x: a.x, z: a.z, data: 'pass' });
      const taken = f?.kind === 'pass' || touched >= 0 && w.athletes[touched].side === a.side; // not a ball that he only picked up
      if (taken) emit(w, 'steal', { side: a.side, pid: a.member.pid, other: loser.member.pid, x: a.x, y: 1.2, z: a.z });
    }
    startAttack(w, a.side, true);
  }
  k.holder = a.slot;
  if (!isKeeper(a) || !inOwnArea(w, a)) return;
  if (w.live && f?.kind === 'pass' && f.side === a.side && f.from !== a.slot && (touched < 0 || w.athletes[touched].side === a.side)) fault(w, a, 'keeper'); // pass of a team mate into the area
  else award(w, 'goalThrow', a.side, a.x, a.z);
}

/** A shot does not fly to the goal any more: block, save, frame. */
export function shotStopped(w: World, f: Flight, how: ShotOutcome): void {
  if (f.shot!.outcome === 'flying') f.shot!.outcome = how;
  if (how === 'frame') { w.ball.flight = null; w.ball.state = 'loose'; w.ball.stateT = 0; }
}

function startAttack(w: World, side: Side, fast: boolean): void {
  const k = w.attack;
  k.side = side;
  k.t = k.quiet = 0;
  k.passes = 0;
  k.passive = 0;
  k.fast = fast;
  k.chain.length = 0;
  k.passer = -1;
  w.possession = side;
  w.stats.teams[side].attacks++;
}

/** Fast break until the defence is back; warning for passive play. */
function watchAttack(w: World): void {
  const k = w.attack;
  if (k.side < 0) return;
  if (k.fast && (k.t > 9 || (k.t > 1.5 && defendersBack(w, other(k.side as Side)) >= 5))) k.fast = false;
  if (k.passive === 0 && k.quiet > T.passiveAfter) {
    k.passive = RULES.passivePasses + 1;
    emit(w, 'passiveOn', { side: k.side as Side });
    gesture(w, Act.RefPassive);
    gesture(w, Act.RefPassive, 0, false);
  }
}

/** court players between the ball and their goal, close enough to defend it */
function defendersBack(w: World, side: Side): number {
  const dir = w.teams[side].dir;
  let n = 0;
  for (let i = first(side) + 1; i < first(side) + 7; i++) {
    const a = w.athletes[i];
    if (plays(a) && a.ownD < 12 && a.x * dir < w.ball.x * dir + 0.5) n++;
  }
  return n;
}

/* ------------------------------------------------------------------ */
/* Decisions of the referees                                           */
/* ------------------------------------------------------------------ */

/** A pass that nobody took is a free ball; so is a shot that fell short. */
function settleFlight(w: World): void {
  const b = w.ball, f = b.flight;
  if (!f) return;
  const late = w.time > f.t1 + (f.kind === 'pass' ? 0.3 : 0.6);
  const bounced = w.signals.floor > 0 && !f.bounce;
  if (!late && !(bounced && f.kind === 'pass')) return;
  if (f.shot) shotStopped(w, f, 'miss');
  b.flight = null;
  b.state = w.live ? 'loose' : 'dead';
  b.stateT = 0;
}

/** three steps, three seconds, goal area */
function watchHolder(w: World): void {
  const a = holderOf(w);
  if (!a) return;
  if (isKeeper(a) && inOwnArea(w, a)) { award(w, 'goalThrow', a.side, a.x, a.z); return; } // his area: the match goes on with his throw
  const kind = a.human >= 0 && !w.config.strictHandling ? 1 : 0; // more patient with a human
  const steps = a.steps + a.stride / stepLength(Math.hypot(a.vx, a.vz));
  if (a.dribble !== 1 && steps > RULES.steps + 1 + T.stepsTolerance + kind && !a.air) { fault(w, a, 'steps'); return; }
  if (a.dribble !== 1 && a.holdT > RULES.holdSeconds + T.holdTolerance + kind) { fault(w, a, 'time'); return; }
  if (a.air) return;
  if (carriedOut(w, a)) return;
  const end = a.x >= 0 ? 1 : -1;
  if (goalDistance(a.x, a.z, end) < COURT.goalArea - 0.04) fault(w, a, 'area');
}

/** The carrier put a foot on the floor outside of the court: throw-in, or goal throw behind the line of the opponents. */
function carriedOut(w: World, a: Athlete): boolean {
  const beside = Math.abs(a.z) > COURT.halfWidth + T.footOut, end = a.x >= 0 ? 1 : -1, behind = Math.abs(a.x) > COURT.halfLength + T.footOut;
  if (!beside && !behind) return false;
  const side = other(a.side), sz = Math.sign(a.z) || 1;
  emit(w, 'whistle', { side, data: 'stop', x: a.x, z: a.z });
  emit(w, 'turnover', { side: a.side, pid: a.member.pid, x: a.x, z: a.z, data: 'out' });
  gesture(w, Act.RefDirection, w.teams[side].dir);
  if (beside) award(w, 'throwIn', side, clamp(a.x, -COURT.halfLength + 0.3, COURT.halfLength - 0.3), sz * COURT.halfWidth);
  else if (end === w.teams[a.side].dir) { const g = w.athletes[first(side)]; award(w, 'goalThrow', side, g.x, g.z); }
  else award(w, 'throwIn', side, end * (COURT.halfLength - 0.2), sz * COURT.halfWidth);
  return true;
}

/** Technical fault of an attacker: the ball goes to the other team. */
export function fault(w: World, a: Athlete, reason: 'steps' | 'time' | 'area' | 'charge' | 'passive' | 'dribble' | 'keeper'): void {
  const side = other(a.side), end = a.x >= 0 ? 1 : -1;
  emit(w, 'whistle', { side, data: 'stop', x: a.x, z: a.z });
  emit(w, 'turnover', { side: a.side, pid: a.member.pid, x: a.x, z: a.z, data: reason });
  if (w.attack.passive > 0) emit(w, 'passiveOff', { side: a.side });
  gesture(w, Act.RefDirection, w.teams[side].dir);
  const x = clamp(a.x, -COURT.halfLength + 0.5, COURT.halfLength - 0.5), z = clamp(a.z, -COURT.halfWidth + 0.5, COURT.halfWidth - 0.5);
  if (inGoalArea(x, z, end) && end === w.teams[a.side].dir) award(w, 'goalThrow', side, x, z);
  else {
    spot.x = x; spot.z = z;
    if (end !== w.teams[a.side].dir) pushOutOfArea(x, z, end, COURT.freeThrow - COURT.goalArea + 0.25, spot); // in front of the goal: from the free throw line
    const at = clamp(spot.z, -COURT.halfWidth + 0.4, COURT.halfWidth - 0.4);
    award(w, 'freeThrow', side, spot.x, at);
    emit(w, 'freeThrow', { side, x: spot.x, z: at });
  }
}

/** Foul on the carrier of the ball (duel.ts). severity 0 = normal hold .. 1 = dangerous. */
export function callFoul(w: World, victim: Athlete, defender: Athlete, severity: number): void {
  if (!w.live) return;
  const end = w.teams[victim.side].dir, x = victim.x, z = victim.z;
  emit(w, 'foul', { side: defender.side, pid: defender.member.pid, other: victim.member.pid, x, y: 1.2, z, value: severity });
  emit(w, 'whistle', { side: victim.side, data: 'stop', x, z });
  const alone = victim.guard < 0 || victim.guard === defender.slot || victim.guardD > 1.6;
  const clear = goalDistance(x, z, end) < 8 && alone && severity > 0.3 && shotChance(w, victim, x, z, 0, 0) > 0.6;
  punish(w, defender, severity + (clear ? 0.12 : 0));
  if (clear) {
    emit(w, 'sevenMetre', { side: victim.side, pid: victim.member.pid, other: defender.member.pid, x, z });
    gesture(w, Act.RefSevenMetre, end);
    award(w, 'sevenMetre', victim.side, end * (COURT.halfLength - COURT.sevenMetre - 0.25), 0);
    return;
  }
  pushOutOfArea(x, z, end, COURT.freeThrow - COURT.goalArea + 0.25, spot);
  emit(w, 'freeThrow', { side: victim.side, x: spot.x, z: spot.z });
  gesture(w, Act.RefDirection, end);
  award(w, 'freeThrow', victim.side, spot.x, clamp(spot.z, -COURT.halfWidth + 0.4, COURT.halfWidth - 0.4));
}

const spot = { x: 0, z: 0 };

/** Progressive punishment: warning, two minutes, exclusion after three times two minutes. */
export function punish(w: World, a: Athlete, severity: number): void {
  const t = w.teams[a.side], m = a.member, who = { side: a.side, pid: m.pid, x: a.x, z: a.z };
  if (severity > 0.72 || (severity > 0.58 && (m.yellow > 0 || t.yellows >= RULES.maxYellowPerTeam))) {
    m.twoMin++;
    emit(w, 'twoMin', who);
    gesture(w, Act.RefTwoMinutes, 0, false);
    if (m.twoMin >= RULES.maxTwoMinPerPlayer) { m.red = true; emit(w, 'red', { ...who }); }
    t.suspensions.push({ member: m, slot: a.slot, left: RULES.suspension });
    a.out = true;
    a.next = null;
    w.clock.running = false; // time-out: his two minutes begin with the restart
  } else if (severity > 0.57) {
    m.yellow++;
    t.yellows++;
    emit(w, 'yellow', who);
    gesture(w, Act.RefYellow, 0, false);
  }
}

function goalScored(w: World, end: number): void {
  const side: Side = w.teams[0].dir === end ? 0 : 1, t = w.teams[side], f = w.shot, b = w.ball;
  const apart = w.series !== null && w.config.mode === 'match'; // the throws after a match do not change its score
  if (!apart) t.score++;
  const mine = f !== null && f.side === side && w.time - f.t0 < 4;
  const scorer = mine ? w.athletes[f.from] : w.athletes[b.touch >= 0 && w.athletes[b.touch].side === side ? b.touch : slotOf(side, 'CB')];
  const kmh = mine ? f.shot!.kmh : Math.hypot(b.vx, b.vy, b.vz) * 3.6;
  if (mine) f.shot!.outcome = 'goal';
  const info: GoalInfo = {
    ...(mine ? f.shot!.info : { zone: 'six' as const, act: Act.None, xg: 1 }),
    count: w.stats.players[scorer.member.pid].goals + 1, assist: mine ? f.shot!.assist : undefined, score: [w.teams[0].score, w.teams[1].score],
  };
  const keeper = w.athletes[first(other(side))];
  emit(w, 'goal', { side, pid: scorer.member.pid, other: keeper.on ? keeper.member.pid : undefined, x: b.x, y: b.y, z: b.z, value: kmh, data: info });
  emit(w, 'whistle', { side, data: 'double' });
  gesture(w, Act.RefGoal, end);
  w.attack.side = -1;
  if (w.series) { throwOver(w, true); return; }
  award(w, 'throwOff', other(side), 0, 0);
  setPhase(w, Phase.Goal);
}

/** Hidden bomb (bomb.ts): one point without a shot, whatever happens on the court; the others throw off. */
export function bombPoint(w: World, side: Side, pid: string): void {
  w.teams[side].score++;
  if (w.shot?.shot?.outcome === 'flying') w.shot = null;
  const info: GoalInfo = { zone: 'loin', act: Act.None, xg: 1, count: w.stats.players[pid].goals + 1, score: [w.teams[0].score, w.teams[1].score], bomb: true };
  emit(w, 'goal', { side, pid, x: w.bomb!.x, y: 1, z: w.bomb!.z, data: info });
  emit(w, 'whistle', { side, data: 'double' });
  gesture(w, Act.RefGoal, w.teams[side].dir);
  w.attack.side = -1;
  award(w, 'throwOff', other(side), 0, 0);
  setPhase(w, Phase.Goal);
}

/** the bomb is still in the air: neither the end of the period nor a time-out takes its point away */
const falling = (w: World) => w.bomb !== null && w.bomb.t < BOMB.fall;

/** The whole ball left the court. */
function ballOut(w: World): void {
  const b = w.ball, s = w.signals, f = w.shot, last = b.touch >= 0 ? w.athletes[b.touch] : null;
  const lastSide: Side = last ? last.side : ((w.possession === 1 ? 1 : 0) as Side);
  const shot = f !== null && w.time - f.t0 < 5 && f.side === w.attack.side ? f : null;
  if (shot && (shot.shot!.outcome === 'flying' || shot.shot!.outcome === 'frame')) {
    shot.shot!.outcome = 'miss';
    if (w.series) w.series.told = true;
    emit(w, 'miss', { side: shot.side, pid: w.athletes[shot.from].member.pid, x: s.outX, y: b.y, z: s.outZ });
  } else if (!shot && last && lastSide === w.attack.side) {
    emit(w, 'turnover', { side: lastSide, pid: last.member.pid, x: s.outX, z: s.outZ, data: 'out' });
  }
  const side = other(lastSide), edge = COURT.halfWidth, sz = Math.sign(s.outZ) || 1;
  if (s.out === 'side') { award(w, 'throwIn', side, clamp(s.outX, -COURT.halfLength + 0.3, COURT.halfLength - 0.3), sz * edge); return; }
  const end = Math.sign(s.outX), defending: Side = w.teams[0].dir === end ? 1 : 0;
  if (last && lastSide === defending && !isKeeper(last)) award(w, 'throwIn', other(defending), end * (COURT.halfLength - 0.2), sz * edge);
  else {
    const g = w.athletes[first(defending)];
    award(w, 'goalThrow', defending, g.x, g.z);
  }
}

/** nobody takes the ball: it goes to the team that did not lose it */
function deadBall(w: World): void {
  const b = w.ball, side: Side = b.touch >= 0 ? other(w.athletes[b.touch].side) : 0, end = b.x >= 0 ? 1 : -1;
  emit(w, 'whistle', { side, data: 'stop', x: b.x, z: b.z });
  if (inGoalArea(b.x, b.z, end)) award(w, 'goalThrow', w.teams[0].dir === end ? 1 : 0, b.x, b.z);
  else award(w, 'freeThrow', side, b.x, b.z);
}

/* ------------------------------------------------------------------ */
/* Benches                                                             */
/* ------------------------------------------------------------------ */

/** Players who leave reach the bench: their substitute enters there, or the slot stays empty. */
function benches(w: World): void {
  for (const a of w.athletes) {
    if (!a.on || !a.out || Math.abs(a.z) < COURT.halfWidth + 0.1) continue;
    a.out = false;
    if (a.next) enter(w, a, a.next);
    else { a.on = false; a.member.onCourt = false; }
    a.next = null;
  }
  if (!w.live && w.phase !== Phase.Intro) for (const t of w.teams) if (t.subs.length && w.possession === t.side) makeSubstitutions(w, t.side);
  if (w.clock.running) {
    const rest = TUNING.stamina.bench * clockStep(w);
    for (const t of w.teams) for (const m of t.members) if (!m.onCourt) m.energy = Math.min(1, m.energy + rest);
  }
}

/** the substitute takes the slot where the player who leaves is standing */
function enter(w: World, a: Athlete, m: Member): void {
  emit(w, 'sub', { side: a.side, pid: m.pid, other: a.member.pid });
  a.member.onCourt = false;
  a.member = m;
  m.onCourt = true;
  refreshSkills(a, w.teams[a.side].edge);
}

/** Changes asked in the menu: the players run to the bench; before a period they are made at once. */
function makeSubstitutions(w: World, side: Side): void {
  const t = w.teams[side], now = w.phase === Phase.HalfTime || w.phase === Phase.Intro;
  for (const s of t.subs) {
    const a = w.athletes.find((p) => p.side === side && p.on && !p.out && p.member.pid === s.out);
    const m = t.members.find((p) => p.pid === s.in);
    if (!a || !m || m.onCourt || m.red || t.suspensions.some((x) => x.member === m)) continue;
    if (now) enter(w, a, m);
    else { a.out = true; a.next = m; }
  }
  t.subs.length = 0;
}

/** The two minutes are over: the team is complete again, the player comes from the bench. */
function endSuspensions(w: World, side: Side): void {
  const t = w.teams[side];
  for (const s of t.suspensions) {
    if (s.left > 0) continue;
    const a = w.athletes[s.slot];
    let m = s.member;
    if (m.red) m = t.members.find((p) => !p.onCourt && !p.red && p.data.pos !== 'GK' && !t.suspensions.some((x) => x.member === p)) ?? m;
    a.on = true; a.out = false; a.next = null;
    a.member = m;
    m.onCourt = true;
    a.x = -t.dir * 1.6; a.z = COURT.halfWidth + 0.2;
    a.vx = a.vz = a.y = 0;
    a.air = false;
    endAct(a);
    refreshSkills(a, t.edge);
    emit(w, 'back', { side, pid: m.pid });
  }
  t.suspensions = t.suspensions.filter((s) => s.left > 0);
}

/* ------------------------------------------------------------------ */
/* Team time-out                                                       */
/* ------------------------------------------------------------------ */

/** Given when the team has the ball and the play is stopped; the restart waits. */
function takeTimeout(w: World): void {
  const r = w.restart;
  if (!r || r.ready || w.series || falling(w) || w.phase === Phase.Goal || w.phase === Phase.SevenMetre) return;
  const t = w.teams[r.side];
  if (!t.timeoutWanted || t.timeoutsLeft === 0) return;
  t.timeoutWanted = false;
  t.timeoutsLeft--;
  w.clock.running = false;
  emit(w, 'timeout', { side: t.side });
  gesture(w, Act.RefTimeout);
  setPhase(w, Phase.Timeout);
}

function endTimeout(w: World): void {
  const r = w.restart!;
  for (const a of w.athletes) a.member.breath = 1;
  setPhase(w, PHASE_OF[r.kind]);
}
