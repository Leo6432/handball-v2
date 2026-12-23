/** The town in 3D: the place of the walk, in the shape of an `Arena` so that the view treats it like a hall. */
import * as THREE from 'three';
import type { Quality } from '../../shared/contracts';
import type { FrameState, MatchEvent } from '../../shared/types';
import { COURT_AT, GATES, PLACES, SQUARE, doorstep } from '../../town/plan';
import { ME } from '../../town/session';
import { show } from '../../town/show';
import { Goals } from '../arena/goals';
import { loadFonts } from '../arena/textures';
import { themeFor } from '../arena/theme';
import type { Arena, ArenaConfig } from '../types';
import { BallView } from '../view/ball';
import { buildLeaves, buildSigns, buildTown } from './build';
import { HAZE, SUN_COLOR, Sky, TO_SUN } from './sky';
import { townMaterial } from './surface';

/** side of the zone with shadows, m, and size of its picture */
const SHADOWS: Record<Quality, [number, number]> = { low: [54, 1024], medium: [72, 2048], high: [96, 3072], ultra: [110, 4096] };

const GLOW = {
  vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vN; varying vec3 vEye; void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vEye = cameraPosition - w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  /** column of light: strong at the floor, nothing at the top */
  fragmentShader: /* glsl */ `varying vec2 vUv; varying vec3 vN; varying vec3 vEye; uniform vec3 uColor; uniform float uTime, uPower;
    void main() { float up = 1.0 - vUv.y; float a = (pow(up, 2.6) * 0.62 + 0.5 * smoothstep(0.965, 1.0, up)) * uPower * (0.85 + 0.15 * sin(uTime * 2.4 + vUv.y * 9.0)); gl_FragColor = vec4(uColor * 1.3, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

class Town implements Arena {
  readonly group = new THREE.Group();
  readonly benchSeats: [number[][], number[][]] = [[], []];
  readonly coachSpots: [number[], number[]] = [[], []];
  private readonly sun = new THREE.DirectionalLight(SUN_COLOR, 3.5);
  private readonly sky = new Sky(46);
  private readonly material = townMaterial();
  /** light of the sky in the shadows: the walls there must not turn brown */
  private readonly shade = new THREE.HemisphereLight('#a9c4e6', '#8d7b66', 1.15);
  private readonly statue = new BallView({ main: '#e6ae3c', second: '#7c4a0e', line: '#fff0b8' });
  private light: THREE.WebGLRenderTarget | null = null;
  private goals: Goals | null = null;
  private readonly place = new THREE.Group();
  private town: THREE.Mesh | null = null;
  private signs: THREE.Mesh | null = null;
  private leaves: THREE.InstancedMesh | null = null;
  private coins: THREE.InstancedMesh<THREE.SphereGeometry, THREE.MeshPhysicalMaterial> | null = null;
  private readonly beacons: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>[] = [];
  private readonly gate = new THREE.Group();
  private readonly target = new THREE.Group();
  private readonly cross = new THREE.Group();
  private readonly time = { value: 0 };
  private wide = 96;
  private readonly m = new THREE.Matrix4();
  private readonly v = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly axisX = new THREE.Vector3(0, 1, 0).cross(TO_SUN).normalize();
  private readonly axisY = TO_SUN.clone().cross(this.axisX);

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.group.name = 'ville';
    this.sun.name = 'soleil';
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.035; this.sun.shadow.radius = 2.2;
    this.group.add(this.sky.group, this.shade, this.sun, this.sun.target, this.gate, this.target, this.cross, this.place);
  }

  get environment(): THREE.Texture | null { return this.light?.texture ?? null; }

  async load(cfg: ArenaConfig, onProgress?: (ratio: number) => void): Promise<void> {
    await loadFonts();
    onProgress?.(0.2);
    this.town = new THREE.Mesh(buildTown(), this.material);
    this.town.castShadow = this.town.receiveShadow = true; this.town.name = 'maisons'; this.town.frustumCulled = false;
    onProgress?.(0.6);
    this.leaves = buildLeaves(); this.leaves.castShadow = this.leaves.receiveShadow = true; this.leaves.frustumCulled = false;
    this.signs = buildSigns(`'Archivo Variable', 'Archivo Narrow', sans-serif`);
    this.group.add(this.town, this.leaves, this.signs);

    this.goals = new Goals(themeFor(cfg));
    this.place.position.set(COURT_AT.x, 0, COURT_AT.z);
    this.place.add(this.goals.group);

    // the golden ball of the square
    const ball = this.statue.mesh, gold = ball.material as THREE.MeshPhysicalMaterial;
    gold.metalness = 0.92; gold.roughness = 0.3; ball.scale.setScalar(1.55 / 0.0945); ball.position.set(0, 3.75, 0); ball.removeFromParent(); ball.receiveShadow = true;
    this.group.add(ball);

    this.coins = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 20, 14), new THREE.MeshPhysicalMaterial({ color: '#ffbf3a', metalness: 0.85, roughness: 0.24, emissive: '#ff9a12', emissiveIntensity: 0.55 }), Math.max(1, show.coins.length));
    this.coins.castShadow = true; this.coins.frustumCulled = false; this.coins.name = 'ballons dorés';
    this.group.add(this.coins);

    const column = new THREE.CylinderGeometry(0.95, 0.95, 2.4, 40, 1, true).translate(0, 1.2, 0);
    PLACES.forEach((p) => {
      const mesh = new THREE.Mesh(column, new THREE.ShaderMaterial({ ...GLOW, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uColor: { value: new THREE.Color(p.open ? '#7fe0c4' : '#ffb81f') }, uTime: this.time, uPower: { value: 1 } } }));
      const [x, z] = doorstep(p);
      mesh.position.set(x, 0, z); mesh.renderOrder = 4; mesh.name = `repère ${p.id}`;
      this.beacons.push(mesh); this.group.add(mesh);
    });

    /* gate of the race: two poles and an arch */
    const glow = new THREE.MeshStandardMaterial({ color: '#ffb81f', emissive: '#ffa21a', emissiveIntensity: 1.6, roughness: 0.4 });
    const arch = new THREE.Mesh(new THREE.TorusGeometry(2.5, 0.09, 12, 48, Math.PI), glow); arch.position.y = 0.6; arch.castShadow = true;
    const pole = new THREE.CylinderGeometry(0.09, 0.09, 0.6, 12).translate(0, 0.3, 0), left = new THREE.Mesh(pole, glow), right = new THREE.Mesh(pole, glow);
    left.position.x = -2.5; right.position.x = 2.5;
    const curtain = new THREE.Mesh(new THREE.CylinderGeometry(2.45, 2.45, 2.2, 40, 1, true).translate(0, 1.1, 0), new THREE.ShaderMaterial({ ...GLOW, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uColor: { value: new THREE.Color('#ffb81f') }, uTime: this.time, uPower: { value: 0.7 } } }));
    this.gate.add(arch, left, right, curtain); this.gate.visible = false;

    /* target in the goal: three rings of cloth */
    [['#dd5229', 0.4], ['#fff8ec', 0.27], ['#dd5229', 0.13]].forEach(([c, r], i) => { const d = new THREE.Mesh(new THREE.CylinderGeometry(r as number, r as number, 0.03, 40), new THREE.MeshStandardMaterial({ color: c as string, roughness: 0.7, emissive: c as string, emissiveIntensity: 0.25 })); d.rotation.z = Math.PI / 2; d.position.x = -i * 0.012; d.castShadow = i === 0; this.target.add(d); });
    this.target.visible = false;
    /* point aimed at */
    const line = new THREE.MeshBasicMaterial({ color: '#ffb81f', depthTest: false, transparent: true });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.016, 8, 40), line), dot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 8), line); ring.renderOrder = dot.renderOrder = 6;
    ring.rotation.y = Math.PI / 2; this.cross.add(ring, dot); this.cross.visible = false;

    this.photo();
    onProgress?.(1);
  }

  /** picture of the town from the square: the light that comes from everywhere */
  private photo(): void {
    const { renderer } = this, scene = new THREE.Scene(), old = renderer.toneMapping, auto = renderer.shadowMap.autoUpdate, generator = new THREE.PMREMGenerator(renderer);
    const hidden = [...this.beacons, this.coins!, this.place].filter((o) => o.visible);
    for (const o of hidden) o.visible = false;
    scene.add(this.group); this.sky.photo(true);
    renderer.toneMapping = THREE.NoToneMapping; renderer.shadowMap.autoUpdate = false;
    this.light = generator.fromScene(scene, 0, 0.2, 400, { size: 256, position: new THREE.Vector3(9, 5, 9) } as never);
    renderer.toneMapping = old; renderer.shadowMap.autoUpdate = auto || true;
    generator.dispose(); this.sky.photo(false); scene.remove(this.group);
    for (const o of hidden) o.visible = true;
  }

  update(frame: FrameState, _events: readonly MatchEvent[], dt: number, camera: THREE.PerspectiveCamera): void {
    const t = (this.time.value += dt);
    this.sky.update(dt);
    this.goals?.update(dt, 1, SUN_COLOR);
    this.statue.mesh.rotation.y = t * 0.12;
    const { coins, m, v, q, s } = this;
    if (coins) {
      show.coins.forEach((c, i) => { m.compose(v.set(c.x, 0.95 + Math.sin(t * 2 + i) * 0.08, c.z), q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, t * 1.6 + i), s.setScalar(c.on ? 1 : 0)); coins.setMatrixAt(i, m); });
      coins.instanceMatrix.needsUpdate = true;
    }
    const me = frame.players[ME], busy = show.gate >= 0 || show.target !== null;
    this.beacons.forEach((b) => { b.visible = !busy; const near = Math.hypot(b.position.x - me.x, b.position.z - me.z), p = b.material.uniforms.uPower; p.value += ((near < 2.6 ? 0.28 : 1) - p.value) * Math.min(1, dt * 6); });
    this.gate.visible = show.gate >= 0;
    if (show.gate >= 0) {
      const [x, z] = GATES[show.gate], [px, pz] = show.gate ? GATES[show.gate - 1] : [0, 20];
      this.gate.position.set(x, 0, z); this.gate.rotation.y = Math.atan2(x - px, z - pz);
    }
    const g = show.target;
    this.target.visible = g !== null;
    if (g) { this.target.position.set(COURT_AT.x + g.x - 0.12 * Math.sign(g.x) + g.hit * 0.7, g.y, COURT_AT.z + g.z); this.target.scale.setScalar(g.hit > 0 ? Math.max(0.01, 1 + g.hit * 0.5 - g.hit * g.hit * 1.4) : 1); this.target.rotation.x = g.hit * 5; }
    const a = show.aim;
    this.cross.visible = a !== null;
    if (a) this.cross.position.set(COURT_AT.x + a.x - 0.05 * Math.sign(a.x), a.y, COURT_AT.z + a.z);

    /* the shadows follow the camera, by whole points of their picture so that they never swim */
    const size = this.wide, step = size / this.sun.shadow.mapSize.x, e = camera.matrixWorld.elements, l = Math.hypot(e[8], e[10]) || 1, ahead = size * 0.34;
    v.set(e[12] - (e[8] / l) * ahead, 0, e[14] - (e[10] / l) * ahead);
    const r = Math.round(v.dot(this.axisX) / step) * step, u = Math.round(v.dot(this.axisY) / step) * step, d = v.dot(TO_SUN);
    this.sun.target.position.set(0, 0, 0).addScaledVector(this.axisX, r).addScaledVector(this.axisY, u).addScaledVector(TO_SUN, d);
    this.sun.position.copy(this.sun.target.position).addScaledVector(TO_SUN, 90);
  }

  touchNet(x: number, y: number, z: number): void { this.goals?.ball(x - COURT_AT.x, y, z - COURT_AT.z); }
  prepare(): void { this.renderer.shadowMap.autoUpdate = true; }

  setQuality(q: Quality): void {
    const [wide, map] = SHADOWS[q], c = this.sun.shadow.camera;
    this.wide = wide;
    c.left = c.bottom = -wide / 2; c.right = c.top = wide / 2; c.near = 1; c.far = 190; c.updateProjectionMatrix();
    if (this.sun.shadow.mapSize.x !== map) { this.sun.shadow.mapSize.set(map, map); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
  }

  dispose(): void {
    this.light?.dispose(); this.sun.shadow.map?.dispose(); this.sun.dispose(); this.sky.dispose(); this.goals?.dispose(); this.statue.dispose();
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      for (const k of [mesh.material].flat()) { const map = (k as THREE.MeshStandardMaterial).map; map?.dispose(); k.dispose(); }
      (o as THREE.InstancedMesh).isInstancedMesh && (o as THREE.InstancedMesh).dispose();
    });
  }
}

export const haze = () => new THREE.Fog(HAZE, 45, 420);
export function createTown(renderer: THREE.WebGLRenderer): Arena { return new Town(renderer); }
export { SQUARE };
