import { describe, expect, it } from 'vitest';
import { rankTeams } from '../../src/modes/competition/table';
import type { PlayedMatch } from '../../src/modes/competition/table';
import type { TableRules } from '../../src/modes/competition/types';
import { hash } from '../../src/shared/rng';

const LNH: TableRules = { breaks: ['h2hPoints', 'h2hDiff', 'diff', 'goals'], h2h: 'direct' };
const HBL: TableRules = { breaks: ['diff', 'goals', 'h2hPoints', 'h2hDiff'], h2h: 'direct' };
const EHF: TableRules = { breaks: ['h2hPoints', 'h2hDiff', 'h2hGoals', 'diff', 'goals'], h2h: 'group' };

/** 'A-B 30:28' */
const played = (text: string): PlayedMatch[] => text.trim().split(/\s*,\s*/).map((m) => {
  const [, home, away, h, a] = /^(\w)-(\w) (\d+):(\d+)$/.exec(m)!;
  return { home, away, score: [Number(h), Number(a)] };
});
const order = (teams: string, matches: PlayedMatch[], rules: TableRules, left: { home: string; away: string }[] = [], lot = (t: string) => -t.charCodeAt(0)) =>
  rankTeams({ teams: [...teams], matches, left, rules, lot }).map((r) => r.team).join('');

describe('table', () => {
  it('counts two points for a win, one for a draw, and the last five results', () => {
    const rows = rankTeams({
      teams: ['A', 'B', 'C'], matches: played('A-B 30:28, B-C 25:25, C-A 20:31, B-A 27:26, C-B 22:30, A-C 35:20'), left: [], rules: LNH, lot: () => 0,
      zones: [{ from: 1, to: 1, name: 'Champion', tone: 'title' }],
    });
    expect(rows[0]).toMatchObject({ rank: 1, team: 'A', played: 4, won: 3, drawn: 0, lost: 1, goalsFor: 122, goalsAgainst: 95, diff: 27, points: 6, form: ['V', 'V', 'D', 'V'] });
    expect(rows[0].zone?.name).toBe('Champion');
    expect(rows[1]).toMatchObject({ team: 'B', points: 5, form: ['D', 'N', 'V', 'V'] });
    expect(rows[1].zone).toBeUndefined();
    expect(rows[2]).toMatchObject({ team: 'C', points: 1, drawn: 1, lost: 3 });
    expect(rows.reduce((s, r) => s + r.points, 0)).toBe(12);
    expect(rows.reduce((s, r) => s + r.diff, 0)).toBe(0);
  });

  it('keeps the last five results only', () => {
    const rows = rankTeams({ teams: ['A', 'B'], matches: Array.from({ length: 7 }, (_, i) => ({ home: 'A', away: 'B', score: [30, i === 6 ? 31 : 20] as const })), left: [], rules: LNH, lot: () => 0 });
    expect(rows[0].form).toEqual(['V', 'V', 'V', 'V', 'D']);
  });
});

describe('teams with the same points', () => {
  // A and B: one win each; A has the better direct difference (+2), B the better general one
  const two = played('A-B 30:25, B-A 28:25, A-C 21:20, C-A 20:21, B-C 40:20, C-B 20:40');

  it('France: the direct matches come first', () => {
    expect(order('ABC', two, LNH)).toBe('ABC');
  });

  it('Germany: the general difference comes first', () => {
    expect(order('ABC', two, HBL)).toBe('BAC');
  });

  it('direct matches wait for the return leg, or for the end of the group in Europe', () => {
    const first = played('A-B 30:25, A-C 20:21, B-C 40:20');
    const left = [{ home: 'B', away: 'A' }];
    // A and B have two points, one direct match still to play: general difference (+4 against +15)
    expect(order('ABC', first, LNH, left)).toBe('BAC');
    // the return leg has been played, another match is left in the group
    const both = played('A-B 30:25, B-A 26:25, A-C 21:20, B-C 40:20');
    expect(order('ABC', both, LNH, [{ home: 'C', away: 'A' }])).toBe('ABC');
    expect(order('ABC', both, EHF, [{ home: 'C', away: 'A' }])).toBe('BAC');
    expect(order('ABC', both, EHF)).toBe('ABC');
  });

  it('three teams: the ones still level are compared again between themselves only', () => {
    // A beats B, B beats C, C beats A: level on points; differences A +4, B +4, C -8. A before B thanks to their own match
    const circle = played('A-B 26:25, B-C 30:25, C-A 24:27, A-D 20:20, B-D 20:20, C-D 20:20');
    const three = circle.filter((m) => m.home !== 'C' || m.away !== 'A').concat(played('C-A 28:25'));
    const table = rankTeams({ teams: ['C', 'B', 'A', 'D'], matches: three, left: [], rules: EHF, lot: () => 0 });
    expect(table.map((r) => r.points)).toEqual([3, 3, 3, 3]);
    // all four are level: between them B +4, D 0, C -2, A -2; then A and C alone: C won their match
    expect(table.map((r) => r.team).join('')).toBe('BDCA');
  });

  it('goals decide when the differences are the same', () => {
    const matches = played('A-B 25:25, B-A 25:25, A-C 30:20, C-A 20:30, B-C 32:22, C-B 22:32');
    expect(order('ABC', matches, LNH)).toBe('BAC');
  });

  it('the draw of lots decides in the end, always the same one', () => {
    const matches = played('A-B 25:25, B-A 25:25');
    expect(order('AB', matches, LNH, [], (t) => (t === 'B' ? 2 : 1))).toBe('BA');
    expect(order('AB', matches, LNH, [], (t) => (t === 'B' ? 1 : 2))).toBe('AB');
    const lot = (t: string) => hash(`lot 5 ${t}`);
    expect(order('BA', matches, LNH, [], lot)).toBe(order('AB', matches, LNH, [], lot));
  });

  it('does not depend on the order of the teams or of the matches', () => {
    const teams = 'ABCDEF', matches: PlayedMatch[] = [];
    for (const h of teams) for (const a of teams) if (h !== a) matches.push({ home: h, away: a, score: [20 + (hash(h + a) % 4), 20 + (hash(a + h) % 4)] });
    for (const rules of [LNH, HBL, EHF]) expect(order('FEDCBA', matches.slice().reverse(), rules)).toBe(order(teams, matches, rules));
  });

  it('ranks teams that have not played', () => {
    const rows = rankTeams({ teams: ['A', 'B', 'C'], matches: [], left: [{ home: 'A', away: 'B' }], rules: EHF, lot: (t) => t.charCodeAt(0) });
    expect(rows.map((r) => [r.rank, r.points, r.played])).toEqual([[1, 0, 0], [2, 0, 0], [3, 0, 0]]);
  });
});
