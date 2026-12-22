/**
 * Simple static poses (local rotations -> the 58 skin matrices of src/shared/skeleton.ts), for the portraits and the dev page.
 * During a match the matrices come from src/render/anim.
 */
import * as THREE from 'three';
import type { Rig } from '../types';
import { BONE, BONE_COUNT, BONE_PARENT, TWIST_BONES } from '../../shared/skeleton';

/** rotations in degrees around the axes of the world in the bind pose (x to his left, y up, z forward), applied to the bone: [bone, x, y, z] */
export type PoseList = readonly (readonly [string, number, number, number])[];

const q = new THREE.Quaternion(), e = new THREE.Euler(), m = new THREE.Matrix4(), v = new THREE.Vector3(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
const axis = new THREE.Vector3(), swing = new THREE.Quaternion();
const D = Math.PI / 180;

/** angle of the rotation r around the unit vector a */
function twist(r: THREE.Quaternion, a: THREE.Vector3): number {
  const d = r.x * a.x + r.y * a.y + r.z * a.z;
  let t = 2 * Math.atan2(d, r.w);
  if (t > Math.PI) t -= 2 * Math.PI; else if (t < -Math.PI) t += 2 * Math.PI;
  return t;
}

export function writePose(rig: Rig, list: PoseList, bones: Float32Array, x = 0, y = 0, z = 0, turn = 0, drop = 0): void {
  const local = Array.from({ length: BONE_COUNT }, () => new THREE.Quaternion());
  for (const [name, ax, ay, az] of list) local[BONE[name]].multiply(q.setFromEuler(e.set(ax * D, ay * D, az * D, 'XYZ')));
  const W: THREE.Quaternion[] = [], P: THREE.Vector3[] = [];
  const rest = (i: number, out: THREE.Vector3) => out.fromArray(rig.rest as unknown as number[], i * 3);
  for (let i = 0; i < BONE_COUNT; i++) {
    const parent = BONE_PARENT[i];
    if (parent < 0) {
      W[i] = new THREE.Quaternion().setFromAxisAngle(axis.set(0, 1, 0), turn).multiply(local[i]);
      P[i] = rest(i, new THREE.Vector3()); P[i].y -= drop;
      P[i].applyAxisAngle(axis.set(0, 1, 0), turn).add(p.set(x, y, z));
    } else {
      W[i] = W[parent].clone().multiply(local[i]);
      P[i] = rest(i, new THREE.Vector3()).sub(rest(parent, v)).applyQuaternion(W[parent]).add(P[parent]);
    }
    m.compose(P[i], W[i], one).multiply(new THREE.Matrix4().makeTranslation(rest(i, v).negate()));
    m.toArray(bones as unknown as number[], i * 16);
  }
  const r = new THREE.Quaternion();
  TWIST_BONES.forEach((t, k) => {
    const i = BONE[t.of], fore = t.of.startsWith('lowerarm'), child = fore ? BONE[t.of.replace('lowerarm', 'hand')] : i;
    axis.fromArray(rig.end as unknown as number[], i * 3).sub(rest(i, v)).normalize();
    const angle = twist(local[child], axis);
    // the forearm carries 55 % of the twist of the hand; the upper arm and the thigh keep 25 % of their own at the root
    if (fore) r.copy(W[i]).multiply(swing.setFromAxisAngle(axis, angle * 0.55));
    else r.copy(W[i]).multiply(swing.setFromAxisAngle(axis, -angle * 0.75));
    m.compose(P[i], r, one).multiply(new THREE.Matrix4().makeTranslation(rest(i, v).negate()));
    m.toArray(bones as unknown as number[], (BONE_COUNT + k) * 16);
  });
}

const fingers = (side: 'l' | 'r', curl: number): [string, number, number, number][] => {
  const s = side === 'l' ? 1 : -1, out: [string, number, number, number][] = [];
  ['index', 'middle', 'ring', 'pinky'].forEach((f, i) => { for (let k = 1; k <= 3; k++) out.push([`${f}_0${k}_${side}`, curl * 0.42 * (1 + i * 0.12), 0, -s * curl * (0.7 + i * 0.1)]); });
  out.push([`thumb_02_${side}`, curl * 0.2, 0, -s * curl * 0.3]);
  return out;
};

/** arms hanging along the body, weight on one leg */
export const STAND: PoseList = [
  ['spine_01', -1, 0, -1.5], ['spine_02', -1, 0, 0.8], ['spine_03', 1, 0, 0.8], ['neck_01', 4, 0, 0], ['head', -3, 0, 0],
  ['clavicle_l', 0, 0, -3], ['clavicle_r', 0, 0, 3], ['upperarm_l', 4, 0, -37], ['upperarm_r', 4, 0, 37], ['lowerarm_l', -14, -4, -4], ['lowerarm_r', -14, 4, 4],
  ['hand_l', 0, 14, 2], ['hand_r', 0, -14, -2], ['thigh_l', 0, 6, 1.5], ['thigh_r', 0, -8, -1], ['foot_l', 0, 4, -1], ['foot_r', 0, -4, 1],
  ...fingers('l', 16), ...fingers('r', 16),
];

/** knees bent, arms out in front: defence */
export const DEFEND: PoseList = [
  ['pelvis', 14, 0, 0], ['spine_01', 6, 0, 0], ['spine_03', 4, 0, 0], ['neck_01', -8, 0, 0], ['head', -10, 0, 0],
  ['upperarm_l', -48, 0, 8], ['upperarm_r', -48, 0, -8], ['lowerarm_l', -42, 0, 12], ['lowerarm_r', -42, 0, -12],
  ['thigh_l', -52, 8, 12], ['thigh_r', -52, -8, -12], ['calf_l', 66, 0, 0], ['calf_r', 66, 0, 0], ['foot_l', -28, 0, -10], ['foot_r', -28, 0, 10],
];

/** jump shot, right arm cocked */
export const SHOOT: PoseList = [
  ['pelvis', 0, 24, 0], ['spine_01', -6, 10, 0], ['spine_03', -8, 16, -4], ['neck_01', 0, -20, 0], ['head', 0, -18, 0],
  ['clavicle_r', 0, 0, -14], ['upperarm_r', 0, 20, -62], ['lowerarm_r', -30, 0, -86], ['upperarm_l', -58, -20, 26], ['lowerarm_l', -28, 0, 8],
  ['thigh_r', -74, 0, -8], ['calf_r', 92, 0, 0], ['foot_r', 24, 0, 0], ['thigh_l', 16, 0, 0], ['calf_l', 18, 0, 0], ['foot_l', 34, 0, 0], ...fingers('l', 10), ...fingers('r', 22),
];
