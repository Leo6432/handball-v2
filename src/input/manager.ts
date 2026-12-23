/**
 * Keyboard, gamepads, touch and mouse → PlayerInput of each local player, and commands for the menus.
 *
 * - One person alone may change device at any time (keys, pad, screen): the last one used drives the match. With several people
 *   on the same device everybody keeps the device chosen in the menus.
 * - During a match (`setInMatch(true)`) the keys of the game belong to this module: they do not reach the page. Outside a match the page
 *   keeps its usual behaviour (focus, typing, activation of the buttons).
 */
import { COURT, GOAL } from '../shared/constants';
import type { DeviceId, DeviceInfo, GameView, InputManager } from '../shared/contracts';
import { clamp } from '../shared/math';
import { Btn, NO_INPUT } from '../shared/types';
import type { FrameState, PlayerFrame, PlayerInput } from '../shared/types';
import { AIM_EDGE, MouseTarget, ShotAim, aimFromGoalFace, aimFromPointer, facesCamera, floorDirection, toWorld } from './aim';
import type { Aim, Project } from './aim';
import { PAD_LABELS, TOUCH_LABELS } from './bindings';
import type { PadLabel } from './bindings';
import { Keyboard } from './keyboard';
import { layoutOfLanguage } from './keynames';
import { MAX_PADS, PadReader, padMenuState, rumblePad } from './pads';
import type { PadLike } from './pads';
import { emptyReading } from './reading';
import type { Reading } from './reading';
import { Repeater } from './repeat';
import type { MenuCommand } from './repeat';
import { athleteOf, isAttack, situationOf } from './situation';
import type { Situation } from './situation';
import { TouchControls } from './touch';

/** the pads give no events: they are read more often than the images so that a short press is never missed */
const PAD_PERIOD = 10;
/** the mouse aims as long as it moved during this time */
const MOUSE_MEMORY = 2500, POINT_MEMORY = 8000;

/** target drawn in the goal [z, y] -> axes of an aim. The margins are those of the engine with a usual assistance */
const shownAim = (a: readonly [number, number] | null): Aim | null => a && {
  side: clamp(a[0] / (GOAL.halfWidth - 0.24) / AIM_EDGE, -1, 1), high: clamp((((a[1] - 0.2) / (GOAL.height - 0.44)) * 2 - 1) / AIM_EDGE, -1, 1),
};

type MenuListener = (cmd: MenuCommand, device: DeviceId) => void;

const MENU_KEYS: Record<string, [MenuCommand, DeviceId]> = {
  KeyW: ['up', 'keyboard1'], KeyS: ['down', 'keyboard1'], KeyA: ['left', 'keyboard1'], KeyD: ['right', 'keyboard1'],
  Space: ['ok', 'keyboard1'], Escape: ['back', 'keyboard1'], KeyQ: ['tabLeft', 'keyboard1'], KeyE: ['tabRight', 'keyboard1'],
  ArrowUp: ['up', 'keyboard2'], ArrowDown: ['down', 'keyboard2'], ArrowLeft: ['left', 'keyboard2'], ArrowRight: ['right', 'keyboard2'],
  Enter: ['ok', 'keyboard2'], NumpadEnter: ['ok', 'keyboard2'], Backspace: ['back', 'keyboard2'], PageUp: ['tabLeft', 'keyboard2'], PageDown: ['tabRight', 'keyboard2'],
};

const isKeyboard = (d: DeviceId): d is 'keyboard1' | 'keyboard2' => d === 'keyboard1' || d === 'keyboard2';
const padIndex = (d: DeviceId) => (d.startsWith('pad') ? Number(d.slice(3)) : -1);

function isField(t: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(t instanceof HTMLElement)) return false;
  if (t instanceof HTMLInputElement) return !['range', 'checkbox', 'radio', 'button', 'submit'].includes(t.type);
  return t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable;
}

