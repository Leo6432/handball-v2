/**
 * Actions: which clip shows an action, how its time is warped, how it is laid over the legs.
 *
 * Time: the marker `key` of the clip falls on `actKey`, its end on `actDur`, the landing on the real landing of a jump. The clip time
 * follows a cubic that starts with the present speed, so a key that moves (shot held in the air) only changes the speed of the clip.
 */
import { ACTIONS, Act, SaveVar, isDown } from '../../shared/actions';
import type { PlayerFrame } from '../../shared/types';
import { B, Body, HAND, NB, Pose } from './pose';
import type { RigData } from './pose';
import type { Clip, ClipLibrary } from './clips';
import { copy4, identity, qInvMul, qMul, qMulInv, qNlerp, qPow, qSlerp, ramp, vec } from './quat';
import type { Root } from './root';

const HANDED: Partial<Record<Act, string[]>> = {
  [Act.Catch]: ['catch_chest', 'catch_high', 'catch_low'],
  [Act.PassStand]: ['pass_stand'], [Act.PassRun]: ['pass_run'], [Act.PassJump]: ['pass_jump'], [Act.PassBounce]: ['pass_bounce'], [Act.PassWrist]: ['pass_wrist'],
  [Act.PassBehind]: ['pass_behind'], [Act.PassLong]: ['pass_long'], [Act.Pickup]: ['pickup'],
  [Act.ShotStand]: ['shot_stand'], [Act.ShotJump]: ['shot_jump', 'shot_jump_2'], [Act.ShotWing]: ['shot_wing', 'shot_wing_2'], [Act.ShotHip]: ['shot_hip'],
  [Act.ShotDive]: ['shot_dive'], [Act.Shot7m]: ['shot_7m'], [Act.ShotKempa]: ['shot_kempa'], [Act.FeintShot]: ['feint_shot'],
  [Act.Block]: ['block'], [Act.Tackle]: ['tackle'], [Act.Steal]: ['steal'], [Act.Held]: ['held'], [Act.Stumble]: ['stumble'],
  [Act.SaveStar]: ['save_star'],
  [Act.Celebrate]: ['celebrate_1', 'celebrate_2', 'celebrate_3', 'celebrate_4', 'celebrate_5', 'celebrate_6', 'celebrate_7', 'celebrate_8'],
  [Act.Dejected]: ['dejected_1', 'dejected_2', 'dejected_3'], [Act.Protest]: ['protest_1', 'protest_2'], [Act.Clap]: ['clap'],
  [Act.RefWhistle]: ['ref_whistle'], [Act.RefGoal]: ['ref_goal'], [Act.RefDirection]: ['ref_direction'], [Act.RefSevenMetre]: ['ref_seven'], [Act.RefTwoMinutes]: ['ref_two'],
  [Act.RefYellow]: ['ref_yellow'], [Act.RefRed]: ['ref_red'], [Act.RefPassive]: ['ref_passive'], [Act.RefTimeout]: ['ref_timeout'],
};
const SAVES: Record<number, [string, boolean]> = {
  [SaveVar.Body]: ['save_body', false], [SaveVar.HighRight]: ['save_high', false], [SaveVar.HighLeft]: ['save_high', true], [SaveVar.MidRight]: ['save_mid', false],
  [SaveVar.MidLeft]: ['save_mid', true], [SaveVar.LowRight]: ['save_low', false], [SaveVar.LowLeft]: ['save_low', true], [SaveVar.LowCentre]: ['save_low_centre', false], [SaveVar.Lob]: ['save_lob', false],
};
/** actions played on the spot or at a walk: when the player runs, the legs are those of the run and only the rest of the body plays the clip */
const RUNNING_LEGS = new Set<Act>([Act.PassLong, Act.Pickup, Act.ShotStand, Act.ShotHip, Act.Tackle, Act.Celebrate, Act.Dejected, Act.Stumble, Act.Held]);

/** seconds to blend into an action (minimum jerk: 80 % of the way takes half of it) and out of it */
export function blendIn(act: Act, key: number): number {
  if (act === Act.Save || act === Act.SaveStar) return 0.13;
  if (act >= Act.Celebrate) return 0.34;
  if (act === Act.GetUp) return 0.24;
  return Math.max(0.12, Math.min(0.2, key * 0.75));
}
export const BLEND_OUT = 0.34;

const choice = { name: '', mirror: false };

