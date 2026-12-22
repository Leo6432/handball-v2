/**
 * Locomotion: the legs try to give the velocity asked by the brain, within limited accelerations. Direction changes
 * therefore bend the run by themselves. The chest turns separately. Bodies are circles that push each other.
 */
import { Act, isDown } from '../shared/actions';
import { COURT, GOAL } from '../shared/constants';
import { goalDistance } from '../shared/court';
import { angleDiff, clamp, clamp01, lerp, smooth } from '../shared/math';
import { Stance } from '../shared/types';
import { TUNING, emit } from './world';
import type { Athlete, World } from './world';

const T = TUNING.move;

/** Moves all the athletes by one tick, then separates the bodies. */
export function moveAthletes(w: World, dt: number): void {
  for (const a of w.athletes) {
    if (!a.on) continue;
    a.stepMute = Math.max(0, a.stepMute - dt);
    a.off = Math.max(0, a.off - dt);
    if (a.air) glide(a, dt);
    else run(w, a, dt);
    turn(w, a, dt);
    tire(w, a, dt);
  }
  separate(w, dt);
  for (const a of w.athletes) if (a.on) stayInHall(a);
}

/* ------------------------------------------------------------------ */
/* Speed                                                               */
/* ------------------------------------------------------------------ */

/** nothing to push against in the air: the run of the take-off goes on */
function glide(a: Athlete, dt: number): void {
  a.wx = a.vx; a.wz = a.vz;
  a.x += a.vx * dt;
  a.z += a.vz * dt;
}

function run(w: World, a: Athlete, dt: number): void {
  if (a.drive.on) {
    a.wx = a.drive.vx; a.wz = a.drive.vz;
  } else {
    wantedVelocity(w, a);
  }
  if (a.index !== 0) { holdLine(a, 1); holdLine(a, -1); } else if (w.ball.owner === a.slot) keeperLine(w, a);
  const r = w.restart;
  if (r && r.ready && !w.live && r.taker === a.slot && r.kind !== 'goalThrow') { // he may not walk away with the ball before his throw
    leash(a, r.x, r.z, r.kind === 'throwOff' ? COURT.throwOffRadius - 0.65 : 0.45);
  }
  accelerate(w, a, dt);
  a.x += a.vx * dt;
  a.z += a.vz * dt;
  footfalls(w, a, dt);
}

/** Highest speed of the moment in the direction (dx, dz): slower sideways and backwards, with the ball, when held. */
export function speedLimit(w: World, a: Athlete, dx: number, dz: number): number {
  const s = a.skill, i = a.intent;
  const low = !i.sprint && (i.stance === Stance.Defence || i.stance === Stance.DefenceHigh || i.stance === Stance.Keeper);
  const front = i.sprint ? s.sprint : low ? Math.min(s.run, 4.4) : s.run;
  const side = low ? s.shuffle : Math.min(front, s.side);
  const back = low ? s.shuffle * 0.92 : Math.min(front, s.back);
  const c = Math.cos(a.yaw) * dx + Math.sin(a.yaw) * dz;
  let v = c >= 0 ? lerp(side, front, smooth(clamp01(c * 1.15))) : lerp(side, back, smooth(-c));
  if (w.ball.owner === a.slot) v *= T.withBall;
  v *= 1 - (1 - TUNING.duel.slow) * a.grip;
  if (a.off > 0) v *= 0.55;
  return v * a.legs;
}

function wantedVelocity(w: World, a: Athlete): void {
  const l = Math.hypot(a.intent.mx, a.intent.mz);
  if (l < 0.02) { a.wx = 0; a.wz = 0; return; }
  const ux = a.intent.mx / l, uz = a.intent.mz / l;
  const v = speedLimit(w, a, ux, uz) * Math.min(1, l);
  a.wx = ux * v;
  a.wz = uz * v;
}

/**
 * A court player sees the goal area line and brakes in front of it. Nothing stops a player who takes off before the
 * line (jump shot); a player who landed inside can only go out.
 */
