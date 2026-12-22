/**
 * A competition that is played: creation, next match of the users, results, simulation of the other matches, following editions.
 *
 * Every function returns a new competition and leaves the one it received untouched. The loop of a screen is always the same:
 *
 *   let c = createCompetition(db, { league: 'starligue', users: [{ name: 'Vous', team: 'psg' }] });
 *   c = simulateToNext(db, c);                          // days without a match of the users
 *   const next = nextMatch(c);                          // null = no more match for them
 *   const result = await services.play({ config: competitionMatch(db, c, next), devices });
 *   if (result) c = recordResult(db, c, next.fixture.id, result);   // or simulateMatch(db, c, next.fixture.id)
 *
 * After a level second leg or a level final, `nextMatch` gives the same fixture again with kind 'shootout': play it the same way.
 */
import { Rng, hash } from '../../shared/rng';
import type { Database, LeagueData, MatchConfig, MatchInfo, MatchResult, TeamSetup } from '../../shared/types';
import { RULES } from '../../shared/constants';
import { clamp } from '../../shared/math';
import { DEFAULT_HALF, localControllers, newSeed } from '../config';
import type { LocalPlayer } from '../config';
import { buildTeams } from '../lineup';
import type { Condition, CustomLineup, TeamChoice } from '../lineup';
import { quickSim, sevenMetreShootout } from '../quicksim';
import { formatOf, formatText, planOf } from './formats';
import { packSheet } from './sheet';
import { findTie, isOver, needsThrows, settled, suspended, tableOf, teamAt, tieFixtures, tiredness, winnerOf } from './state';
import type { Competition, CompetitionOptions, CompetitionUser, Day, Fixture, FormatId, Tie } from './types';
import { outcomeOf, podium, roundName, topScorers } from './views';

/* ---------------- creation ---------------- */

export interface CompetitionInfo {
  /** id for createCompetition */
  league: string;
  format: FormatId;
  name: string;
  season: string;
  /** one or two French sentences */
  text: string;
  /** 'club' | 'nation' */
  kind: 'club' | 'nation';
  teams: string[];
}

export const DEFAULT_OPTIONS: CompetitionOptions = { difficulty: 1, halfSeconds: DEFAULT_HALF, suspensions: true, fatigue: true, shortScores: false };

/** the league with the teams that the database really holds */
function playable(db: Database, league: LeagueData): LeagueData {
  const known = new Set(db.teams.map((t) => t.id));
  return { ...league, teams: league.teams.filter((id, i, all) => known.has(id) && all.indexOf(id) === i) };
}

/** the season is shown apart, and changes from one edition to the next */
const plainName = (name: string) => name.replace(/\s+20\d\d(\s*[-–/]\s*\d+)?$/, '');

/** competitions that can be played with this database */
export function listCompetitions(db: Database): CompetitionInfo[] {
  return db.leagues.map((l) => playable(db, l)).filter((l) => l.teams.length >= 2).map((l) => {
    const format = formatOf(l);
    return {
      league: l.id, format, name: plainName(l.name), season: seasonName(db.season, format, 1), text: formatText(format, l.teams.length),
      kind: db.teams.find((t) => t.id === l.teams[0])!.kind, teams: l.teams,
    };
  });
}

