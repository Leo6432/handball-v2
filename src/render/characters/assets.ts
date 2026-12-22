/**
 * Files of public/assets/characters, written by tools/characters/pack.py: meshes with their morphs in one binary file, maps in WebP.
 * Grey planes are stored two by two in one picture and become one RGBA texture here (no loss of colour resolution, no premultiplied alpha).
 */
import { loadBinary } from '../../shared/binary';
import * as THREE from 'three';

/** [offset in bytes, number of values] */
type Section = [number, number];

interface PartHeader {
  /** vertices used by the levels 0, 1, 2: the vertices of a coarse level are the first ones */
  n: [number, number, number];
  pos: Section; uv: Section; joints: Section; weights: Section; aux: Section; kit?: Section; weld: Section; push?: Section;
  tris: [Section, Section, Section];
  /** [index of the morph, size of one step in metres, int8 residuals, vertices or null when the morph moves all of them] */
  morphs: [number, number, Section, Section | null][];
  /** skin only: [region, triangles] of each level, in the order of the index buffer */
  regions?: [number, number][][];
}

export interface BoundHeader {
  n: number;
  pos: Section; uv: Section; normal: Section; joints: Section; weights: Section; aux: Section;
  /** three vertices of the skin that carry each vertex, and their weights */
  bind: Section; bindW: Section;
  /** [first index, number of indices] of each level inside `tris` */
  tris: Section;
  lods: [number, number][];
  info?: Record<string, number>;
}

export interface OutfitHeader {
  parts: string[];
  scale: number;
  anchors: Record<string, [number, number]>;
  shoe: [number, number, number];
}

interface Header {
  version: number;
  height: number;
  quant: number;
  kitQuant: number;
  bones: string[];
  morphs: string[];
  bodyMorphs: number;
  faceMorphs: number;
  expressions: string[];
  typical: Record<string, number>;
  jointMorphs: number[];
  rest: Section;
  jointDeltas: Section;
  volume: { base: number; lin: number[]; quad: [number, number, number][] };
  /** meanLight, meanDark: mean colour of the bare skin of both textures, linear */
  skin: { headBox: [number, number, number, number]; meanLight: number[]; meanDark: number[] };
  browWindow: [number, number, number, number];
  outfits: Record<'S' | 'L', OutfitHeader>;
  parts: Record<string, PartHeader>;
  /** meshes that follow the skin: hair, brows, lashes, pads */
  bound?: Record<string, BoundHeader>;
  hairAtlas?: Record<string, [number, number, number, number]>;
}

export interface Morph { index: number; step: number; data: Int8Array; hit: Uint16Array | null; }

export interface Part {
  name: string;
  n: [number, number, number];
  pos: Int16Array; uv: Uint16Array; joints: Uint8Array; weights: Uint8Array; aux: Uint8Array; kit: Int16Array | null; weld: Uint16Array; push: Uint8Array | null;
  tris: [Uint16Array, Uint16Array, Uint16Array];
  morphs: Morph[];
  regions: [number, number][][];
}

export interface BoundPart {
  name: string;
  n: number;
  pos: Int16Array; uv: Uint16Array; normal: Int8Array; joints: Uint8Array; weights: Uint8Array; aux: Uint8Array; bind: Uint16Array; bindW: Uint8Array;
  tris: Uint16Array;
  lods: [number, number][];
  info: Record<string, number>;
}

export interface CharacterTextures {
  light: THREE.Texture; dark: THREE.Texture;
  /** hairline, beard line, flush, lips */
  masks: THREE.Texture;
  /** normal x, y, cavity, spare */
  relief: THREE.Texture;
  brows: THREE.Texture;
  /** garments: normal x, y, occlusion; shoes: detail, accent, sole, lining */
  clothS: THREE.Texture; clothL: THREE.Texture;
  /** strands: luminance, alpha, depth */
  hair: THREE.Texture | null;
}

export interface CharacterAssets {
  header: Header;
  parts: Record<string, Part>;
  bound: Record<string, BoundPart>;
  /** 52 x 6 (joint, end) of the reference athlete */
  rest: Float32Array;
  /** jointMorphs.length x 52 x 6 */
  jointDeltas: Float32Array;
  textures: CharacterTextures;
}

const url = (name: string) => new URL(`assets/characters/${name}`, document.baseURI).href;

async function get(name: string): Promise<Response> {
  const r = await fetch(url(name));
  if (!r.ok) throw new Error(`characters: ${name} (${r.status})`);
  return r;
}

async function picture(name: string, scale: number): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const bitmap = await createImageBitmap(await (await get(`${name}.webp`)).blob(), { colorSpaceConversion: 'none' });
  const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { data: g.getImageData(0, 0, width, height).data, width, height };
}

