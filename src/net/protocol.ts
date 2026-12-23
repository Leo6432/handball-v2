/**
 * What travels between the devices during a match, in as few bytes as possible.
 *
 *   host  -> guests  SNAPSHOT  picture of one tick + the events that a guest has not confirmed yet     (may be lost)
 *   guest -> host    INPUT     last tenths of a second of his stick and buttons + confirmations        (may be lost)
 *   host  -> guests  STATS, RESULT (stats.ts) and JSON messages (messages.ts)                          (never lost)
 *
 * Every picture is complete: a lost packet is simply forgotten. Names, numbers and hands come from the match
 * configuration, which both devices build from the same database. All readers check sizes and ranges: a wrong packet
 * throws an error and is ignored.
 */
import { Act } from '../shared/actions';
import { clamp } from '../shared/math';
import { POSITIONS } from '../shared/court';
import { Phase, Stance } from '../shared/types';
import type {
  AttackPlay, BallState, DefenceSystem, EventType, FrameState, MatchConfig, MatchEvent, PlayerFrame, PlayerInput, RefereeFrame, Side, TeamFrame,
} from '../shared/types';
import { BitReader, BitWriter } from './bits';

/** to increase each time a packet or a message changes: devices with different versions refuse to play together */
export const PROTOCOL = 4;

/** first byte of a packet */
export const KIND = { snapshot: 1, input: 2, ping: 3, pong: 4, json: 16, stats: 17, result: 18 } as const;

/** a packet never exceeds what goes through the internet in one piece */
export const MAX_PACKET = 1150;
/** people in one match */
export const MAX_PEOPLE = 4;
/** foam balls of the toy cannons in one picture */
const MAX_SHELLS = 24;
/** last samples of the inputs repeated in each packet: 0.25 s, so that a lost packet costs nothing */
export const MAX_SAMPLES = 15;

/* ------------------------------------------------------------------ */
/* Tables: the position in the list is what travels. Only add at the end. */
/* ------------------------------------------------------------------ */

const EVENT_TYPES = [
  'whistle', 'phase', 'throwOff', 'pass', 'catch', 'fumble', 'bounce', 'dribble', 'shot', 'goal', 'save', 'frame', 'miss', 'block', 'net',
  'steal', 'turnover', 'contact', 'foul', 'freeThrow', 'sevenMetre', 'yellow', 'twoMin', 'red', 'back', 'timeout', 'sub', 'passiveOn',
  'passiveOff', 'step', 'buzzer', 'end', 'cannon', 'bomb', 'blast', 'bribe',
] as const satisfies readonly EventType[];
const DEFENCES = ['6-0', '5-1', '3-2-1', '4-2', 'man'] as const satisfies readonly DefenceSystem[];
const PLAYS = ['auto', 'circulation', 'croise', 'ecran', 'rentree', 'isolation', 'kempa'] as const satisfies readonly AttackPlay[];
const BALL_STATES = ['held', 'dribble', 'air', 'loose', 'dead'] as const satisfies readonly BallState[];

// the compiler refuses this file when a value was added to src/shared/types.ts and not here
type Missing = Exclude<EventType, (typeof EVENT_TYPES)[number]> | Exclude<DefenceSystem, (typeof DEFENCES)[number]>
  | Exclude<AttackPlay, (typeof PLAYS)[number]> | Exclude<BallState, (typeof BALL_STATES)[number]>;
const complete: [Missing] extends [never] ? true : Missing = true;
void complete;

/** words found in the `data` of the events */
const WORDS = [
  'start', 'stop', 'double', 'post', 'bar', 'steps', 'time', 'dribble', 'area', 'charge', 'passive', 'out', 'pass', 'aile', 'six', 'neuf',
  'sept', 'contre', 'loin', 'zone', 'act', 'xg', 'lob', 'spin', 'emptyGoal', 'count', 'assist', 'score', 'hold', 'shot', 'reason', 'pid',
  'side', 'kind', 'left', 'num', 'keeper', 'bomb',
];
const WORD_INDEX = new Map(WORDS.map((w, i) => [w, i]));

