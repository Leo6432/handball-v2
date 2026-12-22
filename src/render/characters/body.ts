/**
 * Body of one athlete: positions and normals of all his meshes, baked once on the CPU from the morph weights. The buffers that do not depend on
 * the athlete (uv, skin weights, triangles) are shared by everybody who wears the same outfit.
 */
import * as THREE from 'three';
import { REF_HEIGHT } from '../../shared/constants';
import type { Rig } from '../types';
import type { BoundPart, CharacterAssets, Part } from './assets';

export type OutfitKind = 'S' | 'L';
export type Level = 0 | 1 | 2;
/** ranges of the index buffer: skin, cloth and eyes of a level; `all` = the whole athlete at level 2 */
export type Range = 'skin0' | 'cloth0' | 'eyes0' | 'skin1' | 'cloth1' | 'eyes1' | 'all';

const JOINTS = 52, BONES = 58;
/** twist bones move with their limb: upperarm_l, upperarm_r, lowerarm_l, lowerarm_r, thigh_l, thigh_r (filled from the names of the file) */
let twistOf: number[] = [];

interface Slot { part: Part; start: number; count: number; }

export class Outfit {
  readonly slots: Slot[] = [];
  readonly count: number;
  readonly uv: THREE.BufferAttribute;
  readonly joints: THREE.BufferAttribute;
  readonly weights: THREE.BufferAttribute;
  readonly aux: THREE.BufferAttribute;
  readonly kit: THREE.BufferAttribute;
  readonly weld: Uint16Array;
  /** triangles used for the normals */
  readonly surface: Uint16Array;
  private readonly indices = new Map<string, { index: THREE.BufferAttribute; ranges: Record<Range, [number, number]> }>();
  /** vertices moved by the expressions, and what is needed to refresh their normals */
  readonly face: { vertices: Uint16Array; normals: Uint16Array; triangles: Uint16Array };

  constructor(private readonly assets: CharacterAssets, readonly kind: OutfitKind, readonly finest: 0 | 1, readonly gear: readonly BoundPart[]) {
    const names = ['skin', 'eyes', 'mouth', ...assets.header.outfits[kind].parts];
    let n = 0;
    for (const name of names) {
      const part = assets.parts[name], count = part.n[finest];
      if (count) this.slots.push({ part, start: n, count });
      n += count;
    }
    this.gearStart = n;
    for (const g of gear) n += g.n;
    this.count = n;
    const uv = new Uint16Array(n * 2), joints = new Uint8Array(n * 4), weights = new Uint8Array(n * 4), aux = new Uint8Array(n * 4), kit = new Int16Array(n * 4), weld = new Uint16Array(n);
    const shoeFrom = assets.header.outfits.S.shoe, shoeTo = assets.header.outfits[kind].shoe;
    for (const { part, start, count } of this.slots) {
      uv.set(part.uv.subarray(0, count * 2), start * 2);
      if (part.name === 'shoes' && kind === 'L') {
        // the shoes have another place in the atlas of the long outfit
        for (let i = 0; i < count; i++) for (let k = 0; k < 2; k++) uv[(start + i) * 2 + k] = ((part.uv[i * 2 + k] / 65535 - shoeFrom[k]) / shoeFrom[2] * shoeTo[2] + shoeTo[k]) * 65535;
      }
      joints.set(part.joints.subarray(0, count * 4), start * 4);
      weights.set(part.weights.subarray(0, count * 4), start * 4);
      aux.set(part.aux.subarray(0, count * 4), start * 4);
      if (part.kit) kit.set(part.kit.subarray(0, count * 4), start * 4);
      for (let i = 0; i < count; i++) weld[start + i] = start + part.weld[i];
    }
    let at = this.gearStart;
    for (const g of gear) {
      uv.set(g.uv, at * 2); joints.set(g.joints, at * 4); weights.set(g.weights, at * 4); aux.set(g.aux, at * 4);
      for (let i = 0; i < g.n; i++) { weld[at + i] = at + i; kit[(at + i) * 4 + 2] = g.pos[i * 3 + 1] / assets.header.quant * assets.header.kitQuant; }
      at += g.n;
    }
    this.uv = new THREE.BufferAttribute(uv, 2, true);
    this.joints = new THREE.BufferAttribute(joints, 4);
    this.weights = new THREE.BufferAttribute(weights, 4, true);
    this.aux = new THREE.BufferAttribute(aux, 4, true);
    this.kit = new THREE.BufferAttribute(kit, 4, true);
    this.weld = weld;
    this.surface = Uint16Array.from([...this.triangles('skin', finest), ...this.triangles('eyes', finest), ...this.triangles('cloth', finest)]);
    this.face = this.faceTopology();
  }