class Manager implements InputManager {
  private readonly keyboard: Keyboard;
  private readonly pads = Array.from({ length: MAX_PADS }, () => new PadReader());
  /** pad really used in the place of another one: the first pad had no battery left, a second one takes over */
  private readonly standIn = new Map<number, number>();
  private readonly touch = new TouchControls(() => this.use('touch'));
  private readonly repeater = new Repeater<DeviceId>((cmd, device) => this.emit(cmd, device));

  private assigned: DeviceId[] = [];
  /** device in the hands of a person who plays alone */
  private active: DeviceId = 'keyboard1';
  private aims: ShotAim[] = [];
  private readonly pointer = new MouseTarget();
  private given: PlayerInput[] = [];
  private inMatch = false;
  private host: HTMLElement | null = null;

  private readonly used = new Set<DeviceId>();
  private readonly menuListeners = new Set<MenuListener>();
  private readonly deviceListeners = new Set<(list: readonly DeviceInfo[]) => void>();
  private list: readonly DeviceInfo[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly touchFirst: boolean;
  private readonly hasTouch: boolean;

  private readonly mouse = { x: 0, y: 0, movedAt: -Infinity };

  constructor(private readonly win: Window) {
    const nav = win.navigator;
    this.touchFirst = !!win.matchMedia?.('(pointer: coarse)').matches;
    this.hasTouch = this.touchFirst || (nav.maxTouchPoints ?? 0) > 0;
    this.active = this.touchFirst ? 'touch' : 'keyboard1';
    this.keyboard = new Keyboard(layoutOfLanguage(nav.language || 'fr'));
    this.readLayout(nav);

    // capture: during a match the keys are taken before the menus that wait under the picture
    win.addEventListener('keydown', this.onKeyDown, true);
    win.addEventListener('keyup', this.onKeyUp, true);
    win.addEventListener('blur', this.onBlur);
    win.addEventListener('pointerdown', this.onPointerDown, true);
    win.addEventListener('pointerup', this.onPointerUp, true);
    win.addEventListener('pointermove', this.onPointerMove, true);
    win.addEventListener('contextmenu', this.refuseInMatch, true);
    win.addEventListener('gamepadconnected', this.onPadChange);
    win.addEventListener('gamepaddisconnected', this.onPadChange);
    win.document?.addEventListener('gesturestart', this.refuseInMatch);
    win.document?.addEventListener('fullscreenchange', this.onFullScreen);
    this.onPadChange();
    this.list = this.describe();
  }

  /* ---------------- devices ---------------- */

  get devices(): readonly DeviceInfo[] { return this.list; }

  onDevices(cb: (list: readonly DeviceInfo[]) => void): () => void {
    this.deviceListeners.add(cb);
    return () => this.deviceListeners.delete(cb);
  }

  private describe(): DeviceInfo[] {
    const list: DeviceInfo[] = [];
    // a phone has no keyboard until a key is pressed
    const keys = !this.touchFirst || this.used.has('keyboard1') || this.used.has('keyboard2');
    const touch: DeviceInfo = { id: 'touch', label: 'Écran tactile', connected: this.hasTouch };
    if (this.touchFirst) list.push(touch);
    list.push({ id: 'keyboard1', label: `Clavier (${this.keyboard.names.name('KeyW')}${this.keyboard.names.name('KeyA')}${this.keyboard.names.name('KeyS')}${this.keyboard.names.name('KeyD')})`, connected: keys });
    list.push({ id: 'keyboard2', label: 'Clavier (flèches)', connected: keys });
    this.pads.forEach((p, i) => {
      if (!p.id && !p.connected) return;
      const brand = { xbox: 'Manette Xbox', playstation: 'Manette PlayStation', nintendo: 'Manette Nintendo', other: 'Manette' }[p.brand];
      list.push({ id: `pad${i}`, label: `${brand} ${i + 1}`, connected: p.connected });
    });
    if (!this.touchFirst && this.hasTouch) list.push(touch);
    return list;
  }

  private refreshDevices(): void {
    const next = this.describe();
    if (next.length === this.list.length && next.every((d, i) => d.id === this.list[i].id && d.label === this.list[i].label && d.connected === this.list[i].connected)) return;
    this.list = next;
    for (const cb of [...this.deviceListeners]) cb(next);
  }

  private use(device: DeviceId): void {
    if (this.assigned.length === 1 && this.active !== device) {
      // the other half of the keyboard already belongs to the person who plays alone
      if (!(isKeyboard(device) && isKeyboard(this.active))) {
        this.active = device;
        this.applyActive();
        for (const cb of [...this.deviceListeners]) cb(this.list);
      }
    }
    if (this.used.has(device)) return;
    this.used.add(device);
    this.list = this.describe();
    for (const cb of [...this.deviceListeners]) cb(this.list);
  }

  assign(devices: readonly DeviceId[]): void {
    this.assigned = [...devices];
    this.aims = devices.map(() => new ShotAim());
    this.given = [];
    if (devices.length === 1) this.active = devices[0];
    const keys = devices.filter(isKeyboard);
    // alone on the keyboard: both halves drive the same player
    this.keyboard.solo = keys.length === 2 ? null : keys[0] === 'keyboard2' ? 1 : 0;
    this.keyboard.clear();
    this.standIn.clear();
    this.applyActive();
  }

  /** device that drives the player `i` at this moment */
  current(i: number): DeviceId {
    return this.assigned.length === 1 ? this.active : this.assigned[i] ?? 'keyboard1';
  }

  private touchPlays(): boolean {
    return this.assigned.length === 1 ? this.active === 'touch' : this.assigned.includes('touch');
  }

  private applyActive(): void {
    this.touch.setVisible(this.inMatch && this.touchPlays());
  }

  /* ---------------- match ---------------- */

  attachTouch(host: HTMLElement): void {
    this.host = host;
    this.touch.attach(host);
    this.applyActive();
  }

  setInMatch(on: boolean): void {
    if (on === this.inMatch) return;
    this.inMatch = on;
    this.repeater.stop();
    this.keyboard.forgetButtons();
    this.pads.forEach((p, i) => p.forgetButtons(this.physical(i)));
    for (const a of this.aims) a.reset();
    this.applyActive();
  }

  poll(view: Pick<GameView, 'screenUp' | 'screenRight'> & Partial<Pick<GameView, 'project'>>, frame: FrameState, controllers: readonly number[]): PlayerInput[] {
    const now = this.win.performance.now();
    if (this.timer !== null) this.samplePads();
    this.given = this.assigned.map((_, i) => {
      if (!this.inMatch) return { mx: 0, mz: 0, aimSide: 0, aimHigh: 0, btn: 0 };
      const device = this.current(i);
      const id = controllers[i] ?? -1;
      const athlete = athleteOf(frame, id);
      const situation = situationOf(frame, id);
      const r = this.readDevice(device, now);
      const side = athlete?.side ?? frame.possession;
      const attackDir = side === 0 || side === 1 ? frame.teams[side].dir : 1;
      // a goalkeeper looks at the shots of the others: the goal is behind him, the attack comes from the front
      const dir = isAttack(situation) ? attackDir : -attackDir;
      const armed = athlete !== null && !athlete.ball && athlete.slot % 7 !== 0 && frame.cannons.some((c) => c.slot === athlete.slot);
      const loading = (r.btn & Btn.Shoot) !== 0 && isAttack(situation) && !armed;

      const move = toWorld(r.x, r.y, view.screenUp, view.screenRight);
      if (r.flick && situation === 'ball' && !loading) {
        // push of the right stick: feint towards this side, whatever the run
        const f = toWorld(r.flick.x, r.flick.y, view.screenUp, view.screenRight);
        move.x = f.x; move.z = f.z;
        r.btn |= Btn.Feint;
      }
      const shown = loading ? shownAim(frame.aim[id] ?? null) : null;
      const byMouse = isKeyboard(device) ? this.mouseAim(view, dir, now, loading, shown) : null;
      const direct = armed ? null : r.face ? aimFromGoalFace(r.face.x, r.face.y, dir) : byMouse;
      const mode = situation === 'throw' || situation === 'keeper' ? situation : 'run';
      const a = this.aims[i].update({ now, mx: move.x, mz: move.z, sx: r.x, sy: r.y, direct, shown, dir, loading, mode });
      if (armed) { // toy cannon without the ball: towards the pointer or the right stick
        const to = r.face ? toWorld(r.face.x, r.face.y, view.screenUp, view.screenRight) : isKeyboard(device) ? this.pointAt(view, frame, athlete, now) : null;
        const l = to ? Math.hypot(to.x, to.z) : 0;
        a.side = to && l > 0.2 ? to.z / l : 0; a.high = to && l > 0.2 ? to.x / l : 0;
      }
      if (device === 'touch') this.touch.show(situation, frame.charge[id] ?? 0, a.side * dir, a.high, now);
      return { mx: a.mx, mz: a.mz, aimSide: a.side, aimHigh: a.high, btn: r.btn };
    });
    return this.given;
  }

  private clicks = true;
  mouseButtons(on: boolean): void { this.clicks = on; }

  last(i: number): Readonly<PlayerInput> { return this.given[i] ?? NO_INPUT; }

  private readDevice(device: DeviceId, now: number): Reading {
    if (isKeyboard(device)) return this.keyboard.read(this.keyboard.solo ?? (device === 'keyboard1' ? 0 : 1), now);
    if (device === 'touch') return this.touch.read(now);
    return this.pads[padIndex(device)]?.read(now) ?? emptyReading();
  }

  private mouseAim(view: Partial<Pick<GameView, 'project'>>, dir: number, now: number, loading: boolean, shown: Aim | null): Aim | null {
    if (!this.host || this.assigned.length !== 1) return null;
    const box = loading ? this.host.getBoundingClientRect() : null, { x, y } = this.mouse;
    const moved = this.pointer.update(loading, x, y, shown, dir, clamp((box?.height ?? 0) * 0.085, 45, 110));
    if (!box || !view.project) return moved;
    const project: Project = (px, py, pz) => view.project!(px, py, pz), goalX = COURT.halfLength * dir;
    if (now - this.mouse.movedAt > MOUSE_MEMORY || !facesCamera(project, goalX, GOAL.halfWidth, GOAL.height)) return moved;
    return aimFromPointer(x - box.left, y - box.top, project, goalX, GOAL.halfWidth, GOAL.height) ?? moved;
  }

  private pointAt(view: Partial<Pick<GameView, 'project'>>, frame: FrameState, me: PlayerFrame, now: number): { x: number; z: number } | null {
    if (!view.project || !this.host || this.assigned.length !== 1 || now - this.mouse.movedAt > POINT_MEMORY) return null;
    const box = this.host.getBoundingClientRect(), foes = frame.players.filter((p) => p.on && p.side !== me.side);
    return floorDirection(this.mouse.x - box.left, this.mouse.y - box.top, (x, y, z) => view.project!(x, y, z), me, foes, Math.max(50, box.height * 0.09));
  }

  /* ---------------- menus ---------------- */

  onMenu(cb: MenuListener): () => void {
    this.menuListeners.add(cb);
    return () => this.menuListeners.delete(cb);
  }

  private emit(cmd: MenuCommand, device: DeviceId): void {
    if (this.inMatch && cmd !== 'pause') return;
    for (const cb of [...this.menuListeners]) cb(cmd, device);
  }

  /* ---------------- keyboard ---------------- */

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code || e.key;
    if (e.key === 'Meta' || e.metaKey) { this.keyboard.clear(); return; }  // macOS never sends the release of a key pressed with Cmd
    if (e.ctrlKey || e.altKey || e.isComposing) return;                    // shortcuts of the browser
    if (!e.shiftKey) this.keyboard.names.learn(code, e.key);
    const now = this.win.performance.now();
    if (this.inMatch) {
      if (code === 'Escape' || code === 'Pause') {
        this.take(e);
        if (!e.repeat) { this.use('keyboard1'); this.emit('pause', 'keyboard1'); }
        return;
      }
      if (!this.keyboard.uses(code) || isField(e.target)) return;
      this.take(e);
      if (!e.repeat) this.use(this.keyboard.solo === null && /^(Arrow|Numpad)/.test(code) ? 'keyboard2' : 'keyboard1');
      this.keyboard.key(code, true, e.repeat, now, code.startsWith('Numpad') && /^(Arrow|Home|End|Page|Insert|Delete|Clear)/.test(e.key));
      return;
    }
    // the directions are remembered in the menus too: the player may already run when the match comes back
    this.keyboard.key(code, true, true, now);
    const menu = MENU_KEYS[code];
    if (!menu || (isField(e.target) && code !== 'Escape')) return;
    if (!e.repeat) { this.use(menu[1]); this.repeater.press(code, menu[0], menu[1]); }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    const code = e.code || e.key;
    this.repeater.release(code);
    if (!this.keyboard.uses(code)) return;
    this.keyboard.key(code, false, false, this.win.performance.now());
    if (this.inMatch && !isField(e.target)) this.take(e);
  };

