/**
 * Fast result of a match between two teams, without the engine: a fraction of a millisecond per match.
 *
 * The match is told possession by possession (turnover, seven metre throw, shot, save, rebound, fast break, suspension), so the score,
 * the scorers, the goalkeepers, the clock and the statistics of both teams always agree. The probabilities come from the level of the
 * players on court; they are tuned to the figures of a top division (see tests/modes/quicksim.test.ts):
 * 27 to 33 goals per team at equal level, about one goal of home advantage, 85 to 90 % of wins for 12 rating points of difference.
 */
import { RULES } from '../shared/constants';
import { POSITIONS, other } from '../shared/court';
import { clamp } from '../shared/math';
import { Rng } from '../shared/rng';
import type {
  FieldAttrs, KeeperAttrs, MatchResult, MatchStats, PlayerStats, Pos, ShotZone, Side, SquadPlayer, TeamSetup, TeamStats,
} from '../shared/types';
import { FIELD_POSITIONS, ratingAt } from './lineup';

export interface QuickOptions {
  seed: number;
  /** a winner is needed: extra time (2 x 5 min) then seven metre throws */
  knockout?: boolean;
  /** played in a neutral hall: no home advantage */
  neutral?: boolean;
  /**
   * number of possessions compared with a real match of sixty minutes, 0.05 to 1 (1 when absent). A league played with short halves
   * may simulate the other matches at the same scale, so that scores and scorers can be compared.
   */
  scale?: number;
}

/* ---------------- tuning ---------------- */

/** seconds of match clock of one possession in positional attack, before the effect of the tempo */
const ATTACK_TIME = 36;
const FAST_BREAK_TIME = 9;
/** effect of one rating point of difference between the attack and the defence on every shot and every pass */
const EDGE_SHOT = 0.0049;
const EDGE_TURNOVER = 0.0021;
/** half of the home advantage, in rating points */
const HOME_POINTS = 0.85;
/** spread of the form of the day, in rating points */
const FORM = 2;
/** goal probability of a shot between two teams of the same level */
const ZONE_GOAL: Record<ShotZone, number> = { aile: 0.615, six: 0.685, neuf: 0.445, sept: 0.76, contre: 0.775, loin: 0.35 };
/** where the ball goes when it does not go in: saved, blocked, otherwise wide or on the post */
const ZONE_SAVED: Record<ShotZone, number> = { aile: 0.72, six: 0.71, neuf: 0.56, sept: 0.78, contre: 0.74, loin: 0.35 };
const ZONE_BLOCKED: Record<ShotZone, number> = { aile: 0, six: 0.04, neuf: 0.2, sept: 0, contre: 0, loin: 0 };

/** end of a shot: goal, ball back to the attack, ball to the opponent */
type Ending = 'goal' | 'rebound' | 'lost';
type Finish = 'long' | 'break' | 'wing' | 'pivot';
/** how a positional attack ends */
const FINISHES: readonly Finish[] = ['long', 'break', 'wing', 'pivot'];
const FINISH_WEIGHT = [0.42, 0.25, 0.185, 0.145];

const SHARE: Record<Finish | 'counter' | 'assist' | 'loss' | 'foul', Record<Pos, number>> = {
  long: { GK: 0, LW: 0.04, LB: 1, CB: 0.75, RB: 1, RW: 0.04, PV: 0 },
  break: { GK: 0, LW: 0.22, LB: 0.8, CB: 1, RB: 0.85, RW: 0.22, PV: 0.05 },
  wing: { GK: 0, LW: 1, LB: 0.02, CB: 0, RB: 0.02, RW: 1, PV: 0 },
  pivot: { GK: 0, LW: 0.05, LB: 0.02, CB: 0.02, RB: 0.02, RW: 0.05, PV: 1 },
  counter: { GK: 0, LW: 1, LB: 0.4, CB: 0.42, RB: 0.4, RW: 1, PV: 0.25 },
  assist: { GK: 0.06, LW: 0.25, LB: 0.8, CB: 1.2, RB: 0.8, RW: 0.25, PV: 0.2 },
  loss: { GK: 0.05, LW: 0.35, LB: 1, CB: 1.1, RB: 1, RW: 0.35, PV: 0.6 },
  foul: { GK: 0.01, LW: 0.35, LB: 1, CB: 0.8, RB: 0.9, RW: 0.35, PV: 1.3 },
};

