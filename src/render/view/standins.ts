/** Temporary bodies, hall and post-processing used while the real modules are being built. */
import * as THREE from 'three';
import { BALL, COURT, GOAL, REF_HEIGHT } from '../../shared/constants';
import { arcPoint } from '../../shared/court';
import { BONE, BONE_COUNT, BONE_NAMES, BONE_PARENT, REF_BONES, SKIN_BONES, TWIST_BONES } from '../../shared/skeleton';
import type { Hand, PlayerFrame } from '../../shared/types';
import type { Animator, AnimatorFactory, Arena, Character, CharacterFactory, PostFx, Rig } from '../types';

export function standInArena(): Arena {
  const group = new THREE.Group();
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 1200;
  const g = c.getContext('2d')!;
  const sx = 2048 / 50, sz = 1200 / 29.3;
  const X = (x: number) => (x + 25) * sx, Z = (z: number) => (z + 14.65) * sz;
  g.fillStyle = '#1d3f73'; g.fillRect(0, 0, 2048, 1200);
  g.fillStyle = '#2f77b8'; g.fillRect(X(-20), Z(-10), 40 * sx, 20 * sz);
  for (const end of [-1, 1]) {
    g.fillStyle = '#e07b39'; g.beginPath();
    for (let i = 0; i <= 60; i++) { const p = arcPoint(end, 6, -1 + i / 30); g.lineTo(X(p.x), Z(p.z)); }
    g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 2.6; g.stroke();
    g.setLineDash([6, 6]); g.beginPath();
    for (let i = 0; i <= 80; i++) { const p = arcPoint(end, 9, -1 + i / 40); if (Math.abs(p.z) <= 10) g.lineTo(X(p.x), Z(p.z)); }
    g.stroke(); g.setLineDash([]);
    g.beginPath(); g.moveTo(X(end * 13), Z(-0.5)); g.lineTo(X(end * 13), Z(0.5)); g.stroke();
  }
  g.strokeRect(X(-20), Z(-10), 40 * sx, 20 * sz);
  g.beginPath(); g.moveTo(X(0), Z(-10)); g.lineTo(X(0), Z(10)); g.stroke();
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(50, 29.3), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; group.add(floor);
  const post = new THREE.MeshStandardMaterial({ color: '#d33', roughness: 0.4 });
  const net = new THREE.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0.18, side: THREE.DoubleSide });
  for (const end of [-1, 1]) {
    const x = end * 20;
    for (const z of [-1, 1]) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.08, 0.08), post); m.position.set(x, 1.04, z * (GOAL.halfWidth + 0.04)); m.castShadow = true; group.add(m); }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 3.16), post); bar.position.set(x, 2.04, 0); bar.castShadow = true; group.add(bar);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(3, 2.1), net); back.position.set(x + end, 1, 0); back.rotation.y = Math.PI / 2; group.add(back);
  }
  const dark = new THREE.MeshStandardMaterial({ color: '#20242e', roughness: 1 });
  const board = new THREE.MeshStandardMaterial({ color: '#0c2f55', roughness: 0.6 });
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); group.add(b); };
  box(48, 0.9, 0.2, 0, 0.45, -12.4, board); box(0.2, 0.9, 24, 23.2, 0.45, 0, board); box(0.2, 0.9, 24, -23.2, 0.45, 0, board);
  for (let i = 0; i < 12; i++) { box(60, 0.6, 1, 0, 0.5 + i * 0.55, -14 - i, dark); box(60, 0.6, 1, 0, 0.5 + i * 0.55, 14.5 + i, dark); }
  for (let i = 0; i < 10; i++) for (const e of [-1, 1]) box(1, 0.6, 30, e * (25 + i), 0.5 + i * 0.55, 0, dark);
  const hemi = new THREE.HemisphereLight('#dfe9ff', '#3a3f4a', 1.6);
  const sun = new THREE.DirectionalLight('#fff', 2.4); sun.position.set(6, 22, 8); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 14, bottom: -14, near: 5, far: 40 });
  group.add(hemi, sun);
  const seats = (e: number) => Array.from({ length: 12 }, (_, i) => [e * (4.6 + i * 0.62), 0.42, 12, -Math.PI / 2]);
  return {
    group, environment: null, benchSeats: [seats(-1), seats(1)], coachSpots: [[-3.9, 0, 11, -Math.PI / 2], [3.9, 0, 11, -Math.PI / 2]],
    async load() {}, update() {}, touchNet() {}, prepare() {}, setQuality() {}, dispose() {},
  };
}

