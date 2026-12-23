/**
 * Everybody in the hall who has a name: the athletes of the 14 slots, the two referees, the substitutes and the coaches of the benches.
 * One 3D character per person, built during the loading screen; a substitution only changes who plays in a slot.
 */
import * as THREE from 'three';
import { Act, isFeint, isShot } from '../../shared/actions';
import type { CharacterSpec, Quality } from '../../shared/contracts';
import { createPlayerFrame } from '../../shared/frame';
import { clamp, clamp01, damp, dampAngle, smooth } from '../../shared/math';
import { hash } from '../../shared/rng';
import { BONE } from '../../shared/skeleton';
import { Stance } from '../../shared/types';
import type { FrameState, GoalInfo, Hand, MatchConfig, MatchEvent, PlayerData, PlayerFrame, Side } from '../../shared/types';
import type { AnimContext, Animator, AnimatorFactory, Character, CharacterFactory, Expression } from '../types';

/** the face depends on the person, not on the club or on the match: same seed for the portraits of the menus */
export const faceId = (p: Pick<PlayerData, 'first' | 'last' | 'born'>) => `${p.first} ${p.last} ${p.born}`;

type Role = 'player' | 'referee' | 'coach';
/** court: moved by the frames; leaving: walks to his seat; bench: sits */
type Place = 'court' | 'leaving' | 'bench';

interface Person {
  id: string;
  role: Role;
  side: Side | -1;
  hand: Hand;
  character: Character;
  animator: Animator;
  place: Place;
  slot: number;
  /** seat on his bench, -1 = none */
  seat: number;
  /** movement decided by the view (way to the bench), and copy of the frame while he joins his place on the court */
  walk: PlayerFrame;
  /** distance between the drawn place and the place of the frame just after he entered, removed in a moment */
  offX: number;
  offZ: number;
  offT: number;
  clip: string;
  clipUntil: number;
  clipNext: string;
  clipAt: number;
  /** time not yet given to the animator (people far away are animated less often) */
  late: number;
  x: number;
  y: number;
  z: number;
  visible: boolean;
  level: 0 | 1 | 2;
  mood: Expression;
  moodAmount: number;
  moodWanted: Expression;
  moodStrength: number;
  moodUntil: number;
  effort: number;
}

const HEAD = BONE.head;
const HAND_R = [BONE.hand_r, BONE.middle_01_r, BONE.thumb_01_r], HAND_L = [BONE.hand_l, BONE.middle_01_l, BONE.thumb_01_l];
const va = new THREE.Vector3(), vx = new THREE.Vector3(), vy = new THREE.Vector3(), vz = new THREE.Vector3();
const sphere = new THREE.Sphere(new THREE.Vector3(), 1.5);
const frustum = new THREE.Frustum();
const matrix = new THREE.Matrix4();
const eye = new THREE.Vector3();

/** size on the screen (pixels of an upright athlete) from which a level of detail is used, per quality */
const LEVELS: Record<Quality, [number, number]> = { low: [900, 190], medium: [560, 120], high: [400, 88], ultra: [300, 60] };

const generic = (label: string, height: number): CharacterSpec['data'] => ({ label, height, weight: Math.round(height * 0.45), born: '1983-05-12', hand: 'R' });

export interface Seats { bench: [number[][], number[][]]; coach: [number[], number[]]; }

export class People {
  readonly group = new THREE.Group();
  private readonly byId = new Map<string, Person>();
  /** person who plays in each slot, null = empty slot */
  private readonly slots: (Person | null)[] = Array(14).fill(null);
  private readonly referees: Person[] = [];
  private readonly coaches: Person[] = [];
  private readonly all: Person[] = [];
  private seats: Seats = { bench: [[], []], coach: [[], []] };
  private readonly ctx: AnimContext = { ball: null as never, players: [], time: 0, detail: true };
  private time = 0;
  private image = 0;
  private quality: Quality = 'high';
  private replaying = false;

