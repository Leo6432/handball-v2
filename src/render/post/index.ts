/**
 * Image of the television: takes the light of the scene and makes the picture.
 *
 *   low    : scene -> one pass (curve, colours). Drawn directly on the canvas when it has its own depth buffer.
 *   medium : scene with 4 samples per pixel -> glow of the lamps -> last pass
 *   high   : same with ambient occlusion (N8AO, half resolution), depth of field when it is asked for, sharpening
 *   ultra  : same with finer occlusion and depth of field
 */
import * as THREE from 'three';
import type { N8AOPass } from 'n8ao';
import type { Quality } from '../../shared/contracts';
import type { PostFx } from '../types';
import { EXPOSURE, installTone, TONE } from './tone';

interface Level { samples: number; bloom: number; ao: 'none' | 'half' | 'full'; dof: number; sharpen: number; float: boolean; }
const LEVELS: Record<Quality, Level> = {
  low: { samples: 2, bloom: 0, ao: 'none', dof: 0, sharpen: 0, float: false },
  medium: { samples: 4, bloom: 4, ao: 'none', dof: 0, sharpen: 0.16, float: true },
  high: { samples: 4, bloom: 5, ao: 'half', dof: 2.1, sharpen: 0.26, float: true },
  ultra: { samples: 4, bloom: 6, ao: 'full', dof: 1.5, sharpen: 0.26, float: true },
};

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** an invalid number of the graphics card (read in its bits) becomes black: the glow would spread it over a large disc */
const SAFE = /* glsl */ `
  vec3 safe(vec3 c) { return any(equal(floatBitsToUint(c) & uvec3(0x7f800000u), uvec3(0x7f800000u))) ? vec3(0.0) : max(c, 0.0); }
`;

/** half size picture of the lights only, 13 points (Jimenez): no flicker of small lamps */
const DOWN = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tMap;
  uniform vec2 uTexel;
  ${SAFE}
  vec3 at(float x, float y) { return min(safe(texture2D(tMap, vUv + vec2(x, y) * uTexel).rgb), vec3(24.0)); }
  float weight(vec3 c) {
    #ifdef FIRST
      return 1.0 / (1.0 + max(c.r, max(c.g, c.b)));
    #else
      return 1.0;
    #endif
  }
  void main() {
    vec3 a = at(-2.0, 2.0), b = at(0.0, 2.0), c = at(2.0, 2.0), d = at(-2.0, 0.0), e = at(0.0, 0.0), f = at(2.0, 0.0), g = at(-2.0, -2.0), h = at(0.0, -2.0), i = at(2.0, -2.0);
    vec3 j = at(-1.0, 1.0), k = at(1.0, 1.0), l = at(-1.0, -1.0), m = at(1.0, -1.0);
    vec3 s0 = (j + k + l + m) * 0.25, s1 = (a + b + d + e) * 0.25, s2 = (b + c + e + f) * 0.25, s3 = (d + e + g + h) * 0.25, s4 = (e + f + h + i) * 0.25;
    float w0 = 0.5 * weight(s0), w1 = 0.125 * weight(s1), w2 = 0.125 * weight(s2), w3 = 0.125 * weight(s3), w4 = 0.125 * weight(s4);
    vec3 r = (s0 * w0 + s1 * w1 + s2 * w2 + s3 * w3 + s4 * w4) / (w0 + w1 + w2 + w3 + w4);
    #ifdef FIRST
      // only what is brighter than a white shirt glows
      float peak = max(r.r, max(r.g, r.b)), soft = clamp(peak - 0.72, 0.0, 0.7);
      r *= max(soft * soft / 1.4, peak - 1.07) / max(peak, 1e-4);
    #endif
    gl_FragColor = vec4(max(r, 0.0), 1.0);
  }
