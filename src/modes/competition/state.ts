/**
 * Reading a competition: tables, winners, places, suspensions and fatigue, all computed from the results.
 * Nothing here changes the competition (engine.ts does) and nothing needs the database.
 */
import { Rng, hash } from '../../shared/rng';
import { clamp } from '../../shared/math';
import type { PlayerStats, Side } from '../../shared/types';
import { dealt, daysBetween } from './calendar';
import { unpackSheet } from './sheet';
import { rankTeams } from './table';
import type { PlayedMatch, TableRow } from './table';
import type { Competition, Fixture, Group, GroupStage, Stage, Tie, TieStage } from './types';

/* ---------------- parts ---------------- */

export function findGroup(s: Competition, id: string): { stage: GroupStage; group: Group } | null {
  for (const stage of s.stages) {
    const group = stage.kind === 'groups' ? stage.groups.find((g) => g.id === id) : undefined;
    if (group) return { stage: stage as GroupStage, group };
  }
  return null;
}

export function findTie(s: Competition, id: string): Tie | null {
  for (const stage of s.stages) {
    const tie = stage.kind === 'ties' ? stage.ties.find((t) => t.id === id) : undefined;
    if (tie) return tie;
  }
  return null;
}

/** everything has been played */
export const isOver = (s: Competition) => s.day >= s.days.length;

/** the matches of a team in the order of the calendar */
export const fixturesOf = (s: Competition, team: string) => s.fixtures.filter((f) => f.home === team || f.away === team).sort((a, b) => a.day - b.day || a.id - b.id);
export const fixturesOfDay = (s: Competition, day: number) => s.fixtures.filter((f) => f.day === day);

/** side of a team in a match */
export const sideOf = (f: Fixture, team: string): Side => (f.home === team ? 0 : 1);

/* ---------------- groups ---------------- */

/** fixtures that count for a group: its own ones and, for a main round, the ones of the previous stage between two of its teams */
export function groupFixtures(s: Competition, stage: GroupStage, group: Group): Fixture[] {
  const earlier = stage.carry ? s.stages.find((x) => x.id === stage.carry) : undefined;
  const from = new Set(earlier?.kind === 'groups' ? earlier.groups.map((g) => g.id) : []);
  return s.fixtures.filter((f) => f.of === group.id || (from.has(f.of) && !!f.home && !!f.away && group.teams.includes(f.home) && group.teams.includes(f.away)));
}

export const groupOver = (s: Competition, id: string) => s.fixtures.every((f) => f.of !== id || !!f.result);

/** drawing of lots, the same one on every device */
const lotOf = (s: Competition) => (team: string) => hash(`lot ${s.seed} ${s.edition} ${team}`);

/** table of a group; the places that are not known yet are left out */
export function tableOf(s: Competition, id: string): TableRow[] {
  const found = findGroup(s, id);
  if (!found) return [];
  const { stage, group } = found;
  const fixtures = groupFixtures(s, stage, group).sort((a, b) => a.day - b.day || a.id - b.id);
  const matches: PlayedMatch[] = [];
  for (const f of fixtures) if (f.result) matches.push({ home: f.home!, away: f.away!, score: f.result.score });
  return rankTeams({
    teams: group.teams.filter((t): t is string => t !== null), matches, left: fixtures.filter((f) => !f.result), rules: stage.rules, lot: lotOf(s), zones: group.zones,
  });
}

/* ---------------- ties ---------------- */

export const tieFixtures = (s: Competition, tie: Tie) => s.fixtures.filter((f) => f.of === tie.id).sort((a, b) => a.day - b.day);

/** goals of both teams of a tie, in the order of `tie.teams`, without the seven metre throws */
export function aggregate(s: Competition, tie: Tie): [number, number] {
  const total: [number, number] = [0, 0];
  for (const f of tieFixtures(s, tie)) {
    if (!f.result) continue;
    const turned = f.home !== tie.teams[0];
    total[0] += f.result.score[turned ? 1 : 0];
    total[1] += f.result.score[turned ? 0 : 1];
  }
  return total;
}

/** this match has been played, but the tie is level: seven metre throws must decide */
export function needsThrows(s: Competition, f: Fixture): boolean {
  const tie = findTie(s, f.of);
  if (!tie || !f.result || f.result.shootout || (tie.legs === 2 && f.leg !== 2)) return false;
  const [a, b] = aggregate(s, tie);
  return a === b;
}

