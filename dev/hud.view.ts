/**
 * Stand-in for the 3D view, only for the dev page of the HUD: the hall drawn flat in a 2D canvas with the perspective of the television
 * camera (or of the camera behind the attack). Enough to judge if the HUD is readable and out of the way.
 */
import { COURT, GOAL } from '../src/shared/constants';
import type { CameraMode, GameView, ScreenPoint, Settings } from '../src/shared/contracts';
import { arcPoint } from '../src/shared/court';
import { damp } from '../src/shared/math';
import type { FrameState, Kit, MatchConfig, PlayerData } from '../src/shared/types';

type P3 = [number, number, number];

export class FlatView implements GameView {
  screenUp: [number, number] = [0, -1];
  screenRight: [number, number] = [1, 0];
  cinematic = false;
  onSkip: () => void = () => undefined;
  private readonly g: CanvasRenderingContext2D;
  private cfg!: MatchConfig;
  private w = 1;
  private h = 1;
  private mode: CameraMode = 'tv';
  private zoom = 1;
  private cam = { x: 0, y: 9.2, z: 22.5, tx: 0, ty: 1, tz: 0, fov: 24 };
  private focusX = 0;
  private readonly speckles: [number, number, number][] = [];

  constructor(readonly canvas: HTMLCanvasElement) {
    this.g = canvas.getContext('2d')!;
    let s = 9;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 900; i++) this.speckles.push([r(), r(), r()]);
  }

  load(cfg: MatchConfig): Promise<void> { this.cfg = cfg; return Promise.resolve(); }
  applySettings(s: Settings): void { this.mode = s.camera; this.zoom = s.cameraZoom; }
  resize(): void {
    const k = Math.min(2, devicePixelRatio || 1);
    this.w = this.canvas.clientWidth; this.h = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.w * k); this.canvas.height = Math.round(this.h * k);
    this.g.setTransform(k, 0, 0, k, 0, 0);
  }
  skipCinematic(): void { this.cinematic = false; this.onSkip(); }
  dispose(): void { /* nothing to free */ }

  portrait(p: PlayerData, kit: Kit): Promise<string> {
    const c = document.createElement('canvas');
    c.width = 240; c.height = 300;
    const g = c.getContext('2d')!;
    g.fillStyle = kit.shirt; g.beginPath(); g.moveTo(20, 300); g.quadraticCurveTo(24, 190, 84, 178); g.lineTo(156, 178); g.quadraticCurveTo(216, 190, 220, 300); g.fill();
    g.fillStyle = '#c99872'; g.fillRect(98, 140, 44, 48); g.beginPath(); g.ellipse(120, 100, 44, 56, 0, 0, 7); g.fill();
    g.fillStyle = '#3a2a20'; g.beginPath(); g.ellipse(120, 66, 47, 34, 0, Math.PI, 0); g.fill();
    void p;
    return Promise.resolve(c.toDataURL('image/webp', 0.8));
  }

  /* ---------------- camera ---------------- */

  private place(f: FrameState, dt: number): void {
    const c = this.cam;
    const attack = f.possession === -1 ? 0 : f.possession;
    const dir = f.teams[attack].dir;
    const portrait = this.h > this.w;
    this.focusX = dt ? damp(this.focusX, f.ball.x * 0.72 + dir * 3.2, 2, dt) : f.ball.x * 0.72 + dir * 3.2;
    if (this.mode === 'behind' || this.mode === 'player') {
      c.x = this.focusX - dir * 17; c.y = 6.5; c.z = f.ball.z * 0.4; c.tx = this.focusX + dir * 8; c.ty = 1; c.tz = 0; c.fov = portrait ? 52 : 38;
      this.screenUp = [dir, 0]; this.screenRight = [0, dir];
    } else {
      const close = this.mode === 'tvClose';
      c.x = this.focusX * (close ? 0.7 : 0.45); c.y = close ? 5.4 : 9.2; c.z = close ? 16 : 22.5; c.tx = this.focusX; c.ty = 0.8; c.tz = 0; c.fov = portrait ? 46 : close ? 30 : 26;
      const yaw = Math.atan2(c.tz - c.z, c.tx - c.x);
      this.screenUp = [Math.cos(yaw), Math.sin(yaw)]; this.screenRight = [-Math.sin(yaw), Math.cos(yaw)];
    }
    c.fov /= this.zoom;
  }

  private at(x: number, y: number, z: number): { x: number; y: number; d: number } {
    const c = this.cam;
    const yaw = Math.atan2(c.tz - c.z, c.tx - c.x), flatD = Math.hypot(c.tx - c.x, c.tz - c.z), pitch = Math.atan2(c.ty - c.y, flatD);
    const dx = x - c.x, dy = y - c.y, dz = z - c.z;
    const flat = dx * Math.cos(yaw) + dz * Math.sin(yaw);
    const depth = Math.max(0.05, flat * Math.cos(pitch) + dy * Math.sin(pitch));
    const up = dy * Math.cos(pitch) - flat * Math.sin(pitch), right = dz * Math.cos(yaw) - dx * Math.sin(yaw);
    const k = this.h / 2 / Math.tan((c.fov * Math.PI) / 360) / depth;
    return { x: this.w / 2 + right * k, y: this.h / 2 - up * k, d: k };
  }

  project(x: number, y: number, z: number, out: ScreenPoint = { x: 0, y: 0, visible: false }): ScreenPoint {
    const p = this.at(x, y, z);
    out.x = p.x; out.y = p.y;
    out.visible = p.x > 0 && p.x < this.w && p.y > 0 && p.y < this.h;
    return out;
  }

  /* ---------------- drawing ---------------- */

  private path(points: P3[], close = false): void {
    const g = this.g;
    g.beginPath();
    points.forEach((p, i) => { const q = this.at(...p); if (i) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y); });
    if (close) g.closePath();
  }
  private line(points: P3[], width = 0.05): void {
    if (points.length < 2) return; // dash of the 9 m line outside the court
    const mid = this.at(...points[points.length >> 1]);
    this.g.lineWidth = Math.max(1, mid.d * width);
    this.path(points);
    this.g.stroke();
  }
  private arc(end: number, radius: number, from = -1, to = 1): P3[] {
    return Array.from({ length: 41 }, (_, i) => { const p = arcPoint(end, radius, from + ((to - from) * i) / 40); return [p.x, 0, p.z] as P3; });
  }

  render(f: FrameState, _events: readonly unknown[], dt: number): void {
    if (this.canvas.clientWidth !== this.w || this.canvas.clientHeight !== this.h) this.resize();
    if (!this.cfg) return;
    this.place(f, dt);
    const g = this.g, { w, h } = this;
    g.fillStyle = '#10181c'; g.fillRect(0, 0, w, h);
    // stands and boards on the far side
    const far = this.at(0, 0, -13).y, top = this.at(0, 9, -26).y;
    g.fillStyle = '#1a262b'; g.fillRect(0, top, w, far - top);
    for (const [a, b, c] of this.speckles) { g.fillStyle = c > 0.7 ? '#5b6a70' : c > 0.4 ? '#37474d' : '#8a6a5a'; g.fillRect(a * w, top + b * (far - top - 26), 3, 4); }
    g.fillStyle = '#203038'; this.path([[-32, 0, -13], [32, 0, -13], [32, 0, 13], [-32, 0, 13]], true); g.fill();
    g.fillStyle = '#e7ded0'; this.path([[-22, 0, -12.4], [22, 0, -12.4], [22, 0.9, -12.4], [-22, 0.9, -12.4]], true); g.fill();
    g.fillStyle = '#1b5c86'; this.path([[-22, 0, -12], [22, 0, -12], [22, 0, 12], [-22, 0, 12]], true); g.fill();
    g.fillStyle = '#2a7fb0'; this.path([[-20, 0, -10], [20, 0, -10], [20, 0, 10], [-20, 0, 10]], true); g.fill();
    g.strokeStyle = '#fff'; g.lineCap = 'butt'; g.lineJoin = 'round';
    for (const end of [1, -1]) {
      g.fillStyle = '#e3703f';
      this.path([...this.arc(end, 6), [20 * end, 0, 7.5], [20 * end, 0, -7.5]], true); g.fill();
      this.line(this.arc(end, 6));
      for (let i = 0; i < 40; i += 1) { const s = -0.9 + i * 0.046; this.line(this.arc(end, 9, s, s + 0.024).slice(0, 41).filter((p) => Math.abs(p[2]) < 10)); }
      this.line([[13 * end, 0, -0.5], [13 * end, 0, 0.5]], 0.08);
    }
    this.line([[-20, 0, -10], [20, 0, -10]]); this.line([[-20, 0, 10], [20, 0, 10]]); this.line([[-20, 0, -10], [-20, 0, 10]]); this.line([[20, 0, -10], [20, 0, 10]]); this.line([[0, 0, -10], [0, 0, 10]]);

    const things: { z: number; draw: () => void }[] = [];
    for (const end of [1, -1]) things.push({ z: -1.5, draw: () => this.goalFrame(end) });
    for (const p of f.players) if (p.on) {
      const t = this.cfg.teams[p.side];
      const kit = p.slot % 7 === 0 ? t.gkKit : t.kit;
      const depth = (p.x - this.cam.x) * (this.cam.tx - this.cam.x) + (p.z - this.cam.z) * (this.cam.tz - this.cam.z);
      things.push({ z: -depth, draw: () => this.athlete(p.x, p.y, p.z, kit, p.num, p.ball) });
    }
    things.sort((a, b) => a.z - b.z).forEach((t) => t.draw());
    const b = this.at(f.ball.x, f.ball.y, f.ball.z);
    g.fillStyle = '#f2c230'; g.beginPath(); g.arc(b.x, b.y, Math.max(2.5, b.d * 0.11), 0, 7); g.fill();
    // ring of the athletes played on this device, as the real view does
    f.controlled.forEach((slot, i) => {
      const p = f.players[slot];
      if (!p || !COURT) return;
      const q = this.at(p.x, 0, p.z);
      g.strokeStyle = ['#ff6a4d', '#36c5ff', '#ffc933', '#b78bff'][i]; g.lineWidth = 2.5;
      g.beginPath(); g.ellipse(q.x, q.y, q.d * 0.5, q.d * 0.22, 0, 0, 7); g.stroke();
      const a = f.aim[i];
      if (a) {
        const r = this.at(COURT.halfLength * f.teams[p.side].dir, a[1], a[0]);
        g.strokeStyle = '#fff'; g.beginPath(); g.arc(r.x, r.y, Math.max(5, r.d * 0.17), 0, 7); g.stroke();
      }
    });
  }

  private goalFrame(end: number): void {
    const g = this.g, x = COURT.halfLength * end, z = GOAL.halfWidth, y = GOAL.height;
    g.strokeStyle = 'rgba(255,255,255,.35)';
    for (let i = 0; i <= 8; i++) this.line([[x, y, -z + (i * z) / 4], [x + end, 0, -z + (i * z) / 4]], 0.012);
    for (let i = 0; i <= 5; i++) this.line([[x + (end * i) / 5, y - (y * i) / 5, -z], [x + (end * i) / 5, y - (y * i) / 5, z]], 0.012);
    g.strokeStyle = '#e2332b';
    this.line([[x, 0, -z], [x, y, -z], [x, y, z], [x, 0, z]], 0.09);
  }

  private athlete(x: number, y: number, z: number, kit: Kit, num: number, ball: boolean): void {
    const g = this.g, a = this.at(x, y, z), k = a.d;
    if (k < 1) return;
    g.fillStyle = 'rgba(0,0,0,.25)'; g.beginPath(); const s = this.at(x, 0, z); g.ellipse(s.x, s.y, k * 0.4, k * 0.14, 0, 0, 7); g.fill();
    const box = (u: number, v: number, bw: number, bh: number, c: string) => { g.fillStyle = c; g.beginPath(); g.roundRect(a.x + u * k, a.y - v * k, bw * k, bh * k, k * 0.06); g.fill(); };
    box(-0.22, 0.86, 0.17, 0.8, '#c08a64'); box(0.05, 0.86, 0.17, 0.8, '#c08a64');
    box(-0.22, 0.5, 0.17, 0.42, kit.socks); box(0.05, 0.5, 0.17, 0.42, kit.socks);
    box(-0.25, 1.05, 0.5, 0.36, kit.shorts);
    box(-0.36, 1.55, 0.12, 0.55, '#c08a64'); box(0.24, ball ? 1.9 : 1.55, 0.12, 0.55, '#c08a64');
    box(-0.29, 1.62, 0.58, 0.64, kit.shirt);
    g.fillStyle = '#c08a64'; g.beginPath(); g.arc(a.x, a.y - 1.76 * k, 0.14 * k, 0, 7); g.fill();
    g.fillStyle = '#2b2019'; g.beginPath(); g.arc(a.x, a.y - 1.8 * k, 0.14 * k, Math.PI, 0); g.fill();
    if (k > 22) { g.fillStyle = kit.number; g.font = `800 ${Math.round(k * 0.36)}px Archivo Variable, sans-serif`; g.textAlign = 'center'; g.fillText(String(num), a.x, a.y - 1.16 * k); }
  }
}