function holdLine(a: Athlete, end: number): void {
  if (a.x * end < 8) return;
  const d = goalDistance(a.x, a.z, end);
  const room = d - COURT.goalArea - T.lineMargin;
  if (room > 4) return;
  const cx = COURT.halfLength * end, cz = clamp(a.z, -GOAL.halfWidth, GOAL.halfWidth);
  const l = Math.max(0.01, Math.hypot(a.x - cx, a.z - cz));
  const nx = (a.x - cx) / l, nz = (a.z - cz) / l;
  const towards = -(a.wx * nx + a.wz * nz);
  if (towards <= 0) return;
  if (a.actUp > 0 && a.actT < a.actUp) {
    const speed = -(a.vx * nx + a.vz * nz);
    if (d - COURT.goalArea - speed * (a.actUp - a.actT) > 0.02) return;
  }
  const most = room > 0 ? Math.sqrt(2 * 0.55 * a.skill.brake * room) : 0;
  if (towards > most) {
    a.wx += nx * (towards - most);
    a.wz += nz * (towards - most);
  }
}

/** The goalkeeper does not leave his area with the ball in his hands, and does not carry it in from outside either. */
function keeperLine(w: World, a: Athlete): void {
  const end = -w.teams[a.side].dir;
  if (a.x * end < 8) return;
  const d = goalDistance(a.x, a.z, end), throws = w.restart?.kind === 'goalThrow' && w.restart.ready;
  if (d >= COURT.goalArea && !throws) { if (w.live) holdLine(a, end); return; }
  if (throws) brakeAt(a, end, 0, COURT.halfLength - 0.3 - a.x * end); // nor behind his goal line
  const cx = COURT.halfLength * end, cz = clamp(a.z, -GOAL.halfWidth, GOAL.halfWidth);
  brakeAt(a, a.x - cx, a.z - cz, COURT.goalArea - 0.5 - d);
}

/** keeps somebody inside a small circle, where he can only walk */
function leash(a: Athlete, x: number, z: number, radius: number): void {
  const v = Math.hypot(a.wx, a.wz);
  if (v > 2) { a.wx *= 2 / v; a.wz *= 2 / v; }
  brakeAt(a, a.x - x, a.z - z, radius - Math.hypot(a.x - x, a.z - z));
}

/** `room` metres are left in the direction (dx, dz): he slows down in time and stops there; when he slid too far he steps back */
function brakeAt(a: Athlete, dx: number, dz: number, room: number): void {
  const l = Math.max(0.01, Math.hypot(dx, dz)), nx = dx / l, nz = dz / l, away = a.wx * nx + a.wz * nz;
  const most = room > 0 ? Math.sqrt(2 * 0.55 * a.skill.brake * room) : Math.max(-1.5, room * 5);
  if (away <= most) return;
  a.wx -= nx * (away - most);
  a.wz -= nz * (away - most);
}

/** Goes towards the wanted velocity. The forces of the feet are limited along and across the run: that bends the turns. */
function accelerate(w: World, a: Athlete, dt: number): void {
  const s = a.skill;
  const ax = (a.wx - a.vx) / T.response, az = (a.wz - a.vz) / T.response;
  const v = Math.hypot(a.vx, a.vz);
  let ux = 1, uz = 0;
  if (v > 0.25) { ux = a.vx / v; uz = a.vz / v; } else {
    const l = Math.hypot(ax, az);
    if (l > 1e-6) { ux = ax / l; uz = az / l; }
  }
  let along = ax * ux + az * uz, across = az * ux - ax * uz;
  if (a.drive.on) {
    const load = Math.hypot(along, across) / a.drive.acc;
    if (load > 1) { along /= load; across /= load; }
  } else {
    const front = along > 0 ? s.accel * (1 - (1 - T.fadeAtTop) * Math.min(1, v / s.sprint)) : s.brake;
    const load = Math.hypot(along / front, across / s.grip);
    if (load > 1) { along /= load; across /= load; }
  }
  if (along < -6.5 && v > 3 && a.stepMute <= 0) { // shoes that squeak
    emit(w, 'step', { side: a.side, pid: a.member.pid, x: a.x, y: 0, z: a.z, value: Math.min(1, v / 8) });
    a.stepMute = 0.45;
  }
  a.vx += (along * ux - across * uz) * dt;
  a.vz += (along * uz + across * ux) * dt;
}

export const stepLength = (speed: number) => TUNING.carry.stepBase + TUNING.carry.stepSpeed * speed;

/** Counts the steps from the distance: long at speed, short when walking. */
function footfalls(w: World, a: Athlete, dt: number): void {
  const v = Math.hypot(a.vx, a.vz);
  a.stride += v * dt;
  if (a.stride < stepLength(v)) return;
  a.stride -= stepLength(v);
  if (w.ball.owner === a.slot && a.dribble !== 1) a.steps++;
}

