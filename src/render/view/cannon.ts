/** Hidden toy cannon: a big plastic launcher on the shoulder that does not throw, its foam balls and its puff of smoke. */
import * as THREE from 'three';
import { BALL } from '../../shared/constants';
import { clamp01 } from '../../shared/math';
import { BONE } from '../../shared/skeleton';
import type { FrameState } from '../../shared/types';

interface Bodies { bone(id: number | string, bone: number, out: THREE.Vector3): boolean; }

/** two people at most play on one device; foam balls in the air at the same time (cannon.ts of the engine) */
const PEOPLE = 4, SHELLS = 8;
const CORAL = '#f4683d', TEAL = '#0d4a55', RESIN = '#ffb81f', INK = '#0a1315';

const plastic = (color: string, roughness = 0.42) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.02 });
const UP = new THREE.Vector3(0, 1, 0);

/** built along +x, the origin rests on the shoulder */
function buildLauncher(m: Record<'coral' | 'teal' | 'resin' | 'ink', THREE.Material>, own: THREE.BufferGeometry[]): THREE.Group {
  const g = new THREE.Group();
  const along = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y = 0.1, z = 0) => {
    own.push(geometry);
    const mesh = new THREE.Mesh(geometry.rotateZ(-Math.PI / 2), material);
    mesh.position.set(x, y, z); mesh.castShadow = true;
    g.add(mesh);
    return mesh;
  };
  const box = (w: number, h: number, d: number, material: THREE.Material, x: number, y: number, z = 0, turn = 0) => {
    const geometry = new THREE.BoxGeometry(w, h, d); own.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z); mesh.rotation.z = turn; mesh.castShadow = true;
    g.add(mesh);
  };
  along(new THREE.CylinderGeometry(0.105, 0.105, 0.72, 28, 1, true), m.teal, 0.16);
  along(new THREE.CylinderGeometry(0.096, 0.096, 0.7, 28, 1, true), m.ink, 0.16);
  along(new THREE.CylinderGeometry(0.142, 0.106, 0.13, 28, 1, true), m.coral, 0.57);
  along(new THREE.TorusGeometry(0.142, 0.014, 10, 32).rotateX(Math.PI / 2), m.resin, 0.635);
  along(new THREE.TorusGeometry(0.108, 0.012, 10, 32).rotateX(Math.PI / 2), m.resin, 0.3);
  along(new THREE.TorusGeometry(0.108, 0.012, 10, 32).rotateX(Math.PI / 2), m.resin, 0.02);
  along(new THREE.CylinderGeometry(0.112, 0.125, 0.16, 28), m.coral, -0.24); // closed back
  along(new THREE.SphereGeometry(BALL.radius * 0.98, 24, 16), m.resin, 0.5);  // the next ball looks out of the mouth
  box(0.05, 0.17, 0.045, m.coral, 0.34, -0.06, 0, 0.25);                      // grip
  box(0.2, 0.035, 0.12, m.ink, -0.02, -0.01);                                 // cushion on the shoulder
  box(0.15, 0.05, 0.03, m.ink, 0.12, 0.225);                                  // sight
  return g;
}

export class CannonView {
  readonly group = new THREE.Group();
  private readonly launchers: THREE.Group[] = [];
  private readonly puffs: THREE.Mesh[] = [];
  private readonly shells: THREE.Mesh[] = [];
  private readonly own: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly shoulder = new THREE.Vector3();
  private readonly other = new THREE.Vector3();

  constructor() {
    const m = { coral: plastic(CORAL), teal: plastic(TEAL), resin: plastic(RESIN, 0.7), ink: plastic(INK, 0.8) };
    m.ink.side = THREE.DoubleSide;
    m.coral.side = THREE.DoubleSide;
    this.materials.push(...Object.values(m));
    const puff = new THREE.SphereGeometry(0.12, 16, 12), ball = new THREE.SphereGeometry(BALL.radius, 24, 16);
    this.own.push(puff, ball);
    for (let i = 0; i < PEOPLE; i++) {
      const g = buildLauncher(m, this.own), smoke = new THREE.MeshBasicMaterial({ color: '#e9eef0', transparent: true, opacity: 0, depthWrite: false });
      this.materials.push(smoke);
      const p = new THREE.Mesh(puff, smoke);
      g.add(p);
      g.visible = false;
      this.launchers.push(g); this.puffs.push(p); this.group.add(g);
    }
    for (let i = 0; i < SHELLS; i++) {
      const s = new THREE.Mesh(ball, m.resin);
      s.castShadow = true; s.visible = false;
      this.shells.push(s); this.group.add(s);
    }
    this.group.name = 'cannon-group';
  }

  update(frame: FrameState, bodies: Bodies): void {
    for (let i = 0; i < PEOPLE; i++) {
      const c = frame.cannons[i], g = this.launchers[i], p = c ? frame.players[c.slot] : null;
      g.visible = false;
      if (!c || !p || !p.on) continue;
      const left = p.hand !== 'L';
      if (!bodies.bone(c.slot, BONE[left ? 'upperarm_l' : 'upperarm_r'], this.shoulder) || !bodies.bone(c.slot, BONE[left ? 'upperarm_r' : 'upperarm_l'], this.other)) continue;
      const kick = c.heat * c.heat * c.heat, back = 0.16 * kick, cx = Math.cos(p.yaw), cz = Math.sin(p.yaw);
      // from the shoulder joint a little towards the neck, on the muscle
      g.position.copy(this.shoulder).lerp(this.other, 0.06);
      g.position.x -= cx * back; g.position.z -= cz * back;
      g.position.y += 0.075;
      g.quaternion.setFromAxisAngle(UP, -p.yaw);
      g.rotateZ(0.04 + 0.22 * kick);
      g.visible = true;
      const puff = this.puffs[i], age = 1 - c.heat;
      puff.visible = c.heat > 0.02;
      puff.position.set(0.78 + age * 0.5, 0.1 + age * 0.12, 0);
      puff.scale.setScalar(0.7 + age * 2.6);
      (puff.material as THREE.MeshBasicMaterial).opacity = 0.5 * clamp01(1 - age * 1.15);
    }
    for (let i = 0; i < SHELLS; i++) {
      const s = frame.shells[i], mesh = this.shells[i];
      mesh.visible = s !== undefined;
      if (s) mesh.position.set(s.x, s.y, s.z);
    }
  }

  dispose(): void {
    for (const g of this.own) g.dispose();
    for (const m of this.materials) m.dispose();
    this.group.removeFromParent();
  }
}
