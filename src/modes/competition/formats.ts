/**
 * The real formats of the season 2026-27, checked in December 2026 (LNH, HBL, EHF, IHF).
 *
 * Each function writes the whole competition in advance: stages, match days and fixtures. The places that depend on results are slots:
 *   'A1' = first of group A, 'L4' = fourth of the league, 'W:QF1' / 'L:SF1' = winner / loser of a tie, 'D1' = first ball of the draw.
 */
import { Rng, hash } from '../../shared/rng';
import type { Database, LeagueData } from '../../shared/types';
import { addDays, dealt, doubleRoundRobin, realRounds, returnRounds, roundDates, seasonDates } from './calendar';
import type { Pairing, RealMatch } from './calendar';
import { officialMatches } from './calendars';
import type { Day, Fixture, FormatId, Group, Stage, TableRules, Tie, Zone } from './types';

export interface Plan { stages: Stage[]; days: Day[]; fixtures: Fixture[]; host?: string; }

export interface PlanInput {
  db: Database;
  league: LeagueData;
  teams: string[];
  seed: number;
  /** 1 = the real season, with its real groups and its real calendar; then new ones */
  edition: number;
}

/* ---------------- which format for which league ---------------- */

/** format of a league of the database; the ones that are not complete are played as a simple championship */
export function formatOf(league: LeagueData): FormatId {
  const n = league.teams.length;
  if (league.id === 'starligue' && n >= 4) return 'starligue';
  if (league.format === 'groups' && n === 24) return 'ehfcl';
  if (league.format === 'groups' && n === 32) return 'worlds';
  return 'league';
}

export function planOf(format: FormatId, input: PlanInput): Plan {
  switch (format) {
    case 'starligue': return starligue(input);
    case 'ehfcl': return championsLeague(input);
    case 'worlds': return worldChampionship(input);
    default: return championship(input, leagueZones(input), HBL_RULES).plan;
  }
}

/** one or two sentences for the menu */
export function formatText(format: FormatId, teams: number): string {
  switch (format) {
    case 'starligue':
      return `Matchs aller et retour, puis play-offs\u00a0: les quatre premiers jouent le titre, avec une finale à Paris${teams >= 8 ? '. Les quatre suivants jouent une place européenne' : ''}.`;
    case 'ehfcl': return 'Six groupes de quatre, un tour principal, des quarts de finale aller-retour, puis le final four à Cologne.';
    case 'worlds': return 'Trente-deux nations en Allemagne\u00a0: huit groupes, un tour principal, puis des matchs à élimination directe.';
    default: return 'Matchs aller et retour entre toutes les équipes. Le premier du classement est champion.';
  }
}

/* ---------------- tables ---------------- */

/** LNH, article 2122: results between the teams concerned, then the whole season */
const LNH_RULES: TableRules = { breaks: ['h2hPoints', 'h2hDiff', 'diff', 'goals'], h2h: 'direct' };
/** HBL: goal difference of the season first */
const HBL_RULES: TableRules = { breaks: ['diff', 'goals', 'h2hPoints', 'h2hDiff'], h2h: 'direct' };
/** EHF and IHF: results between the teams concerned once the group is over, goal difference until then */
const CUP_RULES: TableRules = { breaks: ['h2hPoints', 'h2hDiff', 'h2hGoals', 'diff', 'goals'], h2h: 'group' };

/* ---------------- writing a plan ---------------- */

/** ties that every format names in the same way; never a single letter, these are the groups */
export const FINAL = 'FIN', BRONZE = 'P3';

class Writer {
  readonly plan: Plan = { stages: [], days: [], fixtures: [] };
  /** `years`: seasons after the real one. Whole weeks, so that Saturdays stay Saturdays */
  constructor(private readonly years: number) {}
  private at(date: string) { return this.years ? addDays(date, 364 * this.years) : date; }

  stage(stage: Stage): void { this.plan.stages.push(stage); }

