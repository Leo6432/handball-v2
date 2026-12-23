/** Walls, roofs, floors and furniture of the town, from the numbers of src/town/plan.ts. */
import * as THREE from 'three';
import { makeRng } from '../../town/chance';
import { BENCHES, COURT_AT, HALF, HOUSES, LAMPS, MASTS, PIER, PLACES, QUAY, SQUARE, TABLES, TREES, doorstep } from '../../town/plan';
import type { Face, House } from '../../town/plan';
import { Mason } from './mason';
import { K } from './surface';

/** turn that makes +z look where the front looks */
export const TURN: Record<Face, number> = { s: 0, n: Math.PI, e: Math.PI / 2, w: -Math.PI / 2 };

const STONE = ['#d9c7a3', '#e0d0b0', '#d2bf9c', '#e4d7bd', '#cdb994'], PLASTER = ['#efe6d2', '#e9dcc0', '#f2ede0', '#e6cfa4', '#ddd8cc'];
const NORDIC = ['#c8452f', '#e2a02b', '#2f6f8f', '#ece5d5', '#d9752e', '#5f8f7a', '#b8323a', '#e8c45a', '#89a9bd'], TILE = ['#a5502f', '#8f4530', '#6d3b30', '#b4603a'];

function house(b: Mason, h: House): void {
  const along = h.face === 'n' || h.face === 's', wide = along ? h.x1 - h.x0 : h.z1 - h.z0, deep = along ? h.z1 - h.z0 : h.x1 - h.x0, rng = makeRng(h.seed * 97 + 11), pick = <T,>(l: readonly T[]) => l[Math.floor(rng() * l.length)];
  // own axes: x along the street, the front at z = 0 looks at +z
  const cx = (h.x0 + h.x1) / 2, cz = (h.z0 + h.z1) / 2, H = h.h, w = wide / 2;
  const front = h.face === 's' ? [cx, h.z1] : h.face === 'n' ? [cx, h.z0] : h.face === 'e' ? [h.x1, cz] : [h.x0, cz];
  b.at(front[0], 0, front[1], TURN[h.face]);
  const walls = (kind: number, hex: string) => {
    b.paint(hex, kind, h.seed).quad([-w, 0, 0], [w, 0, 0], [w, H, 0], [-w, H, 0]);
    b.paint(hex, kind, -h.seed - 40).quad([w, 0, -deep], [-w, 0, -deep], [-w, H, -deep], [w, H, -deep]);
    b.paint(hex, K.blind, h.seed).quad([w, 0, 0], [w, 0, -deep], [w, H, -deep], [w, H, 0]).quad([-w, 0, -deep], [-w, 0, 0], [-w, H, 0], [-w, H, -deep]);
  };
  const shopAwning = (y: number, chance: number) => {
    if (rng() > chance || PLACES.some((p) => !p.open && Math.abs(p.x - front[0]) + Math.abs(p.z - front[1]) < wide / 2 + 1)) return;
    const a = pick(['#8d2f22', '#0f4a55', '#1f3f2a', '#7a5a1a']), s = w - 0.6;
    b.paint(a, K.awning).quad([-s, y - 0.55, 1.15], [s, y - 0.55, 1.15], [s, y, 0.05], [-s, y, 0.05]).quad([-s, y - 0.75, 1.15], [s, y - 0.75, 1.15], [s, y - 0.55, 1.15], [-s, y - 0.55, 1.15]);
    b.quad([s, y - 0.56, 1.15], [-s, y - 0.56, 1.15], [-s, y - 0.01, 0.05], [s, y - 0.01, 0.05]);
  };
  /** roof with its ridge along the street */
  const ridge = (rise: number, over: number, hex: string, kind: number, wall: string) => {
    const y = H - 0.05, m = -deep / 2, l = Math.hypot(rise, deep / 2 + over);
    b.paint(hex, kind, h.seed).quad([-w, y - (over * rise) / (deep / 2), over], [w, y - (over * rise) / (deep / 2), over], [w, y + rise, m], [-w, y + rise, m], [0, 0, wide, l]);
    b.quad([w, y - (over * rise) / (deep / 2), -deep - over], [-w, y - (over * rise) / (deep / 2), -deep - over], [-w, y + rise, m], [w, y + rise, m], [0, 0, wide, l]);
    b.paint(wall, K.blind, h.seed);
    for (const s of [1, -1]) { const p = [[s * w, y, 0], [s * w, y, -deep], [s * w, y + rise, m]] as const; if (s > 0) b.quad(p[0], p[1], p[2], p[2]); else b.quad(p[1], p[0], p[2], p[2]); }
  };
  /** gable on the street */
  const gable = (rise: number, hex: string, wall: string, kind: number) => {
    const y = H - 0.02, l = Math.hypot(rise, w), o = 0.22;
    b.paint(hex, K.tiles, h.seed).quad([w + 0.12, y - 0.12, o], [w + 0.12, y - 0.12, -deep - o], [0, y + rise, -deep - o], [0, y + rise, o], [0, 0, deep, l]);
    b.quad([-w - 0.12, y - 0.12, -deep - o], [-w - 0.12, y - 0.12, o], [0, y + rise, o], [0, y + rise, -deep - o], [0, 0, deep, l]);
    b.paint(wall, kind, h.seed).quad([-w, y, 0], [w, y, 0], [0, y + rise, 0], [0, y + rise, 0], [0, 0, wide, rise]).quad([w, y, -deep], [-w, y, -deep], [0, y + rise, -deep], [0, y + rise, -deep]);
    // window under the roof
    b.paint('#f2ede0').box(-0.5, y + 0.55, 0, 0.5, y + 1.75, 0.05, 'z'); b.paint('#0c1216', K.metal).box(-0.4, y + 0.65, 0.02, 0.4, y + 1.65, 0.07, 'z');
  };
  const chimney = (n: number, y: number, hex: string) => { for (let i = 0; i < n; i++) { const x = (rng() - 0.5) * (wide - 2), z = -deep * (0.35 + rng() * 0.3); b.paint(hex, K.brick).box(x - 0.45, y, z - 0.3, x + 0.45, y + 1.5 + rng(), z + 0.3); } };

  if (h.style === 'france') {
    const stone = pick(STONE), band = '#e8dcc4';
    walls(K.france, stone);
    // cornices and balconies
    b.paint(band, K.blind).box(-w, H - 0.28, 0, w, H, 0.42, 'z').box(-w, 4.02, 0, w, 4.2, 0.2, 'z');
    for (let y = 4.2 + 3; y < H - 1; y += 3) b.box(-w, y - 0.12, 0, w, y, 0.1, 'z');
    const deepB = 0.62;
    b.paint(band, K.blind).box(-w + 0.3, 4.2, 0, w - 0.3, 4.34, deepB, 'z');
    b.paint('#15181a', K.railing).quad([-w + 0.3, 4.34, deepB - 0.03], [w - 0.3, 4.34, deepB - 0.03], [w - 0.3, 5.3, deepB - 0.03], [-w + 0.3, 5.3, deepB - 0.03]);
    // mansard in zinc with its small windows
    const R = 2.7, I = 1.15, zinc = pick(['#6d757c', '#5d666e', '#78807f']);
    b.paint(zinc, K.zinc, h.seed).quad([-w, H, 0], [w, H, 0], [w, H + R, -I], [-w, H + R, -I]).quad([w, H, -deep], [-w, H, -deep], [-w, H + R, -deep + I], [w, H + R, -deep + I]);
    b.quad([-w, H + R, -I], [w, H + R, -I], [w, H + R + 0.6, -deep / 2], [-w, H + R + 0.6, -deep / 2]).quad([w, H + R, -deep + I], [-w, H + R, -deep + I], [-w, H + R + 0.6, -deep / 2], [w, H + R + 0.6, -deep / 2]);
    b.paint(stone, K.blind, h.seed).box(w - 0.18, H, -deep + 0.1, w, H + R + 1, -0.1).box(-w, H, -deep + 0.1, -w + 0.18, H + R + 1, -0.1);
    const bays = Math.max(1, Math.floor(wide / 2.3 + 0.35)), step = wide / bays;
    for (let i = 0; i < bays; i++) { const x = -w + (i + 0.5) * step; b.paint(zinc, K.zinc).box(x - 0.62, H + 0.2, -1.2, x + 0.62, H + 2.1, -0.18, 'yz'); b.paint('#e6dcc8').box(x - 0.52, H + 0.35, -0.2, x + 0.52, H + 1.95, -0.12, 'z'); b.paint('#10171b', K.metal).box(x - 0.4, H + 0.45, -0.14, x + 0.4, H + 1.85, -0.09, 'z'); }
    chimney(2, H + R, '#b07a5c');
    shopAwning(3.35, 0.6);
  } else if (h.style === 'germany') {
    const wall = pick(PLASTER), tile = pick(TILE);
    walls(K.germany, wall);
    b.paint('#3a2418').box(-w, 3.28, 0, w, 3.46, 0.16, 'z').box(-w, H - 0.2, 0, w, H, 0.12, 'z');
    if (wide < deep * 1.05 && rng() < 0.75) gable(w * 1.15, tile, wall, K.germany); else ridge(deep * 0.36, 0.5, tile, K.tiles, wall);
    chimney(1, H + 1.4, '#8a5540');
    shopAwning(2.75, 0.45);
  } else if (h.style === 'denmark') {
    const wall = NORDIC[(h.seed * 5) % NORDIC.length], tile = pick([...TILE, '#4b4f55']);
    walls(K.denmark, wall);
    b.paint('#efe9da').box(-w, H - 0.22, 0, w, H, 0.2, 'z').box(-w, 3.24, 0, w, 3.38, 0.09, 'z');
    if (rng() < 0.7) gable(w * 1.2, tile, wall, K.blind); else ridge(deep * 0.42, 0.3, tile, K.tiles, wall);
    chimney(1, H + 1.6, '#8a5540');
    shopAwning(2.75, 0.4);
  } else if (h.style === 'palace') {
    b.paint('#ffffff', K.glass, h.seed); b.quad([-w, 0, -3], [w, 0, -3], [w, 12.8, -3], [-w, 12.8, -3]).quad([w, 0, -3], [w, 0, -deep], [w, 12.8, -deep], [w, 12.8, -3]).quad([-w, 0, -deep], [-w, 0, -3], [-w, 12.8, -3], [-w, 12.8, -deep]);
    // big white roof on thin columns, and the shell of the hall above
    b.paint('#f1eee6', K.blind).box(-w - 1.5, 12.6, -deep - 1, w + 1.5, 13.7, 1.2, '');
    for (let x = -w + 2; x <= w - 1.9; x += (wide - 4) / 9) if (Math.abs(x) > 2.6) b.paint('#f4f1ea', K.blind).tube(x, 0, 0.1, 0.24, 0.24, 12.6, 14, false);
    b.paint('#dd5229', K.blind).box(-6, 0, -3.1, -5.2, 6.2, 0.4).box(5.2, 0, -3.1, 6, 6.2, 0.4).box(-6, 5.4, -3.1, 6, 6.2, 0.4, '');
    b.paint('#c9ced2', K.zinc, 3);
    const rings = 7, sides = 28, P = (i: number, j: number): [number, number, number] => { const a = (j / sides) * Math.PI * 2, u = (i / rings) * (Math.PI / 2); return [Math.cos(a) * Math.cos(u) * (w - 2), 13.6 + Math.sin(u) * 8, -deep / 2 + Math.sin(a) * Math.cos(u) * (deep / 2 - 1)]; };
    const N = (p: readonly number[]): [number, number, number] => { const l = [p[0] / (w - 2) ** 2, (p[1] - 13.6) / 64, (p[2] + deep / 2) / (deep / 2 - 1) ** 2], k = Math.hypot(...l) || 1; return [l[0] / k, l[1] / k, l[2] / k]; };
    for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) { const a = P(i, j + 1), c = P(i, j), d = P(i + 1, j), e = P(i + 1, j + 1); b.quad(a, c, d, e, [j * 3, i * 2, j * 3 + 3, i * 2 + 2], [N(a), N(c), N(d), N(e)]); }
  } else if (h.style === 'gym') {
    b.paint('#a4573d', K.brick, h.seed).quad([-w, 0, 0], [w, 0, 0], [w, H, 0], [-w, H, 0]); b.paint('#a4573d', K.brick, -1).quad([w, 0, 0], [w, 0, -deep], [w, H, -deep], [w, H, 0]).quad([-w, 0, -deep], [-w, 0, 0], [-w, H, 0], [-w, H, -deep]);
    // vault
    const n = 14, A = (i: number): [number, number] => { const a = (i / n) * Math.PI; return [Math.cos(a) * (w + 0.4), H + Math.sin(a) * 4.6]; };
    for (let i = 0; i < n; i++) { const [x0, y0] = A(i), [x1, y1] = A(i + 1); b.paint('#8f979b', K.zinc, 7).quad([x0, y0, 0.6], [x0, y0, -deep], [x1, y1, -deep], [x1, y1, 0.6]); b.paint('#a4573d', K.brick, -1).quad([0, H, 0], [x0, y0, 0], [x1, y1, 0], [x1, y1, 0], [0, 0, 2, 2]); }
    b.paint('#efe9da', K.blind).box(-w, H - 0.25, 0, w, H + 0.1, 0.25, 'z').box(-2.2, 0, 0, 2.2, 3.5, 0.3, 'z');
  } else { // clock tower at the end of the avenue
    b.paint('#d8c6a4', K.france, h.seed).box(-3.4, 0, -6.8, 3.4, 17, 0); b.paint('#e4d6ba', K.blind).box(-3.7, 16.8, -7.1, 3.7, 17.4, 0.3, '').box(-2.9, 17.4, -6.3, 2.9, 23, -0.5).box(-3.3, 23, -6.7, 3.3, 23.5, -0.1, '');
    b.paint('#d8c6a4', K.blind).box(-5, 0, -9.8, 5, 9.5, -0.6);
    b.paint('#6b747b', K.zinc); for (let i = 0; i < 4; i++) { b.at(front[0] - 3.4, 23.5, front[1], (i * Math.PI) / 2); b.quad([-3, 0, 3], [3, 0, 3], [0, 9, 0], [0, 9, 0]); }
    b.at(front[0], 0, front[1], TURN[h.face]);
    // clock: dial and hands
    for (const z of [-0.44]) { b.paint('#0d3b46'); for (let i = 0; i < 28; i++) { const a = (i / 28) * 6.2832, c = ((i + 1) / 28) * 6.2832; b.paint('#f7f2e6').quad([0, 20.2, z], [Math.cos(a) * 1.9, 20.2 + Math.sin(a) * 1.9, z], [Math.cos(c) * 1.9, 20.2 + Math.sin(c) * 1.9, z], [Math.cos(c) * 1.9, 20.2 + Math.sin(c) * 1.9, z]); }
      for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.2832, x = Math.cos(a) * 1.6, y = 20.2 + Math.sin(a) * 1.6; b.paint('#14262b').box(x - 0.07, y - 0.07, z, x + 0.07, y + 0.07, z + 0.03, 'z'); }
      b.paint('#14262b').box(-0.06, 20.2, z, 0.06, 21.6, z + 0.05, 'z').box(-1, 20.14, z, 0, 20.28, z + 0.05, 'z'); }
  }
  b.world();
}

