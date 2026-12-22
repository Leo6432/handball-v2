/**
 * Library of clips (docs/ANIM.md): quantised data shared by all the athletes, sampling without allocation, mirrored sampling.
 * A clip that does not exist is replaced by its nearest equivalent, so that the game never depends on the state of the assets.
 */
import { BONE_NAMES } from '../../shared/skeleton';
import { FINGERS, MIRROR, N, NB, Pose, RigData, Body, B, referenceRig } from './pose';
import { identity, qNormalize, vec } from './quat';
import type { Vec } from './quat';

/** one entry of clips.json */
export interface ClipInfo {
  offset: number;
  frames: number;
  loop: boolean;
  key?: number | null;
  up?: number | null;
  down?: number | null;
  end?: number | null;
  speed?: number | null;
  dir?: number | null;
  contacts?: { l?: number[][]; r?: number[][] } | null;
  /** [right, left], or a list of [time, right, left] */
  grip?: (string | (string | number)[])[] | null;
  upper?: boolean;
  source?: string;
}

export interface ClipIndex {
  fps: number;
  bones: string[];
  posScale?: number;
  grips: Record<string, number[]>;
  clips: Record<string, ClipInfo>;
}

/** numbers per image: position of the pelvis + 22 quaternions */
const STRIDE = 3 + NB * 4;

export interface GripKey { t: number; right: number; left: number; }

export class Clip {
  /** seconds */
  readonly duration: number;
  readonly key: number;
  readonly up: number;
  readonly down: number;
  readonly end: number;
  /** contacts of the left and of the right foot with the floor: start, end, start, end... in seconds */
  readonly contacts: [Float64Array, Float64Array];
  readonly grips: GripKey[];
  /** locomotion: velocity of the travel in metres per second for the reference athlete, forward and to the left */
  forward = 0;
  left = 0;
  /** locomotion: part of the cycle (0..1) when each foot lands, and how long it stays on the floor; [left, right] */
  readonly land: [number, number] = [0, 0.5];
  readonly stance: [number, number] = [0.5, 0.5];

  /** `data` holds frames + 3 images: one before the first and two after the last, for the cubic interpolation */
  constructor(
    readonly name: string, readonly frames: number, readonly loop: boolean, readonly fps: number,
    private readonly data: Int16Array, private readonly posScale: number, info: ClipInfo, gripId: (name: string) => number,
  ) {
    this.duration = (loop ? frames : Math.max(1, frames - 1)) / fps;
    const has = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
    this.end = has(info.end) ? Math.min(info.end, this.duration) : this.duration;
    this.key = has(info.key) ? Math.min(info.key, this.end) : this.end * 0.4;
    this.up = has(info.up) ? info.up : -1;
    this.down = has(info.down) ? info.down : -1;
    const list = (a?: number[][]) => Float64Array.from((a ?? []).flatMap(([s, e]) => [s, e]));
    this.contacts = [list(info.contacts?.l), list(info.contacts?.r)];
    const g = info.grip ?? ['relaxed', 'relaxed'];
    this.grips = Array.isArray(g[0])
      ? (g as (string | number)[][]).map((k) => ({ t: Number(k[0]), right: gripId(String(k[1])), left: gripId(String(k[2])) }))
      : [{ t: 0, right: gripId(String(g[0])), left: gripId(String(g[1])) }];
  }

