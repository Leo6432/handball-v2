/**
 * Line-ups: from a team of the database to the sixteen players who enter the match.
 *
 * Pure and deterministic: the same database gives the same team on every device (no locale, no clock, no random number).
 */
import { RULES } from '../shared/constants';
import { POSITIONS, POS_LABEL } from '../shared/court';
import { DEFAULT_TACTICS } from '../shared/frame';
import { clamp } from '../shared/math';
import type { Database, FieldAttrs, Kit, PlayerData, Pos, SquadPlayer, Tactics, TeamData, TeamSetup } from '../shared/types';
import { chooseKits } from './kits';
import type { KitWish } from './kits';

export const FIELD_POSITIONS: readonly Pos[] = ['LW', 'LB', 'CB', 'RB', 'RW', 'PV'];

/* ------------------------------------------------------------------ */
/* Players out of position                                             */
/* ------------------------------------------------------------------ */

/** points lost on the general rating, from the usual position (row) to another one; the hand is counted apart */
const MOVE: Record<Pos, Record<Pos, number>> = {
  GK: { GK: 0, LW: 40, LB: 40, CB: 40, RB: 40, RW: 40, PV: 38 },
  LW: { GK: 45, LW: 0, LB: 9, CB: 10, RB: 12, RW: 5, PV: 13 },
  LB: { GK: 45, LW: 9, LB: 0, CB: 3, RB: 5, RW: 12, PV: 12 },
  CB: { GK: 45, LW: 8, LB: 3, CB: 0, RB: 4, RW: 9, PV: 13 },
  RB: { GK: 45, LW: 12, LB: 5, CB: 4, RB: 0, RW: 8, PV: 13 },
  RW: { GK: 45, LW: 5, LB: 12, CB: 10, RB: 9, RW: 0, PV: 14 },
  PV: { GK: 45, LW: 14, LB: 12, CB: 13, RB: 12, RW: 14, PV: 0 },
};
/** a right-hander on the right side (or a left-hander on the left side) shoots with a closed angle */
const WRONG_HAND = 3;

const RIGHT_SIDE: readonly Pos[] = ['RB', 'RW'], LEFT_SIDE: readonly Pos[] = ['LB', 'LW'];

/** points lost by a player used at `pos`: 0 at his own position, 2 or 3 at a second position, 3 to 17 elsewhere, 40 or more between goal and court */
export function positionPenalty(p: Pick<PlayerData, 'pos' | 'pos2' | 'hand'>, pos: Pos): number {
  if (p.pos === pos) return 0;
  const second = p.pos2?.indexOf(pos) ?? -1;
  if (second >= 0) return second === 0 ? 2 : 3;
  const wrongHand = (p.hand === 'R' && RIGHT_SIDE.includes(pos)) || (p.hand === 'L' && LEFT_SIDE.includes(pos));
  return MOVE[p.pos][pos] + (wrongHand ? WRONG_HAND : 0);
}

/** general rating of a player at a given position */
export const ratingAt = (p: Pick<PlayerData, 'pos' | 'pos2' | 'hand' | 'ovr'>, pos: Pos) => Math.max(20, p.ovr - positionPenalty(p, pos));

/* ------------------------------------------------------------------ */
/* Best seven and squad                                                */
/* ------------------------------------------------------------------ */

const isKeeper = (s: SquadPlayer) => s.data.pos === 'GK';
/** best first; ids decide between equal players, compared by code so that every device agrees */
const byRating = (a: SquadPlayer, b: SquadPlayer) => b.data.ovr - a.data.ovr || (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0);

/** players of a team with their shirt numbers; unknown players are skipped, a missing or double number is replaced by a free one */
export function rosterOf(db: Database, team: TeamData): SquadPlayer[] {
  const entries = team.roster.filter((r, i, all) => db.players[r.p] && all.findIndex((o) => o.p === r.p) === i);
  const used = new Set<number>();
  const numbers = entries.map((r) => {
    if (!Number.isInteger(r.num) || r.num < 1 || r.num > 99 || used.has(r.num)) return 0;
    used.add(r.num);
    return r.num;
  });
  return entries.map((r, i) => {
    const data = db.players[r.p];
    let num = numbers[i];
    if (!num) {
      const usual = data.pos === 'GK' ? [1, 12, 16] : [];
      num = usual.find((n) => !used.has(n)) ?? 2;
      while (used.has(num) && num < 99) num++;
      used.add(num);
    }
    return { pid: r.p, num, data };
  });
}

