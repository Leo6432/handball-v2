/**
 * Pose of an athlete: local rotations (what the clips contain) and world rotations / positions of the 52 bones (what the
 * inverse kinematics changes), then the 58 skin matrices of src/shared/skeleton.ts.
 * Same mathematics as tools/anim/rig.py, checked by tests/anim/pose.test.ts.
 */
import type { Rig } from '../types';
import { BODY_BONES, BONE, BONE_COUNT, BONE_PARENT, REF_BONES } from '../../shared/skeleton';
import { copy4, identity, qInvMul, qMul, qMulInv, qPow, qRotate, qTwist, vec } from './quat';
import type { Vec } from './quat';

export const NB = BODY_BONES;
export const N = BONE_COUNT;

/** indices of the bones, readable in the code */
export const B = {
  pelvis: BONE.pelvis, spine1: BONE.spine_01, spine2: BONE.spine_02, chest: BONE.spine_03, neck: BONE.neck_01, head: BONE.head,
  clavicleL: BONE.clavicle_l, upperarmL: BONE.upperarm_l, lowerarmL: BONE.lowerarm_l, handL: BONE.hand_l,
  clavicleR: BONE.clavicle_r, upperarmR: BONE.upperarm_r, lowerarmR: BONE.lowerarm_r, handR: BONE.hand_r,
  thighL: BONE.thigh_l, calfL: BONE.calf_l, footL: BONE.foot_l, toesL: BONE.ball_l,
  thighR: BONE.thigh_r, calfR: BONE.calf_r, footR: BONE.foot_r, toesR: BONE.ball_r,
} as const;

/** first bone of each limb, by side (0 = left, 1 = right); the other bones of the limb follow */
export const ARM = [B.clavicleL, B.clavicleR] as const;
export const LEG = [B.thighL, B.thighR] as const;
export const HAND = [B.handL, B.handR] as const;
export const FOOT = [B.footL, B.footR] as const;
export const FINGERS = [BONE.thumb_01_l, BONE.thumb_01_r] as const;

/** bone on the other side of the body */
export const MIRROR: readonly number[] = REF_BONES.map((b) => {
  const s = b.name.slice(-2);
  return s === '_l' ? BONE[`${b.name.slice(0, -2)}_r`] : s === '_r' ? BONE[`${b.name.slice(0, -2)}_l`] : BONE[b.name];
});

/** rig of an athlete of this height with the proportions of the reference skeleton */
export function referenceRig(height = 1.9): Rig {
  const scale = height / 1.9, rest = new Float32Array(N * 3), end = new Float32Array(N * 3);
  REF_BONES.forEach((b, i) => { for (let k = 0; k < 3; k++) { rest[i * 3 + k] = b.pos[k] * scale; end[i * 3 + k] = b.end[k] * scale; } });
  return { rest, end, height, scale };
}

/** pose in the frame of the player (origin on the floor under him, +Z forward, +X left) */
export class Pose {
  /** pelvis: metres of the reference athlete in the clips, metres of the real athlete after toRig() */
  readonly p = vec(3);
  /** local rotations of the body */
  readonly q = identity(NB);
  /**
   * Ankles [left, right] and rotations of the feet. They travel through the blends next to the joints, so that the feet stay where the
   * clips put them even when the pelvis comes from another movement; the legs are solved at the end.
   */
  readonly foot = vec(6);
  readonly footQ = identity(2);

  copy(a: Pose) { this.p.set(a.p); this.q.set(a.q); this.foot.set(a.foot); this.footQ.set(a.footQ); }

  /** end of a sampling: proportions of the athlete, then position of the feet */
  toRig(rig: RigData) {
    const { p, q, foot, footQ } = this;
    p[0] *= rig.scale; p[1] *= rig.legScale; p[2] *= rig.scale;
    for (let s = 0; s < 2; s++) {
      let x = p[0], y = p[1], z = p[2];
      copy4(chain, 0, q, 0);
      for (let i = LEG[s]; i <= LEG[s] + 2; i++) {
        qRotate(tmp, 0, chain, 0, rig.offset[i * 3], rig.offset[i * 3 + 1], rig.offset[i * 3 + 2]);
        x += tmp[0]; y += tmp[1]; z += tmp[2];
        qMul(chain, 0, chain, 0, q, i * 4);
      }
      foot[s * 3] = x; foot[s * 3 + 1] = y; foot[s * 3 + 2] = z;
      copy4(footQ, s * 4, chain, 0);
    }
  }
}

