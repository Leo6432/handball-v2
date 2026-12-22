/** Numbers of the half-time and full-time panels, computed from the statistics of the match. Pure, see tests/hud/figures.test.ts. */
import type { MatchConfig, MatchStats, PlayerStats, ShotZone, Side, TeamStats } from '../../shared/types';
import { NB } from '../lib/format';

/** share as a whole percentage, null when there is nothing to divide */
export const percent = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 100) : null);
const pc = (v: number | null) => (v === null ? '–' : `${v}${NB}%`);

export interface Duel {
  id: string;
  label: string;
  /** texts shown on both sides */
  a: string;
  b: string;
  /** values compared by the two bars, same unit */
  va: number;
  vb: number;
  /** a smaller number is better (balls lost, minutes on the bench) */
  less?: boolean;
}

/** shots on goal that the goalkeepers of a side had to face: his saves and the goals of the others */
const faced = (own: TeamStats, foe: TeamStats) => own.saves + foe.goals;

export function duels(stats: MatchStats): Duel[] {
  const [a, b] = stats.teams;
  const plain = (id: string, label: string, va: number, vb: number, less = false): Duel => ({ id, label, a: String(va), b: String(vb), va, vb, less });
  const rate = (id: string, label: string, x: number | null, y: number | null): Duel => ({ id, label, a: pc(x), b: pc(y), va: x ?? 0, vb: y ?? 0 });
  const ratio = (id: string, label: string, [g1, s1]: [number, number], [g2, s2]: [number, number]): Duel => ({ id, label, a: `${g1}/${s1}`, b: `${g2}/${s2}`, va: g1, vb: g2 });
  const held = a.possession + b.possession;
  return [
    ratio('shots', 'Buts / tirs', [a.goals, a.shots], [b.goals, b.shots]),
    rate('rate', 'Réussite au tir', percent(a.goals, a.shots), percent(b.goals, b.shots)),
    { ...plain('saves', 'Arrêts', a.saves, b.saves), a: withRate(a.saves, faced(a, b)), b: withRate(b.saves, faced(b, a)) },
    ratio('seven', `Jets de 7${NB}m`, [a.sevenGoals, a.sevenShots], [b.sevenGoals, b.sevenShots]),
    plain('fast', 'Buts en contre-attaque', a.fastBreakGoals, b.fastBreakGoals),
    plain('lost', 'Ballons perdus', a.turnovers, b.turnovers, true),
    plain('steals', 'Interceptions', a.steals, b.steals),
    plain('blocks', 'Contres', a.blocks, b.blocks),
    plain('two', 'Exclusions', a.twoMin, b.twoMin, true),
    rate('ball', 'Possession', percent(a.possession, held), held > 0 ? 100 - percent(a.possession, held)! : null),
  ];
}
const withRate = (saves: number, all: number) => (all > 0 ? `${saves} (${percent(saves, all)}${NB}%)` : String(saves));

/** zones drawn on the small court; the 7 m throw has its own place, the fast break is not a place of the attack */
export interface ZoneFigure { zone: ShotZone; label: string; goals: number; shots: number; rate: number | null; }
const ZONE_LABEL: Record<ShotZone, string> = { aile: 'Aile', six: `6${NB}m`, neuf: `9${NB}m`, sept: `7${NB}m`, contre: 'Contre-attaque', loin: 'Très loin' };
export function zones(t: TeamStats): ZoneFigure[] {
  return (['aile', 'six', 'neuf', 'sept', 'contre'] as ShotZone[]).map((zone) => {
    // a throw from very far is drawn with those of 9 m
    const far = zone === 'neuf' ? t.byZone.loin : null;
    const goals = t.byZone[zone].goals + (far?.goals ?? 0), shots = t.byZone[zone].shots + (far?.shots ?? 0);
    return { zone, label: ZONE_LABEL[zone], goals, shots, rate: percent(goals, shots) };
  });
}

export interface Performer {
  pid: string;
  side: Side;
  num: number;
  name: string;
  keeper: boolean;
  stats: PlayerStats;
}

/** everybody who played, best mark first */
export function performers(config: MatchConfig, stats: MatchStats): Performer[] {
  const list: Performer[] = [];
  config.teams.forEach((t, side) => {
    for (const p of t.squad) {
      const s = stats.players[p.pid];
      if (s && (s.time > 0 || s.goals > 0 || s.saves > 0)) list.push({ pid: p.pid, side: side as Side, num: p.num, name: p.data.label, keeper: p.data.pos === 'GK', stats: s });
    }
  });
  return list.sort((x, y) => y.stats.note - x.stats.note || y.stats.goals + y.stats.saves - x.stats.goals - x.stats.saves || y.stats.time - x.stats.time);
}

/** what a player did, in one short line: « 7 buts sur 9, 3 passes » or « 12 arrêts, 36 % » */
export function deeds(s: PlayerStats, keeper: boolean): string {
  const n = (v: number, one: string, many = `${one}s`) => `${v}${NB}${v >= 2 ? many : one}`;
  if (keeper && s.faced > 0) return `${n(s.saves, 'arrêt')}, ${percent(s.saves, s.faced)}${NB}%`;
  const list: string[] = [];
  if (s.shots > 0) list.push(`${n(s.goals, 'but')} sur ${s.shots}`);
  if (s.assists > 0) list.push(`${n(s.assists, 'passe')} décisive${s.assists >= 2 ? 's' : ''}`);
  if (s.steals > 0 && list.length < 3) list.push(n(s.steals, 'interception'));
  if (s.blocks > 0 && list.length < 3) list.push(n(s.blocks, 'contre'));
  if (!list.length) list.push(`${Math.max(1, Math.round(s.time / 60))}${NB}min de jeu`);
  return list.slice(0, 3).join(', ');
}

export const mark = (note: number) => note.toFixed(1).replace('.', ',');

/** lead of the home team after each goal, as steps: one point at each change, with the time in seconds */
export interface LeadStep { t: number; lead: number; score: [number, number]; pid: string; }
export const leads = (stats: MatchStats): LeadStep[] => stats.timeline.map((g) => ({ t: g.t, lead: g.score[0] - g.score[1], score: g.score, pid: g.pid }));

/** best series without an answer: « 5 buts de suite » */
export function bestRun(stats: MatchStats): { side: Side; goals: number } | null {
  let best: { side: Side; goals: number } | null = null;
  let side: Side = 0, run = 0, before: [number, number] = [0, 0];
  for (const g of stats.timeline) {
    const s: Side = g.score[0] > before[0] ? 0 : 1;
    run = s === side ? run + 1 : 1;
    side = s;
    before = g.score;
    if (!best || run > best.goals) best = { side, goals: run };
  }
  return best && best.goals >= 3 ? best : null;
}

/** biggest lead of each side */
export function biggestLeads(stats: MatchStats): [number, number] {
  let a = 0, b = 0;
  for (const g of stats.timeline) { a = Math.max(a, g.score[0] - g.score[1]); b = Math.max(b, g.score[1] - g.score[0]); }
  return [a, b];
}