  day(stage: string, name: string, short: string, from: string, to = from): number {
    this.plan.days.push({ stage, name, short, from: this.at(from), to: this.at(to) });
    return this.plan.days.length - 1;
  }

  match(day: number, of: string, home: string | null, away: string | null, date: string, more: Partial<Fixture> = {}): void {
    this.plan.fixtures.push({ id: this.plan.fixtures.length, day, of, home, away, date: this.at(date), ...more });
  }
}

const NEUTRAL = { neutral: true } as const;
const byDate = <T extends { date: string }>(list: readonly T[]) => list.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
const within = (date: string, from: string, to: string) => (date < from ? from : date > to ? to : date);

const group = (id: string, name: string, teams: (string | null)[], zones: Zone[], slots?: string[]): Group => ({ id, name, teams, zones, ...(slots ? { slots } : {}) });

const tie = (id: string, name: string, round: string, slots: [string, string], more: Partial<Tie> = {}): Tie => ({
  id, name, round, bracket: '', slots, teams: [null, null], legs: 1, level: 'extra', ...more,
});

/* ---------------- championship ---------------- */

type Breaks = readonly (readonly [string, string])[];
/** `days`: days of the matches of a round around its Saturday */
interface SeasonDates { first: string; last: string; breaks: Breaks; days: readonly number[]; }

/** weeks of the national teams and winter break of the season 2026-27 */
const BREAKS: Breaks = [['2026-11-02', '2026-11-10'], ['2026-12-28', '2027-02-04'], ['2027-03-14', '2027-03-23']];
const FRANCE: SeasonDates = { first: '2026-09-04', last: '2027-05-19', breaks: BREAKS, days: [-1, -1, 0, -1, 1, -1, 0, 1] };
const GERMANY: SeasonDates = { first: '2026-08-27', last: '2027-06-06', breaks: BREAKS, days: [1, 0, -1, 1, 0, -2, 1, 0, -1] };

function leagueZones({ league, teams }: PlanInput): Zone[] {
  const n = teams.length;
  if (league.country !== 'GER' || n < 12) return n > 1 ? [{ from: 1, to: 1, name: 'Champion', tone: 'title' }] : [];
  return [
    { from: 1, to: 2, name: 'Ligue des champions', tone: 'title' }, { from: 3, to: 5, name: 'Ligue européenne', tone: 'good' },
    { from: n - 1, to: n, name: 'Relégation', tone: 'out' },
  ];
}

type DatedMatch = Pick<RealMatch, 'home' | 'away' | 'date' | 'venue'>;

/** the real rounds: those of the database, otherwise the official ones; the return matches are added when only the first half is known */
function realSeason({ league, teams }: PlanInput, season: SeasonDates): DatedMatch[][] | null {
  const real = realRounds(teams, league.matches ?? []) ?? realRounds(teams, officialMatches(league.id, teams));
  if (!real || real.length !== teams.length - 1) return real;
  const place = (id: string) => teams.indexOf(id);
  const second = returnRounds(real.map((round) => round.map((m): Pairing => [place(m.home), place(m.away)])));
  const start = addDays(real[real.length - 1].reduce((last, m) => (m.date > last ? m.date : last), ''), 7);
  return [...real, ...datedRounds(second, teams, { ...season, first: start })];
}

function datedRounds(rounds: readonly (readonly Pairing[])[], teams: readonly string[], season: SeasonDates): DatedMatch[][] {
  const dates = seasonDates(rounds.length, season.first, season.last, season.breaks);
  return rounds.map((round, i) => round.map(([h, a], k) => ({
    home: teams[h], away: teams[a], date: addDays(dates[i].day, dates[i].midweek ? 0 : season.days[(k + i) % season.days.length]),
  })));
}