  readonly gearStart: number;

  private triangles(group: 'skin' | 'cloth' | 'eyes', level: Level): number[] {
    const out: number[] = [];
    const wrist = 0.575 - 0.1;
    for (const { part, start } of this.slots) {
      const g = part.name === 'skin' ? 'skin' : part.name === 'eyes' || part.name === 'mouth' ? 'eyes' : 'cloth';
      if (g !== group) continue;
      let t = part.tris[level];
      // from far the head keeps its middle level: the coarse one deforms the face
      if (g === 'skin' && level === 2) {
        const finer = part.tris[1].subarray(0, part.regions[1][0][1] * 3);
        for (let i = 0; i < finer.length; i++) out.push(start + finer[i]);
        if (this.kind === 'S') t = t.subarray(part.regions[2][0][1] * 3);
      }
      if (g !== 'skin' || this.kind === 'S') { for (let i = 0; i < t.length; i++) out.push(start + t[i]); continue; }
      // long sleeves and trousers: only the head, the neck, the hands and the end of the forearms can be seen
      let i = 0;
      const far = (v: number) => part.kit![v * 4 + 3] / this.assets.header.kitQuant > wrist;
      for (const [region, count] of part.regions[level]) {
        for (let k = 0; k < count; k++, i += 3) {
          if (region === 4 || (region === 0 && level === 2) || (region === 2 && !(far(t[i]) && far(t[i + 1]) && far(t[i + 2])))) continue;
          out.push(start + t[i], start + t[i + 1], start + t[i + 2]);
        }
      }
    }
    return out;
  }

  /** `worn`: names of the accessories of this athlete */
  index(worn: readonly string[]): { index: THREE.BufferAttribute; ranges: Record<Range, [number, number]> } {
    const key = worn.join();
    let r = this.indices.get(key);
    if (r) return r;
    const list: number[] = [];
    const ranges = {} as Record<Range, [number, number]>;
    const gear = (level: Level) => {
      let at = this.gearStart;
      for (const g of this.gear) {
        if (worn.includes(g.name)) {
          const [first, count] = g.lods[Math.min(level, g.lods.length - 1)];
          for (let i = 0; i < count; i++) list.push(at + g.tris[first + i]);
        }
        at += g.n;
      }
    };
    const add = (name: Range, fill: () => void) => { const s = list.length; fill(); ranges[name] = [s, list.length - s]; };
    const put = (t: number[]) => { for (const i of t) list.push(i); };
    for (const level of [0, 1] as const) {
      const from = Math.max(level, this.finest) as Level;
      if (from !== level) { for (const g of ['skin', 'cloth', 'eyes'] as const) ranges[`${g}${level}` as Range] = [0, 0]; continue; }
      add(`skin${level}` as Range, () => put(this.triangles('skin', level)));
      add(`cloth${level}` as Range, () => { put(this.triangles('cloth', level)); gear(level); });
      add(`eyes${level}` as Range, () => put(this.triangles('eyes', level)));
    }
    if (this.finest === 1) for (const g of ['skin', 'cloth', 'eyes'] as const) ranges[`${g}0` as Range] = ranges[`${g}1` as Range];
    add('all', () => { put(this.triangles('skin', 2)); put(this.triangles('cloth', 2)); gear(2); put(this.triangles('eyes', 2)); });
    r = { index: new THREE.BufferAttribute(Uint16Array.from(list), 1), ranges };
    this.indices.set(key, r);
    return r;
  }

