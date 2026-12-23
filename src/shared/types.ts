/**
 * Contracts between the modules of the game.
 *
 *   data (db.json) --> modes / ui --> MatchConfig --> sim (Match) --> FrameState + MatchEvent[]
 *   FrameState + MatchEvent[] --> render, characters, audio, hud, replay, network
 *
 * The renderer, the sound and the HUD NEVER read the internals of the simulation: they only consume
 * FrameState, MatchEvent and MatchStats. That is what makes replays and online play possible.
 */
import type { Act } from './actions';

/* ------------------------------------------------------------------ */
/* Database (public/data/db.json, see docs/DATA.md)                    */
/* ------------------------------------------------------------------ */

export type Pos = 'GK' | 'LW' | 'LB' | 'CB' | 'RB' | 'RW' | 'PV';
export type Hand = 'L' | 'R';

export type KitPattern =
  | 'plain' | 'center' | 'sides' | 'sash' | 'hoops' | 'stripes' | 'halves' | 'gradient' | 'chevron' | 'shoulders';

export interface Kit {
  shirt: string;
  shirt2: string;
  accent: string;
  shorts: string;
  socks: string;
  number: string;
  pattern: KitPattern;
}

export interface Look {
  skin?: number;
  hair?: 'bald' | 'buzz' | 'short' | 'medium' | 'long' | 'bun' | 'curly' | 'afro' | 'dreads';
  hairColor?: 'black' | 'darkbrown' | 'brown' | 'lightbrown' | 'blond' | 'red' | 'grey';
  beard?: 'none' | 'stubble' | 'short' | 'full';
  headband?: boolean;
}

export interface FieldAttrs {
  vit: number; acc: number; pui: number; pre: number; loin: number; six: number; aile: number; m7: number;
  pas: number; vis: number; dri: number; def: number; con: number; int: number; fo: number; end: number; det: number;
}

export interface KeeperAttrs {
  ref: number; pla: number; det: number; all: number; duel: number; aile: number; loin: number; m7: number;
  rel: number; vit: number; acc: number; end: number; fo: number;
}

export interface PlayerData {
  first: string;
  last: string;
  label: string;
  nat: string;
  pos: Pos;
  pos2?: Pos[];
  hand: Hand;
  born: string;
  height: number;
  weight: number;
  ovr: number;
  card: [number, number, number, number, number, number];
  a: FieldAttrs | KeeperAttrs;
  tags?: string[];
  look?: Look | null;
  /** fields that are estimates, not published facts */
  est?: string[];
}

export interface RosterEntry { p: string; num: number; }

export type DefenceSystem = '6-0' | '5-1' | '3-2-1' | '4-2' | 'man';

export interface TeamData {
  id: string;
  name: string;
  short: string;
  abbr: string;
  kind: 'club' | 'nation';
  country: string;
  city?: string;
  coach?: string;
  arena?: { name: string; city: string; capacity: number } | null;
  colors: string[];
  kits: { home: Kit; away: Kit; gk: Kit; gkAway: Kit };
  ratings: { ovr: number; att: number; def: number; gk: number };
  defence: DefenceSystem;
  roster: RosterEntry[];
}

export interface LeagueData {
  id: string;
  name: string;
  country?: string;
  format: 'league' | 'groups';
  teams: string[];
  groups?: Record<string, string[]>;
  /** real fixtures when known */
  matches?: { date: string; home: string; away: string; group?: string; venue?: string }[];
}

export interface Database {
  version: number;
  season: string;
  leagues: LeagueData[];
  teams: TeamData[];
  players: Record<string, PlayerData>;
}

/* ------------------------------------------------------------------ */
/* Match set-up                                                        */
/* ------------------------------------------------------------------ */

export type Side = 0 | 1; // 0 = home, 1 = away