  constructor(private readonly factory: CharacterFactory, private readonly animators: AnimatorFactory) {
    this.group.name = 'people';
    this.group.matrixAutoUpdate = false;
  }

  /** builds the bodies of both squads, of the referees and of the coaches; gives the hand back to the browser between two of them */
  async build(cfg: MatchConfig, seats: Seats, onProgress?: (ratio: number) => void): Promise<void> {
    this.seats = seats;
    const jobs: (() => void)[] = [];
    cfg.teams.forEach((setup, i) => {
      const side = i as Side;
      const starters = new Set(Object.values(setup.lineup));
      let seat = 0;
      for (const s of setup.squad) {
        const keeper = s.data.pos === 'GK';
        const spec: CharacterSpec = {
          data: s.data, id: faceId(s.data), look: s.data.look ?? null, kit: s.kit ?? (keeper ? setup.gkKit : setup.kit), num: s.num,
          role: keeper ? 'keeper' : 'player', captain: setup.captain === s.pid,
        };
        const chair = starters.has(s.pid) ? -1 : seat++;
        jobs.push(() => {
          const p = this.add(s.pid, 'player', side, s.data.hand, spec);
          p.seat = chair;
        });
      }
      if (cfg.mode === 'town') return;
      const coach: CharacterSpec = { data: generic('', 181 + (hash(setup.team.id) % 9)), id: `coach ${setup.team.id} ${setup.team.coach ?? ''}`, look: null, kit: setup.kit, num: 0, role: 'coach' };
      jobs.push(() => { this.coaches[side] = this.add(`coach-${side}`, 'coach', side, 'R', coach); });
    });
    for (let i = 0; i < 2 && cfg.mode !== 'town'; i++) {
      const kit = cfg.teams[0].kit;
      jobs.push(() => { this.referees[i] = this.add(`referee-${i}`, 'referee', -1, 'R', { data: generic('', 180 + i * 4), id: `referee ${i} ${cfg.seed % 7}`, look: null, kit, num: 0, role: 'referee' }); });
    }
    let last = performance.now();
    for (let i = 0; i < jobs.length; i++) {
      jobs[i]();
      onProgress?.((i + 1) / jobs.length);
      if (performance.now() - last > 24) { await new Promise((r) => setTimeout(r)); last = performance.now(); }
    }
  }

  private add(id: string, role: Role, side: Side | -1, hand: Hand, spec: CharacterSpec): Person {
    const character = this.factory.create(spec);
    this.group.add(character.object);
    const p: Person = {
      id, role, side, hand, character, animator: this.animators(character.rig, hand), place: role === 'referee' ? 'court' : 'bench', slot: -1, seat: -1,
      walk: createPlayerFrame(side === 1 ? 7 : 0), offX: 0, offZ: 0, offT: 1, clip: '', clipUntil: 0, clipNext: '', clipAt: 0, late: 0,
      x: 0, y: 0, z: 0, visible: true, level: 1, mood: 'neutral', moodAmount: 0, moodWanted: 'neutral', moodStrength: 0, moodUntil: 0, effort: 0,
    };
    p.walk.pid = id; p.walk.hand = hand; p.walk.on = true;
    character.setLod(1);
    this.byId.set(id, p);
    this.all.push(p);
    return p;
  }

  setQuality(q: Quality): void { this.quality = q; }

  dress(id: string, kit: CharacterSpec['kit']): void { const c = this.byId.get(id)?.character; c?.setSpec({ ...c.spec, kit }); }

  /* ---------------- poses of one image ---------------- */

