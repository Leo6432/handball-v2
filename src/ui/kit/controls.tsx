/** Buttons, choices, fields, zones, dialogs and messages. Every control works with the keyboard, a pad and a finger. */
import { signal } from '@preact/signals';
import { render, type ComponentChildren, type CSSProperties, type TargetedMouseEvent } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { FocusScope, navMode, onNavMode, uiSound, useNav, type NavMode } from '../focus';
import { Ball } from './court';
import { Icon, type IconName } from './icons';
import { useUid } from './uid';

export type Ground = 'floor' | 'deep' | 'area' | 'line' | 'ink';
export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/* ---------------- buttons ---------------- */

export interface ButtonProps {
  /**
   * primary: the action that moves forward, shaped like the goal area (one per screen);
   * secondary: outlined; quiet: text only; pick: a choice that is on (with `pressed`)
   */
  kind?: 'primary' | 'secondary' | 'quiet' | 'pick';
  size?: 's' | 'm' | 'l';
  icon?: IconName;
  iconEnd?: IconName;
  disabled?: boolean;
  pressed?: boolean;
  autofocus?: boolean;
  navKey?: string;
  onPress?: (e: TargetedMouseEvent<HTMLButtonElement>) => void;
  label?: string;
  class?: string;
  sound?: string;
  children?: ComponentChildren;
}

export function Button({ kind = 'secondary', size = 'm', icon, iconEnd, disabled, pressed, autofocus, navKey, onPress, label, class: cls, sound, children }: ButtonProps) {
  return (
    <button type="button" class={cx('k-btn', `k-btn--${kind}`, `k-btn--${size}`, !children && 'k-btn--icon', cls)} disabled={disabled} aria-pressed={pressed} aria-label={label} title={!children ? label : undefined}
      data-autofocus={autofocus ? '' : undefined} data-key={navKey} data-sound={sound} onClick={onPress}>
      {icon && <Icon name={icon} />}
      {children && <span class="k-btn-text">{children}</span>}
      {iconEnd && <Icon name={iconEnd} />}
    </button>
  );
}

/* ---------------- tabs: the ball lies under the active one ---------------- */

export interface TabItem<T extends string> { id: T; label: string; count?: number; disabled?: boolean; }

export function Tabs<T extends string>({ items, value, onChange, label, class: cls, compact }: { items: readonly TabItem<T>[]; value: T; onChange: (id: T) => void; label: string; class?: string; compact?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const ball = useRef<HTMLSpanElement>(null);
  const at = useRef<number | null>(null);
  const place = (animate: boolean) => {
    const el = root.current, b = ball.current;
    const tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !b || !tab) return;
    const x = tab.offsetLeft + tab.offsetWidth / 2;
    const from = at.current;
    at.current = x;
    b.style.transform = `translateX(${x}px)`;
    if (animate && from !== null && from !== x && !stillness()) {
      const top = -Math.min(18, 6 + Math.abs(x - from) * 0.05);
      b.animate([
        { transform: `translate(${from}px, 0) rotate(0)` },
        { transform: `translate(${(from + x) / 2}px, ${top}px) rotate(${x > from ? 180 : -180}deg)` },
        { transform: `translate(${x}px, 0) rotate(${x > from ? 360 : -360}deg)` },
      ], { duration: 200, easing: 'cubic-bezier(.4,0,.25,1)' });
      tab.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    }
  };
  useLayoutEffect(() => place(true), [value, items.length]);
  useEffect(() => {
    const o = new ResizeObserver(() => place(false));
    o.observe(root.current!);
    return () => o.disconnect();
  }, []);
  return (
    <div class={cx('k-tabs', compact && 'k-tabs--compact', cls)}>
      <div class="k-tabs-row k-scroll-x" role="tablist" aria-label={label} data-group ref={root}>
        {items.map((t) => (
          <button type="button" role="tab" aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} disabled={t.disabled} key={t.id} data-key={`tab-${t.id}`} data-sound="move"
            onClick={() => t.id !== value && onChange(t.id)}>
            {t.label}{t.count !== undefined && <small>{t.count}</small>}
          </button>
        ))}
        <span class="k-tabs-ball" ref={ball}><Ball size="100%" /></span>
      </div>
    </div>
  );
}

/** reduced motion asked by the game or by the device */
export const stillness = () => document.documentElement.dataset.motion === 'reduced';

/* ---------------- one choice among a few ---------------- */