/* ---------------- one team during the match ---------------- */

interface Line {
  p: SquadPlayer;
  keeper: boolean;
  /** position played at the moment */
  pos: Pos;
  /** rating at this position */
  level: number;
  /** rating at every position */
  at: Record<Pos, number>;
  stats: PlayerStats;
  /** end of the running suspension, in seconds of match clock */
  backAt: number;
  /** weights prepared once per player: who shoots, passes, steals, blocks, is punished, throws the seven metres */
  talent: Record<Finish, number>;
  passer: number;
  stealer: number;
  blocker: number;
  rough: number;
  sevens: number;
}

interface TeamRun {
  side: Side;
  setup: TeamSetup;
  lines: Line[];
  keeper: Line;
  /** field players of the match sheet by position, best first */
  depth: Record<Pos, Line[]>;
  /** field players on court and their average level */
  court: Line[];
  level: number;
  att: number;
  def: number;
  stats: TeamStats;
  /** factor on the length of the possessions */
  pace: number;
  hardness: number;
  seven: Line;
  yellows: number;
}

const newStats = (pid: string, side: Side): PlayerStats => ({
  pid, side, time: 0, goals: 0, shots: 0, sevenGoals: 0, sevenShots: 0, assists: 0, steals: 0, blocks: 0, turnovers: 0, saves: 0, faced: 0,
  yellow: 0, twoMin: 0, red: 0, note: 0,
});
const zone = () => ({ goals: 0, shots: 0 });
const newTeamStats = (): TeamStats => ({
  goals: 0, shots: 0, onTarget: 0, saves: 0, sevenGoals: 0, sevenShots: 0, fastBreakGoals: 0, turnovers: 0, steals: 0, blocks: 0, twoMin: 0,
  possession: 0, attacks: 0, byZone: { aile: zone(), six: zone(), neuf: zone(), sept: zone(), contre: zone(), loin: zone() },
});

const POINTS = { talent: 27, passer: 14, stealer: 10, blocker: 9, rough: 20, sevens: 6 };
/** how much more often a skill is used when it is better: `points` more = 2.7 times */
const more = (skill: number, usual: number, points: number) => Math.exp((skill - usual) / points);

function newLine(p: SquadPlayer, side: Side, setup: TeamSetup): Line {
  const keeper = p.data.pos === 'GK';
  const at = {} as Record<Pos, number>;
  for (const pos of POSITIONS) at[pos] = ratingAt(p.data, pos);
  const pos = POSITIONS.find((x) => setup.lineup[x] === p.pid) ?? p.data.pos;
  const line: Line = {
    p, keeper, pos, level: at[pos], at, stats: newStats(p.pid, side), backAt: 0,
    talent: { long: 0.05, break: 0.05, wing: 0.05, pivot: 0.05 }, passer: more(70, 80, POINTS.passer), stealer: 0.3, blocker: 0.3, rough: 0.5, sevens: 0.05,
  };
  if (keeper) return line;
  const a = p.data.a as FieldAttrs;
  // 80 = usual level of a starter in a top division
  const skill = (v: number) => more(v, 80, POINTS.talent);
  line.talent = { long: skill((a.loin + a.pui) / 2), break: skill((a.dri + a.six) / 2), wing: skill(a.aile), pivot: skill(a.six) };
  line.passer = more(a.pas, 80, POINTS.passer);
  line.stealer = more(a.int, 72, POINTS.stealer);
  line.blocker = more(a.con, 70, POINTS.blocker);
  line.rough = more(74, a.def, POINTS.rough);
  line.sevens = more(a.m7, 75, POINTS.sevens);
  return line;
}

