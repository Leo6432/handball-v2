/**
 * Statistics during the match: the host only sends the numbers that changed, on the channel that never loses anything.
 * Both sides keep the same list of whole numbers; a message is the difference between two versions of this list.
 * The final result is sent once, complete and exact.
 */
import type { MatchConfig, MatchResult, MatchStats, PlayerStats, ShotZone, Side, TeamStats } from '../shared/types';
import { BitReader, BitWriter } from './bits';
import { KIND } from './protocol';
import type { MatchCodec } from './protocol';

type PlayerKey = Exclude<keyof PlayerStats, 'pid' | 'side'>;
type TeamKey = Exclude<keyof TeamStats, 'byZone'>;
const PLAYER_KEYS = [
  'time', 'goals', 'shots', 'sevenGoals', 'sevenShots', 'assists', 'steals', 'blocks', 'turnovers', 'saves', 'faced', 'yellow', 'twoMin', 'red', 'note',
] as const satisfies readonly PlayerKey[];
const TEAM_KEYS = [
  'goals', 'shots', 'onTarget', 'saves', 'sevenGoals', 'sevenShots', 'fastBreakGoals', 'turnovers', 'steals', 'blocks', 'twoMin', 'possession', 'attacks',
] as const satisfies readonly TeamKey[];
const ZONES = ['aile', 'six', 'neuf', 'sept', 'contre', 'loin'] as const satisfies readonly ShotZone[];

type Missing = Exclude<PlayerKey, (typeof PLAYER_KEYS)[number]> | Exclude<TeamKey, (typeof TEAM_KEYS)[number]> | Exclude<ShotZone, (typeof ZONES)[number]>;
const complete: [Missing] extends [never] ? true : Missing = true;
void complete;

/** marks are shown with one decimal; the other numbers are whole */
const SCALE: Partial<Record<PlayerKey, number>> = { note: 10 };
const PER_PLAYER = PLAYER_KEYS.length + 1; // + "exists"
const PER_TEAM = TEAM_KEYS.length + ZONES.length * 2;
/** the longest match (extra time, shoot-out) stays far below */
const MAX_GOALS = 400;

const emptyTeam = (): TeamStats => ({
  goals: 0, shots: 0, onTarget: 0, saves: 0, sevenGoals: 0, sevenShots: 0, fastBreakGoals: 0, turnovers: 0, steals: 0, blocks: 0, twoMin: 0,
  possession: 0, attacks: 0,
  byZone: { aile: { goals: 0, shots: 0 }, six: { goals: 0, shots: 0 }, neuf: { goals: 0, shots: 0 }, sept: { goals: 0, shots: 0 }, contre: { goals: 0, shots: 0 }, loin: { goals: 0, shots: 0 } },
});
const emptyPlayer = (pid: string, side: Side): PlayerStats => ({
  pid, side, time: 0, goals: 0, shots: 0, sevenGoals: 0, sevenShots: 0, assists: 0, steals: 0, blocks: 0, turnovers: 0, saves: 0, faced: 0,
  yellow: 0, twoMin: 0, red: 0, note: 0,
});

/** statistics of a match that has not started: everybody is there with zeros */
export function emptyStats(config: MatchConfig): MatchStats {
  const players: Record<string, PlayerStats> = {};
  config.teams.forEach((t, side) => { for (const s of t.squad) players[s.pid] = emptyPlayer(s.pid, side as Side); });
  return { teams: [emptyTeam(), emptyTeam()], players, timeline: [] };
}

/** what a guest knows after a message; `goals` = length of the timeline */
export interface StatsBase { numbers: number[]; goals: number; }

export class StatsCodec {
  private readonly people: { pid: string; side: Side }[];

  constructor(config: MatchConfig, private readonly codec: MatchCodec) {
    this.people = config.teams.flatMap((t, side) => t.squad.map((s) => ({ pid: s.pid, side: side as Side })));
  }

  /** the statistics as a list of whole numbers, always in the same order */
  flatten(s: MatchStats): StatsBase {
    const n: number[] = [];
    for (const t of s.teams) {
      for (const k of TEAM_KEYS) n.push(Math.round(t[k]));
      for (const z of ZONES) n.push(t.byZone[z]?.goals ?? 0, t.byZone[z]?.shots ?? 0);
    }
    for (const { pid } of this.people) {
      const p = s.players[pid];
      n.push(p ? 1 : 0);
      for (const k of PLAYER_KEYS) n.push(p ? Math.round(p[k] * (SCALE[k] ?? 1)) : 0);
    }
    return { numbers: n, goals: s.timeline.length };
  }

  nothing(): StatsBase { return { numbers: new Array<number>(PER_TEAM * 2 + PER_PLAYER * this.people.length).fill(0), goals: 0 }; }

  /** null when nothing changed */
  encode(match: number, tick: number, from: StatsBase, to: StatsBase, timeline: MatchStats['timeline']): Uint8Array | null {
    const changes: [number, number][] = [];
    for (let i = 0, last = -1; i < to.numbers.length; i++) {
      const d = to.numbers[i] - from.numbers[i];
      if (d !== 0) { changes.push([i - last - 1, d]); last = i; }
    }
    const goals = timeline.slice(from.goals, to.goals);
    if (!changes.length && !goals.length) return null;
    const w = new BitWriter(256);
    w.bits(KIND.stats, 8);
    w.bits(match & 255, 8);
    w.uint(tick);
    w.uint(changes.length);
    for (const [gap, d] of changes) { w.uint(gap, 3); w.int(d, 3); }
    w.uint(from.goals);
    w.uint(goals.length, 3);
    for (const g of goals) { w.uint(g.t * 10); w.uint(g.score[0]); w.uint(g.score[1]); this.codec.writePid(w, g.pid); }
    return w.done();
  }

