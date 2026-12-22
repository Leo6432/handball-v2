/**
 * Description of the match chosen in the lobby. It travels as places in the lists of the database (short, and impossible to
 * fill with anything else than real teams and players); every device builds the same MatchConfig from it.
 */
import type { OnlineSetup, OnlineTeam } from '../shared/contracts';
import { POSITIONS } from '../shared/court';
import { RULES } from '../shared/constants';
import { clamp } from '../shared/math';
import { hash } from '../shared/rng';
import type { Controller, Database, MatchConfig, Pos, Side, Tactics, TeamData } from '../shared/types';
import { onlineConfig } from '../modes/config';

const DEFENCES: readonly Tactics['defence'][] = ['6-0', '5-1', '3-2-1', '4-2', 'man'];
const PLAYS: readonly Tactics['play'][] = ['auto', 'circulation', 'croise', 'ecran', 'rentree', 'isolation', 'kempa'];

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const number = (v: unknown, low: number, high: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, low, high) : null);

/** teams, squads and ratings known by this device: people can only play together when it is the same on all devices */
export function fingerprint(db: Database): string {
  return hash(`${db.version}|${db.season}|${db.teams.map((t) => `${t.id}:${t.roster.map((r) => `${r.p}#${r.num}=${db.players[r.p]?.ovr ?? 0}`).join()}`).join(';')}`).toString(36);
}

/** wishes about tactics that come from a menu or from another device: only known values stay */
export function cleanTactics(value: unknown): Partial<Tactics> {
  const v = record(value), out: Partial<Tactics> = {};
  if (DEFENCES.includes(v.defence as Tactics['defence'])) out.defence = v.defence as Tactics['defence'];
  if (PLAYS.includes(v.play as Tactics['play'])) out.play = v.play as Tactics['play'];
  const tempo = number(v.tempo, 0, 1), aggression = number(v.aggression, 0, 1);
  if (tempo !== null) out.tempo = Math.round(tempo * 100) / 100;
  if (aggression !== null) out.aggression = Math.round(aggression * 100) / 100;
  if (typeof v.sevenVsSix === 'boolean') out.sevenVsSix = v.sevenVsSix;
  return out;
}

/** a team chosen in a menu or received; null when it does not exist. Wrong line-ups are forgotten: the usual one is used. */
export function cleanTeam(db: Database, value: unknown): OnlineTeam | null {
  const v = record(value), team = db.teams.find((t) => t.id === v.id);
  if (!team) return null;
  const out: OnlineTeam = { id: team.id, kit: v.kit === 'away' ? 'away' : 'home' };
  const mine = new Set(team.roster.map((r) => r.p));
  const lineup = record(v.lineup), seven = POSITIONS.map((p) => lineup[p]);
  if (seven.every((p) => typeof p === 'string' && mine.has(p)) && new Set(seven).size === 7) {
    out.lineup = Object.fromEntries(POSITIONS.map((p, i) => [p, seven[i]])) as Record<Pos, string>;
  }
  if (Array.isArray(v.squad)) {
    const squad = [...new Set(v.squad.slice(0, 60).filter((p): p is string => typeof p === 'string' && mine.has(p)))].slice(0, RULES.maxSquad);
    if (squad.length >= 7) out.squad = squad;
  }
  const tactics = cleanTactics(v.tactics);
  if (Object.keys(tactics).length) out.tactics = tactics;
  return out;
}

/** every wrong part of `value` is replaced by the one of `base` */
export function cleanSetup(db: Database, value: unknown, base: OnlineSetup): OnlineSetup {
  const v = record(value), teams = Array.isArray(v.teams) ? v.teams : [];
  return {
    seed: (number(v.seed, 0, 0xffffffff) ?? base.seed) >>> 0,
    teams: [cleanTeam(db, teams[0]) ?? base.teams[0], cleanTeam(db, teams[1]) ?? base.teams[1]],
    halfSeconds: Math.round(number(v.halfSeconds, 60, 1800) ?? base.halfSeconds),
    difficulty: Math.round(number(v.difficulty, 0, 4) ?? base.difficulty) as OnlineSetup['difficulty'],
    knockout: typeof v.knockout === 'boolean' ? v.knockout : base.knockout,
  };
}

