/**
 * Small library of movements computed at start-up: walking cycles from a model of the gait, gestures from a few key poses joined by
 * inverse kinematics. It replaces the clips when the file of the animations cannot be loaded, and it feeds the unit tests.
 * Plain but correct: same names, same markers, same conventions as docs/ANIM.md.
 */
import { BODY_BONES, BONE_NAMES } from '../../shared/skeleton';
import { ARM, B, Body, FOOT, HAND, LEG, NB, RigData, referenceRig } from './pose';
import { ClipLibrary, makeClip, measureTravel } from './clips';
import type { ClipInfo } from './clips';
import { solveLimb } from './ik';
import { ease, identity, qAxis, qInvMul, qMul, vec } from './quat';
import type { Vec } from './quat';

const FPS = 30, DEG = Math.PI / 180, SCALE = 8192;

/** angles in degrees: yaw to the left, pitch forward, roll = left side up; positions in metres, x to the left, z forward */
interface Stand {
  /** pelvis: x, height, z, yaw, pitch, roll */
  hips?: number[];
  /** chest against the pelvis: yaw, pitch, roll */
  chest?: number[];
  /** head against the chest: yaw, pitch */
  head?: number[];
  /** wrists: x, y, z, and turn of the elbow about the arm */
  lh?: number[];
  rh?: number[];
  /** ankles: x, height above the standing height, z, yaw, pitch (heel up) */
  lf?: number[];
  rf?: number[];
}

const NEUTRAL: Required<Stand> = {
  hips: [0, 1.0, 0, 0, 2, 0], chest: [0, 4, 0], head: [0, -4], lh: [0.3, 0.98, 0.1, 0], rh: [-0.3, 0.98, 0.1, 0], lf: [0.13, 0, 0, 8, 0], rf: [-0.13, 0, 0, -8, 0],
};
const ANKLE = 0.0788;

class Builder {
  private readonly body = new Body(new RigData(referenceRig()));
  private readonly r = identity(1);
  private readonly s = identity(1);

  private euler(out: Vec, o: number, yaw: number, pitch: number, roll: number) {
    qAxis(out, o, 0, 1, 0, yaw * DEG);
    qAxis(this.s, 0, 1, 0, 0, pitch * DEG); qMul(out, o, out, o, this.s, 0);
    qAxis(this.s, 0, 0, 0, 1, roll * DEG); qMul(out, o, out, o, this.s, 0);
  }

  /** local rotations of a pose given by its effectors */
  solve(pose: Required<Stand>, q: Vec) {
    const { body, r } = this, h = pose.hips;
    body.p[0] = h[0]; body.p[1] = h[1]; body.p[2] = h[2];
    this.euler(body.w, 0, h[3], h[4], h[5]);
    q.fill(0); for (let i = 0; i < NB; i++) q[i * 4 + 3] = 1;
    for (const i of [B.spine1, B.spine2, B.chest]) this.euler(q, i * 4, pose.chest[0] / 3, pose.chest[1] / 3, pose.chest[2] / 3);
    for (const i of [B.neck, B.head]) this.euler(q, i * 4, pose.head[0] / 2, pose.head[1] / 2, 0);
    body.forward(q, 1, NB - 1);
    for (let s = 0; s < 2; s++) {
      const f = s === 0 ? pose.lf : pose.rf, a = s === 0 ? pose.lh : pose.rh;
      solveLimb(body, LEG[s], f[0], ANKLE + f[1], f[2], f[3] * DEG * 0.7);
      this.euler(body.w, FOOT[s] * 4, f[3], f[4], 0);
      this.euler(r, 0, f[3], Math.min(0, f[4]), 0);
      body.w.set(r, (FOOT[s] + 1) * 4);
      solveLimb(body, ARM[s] + 1, a[0], a[1], a[2], (a[3] ?? 0) * DEG);
      // the hand continues the forearm, slightly relaxed
      body.w.set(body.w.subarray((ARM[s] + 2) * 4, (ARM[s] + 2) * 4 + 4), HAND[s] * 4);
    }
    const parent = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 0, 14, 15, 16, 0, 18, 19, 20];
    for (let i = 0; i < NB; i++) if (i === 0) q.set(body.w.subarray(0, 4), 0); else qInvMul(q, i * 4, body.w, parent[i] * 4, body.w, i * 4);
  }
}

