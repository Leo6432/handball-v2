/**
 * Touch controls: a floating stick under the left thumb, five buttons on the arcs around the bottom right corner under the right one.
 * Everything is one layer that receives the fingers itself: a thumb that misses a button by a few millimetres still presses it, and
 * the page never scrolls, zooms or selects.
 */
import './touch.css';
import { Btn } from '../shared/types';
import { ButtonBuffer } from './edges';
import { emptyReading } from './reading';
import type { Reading } from './reading';
import type { Situation } from './situation';
import { TOUCH_BUTTONS, dragStick, hitButton, layoutTouch, swipeAim } from './touchlayout';
import type { Insets, StickState, TouchButton, TouchLayout } from './touchlayout';

const BTN: Record<TouchButton, Btn> = { shoot: Btn.Shoot, pass: Btn.Pass, feint: Btn.Feint, special: Btn.Special, sprint: Btn.Sprint };

type Names = Record<TouchButton, string>;
const ATTACK: Names = { shoot: 'Tir', pass: 'Passe', feint: 'Feinte', special: 'Spécial', sprint: 'Sprint' };
const DEFENCE: Names = { shoot: 'Neutraliser', pass: 'Changer', feint: 'Contre', special: 'Interception', sprint: 'Sprint' };
const NAMES: Record<Situation, Names> = {
  ball: ATTACK,
  support: { ...ATTACK, pass: 'Appel' },
  throw: { ...ATTACK, special: 'Lob' },
  defence: DEFENCE,
  keeper: DEFENCE,
  wait: ATTACK,
};
/** "Appel" replaces "Passe" only when the ball stays with somebody else: a pass in the air must not make the button blink */
const SUPPORT_DELAY = 700;

type Finger = { kind: 'stick' } | { kind: 'button'; button: TouchButton; x: number; y: number; swipe: { x: number; y: number } | null };

const SVG = 'http://www.w3.org/2000/svg';
function svg(name: string, attrs: Record<string, string | number>, parent?: Element): SVGElement {
  const e = document.createElementNS(SVG, name);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  parent?.appendChild(e);
  return e;
}
function div(className: string, parent?: Element): HTMLDivElement {
  const e = document.createElement('div');
  e.className = className;
  parent?.appendChild(e);
  return e;
}

/** ball seen from the front: a disc and three seams */
function drawBall(parent: Element): void {
  const s = svg('svg', { viewBox: '-26 -26 52 52', class: 'tc-ball' }, parent);
  svg('circle', { r: 24, class: 'tc-ball-skin' }, s);
  svg('path', { d: 'M-22.500-8.500Q0 5 22.500-8.500M-9 22.300Q2 0-9-22.300M9 22.300Q14 6 24 1', class: 'tc-ball-seam' }, s);
}

interface Parts {
  root: HTMLDivElement;
  stick: HTMLDivElement;
  knob: HTMLDivElement;
  arcs: SVGElement;
  solid: SVGElement;
  dashed: SVGElement;
  goal: HTMLDivElement;
  goalDot: HTMLDivElement;
  gauge: SVGElement;
  buttons: Record<TouchButton, { box: HTMLDivElement; text: HTMLSpanElement }>;
}

function build(): Parts {
  const root = div('tc');
  root.setAttribute('aria-hidden', 'true');
  const arcs = svg('svg', { class: 'tc-arcs' }, root);
  const solid = svg('path', { class: 'tc-solid' }, arcs);
  const dashed = svg('path', { class: 'tc-dashed' }, arcs);

  const stick = div('tc-stick', root);
  const rings = svg('svg', { viewBox: '-100 -100 200 200', class: 'tc-rings' }, stick);
  svg('circle', { r: 97, class: 'tc-ring9' }, rings);
  svg('circle', { r: 64, class: 'tc-ring6' }, rings);
  const knob = div('tc-knob', stick);
  drawBall(knob);

  const buttons = {} as Parts['buttons'];
  for (const b of TOUCH_BUTTONS) {
    const box = div(`tc-btn tc-${b}`, root);
    const text = document.createElement('span');
    box.appendChild(text);
    buttons[b] = { box, text };
  }
  const g = svg('svg', { viewBox: '0 0 100 100', class: 'tc-gauge' }, buttons.shoot.box);
  const gauge = svg('circle', { cx: 50, cy: 50, r: 46, pathLength: 100, 'stroke-dasharray': '0 100' }, g);

  const goal = div('tc-goal', root);
  const goalDot = div('tc-goal-dot', goal);
  return { root, stick, knob, arcs, solid, dashed, goal, goalDot, gauge, buttons };
}

