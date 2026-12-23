/**
 * What moves at every image: name and freshness of the athletes, loading of the shot, small goal to aim, mini court. Plain elements moved with
 * transforms; nothing is measured while the match runs.
 */
import { COURT, GOAL } from '../../shared/constants';
import type { GameView, ScreenPoint, Settings } from '../../shared/contracts';
import { arcPoint } from '../../shared/court';
import type { FrameState, MatchConfig, PlayerFrame } from '../../shared/types';
import { contrast, inkOn } from '../lib/color';
import type { Person } from './state';

/** same colours as the rings drawn on the floor by the 3D view (src/render/view/markers.ts) */
export const CONTROLLER_COLORS = ['#ff6a4d', '#36c5ff', '#ffc933', '#b78bff'] as const;
export const controllerColor = (i: number) => CONTROLLER_COLORS[((i % 4) + 4) % 4];

function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: Element): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent?.appendChild(e);
  return e;
}

/** label under the feet of an athlete: over his head it would hide the ball, which is always high in this game */
class Tag {
  readonly root: HTMLDivElement;
  private readonly num: HTMLElement;
  private readonly name: HTMLElement;
  private readonly fresh: HTMLElement;
  private readonly load: HTMLElement;
  private readonly goal: HTMLElement;
  private readonly dot: HTMLElement;
  private readonly keeper: HTMLElement;
  private pid = '';
  private shown = false;
  private stamina = -1;
  private charge = -1;
  private aim = '';
  /** half of the width, measured only when the name changes */
  half = 40;
  x = 0;
  y = 0;

  constructor(host: Element, readonly controller: number) {
    this.root = make('div', controller < 0 ? 'h-tag h-tag--other' : 'h-tag', host);
    if (controller >= 0) this.root.style.setProperty('--who', controllerColor(controller));
    const text = make('span', 'h-tag-text', this.root);
    this.num = make('b', '', text);
    this.name = make('span', '', text);
    this.fresh = make('i', '', make('span', 'h-tag-fresh', this.root));
    this.load = make('i', '', make('span', 'h-tag-load', this.root));
    this.goal = make('span', 'h-tag-goal', this.root);
    this.keeper = make('b', '', this.goal);
    this.dot = make('i', '', this.goal);
  }

  person(p: Person | undefined, names: boolean): void {
    const pid = p ? `${p.pid}${names}` : '';
    if (pid === this.pid) return;
    this.pid = pid;
    this.num.textContent = p ? String(p.num) : '';
    this.name.textContent = p && names ? p.name : '';
    this.name.hidden = !names;
    this.half = this.root.offsetWidth / 2 || 40;
  }

  show(on: boolean): void {
    if (on === this.shown) return;
    this.shown = on;
    this.root.classList.toggle('is-on', on);
  }

  place(x: number, y: number): void {
    this.x = x; this.y = y;
    this.root.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  }

  state(stamina: number, charge: number): void {
    const s = Math.round(stamina * 50) / 50;
    if (s !== this.stamina) {
      this.stamina = s;
      this.fresh.style.transform = `scaleX(${s})`;
      this.root.classList.toggle('is-tired', s < 0.35);
    }
    const c = Math.round(charge * 60) / 60;
    if (c !== this.charge) {
      if (c > 0 !== this.charge > 0) this.root.classList.toggle('is-loading', c > 0);
      this.charge = c;
      this.load.style.transform = `scaleX(${c})`;
      this.root.classList.toggle('is-full', c > 0.93);
    }
  }

  /** Point of the goal seen by the shooter: x from -1 (left post) to 1, y from 0 (floor) to 1 (bar). `keeper` = place he covers on the same line, null when he is not in the way; `side`, `up` = where there is room for the drawing. */
  target(x: number | null, y = 0, keeper: number | null = null, side = false, up = false): void {
    const key = x === null ? '' : `${x.toFixed(2)} ${y.toFixed(2)} ${keeper?.toFixed(2)} ${side} ${up}`;
    if (key === this.aim) return;
    this.aim = key;
    this.goal.classList.toggle('is-on', x !== null);
    if (x === null) return;
    this.goal.classList.toggle('is-left', side);
    this.goal.classList.toggle('is-up', up);
    this.dot.style.transform = `translate(${(x * 50).toFixed(1)}cqw, ${(-y * 100).toFixed(1)}cqh)`;
    this.keeper.hidden = keeper === null;
    if (keeper !== null) this.keeper.style.transform = `translate(${(keeper * 50).toFixed(1)}cqw, 0)`;
  }
}

/** redraws of the mini court per second */
const RADAR_RATE = 18;