/* ------------------------------------------------------------------ */
/* Units                                                               */
/* ------------------------------------------------------------------ */

const putX = (w: BitWriter, v: number) => w.real(v, -40.96, 0.005, 14);
const getX = (r: BitReader) => r.real(-40.96, 0.005, 14);
const putZ = (w: BitWriter, v: number) => w.real(v, -20.48, 0.005, 13);
const getZ = (r: BitReader) => r.real(-20.48, 0.005, 13);
/** speeds of the athletes: 5 cm/s, 12.8 m/s at most */
const putV = (w: BitWriter, v: number) => w.real(v, -12.8, 0.05, 9);
const getV = (r: BitReader) => r.real(-12.8, 0.05, 9);
/** speeds of the ball: 5 cm/s, 51 m/s at most */
const putB = (w: BitWriter, v: number) => w.real(v, -51.2, 0.05, 11);
const getB = (r: BitReader) => r.real(-51.2, 0.05, 11);
/** times of the actions: 5 ms */
const T = 0.005;

/** zero of a real written by step: -0.00000001 is not a direction */
const clean = (v: number) => (Math.abs(v) < 1e-6 ? 0 : v);

/** distance under which a player is said to look at the ball itself */
const LOOK_AT_BALL = 0.03;

/* ------------------------------------------------------------------ */
/* Frames and events                                                    */
/* ------------------------------------------------------------------ */

interface Known { pid: string; num: number; hand: 'L' | 'R'; }

const SQUAD = 16;
const NOBODY = 31;

export class MatchCodec {
  /** 2 x 16 places: a player is known by his place in the squads */
  private readonly known: (Known | null)[] = [];
  private readonly place = new Map<string, number>();

  constructor(config: MatchConfig) {
    for (const team of config.teams) {
      for (let i = 0; i < SQUAD; i++) {
        const s = team.squad[i];
        if (s) this.place.set(s.pid, this.known.length);
        this.known.push(s ? { pid: s.pid, num: s.num, hand: s.data.hand } : null);
      }
    }
  }

  /* ---- frame ---- */

  writeFrame(w: BitWriter, f: FrameState): void {
    w.uint(f.tick);
    w.bits(f.phase, 4);
    w.uint(f.phaseT * 100);
    w.bits(f.possession + 1, 2);
    w.bits(clamp(f.clock.period, 0, 7), 3);
    w.flag(f.clock.running);
    w.real(f.clock.seconds, 0, 0.01, 18);
    w.bits(clamp(f.passive, 0, 15), 4);
    if (w.flag(f.spot !== null)) { putX(w, f.spot!.x); putZ(w, f.spot!.z); }
    this.writeTeam(w, f.teams[0], 0);
    this.writeTeam(w, f.teams[1], 1);

    const b = f.ball;
    putX(w, b.x); w.real(b.y, 0, 0.005, 12); putZ(w, b.z);
    putB(w, b.vx); putB(w, b.vy); putB(w, b.vz);
    w.real(b.sx, -256, 1, 9); w.real(b.sy, -256, 1, 9); w.real(b.sz, -256, 1, 9);
    w.bits(Math.max(0, BALL_STATES.indexOf(b.state)), 3);
    w.bits(b.owner + 1, 4);
    w.flag(b.shot);

    for (const p of f.players) this.writePlayer(w, p, f);
    this.writeReferee(w, f.referees[0]);
    this.writeReferee(w, f.referees[1]);

    const n = Math.min(MAX_PEOPLE, f.controlled.length);
    w.bits(n, 3);
    for (let i = 0; i < n; i++) {
      w.bits(clamp(f.controlled[i] ?? -1, -1, 13) + 1, 4);
      const charge = f.charge[i] ?? 0, aim = f.aim[i] ?? null;
      if (w.flag(charge > 0)) w.real(charge, 0, 1 / 127, 7);
      if (w.flag(aim !== null)) { w.real(aim![0], -2.56, 0.01, 9); w.real(aim![1], 0, 0.01, 9); }
    }
    const cannons = f.cannons.slice(0, MAX_PEOPLE), shells = f.shells.slice(-MAX_SHELLS);
    if (w.flag(cannons.length + shells.length > 0)) {
      w.bits(cannons.length, 3);
      for (const c of cannons) { w.bits(clamp(c.slot, 0, 13), 4); w.real(c.heat, 0, 1 / 31, 5); w.bits(clamp(c.foe, -1, 13) + 1, 4); }
      w.bits(shells.length, 5);
      for (const s of shells) { w.bits(s.id & 1023, 10); putX(w, s.x); w.real(s.y, 0, 0.005, 12); putZ(w, s.z); }
    }
    if (w.flag(f.bomb !== null)) { putX(w, f.bomb!.x); putZ(w, f.bomb!.z); w.real(f.bomb!.t, 0, 0.01, 10); }
  }

