/**
 * Drawn helps of the game, on the floor and in the goal: ring under each athlete played by a human, mark of the probable receiver, aiming
 * reticle, place of a restart. All are thin, keep a dark edge to be readable on any colour of floor, and disappear in the cinematics.
 */
import * as THREE from 'three';
import { COURT, GOAL } from '../../shared/constants';
import { clamp, clamp01, damp, dampAngle, segmentDistance, wrapAngle } from '../../shared/math';
import { isPass, isShot } from '../../shared/actions';
import { Phase, Stance } from '../../shared/types';
import type { FrameState, PlayerFrame } from '../../shared/types';
import type { LocalPlayer } from './cameras';

/** one colour per controller: also told apart by people who do not see red and green */
export const CONTROLLER_COLORS = ['#ff6a4d', '#36c5ff', '#ffc933', '#b78bff'] as const;
export const controllerColor = (controller: number) => CONTROLLER_COLORS[((controller % 4) + 4) % 4];

const FLOOR_VERTEX = /* glsl */ `varying vec2 vP; uniform float uExtent; void main() { vP = position.xy * uExtent; gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy * uExtent, 0.0, 1.0); }`;

/** distance fields: every line keeps at least one pixel, whatever the distance of the camera */
const COMMON = /* glsl */ `
  uniform vec3 uColor; uniform float uAlpha; uniform float uTime; varying vec2 vP;
  float band(float d, float half_) { float w = fwidth(d) + 1e-5; return 1.0 - smoothstep(max(half_, w * 0.45) - w * 0.5, max(half_, w * 0.45) + w * 0.5, abs(d)); }
  // line whose width follows the picture: about 4 pixels, never a thick band when the camera is close
  float fine(float d, float most) { return band(d, clamp(fwidth(d) * 2.3, most * 0.36, most)); }
  float fill(float d) { float w = fwidth(d) + 1e-5; return 1.0 - smoothstep(-w * 0.5, w * 0.5, d); }
  vec4 over(vec4 top, vec4 under) { float a = top.a + under.a * (1.0 - top.a); return vec4((top.rgb * top.a + under.rgb * under.a * (1.0 - top.a)) / max(a, 1e-4), a); }
`;

const RING_FRAGMENT = /* glsl */ `${COMMON}
  uniform float uCharge; uniform float uBall; uniform vec2 uAim;
  void main() {
    float r = length(vP);
    float ring = fine(r - 0.46, 0.026);
    // soft dark edge under everything: readable on orange, blue or white floor
    float shade = (1.0 - smoothstep(0.0, 0.13, abs(r - 0.47))) * 0.42;
    float glow = (1.0 - smoothstep(0.1, 0.46, r)) * 0.05 + smoothstep(0.2, 0.46, r) * (1.0 - step(0.46, r)) * (0.10 + 0.16 * uBall);
    vec4 c = vec4(uColor, ring);
    c = over(vec4(vec3(1.0), fine(r - 0.418, 0.008) * 0.85), c);
    // small arrow in front: direction of the athlete
    float along = dot(vP, uAim), side = abs(dot(vP, vec2(-uAim.y, uAim.x)));
    float tip = max(side - (0.74 - along) * 0.62, 0.575 - along);
    c = over(vec4(uColor, fill(tip)), c);
    c = over(c, vec4(uColor, glow));
    // loading of the shot: arc that closes around the ring
    if (uCharge > 0.0) {
      float a = atan(dot(vP, vec2(-uAim.y, uAim.x)), -along) / 6.2831853 + 0.5;
      float side2 = abs(a - 0.5) * 2.0;
      float arc = fine(r - 0.53, 0.03) * step(1.0 - uCharge, side2);
      c = over(vec4(mix(vec3(1.0), vec3(1.0, 0.32, 0.2), smoothstep(0.8, 1.0, uCharge)), arc), c);
    }
    c = over(c, vec4(0.0, 0.0, 0.0, shade));
    if (c.a < 0.004) discard;
    gl_FragColor = vec4(c.rgb, c.a * uAlpha);
    #include <colorspace_fragment>
  }`;

const RECEIVER_FRAGMENT = /* glsl */ `${COMMON}
  void main() {
    float r = length(vP), a = atan(vP.y, vP.x);
    float cut = smoothstep(0.18, 0.26, abs(fract((a / 6.2831853 + uTime * 0.12) * 4.0) - 0.5));
    vec4 c = vec4(mix(uColor, vec3(1.0), 0.55), fine(r - 0.4, 0.02) * (1.0 - cut) + fill(r - 0.075) * 0.9);
    c = over(c, vec4(0.0, 0.0, 0.0, (1.0 - smoothstep(0.0, 0.09, abs(r - 0.4))) * 0.3 + (1.0 - smoothstep(0.05, 0.15, r)) * 0.3));
    if (c.a < 0.004) discard;
    gl_FragColor = vec4(c.rgb, c.a * uAlpha);
    #include <colorspace_fragment>
  }`;

