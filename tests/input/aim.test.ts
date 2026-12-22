import { describe, expect, it } from 'vitest';
import { AIM_EDGE, ShotAim, aimFromGoalFace, aimFromPointer, aimFromRun, toSquare, toWorld } from '../../src/input/aim';
import type { AimInput } from '../../src/input/aim';

/** television camera on the +Z side: right of the screen = +x, top of the screen = -z */
const TV = { up: [0, -1], right: [1, 0] } as const;
/** camera behind an attack towards +x */
const BEHIND = { up: [1, 0], right: [0, 1] } as const;
/** camera behind an attack towards -x */
const BEHIND_LEFT = { up: [-1, 0], right: [0, -1] } as const;

describe('stick to world', () => {
  it('follows the picture whatever the camera', () => {
    expect(toWorld(1, 0, TV.up, TV.right)).toEqual({ x: 1, z: 0 });
    expect(toWorld(0, 1, TV.up, TV.right)).toMatchObject({ z: -1 });
    expect(toWorld(0, 1, BEHIND.up, BEHIND.right)).toMatchObject({ x: 1 });
    expect(toWorld(1, 0, BEHIND_LEFT.up, BEHIND_LEFT.right)).toMatchObject({ z: -1 });
  });

  it('never gives more than a length of 1, and keeps a light push light', () => {
    const w = toWorld(1, 1, TV.up, TV.right);
    expect(Math.hypot(w.x, w.z)).toBeCloseTo(1);
    const slow = toWorld(0.3, 0, TV.up, TV.right);
    expect(slow.x).toBeCloseTo(0.3);
  });
});

describe('aim', () => {
  it('reaches the corners of the goal with a round stick', () => {
    const a = toSquare(Math.SQRT1_2, -Math.SQRT1_2);
    expect(a.side).toBeCloseTo(1);
    expect(a.high).toBeCloseTo(-1);
    expect(toSquare(0, 0)).toEqual({ side: 0, high: 0 });
  });

  it('television camera, attack to the right: up = far post, towards the goal = high', () => {
    const up = toWorld(0, 1, TV.up, TV.right);
    expect(aimFromRun(up.x, up.z, 1).side).toBeCloseTo(-1);   // z = -1.5, far from the camera
    const goal = toWorld(1, 0, TV.up, TV.right);
    expect(aimFromRun(goal.x, goal.z, 1).high).toBeCloseTo(1);
    // attack to the left: the goal is on the left of the screen
    const left = toWorld(-1, 0, TV.up, TV.right);
    expect(aimFromRun(left.x, left.z, -1).high).toBeCloseTo(1);
    expect(aimFromRun(up.x, up.z, -1).side).toBeCloseTo(-1);  // up is always the far post
  });

  it('camera behind the attack: reads like a goal seen from the front', () => {
    for (const [cam, dir] of [[BEHIND, 1], [BEHIND_LEFT, -1]] as const) {
      const highLeft = toWorld(-Math.SQRT1_2, Math.SQRT1_2, cam.up, cam.right);
      const a = aimFromRun(highLeft.x, highLeft.z, dir);
      const direct = aimFromGoalFace(-Math.SQRT1_2, Math.SQRT1_2, dir);
      expect(a.high).toBeCloseTo(1);
      expect(a.side).toBeCloseTo(direct.side);
      expect(a.high).toBeCloseTo(direct.high);
    }
  });

  it('right stick: the right of the shooter is +z when he attacks towards +x', () => {
    expect(aimFromGoalFace(1, 0, 1).side).toBeCloseTo(1);
    expect(aimFromGoalFace(1, 0, -1).side).toBeCloseTo(-1);
    expect(aimFromGoalFace(0, -1, 1).high).toBeCloseTo(-1);
  });
});

