import { describe, expect, it } from 'vitest';
import * as C from '../../src/modes/competition';
import type { Competition, Fixture, GroupStage } from '../../src/modes/competition';
import { MAX_TIRED } from '../../src/modes/competition/state';
import { quickSim } from '../../src/modes/quicksim';
import type { Database, MatchResult } from '../../src/shared/types';
import { sampleDatabase } from '../fixtures/sample';
import { EHFCL, HBL, STARLIGUE, WORLDS, fullDatabase, makeTeam } from './helpers';

const db = fullDatabase();
const NOBODY = { users: [] };
const group = (s: Competition, id: string) => (s.stages.flatMap((x) => (x.kind === 'groups' ? x.groups : [])).find((g) => g.id === id)!);
const matchesOf = (s: Competition, id: string) => s.fixtures.filter((f) => f.of === id);

/** what must be true at any moment */
function healthy(s: Competition, over: boolean) {
  s.fixtures.forEach((f, i) => expect(f.id).toBe(i));
  s.days.forEach((d, i) => {
    const today = s.fixtures.filter((f) => f.day === i), teams = today.flatMap((f) => [f.home, f.away]).filter((t) => t !== null);
    // one match per day and team
    expect(new Set(teams).size).toBe(teams.length);
    expect(today.length).toBeGreaterThan(0);
    expect(d.from <= d.to).toBe(true);
    expect(today.every((f) => f.date >= d.from && f.date <= d.to)).toBe(true);
    if (i) expect(d.from >= s.days[i - 1].from).toBe(true);
    if (i < s.day) expect(today.every((f) => f.result && !C.needsThrows(s, f))).toBe(true);
    if (i > s.day) expect(today.every((f) => !f.result)).toBe(true);
  });
  if (!over) return;
  expect(C.isOver(s)).toBe(true);
  expect(s.fixtures.every((f) => f.result && f.home && f.away && !f.slots)).toBe(true);
  for (const b of C.bracketView(s)) for (const r of b.rounds) for (const t of r.ties) expect(t.teams.filter((x) => x.won).length).toBe(1);
  expect(C.podium(s).length).toBeGreaterThanOrEqual(2);
}

/** a person plays all the matches of his team; the engine is replaced by the fast simulation */
function playThrough(base: Database, start: Competition, answer?: (r: MatchResult, f: Fixture) => MatchResult): { end: Competition; played: number; throws: number } {
  let s = C.simulateToNext(base, start), played = 0, throws = 0;
  for (let step = 0; step < 200; step++) {
    const next = C.nextMatch(s);
    if (!next) break;
    expect(next.wait).toBe(0);
    const config = C.competitionMatch(base, s, next);
    expect(config.mode).toBe(next.kind);
    expect(config.controllers.length).toBe(next.users.length);
    next.users.forEach((u, i) => expect(config.teams[config.controllers[i].side].team.id).toBe(s.users[u].team));
    let r = quickSim(...config.teams, { seed: config.seed, knockout: config.knockout });
    if (next.kind === 'shootout') { throws++; r = { ...r, score: [3 + (step % 2), 4 - (step % 2)] }; }
    const before = JSON.stringify(s);
    const after = C.recordResult(base, s, next.fixture.id, answer ? answer(r, next.fixture) : r);
    // the competition that was given never changes
    expect(JSON.stringify(s)).toBe(before);
    s = C.simulateToNext(base, after);
    played++;
  }
  return { end: s, played, throws };
}

