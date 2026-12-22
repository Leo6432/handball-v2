/** One athlete on the scene: shares everything he can with the others, owns his positions, normals, bones and colours. */
import * as THREE from 'three';
import type { CharacterSpec } from '../../shared/contracts';
import { BONE, SKIN_BONES } from '../../shared/skeleton';
import type { Character, Expression, Rig } from '../types';
import { bake, express, neutralFace } from './body';
import type { Baked, Level, Outfit, Range } from './body';
import { clothMaterial, clothUniforms, setKit } from './clothmat';
import { eyeMaterial, eyeUniforms } from './eyemat';
import type { Uniforms } from './glsl';
import { appearance } from './look';
import type { Appearance } from './look';
import { freeGeometry } from './resources';
import type { Resources } from './resources';
import { skinMaterial, skinUniforms } from './skinmat';
import { farMaterial } from './farmat';
import { Hair, paintHair } from './hair';

/** 16 x 16 texels of 4 floats: 58 matrices need 232 of them */
const TEXELS = 16;

const BLINK = 5;
const EXPRESSION: Record<Exclude<Expression, 'neutral'>, number> = { effort: 0, happy: 1, angry: 2, sad: 3, shout: 4 };

/** what three.js expects from a skeleton, without a tree of bones: the matrices are written by the animator */
class BoneTexture {
  readonly bones = { length: SKIN_BONES.length };
  readonly data = new Float32Array(TEXELS * TEXELS * 4);
  readonly boneTexture = new THREE.DataTexture(this.data, TEXELS, TEXELS, THREE.RGBAFormat, THREE.FloatType);
  constructor() { this.boneTexture.needsUpdate = true; }
  update(): void { /* already done by Athlete.update() */ }
  dispose(): void { this.boneTexture.dispose(); }
}

export class Athlete implements Character {
  spec: CharacterSpec;
  readonly object = new THREE.Group();
  readonly bones: Float32Array;
  rig!: Rig;
  look!: Appearance;

  private readonly skeleton = new BoneTexture();
  private readonly sphere = new THREE.Sphere(new THREE.Vector3(), 1.4);
  private outfit!: Outfit;
  private baked!: Baked;
  private neutral!: Float32Array;
  private position!: THREE.BufferAttribute;
  private normal!: THREE.BufferAttribute;
  private ranges!: Record<Range, [number, number]>;
  private skin!: THREE.SkinnedMesh;
  private cloth!: THREE.SkinnedMesh;
  private eyes!: THREE.SkinnedMesh;
  private far!: THREE.SkinnedMesh;
  private hair: Hair | null = null;
  private skinU!: Uniforms;
  private clothU!: Uniforms;
  private eyeU!: Uniforms;
  private level: Level = 0;
  private nameKey = '';
  /** wanted and shown amounts of effort, happy, angry, sad, shout, blink */
  private readonly wanted = new Float32Array(6);
  private readonly shown = new Float32Array(6);
  private effort = 0;
  private clock = 0;
  private nextBlink = 1;

  constructor(private readonly res: Resources, spec: CharacterSpec) {
    this.spec = spec;
    this.bones = this.skeleton.data.subarray(0, SKIN_BONES.length * 16);
    for (let i = 0; i < SKIN_BONES.length; i++) for (const k of [0, 5, 10, 15]) this.bones[i * 16 + k] = 1;
    this.object.name = `athlete ${spec.id}`;
    this.object.matrixAutoUpdate = false;
    this.build();
  }

  /* ---------------- construction ---------------- */

