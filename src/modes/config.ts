/**
 * From the choices made in the menus to the MatchConfig that the engine plays.
 *
 * Everything here is deterministic, except `newSeed`: two devices that receive the same choices build the same match.
 */
import type { OnlineSetup } from '../shared/contracts';
import { other } from '../shared/court';
import { clamp } from '../shared/math';
import type { Controller, Database, MatchConfig, MatchInfo, MatchMode, Pos, Side, TeamSetup } from '../shared/types';
import { buildTeams } from './lineup';
import type { TeamChoice } from './lineup';

export type Difficulty = MatchConfig['difficulty'];

/** levels of the computer, weakest first; the index is the value of MatchConfig.difficulty */
export const DIFFICULTIES: readonly { value: Difficulty; label: string; text: string }[] = [
  { value: 0, label: 'Débutant', text: 'Pour découvrir le jeu' },
  { value: 1, label: 'Amateur', text: 'Des adversaires qui laissent des espaces' },
  { value: 2, label: 'Pro', text: 'Un vrai match, à armes égales' },
  { value: 3, label: 'Élite', text: 'Chaque erreur se paie' },
  { value: 4, label: 'Légende', text: 'Pour les experts' },
];

/** real length of one half, in seconds */
export const HALF_CHOICES: readonly { value: number; label: string }[] = [
  { value: 120, label: '2 × 2 min' }, { value: 180, label: '2 × 3 min' }, { value: 300, label: '2 × 5 min' },
  { value: 480, label: '2 × 8 min' }, { value: 600, label: '2 × 10 min' }, { value: 900, label: '2 × 15 min' },
  { value: 1800, label: '2 × 30 min' },
];

export const DEFAULT_HALF = 300;
const DEFAULT_DIFFICULTY: Difficulty = 1;

/** a seed for a new match; the only function of the module that is not deterministic */
export const newSeed = () => Math.floor(Math.random() * 0xffffffff) >>> 0;

/* ------------------------------------------------------------------ */
/* Humans                                                              */
/* ------------------------------------------------------------------ */

/** somebody who plays on this device */
export interface LocalPlayer {
  side: Side;
  /** 'Joueur 1' when absent */
  name?: string;
  /** help for aiming, passing and dribbling: 0 none, 1 medium, 2 full; 1 when absent */
  assist?: 0 | 1 | 2;
  /** always the same position instead of following the ball */
  locked?: Pos | null;
  manualKeeper?: boolean;
}

/** controllers of the people of this device, in the same order (the order of the devices given to PlayRequest) */
export function localControllers(players: readonly LocalPlayer[]): Controller[] {
  return players.map((p, id) => ({
    id, side: p.side, name: p.name?.trim() || `Joueur ${id + 1}`, locked: p.locked ?? null, assist: p.assist ?? 1, manualKeeper: p.manualKeeper ?? false,
  }));
}

/* ------------------------------------------------------------------ */
/* Matches                                                             */
/* ------------------------------------------------------------------ */

export interface MatchOptions {
  /** real length of a half in seconds, 60 to 1800 */
  halfSeconds?: number;
  difficulty?: Difficulty;
  /** extra time and seven metre throws when the score is level */
  knockout?: boolean;
  strictHandling?: boolean;
  /** newSeed() when absent */
  seed?: number;
  info?: MatchInfo;
}

export interface MatchChoice extends MatchOptions {
  /** home team, away team */
  teams: readonly [TeamChoice, TeamChoice];
  /** people who play on this device: nobody (the computer against itself), one, or several, together or against each other; one at home when absent */
  players?: readonly LocalPlayer[];
}

/** a level that can be a wish read from a menu, a link or another device */
const validDifficulty = (d: number | undefined): Difficulty => clamp(Math.round(d ?? DEFAULT_DIFFICULTY), 0, 4) as Difficulty;
const validHalf = (s: number | undefined) => clamp(Math.round(s ?? DEFAULT_HALF), 60, 1800);

function assemble(mode: MatchMode, teams: [TeamSetup, TeamSetup], controllers: Controller[], o: MatchOptions): MatchConfig {
  return {
    seed: (o.seed ?? newSeed()) >>> 0, mode, teams, controllers, halfSeconds: validHalf(o.halfSeconds), difficulty: validDifficulty(o.difficulty),
    knockout: o.knockout ?? false, strictHandling: o.strictHandling ?? false, ...(o.info ? { info: o.info } : {}),
  };
}

