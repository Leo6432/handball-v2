/**
 * The public: thousands of small pictures of real people (tools/arena/render_crowd.py), one draw call. The graphics card chooses for each
 * spectator the pose and the side he shows, from the mood of his group, his own threshold and his own rhythm.
 */
import * as THREE from 'three';
import type { Quality } from '../../shared/contracts';
import { Rng } from '../../shared/rng';
import { NOISE, OUTPUT } from './glsl';
import { courtGlow } from './glow';
import type { Moods } from './mood';
import { AWAY, HOME, NEUTRAL } from './mood';
import type { HallPlan, Seat } from './plan';
import type { HallUniforms } from './shared';
import { hexRgb, luminance, mixHex } from './theme';

export interface CrowdIndex {
  size: [number, number];
  poses: string[];
  views: string[];
  people: { sex: string; age: number; height: number; scarf: number; cap: number; jersey: number }[];
  /** person, pose, view, x, y, w, h, origin x, origin y, pixels per metre */
  sprites: number[][];
}

export const POSES = ['sit', 'sit2', 'clap0', 'clap1', 'sad', 'up', 'upclap0', 'upclap1', 'cheer', 'cheer2'] as const;
/** what to show when a pose was not photographed from behind */
const INSTEAD: Record<string, string> = { sit2: 'sit', clap0: 'sit', clap1: 'sit', sad: 'sit', up: 'upclap0', upclap1: 'upclap0', cheer2: 'cheer', cheer: 'upclap0', upclap0: 'sit' };

