/**
 * Facade of the match engine: builds the world, runs the ticks, publishes the frames and the events.
 *
 * Order of a tick: rules that wait (clock, restarts) -> perception -> brains (humans, AI) -> hands that prepare for the
 * ball -> actions -> legs and bodies -> ball -> duels -> judgement of the referees -> statistics -> frame.
 */
import { Act } from '../shared/actions';
import { DT, RULES } from '../shared/constants';
import { POSITIONS } from '../shared/court';
import { createFrame } from '../shared/frame';
import { clamp01 } from '../shared/math';
import { Rng } from '../shared/rng';
import { Phase, Stance } from '../shared/types';
import type {
  Controller, FrameState, IMatch, MatchConfig, MatchEvent, MatchResult, MatchStats, PlayerFrame, PlayerInput, Side, Tactics, TeamSetup,
} from '../shared/types';
import { updateActions } from './actions';
import { think } from './ai/brain';
import { createPlan } from './ai/plan';
import { createPath, stepBall } from './ball';
import { dropBomb, updateBomb } from './bomb';
import { bribe } from './bribe';
import { cannonHeat, fireCannon, updateCannon } from './cannon';
import { updateDuels } from './duel';
import { judge, kickOff, startMatch, updateFlow } from './flow';
import { carryBall, prepareHands, touchBodies } from './hands';
import { setPilots, updateHumans } from './human';
import { createKeeperMind, updateKeepers } from './keeper';
import { moveAthletes } from './move';
import { updateReferees } from './referees';
import { sense } from './sense';
import { createMember, createSkills, refreshSkills } from './skills';
import { createStats, updateStats } from './stats';
import { TUNING, first } from './world';
import type { Athlete, BallBody, Intent, Member, RefereeBody, Team, World } from './world';

export class Match implements IMatch {
  readonly config: MatchConfig;
  readonly frame: FrameState;
  /** whole state of the engine: for the tools and the tests of src/sim only */
  readonly world: World;

  constructor(config: MatchConfig) {
    this.config = config;
    this.world = createWorld(config);
    this.frame = this.world.frame;
    startMatch(this.world);
    sense(this.world);
    exportFrame(this.world);
  }

  step(inputs: readonly PlayerInput[]): void {
    const w = this.world;
    w.tick++;
    w.time = w.tick * DT;
    const s = w.signals;
    s.goal = 0; s.out = ''; s.frame = false; s.floor = 0;

    updateFlow(w, DT);
    sense(w);
    updateHumans(w, inputs);
    think(w);
    prepareHands(w);
    updateKeepers(w);
    updateActions(w, DT);
    moveAthletes(w, DT);
    carryBall(w, DT);
    if (w.ball.owner < 0) stepBall(w, DT, touchBodies);
    updateDuels(w, DT);
    if (w.shells.length) updateCannon(w, DT);
    if (w.bomb) updateBomb(w, DT);
    judge(w);
    updateReferees(w, DT);
    updateStats(w);
    if ((w.tick & 1) === 0) { // the fatigue is slow: one athlete at a time
      const a = w.athletes[(w.tick >> 1) % 14];
      refreshSkills(a, w.teams[a.side].edge);
    }
    exportFrame(w);
  }

  drainEvents(): MatchEvent[] {
    const e = this.world.events;
    this.world.events = [];
    this.world.counted = 0;
    return e;
  }

  get stats(): MatchStats { return this.world.stats; }
  get result(): MatchResult | null { return this.world.result; }

  skipIntro(): void { kickOff(this.world); }

  setTactics(side: Side, tactics: Partial<Tactics>): void { Object.assign(this.world.teams[side].tactics, tactics); }

  requestTimeout(side: Side): void { this.world.teams[side].timeoutWanted = true; }

  substitute(side: Side, outPid: string, inPid: string): void { this.world.teams[side].subs.push({ out: outPid, in: inPid }); }

  fireCannon(index: number): boolean { return fireCannon(this.world, index); }

  dropBomb(index: number): boolean { return dropBomb(this.world, index); }
  payReferee(index: number): boolean { return bribe(this.world, index); }

  setControllers(controllers: Controller[]): void {
    this.config.controllers = controllers;
    setPilots(this.world, controllers);
    setLevels(this.world);
  }
}

/* ------------------------------------------------------------------ */
/* Construction                                                        */
/* ------------------------------------------------------------------ */

