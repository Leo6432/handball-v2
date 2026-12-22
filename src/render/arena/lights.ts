/**
 * Light of the court. The two long rows of projectors under the roof are two directional lights with shadows, fitted to the part of the
 * floor that the camera sees and moved by whole texels, so that the shadows never swim. The rest of the light comes from the picture of
 * the hall itself (environment map).
 *
 * On the floor the shadows are computed once per image in a texture that lies on the floor (FloorShade): sharp under the feet, soft for
 * the head and the arms, like under real rows of lamps.
 */
import * as THREE from 'three';
import type { Quality } from '../../shared/contracts';
import type { FrameState } from '../../shared/types';
import { NOISE, SCREEN_VERTEX } from './glsl';

/** the camera of the shadow maps and the special passes use these layers; everything else of the scene stays on layer 0 */
const EMPTY_LAYER = 27, SHADOW_FLAG = 28;

/** directions towards the lamps: above the benches (key light of the television camera), above the far stand */
export const TO_LAMPS = [new THREE.Vector3(0.16, 0.8, 0.55).normalize(), new THREE.Vector3(-0.2, 0.84, -0.5).normalize()] as const;
/** light of the two rows and of the environment when everything is on */
const POWER = [2.15, 1.35] as const;
export const AMBIENT = 1;
/** tangent of half the angle under which a point of the floor sees one row of lamps */
const SPREAD = 0.15;
/** highest occluder: raised arms of a jumping player */
const TALL = 3.1;

const LEVELS: Record<Quality, { map: number; maps: number; shade: number; search: number; taps: number }> = {
  low: { map: 0, maps: 0, shade: 512, search: 1, taps: 1 },
  medium: { map: 1024, maps: 1, shade: 768, search: 8, taps: 10 },
  high: { map: 2048, maps: 2, shade: 1280, search: 10, taps: 16 },
  ultra: { map: 3072, maps: 2, shade: 2048, search: 14, taps: 24 },
};

const v = new THREE.Vector3();

export class CourtLights {
  readonly group = new THREE.Group();
  readonly lamps: readonly [THREE.DirectionalLight, THREE.DirectionalLight];
  /** visible part of the floor: x, z of a corner, width, depth */
  readonly rect = new THREE.Vector4(-22, -12, 44, 24);
  /** 0..1.2: how much the projectors are on, and their colour */
  level = 1;
  readonly tint = new THREE.Color(1, 0.985, 0.955);
  private readonly axes = TO_LAMPS.map((l) => { const x = new THREE.Vector3(0, 1, 0).cross(l).normalize(); return { x, y: l.clone().cross(x), z: l }; });
  private maps = 2;
  private readonly corners = Array.from({ length: 8 }, () => new THREE.Vector3());
  private readonly nothing = new THREE.PerspectiveCamera();

  constructor() {
    const make = (i: number) => {
      const l = new THREE.DirectionalLight('#ffffff', POWER[i]);
      l.name = `rampe ${i}`;
      l.layers.enable(EMPTY_LAYER);                  // also present in the pass that only updates the shadow maps
      l.shadow.camera.layers.enable(SHADOW_FLAG);    // the maps are drawn with their own layers, whatever the camera of the pass
      l.shadow.bias = -0.0006; l.shadow.normalBias = 0.022; l.shadow.radius = 2.4;
      this.group.add(l, l.target);
      return l;
    };
    this.lamps = [make(0), make(1)];
    this.nothing.layers.set(EMPTY_LAYER);
  }

  get shadowMaps(): number { return this.maps; }

  setQuality(q: Quality): void {
    const s = LEVELS[q];
    this.maps = s.maps;
    this.lamps.forEach((l, i) => {
      l.castShadow = i < s.maps;
      if (l.shadow.mapSize.x !== s.map && s.map) { l.shadow.mapSize.set(s.map, s.map); l.shadow.map?.dispose(); l.shadow.map = null; }
      if (!l.castShadow && l.shadow.map) { l.shadow.map.dispose(); l.shadow.map = null; }
    });
  }