const full = (s: Stand, base: Required<Stand> = NEUTRAL): Required<Stand> => ({ ...base, ...s });

function mix(a: Required<Stand>, b: Required<Stand>, t: number): Required<Stand> {
  const m = (x: number[], y: number[]) => Array.from({ length: Math.max(x.length, y.length) }, (_, i) => (x[i] ?? 0) + ((y[i] ?? 0) - (x[i] ?? 0)) * t);
  return { hips: m(a.hips, b.hips), chest: m(a.chest, b.chest), head: m(a.head, b.head), lh: m(a.lh, b.lh), rh: m(a.rh, b.rh), lf: m(a.lf, b.lf), rf: m(a.rf, b.rf) };
}

/** a gait: feet that roll under the body at the speed of the travel */
interface Gait { speed: number; dir: number; period: number; stance: number; lift: number; width: number; base: Stand; swing: number; bounce: number; twist: number; }

function gaitPose(g: Gait, u: number, base: Required<Stand>): Required<Stand> {
  const T = g.period, a = g.dir * DEG, dx = Math.sin(a) * g.speed * T, dz = Math.cos(a) * g.speed * T;
  const foot = (phase: number, side: number, home: number[]) => {
    const t = ((phase % 1) + 1) % 1;
    let s: number, h = 0, pitch = 0;
    if (t < g.stance) { s = g.stance / 2 - t; pitch = Math.max(0, (t / g.stance - 0.65) / 0.35) * 28; } else {
      const k = (t - g.stance) / (1 - g.stance);
      s = -g.stance / 2 + ease(k) * g.stance;
      h = Math.sin(Math.PI * k) ** 2 * g.lift; pitch = 28 + (Math.cos(Math.PI * Math.min(1, k * 1.15)) - 1) * 14 + Math.sin(Math.PI * k) * g.lift * 90;
    }
    if (Math.abs(g.dir) > 45) pitch *= 0.35;
    return [side * g.width + dx * s, h + Math.sin(Math.max(0, pitch) * DEG) * 0.13, dz * s - 0.03, home[3], pitch];
  };
  const c = Math.cos(2 * Math.PI * u), v = Math.cos(4 * Math.PI * (u - g.stance / 2));
  const h = base.hips.slice(), ch = base.chest.slice(), lh = base.lh.slice(), rh = base.rh.slice();
  h[1] -= g.bounce * v; h[3] -= g.twist * c; ch[0] += g.twist * 2 * c;
  lh[2] -= g.swing * c; rh[2] += g.swing * c; lh[1] += Math.abs(Math.min(0, c)) * g.swing * 0.5; rh[1] += Math.max(0, c) * g.swing * 0.5;
  return { ...base, hips: h, chest: ch, lh, rh, lf: foot(u, 1, base.lf), rf: foot(u + 0.5, -1, base.rf) };
}

const RUN: Stand = { hips: [0, 0.95, 0, 0, 8, 0], chest: [0, 4, 0], lh: [0.27, 1.12, 0.12, 0], rh: [-0.27, 1.12, 0.12, 0] };
const LOW: Stand = { hips: [0, 0.84, -0.06, 0, 16, 0], chest: [0, 10, 0], head: [0, -18], lh: [0.55, 1.15, 0.36, 0], rh: [-0.55, 1.15, 0.36, 0], lf: [0.27, 0, 0.02, 18, 0], rf: [-0.27, 0, 0.02, -18, 0] };
const KEEPER: Stand = { hips: [0, 0.9, -0.03, 0, 10, 0], chest: [0, 6, 0], head: [0, -12], lh: [0.5, 1.5, 0.3, 0], rh: [-0.5, 1.5, 0.3, 0], lf: [0.22, 0, 0, 14, 0], rf: [-0.22, 0, 0, -14, 0] };

