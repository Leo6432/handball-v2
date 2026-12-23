/**
 * State of the match engine and all its numbers.
 *
 * `World` holds everything that changes during a match. The other files of src/sim are plain functions that read and
 * write it, in the order given by match.ts. The rest of the game never sees it: it only gets FrameState and MatchEvent.
 *
 * Units: metres, seconds, radians, kilograms. Axes: src/shared/constants.ts. `time` is real time, `clock` is the match
 * clock (30 minutes a half whatever the real duration).
 */
import type { Bomb } from './bomb';
import type { Shell } from './cannon';
import type { Series } from './series';
import type { Act } from '../shared/actions';
import { COURT, DT } from '../shared/constants';
import { goalDistance } from '../shared/court';
import type { Rng } from '../shared/rng';
import type { TeamPlan } from './ai/plan';
import type {
  BallState, Controller, EventType, FieldAttrs, FrameState, KeeperAttrs, MatchConfig, MatchEvent, MatchResult, MatchStats,
  Phase, PlayerData, Pos, ShotInfo, Side, Stance, Tactics, TeamSetup,
} from '../shared/types';

/* ------------------------------------------------------------------ */
/* Brain -> body                                                        */
/* ------------------------------------------------------------------ */

export interface PassRequest {
  k: 'pass';
  /** slot of the receiver */
  to: number;
  act: Act;
  /** share of the run of the receiver that is anticipated: 1 = where he will be (default), 0 = into his hands now */
  lead?: number;
  /** 0 = tense, 1 = high and slow ball over the arms of the defenders */
  loft?: number;
  /** multiplies the usual speed of a pass of this length */
  speed?: number;
  /** meeting point chosen by the thrower instead of the run of the receiver (kempa, long throw into the space) */
  at?: { x: number; y: number; z: number };
}

export interface ShotRequest {
  k: 'shot';
  act: Act;
  /** aimed point of the goal mouth, in the world: z -1.5..1.5, y 0..2 */
  z: number;
  y: number;
  /** 0..1 */
  power: number;
  /** ball that turns at the bounce, -1..1: side of the turn, positive = towards +z */
  spin?: number;
  lob?: boolean;
  /** hits the floor in front of the goalkeeper before it goes up to `y` */
  bounce?: boolean;
  /** the ball stays in the hand until a 'release' request, or the last moment before the landing */
  hold?: boolean;
}

export type ActRequest =
  | PassRequest
  | ShotRequest
  | { k: 'release'; z?: number; y?: number; power?: number }
  | { k: 'feint'; act: Act }
  | { k: 'jump' }
  | { k: 'block'; jump: boolean }
  | { k: 'tackle'; on: number }
  | { k: 'steal' }
  | { k: 'save'; z: number; y: number }
  | { k: 'emote'; act: Act; v?: number };

/** What a brain (AI or human) wants. Filled every tick, executed by move.ts and actions.ts within physical limits. */
export interface Intent {
  /** wanted direction in the world, length 0..1 of the top speed of the moment */
  mx: number;
  mz: number;
  sprint: boolean;
  /** wanted yaw; null = direction of the run, or the ball when he stands or defends */
  face: number | null;
  stance: Stance;
  /** started as soon as the body is free, then cleared */
  act: ActRequest | null;
  look: { x: number; y: number; z: number } | null;
  /** wish of the ball carrier: true = bounces the ball as soon as possible, false = never, null = the body decides */
  dribble: boolean | null;
}

/* ------------------------------------------------------------------ */
/* Athletes                                                            */
/* ------------------------------------------------------------------ */

/** A player of the squad: what must survive when he sits on the bench. */
export interface Member {
  readonly pid: string;
  readonly num: number;
  readonly side: Side;
  readonly data: PlayerData;
  /** attributes for both jobs, so that anybody can play anywhere (badly) */
  readonly field: FieldAttrs;
  readonly keeper: KeeperAttrs;
  /** long-term freshness, follows the match clock: 1 fresh .. 0 exhausted */
  energy: number;
  /** short-term breath, real time: emptied by a few long sprints, back in half a minute */
  breath: number;
  yellow: number;
  twoMin: number;
  red: boolean;
  /** in one of the seven slots of his team */
  onCourt: boolean;
}

