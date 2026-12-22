import { describe, expect, it } from 'vitest';
import { ButtonBuffer, MIN_HOLD } from '../../src/input/edges';
import { Btn } from '../../src/shared/types';

const FRAME = 1000 / 30;

describe('ButtonBuffer', () => {
  it('shows a press that began and ended between two polls', () => {
    const b = new ButtonBuffer();
    b.read(0);
    b.set(Btn.Pass, 'KeyJ', true);
    b.set(Btn.Pass, 'KeyJ', false);
    expect(b.read(FRAME)).toBe(Btn.Pass);
    expect(b.read(FRAME * 2)).toBe(0);
  });

  it('keeps two quick taps separate', () => {
    const b = new ButtonBuffer();
    for (let i = 0; i < 2; i++) { b.set(Btn.Feint, 'k', true); b.set(Btn.Feint, 'k', false); }
    const seen = [1, 2, 3, 4, 5].map((i) => b.read(i * FRAME));
    expect(seen).toEqual([Btn.Feint, 0, Btn.Feint, 0, 0]);
  });

  it('shows the release of a button pressed again at once', () => {
    const b = new ButtonBuffer();
    b.set(Btn.Shoot, 'k', true);
    expect(b.read(0)).toBe(Btn.Shoot);
    b.set(Btn.Shoot, 'k', false);
    b.set(Btn.Shoot, 'k', true);
    expect(b.read(FRAME)).toBe(0);
    expect(b.read(FRAME * 2)).toBe(Btn.Shoot);
    expect(b.read(FRAME * 3)).toBe(Btn.Shoot);
  });

  it('holds each state for one tick of the engine on a fast screen', () => {
    const b = new ButtonBuffer();
    b.set(Btn.Pass, 'k', true);
    b.set(Btn.Pass, 'k', false);
    let held = 0;
    for (let t = 0; t < 100; t += 1000 / 240) if (b.read(t)) held = t;
    expect(held).toBeGreaterThanOrEqual(MIN_HOLD - 1000 / 240);
    expect(held).toBeLessThan(MIN_HOLD + 5);
  });

  it('stays down while one of its keys is down, and combines the buttons', () => {
    const b = new ButtonBuffer();
    b.set(Btn.Sprint, 'ShiftLeft', true);
    b.set(Btn.Sprint, 'b7', true);
    b.set(Btn.Shoot, 'KeyK', true);
    expect(b.read(0)).toBe(Btn.Sprint | Btn.Shoot);
    b.set(Btn.Sprint, 'b7', false);
    expect(b.read(FRAME)).toBe(Btn.Sprint | Btn.Shoot);
    b.set(Btn.Sprint, 'ShiftLeft', false);
    expect(b.read(FRAME * 2)).toBe(Btn.Shoot);
  });

  it('forgets everything on clear, and never keeps more than two taps', () => {
    const b = new ButtonBuffer();
    b.set(Btn.Pass, 'k', true);
    b.clear();
    expect(b.read(0)).toBe(0);
    b.set(Btn.Pass, 'k', false); // release of a key pressed before: nothing happens
    expect(b.read(FRAME)).toBe(0);
    for (let i = 0; i < 9; i++) { b.set(Btn.Pass, 'k', true); b.set(Btn.Pass, 'k', false); }
    let presses = 0, before = 0;
    for (let i = 2; i < 30; i++) { const now = b.read(i * FRAME); if (now && !before) presses++; before = now; }
    expect(presses).toBe(2);
    expect(before).toBe(0);
  });
});