class Radar {
  readonly canvas: HTMLCanvasElement;
  private readonly floor: HTMLCanvasElement;
  private wait = 0;
  private turned = false;
  private w = 0;
  private h = 0;
  private k = 1;
  private readonly dots: { fill: string; ring: string }[];

  constructor(host: Element, config: MatchConfig) {
    this.canvas = make('canvas', 'h-radar', host);
    this.canvas.setAttribute('aria-hidden', 'true');
    this.floor = document.createElement('canvas');
    // the shirt, and a ring that separates it from the floor of the drawing
    this.dots = config.teams.flatMap((t) => [t.kit, t.gkKit].map((kit) => ({ fill: kit.shirt, ring: contrast(kit.shirt, '#0b4d5b') > 2.2 ? '#0a1315' : inkOn(kit.shirt) })));
  }

  /** called when the size of the picture or the camera changes: the attack goes in the same direction as on the picture */
  resize(turned = this.turned): void {
    this.turned = turned;
    this.canvas.classList.toggle('is-turned', turned);
    this.k = Math.min(2, window.devicePixelRatio || 1);
    this.w = this.canvas.clientWidth; this.h = this.canvas.clientHeight;
    if (!this.w) return;
    for (const c of [this.canvas, this.floor]) { c.width = Math.round(this.w * this.k); c.height = Math.round(this.h * this.k); }
    this.drawFloor();
    this.wait = 0;
  }

  private at(x: number, z: number, up: number): [number, number] {
    const long = this.turned ? this.h : this.w, s = (long - 10) / (COURT.halfLength * 2);
    return this.turned ? [this.w / 2 + z * up * s, this.h / 2 - x * up * s] : [this.w / 2 + x * s, this.h / 2 + z * s];
  }

  private drawFloor(): void {
    const g = this.floor.getContext('2d')!;
    g.setTransform(this.k, 0, 0, this.k, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    g.fillStyle = '#0b4d5b';
    g.fillRect(0, 0, this.w, this.h);
    g.strokeStyle = '#fff8ec'; g.lineWidth = 1.25;
    const line = (points: [number, number][], close = false) => { g.beginPath(); points.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); if (close) g.closePath(); };
    for (const end of [1, -1]) {
      const arc = (r: number) => Array.from({ length: 33 }, (_, i) => { const p = arcPoint(end, r, -1 + i / 16); return this.at(p.x, p.z, 1); });
      line(arc(6), true); g.fillStyle = '#f4683d'; g.fill();
      line(arc(6)); g.stroke();
      g.setLineDash([3, 3]); g.globalAlpha = 0.7;
      const free = Array.from({ length: 41 }, (_, i) => arcPoint(end, 9, -1 + i / 20)).filter((p) => Math.abs(p.z) <= COURT.halfWidth).map((p) => this.at(p.x, p.z, 1));
      line(free); g.stroke();
      g.setLineDash([]); g.globalAlpha = 1;
    }
    const L = COURT.halfLength, W = COURT.halfWidth;
    line([this.at(-L, -W, 1), this.at(L, -W, 1), this.at(L, W, 1), this.at(-L, W, 1)], true); g.stroke();
    line([this.at(0, -W, 1), this.at(0, W, 1)]); g.stroke();
  }

  draw(frame: FrameState, dt: number, up: number, mine: readonly number[]): void {
    this.wait -= dt;
    if (this.wait > 0 || !this.w) return;
    this.wait = 1 / RADAR_RATE;
    const g = this.canvas.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.floor, 0, 0);
    g.setTransform(this.k, 0, 0, this.k, 0, 0);
    const r = Math.max(3, Math.min(this.w, this.h) * 0.036);
    const disc = (x: number, y: number, radius: number, fill: string, ring: string, width: number) => {
      g.beginPath(); g.arc(x, y, radius, 0, 7); g.fillStyle = fill; g.fill(); g.lineWidth = width; g.strokeStyle = ring; g.stroke();
    };
    for (const p of frame.players) {
      if (!p.on) continue;
      const d = this.dots[p.side * 2 + (p.slot % 7 === 0 ? 1 : 0)];
      const [x, y] = this.at(p.x, p.z, up);
      const who = mine.indexOf(p.slot);
      if (who >= 0) disc(x, y, r * 1.5, d.fill, controllerColor(who), r * 0.75); else disc(x, y, r, d.fill, d.ring, 1);
    }
    const [bx, by] = this.at(frame.ball.x, frame.ball.z, up);
    disc(bx, by, r * 0.72, '#ffb81f', '#0a1315', 1.25);
  }
}

export interface LiveOptions {
  host: HTMLElement;
  view: GameView;
  config: MatchConfig;
  people: ReadonlyMap<string, Person>;
  /** indexes of the controllers of this device */
  locals: readonly number[];
}