  private faceTopology() {
    const first = this.assets.header.morphs.length - this.assets.header.expressions.length;
    const moved = new Uint8Array(this.count);
    for (const { part, start, count } of this.slots) {
      if (part.name !== 'skin' && part.name !== 'eyes' && part.name !== 'mouth') continue;
      for (const m of part.morphs) {
        if (m.index < first) continue;
        if (!m.hit) { moved.fill(1, start, start + count); continue; }
        for (const v of m.hit) { if (v >= count) break; moved[start + v] = 1; }
      }
    }
    const { surface, weld } = this;
    const near = new Uint8Array(this.count);
    // canonical vertices whose normal changes, then every triangle that touches one of them
    for (let i = 0; i < surface.length; i += 3) {
      if (moved[surface[i]] || moved[surface[i + 1]] || moved[surface[i + 2]]) for (let k = 0; k < 3; k++) near[weld[surface[i + k]]] = 1;
    }
    const triangles: number[] = [], vertices: number[] = [], normals: number[] = [];
    for (let i = 0; i < surface.length; i += 3) {
      if (near[weld[surface[i]]] || near[weld[surface[i + 1]]] || near[weld[surface[i + 2]]]) triangles.push(surface[i], surface[i + 1], surface[i + 2]);
    }
    for (let i = 0; i < this.count; i++) { if (moved[i]) vertices.push(i); if (near[weld[i]]) normals.push(i); }
    return { vertices: Uint16Array.from(vertices), normals: Uint16Array.from(normals), triangles: Uint16Array.from(triangles) };
  }

  dispose(): void { this.indices.clear(); }
}

/** litres of a naked body with these morph weights, before the final scale (see tools/characters/pack.py) */
export function volume(a: CharacterAssets, w: Float32Array): number {
  const { base, lin, quad } = a.header.volume;
  let v = base;
  for (let i = 0; i < lin.length; i++) v += lin[i] * w[i];
  for (const [i, j, q] of quad) v += q * w[i] * w[j];
  return v;
}

/* scratch memory shared by all the bakes */
const moved = new Float32Array(BONES * 3);
let sum = new Float32Array(0);

export interface Baked {
  position: Float32Array;
  normal: Int16Array;
  rig: Rig;
  /** scale applied after the morphs */
  scale: number;
}

/** joints of the athlete for these weights, reference size */
function joints(a: CharacterAssets, w: Float32Array): Float32Array {
  const j = Float32Array.from(a.rest), used = a.header.jointMorphs, size = JOINTS * 6;
  for (let k = 0; k < used.length; k++) {
    const x = w[used[k]];
    if (x) for (let i = 0, o = k * size; i < size; i++) j[i] += x * a.jointDeltas[o + i];
  }
  return j;
}

