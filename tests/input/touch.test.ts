import { describe, expect, it } from 'vitest';
import { TOUCH_BUTTONS, dragStick, hitButton, layoutTouch, swipeAim } from '../../src/input/touchlayout';
import type { StickState } from '../../src/input/touchlayout';

const SCREENS: [string, number, number, { top: number; right: number; bottom: number; left: number }][] = [
  ['phone, landscape', 844, 390, { top: 0, right: 47, bottom: 21, left: 47 }],
  ['small phone, landscape', 568, 320, { top: 0, right: 0, bottom: 0, left: 0 }],
  ['phone, portrait', 390, 844, { top: 47, right: 0, bottom: 34, left: 0 }],
  ['small phone, portrait', 360, 640, { top: 0, right: 0, bottom: 0, left: 0 }],
  ['tablet', 1180, 820, { top: 0, right: 0, bottom: 20, left: 0 }],
];

describe.each(SCREENS)('%s', (_name, w, h, safe) => {
  const l = layoutTouch(w, h, safe);
  it('every button is on the screen, big enough for a thumb, and apart from the others', () => {
    for (const a of TOUCH_BUTTONS) {
      const p = l.buttons[a];
      expect(p.r * 2).toBeGreaterThanOrEqual(50);
      expect(p.x - p.r).toBeGreaterThan(0);
      expect(p.x + p.r).toBeLessThanOrEqual(w);
      expect(p.y + p.r).toBeLessThanOrEqual(h);
      expect(p.y - p.r).toBeGreaterThan(safe.top + 40);
      for (const b of TOUCH_BUTTONS) {
        if (a === b) continue;
        const q = l.buttons[b];
        expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(p.r + q.r + 6);
      }
    }
  });
  it('the shot is the biggest button', () => {
    for (const b of TOUCH_BUTTONS) if (b !== 'shoot') expect(l.buttons.shoot.r).toBeGreaterThan(l.buttons[b].r);
  });
  it('the stick waits inside the screen and outside the buttons', () => {
    expect(l.home.x - l.reach).toBeGreaterThan(0);
    expect(l.home.y + l.reach).toBeLessThan(h);
    expect(hitButton(l, l.home.x, l.home.y)).toBeNull();
  });
});

describe('fingers', () => {
  const l = layoutTouch(844, 390);
  it('a thumb a little beside a button still presses it, the closest one wins', () => {
    const s = l.buttons.shoot;
    expect(hitButton(l, s.x, s.y)).toBe('shoot');
    expect(hitButton(l, s.x, s.y - s.r - 10)).toBe('shoot');
    const p = l.buttons.pass;
    expect(hitButton(l, p.x - p.r - 15, p.y)).toBe('pass');
    expect(hitButton(l, 300, 200)).toBeNull();
  });

  const rest: StickState = { baseX: 100, baseY: 300, x: 0, y: 0, sprint: false };
  it('the stick is quiet under a still thumb, full at its reach, and up is up', () => {
    expect(dragStick(l, rest, 103, 298)).toMatchObject({ x: 0, y: 0 });
    const up = dragStick(l, rest, 100, 300 - l.reach);
    expect(up.y).toBeCloseTo(1);
    expect(up.sprint).toBe(false);
  });
  it('sprints beyond the dashed ring, and stops only when the thumb clearly comes back', () => {
    const far = dragStick(l, rest, 100 + l.sprintAt + 2, 300);
    expect(far.sprint).toBe(true);
    expect(far.x).toBeCloseTo(1);
    expect(dragStick(l, far, 100 + l.sprintAt - 3, 300).sprint).toBe(true);
    expect(dragStick(l, far, 100 + l.sprintAt * 0.8, 300).sprint).toBe(false);
  });
  it('the base follows a thumb that goes far, so that coming back answers at once', () => {
    const s = dragStick(l, rest, 100 + l.leash + 60, 300);
    expect(s.baseX).toBeCloseTo(160);
    const back = dragStick(l, s, 100 + l.leash + 60 - l.leash - l.reach, 300);
    expect(back.x).toBeCloseTo(-1);
  });
  it('a swipe on the shoot button aims; a simple press does not', () => {
    expect(swipeAim(l, 5, 5, false)).toBeNull();
    expect(swipeAim(l, 0, -60, false)).toEqual({ x: 0, y: 1 });
    expect(swipeAim(l, -46, 38, false)).toEqual({ x: -1, y: -1 });
    expect(swipeAim(l, 2, 0, true)!.x).toBeCloseTo(2 / 46);
  });
});