export class LiveLayer {
  readonly root: HTMLDivElement;
  private readonly tags: Tag[];
  private readonly other: Tag;
  private readonly radar: Radar;
  private readonly point: ScreenPoint = { x: 0, y: 0, visible: false };
  private width = 0;
  private height = 0;
  private visible = false;
  private withRadar: boolean | null = null;
  private turned = false;
  private readonly mine: number[] = [];
  /** the athlete who has the ball is named after a moment: names must not blink during quick passes */
  private owner = -1;
  private ownerTime = 0;

  constructor(private readonly o: LiveOptions) {
    this.root = make('div', 'h-live', o.host);
    this.root.setAttribute('aria-hidden', 'true');
    this.other = new Tag(this.root, -1);
    this.tags = o.locals.map((i) => new Tag(this.root, i));
    this.radar = new Radar(this.root, o.config);
  }

  resize(width: number, height: number): void {
    this.width = width; this.height = height;
    this.radar.resize(this.turned);
  }

  update(frame: FrameState, dt: number, visible: boolean, settings: Settings, touch: (controller: number) => boolean): void {
    if (visible !== this.visible) { this.visible = visible; this.root.classList.toggle('is-on', visible); }
    if (settings.radar !== this.withRadar) {
      this.withRadar = settings.radar;
      this.root.classList.toggle('has-radar', settings.radar);
      this.radar.resize();
    }
    if (!visible) return;
    const { view, people, locals } = this.o;
    const up = view.screenUp;

    this.mine.length = 0;
    locals.forEach((controller, i) => {
      const tag = this.tags[i];
      const p = frame.players[frame.controlled[controller]];
      this.mine[controller] = p?.on ? p.slot : -1;
      if (!p?.on) { tag.show(false); return; }
      tag.person(people.get(p.pid), settings.names);
      const seen = this.foot(p, up, tag);
      const charge = frame.charge[controller] ?? 0;
      tag.state(p.stamina, charge);
      // seen from the side the mouth of the goal is a thin slot: the small one shows where the ball will go. On a screen it is above the thumb
      const aim = frame.aim[controller], dir = frame.teams[p.side].dir;
      if (aim && !touch(controller)) {
        const k = frame.players[(1 - p.side) * 7], way = COURT.halfLength * dir - p.x, ahead = (k.x - p.x) * dir;
        const covers = k.on && ahead > 0.4 ? ((p.z + ((k.z - p.z) * way) / (k.x - p.x)) * dir) / GOAL.halfWidth : null;
        tag.target(Math.max(-1, Math.min(1, (aim[0] * dir) / GOAL.halfWidth)), Math.max(0, Math.min(1, aim[1] / GOAL.height)),
          covers !== null && Math.abs(covers) < 1.1 ? covers : null, tag.x > this.width * 0.8, tag.y > this.height * 0.8);
      } else tag.target(null);
      tag.show(seen);
    });
    this.spread();

    const owner = frame.ball.owner;
    if (owner !== this.owner) { this.owner = owner; this.ownerTime = 0; } else this.ownerTime += dt;
    const h = frame.players[owner];
    if (settings.names && h?.on && !this.mine.includes(owner) && this.ownerTime > 0.25) {
      this.other.person(people.get(h.pid), true);
      this.other.show(this.foot(h, up, this.other));
    } else this.other.show(false);

    if (settings.radar) {
      const turned = Math.abs(up[0]) > Math.abs(up[1]);
      if (turned !== this.turned) { this.turned = turned; this.radar.resize(turned); }
      this.radar.draw(frame, dt, turned ? Math.sign(up[0]) || 1 : 1, this.mine);
    }
  }

  /** just under the ring of the athlete, whatever the camera; false when he is out of the picture (the view draws an arrow) */
  private foot(p: PlayerFrame, up: readonly [number, number], tag: Tag): boolean {
    const q = this.o.view.project(p.x - up[0] * 0.62, 0, p.z - up[1] * 0.62, this.point);
    if (!q.visible) return false;
    const x = Math.max(tag.half + 6, Math.min(this.width - tag.half - 6, q.x));
    tag.place(x, Math.min(this.height - 44, q.y + 2));
    return true;
  }

  /** two athletes close to each other: the labels go one under the other */
  private spread(): void {
    for (let i = 1; i < this.tags.length; i++) for (let j = 0; j < i; j++) {
      const a = this.tags[i], b = this.tags[j];
      if (Math.abs(a.x - b.x) < a.half + b.half && Math.abs(a.y - b.y) < 26) a.place(a.x, b.y + 27);
    }
  }

  dispose(): void { this.root.remove(); }
}
