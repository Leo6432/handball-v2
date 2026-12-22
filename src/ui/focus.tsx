/**
 * Navigation with the keyboard, the pads and the finger, shared by the menus, the HUD panels and the competitions.
 *
 * - `startNavigation(input)` listens once for the whole page (calls are counted).
 * - `<FocusScope>` is a zone that receives the commands: a screen, a dialog, a panel of the HUD. The last one mounted wins.
 * - The arrows and the stick move the focus to the closest control in this direction. A control that uses the
 *   arrows itself (slider, list of choices) listens to the `nav` event and calls preventDefault().
 *
 * Attributes read here:
 *   data-autofocus         first control to receive the focus when the scope opens
 *   data-key="..."         stable name of a control, to find it again when a screen comes back
 *   data-group             entering this zone returns to its active (aria-selected, aria-checked, data-current) or last used control
 *   data-sound="..."       sound of the click (UiSound), "none" for silence
 */
import type { ComponentChildren, JSX, RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { DeviceId, InputManager, UiSound } from '../shared/contracts';
import { pickNext, type Dir } from './lib/spatial';

export type NavCommand = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'pause' | 'tabLeft' | 'tabRight';
export type NavMode = 'keys' | 'pad' | 'touch' | 'mouse';

export interface ScopeOptions {
  onBack?: () => void;
  /** shoulder buttons, Page Up / Page Down; default: the first tab bar of the scope */
  onTab?: (step: -1 | 1) => void;
  onPause?: () => void;
  /** the scope is mounted but does not listen */
  disabled?: boolean;
  /** data-key of the control that gets the focus first */
  initial?: string;
}

interface Scope { el: HTMLElement; options: ScopeOptions; before: Element | null; }

const scopes: Scope[] = [];
let users = 0;
let stopAll: (() => void) | null = null;
let playSound: (sound: UiSound) => void = () => {};
let mode: NavMode = 'mouse';
const lastInGroup = new WeakMap<Element, HTMLElement>();
const modeListeners = new Set<(m: NavMode) => void>();

let lastPad: DeviceId | null = null;
/** device in the hands of the person who has just used the menus: he plays with it if he is alone */
export const activeDevice = (): DeviceId => (mode === 'touch' ? 'touch' : mode === 'pad' && lastPad ? lastPad : 'keyboard1');

/** what the player is using at the moment, for the hints at the bottom of the screens */
export const navMode = () => mode;
export function onNavMode(cb: (m: NavMode) => void): () => void {
  modeListeners.add(cb);
  return () => modeListeners.delete(cb);
}
function setMode(m: NavMode) {
  if (m === mode && document.documentElement.dataset.nav === m) return;
  mode = m;
  document.documentElement.dataset.nav = m;
  modeListeners.forEach((cb) => cb(m));
}

export const uiSound = (sound: UiSound) => playSound(sound);

/* ---------------- finding controls ---------------- */

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])';

const visible = (el: HTMLElement) => el.tabIndex >= 0 && el.getClientRects().length > 0 && !el.closest('[inert]');
const controls = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
const isField = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button'].includes(el.type));

/** the menus stay in the page behind a match: hidden scopes (inert) do not listen */
const topScope = () => {
  for (let i = scopes.length - 1; i >= 0; i--) if (!scopes[i].options.disabled && scopes[i].el.isConnected && !scopes[i].el.closest('[inert]')) return scopes[i];
  return null;
};

function focusOn(el: HTMLElement, quiet = false) {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const group = el.closest('[data-group]');
  if (group) lastInGroup.set(group, el);
  if (!quiet) playSound('move');
}

/** first control of a zone: the named one, the one marked data-autofocus, the active one, or simply the first */
export function focusFirst(root: HTMLElement, key?: string) {
  const list = controls(root);
  const el = (key && list.find((e) => e.dataset.key === key))
    || list.find((e) => e.dataset.autofocus !== undefined)
    || list.find((e) => e.getAttribute('aria-selected') === 'true')
    || list[0];
  if (!el) return;
  // on a phone, a text field that takes the focus by itself would open the keyboard
  if (isField(el) && mode === 'touch') return;
  focusOn(el, true);
}

/** a zone with a memory gives its active control instead of the closest one */
function groupEntry(target: HTMLElement, from: Element | null): HTMLElement {
  const group = target.closest<HTMLElement>('[data-group]');
  if (!group || (from && group.contains(from))) return target;
  const active = group.querySelector<HTMLElement>('[aria-selected="true"], [aria-checked="true"], [data-current]');
  if (active && visible(active)) return active;
  const last = lastInGroup.get(group);
  return last && last.isConnected && visible(last) ? last : target;
}

function scrollBy(el: HTMLElement, dir: Dir) {
  if (dir !== 'up' && dir !== 'down') return;
  for (let p: HTMLElement | null = el; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(p).overflowY)) {
      p.scrollBy({ top: (dir === 'down' ? 0.5 : -0.5) * p.clientHeight, behavior: 'smooth' });
      return;
    }
  }
}

function move(dir: Dir, scope: Scope) {
  const active = document.activeElement as HTMLElement | null;
  const inside = active && active !== scope.el && scope.el.contains(active) ? active : null;
  if (!inside) { focusFirst(scope.el, scope.options.initial); return; }
  const event = new CustomEvent('nav', { detail: dir, bubbles: true, cancelable: true });
  if (!inside.dispatchEvent(event)) return;
  const list = controls(scope.el).filter((e) => e !== inside);
  const next = pickNext(inside.getBoundingClientRect(), list.map((e) => e.getBoundingClientRect()), dir);
  if (next < 0) { scrollBy(inside, dir); return; }
  focusOn(groupEntry(list[next], inside));
}