  /** `replay`: the frame comes from the past; the substitutes keep their present place for the return to the live picture */
  update(frame: FrameState, events: readonly MatchEvent[], dt: number, replay: boolean): void {
    this.time += dt;
    this.image++;
    const ctx = this.ctx;
    ctx.ball = frame.ball; ctx.players = frame.players; ctx.time = this.time;
    if (replay !== this.replaying) { this.replaying = replay; this.forget(); }
    for (const e of events) this.react(e, frame);

    for (let i = 0; i < 14; i++) {
      const f = frame.players[i];
      const before = this.slots[i];
      const now = f.on ? this.byId.get(f.pid) ?? null : null;
      if (now !== before) {
        if (before && before.slot === i) { before.slot = -1; if (!replay) this.leave(before, frame); }
        this.slots[i] = now;
        if (now) this.enter(now, f, replay);
      }
    }
    // after a replay, somebody may have been put back in a slot of the past: everybody without slot returns to his bench
    for (const p of this.all) {
      if (p.role === 'referee') continue;
      if (p.slot >= 0) this.play(p, frame.players[p.slot], dt);
      else if (p.place === 'leaving' && !replay) this.walkToBench(p, dt);
      else this.sit(p, dt);
    }
    for (let i = 0; i < 2; i++) {
      const p = this.referees[i], r = frame.referees[i];
      if (!p) continue;
      ctx.detail = p.visible && p.level < 2;
      p.x = r.x; p.y = 0; p.z = r.z;
      p.animator.updateReferee(r, ctx, dt, p.character.bones);
    }
  }

  private play(p: Person, f: PlayerFrame, dt: number): void {
    let drawn = f;
    if (p.offT < 1) {
      p.offT = Math.min(1, p.offT + dt / 0.8);
      const k = 1 - smooth(p.offT);
      drawn = Object.assign(p.walk, f);
      drawn.x += p.offX * k; drawn.z += p.offZ * k;
    }
    p.x = drawn.x; p.y = drawn.y; p.z = drawn.z;
    this.ctx.detail = p.visible && p.level < 2;
    p.animator.update(drawn, this.ctx, dt, p.character.bones);
    this.feel(p, f, dt);
  }

  private enter(p: Person, f: PlayerFrame, replay: boolean): void {
    const far = Math.hypot(p.x - f.x, p.z - f.z);
    const known = p.place !== 'court' && !replay && far > 0.3 && far < 7;
    p.offX = known ? p.x - f.x : 0; p.offZ = known ? p.z - f.z : 0; p.offT = known ? 0 : 1;
    if (!known) p.animator.reset();
    p.slot = f.slot;
    if (!replay) { p.place = 'court'; p.seat = -1; }
  }

  /** the athlete of a slot is replaced or suspended: goes to a free seat */
  private leave(p: Person, frame: FrameState): void {
    const taken = new Set<number>();
    for (const q of this.all) if (q !== p && q.side === p.side && q.role === 'player' && q.place !== 'court') taken.add(q.seat);
    let seat = 0;
    while (taken.has(seat)) seat++;
    p.seat = seat;
    p.place = 'leaving';
    const w = p.walk;
    w.x = p.x; w.y = 0; w.z = p.z; w.vx = 0; w.vz = 0; w.act = Act.None; w.actT = 0; w.ball = false; w.dribble = -1; w.contact = -1; w.human = -1;
    w.stance = Stance.Leaving; w.slot = p.side === 1 ? 7 : 0; w.side = p.side as Side;
    w.stamina = 0.4;
    // the slot of the frame still tells how he was turned when somebody else has not taken it
    const f = frame.players.find((q) => q.pid === p.id);
    if (f) w.yaw = f.yaw;
  }

