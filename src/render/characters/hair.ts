/**
 * Hair of one athlete: thin layers above the scalp, cut by a noise that follows the direction of the comb. The scalp itself is painted by the
 * skin shader (roots, shaved sides). One mesh, one draw call; the far levels use fewer layers.
 */
import * as THREE from 'three';
import type { Part } from './assets';
import type { Baked, Level, Outfit } from './body';
import { patch, type Uniforms } from './glsl';
import type { Appearance } from './look';
import type { Resources } from './resources';
import { hairColor } from './skinmat';

/** lengths in metres on the top, in front, on the sides and behind; comb on the top: to the side, to the front; curls 0..1; size of the locks */
interface Cut { top: number; front: number; side: number; back: number; comb: [number, number]; curl: number; lock: number; bun?: boolean; }
const cut = (top: number, front: number, side: number, back: number, comb: [number, number], curl = 0, lock = 0.006, bun = false): Cut => ({ top, front, side, back, comb, curl, lock, bun });
const CUTS: Record<string, Cut> = {
  buzz: cut(0.005, 0.005, 0.004, 0.004, [0, 0.4], 0.3, 0.003),
  crop: cut(0.018, 0.015, 0.008, 0.009, [0.2, 1]),
  side: cut(0.024, 0.026, 0.009, 0.010, [1, 0.1]),
  quiff: cut(0.026, 0.036, 0.007, 0.009, [0.25, -1]),
  messy: cut(0.028, 0.026, 0.014, 0.016, [0.6, 0.6], 0.35, 0.010),
  fade: cut(0.020, 0.020, 0.003, 0.004, [0.3, 0.8]),
  swept: cut(0.036, 0.034, 0.020, 0.030, [0.2, -1]),
  curtain: cut(0.038, 0.030, 0.026, 0.032, [0.8, 0.5]),
  long: cut(0.036, 0.028, 0.026, 0.042, [0.3, -1], 0.1, 0.008),
  bun: cut(0.013, 0.012, 0.010, 0.012, [0, -1], 0, 0.004, true),
  curly: cut(0.040, 0.038, 0.024, 0.030, [0.3, 0.3], 0.9, 0.011),
  curlyfade: cut(0.042, 0.040, 0.005, 0.007, [0.3, 0.3], 0.9, 0.011),
  afro: cut(0.070, 0.058, 0.052, 0.058, [0, 0], 0.8, 0.007),
  dreads: cut(0.044, 0.036, 0.034, 0.046, [0.3, -0.6], 1, 0.014),
};
/** metres: the line of the mask is the one of a receding forehead */
const LOWER = 0.010;
const LAYERS = 14;
/** layers drawn at each level */
const DRAWN: readonly (readonly number[])[] = [[...Array(LAYERS).keys()], [0, 2, 4, 6, 8, 10, 12], [0, 2, 4, 7, 10]];

const styleOf = (l: Appearance): Cut | null => (l.hair === 'bald' ? null : CUTS[l.hairMesh] ?? CUTS.buzz);
/** the head comes first among the regions of the skin; outside of it the mask of the hairline is neutral */
const headOnly = (p: Part, level: 0 | 1): number => p.regions[level][0][1] * 3;
const smooth = THREE.MathUtils.smoothstep;

export function paintHair(u: Uniforms, l: Appearance, _finest: 0 | 1): void {
  const s = u.uScalp.value as THREE.Vector4, b = u.uBeard.value as THREE.Vector4;
  s.set(l.hair === 'bald' ? 0.12 : l.hairMesh === 'fade' || l.hairMesh === 'curlyfade' ? 0.8 : 0.92, l.hairline - LOWER, 0.006, 1);
  b.set({ none: 0.08, stubble: 0.42, short: 0.8, full: 0.95 }[l.beard], 0, 0.007, 0);
}

export class Hair {
  readonly hasBrows: boolean = false;
  private constructor(private readonly mesh: THREE.SkinnedMesh, private readonly ranges: [number, number][]) {}