  private take(e: Event): void {
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  private readonly onBlur = (): void => {
    this.keyboard.clear();
    this.touch.cancel();
    this.repeater.clear();
  };

  /** Escape leaves the full screen without telling the page which key it was: the player wants to stop */
  private readonly onFullScreen = (): void => {
    if (this.inMatch && !this.win.document.fullscreenElement) this.emit('pause', 'keyboard1');
  };

  private readLayout(nav: Navigator): void {
    const api = (nav as Navigator & { keyboard?: { getLayoutMap?(): Promise<Iterable<[string, string]>> } }).keyboard;
    try {
      // refused in some frames: the names of the language are used
      void api?.getLayoutMap?.().then((map) => { this.keyboard.names.learnMap(map); this.refreshDevices(); }, () => undefined);
    } catch { /* same */ }
  }

  /* ---------------- mouse and first touch ---------------- */

  private readonly refuseInMatch = (e: Event): void => {
    if (this.inMatch && !isField(e.target)) e.preventDefault();
  };

  /** true when the pointer is on the picture and not on a button drawn above it */
  private onPicture(e: Event): boolean {
    const t = e.target as Element | null;
    if (!this.host || !t || typeof t.closest !== 'function') return false;
    const stage = this.host.parentElement ?? this.host;
    return stage.contains(t) && !t.closest('button, a, input, select, textarea, label, [role="button"], [data-solid]');
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') {
      this.hasTouchNow();
      if (!this.inMatch || !this.onPicture(e)) return;
      if (this.assigned.length === 1 && this.active !== 'touch') {
        // the controls appear under the finger that is already there
        this.use('touch');
        this.touch.start(e);
      }
      return;
    }
    if (!this.inMatch || this.touchPlays() || !this.onPicture(e)) return;
    this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.movedAt = this.win.performance.now();
    if (!isKeyboard(this.current(0)) || this.assigned.length !== 1) return;
    if (!this.clicks) return;
    if (e.button === 0) this.keyboard.mouseButton('shoot', true);
    else if (e.button === 2) this.keyboard.mouseButton('pass', true);
    else return;
    e.preventDefault();
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') return;
    if (e.button === 0) this.keyboard.mouseButton('shoot', false);
    else if (e.button === 2) this.keyboard.mouseButton('pass', false);
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse' || !this.inMatch) return;
    this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.movedAt = this.win.performance.now();
  };