/** Physical and technical values of the moment, computed by skills.ts from the attributes, the fatigue and the level. */
export interface Skills {
  /** top speed of a sprint, usual run, sideways, backwards, defensive side steps (m/s) */
  sprint: number;
  run: number;
  side: number;
  back: number;
  shuffle: number;
  /** m/s² from a standing start, braking, sideways (turns) */
  accel: number;
  brake: number;
  grip: number;
  /** rad/s when standing */
  turn: number;
  /** height of the feet in a full jump, m */
  jump: number;
  /** fingertips above the floor with raised arms, standing */
  reachUp: number;
  /** hand from the axis of the body, arm stretched sideways, without a step */
  reachOut: number;
  mass: number;
  /** techniques: 0 = amateur, 1 = best of the world (about -0.2 .. 1.1) */
  q: Record<keyof FieldAttrs, number>;
  qk: Record<keyof KeeperAttrs, number>;
}

/** Forced motion of the legs during a scripted action (feint, tackle, dive, stumble). */
export interface Drive {
  on: boolean;
  vx: number;
  vz: number;
  /** acceleration allowed to reach this velocity, m/s² */
  acc: number;
}

export type DribbleState =
  | 0   // has not dribbled since he got the ball
  | 1   // dribbling
  | 2;  // dribble finished: three steps, three seconds, no second dribble

/** Short memory of the brain of one player, free for src/sim/ai. */
export interface Mind {
  /** what he is doing, for the brain and for the debug view */
  task: string;
  /** World.time at which the task started, and until which a decision is kept */
  since: number;
  until: number;
  /** point he runs to (also read by the passers: a brain stops there) */
  x: number;
  z: number;
  /** slot of the opponent he looks after in defence, -1 = none */
  mark: number;
  /** random value -1..1 of this player, so that nobody moves like his neighbour */
  mood: number;
  /** number of the last throw or action he already reacted to */
  seen: number;
}

export interface Athlete {
  /* ---- identity ---- */
  readonly slot: number;
  readonly side: Side;
  /** 0..6 in the team, 0 = goalkeeper slot */
  readonly index: number;
  readonly pos: Pos;
  member: Member;
  /** false: nobody in this slot (suspension) */
  on: boolean;
  /** walks to the bench and does not take part any more; `next` takes his place there (null: the slot stays empty) */
  out: boolean;
  next: Member | null;
  skill: Skills;
  /** index of the controller that drives him, -1 = AI */
  human: number;

  /* ---- body ---- */
  x: number;
  /** height of the feet */
  y: number;
  z: number;
  vx: number;
  vz: number;
  /** velocity he is trying to reach (after the physical limits), exported as wx / wz */
  wx: number;
  wz: number;
  yaw: number;
  yawRate: number;
  /** feet off the floor */
  air: boolean;
  /** share of the top speed that the current action leaves to the legs */
  legs: number;
  drive: Drive;
  /** distance run since the last foot plant, for the steps and their sounds */
  stride: number;
  /** strong braking or landing already announced by a 'step' event: seconds before the next one */
  stepMute: number;

  /* ---- action, see src/shared/actions.ts ---- */
  act: Act;
  actT: number;
  actKey: number;
  actDur: number;
  /** real take-off and landing instants of a jump, 0 when the action has no jump */
  actUp: number;
  actDown: number;
  actVar: number;
  tx: number;
  ty: number;
  tz: number;
  /** the key instant was played */
  keyed: boolean;
  /** request that started the action */
  req: ActRequest | null;
  /** latest instant (actT) at which a ball held in the air must leave the hand */
  actLast: number;
  /** jump in progress: World.time of the take-off and time in the air (kept when the action changes in the air) */
  jumpAt: number;
  jumpFor: number;
  intent: Intent;
  /** last request seen and World.time at which it was new: old requests are forgotten */
  asked: ActRequest | null;
  askedAt: number;