const VERTEX = /* glsl */ `
  attribute vec4 aSeat;
  /** person, group, threshold, chance */
  attribute vec4 aSelf;
  /** colour of the shirt, light of the court; both as square roots */
  attribute vec4 aFirst;
  /** colour of the scarf or of the sleeves, place in the crowd */
  attribute vec4 aSecond;
  uniform highp sampler2D uSprites;
  /** stand, cheer, clap, sad */
  uniform vec4 uMood[3];
  uniform float uTime, uCourt, uHouse, uPresence, uOla, uFlashes, uPhones;
  uniform vec3 uWash, uHouseColor, uHaze;
  varying vec2 vUv;
  varying vec3 vLight, vFirst, vSecond, vAir;
  varying vec3 vSpark;
  varying float vHair;
  ${NOISE}

  void main() {
    float person = aSelf.x, own = aSelf.z, luck = aSelf.w;
    vec4 mood = uMood[int(aSelf.y + 0.5)];
    vec3 seat = aSeat.xyz;
    vec3 toEye = cameraPosition - seat;
    float far = length(toEye.xz);

    // the wave: everybody stands up when it passes
    float ola = 0.0;
    if (uOla >= 0.0) {
      float behind = mod(uOla - atan(seat.z, seat.x) + 12.566, 6.2832);
      ola = smoothstep(0.0, 0.10, behind) * (1.0 - smoothstep(0.30, 0.55, behind)) * step(own * 0.7 + luck * 0.3, 0.86);
    }
    float stand = max(smoothstep(0.0, 0.05, mood.x - own), ola);
    float cheer = max(smoothstep(0.0, 0.05, mood.y - fract(own * 0.72 + luck * 0.28)), ola), sad = step(fract(own + luck * 0.6), mood.w), clap = step(fract(own * 0.5 + luck * 0.5), mood.z);
    float up = step(0.02, stand);

    // own rhythm; the supporters who are close together clap together
    float beat = uTime * 2.1 + luck * 0.34 * (0.4 + own), slow = uTime * (0.07 + 0.05 * luck) + luck * 37.0;
    float hands = step(0.5, fract(beat)), change = hash12(vec2(floor(slow), luck * 91.0));
    float pose = change < 0.30 ? 1.0 : 0.0;
    if (clap > 0.5) pose = 2.0 + hands;
    if (sad > 0.5) pose = change < 0.6 ? 4.0 : 0.0;
    if (up > 0.5) { pose = 5.0; if (clap > 0.5) pose = 6.0 + hands; }
    if (cheer > 0.02) pose = up > 0.5 ? (fract(luck * 7.0 + uTime * 0.6) < 0.62 ? 8.0 : 9.0) : 2.0 + hands;

    // side that he shows: the pictures were taken from the front, turned by 48 degrees, and from behind
    float turn = (hash12(vec2(floor(slow * 0.7) + 5.0, luck * 53.0)) - 0.5) * 0.5;
    float angle = atan(toEye.z, toEye.x) - aSeat.w + turn;
    angle = mod(angle + 3.14159265, 6.2831853) - 3.14159265;
    float view = abs(angle) < 0.44 ? 0.0 : abs(angle) < 1.95 ? 1.0 : 2.0;
    float mirror = view > 1.5 ? (luck < 0.5 ? 1.0 : -1.0) : view > 0.5 ? sign(angle) : (fract(luck * 13.0) < 0.5 ? 1.0 : -1.0);

    ivec2 at = ivec2(int(pose * 3.0 + view + 0.5) * 2, int(person + 0.5));
    vec4 box = texelFetch(uSprites, at, 0), body = texelFetch(uSprites, at + ivec2(1, 0), 0);
    vUv = box.xy + vec2(position.x, 1.0 - position.y) * box.zw;
    vec2 p = vec2((position.x * body.z - body.x) * mirror, body.y - (1.0 - position.y) * body.w);

    // life of the body: weight on one foot, jumps of joy, the movement of standing up
    float size = 0.95 + 0.1 * fract(luck * 29.0);
    p *= size;
    float jump = cheer * up * step(0.35, fract(luck * 17.0)) * abs(sin(uTime * 5.4 + luck * 6.3)) * 0.16;
    float sway = sin(uTime * (1.1 + luck) + luck * 40.0) * (0.012 + 0.03 * up + 0.05 * cheer);
    p.x += sway * max(0.0, p.y - 0.4);
    p.y += jump - (1.0 - stand) * up * 0.42;
    float height = p.y;

    vec2 flat_ = normalize(toEye.xz);
    vec3 right = vec3(-flat_.y, 0.0, flat_.x) * -1.0;
    vec3 w = seat + right * p.x + vec3(0.0, p.y, 0.0);
    // neighbours are never exactly at the same distance
    w.xz += flat_ * (0.05 + 0.12 * fract(luck * 41.0));
    vec4 clip = projectionMatrix * viewMatrix * vec4(w, 1.0);
    // empty chairs, and nobody in the lens
    if (far < 2.6 || fract(own * 3.0 + luck * 5.0) > uPresence) clip = vec4(2.0, 2.0, 2.0, 1.0);
    gl_Position = clip;

    float glow = aFirst.w * aFirst.w;
    // the legs are hidden from the light by the row in front
    float open = 0.34 + 0.66 * smoothstep(0.05, 0.95, height);
    vLight = (vec3(glow * uCourt) + uHouseColor * uHouse + uWash * (0.6 + 0.4 * fract(luck * 3.0))) * open * (0.82 + 0.36 * fract(luck * 71.0));
    vFirst = aFirst.rgb * aFirst.rgb; vSecond = aSecond.rgb * aSecond.rgb;
    vHair = fract(luck * 19.0);
    float air = 1.0 - exp(-length(toEye) * 0.0065);
    vAir = vec3(uHaze * (0.25 + 0.75 * uCourt) * air);
    vLight *= 1.0 - air;

    // photographs, and lights of the telephones held up during the entrance of the teams
    float shot = step(1.0 - uFlashes, hash12(vec2(luck * 911.0 + person, floor(uTime * 9.0))));
    float torch = step(fract(luck * 61.0 + own), uPhones);
    vSpark = vec3((position.x - 0.5) * body.z / 0.10, (position.y * body.w - body.w * 0.70) / 0.10, shot * 9.0 + torch * 1.6);
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vLight, vFirst, vSecond, vAir;
  varying vec3 vSpark;
  varying float vHair;
  uniform sampler2D uAtlas, uMask;
  void main() {
    vec4 c = texture2D(uAtlas, vUv);
    // the edge stays one pixel wide at every distance
    float a = clamp((c.a - 0.42) / max(fwidth(c.a), 0.06) + 0.5, 0.0, 1.0);
    #ifndef SOFT
      if (a < 0.5) discard;
      a = 1.0;
    #else
      if (a < 0.02) discard;
    #endif
    vec3 m = texture2D(uMask, vUv).rgb;
    vec3 color = c.rgb * mix(vec3(1.0), vFirst * 1.25, m.r) * mix(vec3(1.0), vSecond * 1.25, m.g) * mix(1.0, 0.55 + 0.8 * vHair, m.b);
    color = color * vLight + vAir;
    if (vSpark.z > 0.0) color += vec3(0.9, 0.95, 1.0) * vSpark.z * exp(-dot(vSpark.xy, vSpark.xy) * 1.4);
    gl_FragColor = vec4(color, a);
    ${OUTPUT}
  }
`;

/** winter evening in a hall: dark and grey clothes, a few colours */
const WARDROBE: readonly [string, number][] = [
  ['#17181c', 16], ['#23262d', 10], ['#1d2740', 12], ['#3a3f48', 8], ['#6c727b', 7], ['#a9adb3', 6], ['#e9e7e2', 9], ['#cdbfa6', 5], ['#5a2028', 4], ['#7d1f27', 3], ['#38452f', 4], ['#4a6076', 5],
  ['#8a5a3a', 3], ['#b98e33', 2], ['#2f5f5a', 2], ['#8d6f86', 2], ['#c9a3a0', 2],
];