  private touched = false;
  private hasTouchNow(): void {
    if (this.touched) return;
    this.touched = true;
    this.used.add('touch');
    this.refreshDevices();
  }

  /* ---------------- pads ---------------- */

  private physicalPads(): (PadLike | null)[] {
    try {
      return [...(this.win.navigator.getGamepads?.() ?? [])] as (PadLike | null)[];
    } catch { return []; } // refused by the page that contains the game
  }

  private physical(i: number, all = this.physicalPads()): PadLike | null {
    const at = this.standIn.get(i) ?? i;
    return all.find((p) => p && p.connected && p.index === at) ?? null;
  }

  private readonly onPadChange = (): void => {
    const all = this.physicalPads().filter((p): p is PadLike => !!p && p.connected);
    for (let i = 0; i < MAX_PADS; i++) {
      if (all.some((p) => p.index === i)) this.standIn.delete(i);
    }
    // somebody plays with a pad that is gone, and a pad that nobody uses is here: it takes the place
    const wanted = this.assigned.map(padIndex).filter((i) => i >= 0);
    for (const i of wanted) {
      if (this.physical(i, all)) continue;
      this.standIn.delete(i);
      const free = all.find((p) => !wanted.includes(p.index) && ![...this.standIn.values()].includes(p.index));
      if (free) this.standIn.set(i, free.index);
    }
    this.pads.forEach((reader, i) => {
      const pad = this.physical(i, all);
      if (pad) reader.sample(pad, this.win.performance.now());
      else if (reader.connected) { reader.unplugged(); this.repeater.release(`pad${i}`); }
    });
    if (all.length && this.timer === null) this.timer = setInterval(() => this.samplePads(), PAD_PERIOD);
    if (!all.length && this.timer !== null) { clearInterval(this.timer); this.timer = null; }
    this.refreshDevices();
  };