/** one match between two teams, alone or with several people on the same device */
export function matchConfig(db: Database, choice: MatchChoice): MatchConfig {
  return assemble('match', buildTeams(db, ...choice.teams), localControllers(choice.players ?? [{ side: 0 }]), choice);
}

/** seven metre throws only */
export function shootoutConfig(db: Database, choice: MatchChoice): MatchConfig {
  const config = matchConfig(db, choice);
  return { ...config, mode: 'shootout', knockout: true, info: { round: 'Jets de 7 mètres', ...choice.info } };
}

export interface TrainingChoice extends Omit<MatchOptions, 'knockout'> {
  /** 'shoot': you throw at the goalkeeper of the other team; 'keeper': you stop the throws of the other team */
  kind: 'shoot' | 'keeper';
  /** your team */
  team: TeamChoice;
  /** the other one; the closest level of the same championship when absent */
  opponent?: TeamChoice;
  player?: Omit<LocalPlayer, 'side'>;
}

/** practice against a goalkeeper, or in the goal. The team of the player is always side 0. */
export function trainingConfig(db: Database, choice: TrainingChoice): MatchConfig {
  const opponent = choice.opponent ?? { id: sparringPartner(db, choice.team.id) };
  const player: LocalPlayer = { ...choice.player, side: 0, manualKeeper: choice.kind === 'keeper' || choice.player?.manualKeeper };
  const config = assemble(
    choice.kind === 'shoot' ? 'trainingShoot' : 'trainingKeeper', buildTeams(db, choice.team, opponent), localControllers([player]), { ...choice, knockout: false },
  );
  return { ...config, info: { round: choice.kind === 'shoot' ? 'Entraînement au tir' : 'Entraînement du gardien', ...choice.info } };
}

/** team of the same competition with the closest level */
export function sparringPartner(db: Database, id: string): string {
  const team = db.teams.find((t) => t.id === id);
  const league = db.leagues.find((l) => l.teams.includes(id));
  const list = db.teams.filter((t) => t.id !== id && (!team || t.kind === team.kind));
  const near = (t: (typeof list)[number]) => Math.abs(t.ratings.ovr - (team?.ratings.ovr ?? 80)) + (league?.teams.includes(t.id) ? 0 : 50);
  const best = list.reduce((a, b) => (near(b) < near(a) ? b : a), list[0]);
  if (!best) throw new Error('sparringPartner: the database holds only one team');
  return best.id;
}

/* ------------------------------------------------------------------ */
/* Online                                                              */
/* ------------------------------------------------------------------ */

/**
 * The match described by the lobby. Every device builds it with its own database: same setup, same people, same match (line-ups that
 * the database of this device does not know are repaired in the same way everywhere).
 */
export function onlineConfig(db: Database, setup: OnlineSetup, controllers: readonly Controller[]): MatchConfig {
  const [home, away] = setup.teams.map((t): TeamChoice => ({ id: t.id, kit: t.kit, lineup: t.lineup, squad: t.squad, tactics: t.tactics }));
  return assemble('match', buildTeams(db, home, away), controllers.map((c) => ({ ...c })), {
    seed: setup.seed, halfSeconds: setup.halfSeconds, difficulty: setup.difficulty, knockout: setup.knockout, info: { competition: 'Match en ligne' },
  });
}

/** first proposal of a lobby: two teams of about the same level, played in the usual kits */
export function defaultOnlineSetup(db: Database, homeId?: string, seed = newSeed()): OnlineSetup {
  const best = db.teams.filter((t) => t.kind === 'club').reduce((a, b) => (b.ratings.ovr > a.ratings.ovr ? b : a), db.teams[0]);
  const id = homeId && db.teams.some((t) => t.id === homeId) ? homeId : best.id;
  return { seed, teams: [{ id, kit: 'home' }, { id: sparringPartner(db, id), kit: 'away' }], halfSeconds: DEFAULT_HALF, difficulty: 2, knockout: true };
}

/** the same match with the teams on the other sides, for a return match: people keep their team */
export function returnMatch(config: MatchConfig, seed = newSeed()): MatchConfig {
  return {
    ...config, seed, teams: [config.teams[1], config.teams[0]], controllers: config.controllers.map((c) => ({ ...c, side: other(c.side) })),
  };
}
