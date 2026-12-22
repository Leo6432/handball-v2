/** The two goals: posts and bar in two colours, back frame, nets. */
import * as THREE from 'three';
import { GOAL } from '../../shared/constants';
import { Builder } from './builder';
import type { P3 } from './builder';
import { cableHeight, frameDepth, NetCloth } from './cloth';
import { OUTPUT } from './glsl';
import type { Theme } from './theme';

const IN = GOAL.halfWidth, OUT = GOAL.halfWidth + GOAL.post, TOP = GOAL.height + GOAL.post, P = GOAL.post;
const TUBE = 0.0175;

/** frame of the goal on x = +20: the origin is the outer edge of the goal line, x grows behind the goal */
export function buildFrame(b: Builder, colors: readonly [string, string]): void {
  // bands of 20 cm; 28 cm in the corners, on both sides, in the first colour
  for (const e of [-1, 1]) {
    const z0 = e > 0 ? IN : -OUT, z1 = e > 0 ? OUT : -IN;
    b.paint(colors[0], 0.36).bevelBox(-P, TOP - 0.28, z0, 0, TOP, z1, 0.007);
    for (let k = 0; k < 9; k++) b.paint(colors[k % 2 ? 0 : 1], 0.36).bevelBox(-P, TOP - 0.48 - k * 0.2, z0, 0, TOP - 0.28 - k * 0.2, z1, 0.0045);
    b.paint(colors[0], 0.36).bevelBox(-P, GOAL.height, e > 0 ? IN - 0.2 : -IN, 0, TOP, e > 0 ? IN : -IN + 0.2, 0.0045);
  }
  for (let k = 0; k < 13; k++) b.paint(colors[k % 2 ? 0 : 1], 0.36).bevelBox(-P, GOAL.height, -IN + 0.2 + k * 0.2, 0, TOP, -IN + 0.4 + k * 0.2, 0.0045);

  // hoops that carry the net, bar on the floor, cable
  b.paint('#c9cdd2', 0.42);
  const y = TOP - P / 2, d = GOAL.depthTop, zc = IN + P / 2;
  for (const e of [-1, 1]) {
    const hoop: P3[] = [[-0.01, y, e * zc], [d - 0.16, y, e * zc]];
    for (let k = 1; k <= 5; k++) { const a = (k / 5) * (Math.PI / 2); hoop.push([d - 0.16 + Math.sin(a) * 0.15, y - 0.15 + Math.cos(a) * 0.15, e * zc]); }
    hoop.push([frameDepth(1) + 0.005, 1, e * zc], [frameDepth(0.1), 0.1, e * zc], [GOAL.depthBottom + 0.01, 0.02, e * zc]);
    b.tube(hoop, TUBE);
    b.tube([[-0.02, 0.02, e * zc], [GOAL.depthBottom + 0.01, 0.02, e * zc]], TUBE);
    // plate screwed to the floor
    b.box(GOAL.depthBottom - 0.06, 0, e * zc - 0.05, GOAL.depthBottom + 0.09, 0.008, e * zc + 0.05, 'y');
  }
  b.tube([[GOAL.depthBottom + 0.01, 0.02, -zc], [GOAL.depthBottom + 0.01, 0.02, zc]], TUBE);
  b.paint('#e8eaec', 0.7).tube(Array.from({ length: 9 }, (_, k) => { const z = -zc + (k / 8) * 2 * zc; return [d, cableHeight(z) + 0.004, z] as P3; }), 0.004, 5);
}

const NET_VERTEX = /* glsl */ `
  attribute vec2 aCell;
  varying vec2 vCell;
  varying vec3 vToEye;
  void main() {
    vCell = aCell;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vToEye = cameraPosition - w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

/**
 * The cords are computed in pixels: each one covers its real width, even thinner than a pixel, so the net never shimmers. When the
 * cells become smaller than two pixels, only their average is left.
 */
const NET_FRAGMENT = /* glsl */ `
  varying vec2 vCell;
  varying vec3 vToEye;
  uniform float uPixel;
  uniform vec3 uLight;
  /** x = part of the pixel covered, y = place across the cord -1..1 */
  vec2 cord(float c, float halfWidth) {
    float w = max(length(vec2(dFdx(c), dFdy(c))), 1e-4);
    float d = (fract(c + 0.5) - 0.5) / w;
    float line = clamp(min(abs(d) + 0.5, halfWidth) - max(abs(d) - 0.5, -halfWidth), 0.0, 1.0);
    return vec2(mix(line, min(1.0, 2.0 * halfWidth * w), smoothstep(0.28, 0.6, w)), clamp(d / max(halfWidth, 0.5), -1.0, 1.0));
  }
  void main() {
    float metre = length(vToEye) * uPixel;             // metres covered by one pixel here
    float halfWidth = 0.0026 / metre;
    vec2 a = cord(vCell.x, halfWidth), b = cord(vCell.y, halfWidth);
    // knots
    vec2 q = (fract(vCell + 0.5) - 0.5) * 0.1;
    float knot = 1.0 - smoothstep(0.0045 - metre * 0.5, 0.0045 + metre * 0.5, length(q));
    knot *= 1.0 - smoothstep(0.004, 0.012, metre);
    float alpha = max(1.0 - (1.0 - a.x) * (1.0 - b.x), knot);
    if (alpha < 0.004) discard;
    // twisted cord, lighter on top
    float near = 1.0 - smoothstep(0.0006, 0.002, metre);
    float round_ = a.x > b.x ? a.y : b.y;
    float shade = mix(1.0, (0.62 + 0.38 * sqrt(max(0.0, 1.0 - round_ * round_))) * (0.86 + 0.14 * sin((a.x > b.x ? vCell.y : vCell.x) * 160.0 + round_ * 1.6)), near);
    gl_FragColor = vec4(uLight * shade, alpha * 0.96);
    ${OUTPUT}
  }
