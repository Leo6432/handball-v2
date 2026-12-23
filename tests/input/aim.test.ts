import { describe, expect, it } from 'vitest';
import { AIM_EDGE, MouseTarget, ShotAim, aimFromGoalFace, aimFromPointer, aimFromRun, facesCamera, floorDirection, toSquare, toWorld } from '../../src/input/aim';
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
  // television camera, attack to the right: the screen and the court have the same x, up on the screen = -z
  const base: AimInput = { now: 0, mx: 0, mz: 0, sx: 0, sy: 0, direct: null, shown: null, dir: 1, loading: false, mode: 'run' };
  const push = (sx: number, sy: number) => { const l = Math.max(1, Math.hypot(sx, sy)); return { sx: sx / l, sy: sy / l, mx: sx / l, mz: -sy / l }; };
  const corner = { side: -0.8, high: -0.6 };

  it('the run is not a wish: the assistance keeps its corner', () => {
    const s = new ShotAim();
    s.update({ ...base, ...push(1, 0) });
    expect(s.update({ ...base, ...push(1, 0), now: 16, loading: true })).toMatchObject({ mx: 1, side: 0, high: 0 });
    const t = new ShotAim(), d = t.update({ ...base, ...push(1, 1), loading: true });
    expect([d.side, d.high]).toEqual([0, 0]);
  });

  it('up is high, down is low, left is his left, whatever the run; the other axis keeps the corner of the assistance', () => {
    for (const dir of [1, -1]) {
      for (const [x, y] of [[0, 1], [0, -1], [-dir, 0]]) {
        const s = new ShotAim();
        s.update({ ...base, dir, ...push(dir, 0), loading: true, shown: corner });
        const a = s.update({ ...base, dir, now: 30, ...push(x || (y ? dir : 0), y), loading: true, shown: { side: 0, high: 0 } });
        expect(a.side).toBeCloseTo((x ? x * dir : corner.side) * AIM_EDGE);
        expect(a.high).toBeCloseTo((y || corner.high) * AIM_EDGE);
        expect(Math.sign(a.mx)).toBe(dir); // the run goes on straight
        expect(a.mz).toBeCloseTo(0);
      }
    }
  });

  it('each axis keeps its last wish: up then left is the top left corner; a key of the run counts once it was released', () => {
    const s = new ShotAim();
    s.update({ ...base, ...push(1, 0), loading: true, shown: corner });
    s.update({ ...base, now: 20, ...push(0, 1), loading: true });
    let a = s.update({ ...base, now: 40, ...push(-1, 0), loading: true });
    expect([a.side, a.high].map((v) => +v.toFixed(3))).toEqual([-AIM_EDGE, AIM_EDGE]);
    a = s.update({ ...base, now: 60, ...push(0, 0), loading: true });
    expect([a.side, a.high, a.mx].map((v) => +v.toFixed(3) + 0)).toEqual([-AIM_EDGE, AIM_EDGE, 0]); // he brakes, the target stays
    a = s.update({ ...base, now: 80, ...push(1, 0), loading: true });
    expect(a.side).toBeCloseTo(AIM_EDGE);
  });

  it('keeps the last aim a moment after the release, then forgets it', () => {
    const s = new ShotAim();
    s.update({ ...base, loading: true });
    s.update({ ...base, now: 30, ...push(1, 0), loading: true });
    const a = s.update({ ...base, now: 60, ...push(1, 0) });
    expect(a.side).toBeCloseTo(AIM_EDGE);
    expect(a.mx).toBe(1);
    expect(s.update({ ...base, now: 500, ...push(1, 0) }).side).toBe(0);
    const b = s.update({ ...base, now: 520, ...push(1, 0), loading: true });
    expect([b.side, b.high]).toEqual([0, 0]);
  });

  it('the right stick, the swipe or the mouse win and leave the run free', () => {
    const s = new ShotAim();
    s.update({ ...base, ...push(1, 0), loading: true });
    const a = s.update({ ...base, now: 20, mx: 0, mz: 1, sy: -1, direct: { side: -1, high: 1 }, loading: true });
    expect(a).toMatchObject({ mx: 0, mz: 1 });
    expect(a.side).toBeCloseTo(-AIM_EDGE);
    expect(a.high).toBeCloseTo(AIM_EDGE);
    // the right stick springs back before the button is released: its last word counts
    const b = s.update({ ...base, now: 40, mx: 0, mz: 1, sy: -1, loading: true });
    expect(b.side).toBeCloseTo(-AIM_EDGE);
  });

  it('seven metre throw: the stick aims all the time, on the goal too', () => {
    const s = new ShotAim();
    const a = s.update({ ...base, ...push(0, 1), mode: 'throw' });
    expect(a.high).toBeCloseTo(AIM_EDGE);
    const b = s.update({ ...base, ...push(1, 0), mode: 'throw', loading: true });
    expect([b.side, b.high].map((v) => +v.toFixed(3))).toEqual([AIM_EDGE, AIM_EDGE]);
  });

  it('the goalkeeper dives where he walks', () => {
    const s = new ShotAim();
    expect(s.update({ ...base, ...push(0, 1), mode: 'keeper' }).side).toBeCloseTo(-AIM_EDGE);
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

  it('moves the target like a pointer, from the corner of the assistance, and comes back at once from the edge', () => {
    const m = new MouseTarget(), shown = { side: 0.5, high: -0.5 };
    expect(m.update(false, 0, 0, null, 1, 100)).toBeNull();
    expect(m.update(true, 300, 300, shown, -1, 100)).toBeNull();
    expect(m.update(true, 301, 301, shown, -1, 100)).toBeNull();
    const a = m.update(true, 310, 250, shown, -1, 100)!; // attack to the left: his right is -z
    expect(a.side).toBeCloseTo(0.4); expect(a.high).toBeCloseTo(0);
    m.update(true, 900, 250, shown, -1, 100);
    expect(m.update(true, 850, 250, shown, -1, 100)!.side).toBeCloseTo(-0.5);
  });

  it('finds the direction of an opponent under the pointer, or of the floor', () => {
    const floor = (x: number, y: number, z: number) => ({ x: 500 + x * 40 + z * 5, y: 300 + z * 20 - y * 40 });
    const foe = { x: 6, z: -3 }, q = floor(6, 1, -3);
    const a = floorDirection(q.x + 12, q.y - 9, floor, { x: 2, z: 0 }, [foe, { x: -8, z: 2 }])!;
    expect(Math.atan2(a.z, a.x)).toBeCloseTo(Math.atan2(-3, 4));
    const p = floor(-4, 0, 6), b = floorDirection(p.x, p.y, floor, { x: 2, z: 0 }, [foe])!;
    expect(Math.atan2(b.z, b.x)).toBeCloseTo(Math.atan2(6, -6), 1);
  });

  it('points at the goal directly only when it is seen from the front', () => {
    expect(facesCamera(project, 20, 1.5, 2)).toBe(false);
    expect(facesCamera((_x, y, z) => ({ x: 500 + z * 90, y: 300 - y * 90 }), 20, 1.5, 2)).toBe(true);
  });
});
