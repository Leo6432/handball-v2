/**
 * Picture of the hall for the reflections and for the light that comes from everywhere: the hall itself is photographed from the middle
 * of the court, in the full light of the match, and blurred for each roughness (PMREM).
 */
import * as THREE from 'three';

/** the projectors are photographed darker than they are: their light already comes from the two directional lights */
export const CAPTURE_LAMPS = 0.42;

export class HallEnvironment {
  private target: THREE.WebGLRenderTarget | null = null;

  /** cube with one blur per level; null before the first picture */
  get texture(): THREE.Texture | null { return this.target?.texture ?? null; }
  /** level of the most blurred picture: light received by a matte surface */
  get lastLod(): number { return this.target ? Math.log2(this.target.width) - 3 : 5; }

  capture(renderer: THREE.WebGLRenderer, scene: THREE.Scene, size = 256): void {
    const generator = new THREE.PMREMGenerator(renderer);
    const old = this.target, { toneMapping } = renderer, auto = renderer.shadowMap.autoUpdate;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.autoUpdate = false;
    this.target = generator.fromScene(scene, 0, 0.1, 160, { size, position: new THREE.Vector3(0, 1.5, 0) });
    renderer.toneMapping = toneMapping;
    renderer.shadowMap.autoUpdate = auto;
    generator.dispose();
    old?.dispose();
  }

  dispose(): void { this.target?.dispose(); this.target = null; }
}