export function bake(a: CharacterAssets, o: Outfit, w: Float32Array, height: number): Baked {
  const P = new Float32Array(o.count * 3);
  const j = joints(a, w);
  if (!twistOf.length) twistOf = a.header.bones.slice(JOINTS).map((n) => a.header.bones.indexOf(n.replace('_twist', '')));
  for (let b = 0; b < BONES; b++) {
    const s = b < JOINTS ? b : twistOf[b - JOINTS];
    for (let k = 0; k < 3; k++) moved[b * 3 + k] = j[s * 6 + k] - a.rest[s * 6 + k];
  }
  const unit = 1 / a.header.quant;
  let top = 0;
  for (const { part, start, count } of o.slots) {
    const { pos, joints: si, weights: sw } = part;
    for (let i = 0, p = start * 3; i < count; i++, p += 3) {
      let x = pos[i * 3] * unit, y = pos[i * 3 + 1] * unit, z = pos[i * 3 + 2] * unit;
      for (let k = i * 4, e = k + 4; k < e; k++) {
        const f = sw[k] / 255, b = si[k] * 3;
        x += f * moved[b]; y += f * moved[b + 1]; z += f * moved[b + 2];
      }
      P[p] = x; P[p + 1] = y; P[p + 2] = z;
    }
    for (const m of part.morphs) {
      const x = w[m.index];
      if (!x) continue;
      const f = x * m.step, d = m.data;
      if (m.hit) {
        const hit = m.hit;
        for (let i = 0, q = 0; i < hit.length; i++, q += 3) {
          if (hit[i] >= count) break;
          const p = (start + hit[i]) * 3;
          P[p] += f * d[q]; P[p + 1] += f * d[q + 1]; P[p + 2] += f * d[q + 2];
        }
      } else for (let q = 0, p = start * 3, e = count * 3; q < e; q++, p++) P[p] += f * d[q];
    }
    if (part.name === 'skin') for (let p = start * 3 + 1, e = (start + count) * 3; p < e; p += 3) if (P[p] > top) top = P[p];
  }
  const scale = height / top;
  for (let i = 0; i < o.gearStart * 3; i++) P[i] *= scale;
  const rest = new Float32Array(JOINTS * 3), end = new Float32Array(JOINTS * 3);
  for (let b = 0; b < JOINTS; b++) for (let k = 0; k < 3; k++) { rest[b * 3 + k] = j[b * 6 + k] * scale; end[b * 3 + k] = j[b * 6 + 3 + k] * scale; }
  const normal = new Int16Array(o.count * 4);
  normals(P, o.surface, o.weld, normal, null);
  // the skin goes in under the clothes, so that it never pierces them
  const skin = o.slots[0];
  const push = skin.part.push!, side = o.kind === 'S' ? 0 : 1;
  for (let i = 0; i < skin.count; i++) {
    const d = push[i * 2 + side];
    if (d) for (let k = 0; k < 3; k++) P[(skin.start + i) * 3 + k] -= normal[(skin.start + i) * 4 + k] / 32767 * d / 30000;
  }
  let at = o.gearStart;
  for (const g of o.gear) { bindTo(a, g, P, skin.start, P, at, scale); at += g.n; }
  if (o.gear.length) normalsOfBound(o, P, normal);
  return { position: P, normal, rig: { rest, end, height, scale: height / REF_HEIGHT }, scale };
}

/** meshes that follow the skin (hair, brows, pads): reference position + mean displacement of the three vertices that carry them */
export function bindTo(a: CharacterAssets, g: BoundPart, skin: Float32Array, skinStart: number, out: Float32Array, at: number, scale: number): void {
  const unit = 1 / a.header.quant, ref = a.parts.skin.pos;
  for (let i = 0; i < g.n; i++) {
    let x = g.pos[i * 3] * unit * scale, y = g.pos[i * 3 + 1] * unit * scale, z = g.pos[i * 3 + 2] * unit * scale;
    for (let k = 0; k < 3; k++) {
      const v = g.bind[i * 3 + k], f = g.bindW[i * 3 + k] / 255, p = (skinStart + v) * 3;
      if (!f) continue;
      x += f * (skin[p] - ref[v * 3] * unit * scale); y += f * (skin[p + 1] - ref[v * 3 + 1] * unit * scale); z += f * (skin[p + 2] - ref[v * 3 + 2] * unit * scale);
    }
    out[(at + i) * 3] = x; out[(at + i) * 3 + 1] = y; out[(at + i) * 3 + 2] = z;
  }
}

function normalsOfBound(o: Outfit, P: Float32Array, normal: Int16Array): void {
  let at = o.gearStart;
  for (const g of o.gear) {
    for (let i = 0; i < g.n; i++) for (let k = 0; k < 3; k++) normal[(at + i) * 4 + k] = g.normal[i * 3 + k] * 258;
    at += g.n;
  }
}