  /* ---- with the ball ---- */
  /** seconds since he got the ball */
  ballT: number;
  /** seconds with the ball in the hands without dribbling (rule of the 3 seconds) */
  holdT: number;
  /** steps made with the ball in the hands (rule of the 3 steps) */
  steps: number;
  dribble: DribbleState;
  /** phase of the bounce 0..1, 0 = leaves the hand, 0.5 = floor */
  bouncePhase: number;

  /* ---- duel ---- */
  /** slot of the opponent in body contact, -1 = none; seconds of this contact */
  contact: number;
  contactT: number;
  /** how firmly he is held, 0 free .. 1 neutralised, by whom, and seconds since the hold is firm */
  grip: number;
  gripBy: number;
  gripT: number;
  /** seconds during which he is off balance (beaten by a feint, pushed): slow to react */
  off: number;

  /* ---- shared perception, refreshed once per tick by sense.ts ---- */
  /** nearest opponent and his distance */
  opp: number;
  oppD: number;
  /** nearest opponent on the way to the goal he attacks, and his distance */
  guard: number;
  guardD: number;
  /** 0 = free .. 1 = closely marked */
  pressure: number;
  /** distance to the line of the goal he attacks and of his own goal */
  goalD: number;
  ownD: number;
  /** World.time from which he has understood the current flight of the ball */
  readAt: number;
  /** id of the last flight he tried to intercept or block */
  triedFlight: number;

  mind: Mind;
}

/* ------------------------------------------------------------------ */
/* Ball                                                                */
/* ------------------------------------------------------------------ */

/** Point mass with spin: the ball itself, and the copies used for predictions. */
export interface Flying {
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
}

export type ShotOutcome = 'flying' | 'goal' | 'save' | 'block' | 'frame' | 'miss';

export interface ShotDetail {
  /** published in the events */
  info: ShotInfo;
  kmh: number;
  /** aimed point of the goal mouth */
  aimZ: number;
  aimY: number;
  /** without any touch the ball would enter the goal */
  onTarget: boolean;
  /** slot of the goalkeeper who faces it, -1 = empty goal */
  keeper: number;
  /** pid of the passer who gave the ball just before */
  assist?: string;
  outcome: ShotOutcome;
}

/** A ball thrown on purpose. Read by receivers, interceptors, goalkeepers, rules and statistics. */
export interface Flight {
  kind: 'pass' | 'shot';
  /** number of the throw in the match */
  id: number;
  /** thrower */
  from: number;
  side: Side;
  act: Act;
  /** World.time of the release, release point */
  t0: number;
  x0: number;
  y0: number;
  z0: number;
  /** pass: slot of the receiver; shot: -1 */
  to: number;
  /** pass: meeting point with the receiver; shot: where the ball crosses the goal line (without touch) */
  x: number;
  y: number;
  z: number;
  /** World.time of the arrival at this point */
  t1: number;
  /** m/s at the release */
  speed: number;
  /** the throw is meant to hit the floor once */
  bounce: boolean;
  shot: ShotDetail | null;
}

/** Predicted positions of the free ball, one sample per tick from `t0`. Valid while `rev` is the one of the ball. */
export interface BallPath {
  rev: number;
  t0: number;
  n: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
}

export interface BallBody extends Flying {
  state: BallState;
  /** slot of the athlete who holds or dribbles it, -1 = none */
  owner: number;
  /** last athlete who touched it, -1 = none */
  touch: number;
  /** the throw in progress, null when the ball is held or bounces around freely */
  flight: Flight | null;
  /** goal (end = +1 / -1) in which the ball is, 0 = outside of the nets */
  inGoal: number;
  /** the goal or the exit of this ball was already judged */
  judged: boolean;
  /** thrown from the outside of the court (throw-in): the lines count only after it came in */
  entering: boolean;
  /** changes every time something else than gravity, air and floor acts on the ball */
  rev: number;
  path: BallPath;
  /** World.time of the last contact with the frame of a goal and with a net, to emit one event per contact */
  frameAt: number;
  netAt: number;
  /** seconds since the last change of state, for the smooth transitions of the hand */
  stateT: number;
}

/* ------------------------------------------------------------------ */
/* Teams, referees, rules                                              */
/* ------------------------------------------------------------------ */

export interface Suspension {
  member: Member;
  /** slot that stays empty */
  slot: number;
  /** seconds of match clock left */
  left: number;
}

