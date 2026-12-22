/**
 * The controls of each device, drawn as they lie under the hands, and the table of what they do.
 * Used by « À plusieurs », by the settings and by the help of a match.
 */
import './devices.css';
import { useEffect, useState } from 'preact/hooks';
import type { DeviceId, InputManager } from '../shared/contracts';
import { KEYBOARD, type Action, type KeyCluster } from '../input/bindings';
import { KeyNames, layoutOfLanguage } from '../input/keynames';
import { Ball, Icon, cx, type IconName } from './kit';
import { NB } from './lib/format';

export type Moment = 'attack' | 'defence';

const WORDS: Record<Moment, Record<Action, string>> = {
  attack: { pass: 'Passe', shoot: 'Tir', feint: 'Feinte', special: 'Spécial', jump: 'Sauter', sprint: 'Sprint', tactic: 'Tactique', timeout: 'Temps mort' },
  defence: { pass: 'Changer', shoot: 'Neutraliser', feint: 'Contrer', special: 'Intercepter', jump: 'Sauter', sprint: 'Sprint', tactic: 'Tactique', timeout: 'Temps mort' },
};

export const deviceIcon = (id: DeviceId): IconName => (id === 'touch' ? 'touch' : id.startsWith('pad') ? 'pad' : 'keyboard');

/* ---------------- names printed on the keys of this keyboard ---------------- */

