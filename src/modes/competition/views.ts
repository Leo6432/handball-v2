/**
 * What the screens show: names in French, tables, brackets, rankings of the players, best teams, trophies.
 * Everything is computed from the results; keep the value while the competition does not change (about a millisecond for a whole season).
 */
import { POSITIONS } from '../../shared/court';
import type { Database, PlayerStats, Pos } from '../../shared/types';
import { BRONZE, FINAL } from './formats';
import { findGroup, findTie, fixturesOf, fixturesOfDay, groupOver, isOver, readSlot, sheetsOf, tableOf, tieFixtures, aggregate } from './state';
import type { TableRow } from './table';
import type { BestPlayer, Competition, Fixture, FormatId, Stage, Tie, TieStage } from './types';

/* ---------------- names ---------------- */

/** '1er', '2e' */
export const ordinal = (n: number) => (n === 1 ? '1er' : `${n}e`);

const stageOf = (s: Competition, id: string): Stage | undefined => s.stages.find((x) => x.id === id);
const league = (s: Competition) => s.format === 'league' || s.format === 'starligue';

/** place in words, for a match whose teams are not known yet: « 1er du groupe A », « Vainqueur quart de finale 1 » */
export function slotLabel(s: Competition, slot: string, stage?: Stage): string {
  const at = readSlot(slot, stage);
  if (at.kind === 'draw') return 'Tirage au sort';
  if (at.kind === 'rank') return at.group === 'L' ? `${ordinal(at.rank)} de la saison` : `${ordinal(at.rank)} du groupe ${at.group}`;
  const name = findTie(s, at.tie)?.name ?? at.tie;
  return `${at.kind === 'winner' ? 'Vainqueur' : 'Perdant'} ${name.charAt(0).toLowerCase()}${name.slice(1)}`;
}

/** name of a match: « Journée 12 », « Groupe A, journée 2 », « Quart de finale 1, match retour », « Finale » */
export function roundName(s: Competition, f: Fixture): string {
  const tie = findTie(s, f.of);
  if (tie) return tie.legs === 2 ? `${tie.name}, match ${f.leg === 1 ? 'aller' : 'retour'}` : tie.name;
  const group = findGroup(s, f.of)?.group, day = s.days[f.day].name;
  if (!group?.name) return day;
  return `${group.name}, ${day.charAt(0).toLowerCase()}${day.slice(1)}`;
}

/* ---------------- calendar ---------------- */

export interface DayView { index: number; name: string; short: string; stage: string; from: string; to: string; fixtures: Fixture[]; over: boolean; }

/** a match day with its matches, by date */
export function dayView(s: Competition, index: number): DayView {
  const day = s.days[index];
  return {
    index, name: day.name, short: day.short, stage: stageOf(s, day.stage)?.name ?? '', from: day.from, to: day.to, over: index < s.day,
    fixtures: fixturesOfDay(s, index).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id)),
  };
}

/** every match day, for the calendar */
export const calendarView = (s: Competition): DayView[] => s.days.map((_, i) => dayView(s, i));

/* ---------------- tables ---------------- */

export interface GroupView {
  id: string;
  /** 'Groupe A', '' for a league */
  name: string;
  rows: TableRow[];
  /** places whose team is not known yet, in words */
  waiting: string[];
  over: boolean;
}

/** tables of a stage; of the stage being played when absent (the last one that has groups) */
export function groupsView(s: Competition, stageId?: string): GroupView[] {
  const current = s.days[Math.min(s.day, s.days.length - 1)].stage;
  const index = s.stages.findIndex((x) => x.id === (stageId ?? current));
  const stage = s.stages.slice(0, index + 1).reverse().find((x) => x.kind === 'groups');
  if (stage?.kind !== 'groups') return [];
  return stage.groups.map((g) => ({
    id: g.id, name: g.name, rows: tableOf(s, g.id), over: groupOver(s, g.id),
    waiting: g.teams.flatMap((t, i) => (t === null && g.slots ? [slotLabel(s, g.slots[i], stage)] : [])),
  }));
}

/* ---------------- brackets ---------------- */

export interface BracketTeam {
  team: string | null;
  /** words when the team is not known yet */
  label: string;
  /** goals of each match played, in order */
  scores: number[];
  /** both legs together */
  total: number;
  /** seven metre throws */
  throws?: number;
  won: boolean;
}

export interface BracketTie { id: string; name: string; teams: [BracketTeam, BracketTeam]; fixtures: Fixture[]; over: boolean; }
export interface Bracket { name: string; rounds: { name: string; ties: BracketTie[] }[]; }

