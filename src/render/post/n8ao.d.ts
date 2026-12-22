/** The parts of the N8AO pass that the picture uses (the package has no types). */
declare module 'n8ao' {
  import type * as THREE from 'three';
  export class N8AOPass {
    constructor(scene: THREE.Scene, camera: THREE.Camera, width?: number, height?: number);
    scene: THREE.Scene;
    camera: THREE.Camera;
    /** the picture and the depth it reads; ours, because the pass does not draw the scene itself */
    beautyRenderTarget: THREE.WebGLRenderTarget;
    autoDetectTransparency: boolean;
    renderToScreen: boolean;
    configuration: {
      aoSamples: number; aoRadius: number; denoiseSamples: number; denoiseRadius: number; distanceFalloff: number; intensity: number;
      renderMode: number; halfRes: boolean; gammaCorrection: boolean; screenSpaceRadius: boolean; transparencyAware: boolean; autoRenderBeauty: boolean;
    };
    setSize(width: number, height: number): void;
    render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget | null, readBuffer?: THREE.WebGLRenderTarget | null, deltaTime?: number, maskActive?: boolean): void;
    dispose(): void;
  }
}
