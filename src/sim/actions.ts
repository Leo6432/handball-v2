/**
 * Actions of the bodies (src/shared/actions.ts): a request of the brain starts one as soon as the body is free, its key
 * instant plays the effect (ball released, ball touched...), its end frees the body. Jumps are ballistic.
 */
import { ACTIONS, Act, isDown, isPass, isShot } from '../shared/actions';
import { COURT, GRAVITY } from '../shared/constants';
import { goalDistance } from '../shared/court';
import { angleDiff, clamp } from '../shared/math';
import { feintKey, stealKey, tackleKey } from './duel';
import { catchKey, handOnPass, pickupKey } from './hands';
import { startSave } from './keeper';
import { aimPass, releasePass, releaseShot } from './throws';
import type { Point } from './throws';
import { TUNING, emit } from './world';
import type { ActRequest, Athlete, PassRequest, ShotRequest, World } from './world';

/** a request that could not start within this time is forgotten, s */
const PATIENCE = 0.7;
const aim: Point = { x: 0, y: 0, z: 0 };

/* ------------------------------------------------------------------ */
/* State machine                                                       */
/* ------------------------------------------------------------------ */

export interface StartOptions {
  /** instant of the key, s (default: nominal) */
  key?: number;
  /** multiplies all the times of the action */
  scale?: number;
  variant?: number;
  req?: ActRequest;
}

/** Starts an action now, whatever the body is doing. */
export function startAct(a: Athlete, act: Act, o: StartOptions = {}): void {
  const d = ACTIONS[act], scale = o.scale ?? 1;
  a.act = act;
  a.actT = 0;
  a.actKey = o.key ?? d.key * scale;
  a.actDur = a.actKey + (d.dur - d.key) * scale;
  a.actUp = (d.up ?? 0) * scale;
  a.actDown = (d.down ?? 0) * scale;
  a.actVar = o.variant ?? 0;
  a.actLast = a.actKey;
  a.keyed = false;
  a.req = o.req ?? null;
  a.drive.on = false;
}

export function endAct(a: Athlete): void {
  a.act = Act.None;
  a.actT = a.actKey = a.actDur = a.actUp = a.actDown = 0;
  a.req = null;
  a.drive.on = false;
}

/** the arms may start something else */
export function handsFree(a: Athlete): boolean {
  if (a.act === Act.None || (a.act >= Act.Celebrate && a.act <= Act.Clap)) return true;
  if (!a.keyed) return false;
  const after = a.actT - a.actKey;
  switch (a.act) {
    case Act.Catch: return after > 0.04;
    case Act.FeintShot: return after > 0.08;
    case Act.FeintLeft: case Act.FeintRight: case Act.SpinLeft: case Act.SpinRight: return after > 0.18;
    case Act.PassStand: case Act.PassRun: case Act.PassBounce: case Act.PassWrist: case Act.PassBehind: return after > 0.18;
    case Act.PassLong: case Act.Steal: case Act.Tackle: return after > 0.28;
    default: return false;
  }
}

/** the whole body may start something else */
export const bodyFree = (a: Athlete) => !a.air && handsFree(a);

/** Starts the requests, advances the actions and the jumps. */
export function updateActions(w: World, dt: number): void {
  for (const a of w.athletes) {
    if (!a.on) continue;
    if (a.intent.act) request(w, a, a.intent.act);
    if (a.act !== Act.None) advance(w, a, dt);
    if (a.air) fly(w, a);
    a.legs = legsOf(a);
  }
}

function advance(w: World, a: Athlete, dt: number): void {
  a.actT += dt;
  if (a.actUp > 0 && !a.air && a.actT >= a.actUp && a.actT - dt < a.actUp) takeOff(w, a);
  const r = a.req;
  if (r && r.k === 'shot' && r.hold && !a.keyed) { // the arm waits, the key moves with the time
    a.actKey = clamp(a.actT + TUNING.shot.swing, a.actKey, a.actLast);
  }
  drive(w, a);
  if (!a.keyed && a.actT >= a.actKey) {
    a.keyed = true;
    playKey(w, a);
  }
  if (a.actT >= a.actDur) finish(w, a);
}