  static create(res: Resources, look: Appearance, baked: Baked, outfit: Outfit, add: (geo: THREE.BufferGeometry, material: THREE.Material, name: string) => THREE.SkinnedMesh): Hair | null {
    const style = styleOf(look), slot = outfit.slots.find((s) => s.part.name === 'skin');
    const mask = res.assets.textures.masks.image as { data: Uint8Array; width: number; height: number };
    if (!style || !slot) return null;
    const { part, start } = slot, { position: P, normal: N, scale } = baked;
    const lineAt = (i: number) => {
      const x = Math.min(mask.width - 1, Math.floor(part.uv[i * 2] / 65535 * mask.width)), y = Math.min(mask.height - 1, Math.floor(part.uv[i * 2 + 1] / 65535 * mask.height));
      return (mask.data[(y * mask.width + x) * 4] / 255 - 0.5) * 0.08 - look.hairline + LOWER;
    };

    // ---- the triangles of the scalp
    const line = new Map<number, number>(), at = new Map<number, number>(), roots: number[] = [], faces: number[] = [], tris = part.tris[outfit.finest].subarray(0, headOnly(part, outfit.finest));
    // on the seams of the texture the mask fades into the neutral value of the background: the line comes from the neighbours
    const weld = part.weld, seam = new Set<number>(), best = new Map<number, number>();
    for (let i = 0; i < part.n[outfit.finest]; i++) if (weld[i] !== i) { seam.add(weld[i]); }
    const onSeam = (i: number) => seam.has(weld[i]);
    for (let t = 0; t < tris.length; t += 3) for (let k = 0; k < 3; k++) {
      const v = tris[t + k];
      if (onSeam(v)) for (let j = 1; j < 3; j++) { const o = tris[t + (k + j) % 3]; if (!onSeam(o)) best.set(weld[v], Math.max(best.get(weld[v]) ?? -1, lineAt(o))); }
    }
    const lineOf = (i: number) => { let v = line.get(i); if (v === undefined) line.set(i, v = onSeam(i) ? Math.max(lineAt(i), best.get(weld[i]) ?? -1) : lineAt(i)); return v; };
    for (let t = 0; t < tris.length; t += 3) {
      if (Math.max(lineOf(tris[t]), lineOf(tris[t + 1]), lineOf(tris[t + 2])) < 0) continue;
      for (let k = 0; k < 3; k++) { const v = tris[t + k]; let n = at.get(v); if (n === undefined) { at.set(v, n = roots.length); roots.push(v); } faces.push(n); }
    }
    if (!faces.length) return null;
    const box = new THREE.Box3(), q = new THREE.Vector3(), centre = new THREE.Vector3();
    for (const v of roots) box.expandByPoint(q.fromArray(P, (start + v) * 3));
    box.getCenter(centre);

    // ---- the headband presses the hair down
    const band: number[] = [];
    if (look.headband) { let g0 = outfit.gearStart; for (const g of outfit.gear) { if (g.name === 'headband') for (let i = 0; i < g.n; i++) band.push(P[(g0 + i) * 3], P[(g0 + i) * 3 + 1], P[(g0 + i) * 3 + 2]); g0 += g.n; } }

    const n = roots.length, total = n * LAYERS;
    const position = new Float32Array(total * 3), normal = new Float32Array(total * 3), comb = new Float32Array(total * 3), root = new Float32Array(total * 3), strand = new Float32Array(total * 2), joints = new Uint8Array(total * 4), weights = new Uint8Array(total * 4);
    const nn = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3(), flip = look.seed % 2 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const v = roots[i], s = start + v;
      p.fromArray(P, s * 3); nn.set(N[s * 4], N[s * 4 + 1], N[s * 4 + 2]).normalize();
      const l = lineOf(v), up = smooth(nn.y, 0.05, 0.7), front = smooth(nn.z, -0.1, 0.55), behind = smooth(-nn.z, 0.1, 0.8);
      let long = THREE.MathUtils.lerp(THREE.MathUtils.lerp(style.side, style.back, behind), THREE.MathUtils.lerp(style.top, style.front, front), up);
      if (style.bun) { const d2 = (nn.x / 0.34) ** 2 + ((nn.y - 0.62) / 0.34) ** 2 + ((nn.z + 0.78) / 0.34) ** 2; long += 0.052 * Math.exp(-d2 * 1.6); }
      long *= smooth(l, -0.002, 0.018 + long * 0.35);
      for (let k = 0; k < band.length; k += 3) if ((band[k] - p.x) ** 2 + (band[k + 1] - p.y) ** 2 + (band[k + 2] - p.z) ** 2 < 0.00020) { long = Math.min(long, 0.001); break; }
      long *= scale;
      // the top follows the comb, the sides fall
      c.set(style.comb[0] * flip * up, -0.9 * (1 - up), style.comb[1] * up - 0.35 * (1 - up));
      c.addScaledVector(nn, -c.dot(nn));
      if (c.lengthSq() > 1e-6) c.normalize().multiplyScalar(Math.min(1, 0.35 + up));
      const lean = style.curl > 0.6 ? 0.15 : 0.75;
      for (let k = 0; k < LAYERS; k++) {
        const o = k * n + i, t = k / (LAYERS - 1), h = long * t + 0.0006, bend = long * lean * t * t;
        position[o * 3] = p.x + nn.x * h + c.x * bend; position[o * 3 + 1] = p.y + nn.y * h + c.y * bend; position[o * 3 + 2] = p.z + nn.z * h + c.z * bend;
        nn.toArray(normal, o * 3); c.toArray(comb, o * 3); q.subVectors(p, centre).toArray(root, o * 3);
        strand[o * 2] = t; strand[o * 2 + 1] = l;
        for (let j = 0; j < 4; j++) { joints[o * 4 + j] = part.joints[v * 4 + j]; weights[o * 4 + j] = part.weights[v * 4 + j]; }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    geo.setAttribute('comb', new THREE.BufferAttribute(comb, 3));
    geo.setAttribute('root', new THREE.BufferAttribute(root, 3));
    geo.setAttribute('strand', new THREE.BufferAttribute(strand, 2));
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(joints, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4, true));
    const list: number[] = [], ranges: [number, number][] = [];
    // from the outside to the inside: the hidden layers are refused by the depth test
    for (const drawn of DRAWN) { const s = list.length; for (const k of [...drawn].reverse()) for (const f of faces) list.push(k * n + f); ranges.push([s, list.length - s]); }
    geo.setIndex(new THREE.BufferAttribute(total > 65535 ? Uint32Array.from(list) : Uint16Array.from(list), 1));
    return new Hair(add(geo, hairMaterial(look, style), 'hair'), ranges);
  }

