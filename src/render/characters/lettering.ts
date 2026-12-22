/**
 * Names and numbers of the shirts as signed distance fields: sharp from every distance, with an outline, in very small textures.
 * One texture with the ten digits for everybody, one small strip per name.
 */
import * as THREE from 'three';
import font800 from '@fontsource/barlow-condensed/files/barlow-condensed-latin-800-normal.woff2?url';
import font800ext from '@fontsource/barlow-condensed/files/barlow-condensed-latin-ext-800-normal.woff2?url';

const FAMILY = 'Barlow Condensed Shirt';
let ready: Promise<void> | null = null;

/** the shirts must not wait for ever for a font: a condensed system font replaces it */
export function loadShirtFont(): Promise<void> {
  ready ??= (async () => {
    try {
      const faces = [new FontFace(FAMILY, `url(${font800})`, { weight: '800' }), new FontFace(FAMILY, `url(${font800ext})`, { weight: '800', unicodeRange: 'U+0100-02BA, U+1E00-1E9F, U+1EF2-1EFF, U+2113, U+A720-A7FF' })];
      const loaded = await Promise.all(faces.map((f) => f.load()));
      for (const f of loaded) document.fonts.add(f);
    } catch { /* fallback below */ }
  })();
  return ready;
}
const css = (px: number) => `800 ${px}px "${FAMILY}", "Arial Narrow", "Roboto Condensed", sans-serif`;

const INF = 1e20;
/** squared distance transform of one line (Felzenszwalb & Huttenlocher) */
function line(f: Float64Array, d: Float64Array, v: Int32Array, z: Float64Array, n: number): void {
  let k = 0;
  v[0] = 0; z[0] = -INF; z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]);
    while (s <= z[k]) { k--; s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]); }
    k++; v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
}

/** grey picture (alpha of the letters) -> signed distance, 128 = edge, `spread` pixels on both sides */
function distanceField(alpha: Uint8ClampedArray, w: number, h: number, spread: number): Uint8Array {
  const n = Math.max(w, h), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const pass = (g: Float64Array) => {
    for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) f[y] = g[y * w + x]; line(f, d, v, z, h); for (let y = 0; y < h; y++) g[y * w + x] = d[y]; }
    for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) f[x] = g[y * w + x]; line(f, d, v, z, w); for (let x = 0; x < w; x++) g[y * w + x] = d[x]; }
  };
  const outer = new Float64Array(w * h), inner = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = alpha[i * 4 + 3] / 255;
    outer[i] = a === 1 ? 0 : a === 0 ? INF : Math.max(0, 0.5 - a) ** 2;
    inner[i] = a === 1 ? INF : a === 0 ? 0 : Math.max(0, a - 0.5) ** 2;
  }
  pass(outer); pass(inner);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(127.5 - (Math.sqrt(outer[i]) - Math.sqrt(inner[i])) * 127.5 / spread)));
  return out;
}

function texture(data: Uint8Array, w: number, h: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RedFormat);
  t.unpackAlignment = 1;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

function context(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c.getContext('2d', { willReadFrequently: true })!;
}

export const DIGIT = { cellW: 96, cellH: 144, height: 108, spread: 14 } as const;

export interface Digits { texture: THREE.Texture; /** width of each digit divided by its height */ width: number[]; }

/** ten cells side by side; the digit is centred in its cell and fills `height` pixels */
export function digits(): Digits {
  const { cellW, cellH, height, spread } = DIGIT;
  const g = context(cellW * 10, cellH);
  g.fillStyle = '#fff'; g.textBaseline = 'alphabetic'; g.textAlign = 'center';
  // the height of the digits of the font, not the size of the font, fills the cell
  g.font = css(100);
  const m = g.measureText('0');
  const size = 100 * height / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent);
  g.font = css(size);
  const width: number[] = [];
  for (let i = 0; i < 10; i++) {
    const t = g.measureText(String(i));
    width.push(t.width / height);
    g.fillText(String(i), cellW * (i + 0.5), (cellH + height) / 2 - 1);
  }
  const p = g.getImageData(0, 0, cellW * 10, cellH).data;
  return { texture: texture(distanceField(p, cellW * 10, cellH, spread), cellW * 10, cellH), width };
}

export const NAME = { w: 512, h: 96, spread: 9, letters: 46 } as const;

export interface NameField { texture: THREE.Texture; /** half width of the name and of the monogram, in heights of a capital */ half: number; halfMono: number; }

/** strip with the name (upper part, 62 pixels) and the monogram of the team (lower part, 34 pixels) */
export function nameField(name: string, monogram: string): NameField {
  const { w, h, spread, letters } = NAME;
  const g = context(w, h);
  g.fillStyle = '#fff'; g.textBaseline = 'alphabetic'; g.textAlign = 'center';
  g.font = css(100);
  const cap = g.measureText('H').actualBoundingBoxAscent / 100;
  let size = letters / cap;
  const text = name.toLocaleUpperCase('fr');
  g.font = css(size);
  if ('letterSpacing' in g) g.letterSpacing = `${size * 0.035}px`;
  // long names are drawn narrower, as on real shirts
  const wide = g.measureText(text).width, room = w - 2 * spread;
  const squeeze = Math.min(1, room / wide);
  g.save(); g.translate(w / 2, 58); g.scale(squeeze, 1); g.fillText(text, 0, 0); g.restore();
  let halfMono = 0;
  if (monogram) {
    size = 22 / cap; g.font = css(size);
    const t = monogram.toLocaleUpperCase('fr').slice(0, 4);
    halfMono = g.measureText(t).width / 2 / 22;
    g.fillText(t, w / 2, 90);
  }
  const p = g.getImageData(0, 0, w, h).data;
  return { texture: texture(distanceField(p, w, h, spread), w, h), half: wide * squeeze / 2 / letters, halfMono };
}