  /** `level` 0..1 for this image */
  apply(): void {
    this.lamps.forEach((l, i) => { l.intensity = POWER[i] * this.level; l.color.copy(this.tint); });
  }

  /** radiance of a white floor under each row */
  floorPower(i: number): number { return (this.lamps[i].intensity * TO_LAMPS[i].y) / Math.PI; }

  /** rectangle of the floor (with the bodies above it) that the camera sees, then the two shadow cameras around it */
  fit(camera: THREE.PerspectiveCamera): void {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const e = camera.matrixWorld.elements, cx = e[12], cy = e[13], cz = e[14];
    const add = (t: number) => {
      const x = Math.max(-23, Math.min(23, cx + v.x * t)), z = Math.max(-12.2, Math.min(13.4, cz + v.z * t));
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
    };
    const far = 46;
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
      v.set(i / 2 - 1, j / 2 - 1, 0.5).applyMatrix4(camera.projectionMatrixInverse).transformDirection(camera.matrixWorld);
      if (v.y < -1e-3) { add(Math.min(far, -cy / v.y)); if (cy > TALL) add(Math.min(far, (TALL - cy) / v.y)); else add(0); } else { add(0); if (cy < TALL) add(Math.min(far, v.y > 1e-3 ? (TALL - cy) / v.y : far)); }
    }
    const width = Math.ceil((x1 - x0 + 1) / 2) * 2, depth = Math.ceil((z1 - z0 + 1) / 2) * 2;
    this.rect.set((x0 + x1 - width) / 2, (z0 + z1 - depth) / 2, width, depth);

    // the bodies that throw their shadow into the rectangle may stand outside of it
    for (let i = 0; i < 8; i++) this.corners[i].set(i & 1 ? this.rect.x : this.rect.x + width, i & 2 ? 0 : TALL, i & 4 ? this.rect.y : this.rect.y + depth);
    this.lamps.forEach((l, k) => {
      if (!l.castShadow) { l.position.copy(TO_LAMPS[k]).multiplyScalar(30); l.target.position.set(0, 0, 0); return; }
      const a = this.axes[k], cam = l.shadow.camera;
      let r0 = Infinity, r1 = -Infinity, u0 = Infinity, u1 = -Infinity;
      for (const c of this.corners) { const r = c.dot(a.x), u = c.dot(a.y); r0 = Math.min(r0, r); r1 = Math.max(r1, r); u0 = Math.min(u0, u); u1 = Math.max(u1, u); }
      const wide = Math.ceil(r1 - r0 + 0.5), high = Math.ceil(u1 - u0 + 0.5);
      const stepR = wide / l.shadow.mapSize.x, stepU = high / l.shadow.mapSize.y;
      const r = Math.round((r0 + r1) / 2 / stepR) * stepR, u = Math.round((u0 + u1) / 2 / stepU) * stepU;
      l.target.position.set(0, 0, 0).addScaledVector(a.x, r).addScaledVector(a.y, u);
      l.position.copy(l.target.position).addScaledVector(a.z, 30);
      if (cam.right !== wide / 2 || cam.top !== high / 2) { cam.left = -wide / 2; cam.right = wide / 2; cam.top = high / 2; cam.bottom = -high / 2; cam.near = 4; cam.far = 58; cam.updateProjectionMatrix(); }
    });
    this.group.updateMatrixWorld(true);
  }

  /** draws only the shadow maps; the next passes of this image use them again */
  drawShadows(renderer: THREE.WebGLRenderer, scene: THREE.Scene, small: THREE.WebGLRenderTarget): void {
    if (!this.maps) return;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    const old = renderer.getRenderTarget();
    renderer.setRenderTarget(small);
    renderer.render(scene, this.nothing);
    renderer.setRenderTarget(old);
  }

  dispose(): void { for (const l of this.lamps) l.dispose(); }
}

/* ------------------------------------------------------------------ */

const BODIES = 18;