/** clip of an action; the result object is reused */
export function clipOf(act: Act, variant: number, leftHanded: boolean, onBack: boolean) {
  choice.mirror = leftHanded;
  const list = HANDED[act];
  if (list) choice.name = list[((variant % list.length) + list.length) % list.length];
  else if (act === Act.FeintLeft || act === Act.FeintRight) choice.name = (act === Act.FeintLeft) !== leftHanded ? 'feint_l' : 'feint_r';
  else if (act === Act.SpinLeft || act === Act.SpinRight) choice.name = (act === Act.SpinLeft) !== leftHanded ? 'spin_l' : 'spin_r';
  else if (act === Act.Save) [choice.name, choice.mirror] = SAVES[variant] ?? SAVES[0];
  else if (act === Act.FallForward) choice.name = 'fall_f';
  else if (act === Act.FallBack) choice.name = 'fall_b';
  else if (act === Act.GetUp) choice.name = onBack ? 'getup_b' : 'getup_f';
  else choice.name = 'idle';
  return choice;
}

export class ActionLayer {
  act: Act = Act.None;
  variant = 0;
  clip: Clip | null = null;
  mirror = false;
  /** clip time and its speed (clip seconds per second) */
  time = 0;
  rate = 1;
  /** time of the action in the last frame */
  actT = 0;
  /** upper body only */
  upper = false;
  /** share of the pelvis and of the legs taken from the clip: 1 on the spot, 0 above running legs */
  pelvis = 1;
  legs = 1;
  /** the key instant is behind */
  keyed = false;
  /** airborne since the start of the action */
  private flown = false;
  /** action time at which the feet leave the floor, -1 = no jump */
  private liftAt = -1;
  /** the simulation does not make the jump of the clip (block with the feet on the floor) */
  grounded = false;
  readonly pose = new Pose();
  /** way that the clip still gives to each palm and to each foot before the key: [left, right], frame of the player */
  readonly palmLead = vec(6);
  readonly footLead = vec(6);
  /** palms of the clip at its key: [left, right] */
  readonly palmKey = vec(6);
  private readonly footKey = vec(6);
  private readonly probe: Body;

  constructor(private readonly lib: ClipLibrary, private readonly rig: RigData) { this.probe = new Body(rig); }

  get active() { return this.clip !== null; }

  /** the flight of this action is still to come */
  get takesOff() { return this.liftAt > 0 && !this.flown && !this.grounded; }

  stop() { this.act = Act.None; this.clip = null; }

  /** a new action started since the last frame: other action, other variant, or the same one from its beginning */
  differs(p: PlayerFrame) {
    return p.act !== this.act || (p.act !== Act.None && (p.actVar !== this.variant || p.actT < this.actT - 0.05));
  }

  begin(p: PlayerFrame, leftHanded: boolean, onBack: boolean, root: Root) {
    this.act = p.act; this.variant = p.actVar; this.actT = p.actT;
    if (p.act === Act.None) { this.clip = null; return; }
    const c = clipOf(p.act, p.actVar, leftHanded, onBack), clip = this.lib.get(c.name);
    this.clip = clip; this.mirror = c.mirror;
    if (!clip) return;
    this.upper = !!ACTIONS[p.act]?.upper || this.lib.isUpper(clip);
    this.keyed = p.actT >= p.actKey;
    this.flown = root.air;
    // the whole jump is stretched by the same factor; the duration keeps it, the key may move
    const d = ACTIONS[p.act];
    this.liftAt = d.up !== undefined && clip.up > 0 && !root.air ? (d.up * p.actDur) / d.dur : -1;
    this.grounded = false;
    this.sample(clip.key);
    this.palms(this.palmKey); this.footKey.set(this.pose.foot);
    const key = Math.max(0.02, p.actKey), first = clip.key / key;
    this.time = 0; this.rate = first;
    if (p.actT > 0) {
      // the action was already running: same warp, from its beginning
      if (p.actT <= key) this.toKeyInstant(p, 0, p.actT);
      else { this.time = clip.key; this.rate = this.slopeAtKey(p); this.follow(p.actT - key, p.actDur - key, clip.end - clip.key, this.slopeAtEnd(p)); }
    }
    this.pelvis = this.legs = this.upper ? 0 : 1;
    this.shares(p, root, 1e3);
  }

  /** `h` more seconds towards the lift-off if there is one before the key, then towards the key */
  private toKeyInstant(p: PlayerFrame, t: number, h: number) {
    const clip = this.clip!, lift = this.liftAt, key = Math.max(0.02, p.actKey);
    if (lift > t && lift < key && clip.up < clip.key && !this.flown) {
      const step = Math.min(h, lift - t), a = Math.max(0.01, clip.up - this.time) / (lift - t), b = (clip.key - clip.up) / (key - lift);
      this.follow(step, lift - t, clip.up - this.time, (2 * a * b) / (a + b));
      t += step; h -= step;
    }
    if (h > 0) this.follow(h, key - t, clip.key - this.time, this.slopeAtKey(p));
  }