export interface CrowdColors { /** shirt, second colour, for each team */ home: [string, string]; away: [string, string]; /** nobody plays at home */ neutral: boolean; }

interface Person { seat: Seat; group: number; heat: number; }

/** who sits where: the supporters of the home team behind the left goal and in the left part of the far stand, a block of visitors on the right */
export function seatPublic(plan: HallPlan, attendance: number, neutralPlace: boolean, rng: Rng): Person[] {
  const people: Person[] = [], full = Math.max(0.05, Math.min(1, attendance));
  for (const seat of plan.seats) {
    const depth = seat.row / Math.max(1, seat.rows - 1);
    // the best places are sold first
    const wanted = full ** (seat.tier ? 1.5 : 0.8 + depth * 0.6) - (seat.side > 3 ? 0.03 : 0);
    if (!rng.chance(Math.min(0.985, wanted))) continue;
    const kop = seat.tier === 0 && (seat.side === 3 || seat.side === 7 || (seat.side === 0 && seat.along < -0.45)) ? 1 - depth * 0.35 : 0;
    const visitors = seat.tier === 0 && (seat.side === 4 || (seat.side === 0 && seat.along > 0.72) || (plan.style === 'club' && seat.side === 1 && seat.along < -0.2)) ? 1 : 0;
    let group = NEUTRAL, heat = 0;
    if (kop && rng.chance(0.9)) { group = HOME; heat = kop; }
    else if (visitors && rng.chance(0.88)) { group = AWAY; heat = 0.9; }
    else if (rng.chance(neutralPlace ? 0.3 : 0.34)) { group = HOME; heat = 0.2; }
    else if (rng.chance(neutralPlace ? 0.42 : 0.03)) { group = AWAY; heat = 0.2; }
    people.push({ seat, group, heat });
  }
  return people;
}

export class Crowd {
  readonly mesh: THREE.Mesh;
  readonly total: number;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly table: THREE.DataTexture;