export interface Option<T> { value: T; label: string; hint?: string; disabled?: boolean; }

export function Segmented<T extends string | number | boolean>({ label, options, value, onChange, hideLabel, class: cls, fill = true }: { label: string; options: readonly Option<T>[]; value: T; onChange: (v: T) => void; hideLabel?: boolean; class?: string; fill?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useUid();
  const step = (dir: 1 | -1) => {
    let i = options.findIndex((o) => o.value === value) + dir;
    while (options[i]?.disabled) i += dir;
    if (!options[i]) return false;
    uiSound('move');
    onChange(options[i].value);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true }));
    return true;
  };
  useNav(ref, (cmd) => (cmd === 'left' ? step(-1) : cmd === 'right' ? step(1) : false));
  const hint = options.find((o) => o.value === value)?.hint;
  const known = options.some((o) => o.value === value);
  return (
    <div class={cx('k-field', cls)}>
      <span class={hideLabel ? 'k-sr' : 'k-field-label'} id={id}>{label}</span>
      <div class={cx('k-seg', fill && 'k-seg--fill')} role="radiogroup" aria-labelledby={id} data-group ref={ref}>
        {options.map((o, i) => {
          const on = o.value === value;
          return (
            <button type="button" role="radio" aria-checked={on} tabIndex={on || (!known && i === 0) ? 0 : -1} disabled={o.disabled} key={String(o.value)} data-sound="move" onClick={() => onChange(o.value)}>{o.label}</button>
          );
        })}
      </div>
      {hint && <p class="k-field-hint">{hint}</p>}
    </div>
  );
}