`;
const UP = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tMap;
  uniform vec2 uTexel;
  uniform float uGain;
  void main() {
    vec4 d = uTexel.xyxy * vec4(1.0, 1.0, -1.0, 0.0);
    vec3 s = texture2D(tMap, vUv - d.xy).rgb + texture2D(tMap, vUv - d.wy).rgb * 2.0 + texture2D(tMap, vUv - d.zy).rgb + texture2D(tMap, vUv + d.zw).rgb * 2.0 + texture2D(tMap, vUv).rgb * 4.0
      + texture2D(tMap, vUv + d.xw).rgb * 2.0 + texture2D(tMap, vUv + d.zy).rgb + texture2D(tMap, vUv + d.wy).rgb * 2.0 + texture2D(tMap, vUv + d.xy).rgb;
    gl_FragColor = vec4(s * (uGain / 16.0), 1.0);
  }
`;

const DEPTH = /* glsl */ `
  uniform highp sampler2D tDepth;
  /** near, far; size of the blur for a very far point, in heights of the picture; distance of the sharp plane */
  uniform vec4 uLens;
  float metres(vec2 uv) { float z = texture2D(tDepth, uv).r; return uLens.x * uLens.y / (uLens.y - z * (uLens.y - uLens.x)); }
  /** radius of the blur, in heights of the picture */
  float blurAt(float d) { return min(uLens.z * abs(1.0 - uLens.w / d), 0.024); }
`;

/** disc of points on a spiral; a sharp body in front never leaks into the background (Gustafsson) */
const FIELD = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tMap;
  uniform vec2 uTexel;
  uniform float uAspect;
  ${DEPTH}
  void main() {
    float d = metres(vUv), size = blurAt(d) / uTexel.y, total = 1.0, cover = 0.0, count = 0.0;
    vec3 c = min(texture2D(tMap, vUv).rgb, vec3(6.0));
    float most = 0.024 / uTexel.y, radius = STEP;
    float a = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
    for (int i = 0; i < 220; i++) {
      if (radius >= most) break;
      a += 2.39996323;
      vec2 uv = vUv + vec2(cos(a), sin(a)) * uTexel * radius;
      float ds = metres(uv), s = blurAt(ds) / uTexel.y;
      if (ds > d) s = min(s, size * 2.0);
      float m = smoothstep(radius - 0.5, radius + 0.5, s);
      c += mix(c / total, min(texture2D(tMap, uv).rgb, vec3(6.0)), m);
      if (ds < d - 0.3) cover += m;
      count += 1.0; total += 1.0; radius += STEP / radius;
    }
    // part of the disc covered by blurred bodies in front of this point
    gl_FragColor = vec4(c / total, clamp(cover / max(count, 1.0) * 2.5, 0.0, 1.0));
  }