/** a match is settled when nothing more has to be played on that day for it */
export const settled = (s: Competition, f: Fixture) => !!f.result && !needsThrows(s, f);

export function winnerOf(s: Competition, tie: Tie): string | null {
  const matches = tieFixtures(s, tie);
  if (!tie.teams[0] || !tie.teams[1] || !matches.length || !matches.every((f) => settled(s, f))) return null;
  let [a, b] = aggregate(s, tie);
  if (a === b) {
    const last = matches[matches.length - 1], [h, v] = last.result!.shootout!;
    [a, b] = last.home === tie.teams[0] ? [h, v] : [v, h];
  }
  return a > b ? tie.teams[0] : tie.teams[1];
}

/* ---------------- places ---------------- */

export type Slot = { kind: 'rank'; group: string; rank: number } | { kind: 'winner' | 'loser'; tie: string } | { kind: 'draw'; ball: number };

/** meaning of a slot; 'D1' is a ball of the draw in a stage that has one, the first of group D elsewhere */
export function readSlot(slot: string, stage?: Stage): Slot {
  if (slot[1] === ':') return { kind: slot[0] === 'W' ? 'winner' : 'loser', tie: slot.slice(2) };
  const [, letters, digits] = /^([A-Z]+)(\d+)$/.exec(slot) ?? ['', '', '0'];
  if (letters === 'D' && stage?.kind === 'ties' && stage.draw) return { kind: 'draw', ball: Number(digits) };
  return { kind: 'rank', group: letters, rank: Number(digits) };
}

/** team of a slot, null while it is not known */
export function teamAt(s: Competition, slot: string, stage?: TieStage): string | null {
  const at = readSlot(slot, stage);
  if (at.kind === 'draw') {
    const pool = (stage?.draw ?? []).map((x) => teamAt(s, x));
    if (pool.some((t) => t === null)) return null;
    return dealt(pool, new Rng(hash(`draw ${s.seed} ${s.edition} ${stage!.id}`)))[at.ball - 1] ?? null;
  }
  if (at.kind === 'rank') return groupOver(s, at.group) ? tableOf(s, at.group)[at.rank - 1]?.team ?? null : null;
  const tie = findTie(s, at.tie);
  if (!tie?.winner) return null;
  return at.kind === 'winner' ? tie.winner : tie.teams.find((t) => t !== tie.winner) ?? null;
}

/* ---------------- players ---------------- */

/** statistics of both teams of a match that has been played */
export function sheetsOf(s: Competition, f: Fixture): [PlayerStats[], PlayerStats[]] {
  if (!f.result || !f.home || !f.away) return [[], []];
  return [unpackSheet(s.rosters[f.home] ?? [], f.result.sheet[0], 0), unpackSheet(s.rosters[f.away] ?? [], f.result.sheet[1], 1)];
}

const sheetOf = (s: Competition, f: Fixture, team: string) => sheetsOf(s, f)[sideOf(f, team)];

/** players of a team who miss this match: a direct red card in the previous one */
export function suspended(s: Competition, team: string, match: Fixture): string[] {
  if (!s.options.suspensions) return [];
  const before = fixturesOf(s, team).filter((f) => f.result && f.day < match.day);
  const last = before[before.length - 1];
  return last ? sheetOf(s, last, team).filter((p) => p.red > 0 && p.twoMin < 3).map((p) => p.pid) : [];
}

/** half of the effort is forgotten after two days */
const RECOVERY = 0.35;
/** rating points lost at most */
export const MAX_TIRED = 4;

/** rating points lost by the players of a team who played a lot in the last days: 0 to 4, only the players concerned */
export function tiredness(s: Competition, team: string, match: Fixture): Record<string, number> {
  const out: Record<string, number> = {};
  if (!s.options.fatigue) return out;
  const load: Record<string, number> = {};
  for (const f of fixturesOf(s, team)) {
    const days = daysBetween(f.date, match.date);
    if (!f.result || f.day >= match.day || days > 12) continue;
    const share = Math.exp(-RECOVERY * Math.max(1, days)) / 3600;
    for (const p of sheetOf(s, f, team)) load[p.pid] = (load[p.pid] ?? 0) + p.time * share;
  }
  // a full match three days ago does not count, a full match every other day costs three or four points
  for (const pid of Object.keys(load)) {
    const points = Math.round(clamp((load[pid] - 0.3) * 5.5, 0, MAX_TIRED));
    if (points > 0) out[pid] = points;
  }
  return out;
}