const SPOT_FRAGMENT = /* glsl */ `${COMMON}
  void main() {
    float r = length(vP);
    float wave = fract(uTime * 0.55);
    float x = max(abs(abs(vP.x) - abs(vP.y)) * 0.7071 - 0.022, r - 0.13);
    vec4 c = vec4(uColor, max(fill(x), band(r - 0.26, 0.012) * 0.9));
    c = over(c, vec4(uColor, band(r - 0.26 - wave * 0.3, 0.008) * (1.0 - wave) * 0.7));
    c = over(c, vec4(0.0, 0.0, 0.0, (1.0 - smoothstep(0.12, 0.36, r)) * 0.32));
    if (c.a < 0.004) discard;
    gl_FragColor = vec4(c.rgb, c.a * uAlpha);
    #include <colorspace_fragment>
  }`;

const FOE_FRAGMENT = /* glsl */ `${COMMON}
  void main() {
    float r = length(vP);
    vec2 q = abs(vP);
    float ticks = max(min(q.x, q.y) - 0.03, max(0.42 - max(q.x, q.y), max(q.x, q.y) - 0.76));
    vec4 c = vec4(uColor, max(band(r - 0.58, 0.035), fill(ticks)));
    c = over(c, vec4(0.0, 0.0, 0.0, (1.0 - smoothstep(0.03, 0.14, abs(r - 0.58))) * 0.45));
    if (c.a < 0.004) discard;
    gl_FragColor = vec4(c.rgb, c.a * uAlpha);
    #include <colorspace_fragment>
  }`;

const RETICLE_FRAGMENT = /* glsl */ `${COMMON}
  uniform float uCharge;
  void main() {
    float r = length(vP);
    float size = 0.2 - 0.07 * uCharge;
    vec2 q = abs(vP);
    float ticks = max(min(q.x, q.y) - 0.011, max(size - 0.045 - max(q.x, q.y), max(q.x, q.y) - size - 0.055));
    vec4 c = vec4(vec3(1.0), max(band(r - size, 0.011), fill(ticks)));
    float a = atan(vP.x, vP.y) / 6.2831853 + 0.5;
    c = over(vec4(uColor, band(r - size - 0.036, 0.017) * step(1.0 - uCharge, abs(a - 0.5) * 2.0)), c);
    c = over(vec4(uColor, fill(r - 0.024)), c);
    c = over(c, vec4(0.0, 0.0, 0.0, (1.0 - smoothstep(0.0, 0.05, abs(r - size))) * 0.4 + (1.0 - smoothstep(0.02, 0.06, r)) * 0.35));
    if (c.a < 0.004) discard;
    gl_FragColor = vec4(c.rgb, c.a * uAlpha);
    #include <colorspace_fragment>
  }`;

const quad = new THREE.PlaneGeometry(2, 2);

class Mark {
  readonly mesh: THREE.Mesh;
  readonly uniforms: Record<string, THREE.IUniform>;
  /** 0..1, moves smoothly: nothing appears or disappears brutally */
  alpha = 0;
  constructor(fragment: string, extent: number, order: number, through: boolean) {
    this.uniforms = {
      uColor: { value: new THREE.Color() }, uAlpha: { value: 0 }, uTime: { value: 0 }, uExtent: { value: extent }, uCharge: { value: 0 }, uBall: { value: 0 },
      uAim: { value: new THREE.Vector2(1, 0) },
    };
    const material = new THREE.ShaderMaterial({
      vertexShader: FLOOR_VERTEX, fragmentShader: fragment, uniforms: this.uniforms, transparent: true, depthWrite: false, depthTest: !through, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: through ? THREE.DoubleSide : THREE.FrontSide,
    });
    this.mesh = new THREE.Mesh(quad, material);
    this.mesh.renderOrder = order;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }
  show(target: number, dt: number, time: number, rate = 14): void {
    this.alpha = damp(this.alpha, target, rate, dt);
    if (this.alpha < 0.01 && target === 0) this.alpha = 0;
    this.mesh.visible = this.alpha > 0;
    this.uniforms.uAlpha.value = this.alpha;
    this.uniforms.uTime.value = time;
  }
  dispose(): void { (this.mesh.material as THREE.Material).dispose(); }
}

