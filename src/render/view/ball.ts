/**
 * The ball: size 3, 32 panels of slightly tacky leather in two colours, without brand. The panels, the seams and the grain are computed
 * in the shader from the direction inside the ball: sharp in a close-up of a replay, calm when the ball is twenty pixels wide.
 */
import * as THREE from 'three';
import { BALL } from '../../shared/constants';
import { clamp01, smooth } from '../../shared/math';
import type { FrameState } from '../../shared/types';

/** the picture leaves the hand for the simulation (or the opposite) in this time */
const BLEND = 0.08;
/** beyond this distance the ball was brought back by somebody: no flight through the hall */
const TELEPORT = 1.4;
const TRAIL_POINTS = 28;
/** speeds (m/s) between which the trail of light appears: 55 to 90 km/h */
const TRAIL_FROM = 15, TRAIL_FULL = 25;
const TRAIL_TIME = 0.24;

/* ---------------- 32 panels: 12 pentagons and 20 hexagons of a truncated icosahedron ---------------- */

function panels(): { normals: THREE.Vector3[]; second: number[] } {
  const phi = (1 + Math.sqrt(5)) / 2;
  const corners: THREE.Vector3[] = [];
  for (const a of [-1, 1]) for (const b of [-phi, phi]) corners.push(new THREE.Vector3(0, a, b), new THREE.Vector3(a, b, 0), new THREE.Vector3(b, 0, a));
  const normals: THREE.Vector3[] = [], second: number[] = [];
  // the sight line leaves the solid through the face with the largest (direction . normal / distance): the seams are exact
  const pentagon = 2.32743843, hexagon = 2.26728394;
  for (const c of corners) { normals.push(c.clone().normalize().divideScalar(pentagon)); second.push(0); }
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) {
    const a = corners[i], b = corners[j], c = corners[k];
    if (a.distanceTo(b) > 2.1 || b.distanceTo(c) > 2.1 || a.distanceTo(c) > 2.1) continue;
    const n = a.clone().add(b).add(c).normalize();
    normals.push(n.clone().divideScalar(hexagon));
    // the eight hexagons in the directions of the corners of a cube get the second colour: never the drawing of a football
    second.push(Math.abs(Math.abs(n.x) - Math.abs(n.y)) < 0.05 && Math.abs(Math.abs(n.y) - Math.abs(n.z)) < 0.05 ? 1 : 2);
  }
  return { normals, second };
}

export interface BallColors { main: string; second: string; line: string; }
export const BALL_COLORS: BallColors = { main: '#f4f1e8', second: '#1261a8', line: '#f2a51f' };

const BALL_HEAD = /* glsl */ `
  varying vec3 vBallDir;
  uniform vec4 uPanels[32];
  uniform vec3 uMain, uSecond, uLine;
  uniform float uBlur;
  float ballGrain(vec3 p) {
    // pebbles of the leather: a regular print, as on modern balls
    vec3 q = p * 128.0;
    return sin(q.x + sin(q.y * 0.7)) * sin(q.y + sin(q.z * 0.7)) * sin(q.z + sin(q.x * 0.7));
  }
  float ballSmudge(vec3 p) {
    return 0.5 + 0.5 * sin(p.x * 5.1 + 1.7 * sin(p.y * 4.3 + 0.6)) * sin(p.y * 6.3 + 1.3 * sin(p.z * 5.7)) * sin(p.z * 4.7 + 1.9 * sin(p.x * 6.1));
  }
`;

