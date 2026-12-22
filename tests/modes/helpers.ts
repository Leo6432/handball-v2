/** Fictional database with the four competitions of the game (same ids and shapes as the real one), for the tests of src/modes. */
import { Rng, hash } from '../../src/shared/rng';
import type { Database, Kit, LeagueData, PlayerData, Pos, TeamData } from '../../src/shared/types';
import { sampleDatabase, samplePlayer } from '../fixtures/sample';

export const STARLIGUE = [
  'psg', 'nantes', 'montpellier', 'limoges', 'chambery', 'saint-raphael', 'toulouse', 'tremblay', 'aix', 'cesson-rennes', 'nimes', 'selestat',
  'dunkerque', 'chartres', 'saran', 'caen',
];
export const HBL = [
  'magdeburg', 'fuchse-berlin', 'flensburg', 'gummersbach', 'lemgo', 'kiel', 'melsungen', 'rhein-neckar-lowen', 'goppingen', 'hamburg',
  'hannover-burgdorf', 'stuttgart', 'bergischer-hc', 'eisenach', 'erlangen', 'wetzlar', 'balingen-weilstetten', 'bietigheim',
];
export const EHFCL: Record<string, string[]> = {
  A: ['veszprem', 'fuchse-berlin', 'porto', 'partizan'], B: ['plock', 'melsungen', 'nantes', 'vardar'], C: ['psg', 'aalborg', 'zagreb', 'celje'],
  D: ['sporting', 'gog', 'szeged', 'kristianstad'], E: ['barca', 'sah-aarhus', 'dinamo-bucuresti', 'montpellier'],
  F: ['magdeburg', 'kielce', 'kolstad', 'kriens-luzern'],
};
export const WORLDS: Record<string, string[]> = {
  A: ['ger', 'srb', 'tun', 'uru'], B: ['egy', 'ita', 'cpv', 'ksa'], C: ['cro', 'esp', 'chi', 'tur'], D: ['arg', 'fra', 'bra', 'kuw'],
  E: ['swe', 'nor', 'gre', 'qat'], F: ['por', 'fro', 'pol', 'alg'], G: ['den', 'slo', 'usa', 'ang'], H: ['isl', 'mkd', 'bhr', 'jpn'],
};
const FRENCH = new Set(STARLIGUE);
/** level of the best teams; the others are spread below in the order of their championship */
const LEVEL: Record<string, number> = {
  psg: 86, nantes: 84, montpellier: 83, magdeburg: 89, 'fuchse-berlin': 88, barca: 88, veszprem: 88, den: 91, fra: 88, ger: 87, swe: 86, cpv: 70, usa: 66, uru: 65,
};

/** 18 players: 2 or 3 goalkeepers, everything else doubled at least */
const ROSTER: Pos[] = ['GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV', 'GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV', 'LB', 'PV', 'CB', 'GK'];

const kit = (shirt: string, shorts: string, number: string): Kit => ({ shirt, shirt2: shirt, accent: number, shorts, socks: shirt, number, pattern: 'plain' });
const DARK = ['#0b1f4b', '#c8102e', '#0f7a4a', '#16181d', '#6a1b9a', '#d9480f', '#0b6e99', '#7d0a1d'];

export function makeTeam(id: string, level: number, players: Record<string, PlayerData>, kind: TeamData['kind'], country: string): TeamData {
  const rng = new Rng(hash(id));
  const dark = DARK[hash(id) % DARK.length];
  return {
    id, name: `${id} Handball`, short: id.slice(0, 14), abbr: id.slice(0, 3).toUpperCase(), kind, country, city: id, coach: 'Entraîneur fictif',
    arena: { name: `Salle de ${id}`, city: id, capacity: 4000 }, colors: [dark, '#ffffff'],
    kits: { home: kit(dark, dark, '#ffffff'), away: kit('#f5f7fa', '#f5f7fa', dark), gk: kit('#8bd13f', '#111111', '#111111'), gkAway: kit('#f2c21a', '#111111', '#111111') },
    ratings: { ovr: level, att: level, def: level, gk: level }, defence: (['6-0', '5-1', '6-0', '3-2-1'] as const)[hash(id) % 4],
    roster: ROSTER.map((pos, i) => {
      const p = `${id}-${i}`;
      players[p] = samplePlayer(p, pos, level + (i < 7 ? 1 : i < 14 ? -4 : -7), rng);
      return { p, num: [1, 7, 10, 24, 19, 22, 6, 16, 11, 9, 5, 15, 27, 33, 18, 44, 8, 12][i] };
    }),
  };
}

const flat = (groups: Record<string, string[]>) => Object.values(groups).flat();

/** every competition of the game, without real fixtures */
export function fullDatabase(): Database {
  const players: Record<string, PlayerData> = {};
  const teams = new Map<string, TeamData>();
  const add = (id: string, i: number, kind: TeamData['kind']) => {
    if (teams.has(id)) return;
    const country = kind === 'nation' ? id.toUpperCase() : FRENCH.has(id) ? 'FRA' : HBL.includes(id) ? 'GER' : id.slice(0, 3).toUpperCase();
    teams.set(id, makeTeam(id, LEVEL[id] ?? 82 - (i % 18) * 0.6, players, kind, country));
  };
  STARLIGUE.forEach((id, i) => add(id, i, 'club'));
  HBL.forEach((id, i) => add(id, i, 'club'));
  flat(EHFCL).forEach((id, i) => add(id, i, 'club'));
  flat(WORLDS).forEach((id, i) => add(id, i, 'nation'));
  const league = (id: string, name: string, format: LeagueData['format'], ids: string[], groups?: Record<string, string[]>): LeagueData => ({ id, name, format, teams: ids, ...(groups ? { groups } : {}) });
  return {
    version: 1, season: '2026-27', players, teams: [...teams.values()],
    leagues: [
      { ...league('starligue', 'Daikin StarLigue', 'league', STARLIGUE), country: 'FRA' },
      { ...league('hbl', 'Handball-Bundesliga', 'league', HBL), country: 'GER' },
      league('ehfcl', 'Ligue des champions EHF', 'groups', flat(EHFCL), EHFCL),
      league('wc2027', 'Championnat du monde 2027', 'groups', flat(WORLDS), WORLDS),
    ],
  };
}

/** two clubs with exactly the same players, except for `gap` rating points on every rating and attribute */
export function twinDatabase(gap: number, level = 82): Database {
  const db = sampleDatabase(11);
  const [a, b] = db.teams;
  const players: Record<string, PlayerData> = {};
  const copy = (team: TeamData, shift: number): TeamData => ({
    ...team, ratings: { ovr: level + shift, att: level + shift, def: level + shift, gk: level + shift },
    roster: a.roster.map((r, i) => {
      const p = `${team.id}-t${i}`, model = db.players[r.p];
      const move = (v: number) => v + shift + (level - a.ratings.ovr);
      players[p] = { ...model, ovr: move(model.ovr), a: Object.fromEntries(Object.entries(model.a).map(([k, v]) => [k, move(v as number)])) as unknown as PlayerData['a'] };
      return { p, num: r.num };
    }),
  });
  return { ...db, players, teams: [copy(a, gap / 2), copy(b, -gap / 2)] };
}