const SHADE = /* glsl */ `
  varying vec2 vUv;
  uniform vec4 uRect;
  uniform vec2 uTexels;
  uniform vec4 uBodies[${BODIES}];
  uniform int uCount;
  uniform vec3 uTo[2];
  #if MAPS > 0
    uniform highp sampler2D uMap0; uniform mat4 uMatrix0; uniform vec3 uMetre0;
  #endif
  #if MAPS > 1
    uniform highp sampler2D uMap1; uniform mat4 uMatrix1; uniform vec3 uMetre1;
  #endif
  ${NOISE}
  const float SPREAD = ${SPREAD.toFixed(3)};

  vec2 turn(int i, int n, float a) { float t = float(i) * 2.399963 + a; return vec2(cos(t), sin(t)) * sqrt((float(i) + 0.5) / float(n)); }

  /** part of the row of lamps seen from a point of the floor: first the height of what hides it, then a disc of that size */
  float lamps(highp sampler2D map, mat4 matrix, vec3 metre, vec2 p, float a) {
    vec3 c = (matrix * vec4(p.x, 0.0, p.y, 1.0)).xyz;
    if (c.x < 0.0 || c.y < 0.0 || c.x > 1.0 || c.y > 1.0) return 1.0;
    float sum = 0.0, n = 0.0;
    for (int i = 0; i < SEARCH; i++) {
      vec2 o = turn(i, SEARCH, a) * 0.56;
      float gap = (c.z - textureLod(map, c.xy + o * metre.xy, 0.0).r) * metre.z;
      // a body near the floor only hides the lamps for the points close to it
      if (gap > 0.01 && length(o) < gap * SPREAD * 1.2 + 0.03) { sum += gap; n += 1.0; }
    }
    if (n < 0.5) return 1.0;
    float radius = clamp(sum / n * SPREAD, 0.018, 0.56), lit = 0.0;
    for (int i = 0; i < TAPS; i++) lit += step(c.z, textureLod(map, c.xy + turn(i, TAPS, a + 1.7) * radius * metre.xy, 0.0).r + 0.01 / metre.z);
    return lit / float(TAPS);
  }

  /** soft shadow of an upright body, without shadow map */
  float upright(vec2 p, vec3 to) {
    vec2 k = -to.xz / to.y;
    float light = 1.0;
    for (int i = 0; i < ${BODIES}; i++) {
      if (i >= uCount) break;
      vec4 b = uBodies[i];
      vec2 from = b.xz + k * b.y, along = k * 1.72, q = p - from;
      float t = clamp(dot(q, along) / dot(along, along), 0.0, 1.0), h = b.y + t * 1.72;
      float body = mix(0.15, 0.22, smoothstep(0.2, 0.8, t)) * (1.0 - 0.45 * smoothstep(0.86, 1.0, t)), soft = 0.05 + h * SPREAD;
      float d = length(q - along * t);
      light *= 1.0 - b.w * min(1.0, body / soft) * (1.0 - smoothstep(max(0.0, body - soft), body + soft, d)) * 0.92;
    }
    return light;
  }

  void main() {
    vec2 p = uRect.xy + vUv * uRect.zw;
    float a = hash12(floor(p / uRect.zw * uTexels + 0.5)) * 6.2831853;
    #if MAPS > 0
      float first = lamps(uMap0, uMatrix0, uMetre0, p, a);
    #else
      float first = upright(p, uTo[0]);
    #endif
    #if MAPS > 1
      float second = lamps(uMap1, uMatrix1, uMetre1, p, a);
    #else
      float second = upright(p, uTo[1]);
    #endif
    // the bodies hide the hall around them: dark under the feet, light veil around
    float open = 1.0;
    for (int i = 0; i < ${BODIES}; i++) {
      if (i >= uCount) break;
      vec4 b = uBodies[i];
      float d2 = dot(p - b.xz, p - b.xz), near = exp(-b.y * 2.6);
      open *= 1.0 - b.w * (0.50 * near * exp(-d2 / 0.075) + 0.26 * mix(near, 1.0, 0.35) * exp(-d2 / 0.62));
    }
    gl_FragColor = vec4(first, second, open, 1.0);
  }
`;