/** the knock-out part, column by column; two brackets for the French play-offs (« Titre », « Europe ») */
export function bracketView(s: Competition): Bracket[] {
  const out: Bracket[] = [];
  for (const stage of s.stages) {
    if (stage.kind !== 'ties') continue;
    for (const tie of stage.ties) {
      let bracket = out.find((b) => b.name === tie.bracket);
      if (!bracket) out.push((bracket = { name: tie.bracket, rounds: [] }));
      let round = bracket.rounds.find((r) => r.name === tie.round);
      if (!round) bracket.rounds.push((round = { name: tie.round, ties: [] }));
      round.ties.push(tieView(s, tie, stage));
    }
  }
  return out;
}

function tieView(s: Competition, tie: Tie, stage: TieStage): BracketTie {
  const fixtures = tieFixtures(s, tie), total = aggregate(s, tie);
  const played = fixtures.filter((f) => f.result);
  const side = (i: 0 | 1): BracketTeam => {
    const team = tie.teams[i];
    const mine = (f: Fixture) => (f.home === team ? 0 : 1);
    const last = played.find((f) => f.result!.shootout);
    return {
      team, label: team ? '' : slotLabel(s, tie.slots[i], stage), scores: played.map((f) => f.result!.score[mine(f)]), total: total[i],
      ...(last ? { throws: last.result!.shootout![mine(last)] } : {}), won: !!tie.winner && tie.winner === team,
    };
  };
  return { id: tie.id, name: tie.name, teams: [side(0), side(1)], fixtures, over: !!tie.winner };
}

/* ---------------- players ---------------- */

export interface PlayerTotals {
  pid: string;
  team: string;
  matches: number;
  minutes: number;
  goals: number;
  shots: number;
  sevenGoals: number;
  sevenShots: number;
  assists: number;
  steals: number;
  blocks: number;
  turnovers: number;
  saves: number;
  faced: number;
  yellow: number;
  twoMin: number;
  red: number;
  /** average note out of 10 */
  note: number;
  /** times man of the match */
  mvp: number;
}

export interface PlayerFilter { team?: string; stage?: string; day?: number; }

/** the same totals serve several rankings of a screen; a competition never changes, a new one replaces it */
const totalsOf = new WeakMap<Competition, Map<string, readonly PlayerTotals[]>>();

/** totals of every player who has played, in no special order */
export function playerTotals(s: Competition, filter: PlayerFilter = {}): readonly PlayerTotals[] {
  const key = `${filter.team ?? ''}|${filter.stage ?? ''}|${filter.day ?? ''}`;
  let known = totalsOf.get(s);
  if (!known) totalsOf.set(s, (known = new Map()));
  let totals = known.get(key);
  if (!totals) known.set(key, (totals = addUp(s, filter)));
  return totals;
}

function addUp(s: Competition, filter: PlayerFilter): PlayerTotals[] {
  const all = new Map<string, PlayerTotals>();
  const add = (team: string, p: PlayerStats, mvp: boolean) => {
    const key = `${team} ${p.pid}`;
    let t = all.get(key);
    if (!t) {
      t = {
        pid: p.pid, team, matches: 0, minutes: 0, goals: 0, shots: 0, sevenGoals: 0, sevenShots: 0, assists: 0, steals: 0, blocks: 0, turnovers: 0, saves: 0,
        faced: 0, yellow: 0, twoMin: 0, red: 0, note: 0, mvp: 0,
      };
      all.set(key, t);
    }
    t.matches++; t.minutes += p.time / 60; t.goals += p.goals; t.shots += p.shots; t.sevenGoals += p.sevenGoals; t.sevenShots += p.sevenShots;
    t.assists += p.assists; t.steals += p.steals; t.blocks += p.blocks; t.turnovers += p.turnovers; t.saves += p.saves; t.faced += p.faced;
    t.yellow += p.yellow; t.twoMin += p.twoMin; t.red += p.red; t.note += p.note; t.mvp += mvp ? 1 : 0;
  };
  for (const f of s.fixtures) {
    if (!f.result || (filter.day !== undefined && f.day !== filter.day) || (filter.stage && s.days[f.day].stage !== filter.stage)) continue;
    if (filter.team && f.home !== filter.team && f.away !== filter.team) continue;
    sheetsOf(s, f).forEach((list, side) => {
      const team = side ? f.away! : f.home!;
      if (!filter.team || filter.team === team) for (const p of list) add(team, p, f.result!.mvp === p.pid);
    });
  }
  for (const t of all.values()) t.note = Math.round((10 * t.note) / t.matches) / 10;
  return [...all.values()];
}

export type RankingKey = 'goals' | 'assists' | 'saves' | 'saveRate' | 'steals' | 'blocks' | 'twoMin' | 'note' | 'mvp';