  /** fills `out`, a frame made by createFrame() */
  readFrame(r: BitReader, out: FrameState): FrameState {
    out.tick = r.uint();
    out.phase = Math.min(r.bits(4), Phase.Shootout) as Phase;
    out.phaseT = r.uint() / 100;
    out.possession = clamp(r.bits(2) - 1, -1, 1) as Side | -1;
    out.clock.period = r.bits(3);
    out.clock.running = r.flag();
    out.clock.seconds = r.bits(18) / 100;
    out.passive = r.bits(4);
    out.spot = r.flag() ? { x: getX(r), z: getZ(r) } : null;
    this.readTeam(r, out.teams[0], 0);
    this.readTeam(r, out.teams[1], 1);

    const b = out.ball;
    b.x = getX(r); b.y = r.real(0, 0.005, 12); b.z = getZ(r);
    b.vx = clean(getB(r)); b.vy = clean(getB(r)); b.vz = clean(getB(r));
    b.sx = r.real(-256, 1, 9); b.sy = r.real(-256, 1, 9); b.sz = r.real(-256, 1, 9);
    b.state = BALL_STATES[r.bits(3)] ?? 'dead';
    b.owner = Math.min(r.bits(4), 14) - 1;
    b.shot = r.flag();

    for (const p of out.players) this.readPlayer(r, p, out);
    this.readReferee(r, out.referees[0]);
    this.readReferee(r, out.referees[1]);

    const n = Math.min(r.bits(3), MAX_PEOPLE);
    out.controlled = []; out.charge = []; out.aim = [];
    for (let i = 0; i < n; i++) {
      out.controlled.push(Math.min(r.bits(4), 14) - 1);
      out.charge.push(r.flag() ? r.real(0, 1 / 127, 7) : 0);
      out.aim.push(r.flag() ? [r.real(-2.56, 0.01, 9), r.real(0, 0.01, 9)] : null);
    }
    out.cannons = []; out.shells = [];
    if (r.flag()) {
      for (let k = Math.min(r.bits(3), MAX_PEOPLE); k > 0; k--) out.cannons.push({ slot: Math.min(r.bits(4), 13), heat: r.real(0, 1 / 31, 5), foe: Math.min(r.bits(4), 14) - 1 });
      for (let k = Math.min(r.bits(5), MAX_SHELLS); k > 0; k--) out.shells.push({ id: r.bits(10), x: getX(r), y: r.real(0, 0.005, 12), z: getZ(r) });
    }
    out.bomb = r.flag() ? { x: getX(r), z: getZ(r), t: r.real(0, 0.01, 10) } : null;
    return out;
  }

