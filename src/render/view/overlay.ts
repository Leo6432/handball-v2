/**
 * Flat layer above the 3D picture, after the post-processing: the wipe that opens and closes a replay, the arrow towards an athlete who
 * is out of the picture, the black used at the very beginning. Drawn with its own camera, in pixels.
 */
import * as THREE from 'three';
import { clamp, clamp01, damp } from '../../shared/math';
import type { Tracked } from './markers';

/** colours of the floor of the game (src/ui/theme.css): petrol floor, coral goal area, warm white lines */
const FLOOR = '#0b4d5b', FLOOR_DEEP = '#07363f', AREA = '#f4683d', LINE = '#fff8ec';

/**
 * The goal area slides over the picture: its curved edge (a white line, as on the floor), the coral area, then the petrol floor which
 * covers everything for an instant with the « 7 m » mark. uT: 0..1, fully covered between 0.42 and 0.58.
 */
const WIPE_FRAGMENT = /* glsl */ `
  uniform float uT, uAspect; uniform vec3 uFloor, uDeep, uArea, uLine; uniform sampler2D uMark; varying vec2 vUv;
  float ease(float t) { t = clamp(t, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
  void main() {
    vec2 p = vec2((vUv.x - 0.5) * uAspect, vUv.y - 0.5);
    // edge of a big circle that travels from left to right: distance > 0 in front of it
    float reach = uAspect * 0.5 + 1.25;
    float r = 1.9;
    float lead = mix(-reach, reach, ease(uT / 0.5)), tail = mix(-reach, reach, ease((uT - 0.5) / 0.5));
    float front = length(p - vec2(lead - r, -0.35)) - r;
    float back = r - length(p - vec2(tail + r * 1.0, 0.35));
    back = (p.x < tail + r) ? back : r;
    float w = fwidth(front) + 1e-5, w2 = fwidth(back) + 1e-5;
    float inFront = 1.0 - smoothstep(-w, w, front);
    float inBack = smoothstep(-w2, w2, back);
    vec3 c = mix(uFloor, uDeep, smoothstep(-0.6, 0.6, p.y * -0.7 + p.x * 0.15));
    // coral band with its white line, on both edges
    float bandF = smoothstep(-0.34 - w, -0.34 + w, front), lineF = smoothstep(-0.02 - w, -0.02 + w, front), line2 = smoothstep(-0.372 - w, -0.372 + w, front) * (1.0 - bandF);
    c = mix(c, uArea, bandF); c = mix(c, uLine, max(lineF, line2));
    float bandB = 1.0 - smoothstep(0.34 - w2, 0.34 + w2, back), lineB = 1.0 - smoothstep(0.02 - w2, 0.02 + w2, back), line3 = (1.0 - smoothstep(0.372 - w2, 0.372 + w2, back)) * (1.0 - bandB);
    c = mix(c, uArea, bandB); c = mix(c, uLine, max(lineB, line3));
    vec2 q = (p - vec2(0.02 * (uT - 0.5), 0.0)) / 0.30 + 0.5;
    if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
      float inside = smoothstep(-0.38, -0.44, front) * smoothstep(0.38, 0.44, back);
      c = mix(c, uLine, texture2D(uMark, q).a * inside);
    }
    gl_FragColor = vec4(c, inFront * inBack);
  }`;

const FADE_FRAGMENT = /* glsl */ `uniform float uAlpha; void main() { gl_FragColor = vec4(0.008, 0.014, 0.018, uAlpha); }`;

const FLASH_FRAGMENT = /* glsl */ `uniform float uAlpha; void main() { gl_FragColor = vec4(1.0, 0.96, 0.86, uAlpha); }`;

const ARROW_FRAGMENT = /* glsl */ `
  uniform vec3 uColor; uniform float uAlpha; varying vec2 vUv;
  float tri(vec2 p) { p.y = abs(p.y); return max(dot(p - vec2(0.62, 0.0), normalize(vec2(1.0, 1.05))), -p.x - 0.28 + p.y * 0.0) ; }
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float d = max(tri(p), -tri(p + vec2(0.46, 0.0)));
    float w = fwidth(d) + 1e-5;
    float a = 1.0 - smoothstep(-w, w, d), edge = 1.0 - smoothstep(0.0, 0.16, d);
    vec4 c = mix(vec4(0.0, 0.0, 0.0, edge * 0.45), vec4(uColor, 1.0), a);
    if (c.a < 0.01) discard;
    gl_FragColor = vec4(c.rgb, c.a * uAlpha);
  }`;

const FULL_VERTEX = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const PIXEL_VERTEX = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

/** « 7 m » with the arc of the goal area, drawn once */
function markTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.strokeStyle = g.fillStyle = '#fff';
  g.lineWidth = 26; g.lineCap = 'butt';
  g.beginPath(); g.moveTo(58, 420); g.lineTo(58, 300); g.arc(256, 268, 198, Math.PI, 0); g.lineTo(454, 420); g.stroke();
  g.lineWidth = 58; g.lineJoin = 'miter';
  g.beginPath(); g.moveTo(166, 206); g.lineTo(330, 206); g.lineTo(226, 424); g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4;
  return t;
}