const GAIT: Record<string, Gait> = {
  walk_f: { speed: 1.4, dir: 0, period: 1.03, stance: 0.6, lift: 0.05, width: 0.09, base: {}, swing: 0.16, bounce: 0.015, twist: 5 },
  jog_f: { speed: 3, dir: 0, period: 0.72, stance: 0.4, lift: 0.14, width: 0.07, base: RUN, swing: 0.17, bounce: 0.035, twist: 7 },
  run_f: { speed: 5, dir: 0, period: 0.64, stance: 0.32, lift: 0.26, width: 0.06, base: RUN, swing: 0.24, bounce: 0.04, twist: 9 },
  sprint_f: { speed: 7.5, dir: 0, period: 0.55, stance: 0.25, lift: 0.36, width: 0.05, base: { ...RUN, hips: [0, 0.96, 0, 0, 12, 0] }, swing: 0.3, bounce: 0.04, twist: 11 },
  walk_b: { speed: 1.2, dir: 180, period: 1.0, stance: 0.6, lift: 0.05, width: 0.11, base: {}, swing: 0.1, bounce: 0.012, twist: 4 },
  run_b: { speed: 3, dir: 180, period: 0.6, stance: 0.42, lift: 0.12, width: 0.11, base: { ...RUN, hips: [0, 0.92, -0.04, 0, 12, 0] }, swing: 0.12, bounce: 0.03, twist: 5 },
  strafe_l: { speed: 3.5, dir: 90, period: 0.52, stance: 0.42, lift: 0.08, width: 0.2, base: { ...RUN, hips: [0, 0.92, 0, 0, 8, 0] }, swing: 0.04, bounce: 0.03, twist: 0 },
  shuffle_l: { speed: 2.5, dir: 90, period: 0.5, stance: 0.5, lift: 0.05, width: 0.3, base: LOW, swing: 0.02, bounce: 0.015, twist: 0 },
  gk_l: { speed: 1.5, dir: 90, period: 0.46, stance: 0.55, lift: 0.04, width: 0.24, base: KEEPER, swing: 0.01, bounce: 0.01, twist: 0 },
  def_f: { speed: 2, dir: 0, period: 0.6, stance: 0.5, lift: 0.07, width: 0.2, base: LOW, swing: 0.05, bounce: 0.015, twist: 3 },
  def_b: { speed: 2, dir: 180, period: 0.6, stance: 0.5, lift: 0.07, width: 0.2, base: LOW, swing: 0.05, bounce: 0.015, twist: 3 },
};

/** standing poses that breathe */
const IDLE: Record<string, Stand> = {
  idle: {}, idle_att: { hips: [0, 0.95, 0, 0, 6, 0], lh: [0.24, 1.15, 0.36, 0], rh: [-0.24, 1.15, 0.36, 0], lf: [0.18, 0, 0.08, 10, 0], rf: [-0.18, 0, -0.08, -14, 0] },
  idle_def: LOW, idle_def_high: { ...LOW, lh: [0.4, 1.75, 0.34, 0], rh: [-0.4, 1.75, 0.34, 0] }, idle_gk: KEEPER,
  line_up: { lh: [0.05, 0.98, -0.2, 0], rh: [-0.05, 0.98, -0.2, 0] },
  carry: { chest: [-10, 6, 0], rh: [-0.28, 1.2, 0.34, 0], lh: [0.24, 1.18, 0.36, 0] }, carry_two: { rh: [-0.13, 1.2, 0.36, 0], lh: [0.13, 1.2, 0.36, 0] },
  cocked: { chest: [-38, 0, 0], rh: [-0.46, 1.72, -0.2, 0], lh: [0.3, 1.45, 0.4, 0] },
  sit_1: { hips: [0, 0.52, 0, 0, 4, 0], lh: [0.17, 0.72, 0.36, 0], rh: [-0.17, 0.72, 0.36, 0], lf: [0.16, 0, 0.42, 6, 0], rf: [-0.16, 0, 0.42, -6, 0] },
};