export class TouchControls {
  readonly buttons = new ButtonBuffer();
  private host: HTMLElement | null = null;
  /** null until the first match */
  private parts: Parts | null = null;
  private readonly fingers = new Map<number, Finger>();
  private layout: TouchLayout = layoutTouch(844, 390);
  private stick: StickState | null = null;
  private stickFinger = -1;
  private observer: ResizeObserver | null = null;
  private shown = false;
  private names: Names | null = null;
  private situation: Situation | null = null;
  private supportSince = -Infinity;
  private charge = -1;
  private aimKey = '';

  /** `onUse` is called at each new finger, for the person who changes from the pad to the screen */
  constructor(private readonly onUse: () => void = () => undefined) {}

  attach(host: HTMLElement): void {
    this.host = host;
    if (!this.parts) {
      this.parts = build();
      const { root } = this.parts;
      root.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') this.start(e); });
      root.addEventListener('pointermove', (e) => this.moved(e));
      for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) root.addEventListener(end, (e) => this.end(e.pointerId));
      // iOS still zooms, selects or opens its magnifier when these events are not refused
      for (const t of ['touchstart', 'touchmove', 'touchend', 'gesturestart', 'contextmenu', 'selectstart']) {
        root.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
      }
    }
    this.parts.root.classList.toggle('tc-on', this.shown);
    host.appendChild(this.parts.root);
    this.observer?.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.place());
      this.observer.observe(host);
    }
    this.place();
  }

  get visible(): boolean { return this.shown; }

  setVisible(on: boolean): void {
    if (on === this.shown) return;
    this.shown = on;
    this.parts?.root.classList.toggle('tc-on', on);
    if (on) this.place(); else this.cancel();
  }

  /** a finger touches the picture; public so that the first touch of the match is not lost when the controls were hidden */
  start(e: Pick<PointerEvent, 'pointerId' | 'clientX' | 'clientY'>): void {
    const ui = this.parts;
    if (!ui || !this.shown) return;
    const box = ui.root.getBoundingClientRect();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    this.onUse();
    const button = hitButton(this.layout, x, y);
    if (button) {
      this.fingers.set(e.pointerId, { kind: 'button', button, x, y, swipe: null });
      this.buttons.set(BTN[button], `f${e.pointerId}`, true);
      ui.buttons[button].box.classList.add('tc-down');
    } else if (x < this.layout.stickRight && y > this.layout.stickTop && this.stickFinger < 0) {
      this.fingers.set(e.pointerId, { kind: 'stick' });
      this.stickFinger = e.pointerId;
      this.stick = { baseX: x, baseY: y, x: 0, y: 0, sprint: false };
      ui.stick.classList.add('tc-held');
      this.drawStick(x, y);
    } else return;
    try { ui.root.setPointerCapture(e.pointerId); } catch { /* the finger is already gone */ }
  }

  private moved(e: PointerEvent): void {
    const f = this.fingers.get(e.pointerId);
    if (!f || !this.parts) return;
    const box = this.parts.root.getBoundingClientRect();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    if (f.kind === 'stick') {
      this.stick = dragStick(this.layout, this.stick!, x, y);
      this.buttons.set(Btn.Sprint, 'stick', this.stick.sprint);
      this.drawStick(x, y);
    } else if (f.button === 'shoot') {
      f.swipe = swipeAim(this.layout, x - f.x, y - f.y, f.swipe !== null);
    }
  }

  private end(id: number): void {
    const f = this.fingers.get(id);
    if (!f) return;
    this.fingers.delete(id);
    if (f.kind === 'stick') {
      this.stickFinger = -1;
      this.stick = null;
      this.buttons.set(Btn.Sprint, 'stick', false);
      this.parts?.stick.classList.remove('tc-held', 'tc-fast');
      this.drawStick();
    } else {
      this.buttons.set(BTN[f.button], `f${id}`, false);
      if (![...this.fingers.values()].some((o) => o.kind === 'button' && o.button === f.button)) this.parts?.buttons[f.button].box.classList.remove('tc-down');
    }
  }

  /** every finger is forgotten: the controls disappear, the phone rings... */
  cancel(): void {
    for (const id of [...this.fingers.keys()]) this.end(id);
    this.buttons.clear();
  }

  read(now: number): Reading {
    const r = emptyReading();
    if (this.stick) { r.x = this.stick.x; r.y = this.stick.y; }
    for (const f of this.fingers.values()) if (f.kind === 'button' && f.swipe) r.face = f.swipe;
    r.btn = this.buttons.read(now);
    return r;
  }

  /** names of the buttons, gauge and target for this image. `aimX` and `aimY` are the target seen by the shooter, -1..1 */
  show(situation: Situation, charge: number, aimX: number, aimY: number, now: number): void {
    const ui = this.parts;
    if (!this.shown || !ui) return;
    if (situation !== 'support') this.supportSince = -Infinity;
    else if (this.supportSince < 0) this.supportSince = now;
    const names = NAMES[situation === 'support' && now - this.supportSince < SUPPORT_DELAY ? 'ball' : situation];
    if (names !== this.names) {
      this.names = names;
      for (const b of TOUCH_BUTTONS) {
        ui.buttons[b].text.textContent = names[b];
        ui.buttons[b].box.classList.toggle('tc-long', names[b].length > 8);
      }
    }
    if (situation !== this.situation) {
      this.situation = situation;
      ui.root.dataset.now = situation;
    }
    const c = Math.round(Math.max(0, Math.min(1, charge)) * 50) / 50;
    if (c !== this.charge) {
      this.charge = c;
      ui.gauge.setAttribute('stroke-dasharray', `${c * 100} 100`);
      ui.buttons.shoot.box.classList.toggle('tc-loading', c > 0);
    }
    const aims = (aimX !== 0 || aimY !== 0) && (c > 0 || situation === 'throw');
    const key = aims ? `${aimX.toFixed(2)} ${aimY.toFixed(2)}` : '';
    if (key !== this.aimKey) {
      this.aimKey = key;
      ui.root.classList.toggle('tc-aims', aims);
      if (aims) ui.goalDot.style.transform = `translate(${(aimX * 50).toFixed(1)}cqw, ${(-aimY * 50).toFixed(1)}cqh)`;
    }
  }

  private drawStick(x?: number, y?: number): void {
    const ui = this.parts;
    if (!ui) return;
    const s = this.stick;
    const l = this.layout;
    const bx = s ? s.baseX : l.home.x, by = s ? s.baseY : l.home.y;
    ui.stick.style.transform = `translate(${bx}px, ${by}px)`;
    let dx = s && x !== undefined ? x - s.baseX : 0, dy = s && y !== undefined ? y - s.baseY : 0;
    const d = Math.hypot(dx, dy);
    if (d > l.leash) { dx *= l.leash / d; dy *= l.leash / d; }
    ui.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    ui.stick.classList.toggle('tc-fast', !!s?.sprint);
  }

  private insets(root: HTMLElement): Insets {
    const c = getComputedStyle(root);
    const n = (v: string) => parseFloat(v) || 0;
    // the layer carries the safe areas as padding (touch.css): the only way to read env() from a script
    return { top: n(c.paddingTop), right: n(c.paddingRight), bottom: n(c.paddingBottom), left: n(c.paddingLeft) };
  }

  /** computes and applies the places: only when the size of the picture changes */
  private place(): void {
    const ui = this.parts;
    if (!this.host || !this.shown || !ui) return;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.cancel();
    const l = this.layout = layoutTouch(w, h, this.insets(ui.root));
    ui.root.style.setProperty('--k', String(l.k));
    for (const b of TOUCH_BUTTONS) {
      const c = l.buttons[b], s = ui.buttons[b].box.style;
      s.width = s.height = `${c.r * 2}px`;
      s.left = `${c.x - c.r}px`;
      s.top = `${c.y - c.r}px`;
    }
    const arc = (r: number) => `M${l.corner.x - r} ${h}V${l.corner.y}A${r} ${r} 0 0 1 ${l.corner.x} ${l.corner.y - r}H${w}`;
    ui.arcs.setAttribute('viewBox', `0 0 ${w} ${h}`);
    ui.solid.setAttribute('d', arc(l.inner));
    ui.dashed.setAttribute('d', arc(l.outer));
    const size = l.sprintAt * 2 * (100 / 97);
    ui.stick.style.setProperty('--size', `${size}px`);
    ui.goal.style.left = `${l.buttons.shoot.x}px`;
    ui.goal.style.top = `${l.buttons.shoot.y - l.buttons.shoot.r - 20 * l.k}px`;
    this.drawStick();
  }

  dispose(): void {
    this.cancel();
    this.observer?.disconnect();
    this.observer = null;
    this.parts?.root.remove();
    this.host = null;
    this.shown = false;
  }
}