function stepTab(step: -1 | 1, scope: Scope) {
  if (scope.options.onTab) { scope.options.onTab(step); return; }
  const tabs = [...scope.el.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]')].filter(visible);
  if (!tabs.length) return;
  const i = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
  const next = tabs[(i + step + tabs.length) % tabs.length];
  next.focus({ preventScroll: true });
  next.click();
}

/** runs a command on the active scope; true when somebody listened */
export function navigate(cmd: NavCommand): boolean {
  const scope = topScope();
  if (!scope) return false;
  switch (cmd) {
    case 'up': case 'down': case 'left': case 'right':
      move(cmd, scope);
      return true;
    case 'ok': {
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || !scope.el.contains(active)) focusFirst(scope.el, scope.options.initial);
      else if (active.dispatchEvent(new CustomEvent('nav', { detail: 'ok', bubbles: true, cancelable: true }))) active.click();
      return true;
    }
    case 'back':
      if (!scope.options.onBack) return false;
      playSound('back');
      scope.options.onBack();
      return true;
    case 'pause':
      if (scope.options.onPause) { scope.options.onPause(); return true; }
      return false;
    case 'tabLeft': stepTab(-1, scope); return true;
    case 'tabRight': stepTab(1, scope); return true;
  }
}

/* ---------------- listeners ---------------- */

const KEYS: Record<string, NavCommand> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  // physical keys: ZQSD on a French keyboard
  KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
  Escape: 'back', Backspace: 'back', PageUp: 'tabLeft', PageDown: 'tabRight',
};

/**
 * Starts the navigation of the page and returns the function that stops it. The keyboard is read here (typing in a
 * field, native activation of the buttons), the pads come from the input module.
 */
export function startNavigation(input: Pick<InputManager, 'onMenu'>, sound?: (s: UiSound) => void): () => void {
  if (sound) playSound = sound;
  users++;
  if (!stopAll) {
    let lastMove = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const cmd = KEYS[e.code];
      if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ') setMode('keys');
      // buttons, links and fields react by themselves; the rows of a table need help
      const active = document.activeElement as HTMLElement | null;
      if ((e.key === 'Enter' || e.key === ' ') && active?.matches('tr[tabindex], [role="button"]:not(button)')) { e.preventDefault(); active.click(); return; }
      if (!cmd || !topScope()) return;
      const field = isField(document.activeElement);
      if (field && cmd !== 'back' && !(e.code === 'ArrowUp' || e.code === 'ArrowDown')) return;
      if (field && e.code === 'Backspace') return;
      setMode('keys');
      if (e.repeat && performance.now() - lastMove < 80) { e.preventDefault(); return; }
      lastMove = performance.now();
      if (navigate(cmd)) e.preventDefault();
    };
    const onPointer = (e: PointerEvent) => setMode(e.pointerType === 'mouse' ? 'mouse' : 'touch');
    const onFocus = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      const group = el.closest?.('[data-group]');
      if (group) lastInGroup.set(group, el);
    };
    const onClick = (e: MouseEvent) => {
      const el = (e.target as Element).closest?.<HTMLElement>('.sm button, .sm [role="button"], .sm a[href], .sm tr[tabindex]');
      if (!el || (el as HTMLButtonElement).disabled) return;
      const s = el.closest<HTMLElement>('[data-sound]')?.dataset.sound ?? 'ok';
      if (s !== 'none') playSound(s as UiSound);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('click', onClick, true);
    const stopPads = input.onMenu((cmd, device) => {
      if (!device.startsWith('pad')) return; // the keyboard is read above
      lastPad = device;
      setMode('pad');
      navigate(cmd);
    });
    setMode(matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse');
    stopAll = () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('click', onClick, true);
      stopPads();
    };
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (--users === 0) { stopAll?.(); stopAll = null; }
  };
}

/* ---------------- Preact side ---------------- */

/** makes the element the active zone while the component is mounted */
export function useScope(ref: RefObject<HTMLElement | null>, options: ScopeOptions) {
  const scope = useRef<Scope | null>(null);
  if (scope.current) scope.current.options = options;
  useLayoutEffect(() => {
    const el = ref.current!;
    const mine: Scope = { el, options, before: document.activeElement };
    scope.current = mine;
    scopes.push(mine);
    if (!options.disabled && !el.contains(document.activeElement)) focusFirst(el, options.initial);
    return () => {
      scopes.splice(scopes.indexOf(mine), 1);
      scope.current = null;
      // a dialog gives the focus back to the control that opened it
      const b = mine.before as HTMLElement | null;
      const under = topScope();
      if (under && b?.isConnected && under.el.contains(b)) b.focus({ preventScroll: true });
    };
  }, []);
}

export function FocusScope({ onBack, onTab, onPause, disabled, initial, children, ...rest }: ScopeOptions & { children: ComponentChildren } & Omit<JSX.IntrinsicElements['div'], 'ref'>) {
  const ref = useRef<HTMLDivElement>(null);
  useScope(ref, { onBack, onTab, onPause, disabled, initial });
  return <div ref={ref} tabIndex={-1} {...rest}>{children}</div>;
}

/** arrows used by a control itself: return true when the command was used */
export function useNav(ref: RefObject<HTMLElement | null>, handler: (cmd: Dir | 'ok') => boolean) {
  const latest = useRef(handler);
  latest.current = handler;
  useLayoutEffect(() => {
    const el = ref.current!;
    const cb = (e: Event) => { if (latest.current((e as CustomEvent).detail)) e.preventDefault(); };
    el.addEventListener('nav', cb);
    return () => el.removeEventListener('nav', cb);
  }, []);
}