/** '2026-27' then '2027-28'; a World Championship is named after its year, every two years */
function seasonName(season: string, format: FormatId, edition: number): string {
  const year = (parseInt(season, 10) || 2026) + (edition - 1) * (format === 'worlds' ? 2 : 1);
  return format === 'worlds' ? String(year + 1) : `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
}

export interface CompetitionSetup {
  /** id of a league of the database, see listCompetitions */
  league: string;
  /** teams managed by people; nobody = the computer plays everything */
  users: readonly CompetitionUser[];
  options?: Partial<CompetitionOptions>;
  /** same seed = same results; a new one when absent */
  seed?: number;
}

export function createCompetition(db: Database, setup: CompetitionSetup): Competition {
  const league = db.leagues.find((l) => l.id === setup.league);
  if (!league) throw new Error(`unknown competition: ${setup.league}`);
  return open(db, playable(db, league), {
    seed: (setup.seed ?? newSeed()) >>> 0, edition: 1, users: setup.users.map((u) => ({ ...u })), options: { ...DEFAULT_OPTIONS, ...setup.options }, lineups: {}, history: [],
  });
}

type Kept = Pick<Competition, 'seed' | 'edition' | 'users' | 'options' | 'lineups' | 'history'>;

function open(db: Database, league: LeagueData, kept: Kept): Competition {
  if (league.teams.length < 2) throw new Error(`not enough teams in ${league.id}`);
  const stranger = kept.users.find((u) => !league.teams.includes(u.team));
  if (stranger) throw new Error(`${stranger.team} does not play in ${league.id}`);
  const format = formatOf(league);
  const plan = planOf(format, { db, league, teams: league.teams, seed: kept.seed, edition: kept.edition });
  const rosters = Object.fromEntries(league.teams.map((id) => [id, db.teams.find((t) => t.id === id)!.roster.map((r) => r.p)]));
  const s: Competition = { v: 1, league: league.id, format, name: plainName(league.name), season: seasonName(db.season, format, kept.edition), ...kept, rosters, ...plan, day: 0 };
  for (const f of s.fixtures) receive(s, f);
  return s;
}

/** the organisers of a tournament play at home, whatever the order of the draw */
function receive(s: Competition, f: Fixture): void {
  if (!s.host || !f.home || !f.away || (f.home !== s.host && f.away !== s.host)) return;
  if (f.away === s.host) [f.home, f.away] = [f.away, f.home];
  delete f.neutral;
}

const copy = (s: Competition): Competition => JSON.parse(JSON.stringify(s)) as Competition;

/* ---------------- next match ---------------- */

export interface NextMatch {
  fixture: Fixture;
  day: Day;
  /** 'shootout': the match has been played, the seven metre throws decide */
  kind: 'match' | 'shootout';
  /** people who play it, index in Competition.users */
  users: number[];
  /** number of match days to simulate before it, see simulateToNext */
  wait: number;
}

const usersOf = (s: Competition, f: Fixture) => s.users.flatMap((u, i) => (u.team === f.home || u.team === f.away ? [i] : []));

/** next match of the users, null when no match is planned for them (eliminated, over, or opponents not known yet) */
export function nextMatch(s: Competition): NextMatch | null {
  let best: Fixture | null = null;
  for (const f of s.fixtures) {
    if (f.day < s.day || !f.home || !f.away || (best && best.day <= f.day) || !usersOf(s, f).length || settled(s, f)) continue;
    best = f;
  }
  if (!best) return null;
  return { fixture: best, day: s.days[best.day], kind: best.result ? 'shootout' : 'match', users: usersOf(s, best), wait: best.day - s.day };
}

/** who cannot play, and who is tired, for a match of the calendar */
export const conditionOf = (s: Competition, team: string, f: Fixture): Required<Condition> => ({ out: suspended(s, team, f), tired: tiredness(s, team, f) });

/** the two teams of a fixture as they enter the match: line-ups of the users, suspended and tired players, kits */
export function fixtureTeams(db: Database, s: Competition, f: Fixture): [TeamSetup, TeamSetup] {
  if (!f.home || !f.away) throw new Error(`the teams of match ${f.id} are not known yet`);
  const choice = (id: string): TeamChoice => ({ id, ...s.lineups[id], ...conditionOf(s, id, f) });
  return buildTeams(db, choice(f.home), choice(f.away));
}

export interface PlayOptions {
  /** people on this device; the users of the match, one each, when absent */
  players?: readonly LocalPlayer[];
  strictHandling?: boolean;
  seed?: number;
}

/** what the engine needs to play this match */
export function competitionMatch(db: Database, s: Competition, next: NextMatch, options: PlayOptions = {}): MatchConfig {
  const f = next.fixture, tie = findTie(s, f.of);
  const players = options.players ?? next.users.map((i): LocalPlayer => ({ name: s.users[i].name, side: s.users[i].team === f.home ? 0 : 1 }));
  return {
    seed: (options.seed ?? hash(`${s.seed} ${s.edition} played ${f.id} ${next.kind}`)) >>> 0, mode: next.kind, teams: fixtureTeams(db, s, f),
    controllers: localControllers(players), halfSeconds: s.options.halfSeconds, difficulty: s.options.difficulty,
    knockout: next.kind === 'shootout' || (tie?.legs === 1 && tie.level === 'extra'), strictHandling: options.strictHandling ?? false, info: matchInfo(db, s, f),
  };
}

function matchInfo(db: Database, s: Competition, f: Fixture): MatchInfo {
  const arena = db.teams.find((t) => t.id === f.home)?.arena;
  const venue = f.venue ?? (arena && !f.neutral ? `${arena.name}, ${arena.city}` : undefined);
  const first = f.leg === 2 ? s.fixtures.find((x) => x.of === f.of && x.leg === 1)?.result?.score : undefined;
  return {
    competition: s.name, round: roundName(s, f), date: f.date, ...(venue ? { venue } : {}), ...(f.neutral ? { neutral: true } : {}),
    // the home team of this match was the visitor of the first leg
    ...(first ? { firstLeg: [first[1], first[0]] as [number, number] } : {}),
  };
}

/** line-up and tactics of a team for all its next matches; null = the best ones again */
export function setLineup(s: Competition, team: string, lineup: CustomLineup | null): Competition {
  const lineups = { ...s.lineups };
  if (lineup) lineups[team] = lineup; else delete lineups[team];
  return { ...s, lineups };
}

export const setOptions = (s: Competition, options: Partial<CompetitionOptions>): Competition => ({ ...s, options: { ...s.options, ...options } });

/* ---------------- results ---------------- */

/** score after sixty minutes, when the match lasted longer */
function sixtyMinutes(r: MatchResult): [number, number] | undefined {
  const full = 2 * RULES.half, late = r.stats.timeline.some((g) => g.t > full);
  if (!r.shootout && !late) return undefined;
  const before = r.stats.timeline.filter((g) => g.t <= full), last = before[before.length - 1];
  const score: [number, number] = last ? [last.score[0], last.score[1]] : [0, 0];
  return score[0] === score[1] && late ? score : undefined;
}

function store(s: Competition, f: Fixture, r: MatchResult, played: boolean): void {
  const teams = [f.home!, f.away!] as const;
  for (const p of Object.values(r.stats.players)) {
    // a player who joined the club after the start of the competition
    const roster = (s.rosters[teams[p.side]] ??= []);
    if (!roster.includes(p.pid)) roster.push(p.pid);
  }
  const sixty = sixtyMinutes(r);
  f.result = {
    score: [r.score[0], r.score[1]], half: [r.halfScore[0], r.halfScore[1]], ...(sixty ? { sixty } : {}),
    ...(r.shootout ? { shootout: [r.shootout[0], r.shootout[1]] as [number, number] } : {}), ...(played ? { played } : {}), ...(r.mvp ? { mvp: r.mvp } : {}),
    sheet: [packSheet(s.rosters[teams[0]], r.stats.players, 0), packSheet(s.rosters[teams[1]], r.stats.players, 1)],
  };
}

/** possessions of a match played with this length of half, compared with a real one: short matches are played a little faster (docs/SIM.md) */
const possessionShare = (halfSeconds: number) => clamp((1.25 * halfSeconds) / RULES.half, 0.05, 1);

function simulate(db: Database, s: Competition, f: Fixture): void {
  const teams = fixtureTeams(db, s, f), seed = hash(`${s.seed} ${s.edition} match ${f.id}`);
  if (!f.result) {
    const tie = findTie(s, f.of);
    const scale = s.options.shortScores ? possessionShare(s.options.halfSeconds) : 1;
    store(s, f, quickSim(...teams, { seed, knockout: tie?.legs === 1 && tie.level === 'extra', neutral: f.neutral, scale }), false);
  }
  if (needsThrows(s, f)) f.result!.shootout = sevenMetreShootout(...teams, new Rng(hash(`${seed} throws`)));
}

/** writes the teams, winners and pairings that are known now */
function fillPlaces(s: Competition): void {
  for (let changed = true; changed;) {
    changed = false;
    for (const stage of s.stages) {
      if (stage.kind === 'groups') {
        for (const g of stage.groups) {
          g.slots?.forEach((slot, i) => {
            if (g.teams[i] !== null) return;
            g.teams[i] = teamAt(s, slot);
            changed ||= g.teams[i] !== null;
          });
        }
        continue;
      }
      for (const tie of stage.ties) {
        if (tie.winner) continue;
        if (tie.teams[0] && tie.teams[1]) {
          tie.winner = winnerOf(s, tie) ?? undefined;
          changed ||= tie.winner !== undefined;
          continue;
        }
        tie.slots.forEach((slot, i) => { tie.teams[i] ??= teamAt(s, slot, stage); });
        if (tie.teams[0] && tie.teams[1]) { pairUp(s, tie); changed = true; }
      }
    }
  }
  for (const f of s.fixtures) {
    if (!f.slots) continue;
    f.home ??= teamAt(s, f.slots[0]);
    f.away ??= teamAt(s, f.slots[1]);
    if (f.home && f.away) { delete f.slots; receive(s, f); }
  }
}

/** both teams of a tie are known: who receives, and when */
function pairUp(s: Competition, tie: Tie): void {
  if (tie.order) {
    const table = tableOf(s, tie.order).map((r) => r.team);
    if (table.indexOf(tie.teams[1]!) < table.indexOf(tie.teams[0]!)) {
      tie.teams.reverse();
      tie.slots.reverse();
    }
  }
  for (const f of tieFixtures(s, tie)) {
    [f.home, f.away] = f.leg === 1 ? [tie.teams[1], tie.teams[0]] : [tie.teams[0], tie.teams[1]];
    receive(s, f);
  }
}

/** simulates what is left of the current day and goes to the next one; `keep` = the matches of the users stay to be played */
function playDay(db: Database, s: Competition, keep: boolean): boolean {
  const today = s.fixtures.filter((f) => f.day === s.day);
  if (keep && today.some((f) => usersOf(s, f).length && !settled(s, f))) return false;
  for (const f of today) if (!settled(s, f)) simulate(db, s, f);
  fillPlaces(s);
  s.day++;
  return true;
}

/**
 * Result of a match played by the users. The other matches of the day are simulated as soon as nobody has a match left on that day.
 * A result without a winner after seven metre throws (match stopped) is settled by a simulated series, so nothing is ever blocked.
 */
export function recordResult(db: Database, state: Competition, fixture: number, result: MatchResult): Competition {
  const s = copy(state), f = s.fixtures[fixture];
  if (!f?.home || !f.away || settled(s, f)) return state;
  while (s.day < f.day) playDay(db, s, false);
  if (!f.result) store(s, f, result, true);
  else {
    const [a, b] = result.shootout ?? result.score;
    if (a !== b) f.result.shootout = [a, b];
    else simulate(db, s, f);
  }
  playDay(db, s, true);
  return s;
}

/** the computer plays this match of the users */
export function simulateMatch(db: Database, state: Competition, fixture: number): Competition {
  const s = copy(state), f = s.fixtures[fixture];
  if (!f?.home || !f.away || settled(s, f)) return state;
  while (s.day < f.day) playDay(db, s, false);
  simulate(db, s, f);
  playDay(db, s, true);
  return s;
}

/** a team gives up: lost 10-0, as in the rules */
export function forfeit(db: Database, state: Competition, fixture: number, loser: string): Competition {
  const s = copy(state), f = s.fixtures[fixture];
  if (!f?.home || !f.away || settled(s, f)) return state;
  while (s.day < f.day) playDay(db, s, false);
  const won: [number, number] = f.home === loser ? [0, 10] : [10, 0];
  if (f.result) f.result.shootout = [won[0] / 2, won[1] / 2];
  else f.result = { score: won, half: [0, 0], played: true, sheet: ['', ''] };
  if (needsThrows(s, f)) f.result.shootout = [won[0] / 2, won[1] / 2];
  playDay(db, s, true);
  return s;
}

/** simulates the current match day, matches of the users included */
export function simulateDay(db: Database, state: Competition): Competition {
  if (isOver(state)) return state;
  const s = copy(state);
  playDay(db, s, false);
  return s;
}

/** simulates the days without a match of the users, until their next match or until the end */
export function simulateToNext(db: Database, state: Competition): Competition {
  if (isOver(state)) return state;
  const s = copy(state);
  while (!isOver(s) && playDay(db, s, true));
  return s;
}

/** simulates everything before the day `until` (index in Competition.days), or the whole competition when absent */
export function simulateAll(db: Database, state: Competition, until = state.days.length): Competition {
  if (state.day >= until || isOver(state)) return state;
  const s = copy(state);
  while (!isOver(s) && s.day < until) playDay(db, s, false);
  return s;
}

/* ---------------- following edition ---------------- */

/**
 * The next season with the same teams, users and options: new calendar, new draw. The one that has just ended goes into the history.
 * `users` may change team.
 */
export function nextEdition(db: Database, state: Competition, users: readonly CompetitionUser[] = state.users): Competition {
  const league = db.leagues.find((l) => l.id === state.league);
  if (!league) throw new Error(`unknown competition: ${state.league}`);
  const done = isOver(state) ? state : simulateAll(db, state);
  const [champion, runnerUp, third] = podium(done);
  const scorer = topScorers(done, 1)[0];
  const past = {
    edition: done.edition, season: done.season, champion, ...(runnerUp ? { runnerUp } : {}), ...(third ? { third } : {}),
    ...(scorer ? { scorer: { pid: scorer.pid, team: scorer.team, goals: scorer.goals } } : {}),
    users: done.users.map((u) => ({ ...u, outcome: outcomeOf(done, u.team).text })),
  };
  return open(db, playable(db, league), {
    seed: hash(`${done.seed} edition ${done.edition + 1}`), edition: done.edition + 1, users: users.map((u) => ({ ...u })), options: { ...done.options },
    lineups: { ...done.lineups }, history: [...done.history, past],
  });
}