const FLOOR_FRONT: Stand = { hips: [0, 0.17, -0.55, 0, 84, 0], chest: [0, -6, 0], head: [0, -30], lh: [0.36, 0.1, 0.2, 0], rh: [-0.36, 0.1, 0.2, 0], lf: [0.14, 0.03, -1.4, 0, 80], rf: [-0.14, 0.03, -1.4, 0, 80] };
const FLOOR_BACK: Stand = { hips: [0, 0.16, -0.35, 0, -66, 0], chest: [0, 26, 0], head: [0, 22], lh: [0.42, 0.12, -0.62, 0], rh: [-0.42, 0.12, -0.62, 0], lf: [0.17, 0, 0.36, 8, 0], rf: [-0.15, 0.02, 0.5, -8, -10] };
const THROW_READY: Stand = { hips: [0, 0.96, 0, -28, 2, 0], chest: [-34, -4, 0], head: [50, 0], rh: [-0.5, 1.78, -0.24, 0], lh: [0.26, 1.5, 0.46, 0], lf: [0.12, 0, 0.32, 5, 0], rf: [-0.14, 0, -0.24, -50, 8] };
const THROW_KEY: Stand = { hips: [0, 0.95, 0.06, 6, 8, 0], chest: [20, 10, 0], head: [-10, -4], rh: [-0.27, 1.8, 0.4, 0], lh: [0.34, 1.12, 0.02, 0], lf: [0.12, 0, 0.32, 5, 0], rf: [-0.14, 0.05, -0.24, -20, 35] };
const THROW_END: Stand = { hips: [0, 0.94, 0.1, 18, 12, 0], chest: [28, 22, 0], head: [-20, -14], rh: [0.12, 1.02, 0.5, 0], lh: [0.36, 1.05, -0.12, 0], lf: [0.12, 0, 0.32, 5, 0], rf: [-0.14, 0.05, -0.2, -10, 30] };
const AIR: Stand = { lf: [0.12, 0.02, -0.1, 5, 40], rf: [-0.16, 0.34, 0.14, -10, 40] };
const LAND: Stand = { hips: [0, 0.82, 0, 0, 14, 0], lf: [0.13, 0, 0.12, 6, 0], rf: [-0.14, 0, -0.16, -10, 12] };

interface Gesture { times: number[]; poses: Stand[]; info: Partial<ClipInfo>; }
const both: ClipInfo['contacts'] = { l: [[0, 9]], r: [[0, 9]] };
const ball = ['ball', 'relaxed'], open = ['open', 'open'];
const jump = (air: number, land: number): ClipInfo['contacts'] => ({ l: [[0, air], [land, 9]], r: [[0, air * 0.5], [land + 0.05, 9]] });
const save = (rh: number[], lh: number[], more: Stand = {}, hips = [-0.25, 0.86, 0, 0, 6, -10]): Gesture => ({
  times: [0, 0.24, 0.42, 0.95], poses: [KEEPER, { ...KEEPER, hips, rh, lh, ...more }, { ...KEEPER, hips, rh, lh, ...more }, KEEPER], info: { key: 0.24, contacts: { l: [[0, 0.1], [0.75, 9]], r: [[0, 0.1], [0.3, 9]] }, grip: open },
});

