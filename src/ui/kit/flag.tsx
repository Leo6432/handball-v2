/**
 * National flags, simplified for small sizes and drawn on a 30 x 20 grid. Codes: IOC, three letters.
 * An unknown code gives a neutral flag with its letters.
 */
import { cx } from './controls';

type Shape = [d: string, fill: string];

/* ---- builders: each returns filled paths ---- */
const rect = (x: number, y: number, w: number, h: number, fill: string): Shape => [`M${x} ${y}h${w}v${h}h${-w}z`, fill];
const bands = (vertical: boolean, colors: string[], weights = colors.map(() => 1)): Shape[] => {
  const total = weights.reduce((a, b) => a + b, 0);
  let at = 0;
  return colors.map((c, i) => {
    const size = (weights[i] / total) * (vertical ? 30 : 20);
    const s = vertical ? rect(at, 0, size + 0.05, 20, c) : rect(0, at, 30, size + 0.05, c);
    at += size;
    return s;
  });
};
const H = (...colors: string[]) => bands(false, colors);
const V = (...colors: string[]) => bands(true, colors);
const HW = (weights: number[], ...colors: string[]) => bands(false, colors, weights);
const VW = (weights: number[], ...colors: string[]) => bands(true, colors, weights);
const nordic = (bg: string, cross: string, inner?: string): Shape[] => [
  rect(0, 0, 30, 20, bg), rect(8, 0, inner ? 6 : 4, 20, cross), rect(0, inner ? 7 : 8, 30, inner ? 6 : 4, cross),
  ...(inner ? [rect(9.6, 0, 2.8, 20, inner), rect(0, 8.6, 30, 2.8, inner)] : []),
];
const disc = (x: number, y: number, r: number, fill: string): Shape => [`M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`, fill];
const star = (x: number, y: number, r: number, fill: string, turn = 0, points = 5, inner = 0.382): Shape => {
  const p: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + turn + (i * Math.PI) / points;
    const k = i % 2 ? r * inner : r;
    p.push(`${(x + Math.cos(a) * k).toFixed(2)} ${(y + Math.sin(a) * k).toFixed(2)}`);
  }
  return [`M${p.join('L')}z`, fill];
};
/** moon opening to the right */
const moon = (x: number, y: number, r: number, fill: string, cut: string, shift = 0.3, k = 0.8): Shape[] => [disc(x, y, r, fill), disc(x + r * shift, y, r * k, cut)];
const hoist = (depth: number, fill: string): Shape => [`M0 0L${depth} 10L0 20z`, fill];
const shield = (x: number, y: number, w: number, h: number, fill: string): Shape => [`M${x} ${y}h${w}v${h * 0.55}q0 ${h * 0.3} ${-w / 2} ${h * 0.45}q${-w / 2} ${-h * 0.15} ${-w / 2} ${-h * 0.45}z`, fill];
const cross = (x: number, y: number, r: number, t: number, fill: string): Shape => [`M${x - t} ${y - r}h${2 * t}v${r - t}h${r - t}v${2 * t}h${-(r - t)}v${r - t}h${-2 * t}v${-(r - t)}h${-(r - t)}v${-2 * t}h${r - t}z`, fill];
const union = (x: number, y: number, w: number, h: number): Shape[] => {
  const p = (a: number, b: number) => `${(x + a * w).toFixed(2)} ${(y + b * h).toFixed(2)}`;
  return [
    rect(x, y, w, h, '#012169'),
    [`M${p(0, 0)}L${p(0.12, 0)}L${p(1, 0.86)}V${y + h}L${p(0.88, 1)}L${p(0, 0.14)}zM${p(1, 0)}L${p(1, 0.14)}L${p(0.12, 1)}L${p(0, 1)}V${(y + 0.86 * h).toFixed(2)}L${p(0.88, 0)}z`, '#fff'],
    [`M${p(0, 0)}L${p(1, 1)}L${p(0.94, 1)}L${p(0, 0.06)}zM${p(1, 0)}L${p(0, 1)}V${(y + 0.94 * h).toFixed(2)}L${p(0.94, 0)}z`, '#c8102e'],
    rect(x + w * 0.4, y, w * 0.2, h, '#fff'), rect(x, y + h * 0.33, w, h * 0.34, '#fff'),
    rect(x + w * 0.44, y, w * 0.12, h, '#c8102e'), rect(x, y + h * 0.4, w, h * 0.2, '#c8102e'),
  ];
};
/** serrated border at the hoist (Qatar, Bahrain) */
const teeth = (n: number, x: number, w: number, left: string, right: string): Shape[] => {
  let d = `M0 0H${x}`;
  for (let i = 0; i < n; i++) d += `L${x + w} ${((i + 0.5) * 20) / n}L${x} ${((i + 1) * 20) / n}`;
  return [rect(0, 0, 30, 20, right), [`${d}H0z`, left]];
};
const checks = (x: number, y: number, s: number, cols: number, rows: number, a: string, b: string): Shape[] => {
  let d = '';
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) if ((i + j) % 2 === 0) d += `M${x + i * s} ${y + j * s}h${s}v${s}h${-s}z`;
  return [rect(x, y, s * cols, s * rows, b), [d, a]];
};
const ringOfStars = (x: number, y: number, r: number, n: number, size: number, fill: string): Shape[] =>
  Array.from({ length: n }, (_, i) => star(x + Math.cos((i / n) * 2 * Math.PI) * r, y + Math.sin((i / n) * 2 * Math.PI) * r, size, fill));

