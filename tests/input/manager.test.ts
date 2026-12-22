import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInputOn } from '../../src/input/manager';
import type { PadLike } from '../../src/input/pads';
import type { DeviceId, DeviceInfo } from '../../src/shared/contracts';
import { createFrame } from '../../src/shared/frame';
import { Btn, Phase } from '../../src/shared/types';
import type { FrameState } from '../../src/shared/types';

const TV = { screenUp: [0, -1] as const, screenRight: [1, 0] as const };

/** the few parts of a browser window that the manager uses */
class Page extends EventTarget {
  time = 0;
  pads: (PadLike | null)[] = [];
  document = Object.assign(new EventTarget(), { fullscreenElement: null as unknown });
  performance = { now: () => this.time };
  navigator = { language: 'fr-FR', maxTouchPoints: 0, getGamepads: () => this.pads, vibrate: vi.fn() };
  coarse = false;
  matchMedia = () => ({ matches: this.coarse });

  key(type: 'keydown' | 'keyup', code: string, more: Partial<KeyboardEvent> = {}) {
    const e = Object.assign(new Event(type, { cancelable: true, bubbles: true }), { code, key: code.replace(/^Key/, '').toLowerCase(), repeat: false, ...more });
    this.dispatchEvent(e);
    return e;
  }
  plug(p: PadLike) { this.pads[p.index] = p; this.dispatchEvent(new Event('gamepadconnected')); }
  unplug(i: number) { this.pads[i] = null; this.dispatchEvent(new Event('gamepaddisconnected')); }
}

const pad = (index: number, axes = [0, 0, 0, 0], down: number[] = []): PadLike => ({
  index, id: 'DualSense Wireless Controller (Vendor: 054c)', connected: true, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })),
});

function playing(): FrameState {
  const f = createFrame();
  f.phase = Phase.Play;
  f.possession = 0;
  f.controlled = [3, 10];
  f.charge = [0, 0];
  f.players.forEach((p) => { p.on = true; });
  f.players[3].ball = true;
  return f;
}

