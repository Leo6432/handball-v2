/**
 * Screens of the menus as a stack. Going back finds the screen as it was left: same control focused, same scroll.
 * The back gesture of a phone and the back button of the browser follow the same stack.
 */
import { computed, signal } from '@preact/signals';
import { navigate } from './focus';

export type ScreenName = 'home' | 'people' | 'match' | 'lineup' | 'online' | 'practice' | 'competitions' | 'squads' | 'team' | 'player' | 'settings' | 'town';
export type Params = Readonly<Record<string, string>>;
export interface Route { id: number; name: ScreenName; params: Params; /** control focused when the screen was left */ focus?: string; /** scroll of each zone when the screen was left */ scroll?: number[]; }

let nextId = 1;
const stack = signal<readonly Route[]>([{ id: 0, name: 'home', params: {} }]);
export const route = computed(() => stack.value[stack.value.length - 1]);
/** the last move went back: the screens slide the other way */
export const goingBack = signal(false);

/* ---------------- browser history ---------------- */

/** pops that we asked for ourselves */
let own = 0;
let fromBrowser = false;
let usable = true;
/** set during a match: the back gesture must not move the menus behind the picture */
let locked = false;
export const lockRouter = (on: boolean) => { locked = on; };

function pushHistory() {
  if (!usable) return;
  try { history.pushState({ sept: stack.value.length }, ''); } catch { usable = false; }
}

/** starts to follow the browser; returns the function that stops */
export function followBrowser(): () => void {
  const onPop = () => {
    if (own > 0) { own--; return; }
    const before = stack.peek().length;
    if (before <= 1 && !locked) return;
    fromBrowser = true;
    if (!locked) navigate('back');
    fromBrowser = false;
    // a dialog was closed, or nothing could move: the entry that was used is put back
    if (stack.peek().length === before) pushHistory();
  };
  window.addEventListener('popstate', onPop);
  return () => window.removeEventListener('popstate', onPop);
}

/* ---------------- moves ---------------- */

const SCROLLS = '.m-screen .k-scroll';

function remember() {
  const r = stack.peek()[stack.peek().length - 1];
  r.focus = (document.activeElement as HTMLElement | null)?.dataset.key ?? r.focus;
  r.scroll = [...document.querySelectorAll(SCROLLS)].map((e) => e.scrollTop);
}

/** puts the zones of a screen back where they were */
export function restoreScroll(root: HTMLElement, r: Route) {
  if (r.scroll) root.querySelectorAll('.k-scroll').forEach((e, i) => { e.scrollTop = r.scroll![i] ?? 0; });
}

export function go(name: ScreenName, params: Params = {}) {
  remember();
  goingBack.value = false;
  stack.value = [...stack.value, { id: nextId++, name, params }];
  pushHistory();
}

/** changes the current screen without a new step */
export function replace(name: ScreenName, params: Params = {}) {
  goingBack.value = false;
  stack.value = [...stack.value.slice(0, -1), { id: nextId++, name, params }];
}

/** same screen, other parameters (a tab, a filter): remembered, not animated */
export function setParams(params: Params) {
  const r = route.peek();
  stack.value = [...stack.value.slice(0, -1), { ...r, params: { ...r.params, ...params } }];
}

export function back() {
  if (stack.value.length <= 1) return;
  goingBack.value = true;
  stack.value = stack.value.slice(0, -1);
  if (!fromBrowser && usable) { own++; history.back(); }
}
