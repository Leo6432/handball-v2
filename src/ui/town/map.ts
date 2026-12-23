/** The small round map of the HUD and the big one of the panel, from the same drawing. */
import { COURT_AT, GATES, HALF, HOUSES, PIER, PLACES, QUAY, SQUARE, TREES, doorstep } from '../../town/plan';
import type { TownSession } from '../../town/session';
import { ME } from '../../town/session';
import { show } from '../../town/show';

const S = 5, X0 = -98, Z0 = -66, W = 196, H = 140;
const ROOF = { france: '#dcd2bd', germany: '#d99a72', denmark: '#c9b27d', palace: '#fff8ec', gym: '#c0674a', tower: '#fff8ec' } as const;

function drawing(): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = W * S; c.height = H * S;
  const g = c.getContext('2d')!;
  g.scale(S, S); g.translate(-X0, -Z0);
  const box = (hex: string, x0: number, z0: number, x1: number, z1: number) => { g.fillStyle = hex; g.fillRect(x0, z0, x1 - x0, z1 - z0); };
  box('#125f6c', X0, Z0, X0 + W, QUAY); box('#07363f', X0, QUAY, X0 + W, Z0 + H);
  box('#2f8896', -HALF, -3.6, 26, 3.6); box('#2f8896', -3.6, -34, 3.6, QUAY); box('#2f8896', -HALF, 38, HALF, QUAY); box('#9a7446', -PIER.x, QUAY, PIER.x, PIER.z);
  box('#3f7a4a', -HALF, -34, -28.5, -18);
  g.fillStyle = '#2f8896'; g.beginPath(); g.arc(0, 0, SQUARE.r, 0, 7); g.fill(); g.fillStyle = '#f4683d'; g.beginPath(); g.arc(0, 0, 6, 0, 7); g.fill(); g.fillStyle = '#ffb81f'; g.beginPath(); g.arc(0, 0, 2.6, 0, 7); g.fill();
  box('#0b4d5b', COURT_AT.x - 20, -10, COURT_AT.x + 20, 10);
  g.fillStyle = '#f4683d'; for (const s of [-1, 1]) { g.beginPath(); g.arc(COURT_AT.x + s * 20, 0, 6.8, s > 0 ? Math.PI / 2 : -Math.PI / 2, s > 0 ? Math.PI * 1.5 : Math.PI / 2); g.fill(); }
  g.strokeStyle = '#fff8ec'; g.lineWidth = 0.4; g.strokeRect(COURT_AT.x - 20, -10, 40, 20); g.beginPath(); g.moveTo(COURT_AT.x, -10); g.lineTo(COURT_AT.x, 10); g.stroke();
  for (const h of HOUSES) { box(ROOF[h.style], h.x0, h.z0, h.x1, h.z1); g.strokeStyle = 'rgb(10 19 21 / .28)'; g.lineWidth = 0.35; g.strokeRect(h.x0, h.z0, h.x1 - h.x0, h.z1 - h.z0); }
  g.fillStyle = '#2f6b3d'; for (const t of TREES) { g.beginPath(); g.arc(t.x, t.z, 1.7, 0, 7); g.fill(); }
  return c;
}
let picture: HTMLCanvasElement | null = null;

/** draws the town in `canvas`: `metres` across its width around the player, or everything when null */
export function drawMap(canvas: HTMLCanvasElement, session: TownSession, metres: number | null): void {
  const g = canvas.getContext('2d')!, ratio = Math.min(2, window.devicePixelRatio || 1), w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
  picture ??= drawing();
  const me = session.frame.players[ME], k = metres ? (w * ratio) / metres : Math.min((w * ratio) / W, (h * ratio) / H), cx = metres ? me.x : X0 + W / 2, cz = metres ? me.z : Z0 + H / 2;
  const at = (x: number, z: number): [number, number] => [canvas.width / 2 + (x - cx) * k, canvas.height / 2 + (z - cz) * k];
  g.fillStyle = '#07363f'; g.fillRect(0, 0, canvas.width, canvas.height);
  const [ox, oz] = at(X0, Z0); g.drawImage(picture, ox, oz, W * k, H * k);
  const dot = (x: number, z: number, r: number, fill: string, line = '') => { const [a, b] = at(x, z); g.beginPath(); g.arc(a, b, r * ratio, 0, 7); g.fillStyle = fill; g.fill(); if (line) { g.strokeStyle = line; g.lineWidth = 1.5 * ratio; g.stroke(); } };
  for (const c of show.coins) if (c.on) dot(c.x, c.z, metres ? 2.6 : 3, '#ffd873');
  for (const p of session.frame.players) if (p.on && p.slot !== ME) dot(p.x, p.z, metres ? 2.4 : 2.8, '#7fe0c4');
  PLACES.forEach((p, i) => {
    const [x, z] = doorstep(p);
    if (metres) { dot(x, z, 4.5, p.open ? '#7fe0c4' : '#ffb81f', '#0a1315'); return; }
    dot(x, z, 10, p.open ? '#7fe0c4' : '#ffb81f', '#0a1315');
    const [a, b] = at(x, z); g.fillStyle = '#0a1315'; g.font = `800 ${13 * ratio}px 'Archivo Variable', sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), a, b + ratio);
  });
  if (show.gate >= 0) { const [x, z] = GATES[show.gate]; let [a, b] = at(x, z); const m = canvas.width / 2, d = Math.hypot(a - m, b - m), r = m - 9 * ratio; if (metres && d > r) { a = m + ((a - m) / d) * r; b = m + ((b - m) / d) * r; } g.beginPath(); g.arc(a, b, 6.5 * ratio, 0, 7); g.fillStyle = '#f4683d'; g.fill(); g.strokeStyle = '#fff8ec'; g.lineWidth = 2 * ratio; g.stroke(); }
  const [a, b] = at(me.x, me.z), s = (metres ? 8 : 10) * ratio; g.save(); g.translate(a, b); g.rotate(me.yaw); g.beginPath(); g.moveTo(s, 0); g.lineTo(-s * 0.7, s * 0.72); g.lineTo(-s * 0.35, 0); g.lineTo(-s * 0.7, -s * 0.72); g.closePath(); g.fillStyle = '#fff8ec'; g.fill(); g.strokeStyle = '#0a1315'; g.lineWidth = 1.5 * ratio; g.stroke(); g.restore();
}