export interface Team {
  readonly side: Side;
  readonly setup: TeamSetup;
  /** whole squad, goalkeepers included */
  readonly members: Member[];
  /** direction of attack on x in this period */
  dir: 1 | -1;
  score: number;
  tactics: Tactics;
  timeoutsLeft: number;
  timeoutWanted: boolean;
  yellows: number;
  suspensions: Suspension[];
  /** substitutions asked in the menu, made at the next stoppage */
  subs: { out: string; in: string }[];
  /** strength of the brain, 0 beginner .. 4 legend, and attribute points added to its players */
  level: number;
  edge: number;
}

export type RestartKind = 'throwOff' | 'freeThrow' | 'throwIn' | 'goalThrow' | 'sevenMetre';

/** The throw that will bring the ball back into play. Null while the ball is live. */
export interface Restart {
  kind: RestartKind;
  side: Side;
  /** where the thrower must stand */
  x: number;
  z: number;
  /** slot of the thrower */
  taker: number;
  /** phaseT before which the referee does not allow the throw */
  earliest: number;
  /** the throw needs the whistle of the referee */
  whistle: boolean;
  /** the thrower is in place with the ball and may throw now: he is expected to do it */
  ready: boolean;
  /** World.time at which it became ready */
  readyAt: number;
}

export interface RefereeBody {
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  act: Act;
  actT: number;
  actKey: number;
  actDur: number;
  arg: number;
}

export interface Clock {
  /** 1, 2 = halves, 3, 4 = extra time, 5 = shoot-out */
  period: number;
  /** match clock since the start of the period */
  seconds: number;
  /** length of the period */
  length: number;
  running: boolean;
  /** seconds of match clock per real second */
  rate: number;
}

/** The attack in progress: passive play, statistics, rhythm of the brains. */
export interface AttackRecord {
  side: Side | -1;
  /** real seconds of play since the possession started, and since the last free throw or shot */
  t: number;
  quiet: number;
  passes: number;
  /** 0 = no warning, otherwise passes left + 1 (exported as FrameState.passive) */
  passive: number;
  /** fast break: the defence is not back yet */
  fast: boolean;
  /** last passes of this attack, newest last (slots) */
  chain: number[];
  /** last attacker who had the ball in his hands: he is the one who loses it */
  holder: number;
  /** slot of the last passer and World.time of his pass, for the assists */
  passer: number;
  passAt: number;
}

/** Facts found by the physics during the tick, judged by flow.ts at the end of the tick. */
export interface Signals {
  /** end of the goal entered by the whole ball, 0 = none */
  goal: number;
  /** the whole ball left the court: over a side line or an outer goal line */
  out: '' | 'side' | 'line';
  outX: number;
  outZ: number;
  /** the ball hit a post or the bar */
  frame: boolean;
  /** speed of the last impact on the floor, 0 = none in this tick */
  floor: number;
}

/** Two opponents or team mates who touch each other in this tick (move.ts), a < b. */
export interface BodyContact {
  a: number;
  b: number;
  /** speed at which they met, m/s; 0 while they stay in contact */
  speed: number;
}

/** What a human controller is doing (human.ts). */
export interface Pilot {
  controller: Controller;
  slot: number;
  /** buttons of the previous tick */
  btn: number;
  /** seconds since the shot button was pressed, -1 = not loading */
  loading: number;
  /** 0..1 shown by the HUD */
  charge: number;
  /** aim point shown in the goal [z, y]; never modified in place (frames keep a reference) */
  aim: [number, number] | null;
  /** World.time of the last change of player, to avoid flickering */
  switchedAt: number;
  /** seconds since the pass button was pressed, -1 = not pressed */
  passing: number;
  /** without the ball in attack: asks for it */
  calls: boolean;
  /** hidden toy cannon (cannon.ts): on his shoulder; World.time of the last throw and of the last use */
  cannon: boolean;
  firedAt: number;
  cannonAt: number;
  /** cannon with the ball: the button is down, he aims at the goal */
  aiming: boolean;
  /** cannon without the ball: wanted direction on the floor (null = no wish), given exactly by the mouse or roughly by the stick, and the opponent aimed at (slot, -1 = nobody) */
  heading: number | null;
  direct: boolean;
  foe: number;
}