export function standInPost(renderer: THREE.WebGLRenderer): PostFx {
  return {
    render(scene, camera) { renderer.setRenderTarget(null); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.render(scene, camera); },
    setSize(w, h, r) { renderer.setPixelRatio(r); renderer.setSize(w, h, false); }, setQuality() {}, setFocus() {}, dispose() {},
  };
}

const WIDTH: Record<string, number> = { pelvis: 0.3, spine_01: 0.26, spine_02: 0.28, spine_03: 0.36, head: 0.17, thigh_l: 0.15, thigh_r: 0.15, calf_l: 0.11, calf_r: 0.11, upperarm_l: 0.1, upperarm_r: 0.1, lowerarm_l: 0.08, lowerarm_r: 0.08 };

export function standInFactory(): CharacterFactory {
  return {
    async load() {},
    create(spec): Character {
      const height = spec.data.height / 100, scale = height / REF_HEIGHT;
      const rest = new Float32Array(BONE_COUNT * 3), end = new Float32Array(BONE_COUNT * 3);
      REF_BONES.forEach((b, i) => { for (let k = 0; k < 3; k++) { rest[i * 3 + k] = b.pos[k] * scale; end[i * 3 + k] = b.end[k] * scale; } });
      const bones = new Float32Array(SKIN_BONES.length * 16);
      const group = new THREE.Group();
      const kit = new THREE.MeshStandardMaterial({ color: spec.kit.shirt, roughness: 0.8 });
      const shorts = new THREE.MeshStandardMaterial({ color: spec.kit.shorts, roughness: 0.8 });
      const skin = new THREE.MeshStandardMaterial({ color: '#c58f6f', roughness: 0.7 });
      const parts: { mesh: THREE.Mesh; bone: number }[] = [];
      for (let i = 0; i < 22; i++) {
        const name = BONE_NAMES[i];
        const a = new THREE.Vector3().fromArray(rest, i * 3), b = new THREE.Vector3().fromArray(end, i * 3);
        const len = Math.max(0.06, a.distanceTo(b)), w = WIDTH[name] ?? 0.09;
        const geo = new THREE.BoxGeometry(w, len, Math.min(w, 0.2));
        geo.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize())));
        geo.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
        const m = /spine|pelvis|clavicle|upperarm/.test(name) ? kit : /thigh/.test(name) ? shorts : skin;
        const mesh = new THREE.Mesh(geo, m); mesh.castShadow = true; mesh.matrixAutoUpdate = false; mesh.frustumCulled = false;
        group.add(mesh); parts.push({ mesh, bone: i });
      }
      const rig: Rig = { rest, end, height, scale };
      return {
        spec, object: group, rig, bones,
        update() { for (const p of parts) p.mesh.matrix.fromArray(bones, p.bone * 16); },
        setLod() {}, setExpression() {}, setEffort() {}, setSpec() {},
        setVisible(v) { group.visible = v; }, dispose() { for (const p of parts) p.mesh.geometry.dispose(); },
      };
    },
    async portrait() { return 'data:,'; },
    setQuality() {}, dispose() {},
  };
}

