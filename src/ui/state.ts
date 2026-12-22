/** Choices of the person who plays, kept between the screens and between two visits. */
import { effect, signal, type Signal } from '@preact/signals';
import { POSITIONS } from '../shared/court';
import type { Database, MatchResult, Pos, Side, TeamSetup } from '../shared/types';
import { DEFAULT_HALF, HALF_CHOICES, type Difficulty } from '../modes/config';
import type { KitWish } from '../modes/kits';
import { buildTeams, type CustomLineup, type TeamChoice } from '../modes/lineup';
import { firstPeople, type Person } from './lib/people';
import { load, save } from './lib/storage';

/* ---------------- match ---------------- */

export interface MatchSetup {
  teams: [string, string];
  kits: [KitWish, KitWish];
  half: number;
  difficulty: Difficulty;
  knockout: boolean;
  /** side of the person who plays alone; null: the computer plays both teams */
  side: Side | null;
}

/** two teams to begin with: the best ones of the first competition */
export function firstPair(db: Database): [string, string] {
  const league = db.leagues.find((l) => l.teams.length > 1);
  const ids = (league?.teams ?? db.teams.map((t) => t.id)).filter((id) => db.teams.some((t) => t.id === id));
  const ovr = (id: string) => db.teams.find((t) => t.id === id)?.ratings.ovr ?? 0;
  const [a, b] = ids.slice().sort((x, y) => ovr(y) - ovr(x));
  return [a, b ?? a];
}

const WISHES: readonly KitWish[] = ['auto', 'home', 'away'];
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

/** a saved set-up made valid for this database: teams may have disappeared since the last visit */
export function cleanMatch(db: Database, raw: unknown): MatchSetup {
  const r = (isObject(raw) ? raw : {}) as Partial<MatchSetup>;
  const known = (id: unknown): id is string => typeof id === 'string' && db.teams.some((t) => t.id === id);
  const pair = firstPair(db);
  const a = known(r.teams?.[0]) ? r.teams![0] : pair[0];
  const b = known(r.teams?.[1]) && r.teams![1] !== a ? r.teams![1] : pair.find((id) => id !== a) ?? pair[1];
  const wish = (v: unknown): KitWish => (WISHES.includes(v as KitWish) ? (v as KitWish) : 'auto');
  return {
    teams: [a, b],
    kits: [wish(r.kits?.[0]), wish(r.kits?.[1])],
    half: HALF_CHOICES.some((h) => h.value === r.half) ? r.half! : DEFAULT_HALF,
    difficulty: [0, 1, 2, 3, 4].includes(r.difficulty as number) ? r.difficulty! : 1,
    knockout: r.knockout === true,
    side: r.side === 1 ? 1 : r.side === null ? null : 0,
  };
}

/** only known positions and texts survive */
export function cleanLineups(raw: unknown): Record<string, CustomLineup> {
  const out: Record<string, CustomLineup> = {};
  if (!isObject(raw)) return out;
  for (const [id, v] of Object.entries(raw)) {
    if (!isObject(v)) continue;
    const c = v as CustomLineup;
    const lineup: Partial<Record<Pos, string>> = {};
    for (const pos of POSITIONS) if (typeof c.lineup?.[pos] === 'string') lineup[pos] = c.lineup[pos];
    out[id] = {
      lineup,
      ...(Array.isArray(c.squad) ? { squad: c.squad.filter((p) => typeof p === 'string') } : {}),
      ...(typeof c.captain === 'string' ? { captain: c.captain } : {}),
      ...(typeof c.sevenShooter === 'string' ? { sevenShooter: c.sevenShooter } : {}),
      ...(isObject(c.tactics) ? { tactics: c.tactics } : {}),
    };
  }
  return out;
}

export interface LastMatch { teams: [string, string]; score: [number, number]; people: number; }

export interface Store {
  match: Signal<MatchSetup>;
  /** compositions and tactics chosen for each team */
  lineups: Signal<Record<string, CustomLineup>>;
  /** people around this device, for « À plusieurs » */
  people: Signal<Person[]>;
  /** name used online */
  name: Signal<string>;
  last: Signal<LastMatch | null>;
  /** choices of a team for a match */
  choice(id: string, kit?: KitWish): TeamChoice;
  saveLineup(setup: TeamSetup): void;
  forgetLineup(id: string): void;
  /** both teams as they would enter the match now */
  teams(): [TeamSetup, TeamSetup];
  setTeam(side: Side, id: string): void;
  finished(teams: [string, string], result: MatchResult, people: number): void;
}

export function createStore(db: Database): Store {
  const match = signal(cleanMatch(db, load<unknown>('match', null)));
  const lineups = signal(cleanLineups(load<unknown>('lineups', null)));
  const saved = load<unknown>('name', '');
  const name = signal(typeof saved === 'string' ? saved.slice(0, 16) : '');
  const people = signal(firstPeople(load<unknown>('people', null)));
  effect(() => { save('match', match.value); });
  effect(() => { save('lineups', Object.keys(lineups.value).length ? lineups.value : null); });
  effect(() => { save('name', name.value || null); });
  effect(() => { save('people', people.value.map((p) => ({ name: p.name, side: p.side }))); });

  const store: Store = {
    match, lineups, name, people, last: signal<LastMatch | null>(null),
    choice: (id, kit) => ({ id, kit, ...lineups.value[id] }),
    saveLineup(s) {
      lineups.value = {
        ...lineups.value,
        [s.team.id]: { lineup: { ...s.lineup }, squad: s.squad.map((p) => p.pid), captain: s.captain, sevenShooter: s.sevenShooter, tactics: { ...s.tactics } },
      };
    },
    forgetLineup(id) {
      const { [id]: _, ...rest } = lineups.value;
      lineups.value = rest;
    },
    teams() {
      const m = match.value;
      return buildTeams(db, store.choice(m.teams[0], m.kits[0]), store.choice(m.teams[1], m.kits[1]));
    },
    setTeam(side, id) {
      const m = match.value;
      const teams: [string, string] = [...m.teams];
      const kits: [KitWish, KitWish] = [...m.kits];
      // the same team on both sides: they change places
      if (teams[1 - side] === id) teams[1 - side] = teams[side];
      teams[side] = id;
      kits[side] = 'auto';
      match.value = { ...m, teams, kits };
    },
    finished(teams, result, people) {
      store.last.value = { teams, score: [...result.score], people };
    },
  };
  return store;
}