function enter(side: Side, setup: TeamSetup, bonus: number): TeamRun {
  const lines = setup.squad.map((p) => newLine(p, side, setup));
  const keeper = lines.find((l) => l.p.pid === setup.lineup.GK) ?? lines[0];
  const players = lines.filter((l) => l !== keeper && !l.keeper);
  const depth = {} as Record<Pos, Line[]>;
  for (const pos of FIELD_POSITIONS) depth[pos] = players.slice().sort((a, b) => b.at[pos] - a.at[pos]);
  const { ratings } = setup.team;
  return {
    side, setup, lines, keeper, depth, court: [], level: 0,
    // the style of the team (better in attack or in defence) counts for half: the players on court already tell most of it
    att: bonus + (ratings.att - ratings.ovr) / 2, def: bonus + (ratings.def - ratings.ovr) / 2,
    stats: newTeamStats(), pace: 1 - 0.3 * (clamp(setup.tactics.tempo, 0, 1) - 0.5), hardness: 0.6 + 0.8 * clamp(setup.tactics.aggression, 0, 1),
    seven: lines.find((l) => l.p.pid === setup.sevenShooter) ?? lines.reduce((a, b) => (b.sevens > a.sevens ? b : a)),
    yellows: 0,
  };
}

function setCourt(t: TeamRun, court: Line[]) {
  t.court = court;
  t.level = court.reduce((sum, l) => sum + l.level, 0) / Math.max(1, court.length);
}

function place(l: Line, pos: Pos): Line {
  l.pos = pos;
  l.level = l.at[pos];
  return l;
}

/** chooses who plays the next minutes: the starting seven most of the time, the bench often enough to keep everybody fresh */
function rotate(t: TeamRun, rng: Rng) {
  const { lineup } = t.setup;
  const first = new Set<string>(Object.values(lineup));
  const court: Line[] = [];
  const free = (l: Line) => !l.stats.red && !court.includes(l);
  for (const pos of FIELD_POSITIONS) {
    const list = t.depth[pos].filter(free);
    const starter = list.find((l) => l.p.pid === lineup[pos]);
    const second = list.find((l) => !first.has(l.p.pid)) ?? list.find((l) => l !== starter);
    const stay = starter && second ? clamp(0.62 + (starter.at[pos] - second.at[pos]) * 0.012, 0.5, 0.88) : 1;
    const chosen = starter && (!second || rng.chance(stay)) ? starter : second ?? starter;
    if (chosen) court.push(place(chosen, pos));
  }
  setCourt(t, court);
}

const present = (t: TeamRun, now: number) => t.court.filter((l) => l.backAt <= now && !l.stats.red);

/* ---------------- match ---------------- */

