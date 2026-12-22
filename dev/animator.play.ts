/** Plays the scenes through the animator exactly as the view does: engine frames at 60 Hz, interpolated at the rate of the images. For Node (sheets, tests). */
import { existsSync, readFileSync } from 'node:fs';
import type * as THREE from 'three';
import { AthleteAnimator } from '../src/render/anim/animator';
import { ClipLibrary, parseLibrary } from '../src/render/anim/clips';
import { referenceRig } from '../src/render/anim/pose';
import { syntheticLibrary } from '../src/render/anim/synthetic';
import type { AnimContext } from '../src/render/types';
import { cloneFrame, createFrame, lerpFrame } from '../src/shared/frame';
import type { FrameState } from '../src/shared/types';
import { Stage } from './animator.scenes';
import type { Scene } from './animator.scenes';

const root = new URL('..', import.meta.url).pathname;

/** the clips of the game completed by the procedural ones; `synthetic` = procedural only */
export function loadLibrary(synthetic = false): ClipLibrary {
  const spare = syntheticLibrary(), json = `${root}public/assets/anim/clips.json`, bin = `${root}public/assets/anim/clips.bin`;
  if (synthetic || !existsSync(json) || !existsSync(bin)) return spare;
  const b = readFileSync(bin);
  const lib = parseLibrary(JSON.parse(readFileSync(json, 'utf8')), b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  lib.setBackup(spare);
  return lib;
}

export interface Player { slot: number; animator: AthleteAnimator; bones: Float32Array; scale: number; }

/** an image of the scene: `t` in seconds, the frame drawn, the animated players */
export type Each = (t: number, frame: FrameState, people: Player[], ball: { x: number; y: number; z: number }) => void;

export const vector = () => ({ x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; } }) as unknown as THREE.Vector3;

/** `person` = first seed of the personal variations */
export function play(scene: Scene, lib: ClipLibrary, rate: number, each: Each, detail = true, person = 1) {
  const stage = new Stage(), think = scene.build(stage);
  let before = cloneFrame(stage.frame);
  const shown = createFrame();
  const people: Player[] = stage.actors.map((a, i) => ({ slot: a.p.slot, animator: new AthleteAnimator(lib, referenceRig(a.height), a.p.hand, i + person), bones: new Float32Array(58 * 16), scale: a.height / 1.9 }));
  const referee = scene.slot === -1;
  if (referee) people.push({ slot: -1, animator: new AthleteAnimator(lib, referenceRig(1.82), 'R', person), bones: new Float32Array(58 * 16), scale: 1.82 / 1.9 });
  const ctx: AnimContext = { ball: shown.ball, players: shown.players, time: 0, detail };
  const dt = 1 / rate, held = vector();
  think(0); stage.step();
  let tick = 1;
  for (let n = 0; n * dt <= scene.duration; n++) {
    const t = n * dt, at = t * 60;
    while (tick < Math.floor(at) + 1) { before = cloneFrame(stage.frame); think(stage.t); stage.step(); tick++; }
    lerpFrame(before, stage.frame, at - Math.floor(at), shown);
    ctx.time = t;
    const ball = { x: shown.ball.x, y: shown.ball.y, z: shown.ball.z };
    for (const p of people) {
      if (p.slot < 0) p.animator.updateReferee(shown.referees[0], ctx, n ? dt : 0, p.bones);
      else {
        p.animator.update(shown.players[p.slot], ctx, n ? dt : 0, p.bones);
        if (shown.ball.owner === p.slot && shown.ball.state !== 'dribble' && p.animator.heldBall(held)) { ball.x = held.x; ball.y = held.y; ball.z = held.z; }
      }
    }
    each(t, shown, people, ball);
  }
}
