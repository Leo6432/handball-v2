/**
 * Throws one after the other against a goalkeeper: seven metre throws (alone, or after a level extra time) and practice.
 *
 * Every throw is played by the normal engine: a seven metre throw is the `sevenMetre` restart of a match, a practice throw starts
 * with the ball in the hands of a player at his place. This file only prepares each throw, sees its end, counts and chooses the next one.
 */
import { Act } from '../shared/actions';
import { COURT } from '../shared/constants';
import { goalDistance, other, worldX, worldZ } from '../shared/court';
import { Phase, Stance } from '../shared/types';
import type { Side } from '../shared/types';
import { endAct } from './actions';
import { award, giveBall, setPhase } from './flow';
import { refreshSkills } from './skills';
import { buildResult } from './stats';
import { TUNING, emit, first, plays } from './world';
import type { Athlete, World } from './world';

/** throws of each team before one is enough to decide */
export const SERIES = 5;
/** all the throws go to the same goal */
const END = 1;
/** seconds between two throws, longest time to throw in practice, time to see what a stopped ball becomes */
const PAUSE = 2.4, PRACTICE_PAUSE = 1.5, PRACTICE_LIMIT = 9, AFTER_STOP = 1;
/** places of practice: slot in the team (0 = seven metre throw), distance to the goal line, metres to the right */
const PLACES: readonly (readonly [number, number, number])[] = [[0, 0, 0], [3, 11.5, 0], [1, 5.2, -8], [4, 11, 5], [6, 7.4, 1.2], [5, 5.2, 8], [2, 11, -5]];

export interface Series {
  kind: 'shootout' | 'shoot' | 'keeper';
  /** team that throws now */
  side: Side;
  /** the team that throws first */
  start: Side;
  /** throws made and goals of each side */
  throws: [number, number];
  goals: [number, number];
  shooter: number;
  /** World.time of the beginning of this throw, and of the end of its shot (0 = still flying) */
  since: number;
  stopped: number;
  /** the throw is over, the next one is waited for */
  done: boolean;
  /** the miss was already told by an event */
  told: boolean;
  /** award() is called by this file, not by a referee who stops the play */
  opening: boolean;
}

export function startSeries(w: World, kind: Series['kind'], start: Side): void {
  w.series = { kind, side: start, start, throws: [0, 0], goals: [0, 0], shooter: -1, since: 0, stopped: 0, done: false, told: false, opening: false };
  w.clock.running = false;
  if (kind === 'shootout') { w.clock.period = 5; w.clock.seconds = 0; }
  nextThrow(w, w.series);
}

/* ---------------- one throw ---------------- */

function nextThrow(w: World, s: Series): void {
  const back = other(s.side);
  w.teams[s.side].dir = END;
  w.teams[back].dir = -END as 1 | -1;
  s.since = w.time;
  s.stopped = 0;
  s.done = s.told = false;
  w.live = false;
  w.restart = null;
  w.shot = null;
  w.fetcher = -1;
  w.attack.side = -1;
  const place = s.kind === 'shootout' ? PLACES[0] : PLACES[(s.throws[0] + s.throws[1]) % PLACES.length];
  const shooter = place[0] ? w.athletes[first(s.side) + place[0]] : specialist(w, s);
  s.shooter = shooter.slot;
  for (const a of w.athletes) {
    if (s.kind !== 'shootout') a.on = a === shooter || a.slot === first(back);
    const wasThere = a.act === Act.None && Math.abs(a.x) < 2 && a !== shooter;
    endAct(a);
    a.air = false;
    a.y = a.vx = a.vz = a.grip = a.off = 0;
    a.drive.on = false;
    a.member.breath = 1;
    if (a === shooter) { a.x = place[0] ? worldX(place[1], END) : worldX(COURT.sevenMetre + 1.6, END); a.z = place[0] ? worldZ(place[2], END) : 0.3; a.yaw = Math.atan2(-a.z, worldX(0, END) - a.x); }
    else if (a.slot === first(back)) { a.x = worldX(TUNING.keeper.outSeven, END); a.z = 0; a.yaw = END > 0 ? Math.PI : 0; }
    else if (!wasThere) { a.x = -0.7; a.z = (a.side === 0 ? -1 : 1) * (1.4 + a.index * 1.05); a.yaw = END > 0 ? 0 : Math.PI; } // the others watch from the centre line
    refreshSkills(a, w.teams[a.side].edge);
  }
  w.ball.flight = null;
  w.ball.state = 'dead';
  w.possession = s.side;
  giveBall(w, shooter);
  if (place[0]) { // free play, alone with the goalkeeper
    w.live = true;
    w.attack.side = s.side;
    w.attack.t = w.attack.quiet = w.attack.passive = w.attack.passes = 0;
    w.attack.fast = false;
    w.attack.holder = shooter.slot;
    setPhase(w, Phase.Play);
    return;
  }
  s.opening = true;
  award(w, 'sevenMetre', s.side, worldX(COURT.sevenMetre + 0.25, END), 0);
  s.opening = false;
  w.restart!.taker = shooter.slot;
}

