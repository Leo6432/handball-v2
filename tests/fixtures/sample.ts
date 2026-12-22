/**
 * Fictional teams and a ready match configuration, for tests and dev pages while public/data/db.json is not needed or
 * not available. Deterministic.
 */
import { DEFAULT_TACTICS } from '../../src/shared/frame';
import { Rng } from '../../src/shared/rng';
import type {
  Controller, Database, FieldAttrs, Hand, KeeperAttrs, Kit, MatchConfig, PlayerData, Pos, SquadPlayer, TeamData, TeamSetup,
} from '../../src/shared/types';

const FIRST = ['Hugo', 'Léo', 'Nils', 'Marko', 'Jonas', 'Tomás', 'Enzo', 'Luka', 'Viktor', 'Emil', 'Rafael', 'Oskar', 'Milan', 'Théo', 'Anders', 'Iván'];
const LAST = ['Vasseur', 'Lindqvist', 'Moreau', 'Petrović', 'Hansen', 'Oliveira', 'Garnier', 'Novak', 'Berg', 'Delcourt', 'Krüger', 'Santos', 'Horvat', 'Lemoine', 'Dahl', 'Marín'];
/** 16 players: 2 keepers, 2 per wing, 2 or 3 per back position, 2 pivots */
const SQUAD: Pos[] = ['GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV', 'GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV', 'LB', 'PV'];

export function samplePlayer(id: string, pos: Pos, level: number, rng: Rng): PlayerData {
  const v = (d = 0) => Math.max(30, Math.min(99, Math.round(level + d + rng.gauss() * 4)));
  const back = pos === 'LB' || pos === 'RB' || pos === 'CB', wing = pos === 'LW' || pos === 'RW', pivot = pos === 'PV';
  const a: FieldAttrs | KeeperAttrs = pos === 'GK'
    ? { ref: v(2), pla: v(1), det: v(), all: v(), duel: v(), aile: v(), loin: v(1), m7: v(-6), rel: v(-4), vit: v(-14), acc: v(-6), end: v(), fo: v(-4) }
    : {
        vit: v(wing ? 8 : pivot ? -12 : 0), acc: v(wing ? 6 : pivot ? -8 : 1), pui: v(back ? 5 : wing ? -6 : 0), pre: v(1), loin: v(back ? 5 : wing ? -14 : -18),
        six: v(pivot ? 6 : 0), aile: v(wing ? 7 : -14), m7: v(-3), pas: v(pos === 'CB' ? 6 : pivot ? -8 : 0), vis: v(pos === 'CB' ? 6 : pivot ? -8 : -1),
        dri: v(back ? 3 : pivot ? -10 : 2), def: v(pivot ? 5 : wing ? -7 : 0), con: v(pivot ? 6 : wing ? -16 : 0), int: v(wing ? 4 : -2), fo: v(pivot ? 10 : wing ? -8 : 3), end: v(), det: v(wing ? 6 : back ? 4 : -8),
      };
  const size: Record<Pos, [number, number]> = { GK: [194, 96], LW: [183, 80], LB: [196, 96], CB: [188, 88], RB: [193, 93], RW: [184, 81], PV: [196, 109] };
  const hand: Hand = pos === 'RB' || pos === 'RW' ? (rng.chance(0.9) ? 'L' : 'R') : rng.chance(0.06) ? 'L' : 'R';
  const n = Math.floor(rng.next() * LAST.length);
  const ovr = v();
  return {
    first: FIRST[Math.floor(rng.next() * FIRST.length)], last: LAST[n], label: LAST[n], nat: rng.pick(['FRA', 'DEN', 'GER', 'ESP', 'CRO', 'SWE']), pos, hand,
    born: `${1992 + rng.int(13)}-0${1 + rng.int(9)}-1${rng.int(9)}`, height: Math.round(size[pos][0] + rng.gauss() * 4), weight: Math.round(size[pos][1] + rng.gauss() * 5),
    ovr, card: [v(), v(), v(), v(), v(), v()], a, look: null,
  };
}

const kit = (shirt: string, shirt2: string, accent: string, shorts: string, number: string, pattern: Kit['pattern']): Kit => ({ shirt, shirt2, accent, shorts, socks: shirt, number, pattern });