/** double round robin, with the real fixtures for the first edition */
function championship(input: PlanInput, zones: Zone[], rules: TableRules): Writer {
  const { league, teams, edition } = input;
  const season = league.country === 'GER' ? GERMANY : FRANCE;
  const w = new Writer(edition - 1);
  w.stage({ kind: 'groups', id: 'saison', name: 'Saison régulière', rules, groups: [group('L', '', teams.slice(), zones)] });
  const drawn = () => datedRounds(doubleRoundRobin(teams.length), dealt(teams, new Rng(hash(`calendar ${league.id} ${input.seed} ${edition}`))), season);
  const rounds = (edition === 1 && realSeason(input, season)) || drawn();
  rounds.forEach((round, i) => {
    const { from, to } = roundDates(round.map((m) => m.date));
    const day = w.day('saison', `Journée ${i + 1}`, `J${i + 1}`, from, to);
    // a postponed match is played with its round
    for (const m of byDate(round)) w.match(day, 'L', m.home, m.away, within(m.date, from, to), m.venue ? { venue: m.venue } : {});
  });
  return w;
}

/**
 * French championship since 2026-27: after the 30 rounds, places 1 to 4 play the title (semi-finals home and away, final on neutral ground
 * in Paris) and places 5 to 8 a European place (everything home and away). The better placed team receives the second leg. Level score:
 * seven metre throws at once.
 */
function starligue(input: PlanInput): Plan {
  const n = input.teams.length, europe = n >= 8;
  const zones: Zone[] = [{ from: 1, to: 4, name: 'Play-offs pour le titre', tone: 'title' }];
  if (europe) zones.push({ from: 5, to: 8, name: 'Play-offs européens', tone: 'good' });
  if (n >= 12) zones.push({ from: n - 1, to: n, name: 'Relégation', tone: 'out' });
  const w = championship(input, zones, LNH_RULES);

  const both = { legs: 2, level: 'sevens' } as const;
  const title = { bracket: 'Titre' }, euro = { bracket: 'Europe' };
  const ties: Tie[] = [
    tie('SF1', 'Demi-finale 1', 'Demi-finales', ['L1', 'L4'], { ...both, ...title }),
    tie('SF2', 'Demi-finale 2', 'Demi-finales', ['L2', 'L3'], { ...both, ...title }),
    tie(FINAL, 'Finale', 'Finale', ['W:SF1', 'W:SF2'], { level: 'sevens', order: 'L', ...title }),
  ];
  if (europe) {
    ties.push(
      tie('ESF1', 'Demi-finale Europe 1', 'Demi-finales', ['L5', 'L8'], { ...both, ...euro }),
      tie('ESF2', 'Demi-finale Europe 2', 'Demi-finales', ['L6', 'L7'], { ...both, ...euro }),
      tie('EF', 'Finale Europe', 'Finale', ['W:ESF1', 'W:ESF2'], { ...both, order: 'L', ...euro }),
    );
  }
  w.stage({ kind: 'ties', id: 'finales', name: 'Phase finale', ties });
  const legs = (ids: string[], leg: 1 | 2, name: string, short: string, date: string) => {
    const day = w.day('finales', name, short, date);
    for (const id of ids) w.match(day, id, null, null, date, { leg });
    return day;
  };
  const semis = ties.filter((t) => t.round === 'Demi-finales').map((t) => t.id);
  legs(semis, 1, 'Demi-finales aller', '1/2 A', '2027-05-26');
  legs(semis, 2, 'Demi-finales retour', '1/2 R', '2027-05-29');
  if (europe) legs(['EF'], 1, 'Finale Europe aller', 'Europe', '2027-06-02');
  const last = legs(europe ? ['EF'] : [], 2, 'Finales', 'Finale', '2027-06-05');
  w.match(last, FINAL, null, null, '2027-06-05', { ...NEUTRAL, venue: 'Accor Arena, Paris' });
  return w.plan;
}

/* ---------------- cups: common part ---------------- */

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