const W = '#ffffff', K = '#111111';

const FLAGS: Record<string, Shape[]> = {
  // Europe
  FRA: V('#0a2f8f', W, '#e1000f'),
  GER: H(K, '#dd0000', '#ffce00'),
  ESP: [...HW([1, 2, 1], '#c60b1e', '#ffc400', '#c60b1e'), shield(6.5, 7, 4.5, 6.2, '#ad1519'), rect(7.3, 8, 1.4, 1.7, '#ffc400'), rect(8.8, 9.8, 1.4, 1.7, W)],
  DEN: nordic('#c8102e', W), SWE: nordic('#006aa7', '#fecc02'), FIN: nordic(W, '#003580'),
  NOR: nordic('#ba0c2f', W, '#00205b'), ISL: nordic('#02529c', W, '#dc1e35'), FAR: nordic(W, '#0065bd', '#ed2939'),
  GRL: [...H(W, '#d00c33'), ['M4.5 10a6.5 6.5 0 0 1 13 0z', '#d00c33'], ['M4.5 10a6.5 6.5 0 0 0 13 0z', W]],
  CRO: [...H('#e8112d', W, '#171796'), ...checks(12, 5.5, 1.2, 5, 6, '#e8112d', W)],
  SLO: [...H(W, '#005da4', '#ed1c24'), shield(5, 3.6, 5, 6.6, '#005da4'), ['M5.6 8.3l1-1.6.9.900 1-1.9 1.4 2.6q-.6 1.2-2.2 1.7-1.5-.5-2.1-1.7z', W]],
  SRB: [...H('#c6363c', '#0c4076', W), shield(6.5, 5, 6.5, 9, '#c6363c'), cross(9.75, 9, 2.5, 0.9, W), rect(7.8, 3.2, 3.9, 1.6, '#edb92e')],
  MNE: [rect(0, 0, 30, 20, '#d3ae3b'), rect(1.2, 1.2, 27.6, 17.6, '#c40308'), ['M15 5l1.6 1.8 4.9-1.3-1.6 5.2-2.8 1 .6 3.3H12.3l.6-3.3-2.8-1L8.5 5.5l4.9 1.3z', '#d3ae3b'], shield(13.7, 8.6, 2.6, 3.6, '#1d5e91')],
  BIH: [rect(0, 0, 30, 20, '#002395'), ['M8 0H27.5V20z', '#fecb00'], ...[0, 1, 2, 3, 4, 5].map((i) => star(6.5 + i * 3.4, 1.4 + i * 3.5, 1.4, W))],
  MKD: [rect(0, 0, 30, 20, '#d20000'), ['M0 0H4.5L15 9zM30 0H25.5L15 9zM0 20H4.5L15 11zM30 20H25.5L15 11zM0 8V12L15 10zM30 8V12L15 10zM13 0H17L15 9zM13 20H17L15 11z', '#ffe600'], disc(15, 10, 4.2, '#d20000'), disc(15, 10, 3.4, '#ffe600')],
  KOS: [rect(0, 0, 30, 20, '#244aa5'), ['M13 8l3.5-.8 3 2.3-1 3.5-3 3.5-3-2-1.5-3.5z', '#d0a650'], ...[0, 1, 2, 3, 4, 5].map((i) => star(8 + i * 2.8, 5.8 - Math.sin((i / 5) * Math.PI) * 2, 1, W))],
  ALB: [rect(0, 0, 30, 20, '#e41e20'), ['M15 4.5l1.2 1.7 1.6-.9.600 1.7 4-.8-1.3 2.4 1 .5-1.9 1.9 1.1.7-3.3 1 .6 1.2L16.2 14l-1.2 2.8L13.8 14l-2.4-.1.600-1.2-3.3-1 1.1-.7-1.9-1.9 1-.5L7.6 6.2l4 .8.6-1.7 1.6.9z', K]],
  HUN: H('#cd2a3e', W, '#436f4d'), POL: H(W, '#dc143c'), AUT: H('#c8102e', W, '#c8102e'), NED: H('#ae1c28', W, '#21468b'), LUX: H('#ed2939', W, '#00a1de'),
  POR: [...VW([2, 3], '#046a38', '#da291c'), disc(12, 10, 4, '#ffe900'), shield(9.9, 7.4, 4.2, 5.6, '#da291c'), shield(10.7, 8.2, 2.6, 3.9, W)],
  SUI: [rect(0, 0, 30, 20, '#da291c'), cross(15, 10, 6, 1.9, W)],
  LIE: [...H('#002b7f', '#ce1126'), ['M5 8q0-3 3.5-3t3.5 3z', '#ffd83d']],
  BEL: V(K, '#fdda24', '#ef3340'), ROU: V('#002b7f', '#fcd116', '#ce1126'), ITA: V('#008c45', '#f4f5f0', '#cd212a'), IRL: V('#169b62', W, '#ff883e'), AND: V('#10069f', '#fedd00', '#d50032'),
  MDA: [...V('#0046ae', '#ffd200', '#cc092f'), ['M15 5l2.6 2 .9 4-1.5 2.5L15 15.5l-2-2-1.5-2.5.9-4z', '#a77b3b'], shield(13.7, 8, 2.6, 4, '#cc092f')],
  CZE: [...H(W, '#d7141a'), hoist(15, '#11457e')],
  SVK: [...H(W, '#0b4ea2', '#ee1c25'), shield(4.5, 4, 8, 12, W), shield(5.1, 4.6, 6.8, 10.8, '#ee1c25'), rect(8, 6, 1, 6, W), rect(6.7, 7, 3.6, 0.9, W), rect(6.2, 9, 4.6, 0.9, W), ['M6.2 12.5q2.3-1.8 4.6 0q-.9 1.5-2.3 2.2q-1.4-.7-2.3-2.2z', '#0b4ea2']],
  BUL: H(W, '#00966e', '#d62612'), RUS: H(W, '#0039a6', '#d52b1e'), UKR: H('#0057b7', '#ffd700'), LTU: H('#fdb913', '#006a44', '#c1272d'),
  LAT: HW([2, 1, 2], '#9e3039', W, '#9e3039'), EST: H('#0072ce', K, W),
  BLR: [...HW([2, 1], '#c8313e', '#4aa657'), rect(0, 0, 3.2, 20, W), ['M1.6 0l1.6 2.5-1.6 2.5L0 2.5zM1.6 5l1.6 2.5-1.6 2.5L0 7.5zM1.6 10l1.6 2.5-1.6 2.5L0 12.5zM1.6 15l1.6 2.5-1.6 2.5L0 17.5z', '#c8313e']],
  GRE: [...bands(false, ['#0d5eaf', W, '#0d5eaf', W, '#0d5eaf', W, '#0d5eaf', W, '#0d5eaf']), rect(0, 0, 11.1, 11.1, '#0d5eaf'), rect(4.45, 0, 2.2, 11.1, W), rect(0, 4.45, 11.1, 2.2, W)],
  TUR: [rect(0, 0, 30, 20, '#e30a17'), ...moon(11.5, 10, 5, W, '#e30a17', 0.28), star(17.8, 10, 2.6, W, -0.32)],
  GBR: union(0, 0, 30, 20), ENG: [rect(0, 0, 30, 20, W), rect(13, 0, 4, 20, '#ce1124'), rect(0, 8, 30, 4, '#ce1124')],
  SCO: [rect(0, 0, 30, 20, '#005eb8'), ['M0 0h3.5L30 17.7V20h-3.5L0 2.3zM30 0h-3.5L0 17.7V20h3.5L30 2.3z', W]],
  CYP: [rect(0, 0, 30, 20, W), ['M8 9.5l4-1 2-1.5 4 .3L22.5 5l-2 3.5.3 1.7-5 2.3-4.3-.2z', '#d57800'], ['M10.5 13.5q4.5 3.5 9 0q-2 3.5-4.5 3.5t-4.5-3.5z', '#4e5b31']],
  MLT: [...V(W, '#cf142b'), cross(5, 5, 2.5, 0.9, '#b0b0b0')],
  GEO: [rect(0, 0, 30, 20, W), rect(13, 0, 4, 20, '#ff0000'), rect(0, 8, 30, 4, '#ff0000'), ...[[6.5, 4], [23.5, 4], [6.5, 16], [23.5, 16]].map(([x, y]) => cross(x, y, 1.8, 0.55, '#ff0000'))],
  ARM: H('#d90012', '#0033a0', '#f2a800'),
  AZE: [...H('#00b5e2', '#ef3340', '#509e2f'), ...moon(14, 10, 2.6, W, '#ef3340', 0.35), star(17.8, 10, 1.6, W, 0.39, 8, 0.6)],
  ISR: [rect(0, 0, 30, 20, W), rect(0, 2.2, 30, 2.6, '#0038b8'), rect(0, 15.2, 30, 2.6, '#0038b8'), ['M15 5.9l3.5 6.1h-7zM15 7.5l-2.1 3.7h4.2zM15 14.1l-3.5-6.1h7zM15 12.5l2.1-3.7h-4.2z', '#0038b8']],
  // Africa
  EGY: [...H('#ce1126', W, K), ['M15 7l1 1.2 2-.7-.4 4.3-1.6.3.300 1.2h-2.6l.3-1.2-1.6-.3-.4-4.3 2 .7z', '#c09300']],
  TUN: [rect(0, 0, 30, 20, '#e70013'), disc(15, 10, 5.5, W), ...moon(15, 10, 3.8, '#e70013', W, 0.3), star(16.3, 10, 1.9, '#e70013', -0.32)],
  ALG: [...V('#006233', W), ...((): Shape[] => [['M18.3 5.7A5 5 0 1 0 18.3 14.3A4 4 0 1 1 18.3 5.7z', '#d21034']])(), star(17.3, 10, 2.4, '#d21034', -0.32)],
  MAR: [rect(0, 0, 30, 20, '#c1272d'), ['M15 4.5l1.3 4H20.5l-3.4 2.5 1.3 4L15 12.5l-3.4 2.5 1.3-4L9.5 8.5h4.2zM15 7.1l-.7 2.2h-2.3l1.9 1.4-.7 2.2 1.8-1.4 1.8 1.4-.7-2.2 1.9-1.4h-2.3z', '#006233']],
  LBA: [...HW([1, 2, 1], '#e70013', K, '#239e46'), ...moon(14, 10, 3, W, K, 0.3), star(17.5, 10, 1.7, W, -0.32)],
  ANG: [...H('#cc092f', K), ['M12 6.5a5 5 0 0 1 5.5 7.5l-1.3-.9A3.5 3.5 0 0 0 12 8z', '#ffcb00'], star(14, 9.5, 2, '#ffcb00'), ['M11 13.5l1-1.2 7 3-.6 1.2z', '#ffcb00']],
  CPV: [...HW([6, 1, 1, 1, 3], '#003893', W, '#cf2027', W, '#003893'), ...ringOfStars(11.5, 12.5, 4.5, 10, 1.1, '#f7d116')],
  CMR: [...V('#007a5e', '#ce1126', '#fcd116'), star(15, 10, 3.2, '#fcd116')],
  GUI: V('#ce1126', '#fcd116', '#009460'), MLI: V('#14b53a', '#fcd116', '#ce1126'), CIV: V('#f77f00', W, '#009e60'), NGR: V('#008751', W, '#008751'), GAB: H('#009e60', '#fcd116', '#3a75c4'),
  SEN: [...V('#00853f', '#fdef42', '#e31b23'), star(15, 10, 3, '#00853f')],
  COD: [rect(0, 0, 30, 20, '#007fff'), ['M0 20v-5.5L24 0h6v5.5L6 20z', '#f7d618'], ['M0 20v-3.8L26.5 0H30v3.8L3.5 20z', '#ce1021'], star(5.5, 5.5, 3.8, '#f7d618')],
  CGO: [rect(0, 0, 30, 20, '#fbde4a'), ['M0 0h20L0 20z', '#009543'], ['M30 20H10L30 0z', '#dc241f']],
  BEN: [...H('#fcd116', '#e8112d'), rect(0, 0, 12, 20, '#008751')], TOG: [...bands(false, ['#006a4e', '#ffce00', '#006a4e', '#ffce00', '#006a4e']), rect(0, 0, 12, 12, '#d21034'), star(6, 6.3, 4, W)],
  BUR: [...H('#ef2b2d', '#009e49'), star(15, 10, 4, '#fcd116')], GHA: [...H('#ce1126', '#fcd116', '#006b3f'), star(15, 10, 3.4, K)],
  MAD: [...H('#fc3d32', '#007e3a'), rect(0, 0, 10, 20, W)], KEN: [...HW([6, 1, 6, 1, 6], K, W, '#bb0000', W, '#006600'), ['M15 3.5q4 6.5 0 13q-4-6.5 0-13z', '#bb0000'], ['M15 7q2 3 0 6q-2-3 0-6z', W]],
  RWA: [...HW([2, 1, 1], '#00a1de', '#fad201', '#20603d'), star(24, 5, 3, '#fad201', 0, 12, 0.5)], ZAM: [rect(0, 0, 30, 20, '#198a00'), rect(20, 8, 3.3, 12, '#de2010'), rect(23.3, 8, 3.3, 12, K), rect(26.6, 8, 3.4, 12, '#ef7d00'), ['M21 5l3-1.5 1.3 1 1.3-1 3 1.5-3 .5-1.3 1-1.3-1z', '#ef7d00']],
  ETH: [...H('#009a44', '#fedd00', '#ef3340'), disc(15, 10, 4.5, '#0645b1'), star(15, 10, 3.4, '#fedd00')], RSA: [...H('#e03c31', '#001489'), ['M0 0h4.5L16 7.7H30v4.6H16L4.5 20H0z', W], ['M0 1.2L13.5 10 0 18.8zM0 0h2L15 8.6H30v2.8H15L2 20H0z', '#007749'], ['M0 3.5L9.5 10 0 16.5z', '#ffb81c'], ['M0 5.2L7 10 0 14.8z', K]],
  SUD: [...H('#d21034', W, K), ['M0 0L10 10L0 20z', '#007229']], MTN: [...HW([1, 5, 1], '#d01c1f', '#00a95c', '#d01c1f'), ['M9 7.5a6.2 6.2 0 0 0 12 0A7 7 0 0 1 9 7.5z', '#ffd700'], star(15, 7.5, 1.9, '#ffd700')],
  COM: [...bands(false, ['#ffc61e', W, '#ce1126', '#3a75c4']), hoist(13, '#009639'), ...moon(5, 10, 3, W, '#009639', 0.3)],
  // Asia, Oceania
  QAT: teeth(9, 8, 3.2, W, '#8a1538'), BRN: teeth(5, 7, 5, W, '#ce1126'),
  KSA: [rect(0, 0, 30, 20, '#006c35'), rect(8, 13, 14, 1, W), rect(19.5, 12.2, 0.9, 2.6, W), ['M8 6h2v3.5H8zM11 5.5h1.3v4H11zM13.3 7h3v2.5h-3zM17.3 5.5h1.3v4h-1.3zM19.6 6.5H22v3h-2.4z', W]],
  KUW: [...H('#007a3d', W, '#ce1126'), ['M0 0L8 6.67V13.33L0 20z', K]], UAE: [...H('#00732f', W, K), rect(0, 0, 8, 20, '#ff0000')],
  OMA: [...H(W, '#db161b', '#008000'), rect(0, 0, 8, 20, '#db161b'), cross(4, 4, 2, 0.6, W)], IRQ: [...H('#ce1126', W, K), rect(8.5, 8.6, 3, 2.8, '#007a3d'), rect(13.5, 8.6, 3, 2.8, '#007a3d'), rect(18.5, 8.6, 3, 2.8, '#007a3d')],
  IRI: [...H('#239f40', W, '#da0000'), ['M15 7.5q-3 2.5 0 5q3-2.5 0-5zM14.7 7h.6v6h-.6z', '#da0000']], JOR: [...H(K, W, '#007a3d'), hoist(15, '#ce1126'), star(5, 10, 1.9, W, 0, 7, 0.5)],
  SYR: [...H('#007a3d', W, K), star(9, 10, 2, '#ce1126'), star(15, 10, 2, '#ce1126'), star(21, 10, 2, '#ce1126')], LBN: [...HW([1, 2, 1], '#ed1c24', W, '#ed1c24'), ['M15 5.6l4 3.6h-2l3 3h-4.3v2.2h-1.4v-2.2H10l3-3h-2z', '#00a651']],
  PLE: [...H(K, W, '#007a3d'), hoist(10, '#ce1126')], YEM: H('#ce1126', W, K),
  JPN: [rect(0, 0, 30, 20, W), disc(15, 10, 6, '#bc002d')],
  KOR: [rect(0, 0, 30, 20, W), ['M10 10a5 5 0 0 1 10 0z', '#cd2e3a'], ['M10 10a5 5 0 0 0 10 0z', '#0047a0'], disc(12.5, 10, 2.5, '#cd2e3a'), disc(17.5, 10, 2.5, '#0047a0'), rect(3.3, 3.2, 3.6, 0.7, K), rect(3.3, 4.5, 3.6, 0.7, K), rect(3.3, 5.8, 3.6, 0.7, K), rect(23.1, 3.2, 3.6, 0.7, K), rect(23.1, 4.5, 1.5, 0.7, K), rect(25.2, 4.5, 1.5, 0.7, K), rect(23.1, 5.8, 3.6, 0.7, K), rect(3.3, 14.2, 3.6, 0.7, K), rect(3.3, 15.5, 1.5, 0.7, K), rect(5.4, 15.5, 1.5, 0.7, K), rect(3.3, 16.8, 3.6, 0.7, K), rect(23.1, 14.2, 1.5, 0.7, K), rect(25.2, 14.2, 1.5, 0.7, K), rect(23.1, 15.5, 1.5, 0.7, K), rect(25.2, 15.5, 1.5, 0.7, K), rect(23.1, 16.8, 1.5, 0.7, K), rect(25.2, 16.8, 1.5, 0.7, K)],
  CHN: [rect(0, 0, 30, 20, '#ee1c25'), star(5.5, 5.5, 3.2, '#ffde00'), star(10.5, 2.5, 1.1, '#ffde00', 0.4), star(12.5, 4.8, 1.1, '#ffde00', 0.1), star(12.5, 7.8, 1.1, '#ffde00', 0.6), star(10.5, 10, 1.1, '#ffde00', 0.3)],
  HKG: [rect(0, 0, 30, 20, '#de2910'), star(15, 10, 6, W, 0.2, 5, 0.55)], TPE: [rect(0, 0, 30, 20, W), ['M15 3.5l3 2.5-3 8-3-8z', '#0033a0']],
  IND: [...H('#ff9933', W, '#138808'), ['M15 7.1a2.9 2.9 0 1 0 0 5.8a2.9 2.9 0 0 0 0-5.8zM15 7.8a2.2 2.2 0 1 1 0 4.4a2.2 2.2 0 0 1 0-4.4zM14.8 7.8h.4v4.4h-.4zM12.8 9.8h4.4v.4h-4.4z', '#000080']],
  UZB: [...HW([6, 0.5, 6, 0.5, 6], '#0099b5', '#ce1126', W, '#ce1126', '#1eb53a'), ...moon(5, 3.3, 2.2, W, '#0099b5', 0.3)], KAZ: [rect(0, 0, 30, 20, '#00afca'), star(16, 8.5, 4.5, '#fec50c', 0, 16, 0.6), ['M8.5 11.5q7.5 6 15 0q-2.5 5-7.5 5t-7.5-5z', '#fec50c']],
  AUS: [rect(0, 0, 30, 20, '#012169'), ...union(0, 0, 15, 10), star(7.5, 15, 2.7, W, 0, 7, 0.45), ...[[22.5, 4], [22.5, 16.5], [19, 9], [26, 8]].map(([x, y]) => star(x, y, 1.5, W, 0, 7, 0.45))],
  NZL: [rect(0, 0, 30, 20, '#012169'), ...union(0, 0, 15, 10), ...[[22.5, 4], [22.5, 16], [19.3, 9], [25.7, 8.5]].map(([x, y]) => star(x, y, 1.7, '#c8102e'))],
  // Americas
  BRA: [rect(0, 0, 30, 20, '#009739'), ['M15 2.5L27 10 15 17.5 3 10z', '#fedd00'], disc(15, 10, 4.2, '#012169'), ['M11 9q4.5-.8 8 2l-.4 1q-3.6-2.6-7.7-2z', W]],
  ARG: [...H('#74acdf', W, '#74acdf'), star(15, 10, 2.6, '#f6b40e', 0, 16, 0.65)],
  CHI: [...H(W, '#d52b1e'), rect(0, 0, 10, 10, '#0039a6'), star(5, 5.2, 2.7, W)],
  URU: [...bands(false, [W, '#0038a8', W, '#0038a8', W, '#0038a8', W, '#0038a8', W]), rect(0, 0, 11.1, 11.1, W), star(5.5, 5.6, 4, '#fcd116', 0, 12, 0.6)],
  PAR: [...H('#d52b1e', W, '#0038a8'), disc(15, 10, 2.7, '#009b3a'), disc(15, 10, 2, W), star(15, 10, 1.3, '#fedf00')],
  MEX: [...V('#006341', W, '#c8102e'), ['M13 7.5l2-1 2 1.5.3 2.5-1.3 1.3 1.5 1-2.5 1-2.5-1 1.2-1.2z', '#8f4620']],
  CUB: [...bands(false, ['#002a8f', W, '#002a8f', W, '#002a8f']), hoist(15, '#cf142b'), star(5, 10.2, 3, W)], PUR: [...bands(false, ['#ed0000', W, '#ed0000', W, '#ed0000']), hoist(15, '#0050f0'), star(5, 10.2, 3, W)],
  USA: [...bands(false, Array.from({ length: 13 }, (_, i) => (i % 2 ? W : '#b22234'))), rect(0, 0, 13, 10.75, '#3c3b6e'), ...[0, 1, 2].flatMap((j) => [0, 1, 2, 3].map((i) => star(2.2 + i * 2.9, 2.2 + j * 3.2, 1, W)))],
  CAN: [...VW([1, 2, 1], '#ff0000', W, '#ff0000'), ['M15 3.8l1.3 2.4 1.2-.6-.5 3.4 1.9-1.8.5 1 2-.2-.8 1.9 1 .8-3.3 2.7.4 1.2-3.3-.4v2.6h-.8v-2.6l-3.3.4.4-1.2L8.4 10.7l1-.8-.8-1.9 2 .2.500-1L13 9l-.5-3.4 1.2.6z', '#ff0000']],
  COL: HW([2, 1, 1], '#fcd116', '#003893', '#ce1126'), ECU: [...HW([2, 1, 1], '#ffdd00', '#034ea2', '#ed1c24'), disc(15, 9.5, 2.8, '#8f4620')],
  VEN: [...H('#ffcc00', '#00247d', '#cf142b'), ...[0, 1, 2, 3, 4, 5, 6].map((i) => star(10.5 + i * 1.5, 11 - Math.sin((i / 6) * Math.PI) * 2, 0.8, W))],
  PER: V('#d91023', W, '#d91023'), CRC: HW([1, 1, 2, 1, 1], '#002b7f', W, '#ce1126', W, '#002b7f'), GUA: V('#4997d0', W, '#4997d0'), NCA: H('#0067c6', W, '#0067c6'), HON: H('#00bce4', W, '#00bce4'),
  DOM: [rect(0, 0, 30, 20, W), rect(0, 0, 13, 8, '#002d62'), rect(17, 0, 13, 8, '#ce1126'), rect(0, 12, 13, 8, '#ce1126'), rect(17, 12, 13, 8, '#002d62')], HAI: [...H('#00209f', '#d21034'), rect(11, 7, 8, 6, W)],
};

