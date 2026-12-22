/** Hair of one athlete. */
import type * as THREE from 'three';
import type { Baked, Level, Outfit } from './body';
import type { Uniforms } from './glsl';
import type { Appearance } from './look';
import type { Resources } from './resources';

export function paintHair(_u: Uniforms, _l: Appearance, _finest: 0 | 1): void {
  const s = _u.uScalp.value as THREE.Vector4, b = _u.uBeard.value as THREE.Vector4;
  s.set(_l.hair === 'bald' ? 0.12 : 0.9, _l.hairline, 0.006, 1);
  b.set({ none: 0.08, stubble: 0.42, short: 0.8, full: 0.95 }[_l.beard], 0, 0.007, 0);
}

export class Hair {
  readonly hasBrows: boolean = false;
  static create(_res: Resources, _look: Appearance, _baked: Baked, _outfit: Outfit, _add: (geo: THREE.BufferGeometry, material: THREE.Material, name: string) => THREE.SkinnedMesh): Hair | null { return null; }
  setLod(_l: Level): void { /* */ }
  follow(_b: Baked, _o: Outfit): void { /* */ }
  dispose(): void { /* */ }
}