/** effect of the key instant */
function playKey(w: World, a: Athlete): void {
  const r = a.req, mine = w.ball.owner === a.slot;
  if (isPass(a.act)) { if (mine && r?.k === 'pass') releasePass(w, a, r); return; }
  if (isShot(a.act)) { if (mine && r?.k === 'shot') releaseShot(w, a, r); return; }
  switch (a.act) {
    case Act.Catch: catchKey(w, a); break;
    case Act.Pickup: pickupKey(w, a); break;
    case Act.Steal: if (!handOnPass(w, a)) stealKey(w, a); break;
    case Act.Tackle: tackleKey(w, a); break;
    case Act.FeintLeft: case Act.FeintRight: case Act.SpinLeft: case Act.SpinRight: case Act.FeintShot: feintKey(w, a); break;
  }
}

function finish(w: World, a: Athlete): void {
  if (a.act === Act.ShotDive) { startAct(a, Act.GetUp); return; }
  if (isDown(a.act)) {
    if (a.actT >= a.actLast) startAct(a, Act.GetUp);
    return;
  }
  if (!ACTIONS[a.act].hold) endAct(a);
}

/* ------------------------------------------------------------------ */
/* Requests                                                            */
/* ------------------------------------------------------------------ */

function request(w: World, a: Athlete, r: ActRequest): void {
  if (r !== a.asked) { a.asked = r; a.askedAt = w.time; }
  if (start(w, a, r) || w.time - a.askedAt > PATIENCE) a.intent.act = null;
}

/** true when the request is dealt with */
function start(w: World, a: Athlete, r: ActRequest): boolean {
  const mine = w.ball.owner === a.slot && a.dribble !== 1;
  switch (r.k) {
    case 'pass': return mine && startPass(w, a, r);
    case 'shot': return (mine || r.act === Act.ShotKempa) && startShot(w, a, r);
    case 'jump': return mine && bodyFree(a) && jumpWithBall(w, a);
    case 'release': return releaseHeld(a, r);
    case 'feint':
      if (!mine || !bodyFree(a)) return false;
      startAct(a, r.act, { req: r });
      return true;
    case 'block':
      if (!bodyFree(a)) return false;
      startBlock(w, a, r.jump);
      return true;
    case 'tackle': case 'steal':
      if (!bodyFree(a) || w.ball.owner === a.slot) return false;
      startAct(a, r.k === 'steal' ? Act.Steal : Act.Tackle, { req: r });
      aimAtOpponent(w, a, r.k === 'tackle' ? r.on : w.ball.owner);
      return true;
    case 'save':
      if (!bodyFree(a)) return false;
      startSave(w, a, r.z, r.y);
      return true;
    case 'emote':
      if (a.act !== Act.None || a.air) return false;
      startAct(a, r.act, { variant: r.v ?? 0 });
      return true;
  }
}

function aimAtOpponent(w: World, a: Athlete, slot: number): void {
  const o = slot >= 0 ? w.athletes[slot] : null;
  a.tx = o ? o.x : w.ball.x;
  a.ty = 1.2;
  a.tz = o ? o.z : w.ball.z;
}

/** time scale of an action whose jump reaches the height h */
function jumpScale(act: Act, h: number): number {
  const d = ACTIONS[act];
  return Math.sqrt((8 * Math.max(0.08, h)) / GRAVITY) / (d.down! - d.up!);
}

function startPass(w: World, a: Athlete, r: PassRequest): boolean {
  if (a.air) {
    // decided in the air: the arm is already up
    if (a.keyed || !(isShot(a.act) || a.act === Act.PassJump)) return false;
    const key = ACTIONS[Act.PassJump].key;
    a.act = Act.PassJump;
    a.actT = key - 0.12;
    a.actKey = key;
    a.actDur = Math.max(key + 0.2, a.actT + a.jumpFor - (w.time - a.jumpAt) + 0.2);
    a.actUp = 0;
    a.req = r;
  } else if (r.act === Act.PassJump) {
    if (!bodyFree(a)) return false;
    startAct(a, r.act, { req: r, scale: jumpScale(r.act, a.skill.jump * 0.7) });
  } else {
    if (!handsFree(a)) return false;
    startAct(a, r.act, { req: r });
  }
  aimPass(w, a, r, a.x, a.y + 1.7, a.z, aim);
  a.tx = aim.x; a.ty = aim.y; a.tz = aim.z;
  return true;
}