`;

const LAST = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tMap;
  uniform vec2 uTexel;
  uniform float uExposure, uSharpen, uTime, uGlow, uAspect;
  #ifdef BLOOM
    uniform sampler2D tBloom;
  #endif
  #ifdef OCCLUSION
    uniform sampler2D tShade;
  #endif
  #ifdef FOCUS
    uniform sampler2D tField;
    ${DEPTH}
  #endif
  ${TONE}
  ${SAFE}
  vec3 squeeze(vec3 c) { c = safe(c); return c / (1.0 + max(c.r, max(c.g, c.b))); }
  float grain(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  void main() {
    vec3 c = safe(texture2D(tMap, vUv).rgb);
    #ifdef SHARPEN
      vec3 n = squeeze(texture2D(tMap, vUv + vec2(0.0, uTexel.y)).rgb), s = squeeze(texture2D(tMap, vUv - vec2(0.0, uTexel.y)).rgb);
      vec3 e = squeeze(texture2D(tMap, vUv + vec2(uTexel.x, 0.0)).rgb), w = squeeze(texture2D(tMap, vUv - vec2(uTexel.x, 0.0)).rgb), m = squeeze(c);
      vec3 low = min(m, min(min(n, s), min(e, w))), high = max(m, max(max(n, s), max(e, w)));
      // details come forward, but never darker or brighter than their neighbours: no halo
      vec3 t = clamp(m + (m * 4.0 - n - s - e - w) * uSharpen, low, high);
      c = t / max(1.0 - max(t.r, max(t.g, t.b)), 0.02);
    #endif
    float dark = 1.0;
    #ifdef OCCLUSION
      dark = texture2D(tShade, vUv).r;
    #endif
    #ifdef FOCUS
      vec4 field = texture2D(tField, vUv);
      float blurred = max(smoothstep(0.0008, 0.0030, blurAt(metres(vUv))), field.a);
      c = mix(c, field.rgb, blurred);
      dark = mix(dark, 1.0, blurred * 0.6);
    #endif
    // lamps and boards are not darkened by the corners around them
    c *= mix(1.0, dark, 1.0 - 0.85 * smoothstep(0.9, 2.0, max(c.r, max(c.g, c.b))));
    #ifdef BLOOM
      c += texture2D(tBloom, vUv).rgb * uGlow;
    #endif
    vec2 q = (vUv - 0.5) * vec2(min(uAspect, 1.9) * 0.62, 1.0);
    c *= 1.0 - 0.30 * smoothstep(0.30, 1.05, length(q) * 1.25);
    c = tvTone(c * uExposure);
    c = mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    // two random numbers make a triangular noise: hides the steps of the 8 bits in the dark stands, and looks like a sensor
    vec2 g = gl_FragCoord.xy + fract(uTime) * vec2(61.7, 113.3);
    float r = grain(g) + grain(g + 17.31) - 1.0;
    c += r * (1.1 / 255.0 + 0.0045 * (1.0 - abs(2.0 * dot(c, vec3(0.333)) - 0.7)));
    gl_FragColor = vec4(c, 1.0);
  }
`;

/** one full screen drawing */
class Pass {
  readonly material: THREE.ShaderMaterial;
  private static readonly scene = new THREE.Scene();
  private static readonly camera = new THREE.Camera();
  private static mesh: THREE.Mesh | null = null;

  constructor(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, string | number> = {}) {
    this.material = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false });
  }

  static quad(): THREE.Mesh {
    if (!Pass.mesh) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
      Pass.mesh = new THREE.Mesh(g); Pass.mesh.frustumCulled = false; Pass.scene.add(Pass.mesh);
    }
    return Pass.mesh;
  }

  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, blending: THREE.Blending = THREE.NoBlending): void {
    const quad = Pass.quad(), clear = renderer.autoClear;
    quad.material = this.material; this.material.blending = blending;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    renderer.render(Pass.scene, Pass.camera);
    renderer.autoClear = clear;
  }
  set(name: string, value: unknown): this { this.material.uniforms[name].value = value; return this; }
  define(name: string, on: boolean, value: string | number = 1): this {
    const d = this.material.defines, now = name in d;
    if (on !== now || (on && d[name] !== value)) { if (on) d[name] = value; else delete d[name]; this.material.needsUpdate = true; }
    return this;
  }
  dispose(): void { this.material.dispose(); }
}

const u = (value: unknown = null): THREE.IUniform => ({ value });