export function buildTown(): THREE.BufferGeometry {
  const b = new Mason(), rng = makeRng(5);
  /* floors, a few millimetres above each other */
  b.paint('#a39a8d', K.paving).floor(-92, -64, 98, QUAY - 1.2, -0.014);
  b.paint('#b8a68c', K.avenue).floor(-HALF, -3.6, -15, 3.6, -0.007).floor(15, -3.6, 26, 3.6, -0.007);
  b.paint('#b8a68c', K.avenue).at(0, 0, 0, Math.PI / 2).floor(-QUAY + 1.2, -3.6, -15, 3.6, -0.007).floor(15, -3.6, 34, 3.6, -0.007).world();
  b.paint('#c9b897', K.square);
  for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2, c = ((i + 1) / 48) * Math.PI * 2, r = SQUARE.r, q = [[0, 0], [Math.cos(c) * r, Math.sin(c) * r], [Math.cos(a) * r, Math.sin(a) * r]]; b.quad([0, 0, 0], [q[1][0], 0, q[1][1]], [q[2][0], 0, q[2][1]], [q[2][0], 0, q[2][1]]); }
  b.paint('#ffffff', K.grass).floor(-HALF, -34, -28.5, -18, 0);
  b.paint('#ffffff', K.court).floor(COURT_AT.x - 22.4, -12, COURT_AT.x + 22.4, 12, -0.003, COURT_AT.x, COURT_AT.z);
  b.paint('#b1a592', K.quay).floor(-HALF - 11, QUAY - 1.2, HALF + 11, QUAY, -0.004).quad([-91, -2, QUAY], [91, -2, QUAY], [91, 0, QUAY], [-91, 0, QUAY]);
  b.paint('#8a6a48', K.planks).at(0, 0, QUAY, Math.PI / 2).floor(-(PIER.z - QUAY), -PIER.x, 0, PIER.x, -0.002).world();
  b.paint('#5c452e').box(-PIER.x, -0.35, QUAY, PIER.x, -0.01, PIER.z, 'yYz');
  for (let z = QUAY + 2; z < PIER.z; z += 4.5) for (const s of [-1, 1]) b.paint('#4c3a28', K.bark).tube(s * (PIER.x - 0.15), -2, z, 0.17, 0.17, 1, 8);

  for (const h of HOUSES) house(b, h);

  /* the square: basin and pedestal of the golden ball */
  b.paint('#d8ccb4', K.blind).tube(0, 0, 0, SQUARE.statue, SQUARE.statue, 0.55, 40, false); b.tube(0, 0, 0, SQUARE.statue - 0.35, SQUARE.statue - 0.35, 0.55, 40, false);
  for (let i = 0; i < 40; i++) { const a = (i / 40) * 6.2832, c = ((i + 1) / 40) * 6.2832, o = SQUARE.statue, n = o - 0.35; b.quad([Math.cos(c) * o, 0.55, Math.sin(c) * o], [Math.cos(a) * o, 0.55, Math.sin(a) * o], [Math.cos(a) * n, 0.55, Math.sin(a) * n], [Math.cos(c) * n, 0.55, Math.sin(c) * n]); }
  b.paint('#123c44', K.metal).tube(0, 0, 0, SQUARE.statue - 0.3, SQUARE.statue - 0.3, 0.42, 40); b.paint('#cbbd9f', K.blind).tube(0, 0.4, 0, 1.15, 0.85, 1.5, 24).tube(0, 1.5, 0, 0.7, 0.55, 2.3, 24);

  /* furniture */
  for (const [x, z] of LAMPS) {
    b.paint('#1d2a2d', K.blind).tube(x, 0, z, 0.13, 0.08, 0.7, 8, false).tube(x, 0.7, z, 0.05, 0.045, 3.7, 8, false).tube(x, 4.35, z, 0.27, 0.05, 4.6, 8);
    b.paint('#ffe2b0', K.lamp).tube(x, 3.75, z, 0.13, 0.22, 4.32, 8);
    if (Math.abs(z) === 3.9 || (Math.abs(x) === 7 && z === 23)) { const c = rng() < 0.5 ? '#f4683d' : '#0b4d5b', s = z > 0 ? 1 : -1; b.paint(c, K.plain).box(x + 0.08, 2.1, z - 0.015, x + 0.62, 3.5, z + 0.015); b.paint('#fff8ec').box(x + 0.14, 2.32 + (s > 0 ? 0 : 0.6), z - 0.02, x + 0.56, 2.4 + (s > 0 ? 0 : 0.6), z + 0.02); }
  }
  for (const [x, z] of MASTS) { b.paint('#39454a', K.metal).tube(x, 0, z, 0.16, 0.09, 9, 10); const s = Math.sign(COURT_AT.z - z); b.paint('#2a3336').box(x - 0.9, 8.6, z, x + 0.9, 9.3, z + s * 0.25, ''); b.paint('#fff3d8', K.lamp).box(x - 0.82, 8.66, z + s * 0.24, x + 0.82, 9.22, z + s * 0.27, ''); }
  for (const [x, z, yaw] of BENCHES) {
    b.at(x, 0, z, yaw); b.paint('#8b5a34', K.planks);
    for (let i = 0; i < 4; i++) b.box(-0.9, 0.43, -0.22 + i * 0.12, 0.9, 0.47, -0.12 + i * 0.12, ''); for (let i = 0; i < 3; i++) b.box(-0.9, 0.56 + i * 0.13, -0.29, 0.9, 0.66 + i * 0.13, -0.25, '');
    b.paint('#1d2a2d').box(-0.75, 0, -0.27, -0.69, 0.92, -0.21).box(0.69, 0, -0.27, 0.75, 0.92, -0.21).box(-0.75, 0, 0.16, -0.69, 0.44, 0.22).box(0.69, 0, 0.16, 0.75, 0.44, 0.22); b.world();
  }
  for (const [x, z] of TABLES) {
    b.paint('#d7dbd9', K.metal).tube(x, 0, z, 0.2, 0.03, 0.05, 10).tube(x, 0.05, z, 0.025, 0.025, 2.35, 6, false).tube(x, 0.7, z, 0.36, 0.36, 0.74, 18);
    b.paint(rng() < 0.5 ? '#dd5229' : '#0b4d5b', K.awning).tube(x, 2.2, z, 1.15, 0.05, 2.65, 8, false);
    for (const a of [0.5, 2.7, 4.6]) { const px = x + Math.cos(a) * 0.72, pz = z + Math.sin(a) * 0.72; b.at(px, 0, pz, -a - Math.PI / 2); b.paint('#a8794a', K.plain).box(-0.2, 0.42, -0.2, 0.2, 0.46, 0.2, '').box(-0.2, 0.55, -0.22, 0.2, 0.86, -0.19, ''); b.paint('#22302f').box(-0.2, 0, -0.2, -0.17, 0.42, -0.17).box(0.17, 0, -0.2, 0.2, 0.42, -0.17).box(-0.2, 0, 0.17, -0.17, 0.42, 0.2).box(0.17, 0, 0.17, 0.2, 0.42, 0.2); b.world(); }
  }
  for (const t of TREES) { b.paint('#6a5640', K.bark, t.seed).tube(t.x, 0, t.z, 0.2 * t.size, 0.11 * t.size, 2.9 * t.size, 8, false); if (t.z > -18) b.paint('#3a2c20').tube(t.x, -0.01, t.z, 0.62, 0.6, 0.02, 12); }
  /* harbour: mooring posts, chain, boats, lighthouse */
  for (let x = -76; x <= 76; x += 8) if (Math.abs(x) > 6) b.paint('#22302f', K.metal).tube(x, 0, QUAY - 0.4, 0.17, 0.13, 0.42, 10).tube(x, 0.42, QUAY - 0.4, 0.21, 0.18, 0.54, 10);
  for (const [x, z, s, hex] of [[-20, 50.5, 1, '#f1ede2'], [-37, 51, 1.2, '#0b4d5b'], [-57, 50.2, 0.9, '#c8452f'], [18, 50.4, 1.1, '#e2a02b'], [36, 51, 1, '#f1ede2'], [58, 50.6, 1.25, '#2f6f8f'], [-10, 74, 1.4, '#f1ede2'], [44, 88, 1.6, '#dd5229']] as const) {
    b.at(x, -1.15, z, Math.PI / 2);
    const L = 3.6 * s, W = 1.25 * s, T = 1.1 * s;
    b.paint(hex, K.blind);
    for (const e of [1, -1]) { const q = [[e * W * 0.62, -0.2, -L], [e * W * 0.62, -0.2, L * 0.4], [e * W, T, L * 0.4], [e * W, T, -L]] as [number, number, number][]; if (e > 0) b.quad(q[1], q[0], q[3], q[2]); else b.quad(q[0], q[1], q[2], q[3]); const p = [[e * W * 0.62, -0.2, L * 0.4], [0, 0, L * 1.1], [0, T * 1.15, L * 1.25], [e * W, T, L * 0.4]] as [number, number, number][]; if (e > 0) b.quad(p[1], p[0], p[3], p[2]); else b.quad(p[0], p[1], p[2], p[3]); }
    b.quad([W * 0.62, -0.2, -L], [-W * 0.62, -0.2, -L], [-W, T, -L], [W, T, -L]); b.paint('#a37a4d', K.planks).quad([-W, T * 0.9, L * 0.4], [W, T * 0.9, L * 0.4], [W, T * 0.9, -L], [-W, T * 0.9, -L]).quad([-W, T * 0.9, L * 0.4], [0, T * 1.05, L * 1.2], [W, T * 0.9, L * 0.4], [W, T * 0.9, L * 0.4]);
    b.paint('#f4f1ea', K.blind).box(-W * 0.55, T * 0.9, -L * 0.55, W * 0.55, T * 0.9 + 0.9 * s, L * 0.1); b.paint('#10191d', K.metal).box(-W * 0.56, T * 0.9 + 0.4 * s, -L * 0.4, W * 0.56, T * 0.9 + 0.7 * s, L * 0.02);
    b.paint('#c9b48c', K.bark).tube(0, T, L * 0.2, 0.07, 0.04, 8 * s, 6); b.paint('#d8c49a').box(-0.05, T + 1.3 * s, -L * 0.75, 0.05, T + 1.42 * s, L * 0.2, ''); b.paint('#efe9da').box(-0.12, T + 1.42 * s, -L * 0.72, 0.12, T + 1.66 * s, L * 0.18, ''); b.world();
  }
  const lz = PIER.z + 6; b.paint('#8d877b', K.quay).tube(0, -3, lz, 6.4, 5.6, 0, 20);
  ['#c8452f', '#f4f1ea', '#c8452f', '#f4f1ea', '#c8452f'].forEach((c, i) => b.paint(c, K.blind).tube(0, i * 2.6, lz, 2.2 - i * 0.16, 2.2 - (i + 1) * 0.16, (i + 1) * 2.6, 24, false));
  b.paint('#f4f1ea', K.blind).tube(0, 13, lz, 2, 2, 13.25, 24); b.paint('#ffe2b0', K.lamp).tube(0, 13.25, lz, 0.9, 0.9, 14.9, 14); b.paint('#c8452f', K.zinc).tube(0, 14.9, lz, 1.3, 0.05, 16.4, 16);
  /* doors of the places */
  // the two open places: a board on two thin posts
  for (const p of PLACES) if (p.open) { b.at(p.x, 0, p.z, TURN[p.face]); b.paint('#241a14', K.metal); for (const s of [-1, 1]) b.box(s * 2.5 - 0.045, 0, -0.06, s * 2.5 + 0.045, 4.08, 0.02, 'z'); b.world(); }
  for (const p of PLACES) if (!p.open) { const back = p.id === 'palace' ? -2.95 : p.id === 'gym' ? 0.3 : 0; b.at(p.x, 0, p.z, TURN[p.face]); b.paint('#dd5229', K.plain).box(-1.35, 0, back, -1.12, 2.75, back + 0.2, 'z').box(1.12, 0, back, 1.35, 2.75, back + 0.2, 'z').box(-1.35, 2.52, back, 1.35, 2.75, back + 0.2, 'z'); b.paint('#ffd9a0', K.lamp).quad([-1.12, 0, back + 0.06], [1.12, 0, back + 0.06], [1.12, 2.52, back + 0.06], [-1.12, 2.52, back + 0.06]); b.paint('#241a14').box(-1.12, 0, back + 0.05, -1.04, 2.52, back + 0.12, 'z').box(1.04, 0, back + 0.05, 1.12, 2.52, back + 0.12, 'z').box(-0.05, 0, back + 0.05, 0.05, 2.52, back + 0.12, 'z').box(-1.12, 0, back + 0.05, 1.12, 0.35, back + 0.11, 'z'); b.world(); }
  return b.geometry();
}