  private samplePads(): void {
    const all = this.physicalPads();
    const now = this.win.performance.now();
    this.pads.forEach((reader, i) => {
      const pad = this.physical(i, all);
      if (!pad) {
        // some browsers forget to tell that the pad is gone
        if (reader.connected) this.onPadChange();
        return;
      }
      if (!reader.connected || pad.id !== reader.id) { this.onPadChange(); return; }
      reader.sample(pad, now);
      const device: DeviceId = `pad${i}`;
      const busy = pad.buttons.some((b) => b.pressed) || pad.axes.some((v, a) => a < 4 && Math.abs(v) > 0.6);
      if (busy) this.use(device);
      const state = padMenuState(pad);
      for (const cmd of Object.keys(state) as MenuCommand[]) {
        const source = `pad${i}-${cmd}`;
        if (state[cmd]) this.repeater.press(source, cmd, device); else this.repeater.release(source);
      }
    });
  }

  rumble(device: DeviceId, strength: number, ms: number): void {
    if (device === 'touch') {
      try { this.win.navigator.vibrate?.(Math.round(ms * Math.max(0.2, Math.min(1, strength)))); } catch { /* not allowed before the first touch */ }
      return;
    }
    const i = padIndex(device);
    if (i >= 0) rumblePad(this.physical(i), strength, ms);
  }