const CLUBS: [string, string, string, string, number, string[], Kit, Kit][] = [
  ['azur', 'HBC Azur Marseille', 'Azur', 'AZU', 84, ['#0b3d91', '#ffffff', '#f2b705'], kit('#0b3d91', '#1b6fd8', '#f2b705', '#0b3d91', '#ffffff', 'sides'), kit('#f5f7fa', '#c9d8ee', '#0b3d91', '#f5f7fa', '#0b3d91', 'center')],
  ['nordvik', 'Nordvik HK', 'Nordvik', 'NOR', 80, ['#c8102e', '#111111'], kit('#c8102e', '#7d0a1d', '#ffffff', '#16181d', '#ffffff', 'hoops'), kit('#16181d', '#c8102e', '#c8102e', '#16181d', '#ffffff', 'sash')],
  ['rhone', 'Rhône Handball', 'Rhône', 'RHO', 76, ['#0f7a4a', '#ffffff'], kit('#0f7a4a', '#0a5534', '#ffffff', '#0f7a4a', '#ffffff', 'halves'), kit('#ffffff', '#0f7a4a', '#0f7a4a', '#ffffff', '#0f7a4a', 'chevron')],
  ['costa', 'BM Costa Brava', 'Costa', 'COS', 72, ['#f28c1c', '#1b1b3a'], kit('#f28c1c', '#d96f00', '#1b1b3a', '#1b1b3a', '#1b1b3a', 'stripes'), kit('#1b1b3a', '#2c2c5c', '#f28c1c', '#1b1b3a', '#f28c1c', 'plain')],
];
const GK: Kit = kit('#8bd13f', '#6cae2a', '#111111', '#111111', '#111111', 'plain');
const GK2: Kit = kit('#7a3fd1', '#5a2aa8', '#ffffff', '#1b1230', '#ffffff', 'plain');

export function sampleDatabase(seed = 7): Database {
  const rng = new Rng(seed);
  const players: Record<string, PlayerData> = {};
  const teams: TeamData[] = CLUBS.map(([id, name, short, abbr, level, colors, home, away]) => ({
    id, name, short, abbr, kind: 'club', country: 'FRA', city: short, coach: 'Entraîneur fictif', arena: { name: `Arena ${short}`, city: short, capacity: 4500 }, colors,
    kits: { home, away, gk: GK, gkAway: GK2 }, ratings: { ovr: level, att: level + 1, def: level - 1, gk: level }, defence: '6-0',
    roster: SQUAD.map((pos, i) => {
      const p = `${id}-${i}`;
      players[p] = samplePlayer(p, pos, level - (i >= 7 ? 5 : 0), rng);
      return { p, num: [1, 7, 10, 24, 19, 22, 6, 16, 11, 9, 5, 15, 27, 33, 18, 44][i] };
    }),
  }));
  return { version: 1, season: '2026-27', leagues: [{ id: 'starligue', name: 'Championnat de test', country: 'FRA', format: 'league', teams: teams.map((t) => t.id) }], teams, players };
}

/** simple line-up: the best player of each position */
export function setupTeam(db: Database, team: TeamData, away = false): TeamSetup {
  const squad: SquadPlayer[] = team.roster.map((r) => ({ pid: r.p, num: r.num, data: db.players[r.p] })).sort((a, b) => b.data.ovr - a.data.ovr);
  const lineup = {} as Record<Pos, string>;
  const used = new Set<string>();
  for (const pos of ['GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV'] as Pos[]) {
    const s = squad.find((p) => p.data.pos === pos && !used.has(p.pid)) ?? squad.find((p) => p.data.pos !== 'GK' && !used.has(p.pid))!;
    lineup[pos] = s.pid;
    used.add(s.pid);
  }
  const keepers = squad.filter((p) => p.data.pos === 'GK').slice(0, 2);
  const starters = squad.filter((p) => used.has(p.pid) && p.data.pos !== 'GK');
  const others = squad.filter((p) => !used.has(p.pid) && p.data.pos !== 'GK').slice(0, 16 - keepers.length - starters.length);
  return {
    team, kit: away ? team.kits.away : team.kits.home, gkKit: away ? team.kits.gkAway : team.kits.gk, squad: [...keepers, ...starters, ...others], lineup, captain: lineup.CB,
    tactics: { ...DEFAULT_TACTICS, defence: team.defence },
  };
}

export function sampleConfig(options: Partial<MatchConfig> & { controllers?: Controller[]; home?: number; away?: number; db?: Database } = {}): MatchConfig {
  const { home = 0, away = 1, db = sampleDatabase(), ...rest } = options;
  return {
    seed: 1, mode: 'match', teams: [setupTeam(db, db.teams[home]), setupTeam(db, db.teams[away], true)], controllers: [], halfSeconds: 300, difficulty: 2, knockout: false, ...rest,
  };
}