  private slopeAtKey(p: PlayerFrame) {
    const c = this.clip!, a = c.key / Math.max(0.02, p.actKey), b = (c.end - c.key) / Math.max(0.02, p.actDur - p.actKey);
    return a + b > 1e-6 ? (2 * a * b) / (a + b) : 0;
  }
  private slopeAtEnd(p: PlayerFrame) { return ACTIONS[p.act]?.hold ? 0 : ((this.clip!.end - this.clip!.key) / Math.max(0.02, p.actDur - p.actKey)) * 0.8; }

  /** advances by `h` seconds on the way to a point `C` clip seconds further, reached in `D` seconds with the speed `slope` */
  private follow(h: number, D: number, C: number, slope: number) {
    if (h <= 0) return;
    if (D <= h || C <= 0) {
      if (C > 0) this.time += C;
      this.rate = C > 0 ? slope : this.rate * Math.exp(-h * 14);
      return;
    }
    const mean = C / D;
    if (this.rate > 3 * mean) {
      // faster than what is left to play: brakes without ever going back
      const k = this.rate / C, e = Math.exp(-k * h);
      this.time += C * (1 - e); this.rate *= e;
      return;
    }
    const m = Math.min(slope, 3 * mean), u = h / D, u2 = u * u, u3 = u2 * u;
    this.time += (u3 - 2 * u2 + u) * D * this.rate + (3 * u2 - 2 * u3) * C + (u3 - u2) * D * m;
    this.rate = (3 * u2 - 4 * u + 1) * this.rate + (6 * u - 6 * u2) * mean + (3 * u2 - 2 * u) * m;
  }

  /** advances the clip to the action time of this frame */
  advance(p: PlayerFrame, root: Root, dt: number) {
    const clip = this.clip;
    if (!clip) return;
    let t = this.actT, h = p.actT - t;
    this.actT = p.actT;
    if (root.air) this.flown = true;
    this.grounded = this.liftAt > 0 && !this.flown && p.actT > this.liftAt + 0.05 && this.time < clip.down;
    if (h > 0) {
      if (t < p.actKey) {
        const step = Math.min(h, p.actKey - t);
        this.toKeyInstant(p, t, step);
        if (step >= p.actKey - t - 1e-9) this.time = Math.max(this.time, clip.key);
        t += step; h -= step;
      }
      if (h > 0) {
        this.keyed = true;
        // in the air the next appointment is the landing, then the end
        if (root.air && clip.down > this.time && root.landIn > 0.01) {
          const left = p.actDur - t - root.landIn;
          const after = left > 0.05 ? (clip.end - clip.down) / left : 1.5;
          this.follow(h, root.landIn + h, clip.down - this.time, Math.min(1.6, after));
        } else this.follow(h, p.actDur - t, clip.end - this.time, this.slopeAtEnd(p));
      }
      // a pose that is held keeps living a little: the last images of the clip go to and fro
      if (this.time > clip.duration) this.time = clip.duration;
    }
    this.shares(p, root, dt);
  }

  /** legs of the clip on the spot, legs of the run at speed */
  private shares(p: PlayerFrame, root: Root, dt: number) {
    let pelvis = 1, legs = 1;
    if (this.upper) {
      legs = 0;
      pelvis = 0.45 * (1 - ramp(root.speed, 0.4, 1.6)); // standing still, the hips help the gesture
    } else if (RUNNING_LEGS.has(p.act) && !root.air && !isDown(p.act)) {
      const run = ramp(root.speed, 1.6, 3);
      legs = 1 - run;
      pelvis = 1 - 0.65 * run;
    }
    const k = 1 - Math.exp(-dt * 12);
    this.legs += (legs - this.legs) * k;
    this.pelvis += (pelvis - this.pelvis) * k;
    if (legs === 1 && this.legs > 0.9995) this.legs = 1;
    if (pelvis === 1 && this.pelvis > 0.9995) this.pelvis = 1;
  }

  sample(at = this.time) {
    this.clip!.sample(this.pose, at, this.mirror);
    this.pose.toRig(this.rig);
  }

