/**
 * Title and home. The floor of the court fills the screen, the choices are the places of an attack around the goal area:
 * moving the selection passes the ball from one player to the next one, choosing throws it into the goal.
 */
import { signal } from '@preact/signals';
import type { CSSProperties } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Ball, FocusScope, HalfCourt, Hints, cx, stillness, uiSound, useNav, useNavMode } from '../kit';
import { navMode } from '../focus';
import { go, route, type ScreenName } from '../router';
import { useServices } from '../context';
import { euros, wallet } from '../lib/wallet';

type Place = 'gk' | 'lw' | 'lb' | 'cb' | 'rb' | 'rw' | 'pv' | 'benchL' | 'benchR';
interface Choice { at: Place; label: string; text: string; screen: ScreenName; params?: Record<string, string>; }

const CHOICES: readonly Choice[] = [
  { at: 'cb', label: 'Match rapide', text: 'Deux équipes, et au jeu', screen: 'match' },
  { at: 'lb', label: 'À plusieurs', text: 'De 2 à 4 sur cet appareil', screen: 'people' },
  { at: 'rb', label: 'En ligne', text: 'Avec un code à partager', screen: 'online' },
  { at: 'lw', label: 'Compétitions', text: 'Championnats, coupe, Mondial', screen: 'competitions' },
  { at: 'rw', label: 'Entraînement', text: 'Au tir ou dans le but', screen: 'practice', params: { kind: 'training' } },
  { at: 'pv', label: 'Séance de 7 m', text: 'Cinq tirs chacun', screen: 'practice', params: { kind: 'seven' } },
  { at: 'gk', label: 'La Ville', text: 'Monde ouvert : se promener, gagner de l’argent', screen: 'town' },
  { at: 'benchL', label: 'Effectifs', text: 'Joueurs et notes', screen: 'squads' },
  { at: 'benchR', label: 'Réglages', text: 'Image, son, commandes', screen: 'settings' },
];

/** who receives the ball when the stick moves: the circulation of an attack, wing to wing through the backs */
const PASSES: Record<Place, Partial<Record<'up' | 'down' | 'left' | 'right', Place>>> = {
  gk: { down: 'pv', left: 'lw', right: 'rw' },
  lw: { right: 'gk', down: 'lb' },
  lb: { up: 'lw', right: 'cb', down: 'benchL' },
  cb: { up: 'pv', left: 'lb', right: 'rb', down: 'benchL' },
  rb: { up: 'rw', left: 'cb', down: 'benchR' },
  rw: { left: 'gk', down: 'rb' },
  pv: { up: 'gk', down: 'cb', left: 'lw', right: 'rw' },
  benchL: { up: 'lb', right: 'benchR' },
  benchR: { up: 'rb', left: 'benchL' },
};

/** six defenders along the goal area, by lateral place in metres; they slide towards the ball like a real block */
const DEFENDERS = [-6.1, -4.1, -1.75, 1.75, 4.1, 6.1] as const;
const BALL_SIDE: Record<Place, number> = { lw: -6.8, lb: -4.6, cb: 0, rb: 4.6, rw: 6.8, pv: 0, gk: 0, benchL: -4.6, benchR: 4.6 };

function defender(i: number, at: Place): [number, number] {
  const ball = BALL_SIDE[at];
  const x = DEFENDERS[i] + ball * 0.11;
  // the closest one steps out to the player with the ball
  const near = Math.max(0, 1 - Math.abs(x - ball) / 1.9);
  const side = Math.max(0, Math.abs(x) - 1.5);
  const line = 6.75 + 0.95 * near;
  return [x, Math.max(1.1, Math.sqrt(Math.max(0, line * line - side * side)))];
}

/** false until the first key: this first gesture allows the sound */
export const opened = signal(false);
const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });

export function Home() {
  const { audio } = useServices();
  const mode = useNavMode();
  const nav = useRef<HTMLElement>(null);
  const ball = useRef<HTMLDivElement>(null);
  const trace = useRef<SVGLineElement>(null);
  const net = useRef<HTMLDivElement>(null);
  const court = useRef<HTMLDivElement>(null);
  const isOpen = opened.value;
  const [at, setAt] = useState<Place>(() => (route.peek().focus as Place | undefined) ?? 'cb');
  const holder = useRef<Place>(at);
  const busy = useRef(false);

  const ring = (p: Place) => {
    const box = nav.current!.querySelector<HTMLElement>(`[data-key="${p}"] .m-ring`)!.getBoundingClientRect();
    const home = nav.current!.getBoundingClientRect();
    return { x: box.left + box.width / 2 - home.left, y: box.top + box.height / 2 - home.top };
  };
  const place = (p: { x: number; y: number }, scale = 1) => { ball.current!.style.transform = `translate(${p.x}px, ${p.y}px) scale(${scale})`; };
  /** before the first key the ball waits behind the 7 m line, in the enlarged view */
  const penalty = () => {
    const css = getComputedStyle(court.current!);
    const line = court.current!.querySelector('.m-dash')!.getBoundingClientRect();
    const home = nav.current!.getBoundingClientRect();
    const zoom = new DOMMatrixReadOnly(css.transform).a || 1;
    return { x: line.left + line.width / 2 - home.left, y: line.bottom - home.top + 26 * zoom, zoom };
  };

  /** passes the ball; the picture is only an echo, the choice has already changed */
  const pass = (to: Place, ms = 190, start?: { x: number; y: number }) => {
    const from = holder.current;
    if (from === to && !start) return;
    holder.current = to;
    setAt(to);
    const a = start ?? ring(from), b = ring(to);
    place(b);
    if (stillness()) return;
    const spin = b.x < a.x ? -300 : 300;
    // seen from above, a ball in the air is a little bigger
    ball.current!.animate([
      { transform: `translate(${a.x}px, ${a.y}px) rotate(0) scale(1)` },
      { transform: `translate(${(a.x + b.x) / 2}px, ${(a.y + b.y) / 2}px) rotate(${spin / 2}deg) scale(1.32)` },
      { transform: `translate(${b.x}px, ${b.y}px) rotate(${spin}deg) scale(1)` },
    ], { duration: ms, easing: 'cubic-bezier(.4,0,.3,1)' });
    const l = trace.current!;
    l.setAttribute('x1', `${a.x}`); l.setAttribute('y1', `${a.y}`); l.setAttribute('x2', `${b.x}`); l.setAttribute('y2', `${b.y}`);
    l.getAnimations().forEach((x) => x.cancel());
    l.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: ms + 160, easing: 'ease-in' });
  };

  /** the ball lies at the right place whatever the size of the window */
  useLayoutEffect(() => {
    const put = () => {
      if (opened.peek()) { place(ring(holder.current)); return; }
      const p = penalty();
      place(p, p.zoom);
    };
    put();
    const o = new ResizeObserver(put);
    o.observe(nav.current!);
    document.fonts?.ready.then(() => { if (nav.current) put(); });
    return () => o.disconnect();
  }, [isOpen]);

  const choose = async (c: Choice) => {
    if (busy.current) return;
    busy.current = true;
    if (!stillness()) {
      if (holder.current !== c.at) { pass(c.at, 150); uiSound('move'); await wait(150); }
      // the shot: straight into the net, which moves
      const a = ring(c.at);
      const goal = net.current!.getBoundingClientRect();
      const home = nav.current!.getBoundingClientRect();
      const x = goal.left - home.left + goal.width * (0.5 + 0.34 * Math.sign(a.x - home.width / 2 || (Math.random() - 0.5))), y = goal.top - home.top + goal.height * 0.45;
      uiSound('whoosh');
      ball.current!.animate([
        { transform: `translate(${a.x}px, ${a.y}px) scale(1)` },
        { transform: `translate(${x}px, ${y}px) rotate(500deg) scale(.7)` },
      ], { duration: 170, easing: 'cubic-bezier(.3,0,.8,.7)', fill: 'forwards' });
      await wait(150);
      net.current!.animate([{ transform: 'scaleY(1)' }, { transform: 'scaleY(1.28)', offset: 0.3 }, { transform: 'scaleY(1)' }], { duration: 160, easing: 'ease-out' });
      await wait(90);
    }
    go(c.screen, c.params);
  };

  /** first key or first touch: the sound starts, the view opens on the whole attack */
  const open = async () => {
    if (opened.peek()) return;
    const start = penalty();
    opened.value = true;
    void audio.unlock().then(() => audio.music(true)).catch(() => undefined);
    uiSound('reveal');
    if (!stillness()) {
      // the ball goes out to the wing and comes back to the centre while the camera moves away
      busy.current = true;
      for (const p of ['lw', 'lb', 'cb'] as const) {
        pass(p, 200, p === 'lw' ? start : undefined);
        await wait(215);
        if (!nav.current) return;
        uiSound('move');
      }
      busy.current = false;
    } else pass('cb');
    nav.current?.querySelector<HTMLElement>('[data-key="cb"]')?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    if (isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (!e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); e.stopImmediatePropagation(); void open(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen]);

  useNav(nav, (cmd) => {
    if (cmd === 'ok') return false;
    // on a phone held upright the places are a column: the usual navigation by position is right there
    if (matchMedia('(max-aspect-ratio: 9/10)').matches) return false;
    const to = PASSES[holder.current][cmd];
    if (to) { nav.current!.querySelector<HTMLElement>(`[data-key="${to}"]`)!.focus({ preventScroll: true }); uiSound('move'); }
    return true;
  });

  return (
    <FocusScope class={cx('m-home on-floor', !isOpen && 'is-closed')} initial={route.peek().focus ?? 'cb'} role="region" aria-label="Accueil" data-at={at}
      onClick={() => { if (!opened.peek()) void open(); }}>
      <div class="m-court" aria-hidden="true" ref={court}>
        <svg class="m-floor" viewBox="-24 -4 48 44">
          <path d="M-24 -4H24V40H10V0H-10V40H-24Z" fill="var(--floor-low)" />
          <HalfCourt line={0.055} dash={0.3} depth={40} seams goal={false} keeperLine={false} />
        </svg>
        <div class="m-net" ref={net}><svg viewBox="-1.7 -1.1 3.4 1.2"><path d={Array.from({ length: 9 }, (_, i) => `M${(-1.2 + i * 0.3).toFixed(1)} 0V-1`).join('') + 'M-1.5 -.25H1.5M-1.5 -.5H1.5M-1.5 -.75H1.5'} fill="none" stroke="var(--line)" stroke-width=".02" opacity=".55" /><path d="M-1.5 0V-1H1.5V0" fill="none" stroke="var(--line)" stroke-width=".05" /></svg></div>
        <i class="m-dash" />
        <div class="m-defence">{DEFENDERS.map((_, i) => { const [x, y] = defender(i, at); return <i key={i} style={{ '--x': x.toFixed(2), '--y': y.toFixed(2) } as CSSProperties} />; })}</div>
        <div class="m-mark t-num"><span>SEPT</span> <span>MÈTRES</span></div>
      </div>
      <h1 class="k-sr">Sept mètres, jeu de handball</h1>
      <nav class="m-spots" ref={nav} aria-label="Modes de jeu">
        <svg class="m-trace" aria-hidden="true"><line ref={trace} opacity="0" /></svg>
        {CHOICES.map((c) => (
          <button type="button" key={c.at} class={cx('m-spot', `m-spot--${c.at}`, at === c.at && 'is-on')} data-key={c.at} data-sound="none" tabIndex={isOpen ? 0 : -1}
            onFocus={() => { if (opened.peek() && !busy.current && navMode() !== 'touch') pass(c.at); }}
            onPointerEnter={(e) => { if (e.pointerType === 'mouse' && opened.peek() && !busy.current && holder.current !== c.at) { pass(c.at); uiSound('move'); e.currentTarget.focus({ preventScroll: true }); } }}
            onClick={(e) => { if (!opened.peek()) return; e.stopPropagation(); void choose(c); }}>
            <i class="m-ring" />
            <span class="m-spot-name">{c.label}</span>
            <span class="m-spot-text t-label">{c.text}</span>
          </button>
        ))}
        <div class="m-ball" ref={ball} aria-hidden="true"><span><Ball size="100%" /></span></div>
      </nav>
      <p class="m-press t-head" aria-hidden={isOpen}>{mode === 'touch' ? 'Touchez l’écran pour jouer' : 'Appuyez sur une touche'}</p>
      {!isOpen && <p class="m-legal">Jeu de fan non officiel, sans lien avec les clubs, les ligues ou les joueurs. Notes calculées à partir de statistiques publiques.</p>}
      {isOpen && <p class="m-money t-num" aria-label="Votre argent">{euros(wallet.value)}</p>}
      {isOpen && <div class="m-home-hints"><Hints items={[['move', 'Faire circuler le ballon'], ['ok', 'Tirer']]} /></div>}
    </FocusScope>
  );
}