/** state of an athlete played on this device, for the arrow at the edge of the picture */
export interface Tracked { controller: number; slot: number; color: string; x: number; y: number; z: number; }

interface HumanMarks {
  controller: number;
  ring: Mark;
  /** same ring, very light, seen through the bodies in front of it */
  ghost: Mark;
  receiver: Mark;
  reticle: Mark;
  /** toy cannon: the opponent it is aimed at */
  foe: Mark;
  foeSlot: number;
  aim: number;
  aimZ: number;
  aimY: number;
  receiverSlot: number;
}

/**
 * Athlete who would receive a pass now, with the rule of the engine (choosePass in src/sim/human.ts): the team mate closest to the
 * direction of the stick, preferably at 6 m, away from the arms of the defenders. -1 when the stick is released: the assistance of the
 * engine will choose then, and a mark that guesses would lie to the player.
 */
export function probableReceiver(frame: FrameState, holder: PlayerFrame, stick: { x: number; z: number } | null = null): number {
  let best = -1;
  if (isPass(holder.act) && holder.actT < holder.actKey) {
    let near = 2.2;
    for (const p of frame.players) if (p.on && p.side === holder.side && p.slot !== holder.slot) {
      const d = Math.hypot(p.x - holder.tx, p.z - holder.tz);
      if (d < near) { near = d; best = p.slot; }
    }
    return best;
  }
  const wx = stick?.x ?? holder.wx, wz = stick?.z ?? holder.wz;
  if (Math.hypot(wx, wz) < 0.3) return -1;
  const wish = Math.atan2(wz, wx);
  let cost = Infinity;
  for (const p of frame.players) {
    if (!p.on || p.side !== holder.side || p.slot === holder.slot || p.stance === Stance.Leaving) continue;
    const dx = p.x - holder.x, dz = p.z - holder.z, d = Math.hypot(dx, dz), off = Math.abs(wrapAngle(Math.atan2(dz, dx) - wish));
    if (d < 1 || off > 1.2) continue;
    let risk = 0;
    for (const q of frame.players) {
      if (!q.on || q.side === holder.side) continue;
      const s = segmentDistance(q.x, q.z, holder.x, holder.z, p.x, p.z);
      if (s.t > 0.08) risk = Math.max(risk, clamp01((1.1 - s.d) / 0.8));
    }
    const c = off * 2.2 + Math.abs(d - 6) * 0.05 + risk * 0.5;
    if (c < cost) { cost = c; best = p.slot; }
  }
  return best;
}

export class Markers {
  readonly group = new THREE.Group();
  readonly tracked: Tracked[] = [];
  /** real sticks of the humans of this device, in world axes, when the caller gives them; otherwise read from the athletes */
  sticks: readonly ({ x: number; z: number } | null)[] | null = null;
  private readonly humans: HumanMarks[] = [];
  private readonly spot = new Mark(SPOT_FRAGMENT, 0.62, 3, false);
  private time = 0;

  constructor() {
    this.group.name = 'markers';
    this.spot.mesh.rotation.x = -Math.PI / 2;
    (this.spot.uniforms.uColor.value as THREE.Color).set('#ffd257');
    this.group.add(this.spot.mesh);
  }

  setLocals(locals: readonly LocalPlayer[]): void {
    for (const h of this.humans) for (const m of [h.ring, h.ghost, h.receiver, h.reticle, h.foe]) { this.group.remove(m.mesh); m.dispose(); }
    this.humans.length = 0;
    for (const l of locals) {
      const h: HumanMarks = {
        controller: l.controller, ring: new Mark(RING_FRAGMENT, 0.8, 4, false), ghost: new Mark(RING_FRAGMENT, 0.8, 3, true),
        receiver: new Mark(RECEIVER_FRAGMENT, 0.56, 4, false), reticle: new Mark(RETICLE_FRAGMENT, 0.34, 20, true),
        foe: new Mark(FOE_FRAGMENT, 0.9, 5, true), foeSlot: -1,
        aim: 0, aimZ: 0, aimY: 1, receiverSlot: -1,
      };
      for (const m of [h.ring, h.ghost, h.receiver, h.foe]) m.mesh.rotation.x = -Math.PI / 2;
      (h.foe.uniforms.uColor.value as THREE.Color).set('#ffb81f');
      this.group.add(h.foe.mesh);
      for (const m of [h.ring, h.ghost, h.receiver, h.reticle]) { (m.uniforms.uColor.value as THREE.Color).set(controllerColor(l.controller)); this.group.add(m.mesh); }
      this.humans.push(h);
    }
  }