/** the players of a team throw in turn, the best ones first */
function specialist(w: World, s: Series): Athlete {
  const chosen = w.teams[s.side].setup.sevenShooter, value = (a: Athlete) => (a.member.pid === chosen ? 9 : 0) + a.skill.q.m7;
  const list = w.athletes.filter((a) => a.side === s.side && a.index > 0 && (plays(a) || s.kind !== 'shootout')).sort((a, b) => value(b) - value(a) || a.slot - b.slot);
  const turn = s.kind === 'shootout' ? s.throws[s.side] : Math.floor((s.throws[0] + s.throws[1]) / PLACES.length);
  return list[turn % list.length];
}

/** Watches the throw, then prepares the following one. Called at the beginning of each tick. */
export function updateSeries(w: World): void {
  const s = w.series!;
  if (s.done) {
    if (w.phaseT < (s.kind === 'shootout' ? PAUSE : PRACTICE_PAUSE)) return;
    if (s.kind === 'shootout') {
      if (decided(s)) { finish(w); return; }
      s.side = s.throws[0] === s.throws[1] ? s.start : other(s.side);
    }
    nextThrow(w, s);
    return;
  }
  const shot = w.shot;
  if (!w.live) return;
  if (!shot) { if (w.time - s.since > PRACTICE_LIMIT) throwOver(w, false); return; }
  if (shot.shot!.outcome !== 'flying' && !s.stopped) s.stopped = w.time;
  if ((s.stopped && w.time - s.stopped > AFTER_STOP) || w.time - shot.t0 > 3) throwOver(w, false);
}

/** The ball is in the goal, or it will not go there any more. */
export function throwOver(w: World, goal: boolean): void {
  const s = w.series!, shot = w.shot;
  if (s.done) return;
  s.done = true;
  s.throws[s.side]++;
  if (goal) s.goals[s.side]++;
  else if (!s.told && shot?.shot!.outcome !== 'save') {
    const a = w.athletes[s.shooter];
    emit(w, 'miss', { side: s.side, pid: a.member.pid, x: a.x, z: a.z });
  }
  w.live = false;
  w.restart = null;
  setPhase(w, Phase.Shootout);
}

/** nobody can come back any more, or one more goal after the same number of throws */
function decided(s: Series): boolean {
  const [a, b] = s.goals, left = (i: Side) => Math.max(0, SERIES - s.throws[i]);
  if (s.throws[0] >= SERIES && s.throws[1] >= SERIES) return s.throws[0] === s.throws[1] && a !== b;
  return a > b + left(1) || b > a + left(0);
}

function finish(w: World): void {
  w.result = buildResult(w);
  w.live = false;
  setPhase(w, Phase.FullTime);
  emit(w, 'end', {});
}

/* ---------------- people ---------------- */

/** what the computer does with an athlete during a series; false = the usual brain decides */
export function thinkSeries(w: World, a: Athlete): boolean {
  const s = w.series!, i = a.intent;
  const waiting = a.slot !== s.shooter && a.slot !== first(other(s.side));
  const over = a.slot === s.shooter && (s.done || (w.live && w.shot !== null && w.ball.owner !== a.slot));
  if (!waiting && !over) return s.done && idle(a);
  i.act = null;
  if (over && s.done && w.phaseT > 0.3 && w.phaseT < 0.42 && a.act === Act.None && !a.air) {
    const goal = w.shot?.shot!.outcome === 'goal';
    i.act = { k: 'emote', act: goal ? Act.Celebrate : Act.Dejected, v: w.rng.int(goal ? 8 : 3) };
  }
  return idle(a, waiting ? Stance.Wait : Stance.Relaxed);
}

function idle(a: Athlete, stance = Stance.Relaxed): true {
  const i = a.intent;
  i.mx = i.mz = 0;
  i.sprint = false;
  i.stance = stance;
  i.face = null;
  return true;
}

/** slot driven by the controller number `turn` among the `people` of a side: the shooter, or the goalkeeper */
export function seriesSlot(w: World, side: Side, turn: number, people: number): number {
  const s = w.series!;
  if (s.throws[s.side] % people !== turn) return -1;
  return side === s.side ? s.shooter : first(side);
}

/** the goalkeeper of a series may move until the throw, but stays in front of his goal */
export const seriesKeeper = (w: World, a: Athlete): boolean =>
  w.series !== null && !w.series.done && a.index === 0 && a.side !== w.series.side && goalDistance(a.x, a.z, END) < COURT.goalArea;