  /**
   * Adds the pose at `t` seconds to `out` with a weight (the sum is normalised by finish()).
   * Cubic interpolation: the clips have 30 images per second, a straight line between them would show in slow motion.
   */
  add(out: Pose, t: number, weight: number, mirror: boolean) {
    const { data, frames } = this;
    let f = t * this.fps, i: number;
    if (this.loop) {
      f = ((f % frames) + frames) % frames;
      i = Math.floor(f);
      if (i >= frames) i = 0;
    } else {
      f = f < 0 ? 0 : f > frames - 1 ? frames - 1 : f;
      i = Math.min(Math.floor(f), Math.max(0, frames - 2));
    }
    const u = f - i, u2 = u * u, u3 = u2 * u;
    const a = -0.5 * u + u2 - 0.5 * u3, b = 1 - 2.5 * u2 + 1.5 * u3, c = 0.5 * u + 2 * u2 - 1.5 * u3, d = 0.5 * u3 - 0.5 * u2;
    let k0 = i * STRIDE, k1 = k0 + STRIDE, k2 = k1 + STRIDE, k3 = k2 + STRIDE; // the first image of the clip is the second one of the data
    const ps = weight / this.posScale, m = mirror ? -1 : 1;
    const p = out.p, q = out.q;
    p[0] += (a * data[k0] + b * data[k1] + c * data[k2] + d * data[k3]) * ps * m;
    p[1] += (a * data[k0 + 1] + b * data[k1 + 1] + c * data[k2 + 1] + d * data[k3 + 1]) * ps;
    p[2] += (a * data[k0 + 2] + b * data[k1 + 2] + c * data[k2 + 2] + d * data[k3 + 2]) * ps;
    k0 += 3; k1 += 3; k2 += 3; k3 += 3;
    const w = weight / 32767;
    for (let n = 0; n < NB; n++, k0 += 4, k1 += 4, k2 += 4, k3 += 4) {
      const x = a * data[k0] + b * data[k1] + c * data[k2] + d * data[k3];
      const y = (a * data[k0 + 1] + b * data[k1 + 1] + c * data[k2 + 1] + d * data[k3 + 1]) * m;
      const z = (a * data[k0 + 2] + b * data[k1 + 2] + c * data[k2 + 2] + d * data[k3 + 2]) * m;
      const v = a * data[k0 + 3] + b * data[k1 + 3] + c * data[k2 + 3] + d * data[k3 + 3];
      const o = (mirror ? MIRROR[n] : n) * 4;
      const s = q[o] * x + q[o + 1] * y + q[o + 2] * z + q[o + 3] * v < 0 ? -w : w; // same hemisphere as what is already there
      q[o] += x * s; q[o + 1] += y * s; q[o + 2] += z * s; q[o + 3] += v * s;
    }
  }

  /** pose of one instant, alone */
  sample(out: Pose, t: number, mirror = false) {
    begin(out);
    this.add(out, t, 1, mirror);
    finish(out, 1);
  }

  /** true when the foot (0 left, 1 right) is on the floor at this instant of the clip */
  contact(foot: number, t: number, mirror: boolean): boolean {
    const c = this.contacts[mirror ? 1 - foot : foot];
    for (let i = 0; i < c.length; i += 2) if (t >= c[i] - 1e-6 && t <= c[i + 1] + 1e-6) return true;
    return false;
  }

  /** index of the finger pose of a hand (0 left, 1 right) */
  grip(hand: number, t: number, mirror: boolean): number {
    const g = this.grips;
    let k = 0;
    while (k + 1 < g.length && g[k + 1].t <= t) k++;
    return (mirror ? 1 - hand : hand) === 1 ? g[k].right : g[k].left;
  }
}

export function begin(out: Pose) { out.p.fill(0); out.q.fill(0); }

/** ends a weighted sum; `total` = sum of the weights */
export function finish(out: Pose, total: number) {
  if (total <= 1e-9) { out.p[0] = out.p[2] = 0; out.p[1] = 1.03; for (let n = 0; n < NB; n++) out.q.set([0, 0, 0, 1], n * 4); return; }
  out.p[0] /= total; out.p[1] /= total; out.p[2] /= total;
  for (let n = 0; n < NB; n++) qNormalize(out.q, n * 4);
}

