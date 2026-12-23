/**
 * Hidden cartoon bomb: it falls nose first on a target, then a round mushroom cloud of toy smoke grows and melts away. Everything is
 * computed from the age of the bomb in the frame: the same picture online and in a replay.
 */
import * as THREE from 'three';
import { BOMB } from '../../shared/constants';
import { clamp01, lerp, smooth } from '../../shared/math';
import type { FrameState } from '../../shared/types';

const STEM = 34, CAP = 96, SKIRT = 30, PUFFS = STEM + CAP + SKIRT;
const YELLOW = '#ffb81f', INK = '#10191c', CORAL = '#f4683d';
/** what does not repeat from one puff to the next, always the same for a puff */
const own = (i: number, k: number) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
const soon = (u: number, rate: number) => 1 - Math.exp(-u * rate);

const RING = /* glsl */ `
  uniform float uAlpha, uTime, uKind; varying vec2 vP;
  float band(float d, float h) { float w = fwidth(d) + 1e-5; return 1.0 - smoothstep(h - w, h + w, abs(d)); }
  void main() {
    float r = length(vP), a = 0.0; vec3 c;
    if (uKind < 0.5) { // target
      float cut = step(0.5, fract(atan(vP.y, vP.x) / 6.2831853 * 8.0 + uTime * 0.4));
      a = max(band(r - 0.9, 0.05), max(band(r - 0.5, 0.05) * cut, band(r, 0.09)));
      c = vec3(1.0, 0.16, 0.05);
    } else if (uKind < 1.5) { // burnt floor
      a = (1.0 - smoothstep(0.25, 1.0, r + 0.09 * sin(atan(vP.y, vP.x) * 9.0) + 0.05 * sin(atan(vP.y, vP.x) * 23.0))) * 0.78;
      c = vec3(0.012, 0.012, 0.016);
    } else { // wave on the floor
      a = smoothstep(0.62, 0.97, r) * (1.0 - smoothstep(0.97, 1.0, r));
      c = vec3(2.2, 1.6, 0.9);
    }
    if (a * uAlpha < 0.004) discard;
    gl_FragColor = vec4(c, a * uAlpha);
    #include <colorspace_fragment>
  }`;