`;

export class Goals {
  readonly group = new THREE.Group();
  readonly frameMaterial: THREE.MeshStandardMaterial;
  private readonly netMaterial: THREE.ShaderMaterial;
  private readonly nets: { cloth: NetCloth; mesh: THREE.Mesh; end: 1 | -1; knots: Int32Array }[] = [];
  private readonly geometry: THREE.BufferGeometry;

  constructor(theme: Theme) {
    const b = new Builder();
    b.place(new THREE.Matrix4().makeTranslation(20, 0, 0));
    buildFrame(b, theme.posts);
    b.mirrorX(0, 0);
    this.geometry = b.geometry('aRough');
    this.frameMaterial = varnished();
    const frame = new THREE.Mesh(this.geometry, this.frameMaterial);
    frame.name = 'buts'; frame.castShadow = true; frame.receiveShadow = false;
    this.group.add(frame);

    this.netMaterial = new THREE.ShaderMaterial({
      name: 'filets', vertexShader: NET_VERTEX, fragmentShader: NET_FRAGMENT, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uPixel: { value: 0.0005 }, uLight: { value: new THREE.Color(0.8, 0.8, 0.8) } },
    });
    const first = new NetCloth();
    for (const end of [1, -1] as const) {
      const cloth = end > 0 ? first : new NetCloth(first.position);
      const cell: number[] = [], index: number[] = [], knots: number[] = [];
      for (const p of cloth.panels) {
        const start = knots.length;
        for (let j = 0; j <= p.rows; j++) for (let i = 0; i <= p.cols; i++) { knots.push(p.knots[j * (p.cols + 1) + i]); cell.push(i, j); }
        for (let j = 0; j < p.rows; j++) for (let i = 0; i < p.cols; i++) { const k = start + j * (p.cols + 1) + i, n = p.cols + 1; index.push(k, k + 1, k + n + 1, k, k + n + 1, k + n); }
      }
      const g = new THREE.BufferGeometry();
      const position = new THREE.BufferAttribute(new Float32Array(knots.length * 3), 3);
      position.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', position); g.setAttribute('aCell', new THREE.Float32BufferAttribute(cell, 2)); g.setIndex(index);
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(end * 20.6, 1, 0), 2.6);
      const mesh = new THREE.Mesh(g, this.netMaterial);
      mesh.name = 'filet'; mesh.renderOrder = 3;
      mesh.onBeforeRender = (renderer, _s, camera) => {
        const target = renderer.getRenderTarget();
        const height = target ? target.height : renderer.domElement.height;
        this.netMaterial.uniforms.uPixel.value = 2 / (camera.projectionMatrix.elements[5] * height);
        this.netMaterial.uniformsNeedUpdate = true;
      };
      this.group.add(mesh);
      const net = { cloth, mesh, end, knots: Int32Array.from(knots) };
      this.nets.push(net);
      this.upload(net);
    }
  }

  private upload(net: Goals['nets'][number]): void {
    const a = net.mesh.geometry.getAttribute('position') as THREE.BufferAttribute, to = a.array as Float32Array, from = net.cloth.position;
    for (let i = 0; i < net.knots.length; i++) { const k = net.knots[i] * 3; to[i * 3] = net.end * (20 + from[k]); to[i * 3 + 1] = from[k + 1]; to[i * 3 + 2] = from[k + 2]; }
    a.needsUpdate = true;
  }

  /** place of the ball in this image */
  ball(x: number, y: number, z: number): void { for (const n of this.nets) n.cloth.ball(x * n.end - 20, y, z); }

  update(dt: number, light: number, tint: THREE.Color): void {
    for (const n of this.nets) if (n.cloth.update(dt)) this.upload(n);
    (this.netMaterial.uniforms.uLight.value as THREE.Color).copy(tint).multiplyScalar(0.08 + 0.72 * light);
  }

  get moving(): boolean { return this.nets.some((n) => n.cloth.active); }

  dispose(): void { this.geometry.dispose(); this.frameMaterial.dispose(); this.netMaterial.dispose(); for (const n of this.nets) n.mesh.geometry.dispose(); }
}

/** standard material whose colour and roughness come from the vertices: goals, benches, tables, tripods */
export function varnished(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, name: 'mobilier' });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aRough;\nvarying float vRough;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRough = aRough;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vRough;').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRough;');
  };
  return m;
}
