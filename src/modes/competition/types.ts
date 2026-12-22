/**
 * A competition as it is saved: plain JSON, no class, no function.
 *
 * Only two things change while it is played: the results (`Fixture.result`) and the places that become known (`home`, `away`, `teams`,
 * `winner`). Tables, rankings, suspensions, fatigue, best teams and trophies are always computed again from the results (table.ts,
 * views.ts), so they can never disagree with them.
 */
import type { CustomLineup } from '../lineup';
import type { Difficulty } from '../config';
import type { Pos } from '../../shared/types';

/** 'league': double round robin; 'starligue': the same, then the French play-offs; 'ehfcl': Champions League; 'worlds': World Championship */
export type FormatId = 'league' | 'starligue' | 'ehfcl' | 'worlds';

/** somebody who manages a team */
export interface CompetitionUser { name: string; team: string; }

export interface CompetitionOptions {
  difficulty: Difficulty;
  /** real length of a half of the matches that are played, in seconds */
  halfSeconds: number;
  /** a direct red card = the next match is missed */
  suspensions: boolean;
  /** players who play a lot in a few days lose some points */
  fatigue: boolean;
  /** simulated matches count about as many goals as the short matches played by the users, instead of sixty minutes of handball */
  shortScores: boolean;
}

/** colour of a part of a table */
export type ZoneTone = 'title' | 'good' | 'out';
/** places `from` to `to` of a table and what they give */
export interface Zone { from: number; to: number; name: string; tone: ZoneTone; }

/** criteria between teams with the same number of points, in order */
export type TieBreak =
  | 'h2hPoints' | 'h2hDiff' | 'h2hGoals'  // only the matches between these teams
  | 'diff' | 'goals';                     // all the matches

export interface TableRules {
  breaks: TieBreak[];
  /** head-to-head results count once the whole group is over, or as soon as the teams concerned have played all their matches together */
  h2h: 'group' | 'direct';
}

export interface Group {
  /** unique in the competition: 'L' for a league, 'A'... 'H' for the first groups, 'I'... 'IV' for the main round */
  id: string;
  /** 'Groupe A'; '' for a league */
  name: string;
  /** null = not known yet */
  teams: (string | null)[];
  /** place that each team comes from, same order as `teams`; absent when the teams are known from the start */
  slots?: string[];
  zones: Zone[];
}

export interface GroupStage {
  kind: 'groups';
  id: string;
  name: string;
  rules: TableRules;
  /** id of the previous stage: its results between two teams of the same group count again */
  carry?: string;
  groups: Group[];
}

/** a match, or a home and away tie, that sends somebody home */
export interface Tie {
  /** 'QF1', 'SF2', 'FIN'; unique in the competition, groups included */
  id: string;
  /** 'Quart de finale 1' */
  name: string;
  /** column of the bracket: 'Quarts de finale' */
  round: string;
  /** which bracket, when the stage has several: 'Titre', 'Europe'; '' = only one */
  bracket: string;
  /** see slotLabel */
  slots: [string, string];
  /** same order as slots; the first one receives the second leg */
  teams: [string | null, string | null];
  legs: 1 | 2;
  /** level score: extra time then seven metre throws, or seven metre throws at once */
  level: 'extra' | 'sevens';
  /** the better placed team of this group becomes the first one, whatever the order of the slots */
  order?: string;
  winner?: string;
}

export interface TieStage {
  kind: 'ties';
  id: string;
  name: string;
  /** the slots 'D1', 'D2'... are drawn among these ones */
  draw?: string[];
  ties: Tie[];
}

export type Stage = GroupStage | TieStage;

/** a round: every team plays once at most. Its matches may be spread over several dates. */
export interface Day {
  stage: string;
  /** 'Journée 12', 'Quarts de finale aller' */
  name: string;
  /** 'J12', '1/4' */
  short: string;
  /** first and last ISO day */
  from: string;
  to: string;
}

export interface FixtureResult {
  score: [number, number];
  half: [number, number];
  /** extra time was played: score after sixty minutes */
  sixty?: [number, number];
  shootout?: [number, number];
  /** played by somebody, not simulated */
  played?: boolean;
  mvp?: string;
  /** statistics of the players of both teams, packed (see sheet.ts) */
  sheet: [string, string];
}

export interface Fixture {
  /** index in Competition.fixtures */
  id: number;
  /** index in Competition.days */
  day: number;
  /** id of the group or of the tie */
  of: string;
  /** home and away tie: first or second leg */
  leg?: 1 | 2;
  home: string | null;
  away: string | null;
  /** group match between teams that are not known yet: their places */
  slots?: [string, string];
  date: string;
  /** hall and city, when it is not the hall of the home team */
  venue?: string;
  neutral?: boolean;
  result?: FixtureResult;
}

/** what remains of a finished edition */
export interface PastEdition {
  edition: number;
  season: string;
  champion: string;
  runnerUp?: string;
  third?: string;
  /** best scorer */
  scorer?: { pid: string; team: string; goals: number };
  users: { name: string; team: string; outcome: string }[];
}

export interface Competition {
  /** version of this model */
  v: 1;
  /** id of the LeagueData */
  league: string;
  format: FormatId;
  /** without the year: 'Daikin StarLigue', 'Championnat du monde' */
  name: string;
  /** '2026-27' or '2027' */
  season: string;
  /** 1 = the real season, then one more after each nextEdition */
  edition: number;
  seed: number;
  users: CompetitionUser[];
  options: CompetitionOptions;
  /** ids of the entrants and of their players when the competition was created: index of the players in the sheets */
  rosters: Record<string, string[]>;
  /** team of the country that organises a tournament: it is always the home team, the other matches are played on neutral ground */
  host?: string;
  stages: Stage[];
  days: Day[];
  /** index of the day to play; days.length = everything is over */
  day: number;
  fixtures: Fixture[];
  /** line-ups chosen by the users, by team */
  lineups: Record<string, CustomLineup>;
  history: PastEdition[];
}

/** one of the seven players of a best team */
export interface BestPlayer { pid: string; team: string; pos: Pos; note: number; goals: number; saves: number; }