export const RANKINGS: readonly { key: RankingKey; label: string }[] = [
  { key: 'goals', label: 'Buteurs' }, { key: 'assists', label: 'Passeurs' }, { key: 'saveRate', label: 'Gardiens' }, { key: 'steals', label: 'Interceptions' },
  { key: 'blocks', label: 'Contres' }, { key: 'note', label: 'Notes' }, { key: 'twoMin', label: 'Exclusions' },
];

export const saveRate = (p: Pick<PlayerTotals, 'saves' | 'faced'>) => (p.faced ? p.saves / p.faced : 0);

/**
 * Best players first. `note` only counts players who took part in half of the matches of their team, `saveRate` the goalkeepers who faced
 * almost a third of the shots received by their team.
 */
export function ranking(s: Competition, key: RankingKey, limit = 20, filter: PlayerFilter = {}): PlayerTotals[] {
  const totals = playerTotals(s, filter);
  const matches = new Map<string, number>(), faced = new Map<string, number>();
  for (const p of totals) {
    matches.set(p.team, Math.max(matches.get(p.team) ?? 0, p.matches));
    faced.set(p.team, (faced.get(p.team) ?? 0) + p.faced);
  }
  const enough = (p: PlayerTotals) => (key === 'saveRate' ? p.faced >= 0.3 * faced.get(p.team)! : key === 'note' ? 2 * p.matches >= matches.get(p.team)! : true);
  const value = (p: PlayerTotals) => (key === 'saveRate' ? saveRate(p) : p[key]);
  // same number of goals: fewer matches first, then fewer shots
  const second = (p: PlayerTotals) => (key === 'saveRate' ? p.saves : key === 'goals' ? -p.matches * 1000 - p.shots : p.goals + p.saves);
  return totals.filter((p) => enough(p) && value(p) > 0)
    .sort((a, b) => value(b) - value(a) || second(b) - second(a) || (a.pid < b.pid ? -1 : 1)).slice(0, limit);
}

export const topScorers = (s: Competition, limit = 20, filter?: PlayerFilter) => ranking(s, 'goals', limit, filter);
export const topKeepers = (s: Competition, limit = 10, filter?: PlayerFilter) => ranking(s, 'saveRate', limit, filter);

/* ---------------- best teams ---------------- */

/** the seven best players by position: of a match day, or of the whole competition when `day` is absent */
export function bestTeam(db: Database, s: Competition, day?: number): BestPlayer[] {
  const totals = playerTotals(s, day === undefined ? {} : { day });
  const most = totals.reduce((m, p) => Math.max(m, p.matches), 0);
  // over a season a great average counts, and so does playing every week in a team that goes far
  const value = (p: PlayerTotals) => p.note + (day === undefined ? (2.5 * p.matches) / most : 0) + (p.goals + p.saves) / (100 * p.matches);
  return POSITIONS.flatMap((pos) => {
    const list = totals.filter((p) => db.players[p.pid]?.pos === pos && (day !== undefined || 3 * p.matches >= most))
      .sort((a, b) => value(b) - value(a) || (a.pid < b.pid ? -1 : 1));
    const p = list[0];
    return p ? [{ pid: p.pid, team: p.team, pos: pos as Pos, note: p.note, goals: p.goals, saves: p.saves }] : [];
  });
}

/* ---------------- end of the competition ---------------- */

/** champion, runner-up and third (when there is a match for it); empty before the end */
export function podium(s: Competition): string[] {
  if (!isOver(s)) return [];
  const final = findTie(s, FINAL), third = findTie(s, BRONZE);
  if (!final) return tableOf(s, 'L').slice(0, 3).map((r) => r.team);
  const loser = (t: Tie) => t.teams.find((x) => x !== t.winner)!;
  return [final.winner!, loser(final), ...(third?.winner ? [third.winner] : [])];
}

const TITLES: Record<string, string> = { starligue: 'Champion de France', hbl: 'Champion d’Allemagne', ehfcl: 'Vainqueur de la Ligue des champions', wc2027: 'Champion du monde' };
const titleOf = (s: Competition) => TITLES[s.league] ?? 'Champion';
const MEDALS: Record<FormatId, [string, string]> = {
  league: ['Vice-champion', '3e du championnat'], starligue: ['Finaliste des play-offs', 'Demi-finaliste'],
  ehfcl: ['Finaliste de la Ligue des champions', '3e de la Ligue des champions'], worlds: ['Médaille d’argent', 'Médaille de bronze'],
};

export interface OutcomeView {
  /** 'in': still has a chance or a match to play; 'out': finished for this team; 'champion' */
  state: 'in' | 'out' | 'champion';
  /** « 3e du championnat », « Quart de finaliste », « Champion du monde » */
  text: string;
}