export class BombView {
  readonly group = new THREE.Group();
  /** white light over the picture, 0..1; shake of the camera in metres; how much the picture must open and turn towards the bomb */
  flash = 0;
  shake = 0;
  wide = 0;
  private readonly shell = new THREE.Group();
  private readonly smoke: THREE.InstancedMesh;
  private readonly fire: THREE.InstancedMesh;
  private readonly target: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly burnt: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly wave: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly trash: { dispose(): void }[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly at = new THREE.Vector3();
  private readonly size = new THREE.Vector3();

  constructor() {
    this.buildShell();
    const ball = this.keep(new THREE.IcosahedronGeometry(1, 2));
    this.smoke = new THREE.InstancedMesh(ball, this.keep(new THREE.MeshStandardMaterial({ color: '#e3d8c8', roughness: 1 })), PUFFS);
    this.fire = new THREE.InstancedMesh(ball, this.keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(2.1, 0.5, 0.05) })), PUFFS);
    const gray = new THREE.Color();
    for (let i = 0; i < PUFFS; i++) {
      this.smoke.setColorAt(i, gray.setScalar(lerp(0.4, 1, own(i, 5))));
      this.fire.setColorAt(i, gray.setRGB(lerp(0.32, 1, own(i, 7)), lerp(0.1, 1.15, own(i, 7) * own(i, 7)), 1));
    }
    this.smoke.castShadow = true;
    const disc = (kind: number, order: number) => {
      const mesh = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(2, 2)), this.keep(new THREE.ShaderMaterial({
        vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: RING, uniforms: { uAlpha: { value: 0 }, uTime: { value: 0 }, uKind: { value: kind } },
        transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      })));
      mesh.rotation.x = -Math.PI / 2; mesh.position.y = 0.012 + order * 0.002; mesh.renderOrder = order;
      this.group.add(mesh);
      return mesh;
    };
    this.burnt = disc(1, 1); this.target = disc(0, 2); this.wave = disc(2, 3);
    for (const mesh of [this.smoke, this.fire]) { mesh.frustumCulled = false; this.group.add(mesh); }
    this.group.add(this.shell);
    this.group.visible = false;
    this.group.name = 'bomb-group';
  }

  private keep<T extends { dispose(): void }>(x: T): T { this.trash.push(x); return x; }

  /** round and yellow, black nose, four fins; its nose is down */
  private buildShell(): void {
    const paint = (color: string, roughness = 0.35) => this.keep(new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.05 }));
    const yellow = paint(YELLOW), ink = paint(INK, 0.5), coral = paint(CORAL);
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, y = 0) => {
      const mesh = new THREE.Mesh(this.keep(geometry), material);
      mesh.position.y = y; mesh.castShadow = true;
      this.shell.add(mesh);
      return mesh;
    };
    const profile = (from: number, to: number) => {
      const list: THREE.Vector2[] = [];
      for (let i = 0; i <= 14; i++) { const t = lerp(from, to, i / 14); list.push(new THREE.Vector2(0.62 * Math.pow(Math.sin(Math.PI * Math.min(0.999, 0.02 + t * 0.86)), 0.7), t * 2.7)); }
      return new THREE.LatheGeometry(list, 32);
    };
    add(profile(0, 0.24), ink); add(profile(0.24, 0.5), yellow); add(profile(0.5, 0.58), ink); add(profile(0.58, 1), yellow);
    add(new THREE.CylinderGeometry(0.5, 0.5, 0.42, 28, 1, true), coral, 2.95).material = coral;
    coral.side = THREE.DoubleSide;
    for (let k = 0; k < 4; k++) { const f = add(new THREE.BoxGeometry(1.0, 0.75, 0.05), ink, 2.72); f.rotation.y = (k * Math.PI) / 4; }
  }

  update(frame: FrameState, calm: boolean): void {
    const b = frame.bomb;
    this.flash = this.shake = this.wide = 0;
    this.group.visible = b !== null;
    if (!b) return;
    this.group.position.set(b.x, 0, b.z);
    const fall = clamp01(b.t / BOMB.fall), u = b.t - BOMB.fall, over = u >= 0;
    this.wide = smooth(clamp01(b.t / 0.5)) * (1 - smooth(clamp01((u - 3.2) / 1.6)));

    this.shell.visible = this.target.visible = !over;
    if (!over) {
      this.shell.position.y = BOMB.height * (1 - fall * lerp(0.75, 1, fall));
      this.shell.rotation.y = b.t * 2.5;
      this.target.scale.setScalar(lerp(3.4, 1.7, fall));
      this.target.material.uniforms.uAlpha.value = clamp01(b.t * 6) * (0.75 + 0.25 * Math.sin(b.t * 22));
      this.target.material.uniforms.uTime.value = b.t;
    }
    this.smoke.visible = this.fire.visible = this.burnt.visible = over;
    this.wave.visible = over && u < 1.1;
    if (!over) return;

    const last = BOMB.gone - BOMB.fall, end = smooth(clamp01((last - u) / 1.4));
    this.flash = (calm ? 0.35 : 0.92) * Math.exp(-u * 4.5);
    this.shake = calm ? 0 : 0.42 * Math.exp(-u * 2.1);
    this.burnt.scale.setScalar(3.6 * soon(u, 9));
    this.burnt.material.uniforms.uAlpha.value = end;
    this.wave.scale.setScalar(2 + 17 * soon(u, 2.6));
    this.wave.material.uniforms.uAlpha.value = 0.75 * (1 - clamp01(u / 1.1));

    const top = 6.4 * soon(u, 1.5), wide = 0.7 + 2.1 * soon(u, 1.25), heat = 1 - clamp01(u / 3.2);
    for (let i = 0; i < PUFFS; i++) {
      const turn = own(i, 1) * Math.PI * 2 + u * 0.25;
      let r: number;
      if (i < STEM) {
        const k = (i + 0.5) / STEM, out = 0.32 + 0.55 * (1 - k) * (1 - k);
        this.at.set(Math.cos(turn + k * 9) * out, k * top, Math.sin(turn + k * 9) * out);
        r = lerp(0.8, 0.5, k) * (0.65 + 0.6 * own(i, 2));
      } else if (i < STEM + CAP) {
        // the cap rolls on itself: up in the middle, down outside
        const k = i - STEM, roll = own(k, 3) * Math.PI * 2 - u * 1.5, ring = wide * (0.62 + 0.38 * Math.cos(roll));
        this.at.set(Math.cos(turn) * ring, top + 0.5 + Math.sin(roll) * wide * 0.42 + (1 - ring / wide) * 0.8, Math.sin(turn) * ring);
        r = (0.3 + 0.25 * wide) * (0.6 + 0.75 * own(i, 2));
      } else {
        const k = (i - STEM - CAP) / SKIRT, out = 1 + 6.6 * soon(u, 1.7) * (0.8 + 0.3 * own(i, 3));
        this.at.set(Math.cos(k * Math.PI * 2) * out, 0.3, Math.sin(k * Math.PI * 2) * out);
        r = 0.95 * Math.max(0, 1 - Math.pow(u / 1.5, 2)) * (0.7 + 0.5 * own(i, 2));
      }
      // born at once, then the small ones melt first
      const life = clamp01((last - u - 0.9 * own(i, 4)) / 1.5);
      r *= Math.min(1, 0.35 + u * 4) * smooth(life);
      const grow = Math.max(r, 1e-4);
      this.smoke.setMatrixAt(i, this.m.compose(this.at, this.q, this.size.setScalar(grow * lerp(1, 0.8, heat))));
      this.fire.setMatrixAt(i, this.m.compose(this.at, this.q, this.size.setScalar(grow * lerp(0.8, 1.06, clamp01(heat * 1.25 - 0.45 * own(i, 6))))));
    }
    this.smoke.instanceMatrix.needsUpdate = this.fire.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const x of this.trash) x.dispose();
    this.smoke.dispose(); this.fire.dispose();
    this.group.removeFromParent();
  }
}