const GESTURES: Record<string, Gesture> = {
  catch_chest: { times: [0, 0.22, 0.42], poses: [IDLE.idle_att, { ...IDLE.idle_att, lh: [0.13, 1.35, 0.5, 0], rh: [-0.13, 1.35, 0.5, 0] }, IDLE.carry_two], info: { key: 0.22, upper: true, grip: ['cup', 'cup'], contacts: both } },
  pass_stand: { times: [0, 0.1, 0.18, 0.28, 0.45], poses: [IDLE.carry, THROW_READY, THROW_KEY, THROW_END, {}], info: { key: 0.18, upper: true, grip: ball, contacts: both } },
  shot_stand: { times: [0, 0.24, 0.38, 0.52, 0.9], poses: [IDLE.carry, THROW_READY, THROW_KEY, THROW_END, {}], info: { key: 0.38, grip: ball, contacts: both } },
  shot_jump: {
    times: [0, 0.2, 0.42, 0.54, 0.68, 0.9, 1.0, 1.1], info: { key: 0.54, up: 0.2, down: 0.9, grip: ball, contacts: jump(0.2, 0.9) },
    poses: [IDLE.carry, { ...THROW_READY, rh: [-0.4, 1.4, -0.1, 0], hips: [0, 0.9, 0, -10, 4, 0] }, { ...THROW_READY, ...AIR, rh: [-0.48, 1.86, -0.24, 0] }, { ...THROW_KEY, ...AIR, rh: [-0.27, 1.98, 0.36, 0] }, { ...THROW_END, lf: [0.13, 0.02, 0, 5, 30], rf: [-0.16, 0.12, 0.1, -10, 20] }, { ...LAND, hips: [0, 0.94, 0, 0, 10, 0] }, LAND, {}],
  },
  feint_l: { times: [0, 0.2, 0.36, 0.56], poses: [IDLE.carry_two, { hips: [-0.14, 0.82, 0, -16, 12, -8], chest: [-10, 6, 0], rh: [-0.3, 1.1, 0.3, 0], lh: [-0.06, 1.12, 0.34, 0], rf: [-0.44, 0, 0.05, -20, 0], lf: [0.12, 0, -0.05, 0, 10] }, { hips: [0.12, 0.88, 0, 14, 12, 6], rf: [-0.34, 0, -0.05, -10, 30], lf: [0.32, 0, 0.12, 20, 0], rh: [0.02, 1.12, 0.34, 0], lh: [0.24, 1.12, 0.3, 0] }, IDLE.carry_two], info: { key: 0.2, grip: ['ball', 'cup'], contacts: { l: [[0, 0.06], [0.34, 9]], r: [[0.14, 0.36]] } } },
  block: { times: [0, 0.12, 0.34, 0.7, 0.82, 0.95], poses: [LOW, { ...LOW, hips: [0, 0.8, 0, 0, 12, 0] }, { hips: [0, 1.04, 0, 0, 2, 0], lh: [0.18, 2.06, 0.16, 0], rh: [-0.18, 2.06, 0.16, 0], lf: [0.14, 0, -0.06, 4, 40], rf: [-0.14, 0, -0.06, -4, 40] }, { hips: [0, 0.98, 0, 0, 6, 0], lh: [0.26, 1.8, 0.24, 0], rh: [-0.26, 1.8, 0.24, 0] }, LOW, LOW], info: { key: 0.34, up: 0.12, down: 0.7, grip: open, contacts: jump(0.12, 0.7) } },
  tackle: { times: [0, 0.18, 0.4, 0.6], poses: [LOW, { ...LOW, hips: [0, 0.86, 0.12, 0, 16, 0], lh: [0.2, 1.12, 0.6, 0], rh: [-0.24, 1.4, 0.58, 0], rf: [-0.2, 0, 0.3, -8, 0] }, { ...LOW, hips: [0, 0.86, 0.1, 0, 14, 0], lh: [0.2, 1.14, 0.54, 0], rh: [-0.24, 1.36, 0.52, 0], rf: [-0.2, 0, 0.3, -8, 0] }, LOW], info: { key: 0.18, grip: ['grab', 'grab'], contacts: both } },
  held: { times: [0, 0.1, 0.6], poses: [IDLE.carry_two, { hips: [0, 0.88, 0, 0, 14, 0], chest: [-14, 16, 0], rh: [-0.2, 1.06, 0.3, 0], lh: [0.02, 1.02, 0.34, 0] }, { hips: [0, 0.88, 0.02, 4, 12, 0], chest: [-18, 16, 0], rh: [-0.22, 1.04, 0.28, 0], lh: [0, 1.0, 0.32, 0] }], info: { key: 0.1, grip: ['ball', 'cup'], contacts: both } },
  fall_f: { times: [0, 0.4, 0.62, 1], poses: [{}, { hips: [0, 0.55, -0.1, 0, 60, 0], lh: [0.3, 0.42, 0.55, 0], rh: [-0.3, 0.42, 0.55, 0], lf: [0.14, 0.02, -0.7, 0, 60], rf: [-0.14, 0.02, -0.75, 0, 65] }, FLOOR_FRONT, FLOOR_FRONT], info: { key: 0.4, grip: open, contacts: { l: [[0, 0.2]], r: [[0, 0.2]] } } },
  fall_b: { times: [0, 0.4, 0.62, 1], poses: [{}, { hips: [0, 0.42, -0.3, 0, -30, 0], chest: [0, 20, 0], head: [0, 20], lh: [0.42, 0.4, -0.5, 0], rh: [-0.42, 0.4, -0.5, 0], lf: [0.16, 0, 0.22, 8, 0], rf: [-0.16, 0, 0.3, -8, -10] }, FLOOR_BACK, FLOOR_BACK], info: { key: 0.4, grip: open, contacts: { l: [[0, 9]], r: [[0, 0.3]] } } },
  getup_f: { times: [0, 0.35, 0.65, 1], poses: [FLOOR_FRONT, { hips: [0, 0.5, -0.5, 0, 62, 0], lh: [0.28, 0.12, 0.1, 0], rh: [-0.28, 0.12, 0.1, 0], lf: [0.14, 0.04, -0.8, 0, 50], rf: [-0.14, 0, -0.35, 0, 20] }, { hips: [0, 0.66, -0.2, 0, 40, 0], lh: [0.26, 0.7, 0.25, 0], rh: [-0.24, 0.66, 0.25, 0], lf: [0.14, 0.03, -0.45, 0, 45], rf: [-0.14, 0, 0.02, -6, 0] }, {}], info: { key: 0.5, contacts: { l: [[0.8, 9]], r: [[0.3, 9]] } } },
  getup_b: { times: [0, 0.35, 0.65, 1], poses: [FLOOR_BACK, { hips: [0, 0.36, -0.28, 10, 4, 0], chest: [0, 26, 0], lh: [0.36, 0.6, 0.2, 0], rh: [-0.42, 0.12, -0.42, 0], lf: [0.17, 0, 0.2, 8, 0], rf: [-0.15, 0, 0.1, -8, 0] }, { hips: [0, 0.6, -0.1, 0, 34, 0], lh: [0.3, 0.8, 0.34, 0], rh: [-0.3, 0.7, 0.3, 0], lf: [0.17, 0, 0.12, 8, 0], rf: [-0.15, 0, 0.02, -8, 0] }, {}], info: { key: 0.5, contacts: both } },
  save_body: save([-0.16, 1.3, 0.46, 0], [0.16, 1.3, 0.46, 0], {}, [0, 0.88, 0, 0, 8, 0]),
  save_high: save([-0.75, 1.95, 0.24, 0], [0.12, 1.75, 0.3, 0], { rf: [-0.55, 0, 0, -20, 0], lf: [0.3, 0.02, 0, 0, 30] }),
  save_mid: save([-0.95, 1.1, 0.24, 0], [0.1, 1.45, 0.4, 0], { rf: [-0.62, 0, 0, -20, 0], lf: [0.3, 0.02, 0, 0, 30] }),
  save_low: save([-0.85, 0.42, 0.24, 0], [0.4, 1.2, 0.3, 0], { rf: [-0.95, 0.06, 0.06, -40, -10], lf: [0.24, 0.02, -0.1, 10, 40] }, [-0.3, 0.58, 0, 0, 14, -14]),
  save_low_centre: save([-0.14, 0.4, 0.4, 0], [0.14, 0.4, 0.4, 0], { lf: [0.16, 0, 0, 10, 0], rf: [-0.16, 0, 0, -10, 0] }, [0, 0.56, -0.08, 0, 34, 0]),
  save_star: save([-0.8, 1.45, 0.2, 0], [0.8, 1.45, 0.2, 0], { lf: [0.62, 0.2, 0.1, 30, 0], rf: [-0.62, 0.2, 0.1, -30, 0] }, [0, 1.0, 0, 0, 2, 0]),
  celebrate_1: { times: [0, 0.4, 1.4, 2.6, 3.2], poses: [{}, { chest: [0, -8, 0], head: [0, -14], lh: [0.4, 2.0, 0.1, 0], rh: [-0.4, 2.0, 0.1, 0] }, { chest: [0, -10, 0], head: [0, -14], lh: [0.46, 2.0, 0, 0], rh: [-0.46, 2.0, 0, 0] }, { lh: [0.36, 1.6, 0.2, 0], rh: [-0.36, 1.6, 0.2, 0] }, {}], info: { key: 0.4, grip: ['fist', 'fist'], contacts: both } },
  dejected_1: { times: [0, 0.5, 2.0, 2.6], poses: [{}, { hips: [0, 0.98, 0, 0, 4, 0], chest: [0, 18, 0], head: [0, 26] }, { hips: [0, 0.98, 0, 0, 4, 0], chest: [0, 16, 0], head: [10, 24] }, {}], info: { key: 0.5, contacts: both } },
  clap: { times: [0, 0.2, 0.5, 0.8, 1.1, 1.6], poses: [{}, { lh: [0.07, 1.4, 0.4, 0], rh: [-0.07, 1.4, 0.4, 0] }, { lh: [0.2, 1.4, 0.4, 0], rh: [-0.2, 1.4, 0.4, 0] }, { lh: [0.07, 1.4, 0.4, 0], rh: [-0.07, 1.4, 0.4, 0] }, { lh: [0.2, 1.4, 0.4, 0], rh: [-0.2, 1.4, 0.4, 0] }, {}], info: { key: 0.2, upper: true, grip: open, contacts: both } },
  ref_goal: { times: [0, 0.4, 1.2, 1.6], poses: [{}, { rh: [-0.34, 2.02, 0.1, 0] }, { rh: [-0.34, 2.02, 0.1, 0] }, {}], info: { key: 0.4, upper: true, grip: ['open', 'relaxed'], contacts: both } },
  ref_direction: { times: [0, 0.35, 1.1, 1.5], poses: [{}, { rh: [-0.78, 1.5, 0.1, 0] }, { rh: [-0.78, 1.5, 0.1, 0] }, {}], info: { key: 0.35, upper: true, grip: ['open', 'relaxed'], contacts: both } },
};