function startShot(w: World, a: Athlete, r: ShotRequest): boolean {
  if (a.air) {
    // a jump with the ball becomes a shot
    if (a.keyed || a.req?.k !== 'jump' || r.act === Act.ShotKempa) return false;
    a.req = r;
    if (!r.hold) a.actKey = clamp(a.actT + TUNING.shot.swing, a.actKey * 0.72, a.actLast);
  } else {
    if (!bodyFree(a)) return false;
    const jumps = ACTIONS[r.act].up !== undefined;
    startAct(a, r.act, { req: r, variant: a.slot % 2, scale: jumps ? jumpScale(r.act, a.skill.jump * JUMP_SHARE(r.act)) : 1 });
    a.actLast = jumps ? Math.min(a.actKey + TUNING.shot.hang, a.actDown - TUNING.shot.beforeLanding) : a.actKey + 0.5;
    if (jumps) a.actT = a.actUp - Math.min(a.actUp, timeToLine(w, a));
  }
  a.tx = w.teams[a.side].dir * COURT.halfLength; a.ty = r.y; a.tz = r.z;
  return true;
}

/** Seconds before his feet touch the goal area at the present speed: the take-off cannot wait longer. */
function timeToLine(w: World, a: Athlete): number {
  const end = w.teams[a.side].dir, d = goalDistance(a.x, a.z, end);
  const closing = (d - goalDistance(a.x + a.vx * 0.05, a.z + a.vz * 0.05, end)) / 0.05;
  return closing < 0.5 ? 9 : Math.max(0.03, (d - COURT.goalArea - 0.05) / closing);
}

/** a diving shot stays low, a wing and a back jump as high as they can */
const JUMP_SHARE = (act: Act) => (act === Act.ShotDive ? 0.6 : 1);

function jumpWithBall(w: World, a: Athlete): boolean {
  startAct(a, Act.ShotJump, { req: { k: 'jump' }, scale: jumpScale(Act.ShotJump, a.skill.jump) });
  a.actLast = Math.min(a.actKey + TUNING.shot.hang, a.actDown - TUNING.shot.beforeLanding);
  a.actKey = a.actLast; // he may keep the ball until the end: nothing happens then
  a.tx = w.teams[a.side].dir * COURT.halfLength; a.ty = 1.5; a.tz = 0;
  return true;
}

/** the human (or the AI) lets the ball go: the arm needs a moment to swing */
function releaseHeld(a: Athlete, r: { z?: number; y?: number; power?: number }): boolean {
  const s = a.req;
  if (!isShot(a.act) || a.keyed || s?.k !== 'shot') return true;
  a.req = { ...s, z: r.z ?? s.z, y: r.y ?? s.y, power: r.power ?? s.power, hold: false };
  a.ty = a.req.y; a.tz = a.req.z;
  a.actKey = clamp(a.actT + TUNING.shot.swing, ACTIONS[a.act].key * 0.7, a.actLast);
  return true;
}

export function startBlock(w: World, a: Athlete, jump: boolean): void {
  if (jump) startAct(a, Act.Block, { scale: jumpScale(Act.Block, a.skill.jump * TUNING.block.jump) });
  else {
    startAct(a, Act.Block);
    a.actUp = a.actDown = 0;
  }
  aimAtOpponent(w, a, w.ball.owner);
}

/* ------------------------------------------------------------------ */
/* Jumps and falls                                                     */
/* ------------------------------------------------------------------ */

function takeOff(w: World, a: Athlete): void {
  const keep = 1 - TUNING.shot.takeOffLoss;
  const v = Math.hypot(a.vx, a.vz) * keep;
  let run = Math.atan2(a.vz, a.vx);
  if (v > 0.6 && Math.hypot(a.intent.mx, a.intent.mz) > 0.1) { // the last step may still turn the jump a little
    run += clamp(angleDiff(run, Math.atan2(a.intent.mz, a.intent.mx)), -0.4, 0.4);
  }
  a.vx = Math.cos(run) * v;
  a.vz = Math.sin(run) * v;
  a.air = true;
  a.jumpAt = w.time;
  a.jumpFor = a.actDown - a.actUp;
  a.member.energy = Math.max(0, a.member.energy - TUNING.stamina.jump * w.clock.rate);
  emit(w, 'step', { side: a.side, pid: a.member.pid, x: a.x, y: 0, z: a.z, value: 0.55 });
}

function fly(w: World, a: Athlete): void {
  const t = w.time - a.jumpAt;
  if (t < a.jumpFor) { a.y = (GRAVITY / 2) * t * (a.jumpFor - t); return; }
  a.air = false;
  a.y = 0;
  a.vx *= 0.8; a.vz *= 0.8;
  a.stride = 0;
  if (w.ball.owner === a.slot) a.steps++;
  emit(w, 'step', { side: a.side, pid: a.member.pid, x: a.x, y: 0, z: a.z, value: 0.8 });
}