/** What a goalkeeper has read of the shot in progress (keeper.ts). */
export interface KeeperMind {
  /** id of the flight that was read, -1 = none */
  flight: number;
  /** World.time at which he starts his move, and at which the ball crosses his plane */
  goAt: number;
  hitAt: number;
  /** point he goes to, in the world */
  x: number;
  y: number;
  z: number;
  /** where his hand or foot is during the save */
  hx: number;
  hy: number;
  hz: number;
  /** speed of this hand or foot, m/s */
  speed: number;
  /** the ball was already touched or missed in this flight */
  done: boolean;
}

export interface World {
  /** foam balls of the hidden toy cannon */
  shells: Shell[];
  /** hidden cartoon bomb (bomb.ts) */
  bomb: Bomb | null;
  readonly config: MatchConfig;
  readonly rng: Rng;
  tick: number;
  /** real seconds since the start of the match */
  time: number;

  phase: Phase;
  phaseT: number;
  /** the ball is in play: goals count, faults are judged */
  live: boolean;
  /** side that owns or will restart the ball */
  possession: Side | -1;
  clock: Clock;
  restart: Restart | null;
  attack: AttackRecord;
  signals: Signals;
  /** side that made the first throw-off of the match */
  firstThrow: Side;
  /** score at half-time */
  halfScore: [number, number];

  teams: [Team, Team];
  /** 14 slots: side * 7 + index */
  athletes: Athlete[];
  ball: BallBody;
  /** slot of the athlete in charge of a ball that is not in play (behind a goal, in a net), -1 = nobody */
  fetcher: number;
  /** last shot, kept after its end: goals after a rebound, statistics */
  shot: Flight | null;
  /** number of throws since the start */
  flights: number;
  /** pairs in contact during this tick: the first `touching` entries (objects reused) */
  contacts: BodyContact[];
  touching: number;
  keepers: [KeeperMind, KeeperMind];
  referees: [RefereeBody, RefereeBody];
  pilots: Pilot[];
  /** memory of the brain of each team (ai/plan.ts) */
  plans: [TeamPlan, TeamPlan];

  events: MatchEvent[];
  /** events before this index were already read by stats.ts */
  counted: number;
  stats: MatchStats;
  result: MatchResult | null;
  /** seven metre throws or practice in progress (series.ts), null during a match */
  series: Series | null;
  frame: FrameState;
}

/* ------------------------------------------------------------------ */
/* Small helpers used everywhere                                       */
/* ------------------------------------------------------------------ */

export type EventFields = Omit<MatchEvent, 'tick' | 'type'>;

export function emit(w: World, type: EventType, fields: EventFields): void {
  const e = fields as MatchEvent;
  e.tick = w.tick;
  e.type = type;
  w.events.push(e);
}

export const isKeeper = (a: Athlete) => a.index === 0;
/** in the goal area that he defends, or just behind its goal line */
export function inOwnArea(w: World, a: Athlete): boolean {
  const end = -w.teams[a.side].dir;
  return a.x * end > COURT.halfLength - COURT.goalArea - 1 && goalDistance(Math.min(a.x * end, COURT.halfLength) * end, a.z, end) < COURT.goalArea;
}
/** on the court and taking part in the game */
export const plays = (a: Athlete) => a.on && !a.out;
/** two minutes: still on his way to the bench, nobody replaces him */
export const banished = (a: Athlete) => a.on && a.out && a.next === null;
export const holderOf = (w: World): Athlete | null => (w.ball.owner < 0 ? null : w.athletes[w.ball.owner]);
/** the seven slots of a side are contiguous: for (let i = first(side); i < first(side) + 7; i++) */
export const first = (side: Side) => side * 7;

/* ------------------------------------------------------------------ */
/* TUNING: every number that shapes the game                            */
/* ------------------------------------------------------------------ */