  private writeTeam(w: BitWriter, t: TeamFrame, side: Side): void {
    w.bits(clamp(t.score, 0, 255), 8);
    w.flag(t.dir > 0);
    w.bits(clamp(t.timeoutsLeft, 0, 7), 3);
    w.bits(clamp(t.yellows, 0, 7), 3);
    w.flag(t.emptyGoal);
    w.bits(Math.max(0, DEFENCES.indexOf(t.tactics.defence)), 3);
    w.bits(Math.max(0, PLAYS.indexOf(t.tactics.play)), 3);
    w.real(t.tactics.tempo, 0, 0.01, 7);
    w.real(t.tactics.aggression, 0, 0.01, 7);
    w.flag(t.tactics.sevenVsSix);
    const list = t.suspensions.slice(0, 7);
    w.bits(list.length, 3);
    for (const s of list) { w.bits(this.inSquad(s.pid, side), 4); w.real(s.left, 0, 0.1, 12); }
  }

  private readTeam(r: BitReader, t: TeamFrame, side: Side): void {
    t.score = r.bits(8);
    t.dir = r.flag() ? 1 : -1;
    t.timeoutsLeft = r.bits(3);
    t.yellows = r.bits(3);
    t.emptyGoal = r.flag();
    t.tactics.defence = DEFENCES[r.bits(3)] ?? '6-0';
    t.tactics.play = PLAYS[r.bits(3)] ?? 'auto';
    t.tactics.tempo = Math.min(1, r.bits(7) / 100);
    t.tactics.aggression = Math.min(1, r.bits(7) / 100);
    t.tactics.sevenVsSix = r.flag();
    t.suspensions = [];
    for (let n = r.bits(3); n > 0; n--) {
      const who = this.known[side * SQUAD + r.bits(4)], left = r.real(0, 0.1, 12);
      if (who) t.suspensions.push({ pid: who.pid, num: who.num, left });
    }
  }

  private writePlayer(w: BitWriter, p: PlayerFrame, f: FrameState): void {
    w.flag(p.on);
    const at = this.place.get(p.pid);
    w.bits(at === undefined ? NOBODY : at % SQUAD, 5);
    const pos = POSITIONS.indexOf(p.pos);
    if (w.flag(pos >= 0 && pos !== p.slot % 7)) w.bits(pos, 3);
    if (!p.on) return;
    putX(w, p.x); putZ(w, p.z);
    if (w.flag(p.y > 0.0025)) w.real(p.y, 0, 0.005, 9);
    putV(w, p.vx); putV(w, p.vz); putV(w, p.wx); putV(w, p.wz);
    w.angle(p.yaw, 9);
    w.bits(p.stance, 3);
    w.real(p.stamina, 0, 1 / 127, 7);
    if (w.flag(p.act !== Act.None)) {
      w.bits(p.act, 7);
      w.real(p.actT, 0, T, 11); w.real(p.actKey, 0, T, 9); w.real(p.actDur, 0, T, 11);
      w.bits(clamp(p.actVar, 0, 15), 4);
      putX(w, p.tx); w.real(p.ty, -1, 0.01, 10); putZ(w, p.tz);
    }
    if (w.flag(p.dribble >= 0)) w.bits(Math.floor((p.dribble % 1) * 64), 6);
    const b = f.ball;
    if (!w.flag(Math.abs(p.lx - b.x) + Math.abs(p.ly - b.y) + Math.abs(p.lz - b.z) < LOOK_AT_BALL)) {
      w.real(p.lx, -51.2, 0.05, 11); w.real(p.ly, 0, 0.05, 8); w.real(p.lz, -25.6, 0.05, 10);
    }
    if (w.flag(p.contact >= 0)) w.bits(Math.min(p.contact, 15), 4);
    if (w.flag(p.human >= 0)) w.bits(Math.min(p.human, 7), 3);
  }