interface Arrow { mesh: THREE.Mesh; alpha: number; x: number; y: number; angle: number; }

/** a colour of the layer is already the colour of the screen: no conversion */
const screenColor = (hex: string) => { const c = new THREE.Color(); c.setStyle(hex, THREE.LinearSRGBColorSpace); return c; };

export class Overlay {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(0, 1, 0, 1, -1, 1);
  private readonly wipe: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly fade: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly light: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly arrows: Arrow[] = [];
  private readonly plane = new THREE.PlaneGeometry(2, 2);
  private readonly mark = markTexture();
  private width = 1;
  private height = 1;
  /** progress of the transition, null = none */
  wipeProgress: number | null = null;
  /** 0 = the picture, 1 = black */
  black = 0;
  /** white light of the hidden bomb, 0..1 */
  flash = 0;

  constructor() {
    this.scene.matrixWorldAutoUpdate = true;
    const full = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, order: number) => {
      const m = new THREE.Mesh(this.plane, new THREE.ShaderMaterial({ vertexShader: FULL_VERTEX, fragmentShader, uniforms, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
      m.frustumCulled = false; m.renderOrder = order; m.visible = false;
      this.scene.add(m);
      return m;
    };
    this.fade = full(FADE_FRAGMENT, { uAlpha: { value: 0 } }, 5);
    this.light = full(FLASH_FRAGMENT, { uAlpha: { value: 0 } }, 4);
    this.wipe = full(WIPE_FRAGMENT, {
      uT: { value: 0 }, uAspect: { value: 1.78 }, uMark: { value: this.mark },
      uFloor: { value: screenColor(FLOOR) }, uDeep: { value: screenColor(FLOOR_DEEP) }, uArea: { value: screenColor(AREA) }, uLine: { value: screenColor(LINE) },
    }, 10);
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width); this.height = Math.max(1, height);
    this.camera.right = this.width; this.camera.bottom = this.height; this.camera.updateProjectionMatrix();
    this.wipe.material.uniforms.uAspect.value = this.width / this.height;
  }

  /** arrows at the edge of the picture; `project` gives CSS pixels and tells whether the point is on the screen */
  point(tracked: readonly Tracked[], project: (x: number, y: number, z: number) => { x: number; y: number; visible: boolean; behind: boolean }, dt: number): void {
    while (this.arrows.length < tracked.length) {
      const mesh = new THREE.Mesh(this.plane, new THREE.ShaderMaterial({ vertexShader: PIXEL_VERTEX, fragmentShader: ARROW_FRAGMENT, uniforms: { uColor: { value: new THREE.Color() }, uAlpha: { value: 0 } }, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
      mesh.renderOrder = 2; mesh.visible = false; mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.arrows.push({ mesh, alpha: 0, x: 0, y: 0, angle: 0 });
    }
    const cx = this.width / 2, cy = this.height / 2;
    const size = clamp(Math.min(this.width, this.height) * 0.034, 15, 30), pad = size * 1.7;
    this.arrows.forEach((a, i) => {
      const t = tracked[i];
      let out = false;
      if (t) {
        const p = project(t.x, t.y + 1.1, t.z);
        out = !p.visible;
        let dx = p.x - cx, dy = p.y - cy;
        if (p.behind) { dx = -dx; dy = Math.abs(dy) + this.height * 0.3; }
        if (out) {
          const k = Math.min((cx - pad) / Math.max(1, Math.abs(dx)), (cy - pad) / Math.max(1, Math.abs(dy)));
          a.x = cx + dx * k; a.y = cy + dy * k; a.angle = Math.atan2(dy, dx);
          (a.mesh.material as THREE.ShaderMaterial).uniforms.uColor.value.copy(screenColor(t.color));
        }
      }
      a.alpha = damp(a.alpha, out ? 1 : 0, 10, dt);
      a.mesh.visible = a.alpha > 0.02;
      a.mesh.position.set(a.x, a.y, 0); a.mesh.rotation.z = a.angle; a.mesh.scale.setScalar(size);
      (a.mesh.material as THREE.ShaderMaterial).uniforms.uAlpha.value = a.alpha * 0.95;
    });
  }

  draw(renderer: THREE.WebGLRenderer): void {
    this.wipe.visible = this.wipeProgress !== null;
    if (this.wipeProgress !== null) this.wipe.material.uniforms.uT.value = clamp01(this.wipeProgress);
    this.fade.visible = this.black > 0.003;
    this.fade.material.uniforms.uAlpha.value = clamp01(this.black);
    this.light.visible = this.flash > 0.01;
    this.light.material.uniforms.uAlpha.value = clamp01(this.flash);
    if (!this.wipe.visible && !this.fade.visible && !this.light.visible && !this.arrows.some((a) => a.mesh.visible)) return;
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
    renderer.autoClear = auto;
  }

  dispose(): void {
    this.plane.dispose(); this.mark.dispose(); this.wipe.material.dispose(); this.fade.material.dispose(); this.light.material.dispose();
    for (const a of this.arrows) (a.mesh.material as THREE.Material).dispose();
    this.arrows.length = 0;
  }
}
