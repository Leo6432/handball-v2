import { describe, expect, it } from 'vitest';
import { baseRatio, Governor, guessQuality } from '../../src/render/view/quality';

const pc = { mobile: false, memory: 8, cores: 8, pixels: 2e6 };

describe('quality of the picture', () => {
  it('recognises the usual graphics cards', () => {
    expect(guessQuality({ ...pc, gpu: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0)' })).toBe('high');
    expect(guessQuality({ ...pc, gpu: 'ANGLE (NVIDIA, NVIDIA GeForce GT 730 Direct3D11)' })).toBe('low');
    expect(guessQuality({ ...pc, gpu: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)' })).toBe('medium');
    expect(guessQuality({ ...pc, gpu: 'ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11)' })).toBe('low');
    expect(guessQuality({ ...pc, gpu: 'ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11)' })).toBe('high');
    expect(guessQuality({ ...pc, gpu: 'Apple M2' })).toBe('high');
    expect(guessQuality({ ...pc, mobile: true, gpu: 'Apple GPU' })).toBe('medium');
    expect(guessQuality({ ...pc, mobile: true, gpu: 'Adreno (TM) 740' })).toBe('medium');
    expect(guessQuality({ ...pc, mobile: true, gpu: 'Mali-G52' })).toBe('low');
    expect(guessQuality({ ...pc, gpu: 'Google SwiftShader' })).toBe('low');
  });

  it('limits the number of pixels on a very large screen', () => {
    for (const q of ['low', 'medium', 'high', 'ultra'] as const) {
      const r = baseRatio(q, 2560, 1440, 2);
      expect(2560 * 1440 * r * r).toBeLessThan(5e6);
    }
    expect(baseRatio('high', 1280, 720, 1)).toBe(1);
  });

  /** simulates a graphics card whose time depends on the number of pixels */
  function play(cost: (scale: number) => number, seconds: number) {
    const g = new Governor();
    g.reset('high');
    let changes = 0, lower = 0;
    for (let t = 0; t < seconds;) {
      const dt = Math.max(1 / 60, cost(g.scale));
      const a = g.update(dt);
      if (a === 'resolution') changes++;
      if (a === 'lowerQuality') lower++;
      t += dt;
    }
    return { g, changes, lower };
  }

  it('lowers the resolution until the pace is held, then stays calm', () => {
    const cost = (s: number) => 0.022 * s * s;                       // 45 images per second at full resolution
    const { g } = play(cost, 20);
    expect(cost(g.scale)).toBeLessThan(1 / 60 * 1.13);
    expect(g.scale).toBeGreaterThan(0.75);
    let changes = 0;
    for (let t = 0; t < 120;) { const dt = Math.max(1 / 60, cost(g.scale)); if (g.update(dt) === 'resolution') changes++; t += dt; }
    expect(changes).toBeLessThan(16);
  });

  it('does not touch the picture of a fast machine', () => {
    const { g, changes } = play(() => 0.008, 60);
    expect(changes).toBe(0);
    expect(g.scale).toBe(1);
  });

  it('does not destroy the resolution when the processor is the limit, and asks for a lower level', () => {
    const { g, lower } = play(() => 0.03, 40);
    expect(g.scale).toBeGreaterThan(0.7);
    expect(lower).toBeGreaterThan(0);
  });

  it('ignores isolated slow images', () => {
    const g = new Governor();
    g.reset('high');
    let changes = 0;
    for (let i = 0; i < 6000; i++) if (g.update(i % 45 === 0 ? 0.09 : 1 / 60) !== 'none') changes++;
    expect(changes).toBe(0);
  });
});