export const standInAnimations = async (): Promise<AnimatorFactory> => (rig: Rig, hand: Hand): Animator => {
  const pos = Array.from({ length: BONE_COUNT }, () => new THREE.Vector3());
  const rot = Array.from({ length: BONE_COUNT }, () => new THREE.Quaternion());
  const local = new Map<number, THREE.Quaternion>();
  const m = new THREE.Matrix4(), t = new THREE.Matrix4(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  let phase = 0, held = false;
  const e = new THREE.Euler();
  const set = (name: string, x: number, y = 0, z = 0) => local.set(BONE[name], new THREE.Quaternion().setFromEuler(e.set(x, y, z)));
  const write = (x: number, y: number, z: number, yaw: number, bones: Float32Array) => {
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2 - yaw);
    for (let i = 0; i < BONE_COUNT; i++) {
      const parent = BONE_PARENT[i], q = local.get(i);
      if (parent < 0) { rot[i].copy(turn); pos[i].fromArray(rig.rest, i * 3).applyQuaternion(turn).add(v.set(x, y, z)); }
      else { rot[i].copy(rot[parent]); pos[i].fromArray(rig.rest, i * 3).sub(v.fromArray(rig.rest, parent * 3)).applyQuaternion(rot[parent]).add(pos[parent]); }
      if (q) rot[i].multiply(q);
      m.compose(pos[i], rot[i], one); t.makeTranslation(-rig.rest[i * 3], -rig.rest[i * 3 + 1], -rig.rest[i * 3 + 2]);
      m.multiply(t).toArray(bones, i * 16);
    }
    TWIST_BONES.forEach((tw, k) => bones.copyWithin((BONE_COUNT + k) * 16, BONE[tw.of] * 16, BONE[tw.of] * 16 + 16));
  };
  const run = (speed: number, dt: number) => {
    phase += speed * dt * 2.2;
    const a = Math.min(0.75, speed * 0.12), s = Math.sin(phase);
    local.clear();
    set('thigh_l', -s * a - a * 0.2); set('thigh_r', s * a - a * 0.2); set('calf_l', Math.max(0, -Math.cos(phase)) * a * 1.6 + 0.05); set('calf_r', Math.max(0, Math.cos(phase)) * a * 1.6 + 0.05);
    set('upperarm_l', s * a, 0, -0.65); set('upperarm_r', -s * a, 0, 0.65); set('lowerarm_l', -0.4 - a); set('lowerarm_r', -0.4 - a); set('spine_01', a * 0.2);
  };
  const strikes: { x: number; z: number; strength: number }[] = [];
  return {
    update(p: PlayerFrame, _c, dt, bones) {
      run(Math.hypot(p.vx, p.vz), dt);
      if (p.act === 11 || p.act === 30) { const n = hand === 'R' ? 'r' : 'l', sg = hand === 'R' ? 1 : -1; set(`upperarm_${n}`, p.actT < p.actKey ? 0.6 : -1.2, 0, sg * -1.6); set(`lowerarm_${n}`, -0.5); }
      else if (p.act === 60) { set('upperarm_l', 0, 0, 1.7); set('upperarm_r', 0, 0, -1.7); }
      held = p.ball;
      if (held && p.act !== 11) { const n = hand === 'R' ? 'r' : 'l'; set(`upperarm_${n}`, -0.6, 0, hand === 'R' ? 0.6 : -0.6); set(`lowerarm_${n}`, -1.2); }
      write(p.x, p.y, p.z, p.yaw, bones);
    },
    updateReferee(r, _c, dt, bones) { run(Math.hypot(r.vx, r.vz), dt); write(r.x, 0, r.z, r.yaw, bones); },
    playClip(name, x, y, z, yaw, _dt, bones) {
      run(0, 0);
      if (name.startsWith('sit')) { set('thigh_l', -1.5); set('thigh_r', -1.5); set('calf_l', 1.5); set('calf_r', 1.5); y -= 0.55; }
      write(x, y, z, yaw, bones);
    },
    heldBall(out) { if (!held) return false; const h = BONE[hand === 'R' ? 'middle_01_r' : 'middle_01_l']; out.copy(pos[h]).add(v.set(0, -0.02, 0).applyQuaternion(rot[h])); return true; },
    bonePosition(i, out) { return out.copy(pos[i]); },
    footStrikes: strikes, reset() { phase = 0; },
  };
};
void BALL; void COURT;
