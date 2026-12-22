/** Walls, roof, beams, air ducts and rows of projectors. */
import * as THREE from 'three';
import type { Builder, P3 } from './builder';
import { NOISE, OUTPUT } from './glsl';
import type { HallPlan } from './plan';
import type { HallUniforms } from './shared';
import { Kind } from './stands';
import { mixHex } from './theme';
import type { Theme } from './theme';

/** light of the glass of a projector, in units of the white floor */
const LAMP_LIGHT = 17;

/** straight bar with a square section between two points */
function bar(b: Builder, p: P3, q: P3, size: number): void {
  const a = new THREE.Vector3(...p), c = new THREE.Vector3(...q), d = c.clone().sub(a).normalize();
  const side = Math.abs(d.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0).cross(d).normalize(), up = d.clone().cross(side);
  side.multiplyScalar(size / 2); up.multiplyScalar(size / 2);
  const at = (v: THREE.Vector3, s: number, u: number): P3 => [v.x + side.x * s + up.x * u, v.y + side.y * s + up.y * u, v.z + side.z * s + up.z * u];
  const ring: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < 4; i++) { const [s0, u0] = ring[i], [s1, u1] = ring[(i + 1) % 4]; b.quad(at(a, s1, u1), at(a, s0, u0), at(c, s0, u0), at(c, s1, u1)); }
}

/** plane truss between two points of the same height: two chords and a zigzag */
function truss(b: Builder, p: P3, q: P3, height: number, thick: number, panel: number): void {
  const length = Math.hypot(q[0] - p[0], q[2] - p[2]), n = Math.max(2, Math.round(length / panel / 2) * 2);
  const at = (i: number, top: boolean): P3 => [p[0] + ((q[0] - p[0]) * i) / n, p[1] + (top ? height : 0), p[2] + ((q[2] - p[2]) * i) / n];
  bar(b, at(0, false), at(n, false), thick); bar(b, at(0, true), at(n, true), thick);
  for (let i = 0; i < n; i++) bar(b, at(i, i % 2 === 1), at(i + 1, i % 2 === 0), thick * 0.55);
}

export function buildRoof(b: Builder, plan: HallPlan, theme: Theme, wood: boolean): void {
  const { x0, x1, z0, z1 } = plan.walls, club = plan.style === 'club', roof = plan.roof;
  const wall = club ? mixHex(theme.wall, '#8b929c', 0.5) : theme.wall, ceiling = club ? '#595e66' : '#262a31';
  b.paint(wall, Kind.Panel);
  b.quad([x0, 0, z0], [x1, 0, z0], [x1, roof, z0], [x0, roof, z0], [0, 0, x1 - x0, roof]);
  b.quad([x1, 0, z1], [x0, 0, z1], [x0, roof, z1], [x1, roof, z1], [0, 0, x1 - x0, roof]);
  b.quad([x1, 0, z0], [x1, 0, z1], [x1, roof, z1], [x1, roof, z0], [0, 0, z1 - z0, roof]);
  b.quad([x0, 0, z1], [x0, 0, z0], [x0, roof, z0], [x0, roof, z1], [0, 0, z1 - z0, roof]);
  b.paint(ceiling, Kind.Panel).quad([x0, roof, z0], [x1, roof, z0], [x1, roof, z1], [x0, roof, z1], [0, 0, x1 - x0, z1 - z0]);

  if (club && wood) {
    // glued wood: deep beams across the court, light joists along it
    const n = Math.round((x1 - x0) / 6.2);
    b.paint('#a37a4c', Kind.Matte);
    for (let i = 1; i < n; i++) { const x = x0 + ((x1 - x0) * i) / n; b.box(x - 0.13, plan.beams, z0, x + 0.13, roof - 0.28, z1, 'zZ'); }
    b.paint('#8a6540', Kind.Matte);
    for (let k = 0; k <= 10; k++) { const z = z0 + 0.6 + ((z1 - z0 - 1.2) * k) / 10; b.box(x0, roof - 0.28, z - 0.07, x1, roof, z + 0.07, 'xXY'); }
  } else {
    const n = Math.round((x1 - x0) / (club ? 6 : 7.4)), height = roof - plan.beams - 0.3;
    b.paint(club ? '#c3c8cf' : '#565c66', Kind.Metal);
    for (let i = 1; i < n; i++) { const x = x0 + ((x1 - x0) * i) / n; truss(b, [x, plan.beams, z0], [x, plan.beams, z1], height, club ? 0.13 : 0.24, club ? 1.6 : 3.2); }
    b.paint(club ? '#aab0b8' : '#40454e', Kind.Metal);
    for (let k = 0; k <= 8; k++) { const z = z0 + 0.5 + ((z1 - z0 - 1) * k) / 8; b.box(x0, roof - 0.3, z - 0.06, x1, roof - 0.12, z + 0.06, 'xX'); }
  }
  // air ducts along the hall, above the edge of the stands
  b.paint(club ? '#b4bac2' : '#59606a', Kind.Metal);
  const duct = club ? 0.42 : 0.62;
  for (const e of [-1, 1]) {
    const y = plan.beams - duct - 0.12, z = e * (club ? 15.4 : 19.5);
    b.tube([[x0, y, z], [x1, y, z]], duct, 14);
    for (let i = 1; i < 12; i++) { const x = x0 + ((x1 - x0) * i) / 12; b.tube([[x - 0.05, y, z], [x + 0.05, y, z]], duct + 0.03, 14); }
  }
  projectors(b, plan);
}