const swing = identity(1), twist = identity(1), local = identity(1), chain = identity(1), tmp = vec(3);

function unit(out: Vec, o: number, x: number, y: number, z: number) {
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  out[o] = x / l; out[o + 1] = y / l; out[o + 2] = z / l;
}

/** everything that only depends on the proportions of the athlete */
export class RigData {
  readonly rest = vec(N * 3);
  /** joint relative to its parent, in the bind pose */
  readonly offset = vec(N * 3);
  readonly height: number;
  /** body length compared with the reference athlete of the clips: horizontal translations, stride, reach */
  readonly scale: number;
  /** same thing for the height of the hips: keeps the feet of the clips on the floor whatever the proportions */
  readonly legScale: number;
  /** direction of each bone in the bind pose (unit vectors), index = bone */
  readonly axis = vec(NB * 3);
  /** hinge of the elbow and of the knee in the bind pose (first segment x second segment), index = lowerarm or calf */
  readonly hinge = vec(NB * 3);
  readonly armLength: [number, number, number];
  readonly thigh: number;
  readonly calf: number;
  readonly legLength: number;
  /** centre of a ball held in the palm, from the hand joint, bind orientation; [left, right] x 3 */
  readonly palm = vec(6);
  /** out of the palm (unit), [left, right] x 3 */
  readonly palmNormal = vec(6);
  /** from the hand joint to the middle of the palm surface */
  readonly palmCentre = vec(6);
  /** points of the sole from their joint, bind orientation, [left, right] x 3: heel and ball of the foot from the ankle, tip from the toe joint */
  readonly heel = vec(6);
  readonly ball = vec(6);
  readonly tip = vec(6);