export function quickSim(home: TeamSetup, away: TeamSetup, options: QuickOptions): MatchResult {
  const rng = new Rng(options.seed);
  const edge = options.neutral ? 0 : HOME_POINTS;
  const stretch = 1 / clamp(options.scale ?? 1, 0.05, 1);
  const teams: [TeamRun, TeamRun] = [enter(0, home, edge + rng.gauss() * FORM), enter(1, away, -edge + rng.gauss() * FORM)];
  const score: [number, number] = [0, 0];
  const timeline: MatchStats['timeline'] = [];

  const choose = (list: readonly Line[], weight: (l: Line) => number): Line => list[rng.weighted(list.map(weight))];
  /** a better player is more often looked for */
  const star = (l: Line, t: TeamRun) => more(l.level, t.level, 16);

  const shoot = (a: TeamRun, d: TeamRun, shooter: Line, z: ShotZone, now: number, advantage: number, passers: readonly Line[]): Ending => {
    const { stats } = shooter;
    const seven = z === 'sept';
    stats.shots++; a.stats.shots++; a.stats.byZone[z].shots++;
    if (seven) { stats.sevenShots++; a.stats.sevenShots++; }
    const keeper = d.keeper;
    let p: number;
    if (seven) {
      p = ZONE_GOAL.sept + (sevenSkill(shooter.p) - 82) * 0.004 - (sevenStop(keeper.p) - 74) * 0.004;
    } else {
      p = ZONE_GOAL[z] + advantage * EDGE_SHOT + clamp(shooter.level - a.level, -12, 12) * 0.004;
    }
    if (rng.chance(clamp(p, 0.12, 0.94))) {
      stats.goals++; a.stats.goals++; a.stats.onTarget++; a.stats.byZone[z].goals++;
      if (seven) { stats.sevenGoals++; a.stats.sevenGoals++; }
      if (z === 'contre') a.stats.fastBreakGoals++;
      if (z !== 'loin') keeper.stats.faced++;
      score[a.side]++;
      timeline.push({ t: Math.round(now), score: [score[0], score[1]], pid: shooter.p.pid });
      const mates = passers.filter((l) => l !== shooter);
      if (!seven && mates.length && rng.chance(z === 'contre' ? 0.5 : 0.68)) {
        choose(mates, (l) => SHARE.assist[l.pos] * l.passer).stats.assists++;
      }
      return 'goal';
    }
    const r = rng.next();
    if (r < ZONE_SAVED[z]) {
      a.stats.onTarget++; d.stats.saves++; keeper.stats.saves++; keeper.stats.faced++;
    } else if (r < ZONE_SAVED[z] + ZONE_BLOCKED[z]) {
      const wall = present(d, now);
      if (wall.length) { choose(wall, (l) => l.blocker).stats.blocks++; d.stats.blocks++; }
    }
    return rng.chance(0.14) ? 'rebound' : 'lost';
  };

  /** a defender is punished; the team plays with one man less for two minutes */
  const punish = (d: TeamRun, now: number) => {
    const list = present(d, now);
    if (list.length < 4) return;
    const l = choose(list, (x) => SHARE.foul[x.pos] * x.rough);
    l.stats.twoMin++; d.stats.twoMin++;
    l.backAt = now + RULES.suspension;
    // third suspension, or a dangerous foul: he does not come back, a substitute enters after the two minutes
    if (l.stats.twoMin >= RULES.maxTwoMinPerPlayer || rng.chance(0.017)) {
      l.stats.red = 1;
      const second = d.depth[l.pos]?.find((x) => !d.court.includes(x) && !x.stats.red && x.backAt <= now);
      if (second) {
        second.backAt = l.backAt;
        setCourt(d, d.court.map((x) => (x === l ? place(second, l.pos) : x)));
      }
    }
  };

  /** plays one period between two instants of the match clock */
  const period = (from: number, to: number, first: Side) => {
    let now = from, side = first, counter = false, nextRotation = from;
    while (now < to) {
      if (now >= nextRotation) {
        for (const t of teams) rotate(t, rng);
        nextRotation = now + 420;
      }
      const a = teams[side], d = teams[other(side)];
      const fast = counter;
      counter = false;
      const end = Math.min(to, now + stretch * (fast ? FAST_BREAK_TIME * rng.range(0.7, 1.4) : ATTACK_TIME * a.pace * rng.range(0.55, 1.45)));
      const length = end - now;
      const onCourt = present(a, now), wall = present(d, now);
      for (const t of teams) {
        t.keeper.stats.time += length;
        // a suspension that ends during the possession gives back its last seconds
        for (const l of t.court) if (!l.stats.red) l.stats.time += Math.min(length, Math.max(0, end - l.backAt));
      }
      a.stats.attacks++;
      a.stats.possession += length;
      now = end;
      // the buzzer often stops the last attack
      if (!onCourt.length || (end === to && rng.chance(0.45))) { side = other(side); continue; }

      const extraMen = onCourt.length - wall.length;
      const wallLevel = 0.62 * d.level + 0.38 * d.keeper.level;
      const advantage = clamp(a.level + a.att - wallLevel - d.def + extraMen * 7, -45, 45);

      if (now < from + 1500 && d.yellows < RULES.maxYellowPerTeam && rng.chance(0.13)) {
        const clean = wall.filter((l) => !l.stats.yellow && !l.stats.twoMin);
        if (clean.length) { choose(clean, (l) => SHARE.foul[l.pos]).stats.yellow = 1; d.yellows++; }
      }
      if (!fast && rng.chance(0.05 * d.hardness * (1 + clamp(advantage, -20, 20) * 0.01))) punish(d, now);

      const loss = clamp((fast ? 0.115 : 0.178) - advantage * EDGE_TURNOVER + (d.hardness - 1) * 0.03, 0.04, 0.45);
      if (rng.chance(loss)) {
        const l = choose(onCourt, (x) => SHARE.loss[x.pos]);
        l.stats.turnovers++; a.stats.turnovers++;
        if (wall.length && rng.chance(0.46)) { choose(wall, (x) => x.stealer).stats.steals++; d.stats.steals++; }
        side = other(side);
        counter = rng.chance(0.4);
        continue;
      }

      const passers = [...onCourt, a.keeper];
      let ending: Ending = 'rebound';
      let tries = 0;
      if (rng.chance(fast ? 0.05 : 0.079)) {
        if (rng.chance(0.3)) punish(d, now);
        // the usual thrower, unless he is suspended or has already missed twice
        const { sevenShots, sevenGoals, red } = a.seven.stats;
        const ready = !red && a.seven.backAt <= now && sevenShots - sevenGoals < 2;
        const thrower = ready ? a.seven : choose(onCourt, (l) => l.sevens);
        if (!onCourt.includes(thrower)) {
          // a specialist comes from the bench for a few seconds, in the place of a team-mate
          const mate = rng.pick(onCourt), seconds = Math.min(10, mate.stats.time);
          mate.stats.time -= seconds;
          thrower.stats.time += seconds;
        }
        ending = shoot(a, d, thrower, 'sept', now, advantage, []);
        tries = 1;
      }
      for (; ending === 'rebound' && tries < 3; tries++) {
        let shooter: Line, z: ShotZone;
        if (fast && !tries) {
          shooter = choose(onCourt, (l) => SHARE.counter[l.pos] * star(l, a));
          z = 'contre';
        } else if (!tries && rng.chance(0.012)) {
          // the goal is empty: the opponent attacks with a seventh court player
          shooter = rng.chance(0.35) ? a.keeper : choose(onCourt, (l) => SHARE.long[l.pos] + 0.05);
          z = 'loin';
        } else {
          const f = FINISHES[rng.weighted(FINISH_WEIGHT)];
          shooter = choose(onCourt, (l) => (SHARE[f][l.pos] + 0.004) * star(l, a) * l.talent[f]);
          z = f === 'long' ? 'neuf' : f === 'wing' ? 'aile' : 'six';
        }
        ending = shoot(a, d, shooter, z, now, advantage, passers);
      }
      side = other(side);
      counter = ending === 'lost' && rng.chance(0.2);
    }
  };

  const throwOff: Side = rng.chance(0.5) ? 0 : 1;
  period(0, RULES.half, throwOff);
  const halfScore: [number, number] = [score[0], score[1]];
  for (const t of teams) changeKeeper(t, rng);
  period(RULES.half, 2 * RULES.half, other(throwOff));

  let shootout: [number, number] | undefined;
  if (options.knockout && score[0] === score[1]) {
    const full = 2 * RULES.half;
    period(full, full + RULES.extraHalf, throwOff);
    period(full + RULES.extraHalf, full + 2 * RULES.extraHalf, other(throwOff));
    if (score[0] === score[1]) shootout = sevenMetreShootout(home, away, rng);
  }
  const last = shootout ?? score;
  const winner: Side | -1 = last[0] > last[1] ? 0 : last[1] > last[0] ? 1 : -1;

  const players: Record<string, PlayerStats> = {};
  for (const t of teams) {
    for (const l of t.lines) {
      l.stats.time = Math.round(l.stats.time);
      l.stats.note = noteOf(l.stats);
      players[l.p.pid] = l.stats;
    }
    t.stats.possession = Math.round(t.stats.possession);
  }
  return {
    score, halfScore, ...(shootout ? { shootout } : {}), winner, stats: { teams: [teams[0].stats, teams[1].stats], players, timeline },
    mvp: bestPlayer(players, winner),
  };
}