/** Falls in the direction of (dx, dz): forwards or backwards for the player, then gets up after `rest` seconds. */
export function fall(w: World, a: Athlete, dx: number, dz: number, rest: number): void {
  const ahead = Math.cos(a.yaw) * dx + Math.sin(a.yaw) * dz >= 0;
  startAct(a, ahead ? Act.FallForward : Act.FallBack);
  a.actLast = a.actDur + rest;
  if (a.air) { a.jumpFor = Math.min(a.jumpFor, w.time - a.jumpAt + 0.2); }
}

/* ------------------------------------------------------------------ */
/* Legs                                                                */
/* ------------------------------------------------------------------ */

/** share of the top speed left to the legs before and after the key instant */
const LEGS: Partial<Record<Act, readonly [number, number]>> = {
  [Act.PassStand]: [0.5, 0.85], [Act.PassLong]: [0.5, 0.6], [Act.PassBounce]: [0.9, 1], [Act.Pickup]: [0.45, 0.7],
  [Act.ShotStand]: [0.6, 0.35], [Act.ShotJump]: [1, 0.5], [Act.ShotWing]: [1, 0.5], [Act.ShotHip]: [0.7, 0.5], [Act.ShotDive]: [1, 0.1],
  [Act.Shot7m]: [0, 0.15], [Act.ShotKempa]: [1, 0.5], [Act.PassJump]: [0.9, 0.6],
  [Act.FeintShot]: [0.6, 0.9], [Act.Block]: [0.35, 0.4], [Act.Tackle]: [0.8, 0.45], [Act.Steal]: [0.9, 0.8],
  [Act.Held]: [0.2, 0.15], [Act.Stumble]: [0.5, 0.5], [Act.FallForward]: [0, 0], [Act.FallBack]: [0, 0], [Act.GetUp]: [0, 0.1],
  [Act.Save]: [0.2, 0.3], [Act.SaveStar]: [0.4, 0.3], [Act.Celebrate]: [0.75, 0.75], [Act.Dejected]: [0.4, 0.4],
};

function legsOf(a: Athlete): number {
  const l = LEGS[a.act];
  return l ? l[a.keyed ? 1 : 0] : 1;
}

/** scripted steps of the feints and of the tackle, in the frame of the player */
function drive(w: World, a: Athlete): void {
  const d = a.drive;
  switch (a.act) {
    case Act.FeintLeft: case Act.FeintRight: case Act.SpinLeft: case Act.SpinRight: {
      const spin = a.act >= Act.SpinLeft;
      const side = a.act === Act.FeintRight || a.act === Act.SpinRight ? 1 : -1;
      const q = clamp(a.skill.q.dri, 0, 1);
      if (!a.keyed) push(a, 1.7 + (spin ? 0.8 : 0), side * (spin ? 1.2 : -2.1), 13);
      else if (a.actT < a.actKey + 0.24) push(a, 2.9 + 0.9 * q, side * (3 + 1.1 * q), 13 + 5 * q);
      else d.on = false;
      break;
    }
    case Act.Tackle: {
      // he goes where the opponent will be, and stays on him once he holds him
      const r = a.req, on = r?.k === 'tackle' && w.ball.owner === r.on ? w.athletes[r.on] : null;
      if (on) { a.tx = on.x + on.vx * 0.12; a.tz = on.z + on.vz * 0.12; }
      const dx = a.tx - a.x, dz = a.tz - a.z, l = Math.max(0.01, Math.hypot(dx, dz)), fast = Math.min(5.2, 3.8 + (on ? 0.25 * Math.hypot(on.vx, on.vz) : 0));
      d.on = l > 0.7 && (!a.keyed || (on !== null && l < 1.6));
      d.vx = (dx / l) * fast; d.vz = (dz / l) * fast; d.acc = 17;
      break;
    }
    case Act.FallForward: case Act.FallBack: d.on = true; d.vx = 0; d.vz = 0; d.acc = 5; break;
  }
}

function push(a: Athlete, ahead: number, right: number, acc: number): void {
  const c = Math.cos(a.yaw), s = Math.sin(a.yaw), d = a.drive;
  d.on = true;
  d.vx = c * ahead - s * right;
  d.vz = s * ahead + c * right;
  d.acc = acc;
}
