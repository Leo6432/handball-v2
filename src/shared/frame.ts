/** Creation, copy and interpolation of FrameState. */
import { Act } from './actions';
import { lerp, wrapAngle } from './math';
import { POSITIONS } from './court';
import { Phase, Stance } from './types';
import type { BallFrame, FrameState, PlayerFrame, RefereeFrame, Side, Tactics, TeamFrame } from './types';

export const DEFAULT_TACTICS: Tactics = { defence: '6-0', play: 'auto', tempo: 0.5, aggression: 0.5, sevenVsSix: false };

export function createPlayerFrame(slot: number): PlayerFrame {
  return {
    slot, side: (slot < 7 ? 0 : 1) as Side, pid: '', num: 0, pos: POSITIONS[slot % 7], on: false,
    x: 0, y: 0, z: 0, vx: 0, vz: 0, wx: 0, wz: 0, yaw: 0,
    stance: Stance.Relaxed, act: Act.None, actT: 0, actKey: 0, actDur: 0, actVar: 0, tx: 0, ty: 0, tz: 0,
    hand: 'R', ball: false, dribble: -1, lx: 0, ly: 1.5, lz: 0, contact: -1, stamina: 1, human: -1,
  };
}

const createReferee = (): RefereeFrame => ({ x: 0, z: 0, vx: 0, vz: 0, yaw: 0, act: Act.None, actT: 0, actKey: 0, actDur: 0, arg: 0 });
const createTeam = (dir: 1 | -1): TeamFrame => ({
  score: 0, dir, timeoutsLeft: 3, yellows: 0, suspensions: [], tactics: { ...DEFAULT_TACTICS }, emptyGoal: false,
});
const createBall = (): BallFrame => ({ x: 0, y: 0.1, z: 0, vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0, state: 'dead', owner: -1, shot: false });

export function createFrame(): FrameState {
  return {
    tick: 0, phase: Phase.Intro, phaseT: 0, possession: -1,
    clock: { period: 1, seconds: 0, running: false },
    teams: [createTeam(1), createTeam(-1)],
    ball: createBall(),
    players: Array.from({ length: 14 }, (_, i) => createPlayerFrame(i)),
    referees: [createReferee(), createReferee()],
    passive: 0, controlled: [], charge: [], aim: [], spot: null, cannons: [], shells: [], bomb: null,
  };
}

/** deep copy of `a` into `out`, without allocation for the players and the ball */
export function copyFrame(a: FrameState, out: FrameState): FrameState {
  out.tick = a.tick; out.phase = a.phase; out.phaseT = a.phaseT; out.possession = a.possession; out.passive = a.passive;
  Object.assign(out.clock, a.clock);
  for (let i = 0; i < 2; i++) {
    const t = a.teams[i], o = out.teams[i];
    o.score = t.score; o.dir = t.dir; o.timeoutsLeft = t.timeoutsLeft; o.yellows = t.yellows; o.emptyGoal = t.emptyGoal;
    Object.assign(o.tactics, t.tactics);
    o.suspensions = t.suspensions.length ? t.suspensions.map((s) => ({ ...s })) : [];
    Object.assign(out.referees[i], a.referees[i]);
  }
  Object.assign(out.ball, a.ball);
  for (let i = 0; i < 14; i++) Object.assign(out.players[i], a.players[i]);
  out.controlled = a.controlled.slice(); out.charge = a.charge.slice(); out.aim = a.aim.slice();
  out.spot = a.spot ? { ...a.spot } : null;
  if (a.cannons.length || out.cannons.length) out.cannons = a.cannons.map((c) => ({ ...c }));
  if (a.shells.length || out.shells.length) out.shells = a.shells.map((s) => ({ ...s }));
  out.bomb = a.bomb ? { ...a.bomb } : null;
  return out;
}

export const cloneFrame = (a: FrameState) => copyFrame(a, createFrame());

const lerpYaw = (a: number, b: number, t: number) => a + wrapAngle(b - a) * t;

/** frame between `a` (t = 0) and `b` (t = 1). A player or a ball that jumps by more than 2.5 m is not interpolated (substitution, restart). */
export function lerpFrame(a: FrameState, b: FrameState, t: number, out: FrameState): FrameState {
  copyFrame(b, out);
  if (t >= 1 || a.tick === b.tick) return out;
  out.phaseT = a.phase === b.phase ? lerp(a.phaseT, b.phaseT, t) : b.phaseT;
  if (a.clock.period === b.clock.period) out.clock.seconds = lerp(a.clock.seconds, b.clock.seconds, t);
  const ba = a.ball, bb = b.ball, bo = out.ball;
  if (Math.abs(ba.x - bb.x) + Math.abs(ba.y - bb.y) + Math.abs(ba.z - bb.z) < 5) {
    bo.x = lerp(ba.x, bb.x, t); bo.y = lerp(ba.y, bb.y, t); bo.z = lerp(ba.z, bb.z, t);
  }
  for (const o of out.shells) {
    const p = a.shells.find((s) => s.id === o.id);
    if (p) { o.x = lerp(p.x, o.x, t); o.y = lerp(p.y, o.y, t); o.z = lerp(p.z, o.z, t); }
  }
  if (out.bomb && a.bomb && a.bomb.t <= out.bomb.t) out.bomb.t = lerp(a.bomb.t, out.bomb.t, t);
  for (let i = 0; i < 14; i++) {
    const p = a.players[i], q = b.players[i], o = out.players[i];
    if (!p.on || !q.on || p.pid !== q.pid || Math.abs(p.x - q.x) + Math.abs(p.z - q.z) > 2.5) continue;
    o.x = lerp(p.x, q.x, t); o.y = lerp(p.y, q.y, t); o.z = lerp(p.z, q.z, t);
    o.vx = lerp(p.vx, q.vx, t); o.vz = lerp(p.vz, q.vz, t);
    o.yaw = lerpYaw(p.yaw, q.yaw, t);
    if (p.act === q.act && q.actT >= p.actT) o.actT = lerp(p.actT, q.actT, t);
    else o.actT = Math.max(0, q.actT - (1 - t) * (b.tick - a.tick) / 60);
    if (p.dribble >= 0 && q.dribble >= 0) {
      const d = q.dribble < p.dribble ? q.dribble + 1 : q.dribble;
      o.dribble = lerp(p.dribble, d, t) % 1;
    }
    o.lx = lerp(p.lx, q.lx, t); o.ly = lerp(p.ly, q.ly, t); o.lz = lerp(p.lz, q.lz, t);
  }
  for (let i = 0; i < 2; i++) {
    const p = a.referees[i], q = b.referees[i], o = out.referees[i];
    o.x = lerp(p.x, q.x, t); o.z = lerp(p.z, q.z, t); o.yaw = lerpYaw(p.yaw, q.yaw, t);
    if (p.act === q.act && q.actT >= p.actT) o.actT = lerp(p.actT, q.actT, t);
  }
  return out;
}