  constructor(plan: HallPlan, index: CrowdIndex, atlas: THREE.Texture, mask: THREE.Texture, colors: CrowdColors, attendance: number, seed: number, hall: HallUniforms, house: THREE.Color) {
    const rng = new Rng(seed * 13 + 5);
    this.table = spriteTable(index);
    // only people who are completely photographed
    const known = new Set(index.sprites.filter((s) => s[1] === 0).map((s) => s[0]));
    const all = index.people.map((p, i) => ({ ...p, i })).filter((p) => known.has(p.i));
    const supporters = all.filter((p) => p.jersey || p.scarf);

    const people = seatPublic(plan, attendance, colors.neutral, rng);
    // in low quality only the first ones are drawn: the dark upper tiers lose people first, everywhere at the same time
    const rank = people.map((p) => p.seat.tier * 0.75 + (p.seat.tier ? rng.next() : p.seat.row / p.seat.rows * 0.4 + rng.next() * 0.5));
    const order = people.map((_, i) => i).sort((a, b) => rank[a] - rank[b]);
    const n = people.length;
    this.total = n;
    const seat = new Float32Array(n * 4), self = new Float32Array(n * 4), first = new Uint8Array(n * 4), second = new Uint8Array(n * 4);
    const near = new Map<string, number>();
    const total = WARDROBE.reduce((s, w) => s + w[1], 0);
    const clothes = () => { let r = rng.next() * total; for (const [c, w] of WARDROBE) { r -= w; if (r <= 0) return c; } return WARDROBE[0][0]; };
    order.forEach((from, i) => {
      const { seat: s, group, heat } = people[from], o = i * 4;
      const dress = heat > 0.5 ? rng.chance(0.86) : group === NEUTRAL ? false : rng.chance(0.55);
      // the same face never sits twice in the same corner of the stand
      let who = all[0];
      for (let k = 0; k < 6; k++) {
        who = rng.pick(dress ? supporters : all);
        const key = `${who.i},${Math.round(s.x / 2.6)},${Math.round(s.y / 0.9)},${Math.round(s.z / 2.6)}`;
        if (!near.has(key)) { near.set(key, 1); break; }
      }
      const team = group === AWAY ? colors.away : colors.home;
      let a = clothes(), b = clothes();
      if (dress) { const r = rng.next(); a = r < 0.66 ? team[0] : r < 0.8 ? team[1] : r < 0.9 ? '#f0efec' : '#1a1c22'; b = a === team[0] ? team[1] : team[0]; if (who.scarf && r >= 0.8) b = team[0]; }
      a = mixHex(a, rng.chance(0.5) ? '#ffffff' : '#000000', rng.next() * 0.12);
      seat[o] = s.x + rng.range(-0.05, 0.05); seat[o + 1] = s.y; seat[o + 2] = s.z + rng.range(-0.04, 0.04); seat[o + 3] = s.yaw;
      const r = rng.next();
      self[o] = who.i; self[o + 1] = group; self[o + 2] = heat > 0.5 ? r * r * (1.1 - 0.5 * heat) : 0.05 + 0.95 * r; self[o + 3] = rng.next();
      const nx = Math.cos(s.yaw), nz = Math.sin(s.yaw), glow = courtGlow(s.x, s.y + 1.05, s.z, nx * 0.8, 0.6, nz * 0.8);
      write(first, o, a, glow); write(second, o, b, 0);
    });
    const g = this.geometry;
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aSeat', new THREE.InstancedBufferAttribute(seat, 4)); g.setAttribute('aSelf', new THREE.InstancedBufferAttribute(self, 4));
    g.setAttribute('aFirst', new THREE.InstancedBufferAttribute(first, 4, true)); g.setAttribute('aSecond', new THREE.InstancedBufferAttribute(second, 4, true));
    g.instanceCount = n;
    this.material = new THREE.ShaderMaterial({
      name: 'public', vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.DoubleSide,
      uniforms: {
        uSprites: { value: this.table }, uAtlas: { value: atlas }, uMask: { value: mask }, uMood: { value: [0, 1, 2].map(() => new THREE.Vector4()) },
        uTime: hall.uTime, uCourt: hall.uCourt, uHouse: hall.uHouse, uWash: hall.uWash, uHaze: hall.uHaze, uHouseColor: { value: house },
        uPresence: { value: 1 }, uOla: { value: -1 }, uFlashes: { value: 0 }, uPhones: { value: 0 },
      },
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false; this.mesh.name = 'public'; this.mesh.renderOrder = 1;
  }

  setQuality(q: Quality): void {
    this.geometry.instanceCount = q === 'low' ? Math.min(this.total, 4200) : q === 'medium' ? Math.min(this.total, 9000) : this.total;
    // several samples per pixel: soft outlines without sorting
    const soft = q !== 'low';
    this.material.alphaToCoverage = soft;
    if (soft !== 'SOFT' in this.material.defines) { if (soft) this.material.defines.SOFT = 1; else delete this.material.defines.SOFT; this.material.needsUpdate = true; }
  }

  update(m: Moods): void {
    const u = this.material.uniforms;
    m.groups.forEach((g, i) => (u.uMood.value[i] as THREE.Vector4).set(g.stand, g.cheer, g.clap, g.sad));
    u.uPresence.value = m.presence; u.uOla.value = m.ola; u.uFlashes.value = m.flashes * 0.11; u.uPhones.value = m.phones;
  }

  dispose(): void {
    this.geometry.dispose(); this.table.dispose();
    this.material.uniforms.uAtlas.value.dispose(); this.material.uniforms.uMask.value.dispose(); this.material.dispose();
  }
}

/** colour as square root: more steps in the dark tones, and the shader only multiplies */
function write(to: Uint8Array, o: number, hex: string, w: number): void {
  const [r, g, b] = hexRgb(hex);
  // sRGB is close to a square root
  to[o] = r; to[o + 1] = g; to[o + 2] = b; to[o + 3] = Math.round(Math.sqrt(Math.min(1, w)) * 255);
}

/** two texels per picture: place in the atlas (0..1), then origin and size in metres */
function spriteTable(index: CrowdIndex): THREE.DataTexture {
  const width = POSES.length * 3 * 2, height = index.people.length, data = new Float32Array(width * height * 4), [w, h] = index.size;
  const found = new Map<string, number[]>();
  for (const s of index.sprites) found.set(`${s[0]},${index.poses[s[1]]},${index.views[s[2]]}`, s);
  for (let person = 0; person < height; person++) POSES.forEach((pose, i) => ['front', 'side', 'back'].forEach((view, k) => {
    let name: string | undefined = pose, s: number[] | undefined;
    for (let n = 0; name && !s && n < 4; n++) { s = found.get(`${person},${name},${view}`); name = INSTEAD[name]; }
    if (!s) return;
    const o = (person * width + (i * 3 + k) * 2) * 4, m = s[9];
    data.set([s[3] / w, s[4] / h, s[5] / w, s[6] / h, s[7] / m, s[8] / m, s[5] / m, s[6] / m], o);
  }));
  const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

/** shirt colour of the supporters: visible in the dark */
export const supporterColors = (shirt: string, second: string): [string, string] => [shirt, luminance(second) > 0.7 || luminance(second) < 0.02 ? second : mixHex(second, '#ffffff', 0.1)];