  private walkToBench(p: Person, dt: number): void {
    const seat = this.seat(p);
    const w = p.walk;
    if (!seat) { p.place = 'bench'; return; }
    // first to the side line in front of the bench, then to his seat
    const front = w.z < 10.2;
    const tx = front ? clamp(seat[0], -9, 9) * 0.75 : seat[0], tz = front ? 10.9 : seat[2] - 0.35;
    const dx = tx - w.x, dz = tz - w.z, d = Math.hypot(dx, dz);
    if (!front && d < 0.22) { p.place = 'bench'; p.clip = ''; return; }
    const pace = Math.min(w.z < 8 ? 3.1 : 1.8, front ? 9 : 0.5 + d * 1.5);
    w.vx = damp(w.vx, (dx / d) * pace, 5, dt); w.vz = damp(w.vz, (dz / d) * pace, 5, dt);
    w.wx = w.vx; w.wz = w.vz;
    w.x += w.vx * dt; w.z += w.vz * dt;
    w.yaw = dampAngle(w.yaw, Math.atan2(w.vz, w.vx), 7, dt);
    w.lx = w.x + Math.cos(w.yaw) * 5; w.ly = 1.4; w.lz = w.z + Math.sin(w.yaw) * 5;
    p.x = w.x; p.y = 0; p.z = w.z;
    this.ctx.detail = p.visible && p.level < 2;
    p.animator.update(w, this.ctx, dt, p.character.bones);
    this.fade(p, dt);
  }

  private seat(p: Person): number[] | null {
    if (p.side < 0) return null;
    const list = this.seats.bench[p.side as Side];
    return list.length ? list[Math.min(list.length - 1, Math.max(0, p.seat))] : null;
  }

  private sit(p: Person, dt: number): void {
    const place = p.role === 'coach' ? this.seats.coach[p.side as Side] : this.seat(p);
    if (!place || place.length < 4) { p.visible = false; p.character.setVisible(false); return; }
    [p.x, p.y, p.z] = place;
    // the next reaction starts a little later for each person: a bench does not move as one man
    if (p.clipNext && this.time >= p.clipAt) { p.clip = p.clipNext; p.clipNext = ''; }
    if (!p.clip || (p.clipUntil && this.time > p.clipUntil && !p.clipNext)) { p.clip = this.restClip(p); p.clipUntil = 0; }
    p.late += dt;
    if (!p.visible || (p.level === 2 && (this.image + p.seat) % 3)) return;
    p.animator.playClip(p.clip, place[0], place[1], place[2], place[3], p.late, p.character.bones);
    p.late = 0;
    this.fade(p, dt);
  }

  private restClip(p: Person): string {
    if (p.role === 'coach') return 'coach_idle';
    return hash(p.id) % 2 ? 'sit_1' : 'sit_2';
  }

  private gesture(p: Person, clip: string, delay: number, length: number): void {
    p.clipNext = clip; p.clipAt = this.time + delay; p.clipUntil = this.time + delay + length;
  }

  /** forgets the past of every pose: cut to another time */
  private forget(): void {
    for (const p of this.all) p.animator.reset();
  }

  /** another match time without a replay (dev page, very late client): nobody glides to his new place */
  jump(): void { this.forget(); for (const p of this.all) { p.offT = 1; if (p.place === 'leaving') p.place = 'bench'; } }

  /* ---------------- faces and reactions ---------------- */