  /** `visible` = false in the cinematics and in the replays */
  update(frame: FrameState, dt: number, visible: boolean): void {
    this.time += dt;
    this.tracked.length = 0;
    if (!visible) {
      // a cut: nothing fades over a close-up
      for (const h of this.humans) for (const m of [h.ring, h.ghost, h.receiver, h.reticle, h.foe]) { m.alpha = 0; m.mesh.visible = false; }
      this.spot.alpha = 0; this.spot.mesh.visible = false;
      return;
    }
    this.humans.forEach((h, i) => this.human(h, frame, dt, this.sticks ? this.sticks[i] ?? { x: 0, z: 0 } : null));

    const waits = frame.phase === Phase.FreeThrow || frame.phase === Phase.ThrowIn || frame.phase === Phase.SevenMetre || frame.phase === Phase.ThrowOff;
    if (frame.spot) this.spot.mesh.position.set(frame.spot.x, 0.012, frame.spot.z);
    this.spot.show(frame.spot && waits ? 0.9 : 0, dt, this.time, 8);
  }

  private human(h: HumanMarks, frame: FrameState, dt: number, stick: { x: number; z: number } | null): void {
    const slot = frame.controlled[h.controller] ?? -1;
    const p = frame.players[slot];
    if (!p || !p.on) { for (const m of [h.ring, h.ghost, h.receiver, h.reticle, h.foe]) m.show(0, dt, this.time); return; }
    this.tracked.push({ controller: h.controller, slot, color: controllerColor(h.controller), x: p.x, y: p.y, z: p.z });
    const charge = clamp01(frame.charge[h.controller] ?? 0);
    h.aim = dampAngle(h.aim, p.yaw, 12, dt);
    for (const m of [h.ring, h.ghost]) {
      m.mesh.position.set(p.x, m === h.ring ? 0.014 : 0.013, p.z);
      (m.uniforms.uAim.value as THREE.Vector2).set(Math.cos(h.aim), -Math.sin(h.aim));
      m.uniforms.uCharge.value = charge;
      m.uniforms.uBall.value = damp(m.uniforms.uBall.value as number, p.ball ? 1 : 0, 9, dt);
    }
    h.ring.show(1, dt, this.time); h.ghost.show(0.2, dt, this.time);

    // receiver: only while a pass is possible
    const live = frame.phase === Phase.Play || frame.phase === Phase.FreeThrow || frame.phase === Phase.ThrowIn || frame.phase === Phase.ThrowOff || frame.phase === Phase.GoalThrow;
    const slotTo = p.ball && live && !isShot(p.act) && charge === 0 ? probableReceiver(frame, p, stick) : -1;
    const to = frame.players[slotTo];
    if (to && slotTo !== h.receiverSlot) { h.receiver.alpha = 0; h.receiverSlot = slotTo; }
    const shown = frame.players[h.receiverSlot];
    if (shown?.on) h.receiver.mesh.position.set(shown.x, 0.013, shown.z);
    h.receiver.show(to ? 0.85 : 0, dt, this.time);

    // toy cannon: who will be hit
    const foe = p.ball ? -1 : frame.cannons.find((c) => c.slot === slot)?.foe ?? -1, aimedAt = frame.players[foe];
    if (aimedAt?.on && foe !== h.foeSlot) { h.foe.alpha = Math.min(h.foe.alpha, 0.3); h.foeSlot = foe; }
    const marked = frame.players[h.foeSlot];
    if (marked?.on) h.foe.mesh.position.set(marked.x, 0.016, marked.z);
    h.foe.show(aimedAt?.on ? 1 : 0, dt, this.time, 18);

    // reticle: in the plane of the goal, a little in front of the net and of the posts
    const aim = frame.aim[h.controller];
    if (aim) {
      const gx = COURT.halfLength * frame.teams[p.side].dir;
      const fresh = h.reticle.alpha < 0.05;
      h.aimZ = fresh ? aim[0] : damp(h.aimZ, aim[0], 26, dt); h.aimY = fresh ? aim[1] : damp(h.aimY, aim[1], 26, dt);
      h.reticle.mesh.position.set(gx - Math.sign(gx) * 0.06, clamp(h.aimY, 0.05, GOAL.height + 0.3), h.aimZ);
      h.reticle.mesh.rotation.y = -Math.sign(gx) * (Math.PI / 2);
      h.reticle.uniforms.uCharge.value = charge;
    }
    h.reticle.show(aim ? 0.95 : 0, dt, this.time, 18);
  }

  dispose(): void { this.setLocals([]); this.spot.dispose(); this.group.removeFromParent(); }
}
