/**
 * From the public facts of a player (height, weight, age) and a stable seed to a body, a face and a hair style.
 * The face is always random: nothing is ever deduced from the name or from the nationality. When `look` is given it is respected.
 */
import type { CharacterSpec } from '../../shared/contracts';
import { clamp, clamp01 } from '../../shared/math';
import { hash, Rng } from '../../shared/rng';
import type { Look } from '../../shared/types';
import type { CharacterAssets } from './assets';
import { volume } from './body';

export type HairStyle = NonNullable<Look['hair']>;
export type HairColor = NonNullable<Look['hairColor']>;
export type Beard = NonNullable<Look['beard']>;

export interface Appearance {
  /** weights of header.morphs */
  weights: Float32Array;
  /** 1 (very light) .. 6 (very dark), with decimals */
  skin: number;
  /** small personal shift of the skin colour: redder / yellower, -1..1 */
  warmth: number;
  hair: HairStyle;
  /** mesh of the hair style, '' = only painted */
  hairMesh: string;
  hairColor: HairColor;
  /** variation of the hair colour, -1..1 */
  hairShade: number;
  beard: Beard;
  /** 0..1 personal density of the beard */
  beardDensity: number;
  brow: number;
  /** metres: hairline moved up (+) */
  hairline: number;
  iris: [number, number, number];
  headband: boolean;
  age: number;
  freckles: number;
  gear: { kneeL: boolean; kneeR: boolean; sleeveL: boolean; sleeveR: boolean; wristL: boolean; wristR: boolean; dark: boolean; tape: number };
  /** colours of the shoes: base, accent, sole (sRGB) */
  shoes: [string, string, string];
  /** phase of the blinks and other small motions */
  seed: number;
}

/** season 2026-27 */
const NOW = Date.UTC(2026, 11, 1);

export function ageOf(born: string): number {
  const t = Date.parse(born);
  return Number.isFinite(t) ? clamp((NOW - t) / 31557600000, 16, 60) : 27;
}

/** meshes available for each style; several cuts for the most common ones */
export const HAIR_MESHES: Record<HairStyle, readonly string[]> = {
  bald: [''], buzz: [''], short: ['crop', 'side', 'quiff', 'messy', 'fade'], medium: ['swept', 'curtain'], long: ['long'], bun: ['bun'], curly: ['curly', 'curlyfade'], afro: ['afro'], dreads: ['dreads'],
};

const IRIS: readonly [number, number, number][] = [
  [0.115, 0.060, 0.030], [0.170, 0.095, 0.045], [0.230, 0.150, 0.075], [0.200, 0.200, 0.110], [0.180, 0.260, 0.300], [0.200, 0.300, 0.420], [0.270, 0.320, 0.360],
];

const SHOES: readonly [string, string, string][] = [
  ['#f2f3f5', '#16181d', '#ffffff'], ['#17191e', '#f4f5f7', '#ffffff'], ['#f4f5f7', '#1f6fe0', '#f7f7f7'], ['#1b3fa8', '#f2f5ff', '#ffffff'], ['#d6f23c', '#15181c', '#ffffff'], ['#e8323c', '#ffffff', '#ffffff'],
  ['#ff6a2b', '#1b1d22', '#f5f5f5'], ['#20c4d8', '#0d2740', '#ffffff'], ['#0f1013', '#c9f03a', '#1b1c20'], ['#f0f1f3', '#e5343f', '#ffffff'], ['#f3e9d8', '#9a6b3c', '#c99a63'], ['#2a2d34', '#ff4f8b', '#f4f4f4'],
];

const BUILD_UP = ['strong', 'mass', 'fat', 'belly', 'chest+', 'armMuscle', 'legMuscle', 'neck+'] as const;