/** a value between two arrows; opens the whole list on demand */
export function Select<T extends string | number>({ label, options, value, onChange, hideLabel, class: cls, renderOption, big, navKey }: { label: string; options: readonly Option<T>[]; value: T; onChange: (v: T) => void; hideLabel?: boolean; class?: string; renderOption?: (o: Option<T>) => ComponentChildren; big?: boolean; navKey?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const i = options.findIndex((o) => o.value === value);
  const step = (dir: 1 | -1) => {
    if (options.length < 2) return false;
    onChange(options[(i + dir + options.length) % options.length].value);
    return true;
  };
  useNav(ref, (cmd) => { if ((cmd === 'left' || cmd === 'right') && step(cmd === 'left' ? -1 : 1)) { uiSound('move'); return true; } return false; });
  return (
    <div class={cx('k-field', cls)}>
      <span class={hideLabel ? 'k-sr' : 'k-field-label'}>{label}</span>
      <div class={cx('k-select', big && 'k-select--big')}>
        <button type="button" class="k-select-arrow" tabIndex={-1} aria-label="Précédent" data-sound="move" onClick={() => step(-1)}><Icon name="prev" /></button>
        <button type="button" class="k-select-value" ref={ref} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label} : ${options[i]?.label ?? 'aucun'}`} data-key={navKey} onClick={() => setOpen(true)}>
          {options[i] ? (renderOption ? renderOption(options[i]) : <span class="t-cut">{options[i].label}</span>) : <span class="t-soft">Choisir</span>}
        </button>
        <button type="button" class="k-select-arrow" tabIndex={-1} aria-label="Suivant" data-sound="move" onClick={() => step(1)}><Icon name="next" /></button>
      </div>
      {open && (
        <Dialog title={label} onClose={() => setOpen(false)} flush>
          <div class="k-options" role="listbox" aria-label={label}>
            {options.map((o) => (
              <button type="button" role="option" aria-selected={o.value === value} data-autofocus={o.value === value ? '' : undefined} disabled={o.disabled} key={String(o.value)}
                onClick={() => { onChange(o.value); setOpen(false); }}>
                <span class="k-options-text">{renderOption ? renderOption(o) : o.label}{o.hint && <small>{o.hint}</small>}</span>
                {o.value === value && <Ball size="1.125rem" />}
              </button>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  );
}

/* ---------------- values ---------------- */

export function Slider({ label, value, min = 0, max = 1, step = 0.05, format, onChange, class: cls }: { label: string; value: number; min?: number; max?: number; step?: number; format?: (v: number) => string; onChange: (v: number) => void; class?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const set = (v: number) => onChange(Math.round(Math.max(min, Math.min(max, v)) / step) * step);
  useNav(ref, (cmd) => {
    if (cmd !== 'left' && cmd !== 'right') return false;
    // one press moves by a visible amount even when the finger can be more precise
    set(value + (cmd === 'left' ? -1 : 1) * Math.max(step, (max - min) / 20));
    uiSound('move');
    return true;
  });
  const text = format ? format(value) : `${Math.round(((value - min) / (max - min)) * 100)}\u00a0%`;
  return (
    <label class={cx('k-field k-slider', cls)}>
      <span class="k-field-label">{label}<output class="t-tab">{text}</output></span>
      <input type="range" ref={ref} min={min} max={max} step={step} value={value} aria-valuetext={text} style={{ '--v': (value - min) / (max - min) } as CSSProperties} onInput={(e) => set(Number(e.currentTarget.value))} />
    </label>
  );
}

export function Toggle({ label, hint, value, onChange, disabled, class: cls }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean; class?: string }) {
  return (
    <button type="button" class={cx('k-toggle', cls)} role="switch" aria-checked={value} disabled={disabled} data-sound="move" onClick={() => onChange(!value)}>
      <span class="k-toggle-text"><span class="k-field-label">{label}</span>{hint && <span class="k-field-hint">{hint}</span>}</span>
      <span class="k-toggle-track"><span class="k-toggle-ball"><Ball size="100%" /></span></span>
    </button>
  );
}

export function TextField({ label, value, onChange, placeholder, maxLength, hideLabel, icon, onSubmit, autocomplete = 'off', class: cls, navKey }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; maxLength?: number; hideLabel?: boolean; icon?: IconName; onSubmit?: () => void; autocomplete?: string; class?: string; navKey?: string }) {
  return (
    <label class={cx('k-field k-text', cls)}>
      <span class={hideLabel ? 'k-sr' : 'k-field-label'}>{label}</span>
      <span class="k-text-box">
        {icon && <Icon name={icon} />}
        <input type="text" value={value} placeholder={placeholder} maxLength={maxLength} autocomplete={autocomplete} spellcheck={false} data-key={navKey} enterKeyHint={onSubmit ? 'go' : 'done'}
          onInput={(e) => onChange(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (onSubmit) onSubmit(); else e.currentTarget.blur(); } }} />
        {value && <button type="button" class="k-text-clear" tabIndex={-1} aria-label="Effacer" data-sound="none" onClick={(e) => { e.preventDefault(); onChange(''); }}><Icon name="close" size="1rem" /></button>}
      </span>
    </label>
  );
}

/* ---------------- zones ---------------- */

/** a zone of the floor: flat colour, square corners and one quarter circle */
export function Panel({ title, aside, ground, arc, class: cls, children, label }: { title?: ComponentChildren; aside?: ComponentChildren; ground?: Ground; arc?: 'tl' | 'tr' | 'bl' | 'br'; class?: string; children?: ComponentChildren; label?: string }) {
  return (
    <section class={cx('k-panel', ground && `on-${ground}`, arc && `k-arc-${arc}`, cls)} aria-label={label}>
      {(title || aside) && <header class="k-panel-head">{title && <h2 class="t-head">{title}</h2>}{aside}</header>}
      {children}
    </section>
  );
}

/** renders its children in a layer above the closest interface root (.sm) */
export function Layer({ children }: { children: ComponentChildren }) {
  const mark = useRef<HTMLSpanElement>(null);
  const host = useMemo(() => document.createElement('div'), []);
  useLayoutEffect(() => {
    (mark.current!.closest('.sm') ?? document.body).appendChild(host);
    return () => { render(null, host); host.remove(); };
  }, []);
  useLayoutEffect(() => { render(<>{children}</>, host); });
  return <span ref={mark} hidden />;
}

export function Dialog({ title, onClose, actions, children, flush, wide, ground = 'line', class: cls }: { title: string; onClose: () => void; actions?: ComponentChildren; children?: ComponentChildren; flush?: boolean; wide?: boolean; ground?: Ground; class?: string }) {
  const id = useUid();
  return (
    <Layer>
      <div class="k-scrim" onClick={(e) => { if (e.target === e.currentTarget) { uiSound('back'); onClose(); } }}>
        <FocusScope class={cx('k-dialog', `on-${ground}`, wide && 'k-dialog--wide', cls)} role="dialog" aria-modal="true" aria-labelledby={id} onBack={onClose}>
          <header class="k-dialog-head">
            <h2 class="t-head" id={id}>{title}</h2>
            <button type="button" class="k-btn k-btn--quiet k-btn--icon" aria-label="Fermer" data-sound="back" onClick={onClose}><Icon name="close" /></button>
          </header>
          <div class={cx('k-dialog-body k-scroll', flush && 'k-dialog-body--flush')}>{children}</div>
          {actions && <footer class="k-dialog-foot">{actions}</footer>}
        </FocusScope>
      </div>
    </Layer>
  );
}

/** question before something that cannot be undone */
export function Confirm({ title, text, yes, no = 'Annuler', onYes, onNo }: { title: string; text: string; yes: string; no?: string; onYes: () => void; onNo: () => void }) {
  return (
    <Dialog title={title} onClose={onNo} actions={<><Button kind="secondary" onPress={onNo} autofocus sound="back">{no}</Button><Button kind="primary" onPress={onYes}>{yes}</Button></>}>
      <p class="t-lead">{text}</p>
    </Dialog>
  );
}

/* ---------------- short messages ---------------- */

export interface ToastMessage { id: number; text: string; kind: 'info' | 'good' | 'bad'; }
const messages = signal<ToastMessage[]>([]);
let nextId = 1;

/** one short sentence at the bottom of the screen, gone after a few seconds */
export function toast(text: string, kind: ToastMessage['kind'] = 'info', ms = 3600) {
  const id = nextId++;
  messages.value = [...messages.value.slice(-2), { id, text, kind }];
  if (kind === 'bad') uiSound('error');
  setTimeout(() => { messages.value = messages.value.filter((m) => m.id !== id); }, ms);
}

export function Toaster() {
  return (
    <div class="k-toasts" role="status" aria-live="polite">
      {messages.value.map((m) => (
        <p class={cx('k-toast on-ink', `k-toast--${m.kind}`)} key={m.id}>{m.kind === 'info' ? <Ball size="1.125rem" /> : <Icon name={m.kind === 'good' ? 'check' : 'warning'} />}<span>{m.text}</span></p>
      ))}
    </div>
  );
}

/** empty list, missing data: what happens and what to do */
export function Empty({ title, text, action }: { title: string; text?: string; action?: ComponentChildren }) {
  return (
    <div class="k-empty">
      <svg viewBox="-8 -.4 16 7.6" aria-hidden="true"><path d="M-7.5 0A6 6 0 0 0 -1.5 6H1.5A6 6 0 0 0 7.5 0" fill="none" stroke="currentColor" stroke-width=".18" stroke-dasharray=".5 .5" /><path d="M-.6 7H.6" stroke="currentColor" stroke-width=".24" /></svg>
      <p class="t-head">{title}</p>
      {text && <p class="t-soft">{text}</p>}
      {action}
    </div>
  );
}

/* ---------------- reminder of the controls ---------------- */

/** device used at the moment, re-renders when it changes */
export function useNavMode(): NavMode {
  const [m, setM] = useState(navMode);
  useEffect(() => onNavMode(setM), []);
  return m;
}

export type HintKey = 'ok' | 'back' | 'move' | 'tabs' | 'change';
const HINT_KEYS: Record<HintKey, { keys: string[]; pad: string[] }> = {
  ok: { keys: ['Entrée'], pad: ['A', '✕'] },
  back: { keys: ['Échap'], pad: ['B', '○'] },
  move: { keys: ['Flèches'], pad: ['Stick'] },
  change: { keys: ['←', '→'], pad: ['←', '→'] },
  tabs: { keys: ['Page ↑', 'Page ↓'], pad: ['LB', 'RB'] },
};

export const KeyCap = ({ children }: { children: ComponentChildren }) => <kbd class="k-key">{children}</kbd>;

/** line of help at the bottom of a screen: only with a keyboard or a pad */
export function Hints({ items }: { items: readonly [HintKey, string][] }) {
  const m = useNavMode();
  if (m !== 'keys' && m !== 'pad') return null;
  return (
    <p class="k-hints t-fine">
      {items.map(([k, text]) => <span key={k}>{HINT_KEYS[k][m].map((c) => <KeyCap key={c}>{c}</KeyCap>)}{text}</span>)}
    </p>
  );
}

/** true while the media query matches */
export function useMedia(query: string): boolean {
  const [on, set] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const cb = () => set(m.matches);
    cb();
    m.addEventListener('change', cb);
    return () => m.removeEventListener('change', cb);
  }, [query]);
  return on;
}