  private readPlayer(r: BitReader, p: PlayerFrame, f: FrameState): void {
    p.on = r.flag();
    const at = r.bits(5), who = at < SQUAD ? this.known[p.side * SQUAD + at] : null;
    p.pid = who ? who.pid : '';
    p.num = who ? who.num : 0;
    p.hand = who ? who.hand : 'R';
    p.pos = POSITIONS[r.flag() ? r.bits(3) % 7 : p.slot % 7];
    p.ball = f.ball.owner === p.slot;
    p.y = 0; p.act = Act.None; p.actT = 0; p.actKey = 0; p.actDur = 0; p.actVar = 0; p.dribble = -1; p.contact = -1; p.human = -1;
    if (!p.on) return;
    p.x = getX(r); p.z = getZ(r);
    if (r.flag()) p.y = r.real(0, 0.005, 9);
    p.vx = clean(getV(r)); p.vz = clean(getV(r)); p.wx = clean(getV(r)); p.wz = clean(getV(r));
    p.yaw = r.angle(9);
    p.stance = Math.min(r.bits(3), Stance.Leaving) as Stance;
    p.stamina = r.real(0, 1 / 127, 7);
    if (r.flag()) {
      p.act = r.bits(7) as Act;
      p.actT = r.real(0, T, 11); p.actKey = r.real(0, T, 9); p.actDur = r.real(0, T, 11);
      p.actVar = r.bits(4);
      p.tx = getX(r); p.ty = r.real(-1, 0.01, 10); p.tz = getZ(r);
    }
    if (r.flag()) p.dribble = r.bits(6) / 64;
    if (r.flag()) { p.lx = f.ball.x; p.ly = f.ball.y; p.lz = f.ball.z; } else {
      p.lx = r.real(-51.2, 0.05, 11); p.ly = r.real(0, 0.05, 8); p.lz = r.real(-25.6, 0.05, 10);
    }
    if (r.flag()) p.contact = Math.min(r.bits(4), 13);
    if (r.flag()) p.human = Math.min(r.bits(3), MAX_PEOPLE - 1);
  }

  private writeReferee(w: BitWriter, a: RefereeFrame): void {
    putX(w, a.x); putZ(w, a.z); putV(w, a.vx); putV(w, a.vz);
    w.angle(a.yaw, 9);
    if (w.flag(a.act !== Act.None)) {
      w.bits(a.act, 7);
      w.real(a.actT, 0, T, 11); w.real(a.actKey, 0, T, 9); w.real(a.actDur, 0, T, 11);
    }
    w.int(Math.round(a.arg * 100));
  }

  private readReferee(r: BitReader, a: RefereeFrame): void {
    a.x = getX(r); a.z = getZ(r); a.vx = clean(getV(r)); a.vz = clean(getV(r));
    a.yaw = r.angle(9);
    a.act = Act.None; a.actT = 0; a.actKey = 0; a.actDur = 0;
    if (r.flag()) {
      a.act = r.bits(7) as Act;
      a.actT = r.real(0, T, 11); a.actKey = r.real(0, T, 9); a.actDur = r.real(0, T, 11);
    }
    a.arg = r.int() / 100;
  }

  private inSquad(pid: string, side: Side): number {
    const at = this.place.get(pid);
    return at === undefined || Math.floor(at / SQUAD) !== side ? 0 : at % SQUAD;
  }

  /* ---- events ---- */

  knows(e: MatchEvent): boolean { return EVENT_TYPES.includes(e.type); }

  /** `tick` = tick of the frame in the same packet: events are at most a little older. Only for events accepted by `knows`. */
  writeEvent(w: BitWriter, e: MatchEvent, tick: number): void {
    w.bits(Math.max(0, EVENT_TYPES.indexOf(e.type)), 6);
    w.uint(tick - e.tick, 4);
    if (w.flag(e.side !== undefined)) w.bits(e.side!, 1);
    if (w.flag(e.pid !== undefined)) this.writePid(w, e.pid!);
    if (w.flag(e.other !== undefined)) this.writePid(w, e.other!);
    if (w.flag(e.x !== undefined || e.z !== undefined)) { putX(w, e.x ?? 0); putZ(w, e.z ?? 0); }
    if (w.flag(e.y !== undefined)) w.real(e.y!, 0, 0.005, 12);
    if (w.flag(e.value !== undefined)) w.int(Math.round(e.value! * 100));
    if (w.flag(e.data !== undefined)) this.writeValue(w, e.data, 0);
  }