  constructor(rig: Rig) {
    const r = rig.rest, e = rig.end;
    this.height = rig.height;
    this.scale = rig.scale;
    for (let i = 0; i < N * 3; i++) this.rest[i] = r[i];
    for (let i = 0; i < N; i++) {
      const p = BONE_PARENT[i];
      for (let k = 0; k < 3; k++) this.offset[i * 3 + k] = r[i * 3 + k] - (p < 0 ? 0 : r[p * 3 + k]);
    }
    for (let i = 0; i < NB; i++) unit(this.axis, i * 3, e[i * 3] - r[i * 3], e[i * 3 + 1] - r[i * 3 + 1], e[i * 3 + 2] - r[i * 3 + 2]);
    const len = (a: number, b: number) => Math.hypot(r[a * 3] - r[b * 3], r[a * 3 + 1] - r[b * 3 + 1], r[a * 3 + 2] - r[b * 3 + 2]);
    const upper = len(B.upperarmL, B.lowerarmL), fore = len(B.lowerarmL, B.handL);
    this.armLength = [upper, fore, upper + fore];
    this.thigh = len(B.thighL, B.calfL);
    this.calf = len(B.calfL, B.footL);
    this.legLength = this.thigh + this.calf;
    const refHip = REF_BONES[B.thighL].pos[1] - REF_BONES[B.footL].pos[1];
    this.legScale = (r[B.thighL * 3 + 1] - r[B.footL * 3 + 1]) / refHip;

    for (const [a, b, c] of [[B.upperarmL, B.lowerarmL, B.handL], [B.upperarmR, B.lowerarmR, B.handR], [B.thighL, B.calfL, B.footL], [B.thighR, B.calfR, B.footR]]) {
      const ux = r[b * 3] - r[a * 3], uy = r[b * 3 + 1] - r[a * 3 + 1], uz = r[b * 3 + 2] - r[a * 3 + 2];
      const vx = r[c * 3] - r[b * 3], vy = r[c * 3 + 1] - r[b * 3 + 1], vz = r[c * 3 + 2] - r[b * 3 + 2];
      unit(this.hinge, b * 3, uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      // long bones: exact direction to the next joint
      unit(this.axis, a * 3, ux, uy, uz);
      unit(this.axis, b * 3, vx, vy, vz);
    }

    for (let s = 0; s < 2; s++) {
      const hand = HAND[s], f = FINGERS[s], index = f + 3, middle = f + 6, pinky = f + 12;
      const ax = r[index * 3] - r[pinky * 3], ay = r[index * 3 + 1] - r[pinky * 3 + 1], az = r[index * 3 + 2] - r[pinky * 3 + 2];
      const lx = r[middle * 3] - r[hand * 3], ly = r[middle * 3 + 1] - r[hand * 3 + 1], lz = r[middle * 3 + 2] - r[hand * 3 + 2];
      const k = s === 0 ? -1 : 1;
      unit(this.palmNormal, s * 3, (ay * lz - az * ly) * k, (az * lx - ax * lz) * k, (ax * ly - ay * lx) * k);
      // same point as rig.palm_point(): the ball (radius 9.5 cm) rests on the palm and on the base of the fingers
      const out = 0.095 + 0.012 * this.scale;
      const m = [lx, ly, lz];
      for (let i = 0; i < 3; i++) {
        this.palmCentre[s * 3 + i] = m[i] * 0.75;
        this.palm[s * 3 + i] = m[i] * 0.75 + this.palmNormal[s * 3 + i] * out;
      }
      const foot = FOOT[s], toes = foot + 1, z = this.scale;
      this.heel.set([0, -r[foot * 3 + 1], -0.056 * z], s * 3);
      this.ball.set([r[toes * 3] - r[foot * 3], -r[foot * 3 + 1], r[toes * 3 + 2] - r[foot * 3 + 2]], s * 3);
      this.tip.set([0, -r[toes * 3 + 1], 0.064 * z], s * 3);
    }
  }
}

/** world rotations and positions of the 52 bones of one athlete */
export class Body {
  readonly w = identity(N);
  readonly p = vec(N * 3);

  constructor(readonly rig: RigData) {}

  /** recomputes the bones first .. last (of the body) from local rotations; their parents must be up to date */
  forward(q: Vec, first: number, last: number) {
    const w = this.w;
    for (let i = first; i <= last; i++) {
      const a = BONE_PARENT[i];
      if (a < 0) continue; // the pelvis is placed by the caller
      qMul(w, i * 4, w, a * 4, q, i * 4);
      this.place(i, a);
    }
  }

  /** position of the joint i from its parent */
  place(i: number, parent = BONE_PARENT[i]) {
    const { w, p } = this, off = this.rig.offset;
    qRotate(p, i * 3, w, parent * 4, off[i * 3], off[i * 3 + 1], off[i * 3 + 2]);
    p[i * 3] += p[parent * 3]; p[i * 3 + 1] += p[parent * 3 + 1]; p[i * 3 + 2] += p[parent * 3 + 2];
  }

  /** fingers of one hand (side 0 = left) from 15 local rotations */
  fingers(side: number, q: Vec, from: number) {
    const f = FINGERS[side], w = this.w;
    for (let k = 0; k < 15; k++) {
      const i = f + k;
      qMul(w, i * 4, w, BONE_PARENT[i] * 4, q, (from + k) * 4);
      this.place(i);
    }
  }

  /** world position of a point attached to a bone, given from its joint in the bind orientation */
  point(out: Vec, o: number, bone: number, v: Vec, i: number) {
    qRotate(out, o, this.w, bone * 4, v[i], v[i + 1], v[i + 2]);
    out[o] += this.p[bone * 3]; out[o + 1] += this.p[bone * 3 + 1]; out[o + 2] += this.p[bone * 3 + 2];
  }

  /** local rotation of a bone in the present pose */
  local(out: Vec, o: number, bone: number) {
    const a = BONE_PARENT[bone];
    if (a < 0) copy4(out, o, this.w, bone * 4); else qInvMul(out, o, this.w, a * 4, this.w, bone * 4);
  }

