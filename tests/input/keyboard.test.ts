import { describe, expect, it } from 'vitest';
import { KEYBOARD, KEY_USES } from '../../src/input/bindings';
import { Keyboard } from '../../src/input/keyboard';
import { KeyNames, layoutOfLanguage } from '../../src/input/keynames';
import { Btn } from '../../src/shared/types';

describe('names of the keys', () => {
  it('guesses the keyboard of the language', () => {
    expect(layoutOfLanguage('fr-FR')).toBe('azerty');
    expect(layoutOfLanguage('fr')).toBe('azerty');
    expect(layoutOfLanguage('fr-CA')).toBe('qwerty');
    expect(layoutOfLanguage('fr-CH')).toBe('qwertz');
    expect(layoutOfLanguage('de-DE')).toBe('qwertz');
    expect(layoutOfLanguage('en-US')).toBe('qwerty');
  });

  it('names the physical places in French AZERTY', () => {
    const n = new KeyNames('azerty');
    expect(['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((c) => n.name(c)).join('')).toBe('ZQSD');
    expect(n.name('KeyJ')).toBe('J');
    expect(n.name('Semicolon')).toBe('M');
    expect(n.name('Quote')).toBe('ù');
    expect(n.name('Space')).toBe('Espace');
    expect(n.name('ShiftLeft')).toBe('Maj');
    expect(n.name('Numpad4')).toBe('Num 4');
  });

  it('believes the browser and, even more, what is typed', () => {
    const n = new KeyNames('azerty');
    n.learnMap([['KeyW', 'w'], ['KeyA', 'a']]);
    expect(n.name('KeyW')).toBe('W');
    n.learn('KeyW', 'z');
    expect(n.name('KeyW')).toBe('Z');
  });

  it('recognises the family of the keyboard from one letter', () => {
    const n = new KeyNames('azerty');
    n.learn('KeyA', 'a');
    expect(n.name('KeyW')).toBe('W');
    expect(n.name('Semicolon')).toBe(';');
    const m = new KeyNames('qwerty');
    m.learn('KeyQ', 'a');
    expect(m.name('KeyW')).toBe('Z');
  });
});

describe('bindings', () => {
  it('no key belongs to both players', () => {
    const codes = KEYBOARD.map((p) => new Set([...Object.values(p.move), ...p.clusters.flatMap((c) => Object.values(c.keys).flat())]));
    for (const c of codes[0]) expect(codes[1].has(c)).toBe(false);
  });
  it('no key of the game is a dangerous shortcut key', () => {
    for (const code of KEY_USES.keys()) expect(code).not.toMatch(/^(Control|Alt|Meta|Tab|F\d)/);
  });
});

describe('Keyboard', () => {
  it('two players do not disturb each other', () => {
    const k = new Keyboard('azerty');
    k.solo = null;
    k.key('KeyD', true, false, 0);
    k.key('KeyK', true, false, 0);
    k.key('ArrowUp', true, false, 0);
    k.key('Numpad4', true, false, 0);
    expect(k.read(0, 10)).toMatchObject({ x: 1, y: 0, btn: Btn.Shoot });
    expect(k.read(1, 10)).toMatchObject({ x: 0, y: 1, btn: Btn.Pass });
  });

  it('one person has the letters, the arrows and the numeric pad', () => {
    const k = new Keyboard('azerty');
    k.solo = 0;
    k.key('ArrowLeft', true, false, 0);
    k.key('Numpad5', true, false, 0);
    expect(k.read(0, 10)).toMatchObject({ x: -1, btn: Btn.Shoot });
  });

  it('the diagonal is not faster and the last of two opposite keys wins', () => {
    const k = new Keyboard('azerty');
    k.key('KeyW', true, false, 0);
    k.key('KeyA', true, false, 0);
    const r = k.read(0, 10);
    expect(Math.hypot(r.x, r.y)).toBeCloseTo(1);
    k.key('KeyD', true, false, 0);
    expect(k.read(0, 20).x).toBeGreaterThan(0);
    k.key('KeyD', false, false, 0);
    expect(k.read(0, 30).x).toBeLessThan(0);
  });

  it('a direction tapped between two images moves for one image', () => {
    const k = new Keyboard('azerty');
    k.key('KeyD', true, false, 0);
    k.key('KeyD', false, false, 5);
    expect(k.read(0, 30).x).toBe(1);
    expect(k.read(0, 60).x).toBe(0);
  });

  it('the automatic repetition of the system is not a new press', () => {
    const k = new Keyboard('azerty');
    k.key('KeyJ', true, true, 0);
    expect(k.read(0, 10).btn).toBe(0);
  });

  it('player 1 keeps sprinting when player 2 uses the numeric pad on Windows', () => {
    const k = new Keyboard('azerty');
    k.solo = null;
    k.key('ShiftLeft', true, false, 0);
    expect(k.read(0, 16).btn).toBe(Btn.Sprint);
    // Windows: false release, key as an arrow, then false press after the release of the key
    k.key('ShiftLeft', false, false, 100);
    k.key('Numpad4', true, false, 101, true);
    expect(k.read(0, 116).btn).toBe(Btn.Sprint);
    expect(k.read(1, 116).btn).toBe(Btn.Pass);
    expect(k.read(0, 300).btn).toBe(Btn.Sprint);
    k.key('Numpad4', false, false, 320, true);
    k.key('ShiftLeft', true, false, 321);
    expect(k.read(0, 400).btn).toBe(Btn.Sprint);
    // the real release
    k.key('ShiftLeft', false, false, 420);
    expect(k.read(0, 460).btn).toBe(0);
  });

  it('a real release of Shift is not lost when another key follows', () => {
    const k = new Keyboard('azerty');
    k.key('ShiftLeft', true, false, 0);
    k.read(0, 10);
    k.key('ShiftLeft', false, false, 50);
    k.key('KeyJ', true, false, 200);
    expect(k.read(0, 210).btn).toBe(Btn.Pass);
  });

  it('the names follow the hand: other cluster, arrows', () => {
    const k = new Keyboard('azerty');
    expect(k.label(0, 'shoot')).toBe('K');
    expect(k.label(0, 'move')).toBe('ZQSD');
    k.key('KeyF', true, false, 0);
    k.key('ArrowUp', true, false, 0);
    expect(k.label(0, 'shoot')).toBe('G');
    expect(k.label(0, 'move')).toBe('Flèches');
    expect(k.label(1, 'pass')).toBe('Num 4');
    const two = new Keyboard('azerty');
    two.solo = null;
    two.key('Semicolon', true, false, 0);
    expect(two.label(1, 'shoot')).toBe('ù');
  });

  it('after a panel the direction still held goes on, not the button', () => {
    const k = new Keyboard('azerty');
    k.key('KeyD', true, false, 0);
    k.key('KeyK', true, false, 0);
    k.read(0, 10);
    k.forgetButtons();
    expect(k.read(0, 40)).toMatchObject({ x: 1, btn: 0 });
    k.clear();
    expect(k.read(0, 80).x).toBe(0);
  });
});