/**
 * Groups of the first stage, four teams each. The real ones when the database holds them, in the order of the official draw (the calendar
 * depends on it); otherwise a draw with pots of the same level, without two clubs of the same country in a group when it is possible.
 */
function firstGroups({ db, league, teams, seed, edition }: PlanInput, count: number, order: Record<string, string[]>): string[][] {
  const letters = LETTERS.slice(0, count);
  const byId = new Map(db.teams.map((t) => [t.id, t]));
  const given = letters.map((g) => league.groups?.[g] ?? []);
  const sizes = given.every((g) => g.length === 4) && new Set(given.flat()).size === 4 * count && given.flat().every((id) => teams.includes(id));
  if (edition === 1 && sizes) {
    return given.map((ids, i) => {
      const wanted = order[letters[i]];
      const place = (id: string) => wanted.findIndex((w) => w === id || w.split('|').includes(byId.get(id)?.country ?? ''));
      return ids.every((id) => place(id) >= 0) ? ids.slice().sort((a, b) => place(a) - place(b)) : ids.slice();
    });
  }
  const level = (id: string) => byId.get(id)?.ratings.ovr ?? 0;
  const sorted = teams.slice().sort((a, b) => level(b) - level(a) || (a < b ? -1 : 1));
  const rng = new Rng(hash(`draw ${league.id} ${seed} ${edition}`));
  const country = (id: string) => byId.get(id)?.country ?? id;
  let groups: string[][] = [];
  for (let attempt = 0; attempt < 200; attempt++) {
    const pots = Array.from({ length: 4 }, (_, p) => dealt(sorted.slice(p * count, (p + 1) * count), rng));
    groups = letters.map((_, g) => pots.map((pot) => pot[g]));
    if (groups.every((ids) => new Set(ids.map(country)).size === ids.length)) break;
  }
  return groups;
}

/** matches of the first groups: `rounds[r][g]` = matches of group g in round r; real fixtures when every group is complete */
function groupRounds(input: PlanInput, groups: string[][], dates: (round: number, group: number) => string, pairings: Pairing[][]): DatedMatch[][][] {
  const { league, teams, edition } = input;
  if (edition === 1) {
    for (const list of [league.matches ?? [], officialMatches(league.id, teams)]) {
      const real = groups.map((ids) => realRounds(ids, list));
      if (real.every((r) => r?.length === pairings.length)) return pairings.map((_, r) => real.map((rounds) => rounds![r]));
    }
  }
  return pairings.map((round, r) => groups.map((ids, g) => round.map(([h, a]) => ({ home: ids[h], away: ids[a], date: dates(r, g) }))));
}

/** 'A1' ... 'C2' for three groups and two places */
const places = (groups: readonly string[], count: number) => groups.flatMap((g) => Array.from({ length: count }, (_, i) => `${g}${i + 1}`));
const nobody = (slots: readonly string[]) => slots.map(() => null);
/** 'A1-B2 C1-A2' to pairs of slots */
const pairsOf = (text: string) => text.split(' ').map((m) => m.split('-') as [string, string]);

/* ---------------- Champions League ---------------- */