/**
 * Best distribution of the players over the positions: the highest sum of ratings at the position played. Every combination is
 * covered (dynamic programming over the set of filled positions), so nobody is left out by a greedy first choice.
 * `specialist` = points given to a player at his own position: a coach prefers a true wing on the bench, even a weaker one.
 */
function assign(players: readonly SquadPlayer[], positions: readonly Pos[], specialist = 0): Partial<Record<Pos, SquadPlayer>> {
  const size = 1 << positions.length;
  let value = new Array<number>(size).fill(-Infinity);
  value[0] = 0;
  const choices: number[][] = [];
  for (const p of players) {
    const next = value.slice(), choice = new Array<number>(size).fill(-1);
    // at equal sums the better player keeps his own position
    const worth = positions.map((pos) => 1000 + ratingAt(p.data, pos) + (p.data.pos === pos ? specialist + p.data.ovr / 1000 : 0));
    for (let mask = 0; mask < size; mask++) {
      if (value[mask] === -Infinity) continue;
      for (let k = 0; k < positions.length; k++) {
        const to = mask | (1 << k);
        if (to === mask) continue;
        const v = value[mask] + worth[k];
        if (v > next[to]) { next[to] = v; choice[to] = k; }
      }
    }
    value = next;
    choices.push(choice);
  }
  // the 1000 points of each filled position make the fullest team win
  let mask = 0;
  for (let m = 1; m < size; m++) if (value[m] > value[mask]) mask = m;
  const out: Partial<Record<Pos, SquadPlayer>> = {};
  for (let i = players.length - 1; i >= 0; i--) {
    const k = choices[i][mask];
    if (k < 0) continue;
    out[positions[k]] = players[i];
    mask ^= 1 << k;
  }
  return out;
}

/** starting seven; the positions of `keep` are already decided. Needs at least seven players in total. */
export function bestSeven(players: readonly SquadPlayer[], keep: Partial<Record<Pos, string>> = {}): Record<Pos, string> {
  const out: Partial<Record<Pos, string>> = { ...keep };
  const taken = new Set(Object.values(keep));
  const free = players.filter((p) => !taken.has(p.pid)).sort(byRating);
  if (!out.GK) {
    const keeper = free.find(isKeeper) ?? free.slice().sort((a, b) => ratingAt(b.data, 'GK') - ratingAt(a.data, 'GK') || byRating(b, a))[0];
    if (!keeper) throw new Error('bestSeven: no player left for the goal');
    out.GK = keeper.pid;
    taken.add(keeper.pid);
  }
  const open = FIELD_POSITIONS.filter((pos) => !out[pos]);
  const field = free.filter((p) => !taken.has(p.pid) && !isKeeper(p));
  // a goalkeeper only helps out on court when the team is short of players
  const candidates = field.length >= open.length ? field : [...field, ...free.filter((p) => !taken.has(p.pid) && isKeeper(p))];
  const found = assign(candidates, open);
  for (const pos of open) {
    const p = found[pos];
    if (!p) throw new Error(`bestSeven: only ${players.length} players for seven positions`);
    out[pos] = p.pid;
  }
  return out as Record<Pos, string>;
}

/**
 * Players of the match sheet (16 at most), starting seven first: two goalkeepers, every position doubled, then the best ones left.
 * `wished` = choice of the player, completed when it is too short.
 */
export function bestSquad(players: readonly SquadPlayer[], lineup: Record<Pos, string>, wished: readonly string[] = []): SquadPlayer[] {
  const byId = new Map(players.map((p) => [p.pid, p]));
  const out: SquadPlayer[] = [];
  const add = (p: SquadPlayer | undefined) => {
    if (p && out.length < RULES.maxSquad && !out.includes(p)) out.push(p);
  };
  const left = (keep: (p: SquadPlayer) => boolean) => players.filter((p) => !out.includes(p) && keep(p)).sort(byRating);
  for (const pos of POSITIONS) add(byId.get(lineup[pos]));
  const keepersReady = () => out.filter(isKeeper).length >= 2 || !left(isKeeper).length;
  for (const pid of wished) {
    const p = byId.get(pid);
    // the last place is kept for a second goalkeeper
    if (p && (isKeeper(p) || out.length < RULES.maxSquad - 1 || keepersReady())) add(p);
  }
  if (!keepersReady()) add(left(isKeeper)[0]);
  const starters = new Set(Object.values(lineup));
  const doubled = new Set(out.filter((p) => !starters.has(p.pid)).map((p) => p.data.pos));
  const seconds = assign(left((p) => !isKeeper(p)), FIELD_POSITIONS.filter((pos) => !doubled.has(pos)), 10);
  for (const pos of FIELD_POSITIONS) add(seconds[pos]);
  // a specialist of the defence is worth a little more than another shooter on the bench
  const bench = (p: SquadPlayer) => p.data.ovr + (p.data.tags?.includes('defSpec') ? 3 : 0);
  for (const p of left((x) => !isKeeper(x)).sort((a, b) => bench(b) - bench(a) || byRating(a, b))) add(p);
  return out;
}