/** a setup that this device can certainly play, whatever it received */
export function safeSetup(db: Database): OnlineSetup {
  const [a, b] = db.teams;
  return { seed: 1, teams: [{ id: a.id, kit: 'home' }, { id: (b ?? a).id, kit: 'away' }], halfSeconds: 300, difficulty: 2, knockout: false };
}

/* ---------------- short form for the network ---------------- */

export interface WireTeam { i: string; k: 0 | 1; l?: number[]; q?: number[]; t?: Partial<Tactics>; }
export interface WireSetup { s: number; h: number; d: number; o: 0 | 1; t: [WireTeam, WireTeam]; }

export function packTeam(db: Database, t: OnlineTeam): WireTeam {
  const roster = db.teams.find((x) => x.id === t.id)?.roster ?? [];
  const place = (pid: string) => roster.findIndex((r) => r.p === pid);
  return {
    i: t.id, k: t.kit === 'away' ? 1 : 0,
    ...(t.lineup ? { l: POSITIONS.map((p) => place(t.lineup![p])) } : {}), ...(t.squad ? { q: t.squad.map(place) } : {}), ...(t.tactics ? { t: t.tactics } : {}),
  };
}

export function unpackTeam(db: Database, value: unknown): OnlineTeam | null {
  const v = record(value), team: TeamData | undefined = db.teams.find((x) => x.id === v.i);
  if (!team) return null;
  const pid = (n: unknown) => (typeof n === 'number' ? team.roster[n]?.p : undefined);
  const l = Array.isArray(v.l) ? v.l : null, q = Array.isArray(v.q) ? v.q.slice(0, 60) : null;
  return cleanTeam(db, {
    id: v.i, kit: v.k === 1 ? 'away' : 'home', lineup: l && Object.fromEntries(POSITIONS.map((p, i) => [p, pid(l[i])])), squad: q?.map(pid), tactics: v.t,
  });
}

export const packSetup = (db: Database, s: OnlineSetup): WireSetup => ({
  s: s.seed, h: s.halfSeconds, d: s.difficulty, o: s.knockout ? 1 : 0, t: [packTeam(db, s.teams[0]), packTeam(db, s.teams[1])],
});

export function unpackSetup(db: Database, value: unknown, base: OnlineSetup): OnlineSetup {
  const v = record(value), t = Array.isArray(v.t) ? v.t : [];
  return cleanSetup(db, { seed: v.s, halfSeconds: v.h, difficulty: v.d, knockout: v.o === 1, teams: [unpackTeam(db, t[0]), unpackTeam(db, t[1])] }, base);
}

/* ---------------- match ---------------- */

/** line-ups and squads written down: the guests do not have to guess them */
export function completeSetup(setup: OnlineSetup, config: MatchConfig): OnlineSetup {
  const team = (side: Side): OnlineTeam => ({
    ...setup.teams[side], lineup: { ...config.teams[side].lineup }, squad: config.teams[side].squad.map((s) => s.pid), tactics: { ...config.teams[side].tactics },
  });
  return { ...setup, teams: [team(0), team(1)] };
}

export const buildConfig = (db: Database, setup: OnlineSetup, people: readonly Controller[]): MatchConfig => onlineConfig(db, setup, people);

/** the same on all devices when they are about to show the same match */
export function configKey(c: MatchConfig): string {
  return hash(c.teams.map((t) => `${t.team.id}:${t.squad.map((s) => `${s.pid}#${s.num}`).sort().join()}:${POSITIONS.map((p) => t.lineup[p]).join()}`).join('|')).toString(36);
}