/** where a team stands, during the competition and after it */
export function outcomeOf(s: Competition, team: string): OutcomeView {
  const [champion, second, third] = podium(s);
  if (team === champion) return { state: 'champion', text: titleOf(s) };
  if (team === second) return { state: 'out', text: MEDALS[s.format][0] };
  if (team === third && s.format !== 'starligue') return { state: 'out', text: MEDALS[s.format][1] };

  const ties = s.stages.flatMap((x) => (x.kind === 'ties' ? x.ties : [])).filter((t) => t.teams.includes(team));
  const tie = ties[ties.length - 1];
  if (tie) {
    if (!tie.winner) return { state: 'in', text: tie.name };
    if (tie.winner === team) {
      if (tie.id === 'EF') return { state: 'out', text: 'Qualifié pour une coupe d’Europe' };
      return { state: 'in', text: `Vainqueur ${tie.name.charAt(0).toLowerCase()}${tie.name.slice(1)}` };
    }
    // the loser of a semi-final may still play for the third place
    if (/^SF/.test(tie.id)) return findTie(s, BRONZE) ? { state: 'in', text: 'Match pour la 3e place' } : { state: 'out', text: 'Demi-finaliste' };
    const lost: Record<string, string> = { [BRONZE]: s.format === 'worlds' ? '4e du championnat du monde' : '4e de la Ligue des champions', EF: 'Finaliste des play-offs européens' };
    return { state: 'out', text: lost[tie.id] ?? (/^QF/.test(tie.id) ? 'Quart de finaliste' : 'Éliminé en play-offs') };
  }
  return groupOutcome(s, team);
}

function groupOutcome(s: Competition, team: string): OutcomeView {
  const stages = s.stages.filter((x) => x.kind === 'groups');
  for (const stage of stages.slice().reverse()) {
    const group = stage.groups.find((g) => g.teams.includes(team));
    if (!group) continue;
    const row = tableOf(s, group.id).find((r) => r.team === team);
    if (!row) break;
    const over = groupOver(s, group.id), qualified = !!row.zone && row.zone.tone !== 'out';
    if (league(s)) return { state: over && (!qualified || s.stages.length === 1) ? 'out' : 'in', text: `${ordinal(row.rank)} du championnat` };
    const place = `${ordinal(row.rank)} du groupe ${group.id}`;
    if (!over) return { state: 'in', text: place };
    return qualified ? { state: 'in', text: `Qualifié, ${place}` } : { state: 'out', text: `${stage.name}, ${place}` };
  }
  return { state: 'out', text: '' };
}

export interface Trophy {
  kind: 'champion' | 'second' | 'third' | 'scorer' | 'keeper' | 'player';
  /** « Champion de France », « Meilleur buteur » */
  name: string;
  team: string;
  pid?: string;
  /** goals of the best scorer, saves in percent of the best goalkeeper, average note of the best player */
  value?: number;
}

/** everything that is awarded once the competition is over; `team` = only the trophies of this team */
export function trophies(db: Database, s: Competition, team?: string): Trophy[] {
  const [champion, second, third] = podium(s);
  if (!champion) return [];
  const out: Trophy[] = [{ kind: 'champion', name: titleOf(s), team: champion }];
  if (second) out.push({ kind: 'second', name: MEDALS[s.format][0], team: second });
  if (third && s.format !== 'league') out.push({ kind: 'third', name: MEDALS[s.format][1], team: third });
  // the best goalkeeper went far enough in the competition
  const most = playerTotals(s).reduce((m, p) => Math.max(m, p.matches), 0);
  const scorer = topScorers(s, 1)[0], keeper = topKeepers(s, 200).find((p) => 2 * p.matches >= most);
  const player = bestTeam(db, s).sort((a, b) => b.note - a.note || (a.pid < b.pid ? -1 : 1))[0];
  if (scorer) out.push({ kind: 'scorer', name: 'Meilleur buteur', team: scorer.team, pid: scorer.pid, value: scorer.goals });
  if (keeper) out.push({ kind: 'keeper', name: 'Meilleur gardien', team: keeper.team, pid: keeper.pid, value: Math.round(100 * saveRate(keeper)) });
  if (player) out.push({ kind: 'player', name: 'Meilleur joueur', team: player.team, pid: player.pid, value: player.note });
  return team ? out.filter((t) => t.team === team) : out;
}

/** results of a team so far, the latest first */
export const lastMatches = (s: Competition, team: string, limit = 5) => fixturesOf(s, team).filter((f) => f.result).reverse().slice(0, limit);