/* ------------------------------------------------------------------ */
/* Captain, seven metre throws, tactics                                */
/* ------------------------------------------------------------------ */

/** the season of the database: ages never depend on the clock of the device */
const SEASON_YEAR = 2026;
export const ageOf = (p: Pick<PlayerData, 'born'>) => {
  const year = parseInt(p.born, 10);
  return year > 1900 ? SEASON_YEAR - year : 27;
};

/** the official captain when he plays, otherwise the best mix of level and experience in the starting seven */
export function chooseCaptain(squad: readonly SquadPlayer[], lineup: Record<Pos, string>): string {
  const starters = new Set(Object.values(lineup));
  const score = (p: SquadPlayer) => p.data.ovr + clamp(ageOf(p.data) - 22, 0, 12) * 0.6
    + (p.data.tags?.includes('captain') ? 200 : 0) + (starters.has(p.pid) ? 100 : 0) + (isKeeper(p) ? 0 : 2);
  return top(squad, score).pid;
}

/** first choice for the seven metre throws: a specialist, better when he is already on court */
export function chooseSevenShooter(squad: readonly SquadPlayer[], lineup: Record<Pos, string>): string {
  const starters = new Set(Object.values(lineup));
  const field = squad.filter((p) => !isKeeper(p));
  const score = (p: SquadPlayer) => p.data.a.m7 + (p.data.tags?.includes('sevenSpec') ? 5 : 0) + (starters.has(p.pid) ? 2 : 0);
  return top(field.length ? field : squad, score).pid;
}

function top(list: readonly SquadPlayer[], score: (p: SquadPlayer) => number): SquadPlayer {
  return list.slice().sort((a, b) => score(b) - score(a) || byRating(a, b))[0];
}

/** usual tactics of a team: its defence system, a tempo that suits its runners, a hardness that suits its defenders */
export function defaultTactics(team: TeamData, squad: readonly SquadPlayer[], lineup: Record<Pos, string>): Tactics {
  const starters = squad.filter((p) => !isKeeper(p) && Object.values(lineup).includes(p.pid)).map((p) => p.data.a as FieldAttrs);
  const mean = (get: (a: FieldAttrs) => number) => starters.reduce((sum, a) => sum + (get(a) || 70), 0) / Math.max(1, starters.length);
  const legs = mean((a) => (a.vit + a.acc + a.end) / 3), body = mean((a) => (a.fo + a.def) / 2);
  const step = (v: number) => Math.round(v * 20) / 20;
  return {
    ...DEFAULT_TACTICS,
    defence: team.defence ?? DEFAULT_TACTICS.defence,
    tempo: step(clamp(0.5 + (legs - 78) / 40, 0.3, 0.8)),
    aggression: step(clamp(0.5 + (body - 77) / 50, 0.35, 0.7)),
  };
}

/* ------------------------------------------------------------------ */
/* Custom line-ups                                                     */
/* ------------------------------------------------------------------ */

/** what a player changed in his team; everything is optional and completed by the best choice */
export interface CustomLineup {
  lineup?: Partial<Record<Pos, string>>;
  /** ids of the 16 players of the match sheet */
  squad?: readonly string[];
  captain?: string;
  sevenShooter?: string;
  tactics?: Partial<Tactics>;
}

export interface LineupIssue {
  code: 'missing' | 'unknown' | 'twice' | 'absent' | 'goal' | 'position' | 'keepers' | 'squad';
  /** an error is repaired by buildTeam, a warning is only a bad idea */
  level: 'error' | 'warning';
  pos?: Pos;
  pid?: string;
  /** short French sentence for the screen */
  text: string;
}