  readEvent(r: BitReader, tick: number): MatchEvent {
    const type = EVENT_TYPES[r.bits(6)];
    if (!type) throw new RangeError('unknown event');
    const e: MatchEvent = { tick: Math.max(0, tick - r.uint(4)), type };
    if (r.flag()) e.side = r.bits(1) as Side;
    if (r.flag()) e.pid = this.readPid(r);
    if (r.flag()) e.other = this.readPid(r);
    if (r.flag()) { e.x = getX(r); e.z = getZ(r); }
    if (r.flag()) e.y = r.real(0, 0.005, 12);
    if (r.flag()) e.value = r.int() / 100;
    if (r.flag()) e.data = this.readValue(r, 0);
    return e;
  }

  writePid(w: BitWriter, pid: string): void {
    const at = this.place.get(pid);
    if (w.flag(at !== undefined)) w.bits(at!, 5);
    else w.text(pid.slice(0, 40));
  }

  readPid(r: BitReader): string {
    return r.flag() ? this.known[r.bits(5)]?.pid ?? '' : r.text(160);
  }

  /** small JSON value: null, booleans, numbers, words, lists, objects */
  private writeValue(w: BitWriter, v: unknown, depth: number): void {
    if (typeof v === 'boolean') w.bits(v ? 2 : 1, 3);
    else if (typeof v === 'number' && Number.isInteger(v) && Math.abs(v) < 1e9) { w.bits(3, 3); w.int(v, 4); }
    else if (typeof v === 'number' && Number.isFinite(v)) { w.bits(4, 3); w.float32(v); }
    else if (typeof v === 'string') { w.bits(5, 3); this.writeWord(w, v); }
    else if (Array.isArray(v) && depth < 3) {
      w.bits(6, 3);
      const list = v.slice(0, 32);
      w.uint(list.length, 3);
      for (const x of list) this.writeValue(w, x, depth + 1);
    } else if (typeof v === 'object' && v !== null && !Array.isArray(v) && depth < 3) {
      w.bits(7, 3);
      const list = Object.entries(v).filter(([, x]) => x !== undefined).slice(0, 32);
      w.uint(list.length, 3);
      for (const [k, x] of list) { this.writeWord(w, k); this.writeValue(w, x, depth + 1); }
    } else w.bits(0, 3);
  }

  private readValue(r: BitReader, depth: number): unknown {
    switch (r.bits(3)) {
      case 1: return false;
      case 2: return true;
      case 3: return r.int(4);
      case 4: { const v = r.float32(); return Number.isFinite(v) ? v : 0; }
      case 5: return this.readWord(r);
      case 6: {
        const n = r.uint(3);
        if (n > 32 || depth >= 3) throw new RangeError('list too long');
        return Array.from({ length: n }, () => this.readValue(r, depth + 1));
      }
      case 7: {
        const n = r.uint(3);
        if (n > 32 || depth >= 3) throw new RangeError('object too large');
        const out: Record<string, unknown> = {};
        for (let i = 0; i < n; i++) {
          const k = this.readWord(r), v = this.readValue(r, depth + 1);
          if (k !== '__proto__') out[k] = v;
        }
        return out;
      }
      default: return null;
    }
  }

  private writeWord(w: BitWriter, text: string): void {
    const word = WORD_INDEX.get(text);
    if (w.flag(word !== undefined)) w.bits(word!, 6);
    else this.writePid(w, text);
  }

  private readWord(r: BitReader): string {
    return r.flag() ? WORDS[r.bits(6)] ?? '' : this.readPid(r);
  }
}

/* ------------------------------------------------------------------ */
/* Snapshot                                                             */
/* ------------------------------------------------------------------ */