/** weights of the morphs that change the build, for a build index from -1.5 (thin) to 2.2 (very heavy) */
function build(set: (name: string, v: number) => void, t: number, muscular: number, soft: number): void {
  if (t < 0) {
    set('lean', clamp01(-t * 0.62)); set('slim', clamp01(-t * 0.42) * (1 - muscular * 0.5));
    set('strong', 0.32 * (1 + t * 0.5) * (0.6 + muscular * 0.8));
    return;
  }
  const m = 1 - soft;
  set('strong', clamp01(0.32 * (0.6 + muscular * 0.8) + t * 0.34 * m));
  set('mass', t * 0.42 * m);
  set('fat', t * 0.42 * soft);
  set('belly', clamp01(t - 0.6) * 0.5 * soft);
  set('neck+', clamp01(0.2 + t * 0.42));
  set('chest+', clamp01(t * 0.18 * m));
}

export function appearance(a: CharacterAssets, spec: CharacterSpec): Appearance {
  const look = spec.look ?? {};
  const seed = hash(`face ${spec.id}`);
  const rng = new Rng(seed);
  const names = a.header.morphs, at = new Map(names.map((n, i) => [n, i]));
  const w = new Float32Array(names.length);
  const set = (name: string, v: number) => { const i = at.get(name); if (i !== undefined) w[i] = v; };
  /** slider with two directions */
  const slide = (name: string, v: number) => { if (v >= 0) { set(`${name}+`, v); set(`${name}-`, 0); } else { set(`${name}-`, -v); set(`${name}+`, 0); } };
  const g = (sd: number, max: number) => clamp(rng.gauss() * sd, -max, max);

  const age = ageOf(spec.data.born);
  const skin = look.skin ? clamp(look.skin, 1, 6) + rng.range(-0.18, 0.18)
    : spec.role === 'player' ? 2.7 + rng.range(-0.25, 0.25) // unknown appearance of a real person: neutral avatar, never a guess (docs/DATA.md, 7)
    : [1.25, 1.9, 2.7, 3.6, 4.6, 5.6][rng.weighted([26, 30, 18, 10, 8, 8])] + rng.range(-0.3, 0.3);
  const tone = clamp01((skin - 1) / 5);

  // bone structure: three families of proportions, mixed for everybody; only loosely tied to the skin tone
  const mix = [0.12 + tone * tone * 1.1 + rng.next() * 0.3, 0.1 + rng.next() * rng.next() * 0.75 * (1 - Math.abs(tone - 0.35)), 0.95 - tone * 0.75 + rng.next() * 0.4];
  const total = mix[0] + mix[1] + mix[2];
  ['structA', 'structB', 'structC'].forEach((n, i) => set(n, clamp(mix[i] / total - 1 / 3, -0.3, 0.6)));

  // height first: the final scale stays close to 1, so heads and hands keep a natural size
  const height = clamp(spec.data.height || 190, 160, 222) / 100;
  const d = height - 1.9;
  if (d > 0) set('tall', clamp(d / 0.19, 0, 1.25) * rng.range(0.82, 1)); else set('short', clamp(-d / 0.17, 0, 1.3) * rng.range(0.82, 1));
  slide('shoulders', clamp(0.22 + g(0.22, 0.45), -0.2, 0.7));
  slide('arms', g(0.2, 0.42));
  slide('legs', g(0.22, 0.45));
  set('hands+', clamp01(0.15 + g(0.15, 0.3)));
  set('vshape', clamp01(0.3 + g(0.25, 0.5)));
  set('armMuscle', clamp01(0.18 + g(0.14, 0.3)));
  set('legMuscle', clamp01(0.12 + g(0.12, 0.25)));

  // weight: the build index that gives the published weight
  const target = clamp(spec.data.weight || height * 48, 55, 140) / 1.01;
  const muscular = rng.next(), soft = clamp(rng.next() * 0.5 + (spec.role === 'coach' || spec.role === 'referee' ? 0.25 : 0) + (age - 30) * 0.012, 0.05, 0.85);
  const tallness = w[at.get('tall')!], shortness = w[at.get('short')!];
  const litres = (t: number) => {
    for (const n of BUILD_UP) if (n !== 'armMuscle' && n !== 'legMuscle') set(n, 0);
    set('lean', 0); set('slim', 0);
    build(set, t, muscular, soft);
    const reached = 1.9 + tallness * 0.19 - shortness * 0.17;
    return volume(a, w) * (height / reached) ** 3;
  };
  let lo = -1.6, hi = 2.4;
  for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (litres(m) < target) lo = m; else hi = m; }
  const heavy = (lo + hi) / 2;
  litres(heavy);

  // ---- face
  const face: Record<string, number> = {};
  const all = [...new Set(names.slice(a.header.bodyMorphs, a.header.bodyMorphs + a.header.faceMorphs).map((n) => n.slice(0, -1)))];
  const SPREAD: Record<string, number> = {
    headWidth: 0.34, headDepth: 0.3, headHeight: 0.3, headAngle: 0.25, headBack: 0.35, oval: 0, round: 0, rect: 0, square: 0, triangle: 0, invTriangle: 0, diamond: 0, headFat: 0,
    foreheadHeight: 0.4, foreheadSlope: 0.35, foreheadBump: 0.35, temple: 0.35, browHeight: 0.35, browDepth: 0.45, browAngle: 0.35, eyeSize: 0.24, eyeSpace: 0.32, eyeHeight: 0.2, eyeOpen: 0.3,
    eyeInner: 0.35, eyeOuter: 0.4, eyeFold: 0.45, eyeDepth: 0.4, eyeBag: 0.35, noseLength: 0.36, noseWidth: 0.34, noseDepth: 0.36, noseBridge: 0.45, noseMiddle: 0.42, noseHump: 0.42, noseCurve: 0.34,
    noseGreek: 0.3, noseTip: 0.36, noseTipWidth: 0.4, nostrils: 0.36, noseVolume: 0.32, noseBase: 0.32, mouthWidth: 0.34, mouthHeight: 0.26, mouthDepth: 0.3, lipUpper: 0.36, lipLower: 0.36,
    lipUpperVolume: 0.4, lipLowerVolume: 0.4, mouthCorners: 0.3, cupid: 0.35, laughLines: 0.35, chinWidth: 0.42, chinHeight: 0.4, chinForward: 0.38, chinJaw: 0.45, chinDrop: 0.3, chinCleft: 0,
    prognathism: 0.18, cheekBones: 0.42, cheekVolume: 0.38, cheekInner: 0.35, earSize: 0.35, earWing: 0.4, earLobe: 0.4, neckFat: 0.2,
  };
  for (const n of all) face[n] = g(SPREAD[n] ?? 0.3, 0.85);
  // one or two shapes of skull, never more
  const shapes = ['oval', 'round', 'rect', 'square', 'triangle', 'invTriangle', 'diamond'], likely = [1.2, 0.45, 1.1, 1.2, 0.6, 0.9, 0.6];
  const s1 = rng.weighted(likely); face[shapes[s1]] = rng.range(0.25, 0.7);
  const s2 = rng.weighted(likely); if (s2 !== s1) face[shapes[s2]] = rng.range(0, 0.3);
  if (rng.chance(0.12)) face.chinCleft = rng.range(0.3, 0.8);
  // athletes: firm jaw, lean cheeks; the weight shows a little
  face.chinJaw += 0.18; face.chinWidth += 0.08; face.browDepth += 0.12; face.cheekVolume -= 0.12; face.eyeOpen -= 0.1;
  face.headFat = clamp(heavy * 0.17 * (0.6 + soft) + g(0.08, 0.15) - 0.04, -0.3, 0.5);
  face.neckFat = clamp(face.neckFat + (heavy > 0.6 ? (heavy - 0.6) * 0.3 : -0.1), -0.4, 0.6);
  // never far from the middle in every direction at once: the sum of the deviations stays human
  let energy = 0;
  for (const n of all) energy += face[n] ** 2;
  const calm = Math.min(1, Math.sqrt(8.2 / Math.max(energy, 1e-6)));
  for (const n of all) slide(n, face[n] * calm);
  set('old', clamp((age - 27) / 26, 0, 1) * rng.range(0.7, 1));

  // ---- hair
  const pickHair = (): HairStyle => {
    const curlyChance = 0.05 + tone * 0.2, late = clamp01((age - 29) / 14);
    const styles: HairStyle[] = ['bald', 'buzz', 'short', 'medium', 'long', 'bun', 'curly', 'afro', 'dreads'];
    const p = [0.035 + late * 0.12 + tone * 0.03, 0.15 + tone * 0.2, 0.62 - tone * 0.22, 0.09 * (1 - tone * 0.8), 0.018 * (1 - tone), 0.04 * (1 - tone * 0.7), curlyChance, tone > 0.6 ? 0.07 : 0, tone > 0.6 ? 0.07 : 0.004];
    if (spec.role === 'referee' || spec.role === 'coach') { p[4] = p[5] = p[7] = p[8] = 0; }
    return styles[rng.weighted(p)];
  };
  const natural = pickHair();
  const hair = look.hair ?? natural;
  const meshes = HAIR_MESHES[hair];
  const hairMesh = meshes[rng.int(meshes.length)];
  const colours: HairColor[] = ['black', 'darkbrown', 'brown', 'lightbrown', 'blond', 'red', 'grey'];
  const dark = clamp01((tone - 0.25) * 2.4);
  const grey = clamp01((age - 36) / 16);
  const naturalColour = colours[rng.weighted([0.16 + dark * 3, 0.42 + dark * 0.8, 0.5 * (1 - dark), 0.28 * (1 - dark), 0.3 * (1 - dark), 0.07 * (1 - dark), grey * 1.1])];
  const hairColor = look.hairColor ?? naturalColour;
  const beards: Beard[] = ['none', 'stubble', 'short', 'full'];
  const naturalBeard = beards[rng.weighted([0.3, 0.38, 0.22, age > 23 ? 0.12 : 0.02])];
  const beard = look.beard ?? naturalBeard;
  const headband = look.headband ?? (spec.role === 'player' && (hair === 'long' || hair === 'medium' || hair === 'curly') ? rng.chance(0.35) : false);

  // eyes: light ones only with light skins and hair
  const lightEyes = clamp01(1 - tone * 2.6) * (hairColor === 'black' ? 0.35 : hairColor === 'darkbrown' ? 0.75 : 1);
  const iris = IRIS[rng.weighted([0.5 + tone * 4, 0.6 + tone, 0.4, 0.35 * lightEyes, 0.45 * lightEyes, 0.6 * lightEyes, 0.4 * lightEyes])];

  // ---- accessories, on the court only
  const r2 = new Rng(seed ^ 0x5bd1e995);
  const court = spec.role === 'player';
  const pads = court && r2.chance(0.3), both = r2.chance(0.45), leftFirst = r2.chance(0.5);
  const sleeve = court && r2.chance(0.24), throwing = spec.data.hand === 'L';
  const gear = {
    kneeL: pads && (both || leftFirst), kneeR: pads && (both || !leftFirst), sleeveL: sleeve && throwing, sleeveR: sleeve && !throwing,
    wristL: court && !sleeve && r2.chance(0.16), wristR: court && !sleeve && r2.chance(0.12), dark: r2.chance(0.72), tape: 0,
  };
  // athletic tape around one to three fingers of the throwing hand, sometimes of the other one
  if (court && r2.chance(0.42)) {
    const n = 1 + r2.int(3);
    for (let i = 0; i < n; i++) gear.tape |= 1 << (1 + r2.int(4)) + (r2.chance(0.75) === throwing ? 5 : 0);
  }
  return {
    weights: w, skin, warmth: g(0.4, 1), hair, hairMesh, hairColor, hairShade: g(0.4, 1), beard, beardDensity: rng.range(0.55, 1), brow: rng.int(7), hairline: clamp01((age - 25) / 20) * 0.012 * rng.next() + rng.range(-0.004, 0.005),
    iris, headband, age, freckles: tone < 0.25 && (hairColor === 'red' || rng.chance(0.08)) ? rng.range(0.4, 1) : 0, gear, shoes: SHOES[r2.int(SHOES.length)], seed,
  };
}