  /** what is left to do before the key, for the hands and the feet that have an appointment */
  leads() {
    const { palmLead, footLead, palmKey, footKey, pose } = this;
    if (this.keyed) { palmLead.fill(0); footLead.fill(0); return; }
    this.palms(palmLead);
    for (let i = 0; i < 6; i++) { palmLead[i] = palmKey[i] - palmLead[i]; footLead[i] = footKey[i] - pose.foot[i]; }
  }

  /** centres of a ball held in each hand of the clip, from the pelvis when only the upper body is used */
  private palms(out: Float64Array) {
    const { probe, pose, rig } = this;
    if (this.upper) probe.p.fill(0, 0, 3); else for (let k = 0; k < 3; k++) probe.p[k] = pose.p[k];
    copy4(probe.w, 0, pose.q, 0);
    probe.forward(pose.q, 1, B.handR);
    for (let h = 0; h < 2; h++) probe.point(out, h * 3, HAND[h], rig.palm, h * 3);
  }
}

/* ------------------------------------------------------------------ layers */

const chestA = identity(1), chestB = identity(1), rel = identity(1), part = identity(1), old = identity(1), now = identity(1);

/** rotation of the chest in the frame of the player */
export function chestOf(out: Float64Array, pose: Pose) {
  copy4(out, 0, pose.q, 0);
  for (let i = B.spine1; i <= B.chest; i++) qMul(out, 0, out, 0, pose.q, i * 4);
}

/** gives the chest a new direction in the frame of the player; the joints of the back share the change, and nothing moves when there is none */
function steer(q: Float64Array, chest: Float64Array) {
  copy4(old, 0, q, 0);
  for (let i = B.spine1; i <= B.chest; i++) qMul(old, 0, old, 0, q, i * 4);
  qMulInv(rel, 0, chest, 0, old, 0);
  copy4(old, 0, q, 0); copy4(now, 0, q, 0);
  for (let i = B.spine1; i <= B.chest; i++) {
    qMul(old, 0, old, 0, q, i * 4);
    qPow(part, 0, rel, 0, i === B.spine1 ? 0.28 : i === B.spine2 ? 0.62 : 1);
    qMul(part, 0, part, 0, old, 0);
    qInvMul(q, i * 4, now, 0, part, 0);
    copy4(now, 0, part, 0);
  }
}

/**
 * Lays the trunk, the head and the arms of `top` over `out` with the weight `w`. The chest gets its direction in the frame of the player, not
 * against the pelvis: a throw goes where the clip sends it whatever the hips of the run are doing.
 */
export function layUpper(out: Pose, top: Pose, w: number, chestShare = 1, headShare = 1) {
  if (w <= 0) return;
  const q = out.q, t = top.q;
  if (chestShare > 0) {
    chestOf(chestA, out); chestOf(chestB, top);
    qSlerp(chestB, 0, chestA, 0, chestB, 0, w * chestShare);
    steer(q, chestB);
  }
  if (headShare > 0) for (let i = B.neck; i <= B.head; i++) qNlerp(q, i * 4, q, i * 4, t, i * 4, w * headShare);
  for (let i = B.clavicleL; i <= B.handR; i++) qNlerp(q, i * 4, q, i * 4, t, i * 4, w);
}

/** pose of an action above a locomotion: shares of the pelvis and of the legs as in ActionLayer */
export function compose(out: Pose, legsPose: Pose, layer: ActionLayer | null) {
  out.copy(legsPose);
  if (!layer || !layer.clip) return;
  const a = layer.pose, { pelvis, legs } = layer;
  if (pelvis >= 1 && legs >= 1) { out.copy(a); return; }
  for (let k = 0; k < 3; k++) out.p[k] += (a.p[k] - out.p[k]) * (k === 1 ? pelvis : Math.min(pelvis, legs));
  qSlerp(out.q, 0, out.q, 0, a.q, 0, pelvis);
  for (let k = 0; k < 6; k++) out.foot[k] += (a.foot[k] - out.foot[k]) * legs;
  for (let f = 0; f < 2; f++) qNlerp(out.footQ, f * 4, out.footQ, f * 4, a.footQ, f * 4, legs);
  for (let i = B.thighL; i < NB; i++) qNlerp(out.q, i * 4, out.q, i * 4, a.q, i * 4, legs);
  // the back goes from the one of the run to the one of the clip, the chest has the direction of the clip
  for (let i = B.spine1; i <= B.chest; i++) qNlerp(out.q, i * 4, out.q, i * 4, a.q, i * 4, pelvis);
  chestOf(chestB, a);
  steer(out.q, chestB);
  for (let i = B.neck; i <= B.handR; i++) copy4(out.q, i * 4, a.q, i * 4);
}
