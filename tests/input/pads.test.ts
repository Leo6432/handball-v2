import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAD, PAD_LABELS, padBrand } from '../../src/input/bindings';
import { PadReader, padMenuState, rumblePad, stickValue } from '../../src/input/pads';
import type { PadLike } from '../../src/input/pads';
import { REPEAT_FIRST, REPEAT_NEXT, Repeater } from '../../src/input/repeat';
import { Btn } from '../../src/shared/types';

export function pad(index = 0, id = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', axes = [0, 0, 0, 0], down: number[] = []): PadLike {
  return { index, id, connected: true, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })) };
}

describe('dead zones', () => {
  it('nothing at rest, everything before the edge, direction unchanged, y to the top', () => {
    expect(stickValue(0.1, 0.1, [0.17, 0.93])).toEqual({ x: 0, y: 0 });
    const full = stickValue(0.67, -0.67, [0.17, 0.93]);
    expect(Math.hypot(full.x, full.y)).toBeCloseTo(1);
    expect(full.x).toBeCloseTo(full.y);
    const half = stickValue(0.55, 0, [0.17, 0.93]);
    expect(half.x).toBeCloseTo(0.5);
    expect(Math.hypot(...Object.values(stickValue(1, 1, [0.17, 0.93])))).toBeCloseTo(1);
  });
  it('survives a pad that gives no number', () => {
    expect(stickValue(NaN, 0, [0.17, 0.93])).toEqual({ x: 0, y: 0 });
  });
});

describe('families of pads', () => {
  it('reads the identity written by the browsers', () => {
    expect(padBrand('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)')).toBe('playstation');
    expect(padBrand('054c-09cc-Wireless Controller')).toBe('playstation');
    expect(padBrand('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('xbox');
    expect(padBrand('045e-02e0-Xbox Wireless Controller')).toBe('xbox');
    expect(padBrand('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)')).toBe('nintendo');
    expect(padBrand('USB Joystick')).toBe('other');
    expect(PAD_LABELS.playstation.shoot).toBe('○');
    expect(PAD_LABELS.other.pass).toBe('A / ✕');
    expect(PAD_LABELS.other.move).toBe('Stick gauche');
  });
});

describe('PadReader', () => {
  it('converts sticks, triggers and buttons', () => {
    const r = new PadReader();
    const p = pad(0, 'x', [1, 0, 0, -1], [PAD.south]);
    (p.buttons as { pressed: boolean; value: number }[])[PAD.r2] = { pressed: false, value: 0.6 };
    r.sample(p, 0);
    const read = r.read(0);
    expect(read.x).toBeCloseTo(1);
    expect(read.face).toMatchObject({ x: 0, y: 1 });
    expect(read.btn).toBe(Btn.Pass | Btn.Sprint);
  });

  it('a press between two images is kept', () => {
    const r = new PadReader();
    r.sample(pad(), 0);
    r.read(0);
    r.sample(pad(0, 'x', [0, 0, 0, 0], [PAD.east]), 10);
    r.sample(pad(0, 'x'), 20);
    expect(r.read(33).btn).toBe(Btn.Shoot);
    expect(r.read(66).btn).toBe(0);
  });

  it('a push of the right stick is given once, until the stick comes back', () => {
    const r = new PadReader();
    r.sample(pad(0, 'x', [0, 0, 1, 0]), 0);
    expect(r.read(0).flick).toMatchObject({ x: 1 });
    r.sample(pad(0, 'x', [0, 0, 1, 0]), 300);
    expect(r.read(300).flick).toBeNull();
    r.sample(pad(0, 'x'), 400);
    r.sample(pad(0, 'x', [0, 0, 0, 1]), 500);
    expect(r.read(500).flick!.y).toBeCloseTo(-1);
  });

  it('the button that closed a panel does nothing until it is released', () => {
    const r = new PadReader();
    const held = pad(0, 'x', [0, 0, 0, 0], [PAD.south]);
    r.sample(held, 0);
    r.forgetButtons(held);
    r.sample(held, 10);
    expect(r.read(10).btn).toBe(0);
    r.sample(pad(0, 'x'), 20);
    r.sample(held, 30);
    expect(r.read(60).btn).toBe(Btn.Pass);
  });

  it('gives one direction at a time in the menus', () => {
    const s = padMenuState(pad(0, 'x', [0.9, 0.7, 0, 0], [PAD.start]));
    expect(s).toMatchObject({ right: true, down: false, pause: true, ok: false });
  });

  it('vibrates when the pad can, and does not complain otherwise', async () => {
    const playEffect = vi.fn(() => Promise.reject(new Error('no motor')));
    rumblePad({ ...pad(), vibrationActuator: { playEffect } } as unknown as PadLike, 2, 120);
    expect(playEffect).toHaveBeenCalledWith('dual-rumble', expect.objectContaining({ duration: 120, strongMagnitude: 1 }));
    rumblePad(pad(), 1, 100);
    rumblePad(null, 1, 100);
    await Promise.resolve();
  });
});

describe('Repeater', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('repeats the directions, not the confirmation', () => {
    const seen: string[] = [];
    const r = new Repeater<string>((c, d) => seen.push(`${c}@${d}`));
    r.press('a', 'down', 'pad0');
    r.press('a', 'down', 'pad0');
    expect(seen).toEqual(['down@pad0']);
    vi.advanceTimersByTime(REPEAT_FIRST + REPEAT_NEXT * 2 + 5);
    expect(seen.length).toBe(4);
    r.release('a');
    vi.advanceTimersByTime(1000);
    expect(seen.length).toBe(4);
    r.press('b', 'ok', 'pad0');
    vi.advanceTimersByTime(2000);
    expect(seen.length).toBe(5);
  });

  it('only the last direction goes on', () => {
    const seen: string[] = [];
    const r = new Repeater<string>((c) => seen.push(c));
    r.press('a', 'down', 'k');
    r.press('b', 'right', 'k');
    vi.advanceTimersByTime(REPEAT_FIRST + 5);
    expect(seen).toEqual(['down', 'right', 'right']);
  });
});