export const TUNING = {
  /** Values for a quality q: 0 = attribute 50, 1 = attribute 95 (see skills.ts). [at 0, at 1] */
  skills: {
    /** m/s: 90 gives 8.3, a slow pivot (58) 6.6 */
    sprint: [6.15, 8.55],
    /** share of the sprint for the usual run, sideways and backwards */
    run: 0.64,
    side: 0.5,
    back: 0.46,
    /** defensive side steps, m/s */
    shuffle: [2.75, 3.65],
    accel: [6.2, 9.4],
    brake: [7.6, 10.4],
    grip: [6.6, 9.4],
    turn: [7.5, 11.5],
    /** height of the jump of a shot, m */
    jump: [0.43, 0.88],
    /** fingertips with raised arms, share of the height; arm stretched sideways, share of the height */
    reachUp: 1.275,
    reachOut: 0.43,
    /** attribute points lost when exhausted (energy 0) */
    tiredLoss: 14,
    /** share of the speed lost when exhausted, and out of breath */
    tiredSpeed: 0.13,
    breathSpeed: 0.12,
    /** attribute points of the AI players against humans, by difficulty */
    edge: [-9, -4, 0, 3, 6],
  },

  move: {
    /** radius of a body, m */
    radius: 0.3,
    /** the speed goes to the wanted speed with this time constant (then limited by the accelerations), s */
    response: 0.14,
    /** ball in the hand or dribbled: share of the speed kept */
    withBall: 0.94,
    /** share of the acceleration left at top speed */
    fadeAtTop: 0.12,
    /** above this speed the chest must follow the run, within this angle */
    twistSpeed: 4.2,
    twist: 1.15,
    /** rad/s left when turning at full sprint, share of the standing value */
    turnAtSpeed: 0.45,
    /** rotation accelerates at most by this, rad/s² */
    turnAccel: 85,
    /** margin kept by the feet in front of the goal area line, m */
    lineMargin: 0.17,
    /** distance between two bodies at which they start to slow each other down, m beyond the contact */
    softZone: 0.14,
    /** share of the approach speed given back when two bodies meet */
    bodyBounce: 0.05,
    /** run-off area used by the players, m beyond the lines */
    offX: 2.4,
    offZ: 1.7,
  },

  stamina: {
    /** energy lost per second of match clock: standing, and at full sprint in addition */
    base: 0.00005,
    run: 0.00044,
    /** energy lost by a jump, a duel */
    jump: 0.0007,
    duel: 0.0009,
    /** energy won back per second of match clock on the bench, and at half-time */
    bench: 0.00042,
    halfTime: 0.12,
    /** breath lost per second of full sprint, won back per second at rest */
    sprint: 0.085,
    recover: 0.055,
  },

  ball: {
    /** air: lift of a spinning ball (1 = measured on other balls of this size) */
    magnus: 1,
    /** share of the spin lost per second in the air */
    spinLoss: 0.22,
    /** the restitution of a Taraflex floor falls with the speed of the impact */
    bounceSoft: 0.03,
    bounceFall: 0.006,
    bounceMin: 0.55,
    /** friction of the resin-covered ball on the floor, and share of the slip given back (elastic skin) */
    friction: 0.55,
    grab: 0.15,
    /** below this speed the ball stops bouncing and rolls */
    rollBelow: 0.45,
    rollLoss: 0.55,
    /** posts and bar: speed kept, friction, radius of their edges */
    frameBounce: 0.62,
    frameFriction: 0.25,
    frameEdge: 0.012,
    /** net: spring (1/s²) and damper (1/s) that stop the ball, tangential loss (1/s) */
    netSpring: 260,
    netDamp: 85,
    netDrag: 9,
    /** boards around the run-off area: speed kept, by a live ball and by a dead one */
    wallBounce: 0.38,
    deadBounce: 0.12,
    /** longest step of the ball in the collision tests, m (post = 0.08, ball = 0.19) */
    maxStep: 0.045,
  },

  carry: {
    /** time to bring the ball from the point of the catch to the usual place, s */
    settle: 0.09,
    /** dribble: fall, rise and time in contact with the hand, s */
    fall: 0.17,
    rise: 0.25,
    push: 0.12,
    /** the carrier starts to dribble when he ran this number of steps with nothing in front of him */
    autoSteps: 1.6,
    /** length of a step: a + b * speed, m */
    stepBase: 0.48,
    stepSpeed: 0.2,
  },

  pass: {
    /** m/s = a + b * distance - c * distance² (13.7 at 6 m, 17 at 10 m, 23 at 20 m) */
    speed: [7.5, 1.15, 0.019],
    /** fastest pass for a quality of 0 and 1, m/s */
    max: [18.5, 27],
    /** share of the speed lost by a high ball */
    loftSlow: 0.42,
    /** direction error (1 sigma, radians) for a quality of 0 and 1 */
    error: [0.044, 0.015],
    /** share of the passes that slip, and factor of their error */
    slip: 0.02,
    slipError: 1.9,
    /** multiplied by 1 + ... : closely marked, while running at full speed, difficult gesture */
    errorPressure: 0.9,
    errorRun: 0.35,
    /** height of the meeting point, share of the height of the receiver: normal, bounce pass, high ball */
    chest: 0.74,
    low: 0.46,
    high: 1.12,
    /** the ball is taken in front of the body, m */
    ahead: 0.36,
    /** backspin given by the fingers, rad/s */
    spin: 28,
    /** a bounce pass hits the floor at this share of the way */
    bounceAt: 0.62,
  },

  catch: {
    /** hands from the axis of the body when the catch is comfortable, and with the arms stretched, m */
    easy: 0.55,
    /** probability of a bad catch: base, for each metre of stretch beyond the easy distance, for each m/s above 17 */
    fumble: 0.006,
    fumbleStretch: 0.16,
    fumbleSpeed: 0.012,
    fumblePressure: 0.055,
    fumbleBlind: 0.05,
    /** share of these risks removed by the best hands */
    skill: 0.65,
    /** lowest and highest (share of the reach) ball that hands can take */
    low: 0.12,
    high: 1.02,
    /** a rolling or low ball is picked up within this distance, below this height */
    pickup: 0.62,
    pickupHeight: 0.55,
  },

  intercept: {
    /** seconds needed to understand a pass, quality 0 and 1; random part */
    react: [0.34, 0.2],
    reactNoise: 0.05,
    /** speed of the arm towards the ball, m/s */
    arm: 6.5,
    /** probability to touch a ball that the hand reaches, quality 0 and 1 */
    touch: [0.14, 0.42],
    /** share of the touched balls that stay in the hands (slow pass, close to the body) */
    clean: 0.45,
  },

  shot: {
    /** km/h at full power for a quality of 0 and 1 (jump shot of a back) */
    kmh: [90, 131],
    /** share of the speed at zero power */
    soft: 0.7,
    /** km/h won with a run-up at 6 m/s */
    runUp: 7,
    /** share of this speed by gesture */
    stand: 0.97, jump: 1, wing: 0.8, hip: 0.9, dive: 0.8, seven: 0.86, kempa: 0.66,
    /** m/s of a lob and of a spin shot */
    lob: [9.2, 11.8],
    spinSpeed: 13.5,
    /** rad/s: usual backspin, and turn of a spin shot */
    back: 32,
    /** hidden toy cannon: km/h, and error at the goal for each metre of distance */
    cannon: 168,
    cannonError: 0.008,
    spinRate: 125,
    /** error at the goal (1 sigma, m) = (a + b * distance) * lerp(c, d, quality) */
    error: [0.085, 0.021],
    errorSkill: [1.5, 0.8],
    /** share of this error for a person who aims by himself */
    errorHuman: 0.55,
    /** vertical error, share of the lateral one */
    errorUp: 0.75,
    /** multiplied by 1 + ... : closely marked, off balance or held, exhausted, full power */
    errorPressure: 0.5,
    errorHeld: 0.7,
    errorTired: 0.25,
    errorPower: 0.18,
    /** a ball held in the air: hang time at most, arm swing after the decision, last moment before the landing, s */
    hang: 0.25,
    swing: 0.085,
    beforeLanding: 0.05,
    /** share of the run lost at the take-off */
    takeOffLoss: 0.1,
  },

  block: {
    /** half width covered by two raised arms, and by the trunk, m (without the ball) */
    arms: 0.27,
    trunk: 0.2,
    /** height of the jump of a block, share of a full jump */
    jump: 0.62,
    /** a ball in the zone of the arms is touched with this probability, quality 0 and 1 */
    touch: [0.55, 0.95],
    /** share of the speed kept by a blocked ball, and by a ball that is only brushed; share of the brushed balls */
    keep: 0.32,
    brushKeep: 0.86,
    brush: 0.22,
  },

  keeper: {
    /** distance to the goal line: far shot, 6 m, wing; m */
    outFar: 1.45,
    outNear: 2.3,
    outWing: 0.75,
    outSeven: 1.7,
    /** reaction after the release, quality 0 and 1, s */
    react: [0.265, 0.165],
    /** time won when he has read the arm of the shooter, and probability to read it, quality 0 and 1 */
    cueGain: 0.12,
    cue: [0.18, 0.56],
    /** probability to start on the wrong side, and time lost */
    fooled: [0.24, 0.08],
    fooledCost: 0.14,
    /** error of the hand (1 sigma, m) */
    error: [0.17, 0.075],
    /** hand and foot speed, m/s */
    hand: [5.6, 8.2],
    /** reach on each side without and with a push of the legs, m */
    reach: 1.15,
    push: 0.5,
    /** radius covered by a hand with the forearm, by the trunk, m (without the ball) */
    handRadius: 0.1,
    trunkRadius: 0.21,
    /** back on his feet this long after the ball passed him, when the play goes on, s */
    up: 0.34,
    /** he runs back when he is this far from his place and the other team has the ball, m */
    hurry: 0.9,
    /** share of the touched balls that he keeps: slow ball in front of him */
    hold: 0.42,
  },

  duel: {
    /** the defender can hold the attacker below this distance between the bodies, m */
    reach: 0.92,
    /** the same with the arms open, m */
    tackleReach: 1.3,
    /** speed at which a hold closes, 1/s: base, per point of quality of difference */
    close: 2.3,
    closeSkill: 1.1,
    /** opens again when the attacker gets away, 1/s */
    open: 3.4,
    /** speed left to an attacker who is completely held */
    slow: 0.22,
    /** the referee whistles when the hold is this firm for this time, s */
    whistleGrip: 0.86,
    whistleTime: 0.16,
    whistleTackle: 0.03,
    /** a feint sends the defender the wrong way with this probability, equal qualities; per point of quality */
    feint: 0.42,
    feintSkill: 0.55,
    /** seconds of lost balance of a beaten defender */
    beaten: 0.48,
  },

  sense: {
    /** an opponent disturbs a gesture within this distance, m; and completely below this one */
    far: 2.1,
    near: 0.75,
    /** weight of an opponent who is not on the way to the goal */
    behind: 0.45,
  },

  flow: {
    /** seconds */
    intro: 7,
    goal: 1.3,
    halfTime: 5,
    timeout: 12,
    /** waiting time before a throw: usual and quick */
    throwOff: [1.6, 0.35],
    freeThrow: [0.9, 0.25],
    throwIn: 0.35,
    sevenMetre: 2.2,
    /** a seven metre throw does not wait longer for the ball, s */
    ballBoy: 4.5,
    /** the body may lean this far over a line before the foot is outside, m */
    footOut: 0.05,
    /** the ball is given to the thrower when he did not get it after this time (never a stuck match) */
    rescue: 9,
    /** after this time the referee is not strict any more on the place of a throw */
    patience: 8,
    /** a loose ball that nobody takes is dead after this time */
    looseLimit: 7,
    /** two minutes: the play waits at most this long for the punished player to leave the court */
    leaving: 9,
    /** passive play: seconds of play without a threat before the warning */
    passiveAfter: 27,
    /** distance of the opponents at a throw, m */
    distance: 3,
    /** tolerance of the referees: part of a fourth step, seconds with the ball */
    stepsTolerance: 0.35,
    holdTolerance: 0.35,
  },
};

/** a value of TUNING given for the qualities 0 and 1 */
export const byQuality = (range: readonly number[], q: number) => range[0] + (range[1] - range[0]) * q;

/** seconds of match clock for one tick */
export const clockStep = (w: World) => DT * w.clock.rate;
