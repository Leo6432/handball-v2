/**
 * Keys and pad buttons of the game. Keys are physical places (KeyboardEvent.code, names of an American keyboard): the hands are at the
 * same place on AZERTY and QWERTY, only the printed names differ.
 *
 * All the clusters have the same shape, three keys under the fingers and three above:
 *      Tactic   Special  Timeout          U I O     R T Y     7 8 9     P ^ $
 *      Pass     Shoot    Feint            J K L     F G H     4 5 6     M ù *
 */
import { Btn } from '../shared/types';

export type Action = 'pass' | 'shoot' | 'feint' | 'sprint' | 'special' | 'jump' | 'tactic' | 'timeout';
export type Dir = 'up' | 'down' | 'left' | 'right';

export const ACTION_BTN: Record<Action, Btn> = {
  pass: Btn.Pass, shoot: Btn.Shoot, feint: Btn.Feint, sprint: Btn.Sprint, special: Btn.Special, jump: Btn.Jump, tactic: Btn.Tactic, timeout: Btn.Timeout,
};
export const ACTIONS_LIST = Object.keys(ACTION_BTN) as Action[];

export interface KeyCluster {
  id: 'right' | 'left' | 'numpad' | 'side';
  keys: Partial<Record<Action, readonly string[]>>;
}

export interface KeyboardPlayer {
  move: Record<Dir, string>;
  /** the first cluster gives the names of the keys until the player uses another one */
  clusters: readonly KeyCluster[];
}

/** left hand on ZQSD (WASD), right hand on J K L; F G H for two players side by side, or with the arrows */
const PLAYER_1: KeyboardPlayer = {
  move: { up: 'KeyW', left: 'KeyA', down: 'KeyS', right: 'KeyD' },
  clusters: [
    { id: 'right', keys: { pass: ['KeyJ'], shoot: ['KeyK'], feint: ['KeyL'], tactic: ['KeyU'], special: ['KeyI'], timeout: ['KeyO'], jump: ['Space'], sprint: ['ShiftLeft'] } },
    { id: 'left', keys: { pass: ['KeyF'], shoot: ['KeyG'], feint: ['KeyH'], tactic: ['KeyR'], special: ['KeyT'], timeout: ['KeyY'], jump: ['Space'], sprint: ['ShiftLeft'] } },
  ],
};

/** left hand on the arrows, right hand on the numeric pad; without pad, the keys between the letters and Enter, with Shift on the right */
const PLAYER_2: KeyboardPlayer = {
  move: { up: 'ArrowUp', left: 'ArrowLeft', down: 'ArrowDown', right: 'ArrowRight' },
  clusters: [
    {
      id: 'numpad',
      keys: {
        pass: ['Numpad4', 'Numpad1'], shoot: ['Numpad5', 'Numpad2'], feint: ['Numpad6', 'Numpad3'], tactic: ['Numpad7'], special: ['Numpad8'], timeout: ['Numpad9'],
        jump: ['Numpad0'], sprint: ['NumpadEnter', 'NumpadAdd'],
      },
    },
    {
      id: 'side',
      keys: {
        pass: ['Semicolon'], shoot: ['Quote'], feint: ['Backslash', 'Enter'], tactic: ['KeyP'], special: ['BracketLeft'], timeout: ['BracketRight'],
        jump: ['Slash'], sprint: ['ShiftRight'],
      },
    },
  ],
};

export const KEYBOARD: readonly [KeyboardPlayer, KeyboardPlayer] = [PLAYER_1, PLAYER_2];

export type KeyUse =
  | { player: 0 | 1; dir: Dir }
  | { player: 0 | 1; action: Action; clusters: KeyCluster['id'][] };