/** nearest equivalents, best first, for a clip that is not in the library */
const NEAREST: Record<string, string[]> = {
  idle: ['idle_att', 'line_up'], idle_2: ['idle'], idle_tired: ['idle'], idle_att: ['idle', 'idle_def'], idle_def: ['idle_gk', 'idle_att', 'idle'],
  idle_def_high: ['idle_def', 'idle_gk'], idle_gk: ['idle_def', 'idle_att', 'idle'],
  walk_f: ['def_f', 'jog_f'], walk_b: ['def_b', 'run_b'], jog_f: ['run_f', 'walk_f'], run_f: ['jog_f', 'sprint_f'], sprint_f: ['run_f', 'jog_f'],
  run_b: ['walk_b', 'def_b'], strafe_l: ['shuffle_l', 'gk_l'], shuffle_l: ['gk_l', 'strafe_l'], gk_l: ['shuffle_l', 'strafe_l'],
  def_f: ['walk_f', 'jog_f'], def_b: ['walk_b', 'run_b'],
  turn_r: ['turn_l'], turn_l: ['turn_r'],
  catch_chest: ['catch_high', 'catch_low'], catch_high: ['catch_chest'], catch_low: ['catch_chest'],
  pass_stand: ['pass_run', 'pass_long', 'shot_stand'], pass_run: ['pass_stand', 'pass_jump'], pass_jump: ['shot_jump', 'pass_stand'],
  pass_bounce: ['pass_stand', 'pass_run'], pass_wrist: ['pass_stand', 'pass_run'], pass_behind: ['pass_wrist', 'pass_stand'],
  pass_long: ['gk_throw', 'shot_stand', 'pass_stand'], gk_throw: ['pass_long', 'shot_stand'], pickup: ['catch_low', 'catch_chest'],
  shot_stand: ['shot_7m', 'pass_long', 'pass_stand'], shot_jump: ['shot_jump_2', 'shot_wing', 'pass_jump', 'shot_stand'], shot_jump_2: ['shot_jump', 'shot_wing'],
  shot_wing: ['shot_wing_2', 'shot_jump'], shot_wing_2: ['shot_wing', 'shot_jump'], shot_hip: ['shot_stand', 'pass_wrist'], shot_dive: ['shot_jump', 'shot_stand'],
  shot_7m: ['shot_stand', 'pass_stand'], shot_kempa: ['shot_jump', 'pass_jump'],
  feint_l: ['feint_shot', 'spin_l'], feint_r: ['feint_shot', 'spin_r'], feint_shot: ['cocked', 'pass_stand'], spin_l: ['feint_l'], spin_r: ['feint_r'],
  block: ['save_high', 'idle_def_high'], tackle: ['held', 'steal', 'idle_def_high'], steal: ['tackle', 'save_mid'], held: ['stumble', 'tackle'], stumble: ['held', 'fall_f'],
  fall_f: ['shot_dive', 'fall_b'], fall_b: ['fall_f'], getup_f: ['getup_b'], getup_b: ['getup_f'],
  save_body: ['save_mid', 'save_high'], save_high: ['save_mid', 'save_body', 'block'], save_mid: ['save_high', 'save_body'], save_low: ['save_low_centre', 'save_mid'],
  save_low_centre: ['save_low', 'save_body'], save_lob: ['save_high'], save_star: ['save_body', 'save_high'],
  clap: ['sit_clap', 'celebrate_1'], protest_1: ['protest_2', 'dejected_1'], protest_2: ['protest_1'], dejected_2: ['dejected_1'], dejected_3: ['dejected_1'], dejected_1: ['dejected_2', 'idle_tired', 'idle'],
  ref_whistle: ['ref_goal'], ref_goal: ['ref_direction', 'ref_whistle'], ref_direction: ['ref_goal'], ref_seven: ['ref_direction'], ref_two: ['ref_goal'], ref_yellow: ['ref_red', 'ref_two'],
  ref_red: ['ref_yellow', 'ref_two'], ref_passive: ['ref_goal'], ref_timeout: ['ref_direction'],
  sit_1: ['sit_2', 'sit_clap'], sit_2: ['sit_1'], sit_clap: ['sit_1', 'sit_2'], sit_up: ['sit_1'],
  coach_idle: ['line_up', 'idle'], coach_arms: ['protest_1', 'coach_idle', 'idle'], coach_shout: ['coach_arms', 'coach_idle', 'idle'],
  carry: ['carry_two', 'idle_att'], carry_two: ['carry', 'idle_att'], dribble: ['carry', 'idle_att'], cocked: ['carry', 'idle_att'], highfive: ['clap', 'celebrate_1'], line_up: ['idle'],
};