/** boards with the names above the doors; the text is drawn once on a canvas */
export function buildSigns(font: string): THREE.Mesh {
  const list = PLACES, W = 1024, R = 128, canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = R * list.length;
  const g = canvas.getContext('2d')!, position: number[] = [], uv: number[] = [], index: number[] = [], normal: number[] = [], m = new THREE.Matrix4(), v = new THREE.Vector3();
  list.forEach((p, i) => {
    g.fillStyle = '#07363f'; g.fillRect(0, i * R, W, R); g.fillStyle = '#f4683d'; g.fillRect(0, i * R + R - 12, W, 12);
    g.fillStyle = '#fff8ec'; g.textAlign = 'center'; g.textBaseline = 'middle';
    let s = 84; do { g.font = `800 ${s}px ${font}`; s -= 4; } while (g.measureText(p.name.toUpperCase()).width > W - 60 && s > 30);
    g.fillText(p.name.toUpperCase(), W / 2, i * R + R / 2 - 2);
    const wide = p.id === 'palace' ? 11.4 : p.open ? 5.2 : 4.6, high = wide / 8, big = p.id === 'palace', y = big ? 5.8 : p.id === 'gym' ? 3.05 : p.open ? 3.75 : 3.0, [dx, dz] = p.open ? [p.x, p.z] : [p.x, p.z];
    const sides = p.open ? [0, Math.PI] : [0];
    for (const turn of sides) {
      m.makeRotationY(TURN[p.face] + turn).setPosition(dx, y, dz);
      const z = big ? 0.46 : p.open ? 0.03 : p.id === 'gym' ? 0.42 : 0.28, k = position.length / 3;
      for (const [x, h, u, t] of [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]]) { v.set((x * wide) / 2, (h * high) / 2, z).applyMatrix4(m); position.push(v.x, v.y, v.z); v.set(0, 0, 1).transformDirection(m); normal.push(v.x, v.y, v.z); uv.push(u, 1 - (i + 1 - t) / list.length); }
      index.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3)); geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3)); geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geometry.setIndex(index);
  const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: '#ffffff', emissiveIntensity: 0.45, roughness: 0.5 }));
  mesh.name = 'enseignes';
  return mesh;
}