const BALL_COLOR = /* glsl */ `
  vec3 ballDir = normalize(vBallDir);
  float ballPixel = max(1e-5, length(fwidth(ballDir)));          // angle covered by one pixel
  float ballBest = -9.0, ballNext = -9.0;
  vec4 ballPanel = vec4(0.0), ballOther = vec4(0.0);
  for (int i = 0; i < 32; i++) {
    float v = dot(ballDir, uPanels[i].xyz);
    if (v > ballBest) { ballNext = ballBest; ballOther = ballPanel; ballBest = v; ballPanel = uPanels[i]; }
    else if (v > ballNext) { ballNext = v; ballOther = uPanels[i]; }
  }
  vec3 ballEdge = ballPanel.xyz - ballOther.xyz;
  float ballSeam = dot(ballDir, ballEdge) / length(ballEdge);     // angle to the seam
  float ballNear = 1.0 - smoothstep(0.35, 1.2, ballPixel / 0.03); // details disappear before they flicker
  float ballGroove = (1.0 - smoothstep(0.010, 0.022 + ballPixel, ballSeam)) * mix(0.25, 1.0, ballNear);
  vec3 ballTint = ballPanel.w == 1.0 ? uSecond : uMain;
  // printed line inside the white hexagons, blue heart in the pentagons
  float ballInner = smoothstep(0.052, 0.052 + max(ballPixel, 0.004), ballSeam) * (1.0 - smoothstep(0.078, 0.078 + max(ballPixel, 0.004), ballSeam));
  if (ballPanel.w == 2.0) ballTint = mix(ballTint, uLine, ballInner);
  if (ballPanel.w == 0.0) ballTint = mix(ballTint, uSecond, smoothstep(0.125, 0.125 + max(ballPixel, 0.004), ballSeam));
  float ballDirt = ballSmudge(ballDir * 1.3);
  ballTint *= mix(0.86, 1.0, ballDirt);                           // resin and floor dust
  ballTint = mix(ballTint, vec3(0.055, 0.05, 0.045), ballGroove * 0.82);
  // average colour when the exposure mixes the panels
  vec3 ballMean = mix(uMain, uSecond, 0.27) * 0.9;
  diffuseColor.rgb = mix(ballTint, ballMean, uBlur);
`;

const BALL_ROUGHNESS = /* glsl */ `
  float roughnessFactor = roughness;
  roughnessFactor = clamp(mix(0.50, 0.66, ballDirt) + ballGroove * 0.25, 0.05, 1.0);
`;

const BALL_NORMAL = /* glsl */ `
  #include <normal_fragment_maps>
  {
    // panels slightly inflated, seams sunk into the leather, grain
    vec3 dirX = dFdx(ballDir), dirY = dFdy(ballDir);
    float slope = (1.0 - smoothstep(0.0, 0.05, ballSeam)) * ballNear * (1.0 - uBlur);
    float height = -slope * slope * 0.9 + ballGrain(ballDir) * 0.045 * ballNear * (1.0 - smoothstep(0.004, 0.012, ballPixel));
    vec3 posX = dFdx(-vViewPosition), posY = dFdy(-vViewPosition);
    float hx = dFdx(height) * ${(BALL.radius * 0.03).toFixed(5)}, hy = dFdy(height) * ${(BALL.radius * 0.03).toFixed(5)};
    vec3 rx = cross(posY, normal), ry = cross(normal, posX);
    float det = dot(posX, rx);
    vec3 grad = sign(det) * (hx * rx + hy * ry);
    if (abs(det) > 1e-12) normal = normalize(abs(det) * normal - grad);
  }
`;