/** angle weighted vertex normals; vertices with the same `weld` share theirs. `only`: vertices to write (null = all that are used) */
export function normals(P: Float32Array, tris: Uint16Array, weld: Uint16Array, out: Int16Array, only: Uint16Array | null): void {
  const n = weld.length;
  if (sum.length < n * 3) sum = new Float32Array(n * 3);
  if (only) for (const v of only) { const c = weld[v] * 3; sum[c] = sum[c + 1] = sum[c + 2] = 0; } else sum.fill(0, 0, n * 3);
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const wx = vx - ux, wy = vy - uy, wz = vz - uz;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l < 1e-14) continue;
    const lu = Math.sqrt(ux * ux + uy * uy + uz * uz), lv = Math.sqrt(vx * vx + vy * vy + vz * vz), lw = Math.sqrt(wx * wx + wy * wy + wz * wz);
    const ca = (ux * vx + uy * vy + uz * vz) / (lu * lv), cb = -(ux * wx + uy * wy + uz * wz) / (lu * lw);
    const aa = Math.acos(ca > 1 ? 1 : ca < -1 ? -1 : ca) / l, ab = Math.acos(cb > 1 ? 1 : cb < -1 ? -1 : cb) / l, ac = Math.PI / l - aa - ab;
    const i = weld[tris[t]] * 3, j = weld[tris[t + 1]] * 3, k = weld[tris[t + 2]] * 3;
    sum[i] += nx * aa; sum[i + 1] += ny * aa; sum[i + 2] += nz * aa;
    sum[j] += nx * ab; sum[j + 1] += ny * ab; sum[j + 2] += nz * ab;
    sum[k] += nx * ac; sum[k + 1] += ny * ac; sum[k + 2] += nz * ac;
  }
  const write = (v: number) => {
    const c = weld[v] * 3, x = sum[c], y = sum[c + 1], z = sum[c + 2], l = 32767 / (Math.sqrt(x * x + y * y + z * z) || 1), q = v * 4;
    out[q] = x * l; out[q + 1] = y * l; out[q + 2] = z * l;
  };
  if (only) for (const v of only) write(v); else for (let v = 0; v < n; v++) write(v);
}

/** moves the face: `amounts` follows header.expressions. `neutral` = positions of outfit.face.vertices without expression */
export function express(a: CharacterAssets, o: Outfit, neutral: Float32Array, amounts: Float32Array, scale: number, P: Float32Array, normal: Int16Array): void {
  const { vertices, normals: changed, triangles } = o.face;
  for (let i = 0; i < vertices.length; i++) { const p = vertices[i] * 3; P[p] = neutral[i * 3]; P[p + 1] = neutral[i * 3 + 1]; P[p + 2] = neutral[i * 3 + 2]; }
  const first = a.header.morphs.length - a.header.expressions.length;
  for (const { part, start, count } of o.slots) {
    if (part.name !== 'skin' && part.name !== 'eyes' && part.name !== 'mouth') continue;
    for (let q = part.morphs.length - 1; q >= 0; q--) {
      const m = part.morphs[q];
      if (m.index < first) break;
      const x = amounts[m.index - first];
      if (!x) continue;
      const f = x * m.step * scale, d = m.data, hit = m.hit;
      if (hit) for (let i = 0; i < hit.length; i++) {
        if (hit[i] >= count) break;
        const p = (start + hit[i]) * 3;
        P[p] += f * d[i * 3]; P[p + 1] += f * d[i * 3 + 1]; P[p + 2] += f * d[i * 3 + 2];
      } else for (let i = 0, p = start * 3; i < count * 3; i++, p++) P[p] += f * d[i];
    }
  }
  normals(P, triangles, o.weld, normal, changed);
}

export function neutralFace(o: Outfit, P: Float32Array): Float32Array {
  const v = o.face.vertices, out = new Float32Array(v.length * 3);
  for (let i = 0; i < v.length; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = P[v[i] * 3 + k];
  return out;
}