/** crowns of the trees: cards of leaves on a round shell, lit like a ball */
export function buildLeaves(): THREE.InstancedMesh {
  const size = 256, canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!, rng = makeRng(3);
  for (let i = 0; i < 150; i++) {
    const a = rng() * 6.2832, r = Math.sqrt(rng()) * 104, x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r, l = 11 + rng() * 9;
    g.save(); g.translate(x, y); g.rotate(rng() * 6.2832); const k = 0.55 + rng() * 0.45; g.fillStyle = `rgb(${Math.round(98 * k + 18)},${Math.round(136 * k + 14)},${Math.round(44 * k)})`;
    g.beginPath(); g.moveTo(-l, 0); g.quadraticCurveTo(0, -l * 0.72, l, 0); g.quadraticCurveTo(0, l * 0.72, -l, 0); g.fill(); g.restore();
  }
  const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [], q = new THREE.Quaternion(), v = new THREE.Vector3(), c = new THREE.Vector3(), up = new THREE.Vector3();
  for (let i = 0; i < 64; i++) {
    const y = 1 - (2 * (i + 0.5)) / 64, a = i * 2.39996, r = Math.sqrt(1 - y * y), deep = 0.72 + rng() * 0.36;
    up.set(Math.cos(a) * r, y, Math.sin(a) * r); c.copy(up).multiplyScalar(deep); c.y *= 0.82; if (c.y < -0.5) c.y = -0.5 + rng() * 0.2;
    q.setFromEuler(new THREE.Euler(rng() * 6.3, rng() * 6.3, rng() * 6.3)).slerp(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), up), 0.55);
    const k = position.length / 3, s = 0.46 + rng() * 0.16;
    for (const [x, h] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { v.set(x * s, h * s, 0).applyQuaternion(q).add(c); position.push(v.x, v.y, v.z); v.multiplyScalar(0.6).add(up).normalize(); normal.push(v.x, v.y, v.z); uv.push((x + 1) / 2, (h + 1) / 2); }
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3)); geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3)); geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geometry.setIndex(index);
  const material = new THREE.MeshStandardMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.85, envMapIntensity: 0.8 });
  // both faces of a card take the light of the crown, not their own
  material.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;'); };
  const mesh = new THREE.InstancedMesh(geometry, material, TREES.length), m = new THREE.Matrix4(), tint = new THREE.Color();
  TREES.forEach((t, i) => {
    m.compose(new THREE.Vector3(t.x, 3.9 * t.size, t.z), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.seed * 1.7), new THREE.Vector3(1.75, 1.9, 1.75).multiplyScalar(t.size)); mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, tint.setHSL(0.17 + ((t.seed * 37) % 10) * 0.012, 0.5, 0.72 + ((t.seed * 13) % 7) * 0.03));
  });
  mesh.name = 'feuillage';
  return mesh;
}
export { doorstep };
