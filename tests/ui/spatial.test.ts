import { describe, expect, it } from 'vitest';
import { pickNext, type Box } from '../../src/ui/lib/spatial';

const box = (x: number, y: number, w = 100, h = 40): Box => ({ left: x, top: y, right: x + w, bottom: y + h });

describe('spatial navigation', () => {
  it('stays in a column even when another control is a little closer', () => {
    const from = box(0, 0);
    const list = [box(0, 90), box(140, 45)];
    expect(pickNext(from, list, 'down')).toBe(0);
  });
  it('moves inside a grid', () => {
    const grid = [0, 1, 2, 3, 4, 5].map((i) => box((i % 3) * 120, Math.floor(i / 3) * 60));
    const from = grid[1];
    const others = grid.filter((g) => g !== from);
    expect(others[pickNext(from, others, 'right')]).toBe(grid[2]);
    expect(others[pickNext(from, others, 'left')]).toBe(grid[0]);
    expect(others[pickNext(from, others, 'down')]).toBe(grid[4]);
    expect(pickNext(from, others, 'up')).toBe(-1);
  });
  it('reaches a control that is not aligned when it is the only one', () => {
    expect(pickNext(box(0, 0), [box(400, 300)], 'down')).toBe(0);
    expect(pickNext(box(0, 0), [box(400, 300)], 'right')).toBe(0);
  });
  it('ignores what is behind and what surrounds', () => {
    const from = box(200, 200);
    expect(pickNext(from, [box(0, 200)], 'right')).toBe(-1);
    expect(pickNext(from, [box(180, 190, 160, 60)], 'right')).toBe(-1);
  });
  it('goes from a wide row to the closest item under its centre', () => {
    const from = box(0, 0, 400, 40);
    const list = [box(0, 60, 80), box(160, 60, 80), box(320, 60, 80)];
    expect(pickNext(from, list, 'down')).toBe(1);
  });
});