/** everything a key does in a match */
export const KEY_USES: ReadonlyMap<string, KeyUse> = (() => {
  const map = new Map<string, KeyUse>();
  KEYBOARD.forEach((p, player) => {
    for (const d of ['up', 'down', 'left', 'right'] as Dir[]) map.set(p.move[d], { player: player as 0 | 1, dir: d });
    for (const c of p.clusters) {
      for (const a of ACTIONS_LIST) {
        for (const code of c.keys[a] ?? []) {
          const use = map.get(code);
          if (use && 'action' in use) use.clusters.push(c.id);
          else map.set(code, { player: player as 0 | 1, action: a, clusters: [c.id] });
        }
      }
    }
  });
  return map;
})();

/* ------------------------------------------------------------------ */
/* Pads, standard mapping: https://w3c.github.io/gamepad/#remapping    */
/* ------------------------------------------------------------------ */

export const PAD = { south: 0, east: 1, west: 2, north: 3, l1: 4, r1: 5, l2: 6, r2: 7, select: 8, start: 9, l3: 10, r3: 11, up: 12, down: 13, left: 14, right: 15 } as const;

/** close to the football games that everybody knows: south passes, east shoots, right trigger sprints */
export const PAD_BUTTONS: Record<Action, readonly number[]> = {
  pass: [PAD.south], shoot: [PAD.east], feint: [PAD.west], jump: [PAD.north], special: [PAD.l1, PAD.l2], sprint: [PAD.r2, PAD.r1],
  tactic: [PAD.up, PAD.down, PAD.left, PAD.right], timeout: [PAD.select],
};

export type PadBrand = 'xbox' | 'playstation' | 'nintendo' | 'other';

export function padBrand(id: string): PadBrand {
  const s = id.toLowerCase();
  if (/054c|dualshock|dualsense|playstation|ps[345]\b|^wireless controller/.test(s)) return 'playstation';
  if (/057e|nintendo|joy-?con|switch|pro controller/.test(s)) return 'nintendo';
  if (/045e|xbox|xinput|x-box/.test(s)) return 'xbox';
  return 'other';
}

export type PadLabel = Action | 'move' | 'pause' | 'aim' | 'ok' | 'back';
const XBOX: Record<PadLabel, string> = {
  pass: 'A', shoot: 'B', feint: 'X', jump: 'Y', special: 'LB', sprint: 'RT', tactic: 'Croix', timeout: 'Affichage', move: 'Stick gauche', aim: 'Stick droit', pause: 'Menu', ok: 'A', back: 'B',
};
const PLAYSTATION: Record<PadLabel, string> = {
  pass: '✕', shoot: '○', feint: '□', jump: '△', special: 'L1', sprint: 'R2', tactic: 'Croix', timeout: 'Create', move: 'Stick gauche', aim: 'Stick droit', pause: 'Options', ok: '✕', back: '○',
};
/** same places of the thumb, the letters of a Nintendo pad are turned */
const NINTENDO: Record<PadLabel, string> = {
  pass: 'B', shoot: 'A', feint: 'Y', jump: 'X', special: 'L', sprint: 'ZR', tactic: 'Croix', timeout: '−', move: 'Stick gauche', aim: 'Stick droit', pause: '+', ok: 'B', back: 'A',
};
/** unknown pad: both families */
const BOTH = Object.fromEntries((Object.keys(XBOX) as PadLabel[]).map((k) => [k, XBOX[k] === PLAYSTATION[k] ? XBOX[k] : `${XBOX[k]} / ${PLAYSTATION[k]}`])) as Record<PadLabel, string>;
export const PAD_LABELS: Record<PadBrand, Record<PadLabel, string>> = { xbox: XBOX, playstation: PLAYSTATION, nintendo: NINTENDO, other: BOTH };

/** names of the touch buttons */
export const TOUCH_LABELS: Record<PadLabel, string> = {
  pass: 'Passe', shoot: 'Tir', feint: 'Feinte', jump: 'Suspension', special: 'Spécial', sprint: 'Sprint', tactic: 'Tactique', timeout: 'Temps mort',
  move: 'Pouce gauche', aim: 'Glisser sur Tir', pause: 'Pause', ok: 'Toucher', back: 'Retour',
};