/** at half-time a goalkeeper in difficulty is replaced; the second one also gets some minutes from time to time */
function changeKeeper(t: TeamRun, rng: Rng) {
  const second = t.lines.filter((l) => l !== t.keeper && l.keeper).sort((a, b) => b.at.GK - a.at.GK)[0];
  if (!second) return;
  const { saves, faced } = t.keeper.stats;
  const rate = faced ? saves / faced : 0.3;
  if (rng.chance(rate < 0.2 ? 0.75 : rate < 0.27 ? 0.35 : 0.06)) {
    t.keeper = place(second, 'GK');
  }
}

/**
 * Mark out of 10 with the formula of the engine (src/sim/stats.ts), so that a competition may mix played and simulated matches:
 * 6 for a discreet match, 8 for a very good one.
 */
export function noteOf(s: PlayerStats): number {
  const field = s.goals * 0.34 - (s.shots - s.goals) * 0.24 + s.assists * 0.2 + s.steals * 0.35 + s.blocks * 0.3 - s.turnovers * 0.28;
  const goal = s.faced ? (s.saves / s.faced - 0.27) * Math.min(1, s.faced / 12) * 16 : 0;
  return Math.round(clamp(6 + field + goal - s.twoMin * 0.25 - s.red * 0.8, 2, 10) * 10) / 10;
}