/* ------------------------------------------------------------------ */
/* Facing                                                              */
/* ------------------------------------------------------------------ */

/** actions during which the chest turns to the target tx, tz */
const aimsAtTarget = (act: Act) =>
  (act >= Act.Catch && act <= Act.Pickup && act !== Act.PassBehind) || (act >= Act.ShotStand && act <= Act.ShotKempa)
  || act === Act.Tackle || act === Act.Steal || act === Act.Block;

function turn(w: World, a: Athlete, dt: number): void {
  const speed = Math.hypot(a.vx, a.vz);
  let goal = wantedYaw(w, a, speed);
  if (!a.air && speed > T.twistSpeed) {
    // the hips follow the run; the chest turns away from it only so far
    const run = Math.atan2(a.vz, a.vx);
    const most = lerp(Math.PI, T.twist, clamp01((speed - T.twistSpeed) / 1.4));
    const d = angleDiff(run, goal);
    if (Math.abs(d) > most) goal = run + Math.sign(d) * most;
  }
  const top = a.skill.turn * lerp(1, T.turnAtSpeed, clamp01(speed / a.skill.sprint)) * (a.air ? 0.5 : 1);
  const wanted = isDown(a.act) || a.act === Act.GetUp ? 0 : clamp(angleDiff(a.yaw, goal) * 11, -top, top);
  a.yawRate += clamp(wanted - a.yawRate, -T.turnAccel * dt, T.turnAccel * dt);
  a.yaw += a.yawRate * dt;
  if (a.yaw > Math.PI) a.yaw -= 2 * Math.PI; else if (a.yaw < -Math.PI) a.yaw += 2 * Math.PI;
}

function wantedYaw(w: World, a: Athlete, speed: number): number {
  if (aimsAtTarget(a.act) && (a.actT < a.actKey + 0.06 || a.air)) {
    const dx = a.tx - a.x, dz = a.tz - a.z;
    if (dx * dx + dz * dz > 0.09) return Math.atan2(dz, dx);
  }
  if (a.intent.face !== null) return a.intent.face;
  if (a.intent.stance === Stance.Defence || a.intent.stance === Stance.DefenceHigh || a.intent.stance === Stance.Keeper || speed < 0.5) {
    const dx = w.ball.x - a.x, dz = w.ball.z - a.z;
    return dx * dx + dz * dz > 0.25 ? Math.atan2(dz, dx) : a.yaw;
  }
  const l = Math.hypot(a.wx, a.wz);
  return l > 0.4 ? Math.atan2(a.wz, a.wx) : Math.atan2(a.vz, a.vx);
}

/* ------------------------------------------------------------------ */
/* Stamina                                                             */
/* ------------------------------------------------------------------ */

function tire(w: World, a: Athlete, dt: number): void {
  const S = TUNING.stamina, m = a.member;
  const effort = Math.min(1, Math.hypot(a.vx, a.vz) / Math.max(1, a.skill.sprint));
  const lungs = 1.35 - 0.6 * clamp01(a.index === 0 ? a.skill.qk.end : a.skill.q.end);
  if (w.clock.running) m.energy = Math.max(0, m.energy - (S.base + S.run * effort * effort) * lungs * dt * w.clock.rate);
  const spent = effort > 0.68 ? S.sprint * ((effort - 0.68) / 0.32) * lungs : 0;
  m.breath = clamp01(m.breath + (spent > 0 ? -spent : S.recover * (1 - effort)) * dt);
}

/* ------------------------------------------------------------------ */
/* Bodies                                                              */
/* ------------------------------------------------------------------ */

const PASSES = 4;

/** Two bodies never overlap: positions are corrected softly, and the speed of approach is absorbed. */
function separate(w: World, dt: number): void {
  const list = w.athletes;
  w.touching = 0;
  for (let pass = 0; pass < PASSES; pass++) {
    for (let i = 0; i < 13; i++) {
      const a = list[i];
      if (!a.on) continue;
      for (let j = i + 1; j < 14; j++) {
        const b = list[j];
        if (!b.on) continue;
        const dx = b.x - a.x, dz = b.z - a.z;
        const near = 2 * T.radius;
        const d2 = dx * dx + dz * dz;
        if (d2 > (near + T.softZone) * (near + T.softZone)) continue;
        meet(w, a, b, dx, dz, Math.sqrt(d2), near, pass, dt);
      }
    }
  }
}

