/** Textures drawn or computed at the start of a match: lettering of the floor, wear, grain of the vinyl. */
import * as THREE from 'three';
import saira from '@fontsource-variable/saira/files/saira-latin-wght-normal.woff2?url';
import sofia from '@fontsource-variable/sofia-sans-extra-condensed/files/sofia-sans-extra-condensed-latin-wght-normal.woff2?url';
import { arcPoint } from '../../shared/court';
import { Rng } from '../../shared/rng';
import type { Theme } from './theme';

/** wide letters of the boards and of the floor; narrow letters of the scoreboard */
export const WIDE = "'SM Saira', 'Archivo Variable', sans-serif";
export const NARROW = "'SM Sofia', 'Archivo Variable', 'Arial Narrow', sans-serif";

let fonts: Promise<void> | null = null;
/** the two fonts of the hall; a missing font never stops the match */
export function loadFonts(): Promise<void> {
  fonts ??= Promise.all(([['SM Saira', saira], ['SM Sofia', sofia]] as const).map(async ([name, url]) => {
    try { const f = new FontFace(name, `url(${url})`, { weight: '100 900' }); await f.load(); document.fonts.add(f); } catch (e) { console.warn('font of the hall', name, e); }
  })).then(() => undefined);
  return fonts;
}

export function canvas2d(width: number, height: number, readback = false): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  return c.getContext('2d', { willReadFrequently: readback })!;
}

/** draws a line of text centred in a box, as large as the box allows; returns the width that was used */
export function fitText(g: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, height: number, weight = 800, family = WIDE, spacing = 0): number {
  let size = height;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const spaced = g as CanvasRenderingContext2D & { letterSpacing?: string };
  const set = () => { g.font = `${weight} ${size}px ${family}`; if (spacing && 'letterSpacing' in g) spaced.letterSpacing = `${(spacing * size).toFixed(2)}px`; };
  set();
  const w = g.measureText(text).width;
  if (w > width) { size *= width / w; set(); }
  // capitals are centred on their own height, not on the line of the font
  const m = g.measureText(text);
  g.fillText(text, x + (spacing * size) / 2, y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 - 0 * size);
  if (spacing && 'letterSpacing' in g) spaced.letterSpacing = '0px';
  return Math.min(w, width);
}

/* ---------------- distance field ---------------- */

const FAR = 1e10;
/** squared distance to the closest zero of a grid (Felzenszwalb and Huttenlocher), one line */
function distanceLine(grid: Float64Array, offset: number, stride: number, n: number, f: Float64Array, v: Int32Array, z: Float64Array): void {
  for (let q = 0; q < n; q++) f[q] = grid[offset + q * stride];
  v[0] = 0; z[0] = -FAR; z[1] = FAR;
  for (let q = 1, k = 0, s = 0; q < n; q++) {
    do { const r = v[k]; s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2; } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q; z[k] = s; z[k + 1] = FAR;
  }
  for (let q = 0, k = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    grid[offset + q * stride] = f[r] + (q - r) * (q - r);
  }
}

/** signed distance in pixels to the edge of a drawing (alpha 0..255), positive inside */
export function distanceField(alpha: Uint8Array | Uint8ClampedArray, width: number, height: number): Float32Array {
  const n = width * height, outer = new Float64Array(n), inner = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = alpha[i] / 255;
    outer[i] = a === 1 ? 0 : a === 0 ? FAR : Math.max(0, 0.5 - a) ** 2;
    inner[i] = a === 1 ? FAR : a === 0 ? 0 : Math.max(0, a - 0.5) ** 2;
  }
  const m = Math.max(width, height), f = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
  for (const grid of [outer, inner]) {
    for (let x = 0; x < width; x++) distanceLine(grid, x, width, height, f, v, z);
    for (let y = 0; y < height; y++) distanceLine(grid, y * width, 1, width, f, v, z);
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.sqrt(inner[i]) - Math.sqrt(outer[i]);
  return out;
}

/* ---------------- floor ---------------- */

/** part of the floor covered by the lettering and by the wear map: half sizes in metres */
export const PAINT = { halfX: 23.2, halfZ: 12.6 } as const;
/** distance in pixels coded by the range of one byte on each side of the edge */
export const FIELD_RANGE = 6;

interface Word { text: string; /** centre, length and height in metres */ x: number; z: number; width: number; height: number; /** 0 = readable from the television camera, quarter turns */ turn: number; group: 0 | 1; weight?: number; }