const names = new KeyNames(layoutOfLanguage(typeof navigator === 'undefined' ? 'fr' : navigator.language));
let asked: Promise<void> | null = null;
/** Chrome and Edge know the real keyboard; elsewhere the language of the browser decides */
function askKeyboard(): Promise<void> {
  const k = (navigator as { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard;
  return (asked ??= Promise.resolve(k?.getLayoutMap?.()).then((map) => { if (map) names.learnMap(map.entries()); }).catch(() => undefined));
}
function useKeyNames(): (code: string) => string {
  const [, redraw] = useState(0);
  useEffect(() => { let on = true; askKeyboard().then(() => { if (on) redraw(1); }); return () => { on = false; }; }, []);
  return (code) => names.name(code).replace(/^Num /, '');
}

/* ---------------- drawings ---------------- */

export interface DeviceDrawingProps {
  device: DeviceId;
  input: InputManager;
  moment?: Moment;
  /** two people on the keyboard: each one keeps his half */
  shared?: boolean;
  /** right half of a keyboard without numeric pad */
  small?: boolean;
  class?: string;
}

function Keys({ device, moment, shared, small }: { device: 'keyboard1' | 'keyboard2'; moment: Moment; shared: boolean; small: boolean }) {
  const name = useKeyNames();
  const player = KEYBOARD[device === 'keyboard1' ? 0 : 1];
  const id: KeyCluster['id'] = device === 'keyboard1' ? (shared ? 'left' : 'right') : small ? 'side' : 'numpad';
  const { keys } = player.clusters.find((c) => c.id === id)!;
  const words = WORDS[moment];
  const key = (a: Action, cls?: string) => <span class={cx('d-key', `d-key--${a}`, cls)}><b>{name(keys[a]![0])}</b><small>{words[a]}</small></span>;
  const m = player.move;
  return (
    <div class="d-keys">
      <div class="d-cluster d-cluster--move">
        {([['up', m.up], ['left', m.left], ['down', m.down], ['right', m.right]] as const).map(([d, code]) => <span key={d} class={`d-key d-key--move d-key--${d}`}><b>{name(code)}</b></span>)}
        <small class="d-note">Se déplacer, viser</small>
        {device === 'keyboard1' && key('sprint', 'd-key--shift')}
      </div>
      <div class={cx('d-cluster', device === 'keyboard2' && 'd-cluster--pad')}>
        {key('tactic')}{key('special')}{key('timeout')}
        {key('pass')}{key('shoot')}{key('feint')}
        {key('jump', 'd-key--wide')}
        {device === 'keyboard2' && key('sprint')}
      </div>
    </div>
  );
}

function Pad({ device, input, moment }: { device: DeviceId; input: InputManager; moment: Moment }) {
  const words = WORDS[moment];
  // an unknown pad has the names of both families: « A / ✕ »
  const label = (a: Parameters<InputManager['label']>[1]) => input.label(device, a);
  const round = (a: Action) => <span class={cx('d-round', `d-round--${a}`)}><b class={cx(label(a).length > 2 && 'is-long')}>{label(a)}</b><small>{words[a]}</small></span>;
  return (
    <div class="d-pad">
      <span class="d-bump d-bump--l"><b>{label('special')}</b><small>{words.special}</small></span>
      <span class="d-bump d-bump--r"><b>{label('sprint')}</b><small>{words.sprint}</small></span>
      <div class="d-pad-left">
        <span class="d-stick"><i /><small>Se déplacer, viser</small></span>
        <span class="d-cross"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7z" fill="currentColor" /></svg><small>{words.tactic}</small></span>
      </div>
      <div class="d-pad-mid"><small><b>{label('pause')}</b>Pause</small><small><b>{label('timeout')}</b>{words.timeout}</small></div>
      <div class="d-pad-right">
        <div class="d-diamond">{round('jump')}{round('feint')}{round('shoot')}{round('pass')}</div>
      </div>
    </div>
  );
}

function Touch({ moment }: { moment: Moment }) {
  const w = moment === 'attack' ? WORDS.attack : { ...WORDS.defence, feint: 'Contre', special: 'Intercep-tion', shoot: 'Neutra-liser' };
  return (
    <div class="d-touch-box">
      <div class="d-touch">
        <svg viewBox="0 0 100 47" aria-hidden="true">
          <circle cx="17" cy="31" r="14.500" /><circle cx="17" cy="31" r="9.500" class="is-solid" />
          <path d="M66 47A34 34 0 0 1 100 13" /><path d="M75 47A25 25 0 0 1 100 22" class="is-solid" />
        </svg>
        <span class="d-touch-ball"><Ball size="100%" /></span>
        {([['pass', 10], ['sprint', 33], ['special', 57], ['feint', 81]] as const).map(([a, deg]) => {
          const t = (deg * Math.PI) / 180;
          return <span key={a} class={`d-tap d-tap--${a}`} style={{ left: `${(99 - Math.cos(t) * 33).toFixed(1)}cqw`, top: `${(46 - Math.sin(t) * 33).toFixed(1)}cqw` }}>{w[a]}</span>;
        })}
        <span class="d-tap d-tap--shoot" style={{ left: '88.5cqw', top: '36cqw' }}>{w.shoot}</span>
      </div>
      <p class="t-fine t-soft">{moment === 'attack' ? 'Pouce gauche : se déplacer, et sprinter hors du cercle. Glissez le pouce sur Tir pour choisir le coin du but.' : 'Pouce gauche : se déplacer, et sprinter hors du cercle.'}</p>
    </div>
  );
}

export function DeviceDrawing({ device, input, moment = 'attack', shared = false, small = false, class: cls }: DeviceDrawingProps) {
  return (
    <div class={cx('d-device', cls)}>
      {device === 'touch' ? <Touch moment={moment} />
        : device === 'keyboard1' || device === 'keyboard2' ? <Keys device={device} moment={moment} shared={shared} small={small} />
          : <Pad device={device} input={input} moment={moment} />}
    </div>
  );
}

/* ---------------- what the controls do ---------------- */

export interface ControlRow { action: Action | 'move' | 'aim' | 'pause'; attack: string; defence: string; }
export const CONTROL_ROWS: readonly ControlRow[] = [
  { action: 'move', attack: 'Se déplacer, et viser pendant le tir', defence: 'Se déplacer, et plonger avec le gardien' },
  { action: 'pass', attack: `Passe. Appui long${NB}: passe plus longue. Sans le ballon${NB}: le demander`, defence: 'Changer de joueur' },
  { action: 'shoot', attack: 'Tir. Maintenir pour armer, relâcher pour lâcher le ballon', defence: 'Neutraliser le porteur du ballon' },
  { action: 'feint', attack: 'Feinte dans la direction choisie', defence: 'Bras levés pour contrer un tir' },
  { action: 'special', attack: `Avec Tir${NB}: lob ou roucoulette. Avec Passe${NB}: à rebond`, defence: 'Intercepter une passe' },
  { action: 'jump', attack: 'Sauter avec le ballon, puis tirer ou passer', defence: 'Sauter' },
  { action: 'sprint', attack: 'Sprint', defence: 'Sprint' },
  { action: 'tactic', attack: 'Enclenchement suivant', defence: 'Système de défense suivant' },
  { action: 'timeout', attack: 'Demander un temps mort', defence: 'Demander un temps mort' },
  { action: 'pause', attack: 'Pause, changements et tactique', defence: 'Pause, changements et tactique' },
];
/** on the screen a few actions are buttons of the picture, not of the thumbs */
const TOUCH_ROWS: Partial<Record<ControlRow['action'], string>> = { move: 'Pouce gauche', tactic: 'Menu pause', timeout: 'Menu pause', pause: 'Bouton pause' };
const NO_TOUCH: readonly ControlRow['action'][] = ['jump'];

/** the table of a device: name of the control, with the ball, in defence */
export function ControlTable({ device, input, moveKeys }: { device: DeviceId; input: InputManager; moveKeys?: string }) {
  const rows = CONTROL_ROWS.filter((r) => device !== 'touch' || !NO_TOUCH.includes(r.action));
  const label = (a: ControlRow['action']) => (device === 'touch' ? TOUCH_ROWS[a] ?? input.label(device, a) : a === 'move' && moveKeys ? moveKeys : input.label(device, a));
  return (
    <table class="k-table d-table">
      <caption class="k-sr">Commandes</caption>
      <thead><tr><th scope="col">Commande</th><th scope="col">Avec le ballon</th><th scope="col">En défense</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.action}><th scope="row"><kbd class="k-key">{label(r.action)}</kbd></th><td>{r.attack}</td><td>{r.defence}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

/** small line with the icon and the name of a device */
export const DeviceName = ({ id, label }: { id: DeviceId; label: string }) => <span class="d-name"><Icon name={deviceIcon(id)} size="1.375rem" /><span>{label}</span></span>;