  /** applies a message to `base`; returns its tick and the new goals */
  decode(data: Uint8Array, match: number, base: StatsBase): { tick: number; numbers: number[]; goals: MatchStats['timeline']; from: number } | null {
    const r = new BitReader(data);
    if (r.bits(8) !== KIND.stats || r.bits(8) !== (match & 255)) return null;
    const tick = r.uint();
    const numbers = base.numbers.slice();
    let at = -1;
    for (let n = r.uint(); n > 0; n--) {
      at += r.uint(3) + 1;
      if (at >= numbers.length) throw new RangeError('wrong statistics');
      numbers[at] += r.int(3);
    }
    const from = r.uint(), count = r.uint(3);
    if (from > base.goals || from + count > MAX_GOALS) throw new RangeError('wrong timeline');
    const goals: MatchStats['timeline'] = [];
    for (let i = 0; i < count; i++) goals.push({ t: r.uint() / 10, score: [r.uint(), r.uint()], pid: this.codec.readPid(r) });
    base.numbers = numbers;
    base.goals = from + count;
    return { tick, numbers, goals, from };
  }

  /** writes the numbers into the object read by the HUD */
  apply(numbers: readonly number[], from: number, goals: MatchStats['timeline'], out: MatchStats): void {
    let i = 0;
    for (const t of out.teams) {
      for (const k of TEAM_KEYS) t[k] = Math.max(0, numbers[i++]);
      for (const z of ZONES) { t.byZone[z].goals = Math.max(0, numbers[i++]); t.byZone[z].shots = Math.max(0, numbers[i++]); }
    }
    for (const { pid, side } of this.people) {
      if (numbers[i++]) {
        const p = (out.players[pid] ??= emptyPlayer(pid, side));
        for (const k of PLAYER_KEYS) p[k] = Math.max(0, numbers[i++]) / (SCALE[k] ?? 1);
      } else i += PLAYER_KEYS.length;
    }
    out.timeline.length = Math.min(out.timeline.length, from);
    out.timeline.push(...goals);
  }

  /* ---- final result: exact, sent once ---- */

  encodeResult(match: number, tick: number, res: MatchResult): Uint8Array {
    const w = new BitWriter(2048), n = (v: number) => w.exact(v), s = res.stats;
    w.bits(KIND.result, 8);
    w.bits(match & 255, 8);
    w.uint(tick);
    n(res.score[0]); n(res.score[1]); n(res.halfScore[0]); n(res.halfScore[1]);
    if (w.flag(res.shootout !== undefined)) { n(res.shootout![0]); n(res.shootout![1]); }
    w.bits(res.winner + 1, 2);
    this.codec.writePid(w, res.mvp);
    for (const t of s.teams) {
      for (const k of TEAM_KEYS) n(t[k]);
      for (const z of ZONES) { n(t.byZone[z].goals); n(t.byZone[z].shots); }
    }
    const players = Object.values(s.players);
    w.uint(players.length);
    for (const p of players) {
      this.codec.writePid(w, p.pid);
      w.bits(p.side, 1);
      for (const k of PLAYER_KEYS) n(p[k]);
    }
    w.uint(s.timeline.length);
    for (const g of s.timeline) { n(g.t); n(g.score[0]); n(g.score[1]); this.codec.writePid(w, g.pid); }
    return w.done();
  }

  decodeResult(data: Uint8Array, match: number): { tick: number; result: MatchResult } | null {
    const r = new BitReader(data);
    if (r.bits(8) !== KIND.result || r.bits(8) !== (match & 255)) return null;
    const n = () => { const v = r.exact(); if (!Number.isFinite(v) || Math.abs(v) > 1e6) throw new RangeError('wrong result'); return v; };
    const pair = (): [number, number] => [n(), n()];
    const tick = r.uint();
    const score = pair(), halfScore = pair();
    const shootout = r.flag() ? pair() : undefined;
    const winner = Math.min(2, r.bits(2)) - 1 as Side | -1;
    const mvp = this.codec.readPid(r);
    const teams: [TeamStats, TeamStats] = [emptyTeam(), emptyTeam()];
    for (const t of teams) {
      for (const k of TEAM_KEYS) t[k] = n();
      for (const z of ZONES) { t.byZone[z].goals = n(); t.byZone[z].shots = n(); }
    }
    const players: Record<string, PlayerStats> = {};
    let count = r.uint();
    if (count > 64) throw new RangeError('wrong result');
    while (count--) {
      const p = emptyPlayer(this.codec.readPid(r), r.bits(1) as Side);
      for (const k of PLAYER_KEYS) p[k] = n();
      if (p.pid && p.pid !== '__proto__') players[p.pid] = p;
    }
    const goals = r.uint();
    if (goals > MAX_GOALS) throw new RangeError('wrong result');
    const timeline: MatchStats['timeline'] = [];
    for (let i = 0; i < goals; i++) timeline.push({ t: n(), score: pair(), pid: this.codec.readPid(r) });
    return { tick, result: { score, halfScore, ...(shootout ? { shootout } : {}), winner, stats: { teams, players, timeline }, mvp } };
  }
}

/** result of a match that was stopped before its end, from the statistics known on this device */
export function resultSoFar(stats: MatchStats, score: [number, number], half: [number, number]): MatchResult {
  let mvp = '', best = -1;
  for (const p of Object.values(stats.players)) {
    const value = p.note * 100 + p.goals;
    if (p.time > 0 && value > best) { best = value; mvp = p.pid; }
  }
  if (!mvp) mvp = Object.keys(stats.players)[0] ?? '';
  return { score, halfScore: half, winner: score[0] === score[1] ? -1 : score[0] > score[1] ? 0 : 1, stats, mvp };
}
