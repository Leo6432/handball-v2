/** Buttons drawn above the picture while the match runs: pause for everybody, tactic and time-out for the fingers (the keys and the pads have theirs). */
import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';
import { Icon, cx } from '../kit';
import { NB } from '../lib/format';
import { euros, refereePrice, wallet } from '../lib/wallet';
import type { IconName } from '../kit';
import type { HudState } from './state';

function Tool({ name, icon, label, onPress, children }: { name: string; icon?: IconName; label: string; onPress: () => void; children?: ComponentChildren }) {
  // with a thumb already on the stick, most phones send no click for the second finger; those that do must not press twice
  const second = useRef(-Infinity);
  const up = (e: PointerEvent) => { if (e.pointerType === 'touch' && !e.isPrimary) { second.current = e.timeStamp; onPress(); } };
  const click = (e: MouseEvent) => { if (e.timeStamp - second.current > 600) onPress(); };
  // never in the tab order: Space and Enter belong to the game
  return <button type="button" class={`h-tool h-tool--${name}`} tabIndex={-1} aria-label={label} data-sound="none" onPointerUp={up} onClick={click}>{icon && <Icon name={icon} size="1.375rem" />}{children && <span>{children}</span>}</button>;
}

export function Tools({ state, touch, onPause, onTactic, onTimeout }: { state: HudState; touch: boolean; onPause: () => void; onTactic: () => void; onTimeout: (() => void) | null }) {
  const net = state.net.value;
  return (
    <div class="h-tools">
      {net && <Signal quality={net.quality} ping={net.ping} />}
      {touch && <Tool name="tactic" label="Changer de tactique" onPress={onTactic}>Tactique</Tool>}
      {touch && onTimeout && <Tool name="timeout" label="Demander un temps mort" onPress={onTimeout}>Temps mort</Tool>}
      <Tool name="pause" icon="pause" label="Pause" onPress={onPause} />
    </div>
  );
}

/** on a touch screen as long as the hidden cannon is out: throws at the press, not at the release; the bomb is next to it */
export const CannonButtons = ({ onFire, onBomb }: { onFire: () => void; onBomb: (() => void) | null }) => (
  <div class="h-toys">
    <button type="button" class="h-cannon" tabIndex={-1} aria-label="Tirer au canon" data-sound="none" onPointerDown={onFire}>Canon</button>
    {onBomb && <button type="button" class="h-cannon" tabIndex={-1} aria-label="Lâcher la bombe" data-sound="none" onPointerDown={onBomb}>Bombe</button>}
  </div>
);

/** money of the game; a press pays the referee */
export const Money = ({ paid, keys, onPay }: { paid: number; keys: boolean; onPay: () => void }) => (
  <button type="button" class={cx('h-money', wallet.value >= refereePrice(paid) && 'is-rich')} tabIndex={-1} aria-label="Payer l’arbitre" data-sound="none" onClick={onPay}>
    <b class="t-num">{euros(wallet.value)}</b><span>{keys && <kbd>B</kbd>}Arbitre{NB}: {euros(refereePrice(paid))}</span>
  </button>
);

const QUALITY = { good: { bars: 4, text: 'Connexion stable' }, fair: { bars: 3, text: 'Connexion moyenne' }, poor: { bars: 2, text: 'Connexion faible' }, lost: { bars: 0, text: 'Connexion perdue' } } as const;

/** four bars; the milliseconds only when they explain something */
export function Signal({ quality, ping }: { quality: keyof typeof QUALITY; ping: number }) {
  const q = QUALITY[quality];
  return (
    <span class={`h-signal h-signal--${quality}`} role="img" aria-label={`${q.text}, ${Math.round(ping)} millisecondes`}>
      <svg viewBox="0 0 20 16" aria-hidden="true">{[0, 1, 2, 3].map((i) => <rect key={i} x={i * 5.2} y={12 - i * 4} width="3.4" height={4 + i * 4} class={i < q.bars ? 'is-on' : undefined} />)}</svg>
      {quality !== 'good' && ping > 0 && <small class="t-tab">{Math.round(ping)}&nbsp;ms</small>}
    </span>
  );
}