/** bridges that carry the lamps, and the lamps: housing and glass turned to their point of the court */
function projectors(b: Builder, plan: HallPlan): void {
  const lines = new Map<number, typeof plan.lamps>();
  for (const l of plan.lamps) lines.set(l.z, [...(lines.get(l.z) ?? []), l]);
  const club = plan.style === 'club';
  for (const [z, list] of lines) {
    const y = list[0].y, a = list[0].x - 1.4, c = list[list.length - 1].x + 1.4;
    b.paint(club ? '#aeb4bc' : '#4a4f58', Kind.Metal);
    for (const e of [-0.32, 0.32]) truss(b, [a, y + 0.42, z + e], [c, y + 0.42, z + e], 0.62, 0.055, 0.8);
    for (let x = a; x <= c; x += (c - a) / 6) for (const e of [-0.32, 0.32]) bar(b, [x, y + 1.0, z + e], [x, plan.roof, z + e], 0.03);
  }
  const m = new THREE.Matrix4(), up = new THREE.Vector3(0, 0, 1), eye = new THREE.Vector3(), to = new THREE.Vector3();
  for (const l of plan.lamps) for (const e of [-0.36, 0.36]) {
    eye.set(l.x + e, l.y, l.z); to.set(l.tx + e, 0, l.tz);
    m.lookAt(eye, to, up).setPosition(eye); // -z of the lamp looks at the court
    b.place(m).paint('#16181c', Kind.Metal).box(-0.31, -0.2, -0.05, 0.31, 0.2, 0.2, 'z');
    b.quad([0.31, -0.2, -0.05], [-0.31, -0.2, -0.05], [-0.31, 0.2, -0.05], [0.31, 0.2, -0.05]);
    b.paint('#fffaf2', Kind.Light).quad([0.27, -0.165, -0.056], [-0.27, -0.165, -0.056], [-0.27, 0.165, -0.056], [0.27, 0.165, -0.056], [0, LAMP_LIGHT, 1, LAMP_LIGHT]);
  }
  b.place(null);
}

/* ------------------------------------------------------------------ */

const GLOW_VERTEX = /* glsl */ `
  attribute vec3 aLamp;
  attribute vec3 aLook;
  uniform vec2 uSize;
  varying vec2 vAt;
  varying float vPower;
  void main() {
    vec4 c = modelViewMatrix * vec4(aLamp, 1.0);
    vec3 to = cameraPosition - aLamp;
    float d = length(to), facing = dot(to / d, aLook);
    // the glass shines mostly in its axis; from the side only the lens flare of the air stays
    vPower = 0.10 + 0.90 * pow(clamp(facing, 0.0, 1.0), 2.0);
    vPower *= smoothstep(-0.05, 0.25, facing);
    float size = uSize.x + d * uSize.y;
    vAt = position.xy;
    c.xy += position.xy * size;
    c.z += 0.5;
    gl_Position = projectionMatrix * c;
  }
`;
const GLOW_FRAGMENT = /* glsl */ `
  varying vec2 vAt;
  varying float vPower;
  uniform vec3 uTint;
  uniform float uGain;
  ${NOISE}
  void main() {
    float r = length(vAt);
    if (r > 1.0) discard;
    float core = exp(-r * r * 26.0) * 0.8, veil = pow(1.0 - r, 3.0) * 0.16;
    float star = exp(-abs(vAt.y) * 46.0) * pow(1.0 - r, 2.0) * 0.30;
    gl_FragColor = vec4(uTint * (core + veil + star) * vPower * uGain, 1.0);
    ${OUTPUT}
  }
`;

/** light that the lens of the camera and the air spread around each projector */
export class LampGlow {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;

  constructor(plan: HallPlan, private readonly hall: HallUniforms) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const at: number[] = [], look: number[] = [], d = new THREE.Vector3();
    for (const l of plan.lamps) { at.push(l.x, l.y, l.z); d.set(l.tx - l.x, -l.y, l.tz - l.z).normalize(); look.push(d.x, d.y, d.z); }
    g.setAttribute('aLamp', new THREE.InstancedBufferAttribute(new Float32Array(at), 3)); g.setAttribute('aLook', new THREE.InstancedBufferAttribute(new Float32Array(look), 3));
    g.instanceCount = plan.lamps.length;
    this.material = new THREE.ShaderMaterial({
      name: 'halos', vertexShader: GLOW_VERTEX, fragmentShader: GLOW_FRAGMENT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uSize: { value: new THREE.Vector2(0.55, 0.022) }, uTint: { value: new THREE.Color(1, 0.97, 0.92) }, uGain: { value: 1 } },
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 8; this.mesh.name = 'halos';
  }

  update(gain: number): void { this.material.uniforms.uGain.value = gain * this.hall.uCourt.value; this.mesh.visible = this.hall.uCourt.value > 0.02; }
  dispose(): void { this.mesh.geometry.dispose(); this.material.dispose(); }
}