function words(t: Theme): Word[] {
  const list: Word[] = [
    // zone in front of the far boards: the place read by the television camera
    { text: t.title, x: 0, z: -11.18, width: 15, height: 1.02, turn: 0, group: 1 },
    { text: t.place, x: -14.6, z: -11.18, width: 7.6, height: 0.82, turn: 0, group: 1, weight: 700 },
    { text: t.place, x: 14.6, z: -11.18, width: 7.6, height: 0.82, turn: 0, group: 1, weight: 700 },
    // behind the goals
    { text: t.place, x: -21.6, z: 0, width: 13, height: 1.1, turn: 1, group: 1 },
    { text: t.place, x: 21.6, z: 0, width: 13, height: 1.1, turn: -1, group: 1 },
    // inside the court, near the side lines and the centre: tone on tone
    { text: 'SEPT MÈTRES', x: -6.7, z: -8.15, width: 6.4, height: 0.86, turn: 0, group: 0 },
    { text: 'SEPT MÈTRES', x: 6.7, z: -8.15, width: 6.4, height: 0.86, turn: 0, group: 0 },
    { text: t.title, x: -6.7, z: 8.2, width: 7, height: 0.86, turn: 0, group: 0 },
    { text: t.title, x: 6.7, z: 8.2, width: 7, height: 0.86, turn: 0, group: 0 },
  ];
  return list;
}

/**
 * RGBA map of the floor: red and green = distance fields of the two groups of letters (sharp at any distance), blue = marks of shoes
 * and of resin, alpha = big soft stains that change the gloss.
 */
export function paintTexture(theme: Theme, seed: number, width = 2048): THREE.DataTexture {
  const height = Math.round(width / 2);
  const sx = width / (2 * PAINT.halfX), sz = height / (2 * PAINT.halfZ);
  const data = new Uint8Array(width * height * 4);
  for (const w of words(theme)) {
    const vertical = w.turn !== 0;
    const lw = vertical ? w.height : w.width, lh = vertical ? w.width : w.height;
    const x0 = Math.max(0, Math.floor((w.x - lw / 2 - 0.3 + PAINT.halfX) * sx)), y0 = Math.max(0, Math.floor((w.z - lh / 2 - 0.3 + PAINT.halfZ) * sz));
    const x1 = Math.min(width, Math.ceil((w.x + lw / 2 + 0.3 + PAINT.halfX) * sx)), y1 = Math.min(height, Math.ceil((w.z + lh / 2 + 0.3 + PAINT.halfZ) * sz));
    const cw = x1 - x0, ch = y1 - y0;
    const g = canvas2d(cw, ch, true);
    g.translate((w.x + PAINT.halfX) * sx - x0, (w.z + PAINT.halfZ) * sz - y0);
    g.scale(sx, sz); g.rotate((w.turn * Math.PI) / 2); g.scale(1 / 40, 1 / 40);
    g.fillStyle = '#fff';
    fitText(g, w.text, 0, 0, w.width * 40, w.height * 40 * 1.36, w.weight ?? 800, WIDE, 0.04);
    const image = g.getImageData(0, 0, cw, ch).data, alpha = new Uint8Array(cw * ch);
    for (let i = 0; i < alpha.length; i++) alpha[i] = image[i * 4 + 3];
    const field = distanceField(alpha, cw, ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const v = Math.max(0, Math.min(255, 127.5 + (field[y * cw + x] / FIELD_RANGE) * 127.5));
      const i = ((y0 + y) * width + x0 + x) * 4 + w.group;
      if (v > data[i]) data[i] = v;
    }
  }
  wear(data, width, height, sx, sz, new Rng(seed * 7 + 3));
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function wear(data: Uint8Array, width: number, height: number, sx: number, sz: number, rng: Rng): void {
  const g = canvas2d(width, height, true);
  g.fillStyle = '#000'; g.fillRect(0, 0, width, height);
  g.lineCap = 'round';
  const X = (x: number) => (x + PAINT.halfX) * sx, Z = (z: number) => (z + PAINT.halfZ) * sz;
  const mark = (x: number, z: number, length: number, angle: number, thick: number, tone: number) => {
    const bend = (rng.next() - 0.5) * length * 0.7, c = Math.cos(angle), s = Math.sin(angle);
    g.strokeStyle = `rgba(255,0,0,${tone})`; g.lineWidth = thick * sx;
    g.beginPath(); g.moveTo(X(x - (c * length) / 2), Z(z - (s * length) / 2));
    g.quadraticCurveTo(X(x - s * bend), Z(z + c * bend), X(x + (c * length) / 2), Z(z + (s * length) / 2)); g.stroke();
  };
  const p = { x: 0, z: 0 };
  for (const end of [-1, 1]) {
    // most of the game is played between the two lines in front of the goal
    for (let i = 0; i < 1500; i++) {
      const near = rng.chance(0.45), r = near ? 6.5 + Math.abs(rng.gauss()) * 0.7 : 9.2 + rng.gauss() * 1.0;
      arcPoint(end, r, Math.max(-1, Math.min(1, rng.gauss() * 0.4)), p);
      if (Math.abs(p.z) > 9.9) continue;
      mark(p.x, p.z, 0.05 + rng.next() * 0.28, rng.next() * 6.3, 0.012 + rng.next() * 0.022, 0.10 + rng.next() * 0.3);
    }
    // fingers and balls full of resin leave darker points
    for (let i = 0; i < 260; i++) { arcPoint(end, 9 + rng.gauss() * 1.4, Math.max(-1, Math.min(1, rng.gauss() * 0.36)), p); mark(p.x, p.z, 0.02 + rng.next() * 0.05, rng.next() * 6.3, 0.03 + rng.next() * 0.045, 0.25 + rng.next() * 0.4); }
    // the goalkeeper jumps always at the same place
    for (let i = 0; i < 300; i++) mark(end * (18.9 + rng.gauss() * 0.55), rng.gauss() * 0.85, 0.08 + rng.next() * 0.2, rng.next() * 6.3, 0.015 + rng.next() * 0.02, 0.15 + rng.next() * 0.25);
  }
  for (let i = 0; i < 700; i++) mark(rng.range(-19, 19), rng.range(-9.5, 9.5), 0.05 + rng.next() * 0.35, rng.next() * 6.3, 0.012 + rng.next() * 0.02, 0.06 + rng.next() * 0.2);
  // traces of the mops, along the court, and dry sweat
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 90; i++) {
    const x = rng.range(-22, 22), z = rng.range(-11, 11), l = rng.range(2, 9), w = rng.range(0.4, 1.0);
    const grad = g.createLinearGradient(0, Z(z - w), 0, Z(z + w));
    const tone = 26 + rng.int(34);
    grad.addColorStop(0, 'rgb(0,0,0)'); grad.addColorStop(0.5, `rgb(0,${tone},0)`); grad.addColorStop(1, 'rgb(0,0,0)');
    g.fillStyle = grad; g.fillRect(X(x - l / 2), Z(z - w), l * sx, 2 * w * sz);
  }
  const image = g.getImageData(0, 0, width, height).data;
  for (let i = 0; i < width * height; i++) { data[i * 4 + 2] = image[i * 4]; data[i * 4 + 3] = image[i * 4 + 1]; }
}