  setLod(l: Level): void { this.mesh.geometry.setDrawRange(...this.ranges[l]); }
  follow(_b: Baked, _o: Outfit): void { /* the scalp does not move with the expressions */ }
  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

function hairMaterial(look: Appearance, style: Cut): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.58, metalness: 0 });
  m.name = 'hair';
  patch(m, 'athlete-hair-1', { uHairTint: { value: hairColor(look) }, uCut: { value: new THREE.Vector2(style.curl, style.lock) } }, [
    ['#include <common>', /* glsl */`#include <common>
      attribute vec3 comb; attribute vec3 root; attribute vec2 strand;
      varying vec3 vComb; varying vec3 vRoot; varying vec2 vStrand;`],
    ['#include <uv_vertex>', '#include <uv_vertex>\nvComb = comb; vRoot = root; vStrand = strand;'],
  ], [
    ['#include <common>', /* glsl */`#include <common>
      uniform vec3 uHairTint; uniform vec2 uCut;
      varying vec3 vComb; varying vec3 vRoot; varying vec2 vStrand;
      float hash3( vec3 p ) { p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) ); p += dot( p, p.yzx + 33.33 ); return fract( ( p.x + p.y ) * p.z ); }
      float cloud( vec3 p ) {
        vec3 i = floor( p ), f = p - i; f = f * f * ( 3.0 - 2.0 * f );
        return mix( mix( mix( hash3( i ), hash3( i + vec3( 1, 0, 0 ) ), f.x ), mix( hash3( i + vec3( 0, 1, 0 ) ), hash3( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
          mix( mix( hash3( i + vec3( 0, 0, 1 ) ), hash3( i + vec3( 1, 0, 1 ) ), f.x ), mix( hash3( i + vec3( 0, 1, 1 ) ), hash3( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
      }`],
    ['#include <map_fragment>', /* glsl */`
      vec3 along = vRoot + 0.4 - vComb * dot( vRoot, vComb ) * ( 1.0 - uCut.x ) * 0.86;
      float pixel = length( fwidth( vRoot ) );
      float fine = mix( cloud( along / 0.0011 ), 0.5, smoothstep( 0.0005, 0.0016, pixel ) );
      float lock = mix( cloud( along / uCut.y ), 0.5, 0.6 * smoothstep( 0.4, 1.5, pixel / uCut.y ) );
      float tall = clamp( mix( 0.55, 0.35, uCut.x ) * fine + mix( 0.75, 1.05, uCut.x ) * lock + 0.08, 0.0, 1.0 );
      if ( vStrand.y + ( fine - 0.5 ) * 0.010 < 0.0 || ( vStrand.x > 0.02 && tall < vStrand.x ) ) discard;
      diffuseColor.rgb = uHairTint * mix( 0.42, 1.12, vStrand.x / max( tall, 0.2 ) ) * ( 0.72 + 0.56 * fine );`],
    ['#include <normal_fragment_maps>', /* glsl */`
      normal = normalize( normal + ( vec3( fine, lock, cloud( along / uCut.y + 7.3 ) ) - 0.5 ) * vec3( 0.7, 0.9, 0.9 ) );`],
    ['#include <aomap_fragment>', /* glsl */`
      { float ao = mix( 0.45, 1.0, vStrand.x ); reflectedLight.indirectDiffuse *= ao; reflectedLight.indirectSpecular *= ao * ao; reflectedLight.directSpecular *= ao; }`],
  ]);
  return m;
}