/** problems of a custom line-up, errors first; an empty list = everything is fine */
export function checkLineup(db: Database, team: TeamData, custom: CustomLineup, out: readonly string[] = []): LineupIssue[] {
  const roster = new Map(rosterOf(db, team).map((p) => [p.pid, p]));
  const issues: LineupIssue[] = [];
  const seen = new Set<string>();
  const name = (pid: string) => roster.get(pid)?.data.label ?? 'Ce joueur';
  for (const pos of POSITIONS) {
    const pid = custom.lineup?.[pos];
    const place = POS_LABEL[pos].name.toLowerCase();
    if (!pid) { issues.push({ code: 'missing', level: 'error', pos, text: `Il manque un joueur au poste de ${place}.` }); continue; }
    const p = roster.get(pid);
    if (!p) { issues.push({ code: 'unknown', level: 'error', pos, pid, text: `Le joueur choisi au poste de ${place} n’est plus dans l’équipe.` }); continue; }
    if (seen.has(pid)) { issues.push({ code: 'twice', level: 'error', pos, pid, text: `${name(pid)} est placé à deux postes.` }); continue; }
    seen.add(pid);
    if (out.includes(pid)) issues.push({ code: 'absent', level: 'error', pos, pid, text: `${name(pid)} ne peut pas jouer ce match.` });
    else if ((pos === 'GK') !== isKeeper(p)) {
      issues.push({ code: 'goal', level: 'warning', pos, pid, text: pos === 'GK' ? `${name(pid)} n’est pas gardien.` : `${name(pid)} est gardien, pas joueur de champ.` });
    } else if (positionPenalty(p.data, pos) > 3) {
      issues.push({ code: 'position', level: 'warning', pos, pid, text: `${name(pid)} n’est pas à son poste (−${positionPenalty(p.data, pos)}).` });
    }
  }
  if (custom.squad) {
    const known = custom.squad.filter((pid, i, all) => roster.has(pid) && all.indexOf(pid) === i);
    if (known.length > RULES.maxSquad) issues.push({ code: 'squad', level: 'error', text: `La feuille de match est limitée à ${RULES.maxSquad} joueurs.` });
    else if (known.length < Math.min(RULES.maxSquad, roster.size)) issues.push({ code: 'squad', level: 'warning', text: `La feuille de match compte ${known.length} joueurs sur ${RULES.maxSquad}.` });
    if (known.filter((pid) => isKeeper(roster.get(pid)!)).length < 2) issues.push({ code: 'keepers', level: 'warning', text: 'Prévoyez deux gardiens.' });
    for (const pos of POSITIONS) {
      const pid = custom.lineup?.[pos];
      if (pid && roster.has(pid) && !known.includes(pid)) issues.push({ code: 'squad', level: 'error', pos, pid, text: `${name(pid)} n’est pas sur la feuille de match.` });
    }
  }
  return issues.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
}

/** keeps every valid choice of the player and fills the rest with the best players available */
export function repairLineup(players: readonly SquadPlayer[], custom: CustomLineup): { lineup: Record<Pos, string>; squad: SquadPlayer[] } {
  const known = new Set(players.map((p) => p.pid));
  const keep: Partial<Record<Pos, string>> = {};
  const used = new Set<string>();
  for (const pos of POSITIONS) {
    const pid = custom.lineup?.[pos];
    if (pid && known.has(pid) && !used.has(pid)) { keep[pos] = pid; used.add(pid); }
  }
  // holes are filled by players of the chosen match sheet when it is large enough
  const sheet = new Set(custom.squad ?? []);
  const chosen = players.filter((p) => sheet.has(p.pid) || used.has(p.pid));
  const enough = chosen.length >= 7 && (keep.GK !== undefined || chosen.some(isKeeper));
  const lineup = bestSeven(enough ? chosen : players, keep);
  return { lineup, squad: bestSquad(players, lineup, custom.squad ?? []) };
}

/* ------------------------------------------------------------------ */
/* Team of a match                                                     */
/* ------------------------------------------------------------------ */

export function teamOf(db: Database, id: string): TeamData {
  const team = db.teams.find((t) => t.id === id);
  if (!team) throw new Error(`unknown team: ${id}`);
  return team;
}

/** state of the players on the day of the match */
export interface Condition {
  /** ids of players who cannot play (suspended, already in the other team) */
  out?: readonly string[];
  /** rating points lost by tired players */
  tired?: Readonly<Record<string, number>>;
}

export interface TeamOptions extends CustomLineup, Condition {
  kit?: Kit;
  gkKit?: Kit;
}

