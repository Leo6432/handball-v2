import { describe, expect, it } from 'vitest';
import { createFrame } from '../../src/shared/frame';
import type { CameraMode } from '../../src/shared/contracts';
import { Phase } from '../../src/shared/types';
import type { FrameState } from '../../src/shared/types';
import { GameCamera, ScreenAxes } from '../../src/render/view/cameras';
import { createPose, fitFrame, projectPoint, tanHalf } from '../../src/render/view/framing';
import { Match } from '../../src/sim/match';
import { sampleConfig } from '../fixtures/sample';

const ASPECT = 16 / 9;

/** real match, AI against AI; `visit` gets every image */
function watch(mode: CameraMode, seconds: number, visit: (f: FrameState, cam: GameCamera) => void, aspect = ASPECT, seed = 4): void {
  const m = new Match(sampleConfig({ seed, halfSeconds: 300, controllers: [] }));
  m.skipIntro();
  const cam = new GameCamera();
  cam.configure(mode, 1, false);
  cam.setLocals([{ controller: 0, manualKeeper: false }]);
  for (let i = 0; i < seconds * 60; i++) {
    m.step([]); m.drainEvents();
    m.frame.controlled = [Math.max(0, Math.min(6, m.frame.ball.owner))];
    cam.update(m.frame, 1 / 60, aspect);
    visit(m.frame, cam);
  }
}

describe('cameras of the game', () => {
  it.each([['tv', ASPECT], ['tvClose', ASPECT], ['behind', ASPECT], ['tv', 2.1], ['tv', 1.25]] as const)('%s keeps the ball in the picture (aspect %s)', (mode, aspect) => {
    let images = 0, out = 0;
    watch(mode, 100, (f, cam) => {
      if (f.phase !== Phase.Play) return;
      const p = projectPoint(cam.pose, aspect, f.ball.x, Math.min(f.ball.y, 5), f.ball.z);
      images++;
      if (p.depth < 0 || Math.abs(p.u) > 1 || Math.abs(p.v) > 1) out++;
    }, aspect);
    expect(images).toBeGreaterThan(1000);
    expect(out / images).toBeLessThan(0.012);
  });

  it('the main camera moves like a heavy tripod', () => {
    let last: number | null = null, most = 0, jump = 0, speed = 0;
    watch('tv', 100, (_, cam) => {
      const { yaw } = cam.pose;
      if (last !== null) { const v = (yaw - last) * 60; most = Math.max(most, Math.abs(v)); jump = Math.max(jump, Math.abs(v - speed)); speed = v; }
      last = yaw;
    });
    expect(most).toBeLessThan(2.6);                                   // radians per second
    expect(jump).toBeLessThan(0.7);                                   // no jerk between two images
  });

  it('always gives two perpendicular unit vectors for the sticks', () => {
    for (const mode of ['tv', 'tvClose', 'behind', 'player'] as const) watch(mode, 20, (_, cam) => {
      const { up, right } = cam.axes;
      expect(Math.hypot(...up)).toBeCloseTo(1, 6);
      expect(Math.hypot(...right)).toBeCloseTo(1, 6);
      expect(up[0] * right[0] + up[1] * right[1]).toBeCloseTo(0, 6);
      expect(up[0] * right[1] - up[1] * right[0]).toBeCloseTo(1, 6);   // right really is on the right
    });
  });

  it('on the main camera, right is +x and up goes away from the benches', () => {
    const cam = new GameCamera(), f = createFrame();
    f.phase = Phase.Play;
    cam.configure('tv', 1, false);
    cam.update(f, 1 / 60, ASPECT);
    expect(cam.axes.right[0]).toBeGreaterThan(0.95);
    expect(cam.axes.up[1]).toBeLessThan(-0.95);
  });

  it('zoom setting changes the size of the athletes', () => {
    const size = (zoom: number) => {
      const cam = new GameCamera(), f = createFrame();
      f.phase = Phase.Play; f.possession = 0; f.ball.x = 11;
      cam.configure('tv', zoom, false);
      for (let i = 0; i < 300; i++) cam.update(f, 1 / 60, ASPECT);
      return tanHalf(cam.pose.fov);
    };
    expect(size(1.25)).toBeLessThan(size(1) * 0.93);
  });
});

describe('directions of the sticks', () => {
  it('follow a slow pan', () => {
    const a = new ScreenAxes();
    a.reset(0);
    for (let i = 1; i <= 60; i++) a.update(i * 0.01, [{ x: 1, z: 0 }], 1 / 60);
    expect(Math.atan2(a.up[1], a.up[0])).toBeCloseTo(0.6, 2);
  });

  it('an athlete who runs keeps his direction when the camera changes side, until the stick is released', () => {
    const a = new ScreenAxes();
    a.reset(0);
    const stick = { x: 1, z: 0 };                                     // the human pushes up: his athlete runs towards +x
    for (let i = 0; i < 30; i++) a.update(0, [stick], 1 / 60);
    for (let i = 0; i < 120; i++) {                                    // the camera flies to the other side in half a second
      a.update(-Math.PI * Math.min(1, i / 30), [stick], 1 / 60);
      expect(a.up[0]).toBeGreaterThan(0.6);
    }
    a.update(-Math.PI, [null], 1 / 60);
    expect(a.up[0]).toBeCloseTo(-1, 5);
  });

  it('give the new directions as soon as the stick clearly turns', () => {
    const a = new ScreenAxes();
    a.reset(0);
    a.update(0, [{ x: 1, z: 0 }], 1 / 60);
    for (let i = 0; i < 10; i++) a.update(Math.PI / 2, [{ x: 1, z: 0 }], 1 / 60);
    expect(a.up[0]).toBeGreaterThan(0.6);
    a.update(Math.PI / 2, [{ x: -0.2, z: 1 }], 1 / 60);
    a.update(Math.PI / 2, [{ x: -0.2, z: 1 }], 1 / 60);
    expect(a.up[1]).toBeCloseTo(1, 5);
  });
});

describe('fitFrame', () => {
  it('contains every point when the limits allow it, and keeps the ball otherwise', () => {
    const pose = createPose();
    pose.x = 0; pose.y = 9; pose.z = 22;
    const points = [{ x: 12, y: 1, z: 0, weight: 1 }, { x: 20, y: 2, z: -1.5, weight: 1 }, { x: 8, y: 0, z: 7, weight: 1 }];
    const limits = { minTan: 0.05, maxTan: 0.4, marginX: 0.05, marginBottom: 0.05, marginTop: 0.05 };
    fitFrame(pose, ASPECT, { x: 13, y: 1, z: 0 }, points, 3, limits);
    for (const p of points) { const q = projectPoint(pose, ASPECT, p.x, p.y, p.z); expect(Math.abs(q.u)).toBeLessThan(1); expect(Math.abs(q.v)).toBeLessThan(1); }
    fitFrame(pose, ASPECT, { x: 13, y: 1, z: 0 }, points, 3, { ...limits, maxTan: 0.09 });
    const ball = projectPoint(pose, ASPECT, points[0].x, points[0].y, points[0].z);
    expect(Math.abs(ball.u)).toBeLessThan(1);
    expect(Math.abs(ball.v)).toBeLessThan(1);
  });
});
