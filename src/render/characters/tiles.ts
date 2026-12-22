/** Small repeating textures computed at start: pores, short hairs, fabric, blood vessels. No file to download. */
import * as THREE from 'three';
import { Rng } from '../../shared/rng';

const S = 256;

/** sums a small dome at random places of a repeating height map */
function dots(h: Float32Array, rng: Rng, count: number, r0: number, r1: number, depth: number, stretch = 1, angle = 0): void {
  for (let i = 0; i < count; i++) {
    const cx = rng.next() * S, cy = rng.next() * S, r = rng.range(r0, r1), k = depth * rng.range(0.5, 1), a = angle + rng.gauss() * 0.25;
    const ca = Math.cos(a), sa = Math.sin(a), m = Math.ceil(r * stretch) + 1;
    for (let y = -m; y <= m; y++) for (let x = -m; x <= m; x++) {
      const u = (x * ca + y * sa) / stretch, v = -x * sa + y * ca, d = (u * u + v * v) / (r * r);
      if (d < 1) h[(((cy + y) | 0) & (S - 1)) * S + (((cx + x) | 0) & (S - 1))] += k * (1 - d) * (1 - d);
    }
  }
}

const slope = (h: Float32Array, i: number, dx: number, dy: number) => {
  const x = i & (S - 1), y = i >> 8;
  return h[((y + dy) & (S - 1)) * S + ((x + dx) & (S - 1))] - h[((y - dy) & (S - 1)) * S + ((x - dx) & (S - 1))];
};
const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

function make(data: Uint8Array): THREE.DataTexture {
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** r, g: slope of the pores and fine wrinkles; b: roots of very short hairs; a: drops of sweat (height) */
export function skinTile(): THREE.DataTexture {
  const rng = new Rng(11);
  const h = new Float32Array(S * S), hairs = new Float32Array(S * S), sweat = new Float32Array(S * S);
  dots(h, rng, 1500, 1.6, 3.4, -0.5);
  dots(h, rng, 900, 5, 10, 0.32, 1.6, 0.4);
  dots(h, rng, 700, 4, 8, 0.25, 2.2, -0.7);
  dots(hairs, rng, 2600, 0.9, 1.45, 1.0, 2.6, Math.PI / 2);
  dots(sweat, rng, 170, 2.5, 6.5, 1.0);
  dots(sweat, rng, 240, 1.2, 2.4, 0.7);
  const d = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    d[i * 4] = byte(0.5 - slope(h, i, 1, 0) * 0.55); d[i * 4 + 1] = byte(0.5 - slope(h, i, 0, 1) * 0.55);
    d[i * 4 + 2] = byte(Math.min(1, hairs[i])); d[i * 4 + 3] = byte(Math.min(1, sweat[i]));
  }
  return make(d);
}

/** r, g: slope of a knitted sport fabric (small open cells); b: shade of the cells; a: soft irregularities */
export function clothTile(): THREE.DataTexture {
  const h = new Float32Array(S * S), noise = new Float32Array(S * S), n = 16;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    // hexagonal rows of small holes between twisted threads
    const cy = y / S * n * 2, row = Math.floor(cy), cx = x / S * n + (row & 1) * 0.5;
    const u = cx - Math.floor(cx) - 0.5, v = cy - row - 0.5, hole = Math.exp(-(u * u * 14 + v * v * 9));
    h[y * S + x] = 1 - hole * 0.9 + 0.12 * Math.sin((x + y) / S * n * 4 * Math.PI);
  }
  dots(noise, new Rng(5), 260, 14, 34, 0.5);
  dots(noise, new Rng(6), 260, 10, 24, -0.4);
  const d = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    d[i * 4] = byte(0.5 - slope(h, i, 1, 0) * 0.8); d[i * 4 + 1] = byte(0.5 - slope(h, i, 0, 1) * 0.8);
    d[i * 4 + 2] = byte(0.35 + h[i] * 0.6); d[i * 4 + 3] = byte(0.5 + noise[i] * 0.32);
  }
  return make(d);
}
