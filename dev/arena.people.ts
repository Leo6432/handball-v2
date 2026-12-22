/** Mannequins of the dev page: capsules moved by the real animations, one draw call for everybody. They give the scale and throw the shadows. */
import * as THREE from 'three';
import { BONE_COUNT, BONE_NAMES, REF_BONES } from '../src/shared/skeleton';
import { REF_HEIGHT } from '../src/shared/constants';
import type { Rig } from '../src/render/types';

const RADIUS: Record<string, number> = {
  pelvis: 0.145, spine_01: 0.14, spine_02: 0.15, spine_03: 0.165, neck_01: 0.055, head: 0.095, clavicle_l: 0.07, clavicle_r: 0.07, thigh_l: 0.083, thigh_r: 0.083, calf_l: 0.056, calf_r: 0.056,
  foot_l: 0.045, foot_r: 0.045, ball_l: 0.036, ball_r: 0.036, upperarm_l: 0.052, upperarm_r: 0.052, lowerarm_l: 0.04, lowerarm_r: 0.04, hand_l: 0.038, hand_r: 0.038,
};

export interface Outfit { shirt: string; shorts: string; skin: string; }

export function rigOf(height: number): Rig {
  const scale = height / REF_HEIGHT, rest = new Float32Array(BONE_COUNT * 3), end = new Float32Array(BONE_COUNT * 3);
  REF_BONES.forEach((b, i) => { for (let k = 0; k < 3; k++) { rest[i * 3 + k] = b.pos[k] * scale; end[i * 3 + k] = b.end[k] * scale; } });
  return { rest, end, height, scale };
}

export class Mannequins {
  readonly mesh: THREE.Mesh;
  private readonly base: Float32Array;
  private readonly normals: Float32Array;
  /** person and bone of each vertex */
  private readonly owner: Uint16Array;

  constructor(outfits: readonly Outfit[], private readonly bones: readonly Float32Array[], rigs: readonly Rig[]) {
    const position: number[] = [], normal: number[] = [], color: number[] = [], owner: number[] = [], index: number[] = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), m = new THREE.Matrix4(), c = new THREE.Color();
    outfits.forEach((o, person) => {
      for (let i = 0; i < 22; i++) {
        const name = BONE_NAMES[i], rig = rigs[person], r = (RADIUS[name] ?? 0.04) * rig.scale;
        a.fromArray(rig.rest, i * 3); b.fromArray(rig.end, i * 3);
        if (name === 'head') b.lerp(a, 0.25).add(new THREE.Vector3(0, 0, 0.02));
        const length = Math.max(0.01, a.distanceTo(b));
        const g = new THREE.CapsuleGeometry(r, length, 4, 10);
        const wide = /spine|pelvis/.test(name) ? 1.22 : 1, flat = /spine|pelvis/.test(name) ? 0.78 : 1;
        g.scale(wide, 1, flat);
        q.setFromUnitVectors(up, b.clone().sub(a).normalize());
        m.makeRotationFromQuaternion(q).setPosition((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
        g.applyMatrix4(m);
        c.set(/spine|clavicle|upperarm/.test(name) ? o.shirt : /pelvis|thigh/.test(name) ? o.shorts : /foot|ball/.test(name) ? '#e8e8ea' : o.skin);
        const start = position.length / 3, n = g.getAttribute('position').count;
        position.push(...(g.getAttribute('position').array as Float32Array)); normal.push(...(g.getAttribute('normal').array as Float32Array));
        for (let k = 0; k < n; k++) { color.push(c.r, c.g, c.b); owner.push(person, i); }
        for (const k of g.getIndex()!.array as Uint16Array) index.push(start + k);
        g.dispose();
      }
    });
    this.base = Float32Array.from(position); this.normals = Float32Array.from(normal); this.owner = Uint16Array.from(owner);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(position), 3)); g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(normal), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3)); g.setIndex(index);
    this.mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }));
    this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.mesh.name = 'mannequins';
  }

  update(): void {
    const p = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute, n = this.mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const po = p.array as Float32Array, no = n.array as Float32Array, { base, normals, owner } = this;
    for (let i = 0; i < owner.length / 2; i++) {
      const m = this.bones[owner[i * 2]], o = owner[i * 2 + 1] * 16, k = i * 3, x = base[k], y = base[k + 1], z = base[k + 2], u = normals[k], v = normals[k + 1], w = normals[k + 2];
      for (let j = 0; j < 3; j++) { po[k + j] = m[o + j] * x + m[o + 4 + j] * y + m[o + 8 + j] * z + m[o + 12 + j]; no[k + j] = m[o + j] * u + m[o + 4 + j] * v + m[o + 8 + j] * w; }
    }
    p.needsUpdate = n.needsUpdate = true;
  }
}