const EHF_ORDER: Record<string, string[]> = {
  A: ['veszprem', 'fuchse-berlin', 'porto', 'partizan'], B: ['plock', 'melsungen', 'nantes', 'vardar'], C: ['psg', 'aalborg', 'zagreb', 'celje'],
  D: ['sporting', 'gog', 'szeged', 'kristianstad'], E: ['barca', 'sah-aarhus', 'dinamo-bucuresti', 'montpellier'],
  F: ['magdeburg', 'kielce', 'kolstad', 'kriens-luzern'],
};
const EHF_GROUP_DATES = ['2026-09-09', '2026-09-16', '2026-10-07', '2026-10-14', '2026-10-21', '2026-10-28'];
const EHF_MAIN_DATES = ['2026-11-18', '2026-11-25', '2026-12-02', '2026-12-09', '2027-02-10', '2027-02-17', '2027-02-24', '2027-03-03'];
/** official order of the matches of the main round */
const EHF_MAIN: [group: string, rounds: string[]][] = [
  ['I', ['C2-A2 B1-A1 B2-C1', 'A1-C2 C1-B1 A2-B2', 'A1-B2 C2-B1 A2-C1', 'B2-C2 B1-A2 C1-A1', 'A1-B1 A2-C2 C1-B2', 'C2-A1 B1-C1 B2-A2', 'A1-C1 C2-B2 A2-B1', 'C1-A2 B2-A1 B1-C2']],
  ['II', ['F2-E1 D2-F1 D1-E2', 'E2-F2 F1-D1 E1-D2', 'D2-F2 F1-E2 D1-E1', 'E1-F1 F2-D1 E2-D2', 'F1-D2 F2-E2 E1-D1', 'E2-F1 D1-F2 D2-E1', 'F1-E1 F2-D2 E2-D1', 'E1-F2 D1-F1 D2-E2']],
];
const COLOGNE = 'Lanxess Arena, Cologne';

/**
 * Six groups of four, two teams of each go to the main round (two groups of six, results between qualified teams carried over), four of
 * each go to the quarter-finals (home and away, seven metre throws at once when level), then the final four with a draw.
 */
function championsLeague(input: PlanInput): Plan {
  const w = new Writer(input.edition - 1);
  const groups = firstGroups(input, 6, EHF_ORDER);
  const next: Zone[] = [{ from: 1, to: 2, name: 'Tour principal', tone: 'good' }];
  w.stage({ kind: 'groups', id: 'groupes', name: 'Phase de groupes', rules: CUP_RULES, groups: groups.map((ids, i) => group(LETTERS[i], `Groupe ${LETTERS[i]}`, ids, next)) });
  const evening = (dates: string[], r: number, g: number) => addDays(dates[r], (g + r) % 2);
  groupRounds(input, groups, (r, g) => evening(EHF_GROUP_DATES, r, g), doubleRoundRobin(4)).forEach((round, r) => {
    const { from, to } = roundDates(round.flat().map((m) => m.date));
    const day = w.day('groupes', `Journée ${r + 1}`, `J${r + 1}`, from, to);
    round.forEach((matches, g) => { for (const m of matches) w.match(day, LETTERS[g], m.home, m.away, m.date, m.venue ? { venue: m.venue } : {}); });
  });

  const quarters: Zone[] = [{ from: 1, to: 4, name: 'Quarts de finale', tone: 'good' }];
  const slots = [places(['A', 'B', 'C'], 2), places(['D', 'E', 'F'], 2)];
  w.stage({
    kind: 'groups', id: 'principal', name: 'Tour principal', rules: CUP_RULES, carry: 'groupes',
    groups: EHF_MAIN.map(([id], i) => group(id, `Groupe ${id}`, nobody(slots[i]), quarters, slots[i])),
  });
  EHF_MAIN_DATES.forEach((date, r) => {
    const day = w.day('principal', `Journée ${r + 1}`, `J${r + 1}`, date, addDays(date, 1));
    for (const [id, rounds] of EHF_MAIN) pairsOf(rounds[r]).forEach((pair, k) => w.match(day, id, null, null, addDays(date, (k + r) % 2), { slots: pair }));
  });

  // the better placed team comes first: it receives the second leg
  const both = { legs: 2, level: 'sevens' } as const;
  const QF: [string, string][] = [['I1', 'II4'], ['I2', 'II3'], ['II1', 'I4'], ['II2', 'I3']];
  w.stage({ kind: 'ties', id: 'quarts', name: 'Quarts de finale', ties: QF.map((s, i) => tie(`QF${i + 1}`, `Quart de finale ${i + 1}`, 'Quarts de finale', s, both)) });
  for (const [leg, name, short, date] of [[1, 'Quarts de finale aller', '1/4 A', '2027-03-24'], [2, 'Quarts de finale retour', '1/4 R', '2027-03-31']] as const) {
    const day = w.day('quarts', name, short, date, addDays(date, 1));
    QF.forEach((_, i) => w.match(day, `QF${i + 1}`, null, null, addDays(date, i % 2), { leg }));
  }
  w.stage({
    kind: 'ties', id: 'final4', name: 'Final four', draw: QF.map((_, i) => `W:QF${i + 1}`),
    ties: lastFour(['D1', 'D2'], ['D3', 'D4']),
  });
  lastDays(w, 'final4', '2027-06-12', '2027-06-13', { ...NEUTRAL, venue: COLOGNE });
  return w.plan;
}