/** what the host tells to each guest in every snapshot, to measure the delays and to correct his prediction */
export interface Echo {
  /** number of the guest in this match */
  guest: number;
  /** last sample of his inputs used by the match at this tick */
  seq: number;
  /** level of his input buffer after this tick: samples received and not used yet */
  waiting: number;
  /** clock of the guest (ms, 16 bits) in his last packet, and time spent here since then */
  sent: number;
  held: number;
}

export interface Snapshot {
  match: number;
  /** number of the picture, 8 bits: tells how many were lost */
  count: number;
  /** clock of the host, ms, 16 bits */
  time: number;
  echoes: Echo[];
  frame: FrameState;
  /** number of the first event of the list since the beginning of the match */
  firstEvent: number;
  events: MatchEvent[];
}

/** a clock kept longer than this (ms) before it was sent back says nothing about the length of the trip */
export const HELD_MAX = 1023;
const clock16 = (ms: number) => Math.floor(ms) & 0xffff;
/** time between two clocks of 16 bits */
export const since16 = (now: number, then: number) => (clock16(now) - then) & 0xffff;

/** `limit` = most bytes that the transport can carry in one piece */
export function encodeSnapshot(
  codec: MatchCodec, match: number, count: number, time: number, echoes: readonly Echo[], frame: FrameState, firstEvent: number, events: readonly MatchEvent[],
  limit = MAX_PACKET,
): Uint8Array {
  const w = new BitWriter(900);
  w.bits(KIND.snapshot, 8);
  w.bits(match & 255, 8);
  w.bits(count & 255, 8);
  w.bits(clock16(time), 16);
  w.bits(Math.min(echoes.length, MAX_PEOPLE), 3);
  for (const e of echoes.slice(0, MAX_PEOPLE)) {
    w.bits(e.guest, 3);
    w.uint(e.seq);
    w.bits(clamp(e.waiting, 0, 31), 5);
    w.bits(e.sent & 0xffff, 16);
    w.bits(clamp(Math.round(e.held), 0, HELD_MAX), 10);
  }
  codec.writeFrame(w, frame);
  w.uint(firstEvent);
  // the oldest first, as many as the packet can take: the others leave with the next one
  for (const e of events) {
    const before = w.length;
    w.flag(true);
    codec.writeEvent(w, e, frame.tick);
    if (w.length > (limit - 1) * 8) { w.rewind(before); break; }
  }
  w.flag(false);
  return w.done();
}

/** fills `frame`; null for a packet of another kind or of another match */
export function decodeSnapshot(codec: MatchCodec, data: Uint8Array, match: number, frame: FrameState): Snapshot | null {
  const r = new BitReader(data);
  if (r.bits(8) !== KIND.snapshot || r.bits(8) !== (match & 255)) return null;
  const count = r.bits(8), time = r.bits(16);
  const echoes: Echo[] = [];
  for (let n = r.bits(3); n > 0; n--) {
    echoes.push({ guest: r.bits(3), seq: r.uint(), waiting: r.bits(5), sent: r.bits(16), held: r.bits(10) });
  }
  codec.readFrame(r, frame);
  const firstEvent = r.uint();
  const events: MatchEvent[] = [];
  while (r.flag()) events.push(codec.readEvent(r, frame.tick));
  return { match, count, time, echoes, frame, firstEvent, events };
}

/* ------------------------------------------------------------------ */
/* Inputs                                                               */
/* ------------------------------------------------------------------ */

export interface InputPacket {
  /** clock of the guest, ms, 16 bits */
  sent: number;
  /** clock of the host in the last snapshot received, and time spent here since then (-1 = none yet) */
  echo: number;
  held: number;
  /** number of the next event expected: everything before was received */
  events: number;
  /** the page is hidden: nobody holds the controls */
  away: boolean;
  /** number of the newest sample; samples[samples.length - 1] is this one */
  seq: number;
  samples: PlayerInput[];
}

const STICK = 127;
const steps = (v: number) => clamp(Math.round((Number.isFinite(v) ? v : 0) * STICK), -STICK, STICK) || 0;