describe('list of the competitions', () => {
  it('gives the four real ones with their formats', () => {
    expect(C.listCompetitions(db).map((c) => [c.league, c.format, c.name, c.season, c.kind])).toEqual([
      ['starligue', 'starligue', 'Daikin StarLigue', '2026-27', 'club'], ['hbl', 'league', 'Handball-Bundesliga', '2026-27', 'club'],
      ['ehfcl', 'ehfcl', 'Ligue des champions EHF', '2026-27', 'club'], ['wc2027', 'worlds', 'Championnat du monde', '2027', 'nation'],
    ]);
  });

  it('has a short sentence in correct French for each one', () => {
    for (const c of C.listCompetitions(db)) {
      expect(c.text).toMatch(/\.$/);
      expect(c.text).not.toMatch(/[^\u00a0][:;!?]/);
      expect(c.text).not.toMatch(/'/);
    }
  });

  it('refuses unknown teams and competitions', () => {
    expect(() => C.createCompetition(db, { league: 'nowhere', ...NOBODY })).toThrow();
    expect(() => C.createCompetition(db, { league: 'starligue', users: [{ name: 'Léa', team: 'kiel' }] })).toThrow();
  });
});

describe('calendars', { timeout: 60_000 }, () => {
  const starligue = C.createCompetition(db, { league: 'starligue', ...NOBODY, seed: 1 });
  const hbl = C.createCompetition(db, { league: 'hbl', ...NOBODY, seed: 1 });

  it('every pair twice, once in each hall, everybody plays each round', () => {
    for (const [s, teams, rounds] of [[starligue, STARLIGUE, 30], [hbl, HBL, 34]] as const) {
      const season = matchesOf(s, 'L');
      expect(season.length).toBe(teams.length * (teams.length - 1));
      expect(new Set(season.map((f) => `${f.home}>${f.away}`)).size).toBe(season.length);
      for (let r = 0; r < rounds; r++) expect(new Set(season.filter((f) => f.day === r).flatMap((f) => [f.home, f.away])).size).toBe(teams.length);
      healthy(s, false);
    }
  });

  it('starts with the real season', () => {
    expect(starligue.days[0]).toMatchObject({ name: 'Journée 1', short: 'J1', from: '2026-09-04' });
    expect(starligue.fixtures[0]).toMatchObject({ home: 'montpellier', away: 'chartres', date: '2026-09-04' });
    expect(starligue.days[14].from).toBe('2026-12-22');
    expect(starligue.days[29].to <= '2027-05-22').toBe(true);
    expect(starligue.days[30]).toMatchObject({ name: 'Demi-finales aller', from: '2027-05-26' });
    expect(starligue.days[33].from).toBe('2027-06-05');
    expect(hbl.fixtures[0]).toMatchObject({ home: 'fuchse-berlin', away: 'melsungen', date: '2026-08-27' });
    expect(hbl.days.length).toBe(34);
  });

  it('prefers the fixtures of the database', () => {
    const round = (r: number, home: string, away: string) => ({ date: `2026-10-0${r}`, home, away });
    const small = sampleDatabase(3);
    small.leagues[0].matches = [
      round(1, 'costa', 'azur'), round(1, 'rhone', 'nordvik'), round(3, 'azur', 'rhone'), round(3, 'nordvik', 'costa'), round(5, 'nordvik', 'azur'), round(5, 'costa', 'rhone'),
    ];
    const s = C.createCompetition(small, { league: 'starligue', ...NOBODY, seed: 1 });
    expect(matchesOf(s, 'L').slice(0, 6).map((f) => [f.date, f.home, f.away])).toEqual([
      ['2026-10-01', 'costa', 'azur'], ['2026-10-01', 'rhone', 'nordvik'], ['2026-10-03', 'azur', 'rhone'], ['2026-10-03', 'nordvik', 'costa'],
      ['2026-10-05', 'nordvik', 'azur'], ['2026-10-05', 'costa', 'rhone'],
    ]);
    // the return matches were missing
    expect(matchesOf(s, 'L').length).toBe(12);
    healthy(s, false);
  });

  it('draws another calendar for the next seasons', () => {
    const next = C.nextEdition(db, C.simulateAll(db, hbl));
    expect(next).toMatchObject({ season: '2027-28', edition: 2, day: 0 });
    expect(next.days[0].from >= '2027-08-20').toBe(true);
    expect(matchesOf(next, 'L').map((f) => `${f.home}${f.away}`)).not.toEqual(matchesOf(hbl, 'L').map((f) => `${f.home}${f.away}`));
    expect(next.history).toHaveLength(1);
    expect(next.history[0].champion).toBe(C.podium(C.simulateAll(db, hbl))[0]);
    healthy(next, false);
  });
});

describe('formats', { timeout: 60_000 }, () => {
  it('French championship: play-offs for the title and for Europe', () => {
    const s = C.simulateAll(db, C.createCompetition(db, { league: 'starligue', ...NOBODY, seed: 5 }));
    healthy(s, true);
    const rank = C.tableOf(s, 'L').map((r) => r.team);
    const tie = (id: string) => C.findTie(s, id)!;
    expect(tie('SF1').teams).toEqual([rank[0], rank[3]]);
    expect(tie('SF2').teams).toEqual([rank[1], rank[2]]);
    expect(tie('ESF1').teams).toEqual([rank[4], rank[7]]);
    expect(tie('ESF2').teams).toEqual([rank[5], rank[6]]);
    // the better placed team receives the second leg
    const [first, second] = matchesOf(s, 'SF1');
    expect([first.leg, first.home, second.leg, second.home]).toEqual([1, rank[3], 2, rank[0]]);
    const final = matchesOf(s, 'FIN');
    expect(final).toHaveLength(1);
    expect(final[0]).toMatchObject({ neutral: true, venue: 'Accor Arena, Paris', date: '2027-06-05', home: tie('FIN').teams[0] });
    expect(rank.indexOf(tie('FIN').teams[0]!)).toBeLessThan(rank.indexOf(tie('FIN').teams[1]!));
    expect(C.bracketView(s).map((b) => b.name)).toEqual(['Titre', 'Europe']);
    expect(C.outcomeOf(s, C.podium(s)[0])).toEqual({ state: 'champion', text: 'Champion de France' });
    expect(C.outcomeOf(s, rank[15])).toEqual({ state: 'out', text: '16e du championnat' });
  });

  it('Champions League: six groups, main round with carried results, quarter-finals, final four', () => {
    const s = C.simulateAll(db, C.createCompetition(db, { league: 'ehfcl', ...NOBODY, seed: 9 }));
    healthy(s, true);
    expect(s.fixtures.length).toBe(72 + 48 + 8 + 4);
    for (const [id, teams] of Object.entries(EHFCL)) {
      expect(new Set(group(s, id).teams)).toEqual(new Set(teams));
      expect(matchesOf(s, id).length).toBe(12);
    }
    expect(matchesOf(s, 'C').find((f) => f.home === 'psg' && f.away === 'aalborg')).toBeDefined();
    for (const [id, from] of [['I', 'ABC'], ['II', 'DEF']] as const) {
      const wanted = [...from].flatMap((g) => C.tableOf(s, g).slice(0, 2).map((r) => r.team));
      expect(group(s, id).teams).toEqual(wanted);
      const rows = C.tableOf(s, id);
      // eight matches of the main round and the two against the team of the same group
      expect(rows.map((r) => r.played)).toEqual([10, 10, 10, 10, 10, 10]);
      for (const team of wanted) {
        const mine = matchesOf(s, id).filter((f) => f.home === team || f.away === team);
        expect(mine.length).toBe(8);
        expect(mine.filter((f) => f.home === team).length).toBe(4);
      }
    }
    const [first, second] = ['I', 'II'].map((id) => C.tableOf(s, id).map((r) => r.team));
    expect(C.findTie(s, 'QF1')!.teams).toEqual([first[0], second[3]]);
    expect(C.findTie(s, 'QF4')!.teams).toEqual([second[1], first[2]]);
    const four = ['SF1', 'SF2'].flatMap((id) => C.findTie(s, id)!.teams), winners = [1, 2, 3, 4].map((i) => C.findTie(s, `QF${i}`)!.winner);
    expect(new Set(four)).toEqual(new Set(winners));
    expect(s.fixtures.slice(-4).every((f) => f.venue === 'Lanxess Arena, Cologne' && f.neutral)).toBe(true);
    // the draw of the semi-finals changes with the seed
    const draws = [1, 2, 3, 4, 5, 6].map((seed) => {
      const e = C.simulateAll(db, C.createCompetition(db, { league: 'ehfcl', ...NOBODY, seed }));
      return [1, 2, 3, 4].findIndex((i) => C.findTie(e, `QF${i}`)!.winner === C.findTie(e, 'SF1')!.teams[0]);
    });
    expect(new Set(draws).size).toBeGreaterThan(1);
  });

  it('World Championship: eight groups, main round with carried results, knock-out matches', () => {
    const s = C.simulateAll(db, C.createCompetition(db, { league: 'wc2027', ...NOBODY, seed: 2 }));
    healthy(s, true);
    expect(s.fixtures.length).toBe(48 + 36 + 8);
    for (const [id, teams] of Object.entries(WORLDS)) expect(new Set(group(s, id).teams)).toEqual(new Set(teams));
    for (const [id, x, y] of [['I', 'A', 'B'], ['II', 'C', 'D'], ['III', 'E', 'F'], ['IV', 'G', 'H']]) {
      expect(group(s, id).teams).toEqual([x, y].flatMap((g) => C.tableOf(s, g).slice(0, 3).map((r) => r.team)));
      expect(C.tableOf(s, id).map((r) => r.played)).toEqual([5, 5, 5, 5, 5, 5]);
    }
    const at = (id: string, rank: number) => C.tableOf(s, id)[rank - 1].team;
    expect(C.findTie(s, 'QF1')!.teams).toEqual([at('I', 1), at('III', 2)]);
    expect(C.findTie(s, 'QF4')!.teams).toEqual([at('IV', 1), at('II', 2)]);
    expect(C.findTie(s, 'SF1')!.teams).toEqual([C.findTie(s, 'QF1')!.winner, C.findTie(s, 'QF3')!.winner]);
    expect([s.days[0].from, s.days[s.days.length - 1].to]).toEqual(['2027-01-13', '2027-01-31']);
    // official places and dates
    const opening = matchesOf(s, 'A')[1];
    expect(opening).toMatchObject({ home: 'ger', away: 'tun', date: '2027-01-13', venue: 'SAP Garden, Munich' });
    expect(matchesOf(s, 'D').find((f) => f.home === 'fra' && f.away === 'bra')).toMatchObject({ date: '2027-01-16', venue: 'Porsche-Arena, Stuttgart' });
    // two days between two matches of a team in the groups
    const days = C.fixturesOf(s, 'fra').slice(0, 3).map((f) => f.date);
    expect(days).toEqual(['2027-01-14', '2027-01-16', '2027-01-18']);
  });

  it('Germany plays at home in Germany, the others on neutral ground', () => {
    const s = C.simulateAll(db, C.createCompetition(db, { league: 'wc2027', ...NOBODY, seed: 3 }));
    for (const f of s.fixtures) {
      if (f.home === 'ger' || f.away === 'ger') expect([f.home, f.neutral]).toEqual(['ger', undefined]);
      else expect(f.neutral).toBe(true);
    }
    const next = C.nextEdition(db, s);
    expect(next.season).toBe('2029');
    expect(next.fixtures.every((f) => f.neutral && !f.venue)).toBe(true);
  });

  it('new groups are drawn with teams of every level', () => {
    const next = C.nextEdition(db, C.createCompetition(db, { league: 'ehfcl', ...NOBODY, seed: 4 }));
    const groups = (next.stages[0] as GroupStage).groups, level = (id: string | null) => db.teams.find((t) => t.id === id)!;
    expect(new Set(groups.flatMap((g) => g.teams)).size).toBe(24);
    for (const g of groups) expect(new Set(g.teams.map((id) => level(id).country)).size).toBe(4);
    const best = db.leagues.find((l) => l.id === 'ehfcl')!.teams.map(level).sort((a, b) => b.ratings.ovr - a.ratings.ovr).slice(0, 5).map((t) => t.id);
    expect(new Set(best.map((id) => groups.findIndex((g) => g.teams.includes(id)))).size).toBe(5);
  });
});

describe('nothing ever blocks', { timeout: 120_000 }, () => {
  it('complete competitions for many seeds', () => {
    for (const [league, seeds] of [['wc2027', 25], ['ehfcl', 15], ['starligue', 6], ['hbl', 2]] as const) {
      for (let seed = 1; seed <= seeds; seed++) healthy(C.simulateAll(db, C.createCompetition(db, { league, ...NOBODY, seed })), true);
    }
  });

  it('leagues of any size, with or without play-offs', () => {
    const players: Database['players'] = {};
    for (let n = 2; n <= 13; n++) {
      const teams = Array.from({ length: n }, (_, i) => makeTeam(`t${i}`, 80 - i, players, 'club', 'FRA'));
      const base: Database = { version: 1, season: '2026-27', teams, players, leagues: ['starligue', 'other'].map((id) => ({ id, name: 'Test', format: 'league', teams: teams.map((t) => t.id) })) };
      for (const league of ['starligue', 'other']) healthy(C.simulateAll(base, C.createCompetition(base, { league, ...NOBODY, seed: n })), true);
    }
  });

  it('groups that are missing or incomplete are drawn', () => {
    const base = { ...db, leagues: db.leagues.map((l) => (l.groups ? { ...l, groups: { A: l.teams.slice(0, 3) } } : l)) };
    for (const league of ['ehfcl', 'wc2027']) healthy(C.simulateAll(base, C.createCompetition(base, { league, ...NOBODY, seed: 8 })), true);
    // a tournament with another number of teams becomes a simple championship
    const short = { ...db, leagues: db.leagues.map((l) => (l.id === 'wc2027' ? { ...l, teams: l.teams.slice(0, 10) } : l)) };
    const s = C.createCompetition(short, { league: 'wc2027', ...NOBODY, seed: 8 });
    expect(s.format).toBe('league');
    healthy(C.simulateAll(short, s), true);
  });

  it('with a person who plays every match, in every competition', () => {
    for (const [league, team] of [['starligue', 'psg'], ['starligue', 'caen'], ['ehfcl', 'barca'], ['ehfcl', 'partizan'], ['wc2027', 'fra'], ['wc2027', 'ger'], ['wc2027', 'uru']] as const) {
      for (let seed = 1; seed <= 3; seed++) {
        const { end, played } = playThrough(db, C.createCompetition(db, { league, users: [{ name: 'Léa', team }], seed }));
        healthy(end, true);
        const mine = C.fixturesOf(end, team);
        expect(mine.every((f) => f.result!.played)).toBe(true);
        expect(played).toBeGreaterThanOrEqual(mine.length);
        expect(C.nextMatch(end)).toBeNull();
      }
    }
  });

  it('with several people, sometimes one against the other', () => {
    const { end } = playThrough(db, C.createCompetition(db, { league: 'starligue', users: [{ name: 'Léa', team: 'psg' }, { name: 'Tom', team: 'nantes' }], seed: 6 }));
    healthy(end, true);
    expect(end.fixtures.filter((f) => f.result!.played).length).toBeGreaterThanOrEqual(58);
  });

  it('when every match of the user ends level and nobody wins the throws', () => {
    const level = (r: MatchResult): MatchResult => ({ ...r, score: [25, 25], winner: -1, shootout: undefined });
    for (const league of ['starligue', 'ehfcl', 'wc2027'] as const) {
      const team = { starligue: 'psg', ehfcl: 'barca', wc2027: 'den' }[league];
      const { end } = playThrough(db, C.createCompetition(db, { league, users: [{ name: 'Léa', team }], seed: 2 }), level);
      healthy(end, true);
      expect(C.fixturesOf(end, team).every((f) => f.result!.score[0] === 25)).toBe(true);
    }
  });
});

describe('matches of the users', { timeout: 60_000 }, () => {
  const start = C.createCompetition(db, { league: 'ehfcl', users: [{ name: 'Léa', team: 'psg' }], seed: 3, options: { halfSeconds: 480, difficulty: 3 } });

  it('are described for the engine and for the presentation', () => {
    const next = C.nextMatch(start)!, config = C.competitionMatch(db, start, next);
    expect(next).toMatchObject({ kind: 'match', users: [0], wait: 0 });
    expect(config).toMatchObject({ mode: 'match', halfSeconds: 480, difficulty: 3, knockout: false });
    expect(config.info).toEqual({ competition: 'Ligue des champions EHF', round: 'Groupe C, journée 1', date: '2026-09-09', venue: 'Salle de aalborg, aalborg' });
    expect(config.teams.map((t) => t.team.id)).toEqual(['aalborg', 'psg']);
    expect(config.controllers).toEqual([expect.objectContaining({ name: 'Léa', side: 1, id: 0 })]);
    expect(C.competitionMatch(db, start, next).seed).toBe(config.seed);
    const two = C.competitionMatch(db, start, next, { players: [{ side: 1, name: 'Léa' }, { side: 1, name: 'Tom' }], seed: 77 });
    expect(two.controllers.map((c) => c.name)).toEqual(['Léa', 'Tom']);
    expect(two.seed).toBe(77);
  });

  it('close the day: the other matches are simulated, not before', () => {
    const two = C.createCompetition(db, { league: 'starligue', users: [{ name: 'Léa', team: 'psg' }, { name: 'Tom', team: 'nimes' }], seed: 3 });
    const first = C.nextMatch(two)!, config = C.competitionMatch(db, two, first);
    const s = C.recordResult(db, two, first.fixture.id, quickSim(...config.teams, { seed: 1 }));
    expect(s.day).toBe(0);
    expect(s.fixtures.filter((f) => f.result).length).toBe(1);
    const second = C.nextMatch(s)!;
    expect(second.fixture.day).toBe(0);
    expect(second.fixture.id).not.toBe(first.fixture.id);
    const t = C.simulateMatch(db, s, second.fixture.id);
    expect(t.day).toBe(1);
    expect(C.fixturesOfDay(t, 0).every((f) => f.result)).toBe(true);
    // the same result a second time changes nothing
    expect(C.recordResult(db, t, first.fixture.id, quickSim(...config.teams, { seed: 2 }))).toBe(t);
  });

  it('keep the complete sheet of the match', () => {
    const next = C.nextMatch(start)!, config = C.competitionMatch(db, start, next), r = quickSim(...config.teams, { seed: 5 });
    const s = C.recordResult(db, start, next.fixture.id, r), f = s.fixtures[next.fixture.id];
    expect(f.result).toMatchObject({ score: r.score, half: r.halfScore, played: true, mvp: r.mvp });
    const kept = C.sheetsOf(s, f).flat(), real = Object.values(r.stats.players).filter((p) => p.time > 0);
    expect(kept.length).toBe(real.length);
    for (const p of real) {
      const k = kept.find((x) => x.pid === p.pid)!;
      const { time, note, ...exact } = p;
      expect(k).toMatchObject(exact);
      expect(Math.abs(k.note - note)).toBeLessThanOrEqual(0.101);
      expect(Math.abs(k.time - time)).toBeLessThanOrEqual(time < 60 ? 120 : 60);
    }
  });

  it('second legs know the score of the first one, and a level tie goes to the throws', () => {
    let s = C.createCompetition(db, { league: 'starligue', users: [{ name: 'Léa', team: 'psg' }], seed: 5 });
    s = C.simulateAll(db, s, 30);
    // the user is put into the semi-final whatever his season was
    const semi = s.fixtures.find((f) => f.of === 'SF1' && f.leg === 1)!;
    s = { ...s, users: [{ name: 'Léa', team: semi.home! }] };
    const score = (h: number, a: number) => ({ ...quickSim(...C.fixtureTeams(db, s, semi), { seed: 1 }), score: [h, a] as [number, number] });
    s = C.recordResult(db, s, semi.id, score(31, 27));
    const back = C.nextMatch(s)!, config = C.competitionMatch(db, s, back);
    expect(back.fixture).toMatchObject({ leg: 2, home: semi.away, away: semi.home });
    expect(config.info).toMatchObject({ round: 'Demi-finale 1, match retour', firstLeg: [27, 31] });
    expect(config.knockout).toBe(false);
    s = C.recordResult(db, s, back.fixture.id, score(30, 26));
    const throws = C.nextMatch(s)!;
    expect(throws).toMatchObject({ kind: 'shootout', fixture: { id: back.fixture.id } });
    expect(C.competitionMatch(db, s, throws)).toMatchObject({ mode: 'shootout', knockout: true });
    s = C.recordResult(db, s, throws.fixture.id, score(4, 5));
    expect(C.findTie(s, 'SF1')!.winner).toBe(semi.home);
    expect(C.bracketView(s)[0].rounds[0].ties[0].teams.find((t) => t.won)).toMatchObject({ team: semi.home, total: 57, throws: 5 });
    expect(C.nextMatch(s)!.fixture.of).toBe('FIN');
  });

  it('use the line-up chosen by the user', () => {
    const roster = db.teams.find((t) => t.id === 'psg')!.roster.map((r) => r.p);
    const s = C.setLineup(start, 'psg', { lineup: { GK: roster[7] }, captain: roster[6], tactics: { defence: '4-2' } });
    const team = C.competitionMatch(db, s, C.nextMatch(s)!).teams[1];
    expect([team.lineup.GK, team.captain, team.tactics.defence]).toEqual([roster[7], roster[6], '4-2']);
    expect(C.competitionMatch(db, C.setLineup(s, 'psg', null), C.nextMatch(s)!).teams[1].lineup.GK).not.toBe(roster[7]);
  });

  it('a forfeit is lost 10-0', () => {
    const next = C.nextMatch(start)!, s = C.forfeit(db, start, next.fixture.id, 'psg');
    expect(s.fixtures[next.fixture.id].result!.score).toEqual([10, 0]);
    expect(s.day).toBe(1);
  });
});

describe('suspended and tired players', { timeout: 60_000 }, () => {
  const start = C.createCompetition(db, { league: 'wc2027', users: [{ name: 'Léa', team: 'fra' }], seed: 3 });
  const play = (s: Competition, change: (r: MatchResult) => void) => {
    const next = C.nextMatch(s)!, r = quickSim(...C.competitionMatch(db, s, next).teams, { seed: 11 });
    for (const p of Object.values(r.stats.players)) { p.red = 0; p.twoMin = 0; }
    change(r);
    return C.recordResult(db, s, next.fixture.id, r);
  };
  const starter = 'fra-3';

  it('a direct red card costs the next match, three suspensions do not', () => {
    const direct = play(start, (r) => { r.stats.players[starter].red = 1; });
    const squad = (s: Competition) => C.competitionMatch(db, s, C.nextMatch(s)!).teams.find((t) => t.team.id === 'fra')!.squad.map((p) => p.pid);
    expect(C.conditionOf(direct, 'fra', C.nextMatch(direct)!.fixture).out).toEqual([starter]);
    expect(squad(direct)).not.toContain(starter);
    // one match only
    expect(squad(play(direct, () => undefined))).toContain(starter);
    expect(squad(play(start, (r) => { Object.assign(r.stats.players[starter], { red: 1, twoMin: 3 }); }))).toContain(starter);
    expect(squad(C.setOptions(direct, { suspensions: false }))).toContain(starter);
  });

  it('matches every other day are tiring, one per week is not', () => {
    let s = start;
    for (let i = 0; i < 4; i++) s = play(s, () => undefined);
    const f = C.nextMatch(s)!.fixture, { tired } = C.conditionOf(s, 'fra', f);
    expect(Object.keys(tired).length).toBeGreaterThan(3);
    expect(Math.max(...Object.values(tired))).toBeLessThanOrEqual(MAX_TIRED);
    expect(C.conditionOf(C.setOptions(s, { fatigue: false }), 'fra', f).tired).toEqual({});
    const league = C.simulateAll(db, C.createCompetition(db, { league: 'hbl', ...NOBODY, seed: 1 }), 6), next = C.fixturesOfDay(league, 6)[0];
    expect(Object.values(C.conditionOf(league, next.home!, next).tired).every((v) => v <= 1)).toBe(true);
  });
});

describe('what the screens show', { timeout: 60_000 }, () => {
  const s = C.simulateAll(db, C.createCompetition(db, { league: 'starligue', users: [{ name: 'Léa', team: 'psg' }], seed: 12 }));
  const totals = C.playerTotals(s);

  it('rankings agree with the results', () => {
    const goals = s.fixtures.reduce((sum, f) => sum + f.result!.score[0] + f.result!.score[1], 0);
    expect(totals.reduce((sum, p) => sum + p.goals, 0)).toBe(goals);
    const top = C.topScorers(s, 10);
    expect(top.length).toBe(10);
    expect(top.every((p, i) => i === 0 || p.goals <= top[i - 1].goals)).toBe(true);
    // the best scorers of a real season: between six and ten goals per match
    expect(top[0].goals / top[0].matches).toBeGreaterThan(6);
    expect(top[0].goals / top[0].matches).toBeLessThan(10.5);
    const keepers = C.topKeepers(s, 5);
    expect(keepers.every((p) => db.players[p.pid].pos === 'GK' && p.faced > 200)).toBe(true);
    expect(C.saveRate(keepers[0])).toBeGreaterThan(0.29);
    expect(C.saveRate(keepers[0])).toBeLessThan(0.42);
    expect(C.ranking(s, 'goals', 5, { team: 'psg' }).every((p) => p.team === 'psg')).toBe(true);
    expect(C.ranking(s, 'goals', 5, { stage: 'finales' })[0].matches).toBeLessThanOrEqual(4);
    for (const { key } of C.RANKINGS) expect(C.ranking(s, key, 3).length).toBe(3);
  });

  it('best team: seven positions, for a round and for the season', () => {
    for (const day of [0, 12, undefined]) {
      const seven = C.bestTeam(db, s, day);
      expect(seven.map((p) => p.pos)).toEqual(['GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV']);
      expect(seven.every((p) => db.players[p.pid].pos === p.pos && s.rosters[p.team].includes(p.pid))).toBe(true);
      expect(Math.min(...seven.map((p) => p.note))).toBeGreaterThan(6);
    }
  });

  it('trophies and history', () => {
    const list = C.trophies(db, s);
    expect(list.map((t) => t.kind)).toEqual(['champion', 'second', 'scorer', 'keeper', 'player']);
    expect(list[0]).toMatchObject({ name: 'Champion de France', team: C.podium(s)[0] });
    expect(C.trophies(db, s, list[0].team).every((t) => t.team === list[0].team)).toBe(true);
    expect(C.trophies(db, C.createCompetition(db, { league: 'hbl', ...NOBODY }))).toEqual([]);
    const next = C.nextEdition(db, s, [{ name: 'Léa', team: 'nantes' }]);
    expect(next.users).toEqual([{ name: 'Léa', team: 'nantes' }]);
    expect(next.history[0]).toMatchObject({ season: '2026-27', users: [{ name: 'Léa', team: 'psg' }] });
    expect(next.history[0].users[0].outcome).toBe(C.outcomeOf(s, 'psg').text);
  });

  it('awards every trophy, also with short scores', () => {
    for (const league of ['ehfcl', 'wc2027']) {
      const cup = C.simulateAll(db, C.createCompetition(db, { league, ...NOBODY, seed: 5, options: { shortScores: true, halfSeconds: 300 } })), list = C.trophies(db, cup);
      expect(list.map((t) => t.kind)).toEqual(['champion', 'second', 'third', 'scorer', 'keeper', 'player']);
      const keeper = list.find((t) => t.kind === 'keeper')!, matches = C.playerTotals(cup).find((p) => p.pid === keeper.pid)!.matches;
      expect(matches).toBeGreaterThanOrEqual(5);
      // the other results look like the short matches of the users
      expect(Math.max(...cup.fixtures.flatMap((f) => f.result!.score))).toBeLessThan(20);
    }
  });

  it('names of the rounds and of the places still unknown', () => {
    const cup = C.createCompetition(db, { league: 'wc2027', ...NOBODY, seed: 1 });
    const label = (of: string, n = 0) => { const f = matchesOf(cup, of)[n]; return C.roundName(cup, f); };
    expect(label('A')).toBe('Groupe A, journée 1');
    expect(label('II', 3)).toBe('Groupe II, journée 2');
    expect(label('QF2')).toBe('Quart de finale 2');
    expect(label('FIN')).toBe('Finale');
    expect(C.roundName(s, s.fixtures[0])).toBe('Journée 1');
    const bracket = C.bracketView(cup)[0];
    expect(bracket.rounds.map((r) => r.name)).toEqual(['Quarts de finale', 'Demi-finales', 'Finale']);
    expect(bracket.rounds[0].ties[0].teams.map((t) => t.label)).toEqual(['1er du groupe I', '2e du groupe III']);
    expect(bracket.rounds[1].ties[0].teams[0].label).toBe('Vainqueur quart de finale 1');
    expect(bracket.rounds[2].ties[0].teams[1].label).toBe('Perdant demi-finale 2');
    expect(C.groupsView(cup, 'principal')[0].waiting).toEqual(['1er du groupe A', '2e du groupe A', '3e du groupe A', '1er du groupe B', '2e du groupe B', '3e du groupe B']);
    const clubs = C.createCompetition(db, { league: 'ehfcl', ...NOBODY, seed: 1 });
    expect(C.bracketView(clubs)[0].rounds[1].ties[0].teams[0].label).toBe('Tirage au sort');
  });

  it('where the team of the user stands', () => {
    let cup = C.createCompetition(db, { league: 'wc2027', users: [{ name: 'Léa', team: 'fra' }], seed: 1 });
    const seen = new Set<string>();
    while (!C.isOver(cup)) {
      const o = C.outcomeOf(cup, 'fra');
      seen.add(o.text);
      expect(o.text.length).toBeGreaterThan(3);
      if (o.state === 'out') expect(C.nextMatch(cup)).toBeNull();
      cup = C.simulateDay(db, cup);
    }
    expect(seen.size).toBeGreaterThan(3);
    for (const t of Object.keys(cup.rosters)) expect(['out', 'champion']).toContain(C.outcomeOf(cup, t).state);
  });

  it('a whole season stays small', () => {
    const hbl = C.simulateAll(db, C.createCompetition(db, { league: 'hbl', ...NOBODY, seed: 1 }));
    expect(JSON.stringify(hbl).length).toBeLessThan(200_000);
    expect(JSON.stringify(s).length).toBeLessThan(170_000);
  });
});