/**
 * Small tile: red and green = slopes of the fine grain of the vinyl, blue = soft clouds, alpha = fine speckles.
 * The clouds are periodic, so that the tile can also be stretched over many metres.
 */
export function grainTexture(size = 256): THREE.DataTexture {
  const rng = new Rng(99), n = size * size;
  const octave = (cells: number): Float32Array => {
    const lattice = Float32Array.from({ length: cells * cells }, () => rng.next()), out = new Float32Array(n);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells, fy = (y / size) * cells, ix = Math.floor(fx), iy = Math.floor(fy);
      const u = fx - ix, v = fy - iy, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
      const at = (i: number, j: number) => lattice[((iy + j) % cells) * cells + ((ix + i) % cells)];
      out[y * size + x] = (at(0, 0) * (1 - a) + at(1, 0) * a) * (1 - b) + (at(0, 1) * (1 - a) + at(1, 1) * a) * b;
    }
    return out;
  };
  const clouds = [4, 8, 16, 32].map(octave), fine = [96, 128].map(octave);
  const data = new Uint8Array(n * 4);
  const height = (x: number, y: number) => { const i = ((y + size) % size) * size + ((x + size) % size); return fine[0][i] * 0.55 + fine[1][i] * 0.45; };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    data[i * 4] = 127.5 + (height(x + 1, y) - height(x - 1, y)) * 127;
    data[i * 4 + 1] = 127.5 + (height(x, y + 1) - height(x, y - 1)) * 127;
    data[i * 4 + 2] = 255 * (clouds[0][i] * 0.45 + clouds[1][i] * 0.28 + clouds[2][i] * 0.17 + clouds[3][i] * 0.1);
    data[i * 4 + 3] = 255 * fine[1][i];
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.anisotropy = 4; tex.needsUpdate = true;
  return tex;
}