const lastFour = (first: [string, string], second: [string, string]): Tie[] => [
  tie('SF1', 'Demi-finale 1', 'Demi-finales', first), tie('SF2', 'Demi-finale 2', 'Demi-finales', second),
  tie(BRONZE, 'Match pour la 3e place', 'Finale', ['L:SF1', 'L:SF2']), tie(FINAL, 'Finale', 'Finale', ['W:SF1', 'W:SF2']),
];

function lastDays(w: Writer, stage: string, semis: string, final: string, more: Partial<Fixture>) {
  const first = w.day(stage, 'Demi-finales', '1/2', semis);
  for (const id of ['SF1', 'SF2']) w.match(first, id, null, null, semis, more);
  const last = w.day(stage, 'Finales', 'Finale', final);
  for (const id of [BRONZE, FINAL]) w.match(last, id, null, null, final, more);
}

/* ---------------- World Championship ---------------- */

/** official draw, by country code (two codes exist for Bahrain and for the Faroe Islands) */
const WORLD_ORDER: Record<string, string[]> = {
  A: ['GER', 'SRB', 'TUN', 'URU'], B: ['EGY', 'ITA', 'CPV', 'KSA'], C: ['CRO', 'ESP', 'CHI', 'TUR'], D: ['ARG', 'FRA', 'BRA', 'KUW'],
  E: ['SWE', 'NOR', 'GRE', 'QAT'], F: ['POR', 'FRO|FAR', 'POL', 'ALG'], G: ['DEN', 'SLO', 'USA', 'ANG'], H: ['ISL', 'MKD', 'BRN|BHR', 'JPN'],
};
/** hall and first day of each group; one match every other day */
const WORLD_GROUPS: [venue: string, first: string][] = [
  ['SAP Garden, Munich', '2027-01-13'], ['Porsche-Arena, Stuttgart', '2027-01-13'], ['SAP Garden, Munich', '2027-01-14'], ['Porsche-Arena, Stuttgart', '2027-01-14'],
  ['Wunderino Arena, Kiel', '2027-01-14'], ['GETEC Arena, Magdebourg', '2027-01-14'], ['Wunderino Arena, Kiel', '2027-01-15'], ['GETEC Arena, Magdebourg', '2027-01-15'],
];
const WORLD_PAIRINGS: Pairing[][] = [[[1, 3], [0, 2]], [[1, 2], [3, 0]], [[2, 3], [0, 1]]];
const HANOVER = 'ZAG-Arena, Hanovre';
const WORLD_MAIN: [group: string, from: [string, string], venue: string, first: string][] = [
  ['I', ['A', 'B'], COLOGNE, '2027-01-20'], ['II', ['C', 'D'], COLOGNE, '2027-01-21'], ['III', ['E', 'F'], HANOVER, '2027-01-20'], ['IV', ['G', 'H'], HANOVER, '2027-01-21'],
];
/** X and Y = first and second group of the pair */
const WORLD_MAIN_ROUNDS = ['X1-Y3 Y1-X2 X3-Y2', 'X2-Y3 Y2-X1 X3-Y1', 'Y1-X1 Y2-X2 Y3-X3'];