function ballMaterial(uniforms: Record<string, THREE.IUniform>): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.55, metalness: 0, clearcoat: 0.12, clearcoatRoughness: 0.5, envMapIntensity: 1 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBallDir;\nuniform vec3 uStretch;')
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        vBallDir = position;
        {
          // exposure of the camera: the back half stays behind, which makes a capsule along the flight
          float len = length(uStretch);
          if (len > 1e-5) {
            vec3 n = normalize(mat3(modelMatrix) * position);
            float back = 1.0 - smoothstep(-0.15, 0.15, dot(n, uStretch / len));
            transformed -= transpose(mat3(modelMatrix)) * uStretch * back;
          }
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${BALL_HEAD}`)
      .replace('#include <color_fragment>', BALL_COLOR)
      .replace('#include <roughnessmap_fragment>', BALL_ROUGHNESS)
      .replace('#include <normal_fragment_maps>', BALL_NORMAL);
  };
  material.customProgramCacheKey = () => 'sept-metres-ball';
  return material;
}

/* ---------------- trail of light ---------------- */

class Trail {
  readonly mesh: THREE.Mesh;
  private readonly points = Array.from({ length: TRAIL_POINTS }, () => ({ x: 0, y: 0, z: 0, t: -9, power: 0 }));
  private head = 0;
  private filled = 0;
  private readonly positions = new Float32Array(TRAIL_POINTS * 2 * 3);
  private readonly fades = new Float32Array(TRAIL_POINTS * 2 * 2);
  private readonly geometry = new THREE.BufferGeometry();
  readonly material: THREE.ShaderMaterial;

  constructor() {
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('fade', new THREE.BufferAttribute(this.fades, 2).setUsage(THREE.DynamicDrawUsage));
    const index: number[] = [];
    for (let i = 0; i < TRAIL_POINTS - 1; i++) { const a = i * 2; index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    this.geometry.setIndex(index);
    this.material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NormalBlending,
      uniforms: { uColor: { value: new THREE.Color('#fff3dc') } },
      vertexShader: /* glsl */ `attribute vec2 fade; varying vec2 vFade; void main() { vFade = fade; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `uniform vec3 uColor; varying vec2 vFade;
        void main() { float edge = 1.0 - vFade.y * vFade.y; float a = vFade.x * edge * edge; if (a < 0.004) discard; gl_FragColor = vec4(uColor, a); }`,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    this.mesh.name = 'ball-trail';
  }

  reset(): void { this.filled = 0; this.mesh.visible = false; }

  update(p: THREE.Vector3, power: number, time: number, camera: THREE.Vector3): void {
    const last = this.points[(this.head + TRAIL_POINTS - 1) % TRAIL_POINTS];
    if (!this.filled || time > last.t) {
      const q = this.points[this.head];
      q.x = p.x; q.y = p.y; q.z = p.z; q.t = time; q.power = power;
      this.head = (this.head + 1) % TRAIL_POINTS;
      this.filled = Math.min(TRAIL_POINTS, this.filled + 1);
    }
    let seen = false;
    const at = (i: number) => this.points[(this.head + TRAIL_POINTS - 1 - i) % TRAIL_POINTS];
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const k = Math.min(i, this.filled - 1);
      const q = at(k), next = at(Math.min(k + 1, this.filled - 1)), prev = at(Math.max(0, k - 1));
      // ribbon that faces the camera
      const tx = prev.x - next.x, ty = prev.y - next.y, tz = prev.z - next.z;
      const vx = camera.x - q.x, vy = camera.y - q.y, vz = camera.z - q.z;
      let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
      const l = Math.hypot(sx, sy, sz) || 1;
      const age = clamp01((time - q.t) / TRAIL_TIME);
      const w = (BALL.radius * 0.92 * (1 - age * 0.75)) / l;
      sx *= w; sy *= w; sz *= w;
      const alpha = i < this.filled ? q.power * (1 - age) * (1 - age) * 0.34 : 0;
      if (alpha > 0.01) seen = true;
      const o = i * 6, f = i * 4;
      this.positions[o] = q.x + sx; this.positions[o + 1] = q.y + sy; this.positions[o + 2] = q.z + sz;
      this.positions[o + 3] = q.x - sx; this.positions[o + 4] = q.y - sy; this.positions[o + 5] = q.z - sz;
      this.fades[f] = alpha; this.fades[f + 1] = 1; this.fades[f + 2] = alpha; this.fades[f + 3] = -1;
    }
    this.mesh.visible = seen;
    if (seen) { this.geometry.attributes.position.needsUpdate = true; this.geometry.attributes.fade.needsUpdate = true; }
  }

  dispose(): void { this.geometry.dispose(); this.material.dispose(); }
}

/* ---------------- ball ---------------- */

/** what the ball needs from the athletes */
export interface Holder {
  heldBall(slot: number, out: THREE.Vector3): boolean;
  /** orientation of the hand that holds the ball */
  handTurn(slot: number, out: THREE.Quaternion): boolean;
}

export class BallView {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  /** drawn centre of the ball, and its speed on the screen of the world */
  readonly position = new THREE.Vector3(0, BALL.radius, 0);
  readonly velocity = new THREE.Vector3();
  private readonly trail = new Trail();
  private readonly blob: THREE.Mesh;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly material: THREE.MeshPhysicalMaterial;
  private source = -2;
  private readonly offset = new THREE.Vector3();
  private blend = 1;
  private time = 0;
  private fresh = true;
  private readonly target = new THREE.Vector3();
  private readonly before = new THREE.Vector3();
  private readonly spin = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();
  private readonly hand = new THREE.Quaternion();
  /** orientation of the ball in the hand, taken at the catch */
  private readonly grip = new THREE.Quaternion();

