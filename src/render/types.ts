/** Interfaces inside the 3D view (three.js side). */
import type * as THREE from 'three';
import type { CharacterSpec, Quality } from '../shared/contracts';
import type { BallFrame, FrameState, Hand, Kit, MatchEvent, PlayerFrame, RefereeFrame, TeamData } from '../shared/types';

/** proportions of one athlete: bind joints in metres, already scaled to the real height of the player */
export interface Rig {
  /** 52 x 3: world position of each joint in the bind pose (order of BONE_NAMES) */
  readonly rest: Float32Array;
  /** 52 x 3: end point of each bone in the bind pose */
  readonly end: Float32Array;
  readonly height: number;
  /** height / REF_HEIGHT: scale of the translations of the clips */
  readonly scale: number;
}

export type Expression = 'neutral' | 'effort' | 'happy' | 'angry' | 'sad' | 'shout';

export interface Character {
  readonly spec: CharacterSpec;
  /** placed at the origin of the world: the bone matrices already contain the position of the player */
  readonly object: THREE.Object3D;
  readonly rig: Rig;
  /** SKIN_BONES.length x 16 floats: skin matrices in world space (column-major, see src/shared/skeleton.ts), written by the animator */
  readonly bones: Float32Array;
  /** to call after `bones` was written: uploads the matrices, moves the bounding sphere */
  update(): void;
  /** 0 = close-up, 1 = normal play on a big screen, 2 = far or small screen */
  setLod(level: 0 | 1 | 2): void;
  setExpression(e: Expression, amount: number): void;
  /** 0 dry .. 1 very wet and red after a long effort */
  setEffort(v: number): void;
  setVisible(v: boolean): void;
  /** number, kit or role changed (substitution, court player who becomes goalkeeper) */
  setSpec(spec: CharacterSpec): void;
  dispose(): void;
}

export interface CharacterFactory {
  load(onProgress?: (ratio: number) => void): Promise<void>;
  /** builds the body of this athlete (a few ms up to 30 ms of CPU: called during the loading screen) */
  create(spec: CharacterSpec): Character;
  /** half body picture for the cards, uses its own small render target of the given renderer */
  portrait(renderer: THREE.WebGLRenderer, spec: CharacterSpec, width: number, height: number): Promise<string>;
  setQuality(q: 'low' | 'medium' | 'high' | 'ultra'): void;
  dispose(): void;
}

/** what the animator needs to know about the rest of the scene */
export interface AnimContext {
  ball: BallFrame;
  players: readonly PlayerFrame[];
  /** seconds since the start of the view, for breathing and small idle motions */
  time: number;
  /** false for far or hidden athletes: skips fingers, foot locking and look-at */
  detail: boolean;
}

export interface Animator {
  /** computes the pose of this instant and writes SKIN_BONES.length world skin matrices in `bones` */
  update(p: PlayerFrame, ctx: AnimContext, dt: number, bones: Float32Array): void;
  updateReferee(r: RefereeFrame, ctx: AnimContext, dt: number, bones: Float32Array): void;
  /** plays a clip by name without a PlayerFrame (bench, coach, portraits, menus) */
  playClip(name: string, x: number, y: number, z: number, yaw: number, dt: number, bones: Float32Array): void;
  /** centre of the ball held by this athlete, in world space; false when he does not hold it */
  heldBall(out: THREE.Vector3): boolean;
  /** world position of a bone of the last pose, by index of BONE_NAMES */
  bonePosition(index: number, out: THREE.Vector3): THREE.Vector3;
  /** instants when a foot hits the floor in this update, for the sounds and the shadows */
  readonly footStrikes: { x: number; z: number; strength: number }[];
  /** forgets the past (cut of the camera, start of a replay, new player in the slot) */
  reset(): void;
}

export type AnimatorFactory = (rig: Rig, hand: Hand) => Animator;

/* ------------------------------------------------------------------ */
/* Arena, light, post-processing (src/render/arena)                    */
/* ------------------------------------------------------------------ */

export interface ArenaConfig {
  home: TeamData;
  away: TeamData;
  homeKit: Kit;
  awayKit: Kit;
  /** id of the competition ('starligue', 'hbl', 'ehfcl', 'wc2027') or '' : colours of the court and of the boards */
  league: string;
  /** real capacity of the hall when known: small hall (3000) to big arena (15000) */
  capacity: number;
  /** 0..1 */
  attendance: number;
  seed: number;
}

export interface Arena {
  /** court, goals, nets, stands, crowd, boards, scoreboard, lights: everything except the athletes and the ball */
  readonly group: THREE.Group;
  load(cfg: ArenaConfig, onProgress?: (ratio: number) => void): Promise<void>;
  /** image based light of this hall, for the characters (also set on scene.environment by the view) */
  readonly environment: THREE.Texture | null;
  /** crowd mood, boards, scoreboard, nets; `events` are those of this image */
  update(frame: FrameState, events: readonly MatchEvent[], dt: number, camera: THREE.PerspectiveCamera): void;
  /** the ball pushes the net of the goal it is in: called every image with the drawn position of the ball */
  touchNet(x: number, y: number, z: number, vx: number, vy: number, vz: number): void;
  /** mirror image of the players in the floor and other passes that need the scene; called just before the main render */
  prepare(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  setQuality(q: Quality): void;
  /** positions of the benches, for the substitutes and the coaches: [x, y, z, yaw] of each seat, per side */
  readonly benchSeats: [number[][], number[][]];
  readonly coachSpots: [number[], number[]];
  dispose(): void;
}

export interface PostFx {
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number): void;
  setSize(width: number, height: number, pixelRatio: number): void;
  setQuality(q: Quality): void;
  /** depth of field for replays and presentations: null = sharp everywhere */
  setFocus(distance: number | null, aperture?: number): void;
  dispose(): void;
}