/**
 * World Championship 2027 in Germany: eight groups of four, three teams of each go to the main round (four groups of six, results between
 * qualified teams carried over), two of each go to the quarter-finals, then semi-finals and final. The President's Cup is left out.
 */
function worldChampionship(input: PlanInput): Plan {
  // every two years
  const w = new Writer(2 * (input.edition - 1));
  // the halls belong to the edition of 2027
  const hall = (venue: string) => (input.edition === 1 ? { ...NEUTRAL, venue } : NEUTRAL);
  const groups = firstGroups(input, 8, WORLD_ORDER);
  const next: Zone[] = [{ from: 1, to: 3, name: 'Tour principal', tone: 'good' }];
  w.stage({ kind: 'groups', id: 'groupes', name: 'Tour préliminaire', rules: CUP_RULES, groups: groups.map((ids, i) => group(LETTERS[i], `Groupe ${LETTERS[i]}`, ids, next)) });
  const host = input.edition === 1 ? groups.flat().find((id) => input.db.teams.find((t) => t.id === id)?.country === 'GER') : undefined;
  groupRounds(input, groups, (r, g) => addDays(WORLD_GROUPS[g][1], 2 * r), WORLD_PAIRINGS).forEach((round, r) => {
    const dates = round.flat().map((m) => m.date).sort();
    const day = w.day('groupes', `Journée ${r + 1}`, `J${r + 1}`, dates[0], dates[dates.length - 1]);
    for (const { m, g } of byDate(round.flatMap((matches, k) => matches.map((x) => ({ m: x, g: k, date: x.date }))))) {
      w.match(day, LETTERS[g], m.home, m.away, m.date, { ...hall(m.venue ?? WORLD_GROUPS[g][0]), ...(m.venue ? { venue: m.venue } : {}) });
    }
  });

  const quarters: Zone[] = [{ from: 1, to: 2, name: 'Quarts de finale', tone: 'good' }];
  w.stage({
    kind: 'groups', id: 'principal', name: 'Tour principal', rules: CUP_RULES, carry: 'groupes',
    groups: WORLD_MAIN.map(([id, from]) => group(id, `Groupe ${id}`, nobody(places(from, 3)), quarters, places(from, 3))),
  });
  WORLD_MAIN_ROUNDS.forEach((text, r) => {
    const day = w.day('principal', `Journée ${r + 1}`, `J${r + 1}`, addDays('2027-01-20', 2 * r), addDays('2027-01-21', 2 * r));
    for (const [id, [x, y], venue, first] of byFirstDay(WORLD_MAIN)) {
      for (const pair of pairsOf(text)) {
        const slots = pair.map((s) => s.replace('X', x).replace('Y', y)) as [string, string];
        w.match(day, id, null, null, addDays(first, 2 * r), { slots, ...hall(venue) });
      }
    }
  });

  const QF: [slots: [string, string], date: string][] = [
    [['I1', 'III2'], '2027-01-26'], [['III1', 'I2'], '2027-01-26'], [['II1', 'IV2'], '2027-01-27'], [['IV1', 'II2'], '2027-01-27'],
  ];
  w.stage({
    kind: 'ties', id: 'finales', name: 'Phase finale',
    ties: [...QF.map(([s], i) => tie(`QF${i + 1}`, `Quart de finale ${i + 1}`, 'Quarts de finale', s)), ...lastFour(['W:QF1', 'W:QF3'], ['W:QF2', 'W:QF4'])],
  });
  const day = w.day('finales', 'Quarts de finale', '1/4', '2027-01-26', '2027-01-27');
  QF.forEach(([, date], i) => w.match(day, `QF${i + 1}`, null, null, date, hall(COLOGNE)));
  lastDays(w, 'finales', '2027-01-29', '2027-01-31', hall(COLOGNE));
  return host ? { ...w.plan, host } : w.plan;
}

const byFirstDay = (list: typeof WORLD_MAIN) => list.slice().sort((a, b) => (a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0));
