import { describe, expect, it } from 'vitest';
import { COINS, GATES, NEIGHBOURS, NODES, PLACES, clearWay, coinPlaces, doorstep, freePlace, isFree } from '../../src/town/plan';

describe('map of the town', () => {
  it('lets the passers-by walk without a wall in their way', () => {
    NODES.forEach(([x, z], i) => {
      expect(isFree(x, z, 0.35), `node ${i} (${x}, ${z})`).toBe(true);
      expect(NEIGHBOURS[i].length, `node ${i}`).toBeGreaterThan(0);
      for (const n of NEIGHBOURS[i]) expect(clearWay(x, z, NODES[n][0], NODES[n][1], 0.3), `way ${i} to ${n}`).toBe(1);
    });
  });

  it('keeps the doors and the gates of the race free, and every gate can be reached', () => {
    for (const p of PLACES) { const [x, z] = doorstep(p); expect(isFree(x, z, 0.4), p.id).toBe(true); }
    for (const [x, z] of GATES) expect(isFree(x, z, 0.4), `gate ${x}, ${z}`).toBe(true);
    // a flood on a grid of half metres, from the square
    const seen = new Set<number>(), key = (i: number, j: number) => (i + 400) * 1000 + j + 400, stack: [number, number][] = [[0, 40]];
    seen.add(key(0, 40));
    while (stack.length) {
      const [i, j] = stack.pop()!;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const u = i + a, v = j + b, k = key(u, v);
        if (!seen.has(k) && Math.abs(u) < 300 && Math.abs(v) < 300 && isFree(u / 2, v / 2, 0.35)) { seen.add(k); stack.push([u, v]); }
      }
    }
    const reached = (x: number, z: number) => [0, 1].some((a) => [0, 1].some((b) => seen.has(key(Math.floor(x * 2) + a, Math.floor(z * 2) + b))));
    for (const p of PLACES) { const [x, z] = doorstep(p); expect(reached(x, z), p.id).toBe(true); }
    for (const [x, z] of [...GATES, ...NODES]) expect(reached(x, z), `${x}, ${z}`).toBe(true);
    for (let day = 0; day < 12; day++) for (const [x, z] of coinPlaces(day)) expect(reached(x, z), `coin ${x}, ${z} of day ${day}`).toBe(true);
  });

  it('puts the golden balls of a day in free places, elsewhere the next day', () => {
    const a = coinPlaces(20000), b = coinPlaces(20001);
    expect(a).toHaveLength(COINS);
    expect(coinPlaces(20000)).toEqual(a);
    expect(b).not.toEqual(a);
    for (const [x, z] of a) expect(isFree(x, z, 0.4)).toBe(true);
  });

  it('keeps somebody who runs into everything between the walls and the water', () => {
    let x = 0, z = 20, dir = 0, far = 0;
    for (let i = 0; i < 60000; i++) {
      if (i % 90 === 0) dir = i * 2.39996;
      [x, z] = freePlace(x + Math.cos(dir) * 0.14, z + Math.sin(dir) * 0.14);
      far = Math.max(far, Math.abs(x));
      if (!isFree(x, z, 0.3)) throw new Error(`in a wall at ${x}, ${z}`);
      if (Math.abs(x) > 100 || z > 66 || z < -60) throw new Error(`out of the town at ${x}, ${z}`);
    }
    expect(far).toBeGreaterThan(20);
  });
});