/**
 * The exact values that the host will use: also applied to the prediction of the guest. Doing it twice changes nothing,
 * because the rounded stick is brought back inside its circle.
 */
export function quantiseInput(i: PlayerInput): PlayerInput {
  const l = Math.hypot(i.mx, i.mz), k = l > 1 ? 1 / l : 1;
  let x = steps(i.mx * k), z = steps(i.mz * k);
  while (x * x + z * z > STICK * STICK) { if (Math.abs(x) > Math.abs(z)) x -= Math.sign(x); else z -= Math.sign(z); }
  return { mx: x / STICK, mz: z / STICK, aimSide: steps(i.aimSide) / STICK, aimHigh: steps(i.aimHigh) / STICK, btn: i.btn & 255 };
}

const sameInput = (a: PlayerInput, b: PlayerInput) =>
  a.btn === b.btn && a.mx === b.mx && a.mz === b.mz && a.aimSide === b.aimSide && a.aimHigh === b.aimHigh;

const putStick = (w: BitWriter, v: number) => w.bits(Math.round(v * STICK) + STICK, 8);
const getStick = (r: BitReader) => Math.min(r.bits(8) - STICK, STICK) / STICK || 0;

export function encodeInput(match: number, p: InputPacket): Uint8Array {
  const w = new BitWriter(64);
  w.bits(KIND.input, 8);
  w.bits(match & 255, 8);
  w.bits(clock16(p.sent), 16);
  if (w.flag(p.echo >= 0)) { w.bits(p.echo & 0xffff, 16); w.bits(clamp(Math.round(p.held), 0, HELD_MAX), 10); }
  w.uint(p.events);
  w.flag(p.away);
  w.uint(p.seq);
  // equal samples in a row are written once
  const list = p.samples.slice(-MAX_SAMPLES);
  w.bits(list.length, 4);
  for (let i = 0; i < list.length;) {
    let n = 1;
    while (i + n < list.length && sameInput(list[i], list[i + n])) n++;
    const s = list[i];
    w.bits(n, 4);
    putStick(w, s.mx); putStick(w, s.mz);
    if (w.flag(s.aimSide !== 0 || s.aimHigh !== 0)) { putStick(w, s.aimSide); putStick(w, s.aimHigh); }
    if (w.flag(s.btn !== 0)) w.bits(s.btn & 255, 8);
    i += n;
  }
  return w.done();
}

export function decodeInput(data: Uint8Array, match: number): InputPacket | null {
  const r = new BitReader(data);
  if (r.bits(8) !== KIND.input || r.bits(8) !== (match & 255)) return null;
  const sent = r.bits(16);
  const known = r.flag();
  const echo = known ? r.bits(16) : -1, held = known ? r.bits(10) : 0;
  const events = r.uint(), away = r.flag(), seq = r.uint();
  const count = r.bits(4), samples: PlayerInput[] = [];
  while (samples.length < count) {
    const n = r.bits(4);
    if (n === 0 || samples.length + n > count) throw new RangeError('wrong run of inputs');
    const mx = getStick(r), mz = getStick(r);
    const aimed = r.flag(), aimSide = aimed ? getStick(r) : 0, aimHigh = aimed ? getStick(r) : 0;
    const btn = r.flag() ? r.bits(8) : 0;
    // a stick can never push further than its edge
    const s = quantiseInput({ mx, mz, aimSide, aimHigh, btn });
    for (let i = 0; i < n; i++) samples.push(s);
  }
  return { sent, echo, held, events, away, seq, samples };
}

/* ------------------------------------------------------------------ */
/* Ping, outside of a match                                              */
/* ------------------------------------------------------------------ */

export function encodePing(kind: typeof KIND.ping | typeof KIND.pong, n: number): Uint8Array {
  return Uint8Array.of(kind, (n >> 8) & 255, n & 255);
}
export const decodePing = (data: Uint8Array) => (data.length === 3 ? (data[1] << 8) | data[2] : -1);