describe('createInput', () => {
  let page: Page;
  let input: ReturnType<typeof createInputOn>;
  let frame: FrameState;
  const poll = (dt = 16, controllers: number[] = [0]) => { page.time += dt; return input.poll(TV, frame, controllers); };
  const start = () => { input = createInputOn(page as unknown as Window); };

  beforeEach(() => { vi.useFakeTimers(); page = new Page(); frame = playing(); start(); });
  afterEach(() => { input.dispose(); vi.useRealTimers(); });

  it('turns the keys into world directions with the axes of the camera', () => {
    input.assign(['keyboard1']);
    input.setInMatch(true);
    page.key('keydown', 'KeyW');
    expect(poll()[0]).toMatchObject({ mx: 0, mz: -1, btn: 0 });
    page.key('keydown', 'KeyJ');
    page.key('keyup', 'KeyJ');
    expect(poll()[0].btn).toBe(Btn.Pass);
  });

  it('gives neutral inputs outside a match, one per device', () => {
    input.assign(['keyboard1', 'keyboard2']);
    page.key('keydown', 'KeyW');
    expect(poll(16, [0, 1])).toEqual([{ mx: 0, mz: 0, aimSide: 0, aimHigh: 0, btn: 0 }, { mx: 0, mz: 0, aimSide: 0, aimHigh: 0, btn: 0 }]);
  });

  it('keeps the keys of the game for itself during a match only', () => {
    input.assign(['keyboard1']);
    const seen: string[] = [];
    page.addEventListener('keydown', (e) => seen.push((e as KeyboardEvent).code));
    expect(page.key('keydown', 'ArrowDown').defaultPrevented).toBe(false);
    input.setInMatch(true);
    expect(page.key('keydown', 'Space').defaultPrevented).toBe(true);
    expect(page.key('keydown', 'F5').defaultPrevented).toBe(false);
    expect(page.key('keydown', 'KeyS', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(seen).toEqual(['ArrowDown', 'F5', 'KeyS']);
  });

  it('two people on one keyboard, then two controllers', () => {
    input.assign(['keyboard1', 'keyboard2']);
    input.setInMatch(true);
    page.key('keydown', 'KeyD');
    page.key('keydown', 'ArrowLeft');
    const [a, b] = poll(16, [0, 1]);
    expect(a.mx).toBe(1);
    expect(b.mx).toBe(-1);
    expect(input.label('keyboard2', 'shoot')).toBe('Num 5');
  });

  it('aims while the shot is loaded: up on the screen = far post, and the run goes on', () => {
    input.assign(['keyboard1']);
    input.setInMatch(true);
    page.key('keydown', 'KeyD');
    poll();
    page.key('keydown', 'KeyK');
    expect(poll()[0]).toMatchObject({ mx: 1, aimSide: 0, aimHigh: 0, btn: Btn.Shoot });
    page.key('keyup', 'KeyD');
    page.key('keydown', 'KeyW');
    const p = poll()[0];
    expect(p.aimSide).toBeLessThan(-0.8);
    expect(p.mx).toBeCloseTo(1);
    page.key('keyup', 'KeyK');
    const after = poll()[0];
    expect(after.btn).toBe(0);
    expect(after.aimSide).toBeLessThan(-0.8);
  });

  it('in defence the same button does not take the stick away', () => {
    frame.possession = 1;
    frame.players[3].ball = false;
    input.assign(['keyboard1']);
    input.setInMatch(true);
    page.key('keydown', 'KeyK');
    page.key('keydown', 'KeyW');
    expect(poll()[0]).toMatchObject({ mz: -1, aimSide: 0, aimHigh: 0, btn: Btn.Shoot });
  });

  it('the pads appear, disappear and come back', () => {
    const lists: string[][] = [];
    input.onDevices((l: readonly DeviceInfo[]) => lists.push(l.filter((d) => d.connected).map((d) => d.id)));
    page.plug(pad(0));
    expect(lists.at(-1)).toContain('pad0');
    expect(input.devices.find((d) => d.id === 'pad0')!.label).toBe('Manette PlayStation 1');
    expect(input.label('pad0', 'shoot')).toBe('○');
    page.unplug(0);
    expect(lists.at(-1)).not.toContain('pad0');
    expect(input.devices.find((d) => d.id === 'pad0')!.connected).toBe(false);
    page.plug(pad(0));
    expect(lists.at(-1)).toContain('pad0');
  });

  it('a second pad takes the place of the one that is gone', () => {
    page.plug(pad(0));
    page.plug(pad(1));
    input.assign(['pad0', 'keyboard1']);
    input.setInMatch(true);
    page.pads[0] = pad(0, [1, 0, 0, 0]);
    expect(poll(16, [0, 1])[0].mx).toBeCloseTo(1);
    page.pads[1] = pad(1, [-1, 0, 0, 0]);
    page.unplug(0);
    expect(poll(16, [0, 1])[0].mx).toBeCloseTo(-1);
    expect(input.devices.find((d) => d.id === 'pad0')!.connected).toBe(true);
    // the first one is back
    page.plug(pad(0, [0, 1, 0, 0]));
    expect(poll(16, [0, 1])[0].mz).toBeCloseTo(1);
  });

  it('a short press of a pad between two images is seen', () => {
    page.plug(pad(0));
    input.assign(['pad0']);
    input.setInMatch(true);
    poll();
    page.pads[0] = pad(0, [0, 0, 0, 0], [0]);
    page.time += 10; vi.advanceTimersByTime(10);
    page.pads[0] = pad(0);
    page.time += 10; vi.advanceTimersByTime(10);
    expect(poll()[0].btn).toBe(Btn.Pass);
  });

  it('one person alone changes device by using it', () => {
    page.plug(pad(0));
    input.assign(['keyboard1']);
    input.setInMatch(true);
    expect(input.current(0)).toBe('keyboard1');
    const changes = vi.fn();
    input.onDevices(changes);
    page.pads[0] = pad(0, [0, -1, 0, 0]);
    page.time += 10; vi.advanceTimersByTime(10);
    expect(input.current(0)).toBe('pad0');
    expect(changes).toHaveBeenCalled();
    expect(poll()[0].mz).toBeCloseTo(-1);
    page.key('keydown', 'KeyD');
    expect(input.current(0)).toBe('keyboard1');
  });

  it('several people keep their devices', () => {
    page.plug(pad(0));
    input.assign(['keyboard1', 'pad0']);
    input.setInMatch(true);
    page.key('keydown', 'KeyD');
    expect(input.current(1)).toBe('pad0');
    expect(poll(16, [0, 1])[1].mx).toBe(0);
  });

  it('commands for the menus: everything outside a match, only the pause during it', () => {
    const seen: [string, DeviceId][] = [];
    input.onMenu((c, d) => seen.push([c, d]));
    page.plug(pad(0));
    page.key('keydown', 'ArrowDown');
    page.key('keyup', 'ArrowDown');
    page.pads[0] = pad(0, [0, 0, 0, 0], [0]);
    vi.advanceTimersByTime(20);
    expect(seen).toEqual([['down', 'keyboard2'], ['ok', 'pad0']]);
    seen.length = 0;
    page.pads[0] = pad(0);
    vi.advanceTimersByTime(20);
    input.assign(['pad0']);
    input.setInMatch(true);
    page.pads[0] = pad(0, [0, 0, 0, 0], [0, 9]);
    vi.advanceTimersByTime(20);
    page.key('keydown', 'Enter');
    page.key('keydown', 'Escape');
    expect(seen).toEqual([['pause', 'pad0'], ['pause', 'keyboard1']]);
  });

  it('the button that closes a panel is not a pass', () => {
    page.plug(pad(0));
    input.assign(['pad0']);
    page.pads[0] = pad(0, [0, 0, 0, 0], [0]);
    vi.advanceTimersByTime(20);
    input.setInMatch(true);
    expect(poll(20)[0].btn).toBe(0);
    expect(poll(20)[0].btn).toBe(0);
    page.pads[0] = pad(0);
    poll(20);
    page.pads[0] = pad(0, [0, 0, 0, 0], [0]);
    expect(poll(20)[0].btn).toBe(Btn.Pass);
  });

  it('forgets the keys when the window loses the focus', () => {
    input.assign(['keyboard1']);
    input.setInMatch(true);
    page.key('keydown', 'KeyD');
    page.dispatchEvent(new Event('blur'));
    expect(poll()[0].mx).toBe(0);
  });

  it('push of the right stick with the ball = feint towards this side', () => {
    page.plug(pad(0));
    input.assign(['pad0']);
    input.setInMatch(true);
    page.pads[0] = pad(0, [1, 0, 0, -1]);
    const p = poll()[0];
    expect(p.btn & Btn.Feint).toBe(Btn.Feint);
    expect(p.mz).toBeCloseTo(-1);
    frame.players[3].ball = false;
    page.pads[0] = pad(0);
    poll(200);
    page.pads[0] = pad(0, [1, 0, 0, -1]);
    expect(poll(200)[0].btn).toBe(0);
  });

  it('leaving the full screen asks for the pause', () => {
    const seen: string[] = [];
    input.onMenu((c) => seen.push(c));
    page.document.dispatchEvent(new Event('fullscreenchange'));
    expect(seen).toEqual([]);
    input.setInMatch(true);
    page.document.dispatchEvent(new Event('fullscreenchange'));
    expect(seen).toEqual(['pause']);
  });

  it('a phone starts with the screen and has no keyboard until a key is pressed', () => {
    input.dispose();
    page = new Page();
    page.coarse = true;
    page.navigator.maxTouchPoints = 5;
    start();
    expect(input.devices[0]).toMatchObject({ id: 'touch', connected: true });
    expect(input.devices.find((d) => d.id === 'keyboard1')!.connected).toBe(false);
    page.key('keydown', 'KeyW');
    expect(input.devices.find((d) => d.id === 'keyboard1')!.connected).toBe(true);
    input.rumble('touch', 0.5, 100);
    expect(page.navigator.vibrate).toHaveBeenCalledWith(50);
  });
});