  /* ---------------- names of the controls ---------------- */

  label(device: DeviceId, action: PadLabel): string {
    if (device === 'touch') return TOUCH_LABELS[action];
    if (isKeyboard(device)) {
      switch (action) {
        case 'pause': return 'Échap';
        case 'ok': return 'Entrée';
        case 'back': return 'Échap';
        case 'aim': return 'Souris';
        default: return this.keyboard.label(this.keyboard.solo ?? (device === 'keyboard1' ? 0 : 1), action);
      }
    }
    const pad = this.pads[padIndex(device)];
    return PAD_LABELS[pad?.brand ?? 'other'][action];
  }

  dispose(): void {
    const w = this.win;
    w.removeEventListener('keydown', this.onKeyDown, true);
    w.removeEventListener('keyup', this.onKeyUp, true);
    w.removeEventListener('blur', this.onBlur);
    w.removeEventListener('pointerdown', this.onPointerDown, true);
    w.removeEventListener('pointerup', this.onPointerUp, true);
    w.removeEventListener('pointermove', this.onPointerMove, true);
    w.removeEventListener('contextmenu', this.refuseInMatch, true);
    w.removeEventListener('gamepadconnected', this.onPadChange);
    w.removeEventListener('gamepaddisconnected', this.onPadChange);
    w.document?.removeEventListener('gesturestart', this.refuseInMatch);
    w.document?.removeEventListener('fullscreenchange', this.onFullScreen);
    if (this.timer !== null) clearInterval(this.timer);
    this.repeater.clear();
    this.touch.dispose();
    this.menuListeners.clear();
    this.deviceListeners.clear();
  }
}

export function createInput(): InputManager {
  return new Manager(window);
}

/** for the tests: same manager on an imitation of the page */
export const createInputOn = (win: Window) => new Manager(win);
export type { Situation };