/** gestures that only fit in the legs of a moving body: their pelvis and their legs are ignored even when `upper` is missing in the index */
const UPPER_ONLY = new Set(['carry', 'carry_two', 'dribble', 'cocked']);

export class ClipLibrary {
  private readonly clips = new Map<string, Clip>();
  private readonly resolved = new Map<string, Clip | null>();
  /** finger poses: 30 local rotations each, left hand first (order of the skeleton) */
  readonly grips: Vec[] = [];
  readonly gripNames: string[] = [];
  /** used when neither the clip nor one of its equivalents exists */
  private backup: ClipLibrary | null = null;

  readonly gripId = (name: string): number => {
    const i = this.gripNames.indexOf(name);
    return i >= 0 ? i : 0;
  };

  addGrip(name: string, q: ArrayLike<number>) {
    const g = identity(30);
    if (q.length === 120) g.set(q as number[]);
    for (let i = 0; i < 30; i++) qNormalize(g, i * 4);
    this.gripNames.push(name);
    this.grips.push(g);
  }

  add(clip: Clip) { this.clips.set(clip.name, clip); this.resolved.clear(); }
  setBackup(lib: ClipLibrary) { this.backup = lib; this.resolved.clear(); }
  has(name: string) { return this.clips.has(name); }
  names() { return [...this.clips.keys()]; }

  /** the clip, or its nearest equivalent; null only when the library is empty */
  get(name: string): Clip | null {
    const known = this.resolved.get(name);
    if (known !== undefined) return known;
    let clip = this.clips.get(name) ?? null;
    if (!clip) for (const n of NEAREST[name] ?? []) { clip = this.clips.get(n) ?? null; if (clip) break; }
    if (!clip && this.backup) clip = this.backup.get(name);
    if (!clip) clip = this.clips.get('idle') ?? this.clips.values().next().value ?? null;
    this.resolved.set(name, clip);
    return clip;
  }

  isUpper(clip: Clip) { return UPPER_ONLY.has(clip.name); }
}

/** builds a clip from raw images (STRIDE int16 each); adds the images before and after for the interpolation */
export function makeClip(name: string, info: ClipInfo, raw: Int16Array, fps: number, posScale: number, gripId: (n: string) => number): Clip {
  const n = info.frames, data = new Int16Array((n + 3) * STRIDE);
  data.set(raw, STRIDE);
  const from = (image: number, near: number, at: number) => {
    // copy of an image next to another one: same hemisphere, otherwise the interpolation would turn the long way round
    for (let k = 0; k < 3; k++) data[at * STRIDE + k] = raw[image * STRIDE + k];
    for (let b = 0; b < NB; b++) {
      const o = 3 + b * 4;
      let d = 0;
      for (let k = 0; k < 4; k++) d += raw[image * STRIDE + o + k] * data[near * STRIDE + o + k];
      for (let k = 0; k < 4; k++) data[at * STRIDE + o + k] = d < 0 ? -raw[image * STRIDE + o + k] : raw[image * STRIDE + o + k];
    }
  };
  from(info.loop ? n - 1 : 0, 1, 0);
  from(info.loop ? 0 : n - 1, n, n + 1);
  from(info.loop ? 1 % n : n - 1, n + 1, n + 2);
  return new Clip(name, n, info.loop, fps, data, posScale, info, gripId);
}