export type AttackPlay =
  | 'auto'        // the AI chooses
  | 'circulation' // successive engagements of the backs
  | 'croise'      // crossing between the centre back and a back
  | 'ecran'       // screen of the pivot for a shot from 9 m
  | 'rentree'     // a winger or a back enters as second pivot
  | 'isolation'   // one against one for the best player
  | 'kempa';      // alley-oop over the goal area

export interface Tactics {
  defence: DefenceSystem;
  play: AttackPlay;
  /** 0 = patient, 1 = very fast (fast breaks, quick throw-offs) */
  tempo: number;
  /** 0 = careful, 1 = hard (more duels won, more suspensions) */
  aggression: number;
  /** replaces the goalkeeper by a seventh court player in attack */
  sevenVsSix: boolean;
}

export interface SquadPlayer {
  pid: string;
  num: number;
  data: PlayerData;
}

/** A team as it enters the match. */
export interface TeamSetup {
  team: TeamData;
  kit: Kit;
  gkKit: Kit;
  /** up to 16 players, goalkeepers included */
  squad: SquadPlayer[];
  /** pid of the starting seven by position */
  lineup: Record<Pos, string>;
  /** pid of the captain */
  captain?: string;
  /** pid of the first choice for the seven metre throws (chosen by src/modes/lineup.ts; best `m7` on court when absent) */
  sevenShooter?: string;
  tactics: Tactics;
}

export type MatchMode =
  | 'match'
  | 'shootout'       // seven metre throws only
  | 'trainingShoot'  // shooting practice against a goalkeeper
  | 'trainingKeeper';

/** One human input source. Several humans may share a side (co-op). */
export interface Controller {
  /** stable id chosen by the session, index in the inputs array given to Match.step */
  id: number;
  side: Side;
  name: string;
  /** null: follows the ball (usual). A Pos: "be a pro", always the same position */
  locked?: Pos | null;
  /** helps aiming, passing and automatic dribble: 0 none, 1 medium, 2 full */
  assist: 0 | 1 | 2;
  /** the human also dives with the goalkeeper by himself */
  manualKeeper?: boolean;
}

export interface MatchConfig {
  seed: number;
  mode: MatchMode;
  teams: [TeamSetup, TeamSetup];
  controllers: Controller[];
  /** real duration of a half, in seconds (match clock = 30 minutes, scaled) */
  halfSeconds: number;
  /** strength of the AI: 0 beginner, 1 amateur, 2 pro, 3 elite, 4 legend */
  difficulty: 0 | 1 | 2 | 3 | 4;
  /** a winner is needed: extra time (2 x 5 min) then seven metre throws */
  knockout: boolean;
  /** strict handling rules (3 steps, 3 seconds, double dribble) also for humans */
  strictHandling?: boolean;
  /** what the match is, in French, for the presentation, the scoreboard and the commentary; everything is optional */
  info?: MatchInfo;
}

export interface MatchInfo {
  /** 'Daikin StarLigue' */
  competition?: string;
  /** 'Journée 12', 'Quart de finale retour' */
  round?: string;
  /** hall and city of the match */
  venue?: string;
  /** ISO day, '2026-12-05' */
  date?: string;
  /** nobody plays at home */
  neutral?: boolean;
  /** second leg: score of the first one, in the order of `teams` of this match */
  firstLeg?: [number, number];
}

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

/** Bit mask of the buttons. The meaning depends on the situation. */
export enum Btn {
  /** ball: pass (hold = longer / lofted). defence: switch player. no ball in attack: call for the ball */
  Pass = 1,
  /** ball: shot (hold to load, release to throw). defence: neutralise (tackle) */
  Shoot = 2,
  /** ball: feint towards the stick. defence: block, arms up (jump) */
  Feint = 4,
  Sprint = 8,
  /** with a shot: lob / spin / hip shot. with a pass: bounce pass. defence: steal */
  Special = 16,
  /** jump with the ball: jump pass or jump shot feint */
  Jump = 32,
  /** request a team time-out at the next opportunity */
  Timeout = 64,
  /** next attacking play / next defensive system */
  Tactic = 128,
}