/** most valuable player: the best mark, with a small preference for the winners */
export function bestPlayer(players: Record<string, PlayerStats>, winner: Side | -1): string {
  let best = '', top = -1;
  for (const s of Object.values(players)) {
    const v = s.note + (s.side === winner ? 0.5 : 0) + s.goals * 0.01;
    if (s.time > 0 && v > top) { top = v; best = s.pid; }
  }
  return best;
}

/* ---------------- seven metre throws ---------------- */

/** skill of the thrower, and of the player in the goal, whoever they are */
const sevenSkill = (p: SquadPlayer) => (p.data.pos === 'GK' ? 58 : (p.data.a as FieldAttrs).m7);
const sevenStop = (p: SquadPlayer) => (p.data.pos === 'GK' ? (p.data.a as KeeperAttrs).m7 : 45);

/** five throws each, then one each until somebody leads; never level */
export function sevenMetreShootout(home: TeamSetup, away: TeamSetup, rng: Rng): [number, number] {
  const sides = [home, away].map((t) => {
    const throwers = t.squad.map(sevenSkill).sort((a, b) => b - a);
    return { throwers, keeper: sevenStop(t.squad.find((p) => p.pid === t.lineup.GK) ?? t.squad[0]) };
  });
  const score: [number, number] = [0, 0];
  const throwAt = (side: Side, turn: number) => {
    const { throwers } = sides[side];
    const p = 0.74 + (throwers[turn % throwers.length] - 80) * 0.004 - (sides[other(side)].keeper - 74) * 0.004;
    if (rng.chance(clamp(p, 0.4, 0.92))) score[side]++;
  };
  const first: Side = rng.chance(0.5) ? 0 : 1, second = other(first);
  for (let turn = 0; turn < 5; turn++) {
    throwAt(first, turn);
    if (Math.abs(score[first] - score[second]) > 5 - turn - (score[first] > score[second] ? 0 : 1)) break;
    throwAt(second, turn);
    if (Math.abs(score[first] - score[second]) > 4 - turn) break;
  }
  for (let turn = 5; score[0] === score[1]; turn++) {
    throwAt(first, turn);
    throwAt(second, turn);
    // after thirty rounds the draw decides, so the function always ends
    if (turn > 35 && score[0] === score[1]) score[rng.chance(0.5) ? 0 : 1]++;
  }
  return score;
}