export function parseLibrary(index: ClipIndex, bin: ArrayBuffer): ClipLibrary {
  const lib = new ClipLibrary();
  // the order of the bones is part of the format: refuse anything else instead of showing broken bodies
  if (index.bones.length !== NB || index.bones.some((b, i) => b !== BONE_NAMES[i])) throw new Error('clips.json: unexpected bones');
  lib.addGrip('relaxed', index.grips.relaxed ?? []);
  for (const [name, q] of Object.entries(index.grips)) if (name !== 'relaxed') lib.addGrip(name, q);
  const posScale = index.posScale ?? 8192;
  for (const [name, info] of Object.entries(index.clips)) {
    const count = info.frames * STRIDE;
    if (info.frames < 1 || info.offset + count * 2 > bin.byteLength) continue; // truncated file: the nearest equivalent is used
    lib.add(makeClip(name, info, new Int16Array(bin, info.offset, count), index.fps, posScale, lib.gripId));
  }
  measureTravel(lib);
  return lib;
}

/** cycles of locomotion, with the direction of the travel used when the index does not give it (degrees, 90 = left) */
export const GAITS: Record<string, number> = {
  walk_f: 0, jog_f: 0, run_f: 0, sprint_f: 0, def_f: 0, walk_b: 180, run_b: 180, def_b: 180, strafe_l: 90, shuffle_l: 90, gk_l: 90,
};

/**
 * Real travel of each locomotion cycle, measured on the feet: the floor moves under the foot in contact at the speed of the run.
 * The index has a nominal speed; the measure is what prevents the feet from sliding.
 */
export function measureTravel(lib: ClipLibrary) {
  const rig = new RigData(referenceRig()), body = new Body(rig), pose = new Pose();
  const pt = vec(3), last = vec(3);
  for (const name of Object.keys(GAITS)) {
    if (!lib.has(name)) continue;
    const clip = lib.get(name)!;
    for (let f = 0; f < 2; f++) {
      const c = clip.contacts[f];
      if (c.length < 2) { clip.land[f] = f * 0.5; clip.stance[f] = 0.4; continue; }
      // a contact that goes through the end of the loop is written in two parts
      let start = c[0], length = c[1] - c[0];
      if (c.length >= 4 && c[0] < 0.02 && c[c.length - 1] > clip.duration - 0.05) { start = c[c.length - 2]; length = c[1] - c[0] + clip.duration - start; }
      clip.land[f] = start / clip.duration;
      clip.stance[f] = Math.min(0.95, length / clip.duration);
    }
    let sx = 0, sz = 0, time = 0;
    const steps = 96, dt = clip.duration / steps;
    for (let f = 0; f < 2; f++) {
      const foot = f === 0 ? B.footL : B.footR;
      // middle of the stance only: the landing and the push-off are never perfectly still
      const a = (clip.land[f] + clip.stance[f] * 0.2) * clip.duration, b = (clip.land[f] + clip.stance[f] * 0.75) * clip.duration;
      let first = true;
      for (let t = a; t <= b; t += dt) {
        clip.sample(pose, t);
        body.p.set(pose.p); body.w.set(pose.q.subarray(0, 4));
        body.forward(pose.q, 1, NB - 1);
        body.point(pt, 0, foot, rig.ball, f * 3);
        if (!first) { sx += pt[0] - last[0]; sz += pt[2] - last[2]; time += dt; }
        last.set(pt);
        first = false;
      }
    }
    const nominal = clip.forward || clip.left;
    if (time > 0 && !nominal) { clip.forward = -sz / time; clip.left = -sx / time; }
  }
}

/** number of finger bones of the two hands, checked against the skeleton */
export const FINGER_COUNT = N - NB;
export const FINGER_OF_HAND = [FINGERS[0] - NB, FINGERS[1] - NB] as const;