export function syntheticLibrary(): ClipLibrary {
  const lib = new ClipLibrary(), builder = new Builder(), q = identity(NB);
  // finger poses: only a curl, the exact ones come with the clips
  const curl = (deg: number) => {
    const g = identity(30), axis = new RigData(referenceRig());
    for (let s = 0; s < 2; s++) for (let f = 1; f < 5; f++) for (let j = 0; j < 3; j++) {
      const a = [axis.palmNormal[s * 3], axis.palmNormal[s * 3 + 1], axis.palmNormal[s * 3 + 2]], d = vec(3), i = NB + s * 15 + f * 3 + j;
      for (let k = 0; k < 3; k++) d[k] = axis.offset[(i === NB + s * 15 + f * 3 + 2 ? i : i + 1) * 3 + k];
      const x = d[1] * a[2] - d[2] * a[1], y = d[2] * a[0] - d[0] * a[2], z = d[0] * a[1] - d[1] * a[0], l = Math.hypot(x, y, z) || 1;
      qAxis(g, (i - NB) * 4, x / l, y / l, z / l, deg * DEG);
    }
    return g;
  };
  for (const [name, deg] of [['relaxed', 16], ['open', 2], ['ball', 20], ['cup', 14], ['fist', 76], ['grab', 34], ['point', 30], ['two', 30], ['whistle', 55]] as const) lib.addGrip(name, curl(deg));

  const store = (name: string, frames: number, loop: boolean, at: (t: number) => Required<Stand>, info: Partial<ClipInfo>) => {
    const raw = new Int16Array(frames * (3 + NB * 4)), last = identity(NB);
    for (let f = 0; f < frames; f++) {
      const pose = at(f / FPS), o = f * (3 + NB * 4);
      builder.solve(pose, q);
      for (let k = 0; k < 3; k++) raw[o + k] = Math.round(pose.hips[k] * SCALE);
      for (let i = 0; i < NB; i++) {
        let d = 0;
        for (let k = 0; k < 4; k++) d += q[i * 4 + k] * last[i * 4 + k];
        for (let k = 0; k < 4; k++) { const v = d < 0 ? -q[i * 4 + k] : q[i * 4 + k]; last[i * 4 + k] = v; raw[o + 3 + i * 4 + k] = Math.round(v * 32767); }
      }
    }
    lib.add(makeClip(name, { offset: 0, frames, loop, source: 'synthetic', ...info }, raw, FPS, SCALE, lib.gripId));
  };

  for (const [name, stand] of Object.entries(IDLE)) {
    const base = full(stand);
    store(name, 90, true, (t) => ({ ...base, chest: [base.chest[0], base.chest[1] + Math.sin(t * 2 * Math.PI / 3) * 0.8, base.chest[2]] }), { grip: ['relaxed', 'relaxed'], contacts: { l: [[0, 3]], r: [[0, 3]] }, upper: name.startsWith('carry') || name === 'cocked' });
  }
  for (const [name, g] of Object.entries(GAIT)) {
    const frames = Math.round(g.period * FPS), base = full(g.base), T = frames / FPS;
    store(name, frames, true, (t) => gaitPose({ ...g, period: T }, t / T, base), {
      speed: g.speed, dir: g.dir, grip: ['relaxed', 'relaxed'],
      contacts: { l: [[0, g.stance * T]], r: g.stance > 0.5 ? [[0, (g.stance - 0.5) * T], [0.5 * T, T]] : [[0.5 * T, (0.5 + g.stance) * T]] },
    });
  }
  // one bounce per loop: the hand is low when it pushes, high when it waits for the ball
  store('dribble', 18, true, (t) => full({ hips: [0, 0.94, 0, -8, 12, 0], chest: [-8, 8, 0], rh: [-0.36, 1.02 + 0.08 * Math.cos((t / 0.6) * 2 * Math.PI - 2.6), 0.4, 0], lh: [0.34, 1.12, 0.2, 0] }), { upper: true, grip: ['open', 'relaxed'], contacts: both });
  for (const [name, g] of Object.entries(GESTURES)) {
    const poses = g.poses.map((p) => full(p)), end = g.times[g.times.length - 1], frames = Math.round(end * FPS) + 1;
    store(name, frames, false, (t) => {
      let i = 0;
      while (i < poses.length - 2 && t > g.times[i + 1]) i++;
      return mix(poses[i], poses[i + 1], ease((t - g.times[i]) / (g.times[i + 1] - g.times[i])));
    }, { end, ...g.info });
  }
  measureTravel(lib);
  return lib;
}

/** the synthetic index uses the same order of bones as the skeleton */
export const SYNTHETIC_BONES = BONE_NAMES.slice(0, BODY_BONES);