/** the same player with tired legs: slower and less powerful, and a lower general rating */
function weary(p: SquadPlayer, points: number): SquadPlayer {
  const a = { ...p.data.a } as Record<string, number>;
  for (const key of ['vit', 'acc', 'det', 'pui', 'ref']) if (key in a) a[key] = Math.max(1, a[key] - points);
  a.end = Math.max(1, a.end - 2 * points);
  return { ...p, data: { ...p.data, ovr: Math.max(1, p.data.ovr - points), a: a as unknown as PlayerData['a'] } };
}

/** the team that enters the match; custom choices are repaired when they are not possible */
export function buildTeam(db: Database, id: string, options: TeamOptions = {}): TeamSetup {
  const team = teamOf(db, id);
  const all = rosterOf(db, team).map((p) => (options.tired?.[p.pid] ? weary(p, options.tired[p.pid]) : p));
  const out = new Set(options.out ?? []);
  let players = all.filter((p) => !out.has(p.pid));
  // never forfeit: with too many absent players everybody may play
  if (players.length < 7 || !players.some(isKeeper)) players = all;
  const { lineup, squad } = repairLineup(players, options);
  const inSquad = (pid: string | undefined) => (pid && squad.some((p) => p.pid === pid) ? pid : undefined);
  return {
    team,
    kit: options.kit ?? team.kits.home,
    gkKit: options.gkKit ?? team.kits.gk,
    squad,
    lineup,
    captain: inSquad(options.captain) ?? chooseCaptain(squad, lineup),
    sevenShooter: inSquad(options.sevenShooter) ?? chooseSevenShooter(squad, lineup),
    tactics: { ...defaultTactics(team, squad, lineup), ...options.tactics },
  };
}

/** team chosen in a menu */
export interface TeamChoice extends CustomLineup, Condition {
  id: string;
  kit?: KitWish;
}

/** both teams of a match, with kits that cannot be mixed up and no player on both sides (a club against a national team) */
export function buildTeams(db: Database, home: TeamChoice, away: TeamChoice): [TeamSetup, TeamSetup] {
  if (home.id === away.id) throw new Error(`a team cannot play against itself: ${home.id}`);
  const kits = chooseKits(teamOf(db, home.id), teamOf(db, away.id), [home.kit ?? 'auto', away.kit ?? 'auto']);
  const first = buildTeam(db, home.id, { ...home, kit: kits.field[0], gkKit: kits.keeper[0] });
  const shared = first.squad.map((p) => p.pid);
  const second = buildTeam(db, away.id, { ...away, out: [...(away.out ?? []), ...shared], kit: kits.field[1], gkKit: kits.keeper[1] });
  return [first, second];
}

/* ------------------------------------------------------------------ */
/* Level of a team                                                     */
/* ------------------------------------------------------------------ */

export interface TeamLevel { ovr: number; att: number; def: number; gk: number; }

/** average level on court: six players of the starting seven, then the bench */
function fieldLevel(squad: readonly SquadPlayer[], lineup: Record<Pos, string>): number {
  const byId = new Map(squad.map((p) => [p.pid, p]));
  const starters = FIELD_POSITIONS.map((pos) => ratingAt(byId.get(lineup[pos])!.data, pos));
  const ids = new Set(Object.values(lineup));
  const bench = squad.filter((p) => !ids.has(p.pid) && !isKeeper(p)).map((p) => p.data.ovr).sort((a, b) => b - a).slice(0, 6);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const first = mean(starters);
  return bench.length ? 0.72 * first + 0.28 * mean(bench) : first - 2;
}

const keeperLevel = (setup: Pick<TeamSetup, 'squad' | 'lineup'>) =>
  ratingAt(setup.squad.find((p) => p.pid === setup.lineup.GK)!.data, 'GK');

/**
 * Level of a team as it is lined up, on the scale of `TeamData.ratings`: equal to these ratings for the usual line-up, lower when
 * players are missing or out of position. One decimal.
 */
export function levelOf(db: Database, setup: TeamSetup): TeamLevel {
  const { ratings } = setup.team;
  const roster = rosterOf(db, setup.team);
  const lineup = bestSeven(roster);
  const usual = { squad: bestSquad(roster, lineup), lineup };
  const field = fieldLevel(setup.squad, setup.lineup) - fieldLevel(usual.squad, usual.lineup);
  const goal = keeperLevel(setup) - keeperLevel(usual);
  const one = (v: number) => Math.round(clamp(v, 1, 99) * 10) / 10;
  return { ovr: one(ratings.ovr + 0.8 * field + 0.2 * goal), att: one(ratings.att + field), def: one(ratings.def + field), gk: one(ratings.gk + goal) };
}