describe('ShotAim', () => {
  const base: AimInput = { now: 0, mx: 0, mz: 0, direct: null, dir: 1, loading: false, still: false };

  it('the run towards the goal is not a wish for a high shot', () => {
    const s = new ShotAim();
    s.update({ ...base, mx: 1 });
    const a = s.update({ ...base, now: 16, mx: 1, loading: true });
    expect(a).toEqual({ mx: 1, mz: 0, side: 0, high: 0 });
  });

  it('a run that leans to one side chooses this post', () => {
    const s = new ShotAim();
    const a = s.update({ ...base, mx: Math.SQRT1_2, mz: -Math.SQRT1_2, loading: true });
    expect(a.side).toBeCloseTo(-AIM_EDGE);
    expect(a.high).toBe(0);
  });

  it('as soon as the stick moves it aims, and the run goes on in its direction', () => {
    const s = new ShotAim();
    s.update({ ...base, mx: 1, loading: true });
    const a = s.update({ ...base, now: 50, mx: -Math.SQRT1_2, mz: Math.SQRT1_2, loading: true });
    expect(a.side).toBeCloseTo(AIM_EDGE);
    expect(a.high).toBeCloseTo(-AIM_EDGE);
    expect(a.mx).toBeCloseTo(1);
    expect(a.mz).toBeCloseTo(0);
    // stick released: he stops, no wish
    const b = s.update({ ...base, now: 100, loading: true });
    expect(b.mx).toBeCloseTo(0);
    expect(b.side).toBeCloseTo(0);
    expect(b.high).toBeCloseTo(0);
  });

  it('coming back to the direction of the goal means high', () => {
    const s = new ShotAim();
    s.update({ ...base, mx: 1, loading: true });
    s.update({ ...base, now: 30, loading: true });
    const a = s.update({ ...base, now: 60, mx: 1, loading: true });
    expect(a.high).toBeCloseTo(AIM_EDGE);
  });

  it('keeps the last aim a moment after the release, then forgets it', () => {
    const s = new ShotAim();
    s.update({ ...base, loading: true });
    s.update({ ...base, now: 30, mz: 1, loading: true });
    const a = s.update({ ...base, now: 60, mx: 1 });
    expect(a.side).toBeCloseTo(AIM_EDGE);
    expect(a.mx).toBe(1);
    expect(s.update({ ...base, now: 500, mx: 1 }).side).toBe(0);
  });

  it('the right stick, the swipe or the mouse win and leave the run free', () => {
    const s = new ShotAim();
    s.update({ ...base, mx: 1, loading: true });
    const a = s.update({ ...base, now: 20, mx: 0, mz: 1, direct: { side: -1, high: 1 }, loading: true });
    expect(a).toMatchObject({ mx: 0, mz: 1 });
    expect(a.side).toBeCloseTo(-AIM_EDGE);
    expect(a.high).toBeCloseTo(AIM_EDGE);
    // the right stick springs back before the button is released: its last word counts
    const b = s.update({ ...base, now: 40, mx: 0, mz: 1, loading: true });
    expect(b.side).toBeCloseTo(-AIM_EDGE);
  });

  it('seven metre throw: the stick aims all the time', () => {
    const s = new ShotAim();
    const a = s.update({ ...base, mx: 1, mz: 0, still: true });
    expect(a.high).toBeCloseTo(AIM_EDGE);
    const b = s.update({ ...base, mx: 0, mz: 1, still: true, loading: true });
    expect(b.side).toBeCloseTo(AIM_EDGE);
  });
});

describe('mouse', () => {
  // goal on the right of a television picture: the far post is higher and a little to the left, 30 pixels per metre
  const project = (_x: number, y: number, z: number) => ({ x: 1000 + z * 14, y: 400 + z * 26 - y * 30 });

  it('finds the point of the goal under the pointer', () => {
    for (const [side, high] of [[-1, 1], [1, -1], [0, 0], [0.5, -0.4]]) {
      const p = project(20, 1 + high, side * 1.5);
      const a = aimFromPointer(p.x, p.y, project, 20, 1.5, 2)!;
      expect(a.side).toBeCloseTo(side, 4);
      expect(a.high).toBeCloseTo(high, 4);
    }
  });

  it('stays inside the goal and ignores a pointer that is somewhere else', () => {
    const a = aimFromPointer(1000, 300, project, 20, 1.5, 2)!;
    expect(Math.abs(a.side)).toBeLessThanOrEqual(1);
    expect(a.high).toBe(1);
    expect(aimFromPointer(300, 300, project, 20, 1.5, 2)).toBeNull();
  });

  it('gives up when the goal is seen exactly from the side', () => {
    expect(aimFromPointer(1000, 400, (_x, y, z) => ({ x: 1000, y: 400 + z * 26 - y * 30 }), 20, 1.5, 2)).toBeNull();
  });
});