  /** writes the 58 world skin matrices, column-major: translate(P) * rotate(W) * translate(-rest) */
  write(out: Float32Array) {
    const { w, p, rig } = this, rest = rig.rest, axis = rig.axis;
    for (let i = 0; i < N; i++) matrix(out, i * 16, w, i * 4, p, i * 3, rest, i * 3);
    for (let s = 0; s < 2; s++) {
      // upper arm and thigh: the skin near the joint only follows a quarter of the twist of the bone
      for (let k = 0; k < 2; k++) {
        const bone = k === 0 ? ARM[s] + 1 : LEG[s], parent = BONE_PARENT[bone], a = bone * 3;
        qInvMul(local, 0, w, parent * 4, w, bone * 4);
        qTwist(twist, 0, local, 0, axis[a], axis[a + 1], axis[a + 2]);
        qMulInv(swing, 0, local, 0, twist, 0);
        qPow(twist, 0, twist, 0, 0.25);
        qMul(local, 0, swing, 0, twist, 0);
        qMul(local, 0, w, parent * 4, local, 0);
        matrix(out, (N + (k === 0 ? 0 : 4) + s) * 16, local, 0, p, a, rest, a);
      }
      // forearm: more than half of the pronation of the hand happens before the wrist
      const fore = ARM[s] + 2, hand = fore + 1, a = fore * 3;
      qInvMul(local, 0, w, fore * 4, w, hand * 4);
      qTwist(twist, 0, local, 0, axis[a], axis[a + 1], axis[a + 2]);
      qPow(twist, 0, twist, 0, 0.55);
      qMul(local, 0, w, fore * 4, twist, 0);
      matrix(out, (N + 2 + s) * 16, local, 0, p, a, rest, a);
    }
  }
}

function matrix(m: Float32Array, o: number, q: Vec, i: number, p: Vec, j: number, rest: Vec, k: number) {
  const x = q[i], y = q[i + 1], z = q[i + 2], w = q[i + 3];
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  const a = 1 - 2 * (yy + zz), b = 2 * (xy + wz), c = 2 * (xz - wy);
  const d = 2 * (xy - wz), e = 1 - 2 * (xx + zz), f = 2 * (yz + wx);
  const g = 2 * (xz + wy), h = 2 * (yz - wx), l = 1 - 2 * (xx + yy);
  const rx = rest[k], ry = rest[k + 1], rz = rest[k + 2];
  m[o] = a; m[o + 1] = b; m[o + 2] = c; m[o + 3] = 0;
  m[o + 4] = d; m[o + 5] = e; m[o + 6] = f; m[o + 7] = 0;
  m[o + 8] = g; m[o + 9] = h; m[o + 10] = l; m[o + 11] = 0;
  m[o + 12] = p[j] - (a * rx + d * ry + g * rz);
  m[o + 13] = p[j + 1] - (b * rx + e * ry + h * rz);
  m[o + 14] = p[j + 2] - (c * rx + f * ry + l * rz);
  m[o + 15] = 1;
}

/** signed flexion of a knee or an elbow in radians: 0 = straight, negative = inverted joint */
export function flexion(body: Body, bone: number): number {
  const { rig, w } = body, a = bone * 3, parent = BONE_PARENT[bone];
  const u = parent * 3;
  qRotate(tmp, 0, w, parent * 4, rig.axis[u], rig.axis[u + 1], rig.axis[u + 2]);
  const ux = tmp[0], uy = tmp[1], uz = tmp[2];
  qRotate(tmp, 0, w, bone * 4, rig.axis[a], rig.axis[a + 1], rig.axis[a + 2]);
  const vx = tmp[0], vy = tmp[1], vz = tmp[2];
  qRotate(tmp, 0, w, parent * 4, rig.hinge[a], rig.hinge[a + 1], rig.hinge[a + 2]);
  const s = (uy * vz - uz * vy) * tmp[0] + (uz * vx - ux * vz) * tmp[1] + (ux * vy - uy * vx) * tmp[2];
  return Math.atan2(s, ux * vx + uy * vy + uz * vz);
}