export interface PlayerInput {
  /** wanted direction in WORLD axes, length 0..1 (the input module converts from the camera) */
  mx: number;
  mz: number;
  /**
   * aim inside the goal, only used while shooting (or while diving with a manual goalkeeper):
   * aimSide -1..1 = world z of the target inside the goal mouth (-1 = z -1.5, +1 = z +1.5)
   * aimHigh -1..1 = low .. high. 0,0 = no wish, the assist chooses.
   * With the toy cannon out and without the ball: direction on the floor given by the mouse or the right stick, aimHigh = x, aimSide = z, length 1.
   */
  aimSide: number;
  aimHigh: number;
  btn: number;
}

export const NO_INPUT: Readonly<PlayerInput> = Object.freeze({ mx: 0, mz: 0, aimSide: 0, aimHigh: 0, btn: 0 });

/* ------------------------------------------------------------------ */
/* Frame: everything needed to draw one instant                        */
/* ------------------------------------------------------------------ */

export enum Phase {
  /** players enter and line up; ends by itself or with Match.skipIntro() */
  Intro = 0,
  ThrowOff = 1,
  Play = 2,
  /** from the goal to the next throw-off */
  Goal = 3,
  FreeThrow = 4,
  ThrowIn = 5,
  /** goalkeeper restarts from the goal area */
  GoalThrow = 6,
  SevenMetre = 7,
  Timeout = 8,
  HalfTime = 9,
  FullTime = 10,
  /** between two throws of a shoot-out */
  Shootout = 11,
}

export enum Stance {
  Relaxed = 0,
  /** attack without ball: ready to receive */
  Attack = 1,
  /** defence: knees bent, arms out */
  Defence = 2,
  /** defence close to the ball: arms high */
  DefenceHigh = 3,
  Keeper = 4,
  /** waiting for a whistle: standing still */
  Wait = 5,
  /** walking to the bench or suspended */
  Leaving = 6,
}

export interface PlayerFrame {
  /** 0..13 = side * 7 + index; index 0 is always the goalkeeper slot */
  slot: number;
  side: Side;
  pid: string;
  num: number;
  pos: Pos;
  /** false when the slot is empty (suspension): do not draw */
  on: boolean;

  x: number;
  /** height of the feet above the floor (jumps) */
  y: number;
  z: number;
  vx: number;
  vz: number;
  /** where the player wants to go in the next half second, used by the locomotion animation */
  wx: number;
  wz: number;
  /** facing: direction of the chest = (cos yaw, sin yaw) in (x, z) */
  yaw: number;

  stance: Stance;
  act: Act;
  /** seconds since the start of the action */
  actT: number;
  actKey: number;
  actDur: number;
  actVar: number;
  /** target of the action in world space: goal point of a shot, receiver, ball at the save, opponent held... */
  tx: number;
  ty: number;
  tz: number;

  hand: Hand;
  /** this player owns the ball (BallFrame.owner) */
  ball: boolean;
  /** ball being dribbled: phase of the bounce 0..1 (0 = leaves the hand, 0.5 = floor), -1 when not dribbling */
  dribble: number;
  /** what the head looks at */
  lx: number;
  ly: number;
  lz: number;
  /** slot of the opponent in body contact, -1 if none */
  contact: number;
  /** 0 exhausted .. 1 fresh */
  stamina: number;
  /** index of the controller (human) driving this player, -1 = AI */
  human: number;
}

export type BallState = 'held' | 'dribble' | 'air' | 'loose' | 'dead';

export interface BallFrame {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** angular velocity, rad/s */
  sx: number;
  sy: number;
  sz: number;
  state: BallState;
  /** slot of the owner, -1 if none */
  owner: number;
  /** true while a shot is flying towards the goal */
  shot: boolean;
}

export interface RefereeFrame {
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  act: Act;
  actT: number;
  actKey: number;
  actDur: number;
  /** direction pointed by RefDirection (world x sign), or card / player shown */
  arg: number;
}