/** countries of the database, in French */
export const COUNTRY: Record<string, string> = {
  FRA: 'France', GER: 'Allemagne', ESP: 'Espagne', DEN: 'Danemark', SWE: 'Suède', NOR: 'Norvège', FIN: 'Finlande', ISL: 'Islande', FAR: 'Îles Féroé', GRL: 'Groenland', CRO: 'Croatie', SLO: 'Slovénie', SRB: 'Serbie',
  MNE: 'Monténégro', BIH: 'Bosnie-Herzégovine', MKD: 'Macédoine du Nord', KOS: 'Kosovo', ALB: 'Albanie', HUN: 'Hongrie', POL: 'Pologne', AUT: 'Autriche', NED: 'Pays-Bas', LUX: 'Luxembourg', POR: 'Portugal', SUI: 'Suisse', LIE: 'Liechtenstein',
  BEL: 'Belgique', ROU: 'Roumanie', ITA: 'Italie', IRL: 'Irlande', AND: 'Andorre', MDA: 'Moldavie', CZE: 'Tchéquie', SVK: 'Slovaquie', BUL: 'Bulgarie', RUS: 'Russie', UKR: 'Ukraine', LTU: 'Lituanie', LAT: 'Lettonie', EST: 'Estonie', BLR: 'Biélorussie',
  GRE: 'Grèce', TUR: 'Turquie', GBR: 'Grande-Bretagne', ENG: 'Angleterre', SCO: 'Écosse', CYP: 'Chypre', MLT: 'Malte', GEO: 'Géorgie', ARM: 'Arménie', AZE: 'Azerbaïdjan', ISR: 'Israël', EGY: 'Égypte', TUN: 'Tunisie', ALG: 'Algérie', MAR: 'Maroc',
  LBA: 'Libye', ANG: 'Angola', CPV: 'Cap-Vert', CMR: 'Cameroun', GUI: 'Guinée', MLI: 'Mali', CIV: 'Côte d’Ivoire', NGR: 'Nigeria', GAB: 'Gabon', SEN: 'Sénégal', COD: 'RD Congo', CGO: 'Congo', BEN: 'Bénin', TOG: 'Togo', BUR: 'Burkina Faso', GHA: 'Ghana',
  MAD: 'Madagascar', KEN: 'Kenya', RWA: 'Rwanda', ZAM: 'Zambie', ETH: 'Éthiopie', RSA: 'Afrique du Sud', SUD: 'Soudan', MTN: 'Mauritanie', COM: 'Comores', QAT: 'Qatar', BRN: 'Bahreïn', KSA: 'Arabie saoudite', KUW: 'Koweït', UAE: 'Émirats arabes unis',
  OMA: 'Oman', IRQ: 'Irak', IRI: 'Iran', JOR: 'Jordanie', SYR: 'Syrie', LBN: 'Liban', PLE: 'Palestine', YEM: 'Yémen', JPN: 'Japon', KOR: 'Corée du Sud', CHN: 'Chine', HKG: 'Hong Kong', TPE: 'Taipei chinois', IND: 'Inde', UZB: 'Ouzbékistan', KAZ: 'Kazakhstan',
  AUS: 'Australie', NZL: 'Nouvelle-Zélande', BRA: 'Brésil', ARG: 'Argentine', CHI: 'Chili', URU: 'Uruguay', PAR: 'Paraguay', MEX: 'Mexique', CUB: 'Cuba', PUR: 'Porto Rico', USA: 'États-Unis', CAN: 'Canada', COL: 'Colombie', ECU: 'Équateur',
  VEN: 'Venezuela', PER: 'Pérou', CRC: 'Costa Rica', GUA: 'Guatemala', NCA: 'Nicaragua', HON: 'Honduras', DOM: 'République dominicaine', HAI: 'Haïti',
};
export const countryName = (code: string) => COUNTRY[code] ?? code;
export const hasFlag = (code: string) => code in FLAGS;

/** `size` is the height */
export function Flag({ code, size = '1em', class: cls, decorative }: { code: string; size?: string; class?: string; decorative?: boolean }) {
  const shapes = FLAGS[code];
  const name = countryName(code);
  return (
    <svg class={cx('k-flag', cls)} viewBox="0 0 30 20" style={{ height: size, width: `calc(${size} * 1.5)` }} role={decorative ? undefined : 'img'} aria-label={decorative ? undefined : name} aria-hidden={decorative ? 'true' : undefined}>
      {!decorative && <title>{name}</title>}
      {shapes
        ? shapes.map(([d, fill], i) => <path key={i} d={d} fill={fill} />)
        : <><path d="M0 0h30v20H0z" fill="var(--floor-soft)" /><text x="15" y="14.5" text-anchor="middle" class="k-flag-text">{code.slice(0, 3)}</text></>}
    </svg>
  );
}