class Post implements PostFx {
  private quality: Quality = 'high';
  private width = 1;
  private height = 1;
  private target: THREE.WebGLRenderTarget | null = null;
  private readonly bloom: THREE.WebGLRenderTarget[] = [];
  private shade: THREE.WebGLRenderTarget | null = null;
  private field: THREE.WebGLRenderTarget | null = null;
  private ao: N8AOPass | null = null;
  private aoModule: Promise<typeof import('n8ao')> | null = null;
  private focus: number | null = null;
  private aperture = 1;
  private time = 0;
  private readonly down = new Pass(DOWN, { tMap: u(), uTexel: u(new THREE.Vector2()) });
  private readonly first = new Pass(DOWN, { tMap: u(), uTexel: u(new THREE.Vector2()) }, { FIRST: 1 });
  private readonly up = new Pass(UP, { tMap: u(), uTexel: u(new THREE.Vector2()), uGain: u(1) });
  private readonly blur = new Pass(FIELD, { tMap: u(), tDepth: u(), uTexel: u(new THREE.Vector2()), uAspect: u(1.78), uLens: u(new THREE.Vector4(0.1, 100, 0, 8)) }, { STEP: '2.1' });
  private readonly last = new Pass(LAST, {
    tMap: u(), tBloom: u(), tShade: u(), tField: u(), tDepth: u(), uTexel: u(new THREE.Vector2()), uExposure: u(EXPOSURE), uSharpen: u(0.2), uTime: u(0), uGlow: u(0.55), uAspect: u(1.78), uLens: u(new THREE.Vector4()),
  });
  private readonly float: boolean;
  /** the canvas can receive the scene itself: it has a depth buffer */
  private readonly canvasDepth: boolean;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    installTone();
    this.canvasDepth = !!renderer.getContext().getContextAttributes()?.depth;
    this.float = renderer.extensions.has('EXT_color_buffer_float');
  }

  private get level(): Level { return LEVELS[this.quality]; }
  private get direct(): boolean { return this.quality === 'low' && this.canvasDepth; }

  setQuality(q: Quality): void {
    if (q === this.quality && this.target) return;
    this.quality = q;
    this.build();
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    const w = Math.max(8, Math.floor(width * pixelRatio)), h = Math.max(8, Math.floor(height * pixelRatio));
    if (w === this.width && h === this.height && (this.target || this.direct)) return;
    this.width = w; this.height = h;
    this.build();
  }

  setFocus(distance: number | null, aperture = 1): void { this.focus = distance; this.aperture = aperture; }

  /** targets of the size of the picture; the shaders stay compiled */
  private build(): void {
    this.free();
    if (this.width < 8) return;
    const { width: w, height: h, level: l } = this;
    if (this.direct) return;
    const small = !l.float && this.float;
    const target = new THREE.WebGLRenderTarget(w, h, {
      format: small ? THREE.RGBFormat : THREE.RGBAFormat, type: small ? THREE.UnsignedInt101111Type : THREE.HalfFloatType,
      samples: Math.min(l.samples, this.renderer.capabilities.maxSamples), minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: true,
    });
    target.texture.name = 'image';
    if (l.ao !== 'none' || l.dof) { target.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); target.depthTexture.minFilter = target.depthTexture.magFilter = THREE.NearestFilter; }
    this.target = target;
    const half = { type: this.float ? THREE.UnsignedInt101111Type : THREE.HalfFloatType, format: this.float ? THREE.RGBFormat : THREE.RGBAFormat, depthBuffer: false, generateMipmaps: false } as const;
    for (let i = 1; i <= l.bloom; i++) this.bloom.push(new THREE.WebGLRenderTarget(Math.max(2, w >> i), Math.max(2, h >> i), half));
    if (l.dof) this.field = new THREE.WebGLRenderTarget(w >> 1, h >> 1, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
    if (l.ao !== 'none') { this.shade = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, generateMipmaps: false }); void this.loadOcclusion(); }
    this.ao?.setSize(w, h);
  }

  /** 300 KB of code that phones never download */
  private async loadOcclusion(): Promise<void> {
    if (this.ao) { this.tuneOcclusion(); return; }
    try {
      this.aoModule ??= import('n8ao');
      const { N8AOPass: Occlusion } = await this.aoModule;
      if (this.ao || !this.target) return;
      this.ao = new Occlusion(new THREE.Scene(), new THREE.PerspectiveCamera(), this.width, this.height);
      this.tuneOcclusion();
    } catch (e) { console.warn('no ambient occlusion', e); }
  }

  private tuneOcclusion(): void {
    const pass = this.ao;
    if (!pass) return;
    const c = pass.configuration;
    pass.autoDetectTransparency = false;
    c.autoRenderBeauty = false; c.transparencyAware = false; c.gammaCorrection = false;
    c.renderMode = 1;                                   // only the occlusion: the last pass applies it
    c.aoRadius = 0.85; c.distanceFalloff = 0.7; c.intensity = 2.3; c.screenSpaceRadius = false;
    const full = this.level.ao === 'full';
    c.aoSamples = full ? 16 : 12; c.denoiseSamples = full ? 8 : 6; c.denoiseRadius = 8; c.halfRes = !full;
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number): void {
    const r = this.renderer, l = this.level;
    this.time += dt || 1 / 60;
    if (this.direct) {
      const { toneMapping, toneMappingExposure } = r;
      r.toneMapping = THREE.CustomToneMapping; r.toneMappingExposure = EXPOSURE;
      r.setRenderTarget(null);
      r.render(scene, camera);
      r.toneMapping = toneMapping; r.toneMappingExposure = toneMappingExposure;
      return;
    }
    const target = this.target;
    if (!target) return;
    r.setRenderTarget(target);
    r.render(scene, camera);
    const map = target.texture, last = this.last, texel = [1 / this.width, 1 / this.height] as const;

    const occlusion = l.ao !== 'none' && !!this.ao && !!this.shade;
    if (occlusion) {
      const pass = this.ao!;
      pass.scene = scene; pass.camera = camera;
      pass.beautyRenderTarget = target;
      pass.renderToScreen = false;
      const clear = r.autoClear;
      pass.render(r, this.shade!, this.shade!, dt, false);
      r.autoClear = clear;
    }

    const focus = !!l.dof && this.focus !== null && !!this.field;
    if (focus) {
      const f = Math.max(0.3, this.focus!), lens = this.blur.material.uniforms.uLens.value as THREE.Vector4;
      // the blur of a lens with an opening of five centimetres, compared with the height of the picture at the sharp plane
      lens.set(camera.near, camera.far, (0.5 * 0.05 * this.aperture) / (2 * f * Math.tan((camera.fov * Math.PI) / 360)), f);
      this.blur.set('tMap', map).set('tDepth', target.depthTexture).set('uAspect', this.width / this.height).define('STEP', true, l.dof.toFixed(1));
      (this.blur.material.uniforms.uTexel.value as THREE.Vector2).set(2 / this.width, 2 / this.height);
      this.blur.render(r, this.field);
      last.set('tField', this.field!.texture).set('tDepth', target.depthTexture);
      (last.material.uniforms.uLens.value as THREE.Vector4).copy(lens);
    }

    if (this.bloom.length) {
      let from: THREE.Texture = map, fw = this.width, fh = this.height;
      this.bloom.forEach((t, i) => {
        const p = i ? this.down : this.first;
        p.set('tMap', from); (p.material.uniforms.uTexel.value as THREE.Vector2).set(1 / fw, 1 / fh);
        p.render(r, t);
        from = t.texture; fw = t.width; fh = t.height;
      });
      for (let i = this.bloom.length - 1; i > 0; i--) {
        const t = this.bloom[i];
        this.up.set('tMap', t.texture).set('uGain', 0.82); (this.up.material.uniforms.uTexel.value as THREE.Vector2).set(1 / t.width, 1 / t.height);
        this.up.render(r, this.bloom[i - 1], THREE.AdditiveBlending);
      }
      last.set('tBloom', this.bloom[0].texture);
    }

    (last.material.uniforms.uTexel.value as THREE.Vector2).set(...texel);
    last.set('tMap', map).set('uTime', this.time % 97).set('uSharpen', l.sharpen).set('uAspect', this.width / this.height).set('tShade', this.shade?.texture ?? null);
    last.define('BLOOM', this.bloom.length > 0).define('OCCLUSION', occlusion).define('FOCUS', focus).define('SHARPEN', l.sharpen > 0);
    last.render(r, null);
  }

  private free(): void {
    this.target?.depthTexture?.dispose(); this.target?.dispose(); this.target = null;
    for (const t of this.bloom) t.dispose();
    this.bloom.length = 0;
    this.shade?.dispose(); this.shade = null; this.field?.dispose(); this.field = null;
  }

  dispose(): void {
    this.free();
    this.ao?.dispose(); this.ao = null;
    for (const p of [this.down, this.first, this.up, this.blur, this.last]) p.dispose();
  }
}

export function createPostFx(renderer: THREE.WebGLRenderer): PostFx { return new Post(renderer); }