function createWorld(config: MatchConfig): World {
  const rng = new Rng(config.seed);
  const teams: [Team, Team] = [createTeam(0, config.teams[0]), createTeam(1, config.teams[1])];
  const athletes: Athlete[] = [];
  for (let slot = 0; slot < 14; slot++) athletes.push(createAthlete(slot, teams[slot < 7 ? 0 : 1], rng));
  const w: World = {
    config, rng, tick: 0, time: 0, phase: Phase.Intro, phaseT: 0, live: false, possession: -1,
    clock: { period: 1, seconds: 0, length: RULES.half, running: false, rate: RULES.half / config.halfSeconds },
    restart: null,
    attack: { side: -1, t: 0, quiet: 0, passes: 0, passive: 0, fast: false, chain: [], holder: -1, passer: -1, passAt: 0 },
    signals: { goal: 0, out: '', outX: 0, outZ: 0, frame: false, floor: 0 },
    firstThrow: rng.chance(0.5) ? 0 : 1, halfScore: [0, 0],
    teams, athletes, ball: createBall(), fetcher: -1, shot: null, flights: 0, contacts: [], touching: 0,
    keepers: [createKeeperMind(), createKeeperMind()],
    referees: [createReferee(-1), createReferee(1)],
    pilots: [], plans: [createPlan(), createPlan()], events: [], counted: 0,
    stats: createStats(teams.map((t) => ({ side: t.side, pids: t.members.map((m) => m.pid) }))),
    result: null, series: null, shells: [], bomb: null, frame: createFrame(),
  };
  setPilots(w, config.controllers);
  setLevels(w);
  return w;
}

function createTeam(side: Side, setup: TeamSetup): Team {
  return {
    side, setup, members: setup.squad.map((p) => createMember(side, p)), dir: side === 0 ? 1 : -1, score: 0, tactics: { ...setup.tactics },
    timeoutsLeft: RULES.teamTimeouts, timeoutWanted: false, yellows: 0, suspensions: [], subs: [], level: 2, edge: 0,
  };
}

/** Difficulty: only the players of the computer against a human team are stronger or weaker. */
function setLevels(w: World): void {
  const human = [0, 1].map((s) => w.config.controllers.some((c) => c.side === s));
  for (const t of w.teams) {
    const facing = !human[t.side] && human[t.side === 0 ? 1 : 0];
    t.level = facing ? w.config.difficulty : human[t.side] ? 2 : w.config.difficulty;
    t.edge = facing ? TUNING.skills.edge[w.config.difficulty] : 0;
  }
  for (const a of w.athletes) refreshSkills(a, w.teams[a.side].edge);
}

const createIntent = (): Intent => ({ mx: 0, mz: 0, sprint: false, face: null, stance: Stance.Relaxed, act: null, look: null, dribble: null });

function createAthlete(slot: number, team: Team, rng: Rng): Athlete {
  const index = slot % 7, pos = POSITIONS[index];
  const member = starter(team, pos);
  member.onCourt = true;
  return {
    slot, side: team.side, index, pos, member, on: true, out: false, next: null, skill: createSkills(), human: -1,
    x: 0, y: 0, z: 0, vx: 0, vz: 0, wx: 0, wz: 0, yaw: 0, yawRate: 0, air: false, legs: 1, drive: { on: false, vx: 0, vz: 0, acc: 0 },
    stride: 0, stepMute: 0,
    act: Act.None, actT: 0, actKey: 0, actDur: 0, actUp: 0, actDown: 0, actVar: 0, tx: 0, ty: 0, tz: 0, keyed: false, req: null,
    actLast: 0, jumpAt: 0, jumpFor: 0, intent: createIntent(), asked: null, askedAt: 0,
    ballT: 0, holdT: 0, steps: 0, dribble: 0, bouncePhase: 0,
    contact: -1, contactT: 0, grip: 0, gripBy: -1, gripT: 0, off: 0,
    opp: -1, oppD: 99, guard: -1, guardD: 99, pressure: 0, goalD: 20, ownD: 20, readAt: 0, triedFlight: -1,
    mind: { task: '', since: 0, until: 0, x: 0, z: 0, mark: -1, mood: rng.range(-1, 1), seen: -1 },
  };
}

/** the player of the line-up, or somebody free when the line-up is incomplete */
function starter(team: Team, pos: Athlete['pos']): Member {
  const list = team.members, wanted = list.find((m) => m.pid === team.setup.lineup[pos] && !m.onCourt);
  return wanted ?? list.find((m) => !m.onCourt && (m.data.pos === 'GK') === (pos === 'GK')) ?? list.find((m) => !m.onCourt)!;
}

const createBall = (): BallBody => ({
  x: 0, y: 0.0945, z: 0, vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0, state: 'dead', owner: -1, touch: -1, flight: null, inGoal: 0,
  judged: false, entering: false, rev: 0, path: createPath(), frameAt: -9, netAt: -9, stateT: 0,
});

const createReferee = (side: number): RefereeBody => ({ x: side * 1.2, z: 5.2, vx: 0, vz: 0, yaw: Math.PI / 2, act: Act.None, actT: 0, actKey: 0, actDur: 0, arg: 0 });

