/** Tables: points, goals and tie-breaks. */
import type { TableRules, TieBreak, Zone } from './types';

export interface PlayedMatch { home: string; away: string; score: readonly [number, number]; }

export type Outcome = 'V' | 'N' | 'D';

export interface TableRow {
  rank: number;
  team: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  diff: number;
  points: number;
  /** last five results, the latest at the end: victoire, nul, défaite */
  form: Outcome[];
  zone?: Zone;
}

export const WIN = 2, DRAW = 1;

export interface TableInput {
  teams: readonly string[];
  /** in the order in which they were played */
  matches: readonly PlayedMatch[];
  /** matches still to play: some criteria wait for them */
  left: readonly { home: string | null; away: string | null }[];
  rules: TableRules;
  /** drawing of lots, when everything else is level: the highest number wins */
  lot(team: string): number;
  zones?: readonly Zone[];
}

function emptyRow(team: string): TableRow {
  return { rank: 0, team, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, diff: 0, points: 0, form: [] };
}

/** totals of these teams, matches against other teams are left out */
function count(teams: readonly string[], matches: readonly PlayedMatch[]): Map<string, TableRow> {
  const rows = new Map(teams.map((t) => [t, emptyRow(t)]));
  for (const m of matches) {
    const h = rows.get(m.home), a = rows.get(m.away);
    if (!h || !a) continue;
    add(h, m.score[0], m.score[1]);
    add(a, m.score[1], m.score[0]);
  }
  return rows;
}

function add(r: TableRow, scored: number, conceded: number) {
  r.played++;
  r.goalsFor += scored;
  r.goalsAgainst += conceded;
  r.diff = r.goalsFor - r.goalsAgainst;
  if (scored > conceded) { r.won++; r.points += WIN; } else if (scored === conceded) { r.drawn++; r.points += DRAW; } else r.lost++;
  r.form.push(scored > conceded ? 'V' : scored === conceded ? 'N' : 'D');
  if (r.form.length > 5) r.form.shift();
}

/** table of a group, first place first */
export function rankTeams(input: TableInput): TableRow[] {
  const { teams, matches, left, rules, zones = [] } = input;
  const all = count(teams, matches);
  const over = left.length === 0;

  const value = (criterion: TieBreak, direct: Map<string, TableRow>, team: string): number => {
    switch (criterion) {
      case 'h2hPoints': return direct.get(team)!.points;
      case 'h2hDiff': return direct.get(team)!.diff;
      case 'h2hGoals': return direct.get(team)!.goalsFor;
      case 'diff': return all.get(team)!.diff;
      default: return all.get(team)!.goalsFor;
    }
  };

  /** order of teams with the same number of points: the first criterion that separates them cuts the list, then everything starts again inside each part */
  const separate = (level: readonly string[]): string[] => {
    if (level.length < 2) return [...level];
    const inside = (m: { home: string | null; away: string | null }) => level.includes(m.home ?? '') && level.includes(m.away ?? '');
    const headToHead = rules.h2h === 'group' ? over : !left.some(inside);
    const direct = count(level, matches);
    for (const criterion of rules.breaks) {
      if (!headToHead && criterion.startsWith('h2h')) continue;
      const parts = split(level, (t) => value(criterion, direct, t));
      if (parts.length > 1) return parts.flatMap(separate);
    }
    return level.slice().sort((a, b) => input.lot(b) - input.lot(a) || (a < b ? -1 : 1));
  };

  return split(teams, (t) => all.get(t)!.points).flatMap(separate).map((team, i) => {
    const row = all.get(team)!, zone = zones.find((z) => i + 1 >= z.from && i + 1 <= z.to);
    row.rank = i + 1;
    return zone ? { ...row, zone } : row;
  });
}

/** groups of equal value, highest first */
function split(teams: readonly string[], value: (team: string) => number): string[][] {
  const groups = new Map<number, string[]>();
  for (const t of teams) {
    const v = value(t);
    const list = groups.get(v);
    if (list) list.push(t); else groups.set(v, [t]);
  }
  return [...groups.entries()].sort((a, b) => b[0] - a[0]).map(([, list]) => list);
}