function finish(t: THREE.DataTexture, srgb: boolean, anisotropy: number): THREE.DataTexture {
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

async function colour(name: string, scale: number): Promise<THREE.Texture> {
  const p = await picture(name, scale);
  return finish(new THREE.DataTexture(new Uint8Array(p.data.buffer), p.width, p.height, THREE.RGBAFormat), true, 4);
}

/** four grey planes, two by two -> RGBA */
async function planes(name: string, scale: number, anisotropy = 4): Promise<THREE.Texture> {
  const p = await picture(name, scale);
  const w = p.width >> 1, h = p.height >> 1, s = p.data, out = new Uint8Array(w * h * 4), row = p.width * 4;
  for (let y = 0; y < h; y++) {
    let o = y * w * 4, a = y * row, b = (y + h) * row;
    const dx = w * 4;
    for (let x = 0; x < w; x++, o += 4, a += 4, b += 4) { out[o] = s[a]; out[o + 1] = s[a + dx]; out[o + 2] = s[b]; out[o + 3] = s[b + dx]; }
  }
  return finish(new THREE.DataTexture(out, w, h, THREE.RGBAFormat), false, anisotropy);
}

async function grey(name: string): Promise<THREE.Texture> {
  const p = await picture(name, 1);
  const out = new Uint8Array(p.width * p.height);
  for (let i = 0; i < out.length; i++) out[i] = p.data[i * 4];
  const t = finish(new THREE.DataTexture(out, p.width, p.height, THREE.RedFormat), false, 2);
  t.unpackAlignment = 1;
  return t;
}

const TYPES: Record<string, Int16ArrayConstructor | Uint16ArrayConstructor | Uint8ArrayConstructor | Int8ArrayConstructor> = {
  pos: Int16Array, uv: Uint16Array, joints: Uint8Array, weights: Uint8Array, aux: Uint8Array, kit: Int16Array, weld: Uint16Array, push: Uint8Array, normal: Int8Array, bind: Uint16Array, bindW: Uint8Array,
};

/** `scale` = 0.5 loads the maps with half the resolution (quality "low") */
export async function loadAssets(scale: number, onProgress: (ratio: number) => void): Promise<CharacterAssets> {
  let done = 0;
  const total = 10;
  const step = <T>(p: Promise<T>): Promise<T> => p.then((v) => { onProgress(++done / total); return v; });
  const file = loadBinary(new URL('assets/characters/characters.bin', document.baseURI).href);
  const hair = planes('hair', Math.min(1, scale * 1.5), 2).catch(() => null);
  const [buffer, light, dark, masks, relief, brows, clothS, clothL, strands] = await Promise.all([
    step(file), step(colour('skin_light', scale)), step(colour('skin_dark', scale)), step(planes('skin_masks', scale)), step(planes('skin_relief', scale)), step(grey('brows')),
    step(planes('cloth_s', scale)), step(planes('cloth_l', scale)), step(hair),
  ]);
  const length = new Uint32Array(buffer, 0, 1)[0];
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))) as Header;
  const base = 4 + length;
  const read = (key: string, s: Section) => new TYPES[key](buffer, base + s[0], s[1]);
  const floats = (s: Section) => new Float32Array(buffer, base + s[0], s[1]);
  const parts: Record<string, Part> = {};
  for (const [name, h] of Object.entries(header.parts)) {
    parts[name] = {
      name, n: h.n, pos: read('pos', h.pos) as Int16Array, uv: read('uv', h.uv) as Uint16Array, joints: read('joints', h.joints) as Uint8Array, weights: read('weights', h.weights) as Uint8Array,
      aux: read('aux', h.aux) as Uint8Array, kit: h.kit ? read('kit', h.kit) as Int16Array : null, weld: read('weld', h.weld) as Uint16Array, push: h.push ? read('push', h.push) as Uint8Array : null,
      tris: h.tris.map((t) => new Uint16Array(buffer, base + t[0], t[1])) as Part['tris'],
      morphs: h.morphs.map(([index, size, d, hit]) => ({ index, step: size, data: new Int8Array(buffer, base + d[0], d[1]), hit: hit ? new Uint16Array(buffer, base + hit[0], hit[1]) : null })),
      regions: h.regions ?? [],
    };
  }
  const bound: Record<string, BoundPart> = {};
  for (const [name, h] of Object.entries(header.bound ?? {})) {
    bound[name] = {
      name, n: h.n, pos: read('pos', h.pos) as Int16Array, uv: read('uv', h.uv) as Uint16Array, normal: read('normal', h.normal) as Int8Array, joints: read('joints', h.joints) as Uint8Array,
      weights: read('weights', h.weights) as Uint8Array, aux: read('aux', h.aux) as Uint8Array, bind: read('bind', h.bind) as Uint16Array, bindW: read('bindW', h.bindW) as Uint8Array,
      tris: new Uint16Array(buffer, base + h.tris[0], h.tris[1]), lods: h.lods, info: h.info ?? {},
    };
  }
  onProgress(1);
  return {
    header, parts, bound, rest: floats(header.rest), jointDeltas: floats(header.jointDeltas),
    textures: { light, dark, masks, relief, brows, clothS, clothL, hair: strands },
  };
}

export function disposeAssets(a: CharacterAssets): void {
  for (const t of Object.values(a.textures)) t?.dispose();
}