function meet(w: World, a: Athlete, b: Athlete, dx: number, dz: number, d: number, near: number, pass: number, dt: number): void {
  const nx = d > 1e-4 ? dx / d : a.slot % 2 ? 1 : -1, nz = d > 1e-4 ? dz / d : 0;
  const ma = weightOf(a), mb = weightOf(b), sum = ma + mb;
  if (pass === 0) {
    const approach = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
    // before the contact they only slow down; at the contact nothing is left of the approach
    const most = d > near ? ((d - near) / T.softZone) * 2.4 : 0;
    if (approach > most) {
      const cut = d > near ? (approach - most) * Math.min(1, 9 * dt) : approach * (1 + T.bodyBounce);
      a.vx -= (nx * cut * mb) / sum; a.vz -= (nz * cut * mb) / sum;
      b.vx += (nx * cut * ma) / sum; b.vz += (nz * cut * ma) / sum;
    }
    if (d < near + 0.05) register(w, a.slot, b.slot, Math.max(0, approach));
  }
  if (d < near) {
    const push = (near - d) * (pass < PASSES - 1 ? 0.6 : 1);
    a.x -= (nx * push * mb) / sum; a.z -= (nz * push * mb) / sum;
    b.x += (nx * push * ma) / sum; b.z += (nz * push * ma) / sum;
  }
}

/** a defender with bent knees is harder to move; a player in the air is easy to push */
function weightOf(a: Athlete): number {
  const set = a.intent.stance === Stance.Defence || a.intent.stance === Stance.DefenceHigh;
  return a.skill.mass * (a.air ? 0.8 : set ? 1.3 : 1);
}

function register(w: World, a: number, b: number, speed: number): void {
  if (w.touching === w.contacts.length) w.contacts.push({ a, b, speed });
  const c = w.contacts[w.touching++];
  c.a = a; c.b = b; c.speed = speed;
}

/** boards, and goals: posts and nets are obstacles; only a goalkeeper walks into his goal to fetch the ball */
function stayInHall(a: Athlete): void {
  const mx = COURT.halfLength + T.offX, mz = COURT.halfWidth + T.offZ;
  if (Math.abs(a.x) > mx) { a.x = Math.sign(a.x) * mx; if (a.vx * a.x > 0) a.vx = 0; }
  if (Math.abs(a.z) > mz) { a.z = Math.sign(a.z) * mz; if (a.vz * a.z > 0) a.vz = 0; }
  const end = a.x >= 0 ? 1 : -1;
  const x = a.x * end - COURT.halfLength;
  if (x < -0.5 || Math.abs(a.z) > GOAL.halfWidth + 0.5) return;
  aroundPost(a, end, 1);
  aroundPost(a, end, -1);
  const body = 0.24;
  const inside = Math.abs(a.z) < GOAL.halfWidth && x < GOAL.depthTop;
  if (inside && a.index === 0) { // the back net and the sides hold him
    if (x > GOAL.depthTop - body) a.x = end * (COURT.halfLength + GOAL.depthTop - body);
    if (x > 0) a.z = clamp(a.z, -GOAL.halfWidth + body, GOAL.halfWidth - body);
    return;
  }
  const lateral = GOAL.halfWidth + body - Math.abs(a.z), front = x + body, back = GOAL.depthBottom + body - x;
  if (lateral <= 0 || front <= 0 || back <= 0) return;
  if (front < lateral && front < back) { a.x -= end * front; if (a.vx * end > 0) a.vx = 0; }
  else if (lateral < back) { a.z += Math.sign(a.z || 1) * lateral; if (a.vz * a.z < 0) a.vz = 0; }
  else { a.x += end * back; if (a.vx * end < 0) a.vx = 0; }
}

function aroundPost(a: Athlete, end: number, side: number): void {
  const dx = a.x - end * (COURT.halfLength - GOAL.post / 2), dz = a.z - side * (GOAL.halfWidth + GOAL.post / 2);
  const d = Math.hypot(dx, dz), near = 0.26;
  if (d >= near || d < 1e-5) return;
  a.x += (dx / d) * (near - d);
  a.z += (dz / d) * (near - d);
}