export interface ClockFrame {
  /** 1, 2 = halves, 3, 4 = extra time, 5 = shoot-out */
  period: number;
  /** match clock in seconds since the start of the period (0..1800 or 0..300) */
  seconds: number;
  running: boolean;
}

export interface TeamFrame {
  score: number;
  /** world direction of attack in this period: +1 or -1 on x */
  dir: 1 | -1;
  timeoutsLeft: number;
  yellows: number;
  /** running suspensions: remaining match clock seconds */
  suspensions: { pid: string; num: number; left: number }[];
  tactics: Tactics;
  /** goalkeeper replaced by a court player */
  emptyGoal: boolean;
}

export interface FrameState {
  tick: number;
  phase: Phase;
  /** seconds since the start of the phase */
  phaseT: number;
  /** side that owns or will restart the ball, -1 = nobody */
  possession: Side | -1;
  clock: ClockFrame;
  teams: [TeamFrame, TeamFrame];
  ball: BallFrame;
  /** always 14 entries, in slot order */
  players: PlayerFrame[];
  referees: [RefereeFrame, RefereeFrame];
  /** passive play: 0 = none, otherwise passes left + 1 */
  passive: number;
  /** slot controlled by each controller, same order as MatchConfig.controllers; -1 = nobody (online: this person is away, the AI plays for him) */
  controlled: number[];
  /** shot loading of each controller 0..1, 0 = not loading */
  charge: number[];
  /** aim point shown in the goal for each controller while shooting: [z, y] or null */
  aim: ([number, number] | null)[];
  /** place of the restart (free throw, throw-in...) or null */
  spot: { x: number; z: number } | null;
  /** hidden toy cannon: players who carry one, heat 1 = has just thrown .. 0 = at rest, foe = slot of the opponent it is aimed at, -1 = nobody; and its foam balls */
  cannons: { slot: number; heat: number; foe: number }[];
  shells: { id: number; x: number; y: number; z: number }[];
  /** hidden cartoon bomb and its cloud: place, seconds since it was dropped (BOMB); null = none */
  bomb: { x: number; z: number; t: number } | null;
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

export type EventType =
  | 'whistle'        // data: 'start' | 'stop' | 'double'
  | 'phase'          // data: Phase
  | 'throwOff'
  | 'pass'
  | 'catch'
  | 'fumble'         // bad catch, ball loose
  | 'bounce'         // ball on the floor, value = impact speed
  | 'dribble'        // ball hits the floor in a dribble
  | 'shot'           // value = speed in km/h, data: ShotInfo
  | 'goal'           // value = speed in km/h, data: GoalInfo
  | 'save'           // pid = goalkeeper, other = shooter, data: { hold: boolean }
  | 'frame'          // post or crossbar, data: 'post' | 'bar'
  | 'miss'
  | 'block'          // pid = blocker, other = shooter
  | 'net'            // ball touches the net, x y z = point, value = speed
  | 'steal'
  | 'turnover'       // data: 'steps' | 'time' | 'dribble' | 'area' | 'keeper' (pass to the goalkeeper in his area) | 'charge' | 'passive' | 'out' | 'pass'
  | 'contact'        // body contact, value = strength
  | 'foul'           // pid = defender, other = victim
  | 'freeThrow'
  | 'sevenMetre'     // awarded; pid = victim, other = defender
  | 'yellow'
  | 'twoMin'
  | 'red'
  | 'back'           // a suspended team is complete again
  | 'timeout'
  | 'sub'            // pid = enters, other = leaves
  | 'passiveOn'
  | 'passiveOff'
  | 'step'           // foot plant worth a sound (stop, jump, landing), value = strength
  | 'cannon'         // hidden toy cannon: throw, x y z = mouth
  | 'bomb'           // hidden cartoon bomb: dropped, x z = where it falls
  | 'blast'          // it explodes
  | 'bribe'          // hidden: the referee was paid, side pid = by whom, value = his place in the controllers
  | 'buzzer'         // end of a period
  | 'end';           // end of the match

export type ShotZone = 'aile' | 'six' | 'neuf' | 'sept' | 'contre' | 'loin'; // wing, 6 m, 9 m, 7 m throw, fast break, very long

export interface ShotInfo {
  zone: ShotZone;
  act: Act;
  /** expected goal probability at release, 0..1 */
  xg: number;
  lob?: boolean;
  spin?: boolean;
  emptyGoal?: boolean;
}

export interface GoalInfo extends ShotInfo {
  /** goals of the scorer in this match, this one included */
  count: number;
  assist?: string;
  score: [number, number];
  /** the point of the hidden bomb, not a shot */
  bomb?: boolean;
}

export interface MatchEvent {
  tick: number;
  type: EventType;
  side?: Side;
  pid?: string;
  other?: string;
  x?: number;
  y?: number;
  z?: number;
  value?: number;
  data?: unknown;
}

/* ------------------------------------------------------------------ */
/* Statistics and result                                               */
/* ------------------------------------------------------------------ */

export interface PlayerStats {
  pid: string;
  side: Side;
  /** seconds of match clock on court */
  time: number;
  goals: number;
  shots: number;
  sevenGoals: number;
  sevenShots: number;
  assists: number;
  steals: number;
  blocks: number;
  turnovers: number;
  saves: number;
  /** shots on target received (goalkeepers) */
  faced: number;
  yellow: number;
  twoMin: number;
  red: number;
  /** note out of 10, updated during the match */
  note: number;
}

export interface TeamStats {
  goals: number;
  shots: number;
  onTarget: number;
  saves: number;
  sevenGoals: number;
  sevenShots: number;
  fastBreakGoals: number;
  turnovers: number;
  steals: number;
  blocks: number;
  twoMin: number;
  /** seconds of match clock with the ball */
  possession: number;
  attacks: number;
  byZone: Record<ShotZone, { goals: number; shots: number }>;
}

export interface MatchStats {
  teams: [TeamStats, TeamStats];
  players: Record<string, PlayerStats>;
  /** score after each goal, for the graph */
  timeline: { t: number; score: [number, number]; pid: string }[];
}

export interface MatchResult {
  score: [number, number];
  halfScore: [number, number];
  /** score of the seven metre shoot-out, if any */
  shootout?: [number, number];
  winner: Side | -1;
  stats: MatchStats;
  mvp: string;
}

/* ------------------------------------------------------------------ */
/* Simulation facade (implemented in src/sim/match.ts)                 */
/* ------------------------------------------------------------------ */

export interface IMatch {
  readonly config: MatchConfig;
  /** one tick of 1/60 s; inputs[i] belongs to config.controllers[i] (missing = no input) */
  step(inputs: readonly PlayerInput[]): void;
  /** current frame; the object is reused by the next step: copy it to keep it (see cloneFrame) */
  readonly frame: FrameState;
  /** events since the last call */
  drainEvents(): MatchEvent[];
  readonly stats: MatchStats;
  /** null until the match is over */
  readonly result: MatchResult | null;
  skipIntro(): void;
  setTactics(side: Side, tactics: Partial<Tactics>): void;
  requestTimeout(side: Side): void;
  /** changes made in the pause menu; applied at once when the ball is dead, otherwise at the next stoppage */
  substitute(side: Side, outPid: string, inPid: string): void;
  /** hidden toy cannon of the controller `index`: takes it out if needed and throws; false when he cannot have it now */
  fireCannon?(index: number): boolean;
  /** hidden: a cartoon bomb falls for the controller `index` and gives him a point; false when it is not the moment */
  dropBomb?(index: number): boolean;
  /** hidden: the referee whistles for the controller `index`; false when it is not the moment */
  payReferee?(index: number): boolean;
  /** gives a side (or a controller) back to the AI, or to a human (online: a player leaves or joins) */
  setControllers(controllers: Controller[]): void;
}