  private build(): void {
    const { res, spec } = this;
    this.look = appearance(res.assets, spec);
    const long = spec.role === 'keeper' || spec.role === 'coach';
    this.outfit = res.outfit(long ? 'L' : 'S');
    this.baked = bake(res.assets, this.outfit, this.look.weights, (spec.data.height || 190) / 100);
    this.rig = this.baked.rig;
    this.neutral = neutralFace(this.outfit, this.baked.position);
    this.position = new THREE.BufferAttribute(this.baked.position, 3);
    this.normal = new THREE.BufferAttribute(this.baked.normal, 4, true);
    this.position.setUsage(THREE.DynamicDrawUsage);
    this.normal.setUsage(THREE.DynamicDrawUsage);
    this.sphere.radius = this.rig.height * 0.74;

    const g = this.look.gear, worn: string[] = [];
    if (!long) for (const [on, name] of [[g.kneeL, 'kneeL'], [g.kneeR, 'kneeR'], [g.sleeveL, 'sleeveL'], [g.sleeveR, 'sleeveR'], [g.wristL, 'wristL'], [g.wristR, 'wristR']] as const) if (on) worn.push(name);
    if (this.look.headband) worn.push('headband');
    const { index, ranges } = this.outfit.index(worn);
    this.ranges = ranges;

    this.skinU = skinUniforms(res.skin, this.look);
    paintHair(this.skinU, this.look, res.finest);
    this.clothU = clothUniforms(res.cloth, this.outfit.kind);
    this.eyeU = eyeUniforms(this.look);
    this.dress();

    const mesh = (material: THREE.Material, name: string) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', this.position);
      geo.setAttribute('normal', this.normal);
      geo.setAttribute('uv', this.outfit.uv);
      geo.setAttribute('skinIndex', this.outfit.joints);
      geo.setAttribute('skinWeight', this.outfit.weights);
      geo.setAttribute('aux', this.outfit.aux);
      geo.setAttribute('kit', this.outfit.kit);
      geo.setIndex(index);
      return this.add(geo, material, name);
    };
    this.skin = mesh(skinMaterial(this.skinU), 'skin');
    this.cloth = mesh(clothMaterial(this.clothU), 'cloth');
    this.eyes = mesh(eyeMaterial(this.eyeU), 'eyes');
    this.far = mesh(farMaterial({ ...this.skinU, ...this.clothU, ...this.eyeU }), 'far');
    for (const m of [this.cloth, this.far]) this.castsForAll(m);
    this.hair = Hair.create(res, this.look, this.baked, this.outfit, (geo, material, name) => this.add(geo, material, name));
    this.setLod(this.level);
    this.setEffort(this.effort);
  }

  private add(geo: THREE.BufferGeometry, material: THREE.Material, name: string): THREE.SkinnedMesh {
    const m = new THREE.SkinnedMesh(geo, material);
    m.name = name;
    m.matrixAutoUpdate = false;
    m.skeleton = this.skeleton as unknown as THREE.Skeleton;
    m.boundingSphere = this.sphere;
    geo.boundingSphere = this.sphere;
    m.receiveShadow = true;
    this.object.add(m);
    return m;
  }

  /** a single mesh throws the shadow of the whole athlete: its draw range is widened during the shadow pass */
  private castsForAll(m: THREE.SkinnedMesh): void {
    m.castShadow = true;
    const keep = { start: 0, count: 0 };
    m.onBeforeShadow = (_r, _o, _c, _s, geometry) => {
      keep.start = geometry.drawRange.start; keep.count = geometry.drawRange.count;
      const l = Math.max(this.level, this.res.finest) as Level;
      const [start, count] = l === 2 ? this.ranges.all : [this.ranges[`skin${l}`][0], this.ranges[`eyes${l}`][0] + this.ranges[`eyes${l}`][1] - this.ranges[`skin${l}`][0]];
      geometry.setDrawRange(start, count);
    };
    m.onAfterShadow = (_r, _o, _c, _s, geometry) => geometry.setDrawRange(keep.start, keep.count);
  }

  private dress(): void {
    const { res, spec } = this;
    const name = spec.role === 'player' || spec.role === 'keeper' ? spec.data.label : '', mono = spec.role === 'referee' ? '' : spec.monogram ?? '';
    const key = name || mono ? `${name}|${mono}` : '';
    if (key !== this.nameKey) { if (this.nameKey) res.releaseName(this.nameKey); this.nameKey = key; if (key) res.takeName(key, name, mono); }
    setKit(this.clothU, res.cloth, spec, this.look, key ? res.name(key) : null);
  }

  /* ---------------- interface ---------------- */

  update(): void {
    const b = this.bones, r = this.rig.rest, c = this.sphere.center, o = BONE.pelvis * 16, x = r[BONE.pelvis * 3], y = r[BONE.pelvis * 3 + 1], z = r[BONE.pelvis * 3 + 2];
    c.set(b[o] * x + b[o + 4] * y + b[o + 8] * z + b[o + 12], b[o + 1] * x + b[o + 5] * y + b[o + 9] * z + b[o + 13], b[o + 2] * x + b[o + 6] * y + b[o + 10] * z + b[o + 14]);
    if (!this.object.visible) return;
    this.skeleton.boneTexture.needsUpdate = true;
    if (this.level < 2) this.animateFace(performance.now() / 1000);
  }

  setLod(level: Level): void {
    this.level = level;
    const l = Math.max(level, this.res.finest) as Level, near = l < 2;
    this.skin.visible = this.cloth.visible = this.eyes.visible = near;
    this.far.visible = !near;
    if (near) {
      const k = l as 0 | 1;
      this.skin.geometry.setDrawRange(...this.ranges[`skin${k}`]);
      this.cloth.geometry.setDrawRange(...this.ranges[`cloth${k}`]);
      this.eyes.geometry.setDrawRange(...this.ranges[`eyes${k}`]);
    } else this.far.geometry.setDrawRange(...this.ranges.all);
    this.skinU.uCloseUp.value = l === 0 ? 1 : 0;
    this.clothU.uClothClose.value = l === 0 ? 1 : 0;
    (this.skinU.uBrow.value as THREE.Vector3).z = l === 0 && this.hair?.hasBrows ? 0.45 : 0.85;
    this.hair?.setLod(l);
  }

  setExpression(e: Expression, amount: number): void {
    for (let i = 0; i < 5; i++) this.wanted[i] = 0;
    if (e !== 'neutral') this.wanted[EXPRESSION[e]] = Math.max(0, Math.min(1, amount));
  }

  setEffort(v: number): void {
    v = Math.max(0, Math.min(1, v));
    this.effort = v;
    this.skinU.uFlush.value = 0.30 + 0.62 * v;
    this.skinU.uSweat.value = Math.min(1, Math.max(0, v - 0.12) * 1.1);
    this.clothU.uWetCloth.value = v < 0.3 ? 0 : (v - 0.3) * 1.35;
  }

  setVisible(v: boolean): void { this.object.visible = v; }

  setSpec(spec: CharacterSpec): void {
    const old = this.spec;
    this.spec = spec;
    const long = (r: CharacterSpec['role']) => r === 'keeper' || r === 'coach';
    const same = old.id === spec.id && old.look === spec.look && old.data.height === spec.data.height && old.data.weight === spec.data.weight && old.data.born === spec.data.born && long(old.role) === long(spec.role)
      && (old.role === spec.role || (old.role !== 'player' && spec.role !== 'player'));
    if (same) { this.dress(); return; }
    this.tearDown();
    this.build();
  }

  /** eyes: blinks, small jumps of the gaze; mouth and brows follow the expression with a little inertia */
  private animateFace(now: number): void {
    const dt = Math.min(0.1, Math.max(0, now - this.clock));
    this.clock = now;
    const { wanted, shown } = this, k = 1 - Math.exp(-dt * 9);
    let moved = 0;
    for (let i = 0; i < 5; i++) { const v = shown[i] + (wanted[i] - shown[i]) * k; moved = Math.max(moved, Math.abs(v - this.applied[i])); shown[i] = Math.abs(v - wanted[i]) < 0.004 ? wanted[i] : v; }
    if (this.level === 0) {
      if (now > this.nextBlink + 0.24) this.nextBlink = now + 1.6 + 4.2 * ((Math.sin(now * 12.9898 + this.look.seed) * 43758.5453) % 1 + 1) / 2;
      const t = now - this.nextBlink, lid = t < 0 ? 0 : t < 0.07 ? t / 0.07 : Math.max(0, 1 - (t - 0.07) / 0.16);
      moved = Math.max(moved, Math.abs(lid - this.applied[BLINK]) * 1.4);
      shown[BLINK] = lid;
      const g = this.eyeU.uGaze.value as THREE.Vector2, w = Math.floor(now * 0.9 + (this.look.seed % 100)), h = (n: number) => { const s = Math.sin(n * 91.17 + this.look.seed % 1000) * 4375.85; return s - Math.floor(s) - 0.5; };
      g.x += (h(w) * 0.09 - g.x) * Math.min(1, dt * 28); g.y += (h(w + 7) * 0.035 - g.y) * Math.min(1, dt * 28);
    } else shown[BLINK] = 0;
    if (moved > (this.level === 0 ? 0.02 : 0.10)) this.applyFace();
  }

  private readonly applied = new Float32Array(6);

  private applyFace(): void {
    const { outfit, baked, res } = this;
    this.applied.set(this.shown);
    express(res.assets, outfit, this.neutral, this.shown, baked.scale, baked.position, baked.normal);
    const last = outfit.slots.filter((s) => s.part.name === 'skin' || s.part.name === 'eyes' || s.part.name === 'mouth').reduce((n, s) => Math.max(n, s.start + s.count), 0);
    this.position.clearUpdateRanges(); this.normal.clearUpdateRanges();
    this.position.addUpdateRange(0, last * 3); this.normal.addUpdateRange(0, last * 4);
    this.position.needsUpdate = this.normal.needsUpdate = true;
    this.hair?.follow(baked, outfit);
  }

  /** shows an expression at once, without inertia (portraits) */
  freeze(e: Expression, amount: number): void {
    this.setExpression(e, amount);
    this.shown.set(this.wanted);
    this.shown[BLINK] = 0;
    this.applyFace();
  }

  /** triangles and draw calls of the visible meshes, for the dev page */
  stats(): { triangles: number; calls: number } {
    let triangles = 0, calls = 0;
    this.object.traverseVisible((o) => { const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh) { calls++; const n = m.geometry.drawRange.count; triangles += (Number.isFinite(n) ? n : m.geometry.index!.count) / 3; } });
    return { triangles, calls };
  }

  private tearDown(): void {
    this.hair?.dispose();
    this.hair = null;
    for (const o of [...this.object.children]) {
      const m = o as THREE.SkinnedMesh;
      this.object.remove(m);
      freeGeometry(m.geometry, ['position', 'normal']);
      (m.material as THREE.Material).dispose();
    }
  }

  dispose(): void {
    this.tearDown();
    if (this.nameKey) this.res.releaseName(this.nameKey);
    this.nameKey = '';
    this.skeleton.dispose();
    this.object.removeFromParent();
  }
}