/* ------------------------------------------------------------------ */
/* Frame                                                               */
/* ------------------------------------------------------------------ */

/** Copies the visible part of the world into the frame. Nothing in the frame points to an object that will change later. */
function exportFrame(w: World): void {
  const f = w.frame, b = w.ball, c = w.clock;
  f.tick = w.tick; f.phase = w.phase; f.phaseT = w.phaseT; f.possession = w.possession;
  f.clock.period = c.period; f.clock.seconds = c.seconds; f.clock.running = c.running;
  f.passive = w.attack.passive;
  for (let i = 0; i < 2; i++) exportTeam(w, i as Side);
  const o = f.ball;
  o.x = b.x; o.y = b.y; o.z = b.z; o.vx = b.vx; o.vy = b.vy; o.vz = b.vz; o.sx = b.sx; o.sy = b.sy; o.sz = b.sz;
  o.state = b.state; o.owner = b.owner;
  o.shot = b.flight?.kind === 'shot' && b.flight.shot!.outcome === 'flying';
  for (let i = 0; i < 14; i++) exportAthlete(w, w.athletes[i], f.players[i]);
  for (let i = 0; i < 2; i++) Object.assign(f.referees[i], w.referees[i]);
  const n = w.pilots.length;
  if (f.controlled.length !== n) { f.controlled = new Array(n).fill(-1); f.charge = new Array(n).fill(0); f.aim = new Array(n).fill(null); }
  for (let i = 0; i < n; i++) { f.controlled[i] = w.pilots[i].slot; f.charge[i] = w.pilots[i].charge; f.aim[i] = w.pilots[i].aim; }
  if (f.cannons.length || w.pilots.some((p) => p.cannon)) f.cannons = w.pilots.filter((p) => p.cannon && p.slot >= 0).map((p) => ({ slot: p.slot, heat: cannonHeat(w, p), foe: p.foe }));
  if (f.shells.length || w.shells.length) f.shells = w.shells.map(({ id, x, y, z }) => ({ id, x, y, z }));
  f.bomb = w.bomb ? { x: w.bomb.x, z: w.bomb.z, t: w.bomb.t } : null;
  const r = w.restart;
  if (!r) f.spot = null;
  else if (!f.spot) f.spot = { x: r.x, z: r.z };
  else { f.spot.x = r.x; f.spot.z = r.z; }
}

function exportTeam(w: World, side: Side): void {
  const t = w.teams[side], o = w.frame.teams[side], g = w.athletes[first(side)];
  o.score = t.score; o.dir = t.dir; o.timeoutsLeft = t.timeoutsLeft; o.yellows = t.yellows;
  Object.assign(o.tactics, t.tactics);
  o.emptyGoal = !g.on || g.member.data.pos !== 'GK';
  if (t.suspensions.length || o.suspensions.length) {
    o.suspensions = t.suspensions.map((s) => ({ pid: s.member.pid, num: s.member.num, left: Math.max(0, s.left) }));
  }
}

function exportAthlete(w: World, a: Athlete, o: PlayerFrame): void {
  const b = w.ball, mine = b.owner === a.slot, i = a.intent;
  o.pid = a.member.pid; o.num = a.member.num; o.pos = a.pos; o.hand = a.member.data.hand;
  o.on = a.on;
  o.x = a.x; o.y = a.y; o.z = a.z; o.vx = a.vx; o.vz = a.vz; o.wx = a.wx; o.wz = a.wz; o.yaw = a.yaw;
  o.stance = a.out ? Stance.Leaving : i.stance;
  o.act = a.act; o.actT = a.actT; o.actKey = a.actKey; o.actDur = a.actDur; o.actVar = a.actVar;
  o.tx = a.tx; o.ty = a.ty; o.tz = a.tz;
  o.ball = mine;
  o.dribble = mine && a.dribble === 1 ? a.bouncePhase : -1;
  if (i.look) { o.lx = i.look.x; o.ly = i.look.y; o.lz = i.look.z; }
  else if (mine) lookAhead(w, a, o);
  else { o.lx = b.x; o.ly = b.y; o.lz = b.z; }
  o.contact = a.contact;
  o.stamina = clamp01(a.member.energy * (0.55 + 0.45 * a.member.breath));
  o.human = a.human;
}

/** the carrier looks at the target of his gesture, otherwise at the goal */
function lookAhead(w: World, a: Athlete, o: PlayerFrame): void {
  if (a.act >= Act.PassStand && a.act <= Act.ShotKempa && a.act !== Act.Pickup) { o.lx = a.tx; o.ly = a.ty; o.lz = a.tz; return; }
  o.lx = w.teams[a.side].dir * 20; o.ly = 1.3; o.lz = a.z * 0.2;
}
