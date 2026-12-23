/** Statistics, marks out of 10 and most valuable player, computed from the events only. */
import { TICK_RATE } from '../shared/constants';
import { clamp } from '../shared/math';
import type { GoalInfo, MatchEvent, MatchResult, MatchStats, PlayerStats, ShotInfo, ShotZone, Side, TeamStats } from '../shared/types';
import { clockStep, plays } from './world';
import type { World } from './world';

const ZONES: readonly ShotZone[] = ['aile', 'six', 'neuf', 'sept', 'contre', 'loin'];

function createTeamStats(): TeamStats {
  const byZone = {} as TeamStats['byZone'];
  for (const z of ZONES) byZone[z] = { goals: 0, shots: 0 };
  return {
    goals: 0, shots: 0, onTarget: 0, saves: 0, sevenGoals: 0, sevenShots: 0, fastBreakGoals: 0, turnovers: 0, steals: 0,
    blocks: 0, twoMin: 0, possession: 0, attacks: 0, byZone,
  };
}

const createPlayerStats = (pid: string, side: Side): PlayerStats => ({
  pid, side, time: 0, goals: 0, shots: 0, sevenGoals: 0, sevenShots: 0, assists: 0, steals: 0, blocks: 0, turnovers: 0, saves: 0,
  faced: 0, yellow: 0, twoMin: 0, red: 0, note: 6,
});

export function createStats(squads: readonly { side: Side; pids: readonly string[] }[]): MatchStats {
  const players: Record<string, PlayerStats> = {};
  for (const s of squads) for (const pid of s.pids) players[pid] = createPlayerStats(pid, s.side);
  return { teams: [createTeamStats(), createTeamStats()], players, timeline: [] };
}

/** Reads the events of the tick and the clock. Called at the end of each tick. */
export function updateStats(w: World): void {
  for (; w.counted < w.events.length; w.counted++) count(w, w.events[w.counted]);
  if (w.clock.running && w.possession >= 0) w.stats.teams[w.possession as Side].possession += clockStep(w);
  if (w.clock.running && w.tick % TICK_RATE === 0) {
    for (const a of w.athletes) if (plays(a)) w.stats.players[a.member.pid].time += w.clock.rate;
  }
}

function count(w: World, e: MatchEvent): void {
  const s = w.stats, me = e.pid ? s.players[e.pid] : undefined, team = e.side === undefined ? undefined : s.teams[e.side];
  if (!me || !team || (w.series && w.config.mode === 'match')) return;
  switch (e.type) {
    case 'shot': {
      const zone = (e.data as ShotInfo).zone;
      me.shots++; team.shots++; team.byZone[zone].shots++;
      if (zone === 'sept') { me.sevenShots++; team.sevenShots++; }
      break;
    }
    case 'goal': {
      const g = e.data as GoalInfo;
      me.goals++; team.goals++; team.onTarget++; team.byZone[g.zone].goals++;
      if (g.bomb) { me.shots++; team.shots++; team.byZone[g.zone].shots++; } // nobody has thrown: the count of the shots stays right
      if (g.zone === 'sept') { me.sevenGoals++; team.sevenGoals++; }
      if (g.zone === 'contre') team.fastBreakGoals++;
      if (g.assist) mark(s.players[g.assist], 'assists');
      const keeper = e.other ? s.players[e.other] : undefined;
      if (keeper) mark(keeper, 'faced');
      s.timeline.push({ t: matchSeconds(w), score: [...g.score], pid: me.pid });
      break;
    }
    case 'save': me.saves++; me.faced++; team.saves++; s.teams[e.side === 0 ? 1 : 0].onTarget++; break;
    case 'block': me.blocks++; team.blocks++; break;
    case 'steal': me.steals++; team.steals++; break;
    case 'turnover': me.turnovers++; team.turnovers++; break;
    case 'yellow': me.yellow++; break;
    case 'twoMin': me.twoMin++; team.twoMin++; break;
    case 'red': me.red++; break;
    default: return;
  }
  me.note = note(me);
}

function mark(p: PlayerStats, key: 'assists' | 'faced'): void {
  p[key]++;
  p.note = note(p);
}

/** seconds of match clock since the first throw-off */
function matchSeconds(w: World): number {
  let t = w.clock.seconds;
  if (w.clock.period > 1) t += 1800;
  if (w.clock.period > 2) t += 1800 + (w.clock.period - 3) * 300;
  return t;
}

/** mark out of 10: 6 for a discreet match, 8 for a very good one */
function note(p: PlayerStats): number {
  const missed = p.shots - p.goals;
  const field = p.goals * 0.34 - missed * 0.24 + p.assists * 0.2 + p.steals * 0.35 + p.blocks * 0.3 - p.turnovers * 0.28;
  const goal = p.faced > 0 ? (p.saves / p.faced - 0.27) * Math.min(1, p.faced / 12) * 16 : 0;
  return Math.round(clamp(6 + field + goal - p.twoMin * 0.25 - p.red * 0.8, 2, 10) * 10) / 10;
}

export function buildResult(w: World): MatchResult {
  const score: [number, number] = [w.teams[0].score, w.teams[1].score];
  const throws = w.series && w.config.mode === 'match' ? w.series.goals : null, last = throws ?? score;
  const winner = last[0] > last[1] ? 0 : last[1] > last[0] ? 1 : -1;
  let mvp = '', best = -1;
  for (const p of Object.values(w.stats.players)) {
    const v = p.note + (p.side === winner ? 0.5 : 0) + p.goals * 0.01;
    if ((p.time > 0 || p.shots + p.faced > 0) && v > best) { best = v; mvp = p.pid; }
  }
  return { score, halfScore: w.halfScore, ...(throws ? { shootout: [throws[0], throws[1]] as [number, number] } : {}), winner, stats: w.stats, mvp };
}