  private react(e: MatchEvent, frame: FrameState): void {
    const noise = (p: Person, k: number) => ((hash(p.id + k) % 1000) / 1000);
    if (e.type === 'goal' && e.side !== undefined) {
      const info = e.data as GoalInfo | undefined;
      const late = frame.clock.period >= 2 && frame.clock.seconds > 1500 && Math.abs(frame.teams[0].score - frame.teams[1].score) <= 2;
      for (const p of this.all) {
        if (p.side < 0) continue;
        const ours = p.side === e.side;
        if (p.slot >= 0) this.setMood(p, ours ? (p.id === e.pid ? 'shout' : 'happy') : 'sad', ours ? 0.9 : 0.5, 3.2 + noise(p, 1) * 1.6);
        else if (p.role === 'coach') {
          this.gesture(p, ours ? 'clap' : 'coach_arms', 0.5 + noise(p, 2) * 0.6, ours ? 2.4 : 2.2);
          this.setMood(p, ours ? 'happy' : 'angry', 0.6, 3);
        } else if (ours) {
          const up = late || (info?.xg ?? 1) < 0.25 || noise(p, 3 + frame.teams[e.side].score) > 0.8;
          this.gesture(p, up ? 'sit_up' : 'sit_clap', 0.25 + noise(p, 4) * 0.8, 2.6 + noise(p, 5) * 2.4);
          this.setMood(p, 'happy', 0.8, 4);
        }
      }
    } else if (e.type === 'save' && e.side !== undefined) {
      const keeper = e.pid ? this.byId.get(e.pid) : null;
      if (keeper) this.setMood(keeper, 'shout', 0.8, 1.6);
      for (const p of this.all) if (p.side === e.side && p.slot < 0 && p.role === 'player' && noise(p, frame.tick) > 0.45) this.gesture(p, 'sit_clap', 0.3 + noise(p, 6) * 0.7, 2.2);
    } else if (e.type === 'twoMin' || e.type === 'red' || e.type === 'yellow') {
      const p = e.pid ? this.byId.get(e.pid) : null;
      if (p) this.setMood(p, 'angry', 0.8, 3);
      if (p && p.side >= 0) { const c = this.coaches[p.side as Side]; if (c) this.gesture(c, 'coach_arms', 0.7, 3); }
    } else if (e.type === 'turnover' && e.side !== undefined) {
      const c = this.coaches[e.side];
      if (c && noise(c, frame.tick) > 0.4) this.gesture(c, 'coach_shout', 0.4, 2.4);
    }
  }

  private setMood(p: Person, mood: Expression, strength: number, length: number): void {
    p.moodWanted = mood; p.moodStrength = strength; p.moodUntil = this.time + length;
  }

  /** expression and sweat of an athlete on the court */
  private feel(p: Person, f: PlayerFrame, dt: number): void {
    if (this.time > p.moodUntil) {
      let mood: Expression = 'neutral', strength = 0;
      const a = f.act;
      if (a === Act.Celebrate) { mood = f.actVar % 2 ? 'shout' : 'happy'; strength = 1; }
      else if (a === Act.Dejected) { mood = 'sad'; strength = 0.85; }
      else if (a === Act.Protest) { mood = 'angry'; strength = 0.9; }
      else if (isShot(a) || a === Act.Tackle || a === Act.Block || a === Act.Save || a === Act.SaveStar) { mood = 'effort'; strength = 0.4 + 0.6 * clamp01(1 - Math.abs(f.actT - f.actKey) * 2.4); }
      else if (isFeint(a) || a === Act.Held || a === Act.Stumble) { mood = 'effort'; strength = 0.6; }
      else if (Math.hypot(f.vx, f.vz) > 6) { mood = 'effort'; strength = 0.35; }
      p.moodWanted = mood; p.moodStrength = strength;
    }
    this.fade(p, dt);
    // sweat comes slowly and stays: tiredness of the engine plus the time already played by the team
    const effort = clamp01((1 - f.stamina) * 0.95 + 0.06);
    if (Math.abs(effort - p.effort) > 0.03) { p.effort = effort; p.character.setEffort(effort); }
  }

  /** one expression at a time: the old one disappears before the new one comes */
  private fade(p: Person, dt: number): void {
    if (p.slot < 0 && this.time > p.moodUntil) { p.moodWanted = 'neutral'; p.moodStrength = 0; }
    const same = p.mood === p.moodWanted;
    const target = same ? p.moodStrength : 0;
    const amount = damp(p.moodAmount, target, same ? 9 : 14, dt);
    if (!same && amount < 0.06) p.mood = p.moodWanted;
    if (Math.abs(amount - p.moodAmount) < 0.002 && same) return;
    p.moodAmount = amount;
    if (p.level === 0) p.character.setExpression(p.mood, amount);
  }

  /* ---------------- camera: visibility and level of detail ---------------- */