  constructor(colors: BallColors = BALL_COLORS) {
    const { normals, second } = panels();
    this.uniforms = {
      uPanels: { value: normals.map((n, i) => new THREE.Vector4(n.x, n.y, n.z, second[i])) },
      uMain: { value: new THREE.Color(colors.main) }, uSecond: { value: new THREE.Color(colors.second) }, uLine: { value: new THREE.Color(colors.line) },
      uBlur: { value: 0 }, uStretch: { value: new THREE.Vector3() },
    };
    this.material = ballMaterial(this.uniforms);
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(BALL.radius, 48, 32), this.material);
    this.mesh.castShadow = true;
    this.mesh.name = 'ball';
    this.mesh.quaternion.set(0.3, 0.2, 0.1, 0.92).normalize();
    this.blob = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uAlpha: { value: 0 } },
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `uniform float uAlpha; varying vec2 vUv; void main() { float r = dot(vUv, vUv); if (r > 1.0) discard; float a = 1.0 - r; gl_FragColor = vec4(0.0, 0.0, 0.0, a * a * uAlpha); }`,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }));
    this.blob.rotation.x = -Math.PI / 2;
    this.blob.renderOrder = 1;
    this.blob.name = 'ball-shadow';
    this.group.name = 'ball-group';
    this.group.add(this.mesh, this.blob, this.trail.mesh);
  }

  /** cut to another instant: the ball takes its place at once */
  reset(): void { this.fresh = true; this.trail.reset(); }

  /**
   * `shutter`: seconds of exposure (0 = frozen image of a slow motion camera). `dt` is the time of the game between two images.
   * `trail`: the streak of light behind a hard shot, a help for the eye at full speed that has no place in slow motion.
   */
  update(frame: FrameState, people: Holder, dt: number, shutter: number, camera: THREE.Vector3, trail = true): void {
    const b = frame.ball;
    this.time += dt;
    this.before.copy(this.position);
    const held = b.owner >= 0 && b.state !== 'dribble' && people.heldBall(b.owner, this.target);
    if (!held) this.target.set(b.x, b.y, b.z);
    const source = held ? b.owner : -1;
    if (this.fresh) { this.offset.set(0, 0, 0); this.blend = 1; }
    else if (source !== this.source) {
      this.offset.subVectors(this.position, this.target);
      this.blend = this.offset.length() > TELEPORT ? 1 : 0;
    }
    const inHand = held && people.handTurn(b.owner, this.hand);
    if (inHand && (source !== this.source || this.fresh)) this.grip.copy(this.hand).invert().multiply(this.mesh.quaternion);
    this.source = source;
    this.blend = Math.min(1, this.blend + dt / BLEND);
    this.position.copy(this.target).addScaledVector(this.offset, 1 - smooth(this.blend));
    this.position.y = Math.max(BALL.radius * 0.96, this.position.y);

    if (inHand) this.mesh.quaternion.copy(this.hand).multiply(this.grip);
    else {
      this.axis.set(b.sx, b.sy, b.sz);
      const speed = this.axis.length();
      if (speed > 1e-3) this.mesh.quaternion.premultiply(this.spin.setFromAxisAngle(this.axis.divideScalar(speed), speed * dt)).normalize();
    }
    this.mesh.position.copy(this.position);

    if (held) { if (dt > 0) this.velocity.subVectors(this.position, this.before).divideScalar(dt); if (this.fresh) this.velocity.set(0, 0, 0); }
    else this.velocity.set(b.vx, b.vy, b.vz);
    const speed = this.velocity.length();
    // blur of the exposure: only from the speed where the eye sees it
    const length = held ? 0 : Math.max(0, speed * shutter - 0.02);
    (this.uniforms.uStretch.value as THREE.Vector3).copy(this.velocity).multiplyScalar(speed > 0.01 ? Math.min(length, 0.6) / speed : 0);
    const turning = Math.hypot(b.sx, b.sy, b.sz) * shutter;
    this.uniforms.uBlur.value = clamp01(Math.max(length / 0.16, held ? 0 : turning / 0.5) * 0.85);

    const h = this.position.y;
    const size = BALL.radius * 1.15 + h * 0.11;
    this.blob.position.set(this.position.x, 0.007, this.position.z);
    this.blob.scale.setScalar(size);
    (this.blob.material as THREE.ShaderMaterial).uniforms.uAlpha.value = 0.55 * clamp01(1 - h / 4.2) * (0.35 + 0.65 * clamp01(1 - h / 0.9));

    const power = trail && b.state === 'air' && b.shot ? clamp01((speed - TRAIL_FROM) / (TRAIL_FULL - TRAIL_FROM)) : 0;
    this.trail.update(this.position, power, this.time, camera);
    this.fresh = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose(); this.material.dispose(); this.blob.geometry.dispose(); (this.blob.material as THREE.Material).dispose(); this.trail.dispose();
    this.group.removeFromParent();
  }
}