/** texture that lies on the visible floor: red, green = visibility of the two rows of lamps, blue = openness towards the hall */
export class FloorShade {
  readonly target: THREE.WebGLRenderTarget;
  /** tiny target of the pass that only updates the shadow maps */
  private readonly small = new THREE.WebGLRenderTarget(4, 4);
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: THREE.Mesh;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly bodies = Array.from({ length: BODIES }, () => new THREE.Vector4());
  private width = 1280;

  constructor(private readonly lights: CourtLights) {
    this.target = new THREE.WebGLRenderTarget(1280, 720, { depthBuffer: false, generateMipmaps: false });
    this.target.texture.name = 'ombres du sol';
    this.material = new THREE.ShaderMaterial({
      name: 'ombres du sol', vertexShader: SCREEN_VERTEX, fragmentShader: SHADE, depthTest: false, depthWrite: false, toneMapped: false,
      defines: { MAPS: 2, SEARCH: 10, TAPS: 16 },
      uniforms: {
        uRect: { value: lights.rect }, uTexels: { value: new THREE.Vector2(1, 1) }, uBodies: { value: this.bodies }, uCount: { value: 0 }, uTo: { value: TO_LAMPS },
        uMap0: { value: null }, uMatrix0: { value: new THREE.Matrix4() }, uMetre0: { value: new THREE.Vector3() },
        uMap1: { value: null }, uMatrix1: { value: new THREE.Matrix4() }, uMetre1: { value: new THREE.Vector3() },
      },
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new THREE.Mesh(g, this.material);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  setQuality(q: Quality): void {
    const s = LEVELS[q];
    this.width = s.shade;
    this.material.defines = { MAPS: s.maps, SEARCH: s.search, TAPS: s.taps };
    this.material.needsUpdate = true;
  }

  /** the bodies that stand on the floor */
  see(frame: FrameState): void {
    let n = 0;
    for (const p of frame.players) if (p.on && n < BODIES) this.bodies[n++].set(p.x, Math.max(0, p.y), p.z, 1);
    for (const r of frame.referees) if (n < BODIES) this.bodies[n++].set(r.x, 0, r.z, 1);
    this.material.uniforms.uCount.value = n;
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    const { lights, material } = this, u = material.uniforms, rect = lights.rect;
    lights.drawShadows(renderer, scene, this.small);
    // square texels on the floor, always the same ones
    const texel = Math.max(rect.z / this.width, rect.w / this.width);
    const width = Math.min(this.width, Math.round(rect.z / texel)), height = Math.max(8, Math.round(rect.w / texel));
    if (this.target.width !== width || this.target.height !== height) this.target.setSize(width, height);
    rect.x = Math.round(rect.x / texel) * texel; rect.y = Math.round(rect.y / texel) * texel;
    u.uTexels.value.set(width, height);

    // the depth maps are made for the comparisons of the bodies; here their raw values are needed
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const raw: WebGLTexture[] = [];
    for (let i = 0; i < lights.shadowMaps; i++) {
      const s = lights.lamps[i].shadow, depth = s.map?.depthTexture;
      if (!depth) continue;
      u[`uMap${i}`].value = depth;
      u[`uMatrix${i}`].value.copy(s.matrix);
      u[`uMetre${i}`].value.set(1 / (s.camera.right - s.camera.left), 1 / (s.camera.top - s.camera.bottom), s.camera.far - s.camera.near);
      const texture = (renderer.properties.get(depth) as { __webglTexture?: WebGLTexture }).__webglTexture;
      if (texture) raw.push(texture);
    }
    this.compare(renderer, gl, raw, false);
    const old = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(old);
    this.compare(renderer, gl, raw, true);
  }

  private compare(renderer: THREE.WebGLRenderer, gl: WebGL2RenderingContext, textures: readonly WebGLTexture[], on: boolean): void {
    for (const t of textures) {
      renderer.state.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, on ? gl.COMPARE_REF_TO_TEXTURE : gl.NONE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, on ? gl.LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, on ? gl.LINEAR : gl.NEAREST);
    }
  }

  dispose(): void { this.target.dispose(); this.small.dispose(); this.material.dispose(); this.quad.geometry.dispose(); }
}