  /**
   * Chooses who is drawn and with how many triangles, then sends the bones to the graphics card.
   * `height` = height of the picture in real pixels; `cut` = the camera has jumped: no hysteresis.
   */
  show(camera: THREE.PerspectiveCamera, height: number, cut: boolean): void {
    camera.updateMatrixWorld();
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix);
    eye.setFromMatrixPosition(camera.matrixWorld);
    const perMetre = height / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const [big, small] = LEVELS[this.quality];
    for (const p of this.all) {
      sphere.center.set(p.x, p.y + 1, p.z);
      const distance = eye.distanceTo(sphere.center);
      // the margin of the sphere keeps the shadows and the reflections of the athletes who are just outside
      const active = p.slot >= 0 || p.role === 'referee' || this.hasSeat(p);
      const inside = active && distance > 0.75 && frustum.intersectsSphere(sphere);
      if (inside !== p.visible) { p.visible = inside; p.character.setVisible(inside); }
      if (!inside) continue;
      const pixels = (perMetre * 1.9) / distance;
      const k = cut ? 1 : 1.12;
      let level = p.level;
      if (level === 0 ? pixels < big / k : pixels > big * k) level = pixels > big ? 0 : 1;
      if (level > 0) level = level === 2 ? (pixels > small * k ? 1 : 2) : pixels < small / k ? 2 : 1;
      if (level !== p.level) {
        p.level = level;
        p.character.setLod(level);
        if (level === 0) p.character.setExpression(p.mood, p.moodAmount);
      }
      p.character.update();
    }
  }

  private hasSeat(p: Person): boolean {
    if (p.role === 'coach') return this.seats.coach[p.side as Side].length >= 4;
    return p.place === 'leaving' || this.seat(p) !== null;
  }

  /* ---------------- for the other parts of the view ---------------- */

  private person(id: number | string): Person | null { return typeof id === 'number' ? this.slots[id] ?? null : this.byId.get(id) ?? null; }

  /** centre of the ball in the hand of the athlete of a slot; false when he does not hold it */
  heldBall(slot: number, out: THREE.Vector3): boolean {
    const p = this.slots[slot];
    return !!p && p.animator.heldBall(out);
  }

  /** orientation of the throwing hand, from the place of three of its joints */
  handTurn(slot: number, out: THREE.Quaternion): boolean {
    const p = this.slots[slot];
    if (!p) return false;
    const [wrist, middle, thumb] = p.hand === 'R' ? HAND_R : HAND_L;
    p.animator.bonePosition(wrist, va); p.animator.bonePosition(middle, vx); p.animator.bonePosition(thumb, vy);
    vx.sub(va).normalize(); vy.sub(va);
    vz.crossVectors(vx, vy);
    if (vz.lengthSq() < 1e-8) return false;
    vz.normalize(); vy.crossVectors(vz, vx);
    out.setFromRotationMatrix(matrix.makeBasis(vx, vy, vz));
    return true;
  }

  /** centre of the head of somebody (slot or id: pid, 'coach-0', 'referee-1') in the last pose */
  head(id: number | string, out: THREE.Vector3): boolean {
    const p = this.person(id);
    if (!p) return false;
    p.animator.bonePosition(HEAD, out);
    out.y += 0.09 * p.character.rig.scale;
    return true;
  }

  bone(id: number | string, bone: number, out: THREE.Vector3): boolean {
    const p = this.person(id);
    if (!p) return false;
    p.animator.bonePosition(bone, out);
    return true;
  }

  /** place on the floor of somebody, on the court or on the bench */
  place(id: number | string): { x: number; y: number; z: number } | null { return this.person(id); }

  /** counters for the dev page */
  get counts(): { drawn: number; total: number; levels: [number, number, number] } {
    const levels: [number, number, number] = [0, 0, 0];
    let drawn = 0;
    for (const p of this.all) if (p.visible) { drawn++; levels[p.level]++; }
    return { drawn, total: this.all.length, levels };
  }

  dispose(): void {
    for (const p of this.all) { this.group.remove(p.character.object); p.character.dispose(); }
    this.all.length = 0; this.byId.clear(); this.referees.length = 0; this.coaches.length = 0; this.slots.fill(null);
    this.group.removeFromParent();
  }
}
