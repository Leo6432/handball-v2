/**
 * Composition and tactics of a team: half court with the seven players at their places, bench, tactics.
 * Used by the menus before a match and by the pause menu of the HUD during a match (`live`).
 *
 * To exchange two players: drag one onto the other, or choose one then the other (finger, keyboard, pad).
 */
import './lineup.css';
import type { CSSProperties } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { POSITIONS, POS_LABEL } from '../shared/court';
import type { Pos, SquadPlayer, Tactics, TeamSetup } from '../shared/types';
import { positionPenalty, ratingAt } from '../modes/lineup';
import { Ball, Button, CourtBoard, DefenceDrawing, Flag, Icon, RatingBadge, Select, Shirt, Slider, Tabs, Toggle, cx, uiSound, useMedia } from './kit';
import { DEFENCES, PLAYS, TAG_LABEL } from './lib/format';
import { benchOf, canSwap, placeOf } from './lib/squad';

/** metres shown by the board: the attack at the top, our goalkeeper at the bottom. A short version for a phone held sideways */
type View = [number, number, number, number];
interface Plan { view: View; spots: Record<Pos, [number, number]>; }
const TALL: Plan = {
  view: [-10.2, -0.6, 20.4, 18],
  spots: { LW: [-8.1, 2.5], RW: [8.1, 2.5], PV: [0, 6.7], LB: [-5.9, 9.1], RB: [5.9, 9.1], CB: [0, 11], GK: [0, 15.4] },
};
const SHORT: Plan = {
  view: [-10.2, -0.6, 20.4, 14.4],
  spots: { LW: [-8.1, 2.1], RW: [8.1, 2.1], PV: [0, 7.1], LB: [-5.9, 7.7], RB: [5.9, 7.7], CB: [0, 9.8], GK: [0, 12.5] },
};
/** from here a player is really out of position (a second position costs 2 or 3 points) */
const OUT_OF_PLACE = 4;

export interface LineupEditorProps {
  setup: TeamSetup;
  /** both players change places: a starter and a player of the bench, or two starters (never when `live`) */
  onSwap: (out: string, into: string) => void;
  onTactics: (patch: Partial<Tactics>) => void;
  onCaptain?: (pid: string) => void;
  onSevenShooter?: (pid: string) => void;
  /** players of the club who are not on the match sheet; choosing one replaces the selected player */
  reserves?: readonly SquadPlayer[];
  onCallUp?: (out: string, player: SquadPlayer) => void;
  /** freshness 0..1 by pid */
  stamina?: Readonly<Record<string, number>>;
  /** players who cannot enter (suspended, excluded): reason in French by pid */
  out?: Readonly<Record<string, string>>;
  /** during a match: only a change between the court and the bench */
  live?: boolean;
  /** opens the page of a player */
  onPlayer?: (pid: string) => void;
}

const Fresh = ({ v }: { v: number }) => <i class={cx('l-fresh', v < 0.45 && 'is-low')} style={{ '--v': Math.max(0.04, Math.min(1, v)) } as CSSProperties} title={`Fraîcheur : ${Math.round(v * 100)}\u00a0%`} />;

export function LineupEditor({ setup, onSwap, onTactics, onCaptain, onSevenShooter, reserves = [], onCallUp, stamina, out = {}, live = false, onPlayer }: LineupEditorProps) {
  const [chosen, choose] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [tab, setTab] = useState<'bench' | 'tactics'>('bench');
  const wide = useMedia('(min-width: 1180px) and (min-height: 560px)');
  const { view, spots } = useMedia('(max-height: 480px)') ? SHORT : TALL;
  const root = useRef<HTMLDivElement>(null);
  const byId = new Map(setup.squad.map((p) => [p.pid, p]));
  const reserve = new Map(reserves.map((p) => [p.pid, p]));
  const player = (pid: string) => byId.get(pid) ?? reserve.get(pid);
  const bench = benchOf(setup).sort((a, b) => POSITIONS.indexOf(a.data.pos) - POSITIONS.indexOf(b.data.pos) || b.data.ovr - a.data.ovr);

  /** can these two be exchanged now? */
  const possible = (a: string, b: string): boolean => {
    if (a === b || out[a] || out[b]) return false;
    if (reserve.has(a) || reserve.has(b)) {
      const inside = reserve.has(a) ? b : a, outside = reserve.has(a) ? a : b;
      if (reserve.has(inside)) return false;
      return (player(inside)!.data.pos === 'GK') === (player(outside)!.data.pos === 'GK');
    }
    if (live && placeOf(setup, a) && placeOf(setup, b)) return false;
    return canSwap(setup, a, b);
  };
  const exchange = (a: string, b: string) => {
    if (!possible(a, b)) { uiSound('error'); return false; }
    if (reserve.has(a) || reserve.has(b)) onCallUp?.(reserve.has(a) ? b : a, reserve.get(reserve.has(a) ? a : b)!);
    // the starter first: the engine needs to know who leaves the court
    else if (placeOf(setup, a)) onSwap(a, b);
    else onSwap(b, a);
    uiSound('ok');
    choose(null);
    return true;
  };
  const press = (pid: string) => {
    if (chosen === pid) { choose(null); uiSound('back'); return; }
    if (chosen && possible(chosen, pid)) { exchange(chosen, pid); return; }
    choose(pid);
    uiSound('move');
  };

  /* drag: one listener on the page, a copy of the card follows the finger */
  const latest = useRef({ exchange, possible });
  latest.current = { exchange, possible };
  const dragged = useRef(false);
  useEffect(() => {
    const el = root.current!;
    let from: HTMLElement | null = null, ghost: HTMLElement | null = null, x0 = 0, y0 = 0, target: string | null = null;
    const down = (e: PointerEvent) => {
      const card = (e.target as Element).closest<HTMLElement>('[data-pid]');
      if (!card || e.button || !e.isPrimary) return;
      from = card; x0 = e.clientX; y0 = e.clientY; dragged.current = false;
    };
    const move = (e: PointerEvent) => {
      if (!from) return;
      if (!ghost) {
        if (Math.hypot(e.clientX - x0, e.clientY - y0) < 9) return;
        const box = from.getBoundingClientRect();
        ghost = from.cloneNode(true) as HTMLElement;
        ghost.classList.add('l-ghost');
        ghost.removeAttribute('data-pid');
        ghost.style.cssText = `left:${box.left - x0}px;top:${box.top - y0}px;width:${box.width}px;height:${box.height}px`;
        el.appendChild(ghost);
        dragged.current = true;
        choose(from.dataset.pid!);
      }
      ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-pid]')?.dataset.pid ?? null;
      const next = under && latest.current.possible(from.dataset.pid!, under) ? under : null;
      if (next !== target) { target = next; setOver(next); }
    };
    const end = (e: PointerEvent) => {
      if (ghost && from) {
        if (target && e.type === 'pointerup') latest.current.exchange(from.dataset.pid!, target); else choose(null);
        ghost.remove();
        setOver(null);
        // the click that follows the drag is not a choice
        setTimeout(() => { dragged.current = false; }, 0);
      }
      from = ghost = target = null;
    };
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, []);
  const onCard = (pid: string) => { if (!dragged.current) press(pid); };
  const state = (pid: string) => cx(chosen === pid && 'is-on is-pick', over === pid && 'is-over on-area', chosen && chosen !== pid && (possible(chosen, pid) ? 'is-free' : 'is-shut'), out[pid] && 'is-out');

  const seat = (pos: Pos) => {
    const p = byId.get(setup.lineup[pos]);
    if (!p) return null;
    const lost = positionPenalty(p.data, pos) >= OUT_OF_PLACE;
    const [x, y] = spots[pos];
    const rating = ratingAt(p.data, pos);
    return (
      <button type="button" key={pos} class={cx('l-seat', lost && 'is-lost', state(p.pid))} data-pid={p.pid} data-key={`seat-${pos}`} data-sound="none" data-autofocus={pos === 'CB' ? '' : undefined}
        style={{ '--x': ((x - view[0]) / view[2]).toFixed(4), '--y': ((y - view[1]) / view[3]).toFixed(4) } as CSSProperties} aria-pressed={chosen === p.pid}
        aria-label={`${POS_LABEL[pos].name} : ${p.data.label}, note ${rating}${lost ? ', hors de son poste' : ''}`} onClick={() => onCard(p.pid)}>
        <span class="l-seat-shirt"><Shirt kit={pos === 'GK' ? setup.gkKit : setup.kit} num={p.num} size="100%" /></span>
        <RatingBadge value={rating} size="s" />
        {setup.captain === p.pid && <span class="l-mark l-mark--c" title="Capitaine">C</span>}
        {setup.sevenShooter === p.pid && <span class="l-mark l-mark--7" title="Tireur de 7 m">7</span>}
        <span class="l-seat-name t-name">{p.data.label}</span>
        {lost && <span class="l-seat-lost"><Icon name="warning" size=".875rem" />{POS_LABEL[p.data.pos].short}</span>}
        {stamina?.[p.pid] !== undefined && <Fresh v={stamina[p.pid]} />}
      </button>
    );
  };

  const line = (p: SquadPlayer, group: 'bench' | 'reserve') => (
    <button type="button" key={p.pid} class={cx('l-line', state(p.pid))} data-pid={p.pid} data-key={`${group}-${p.pid}`} data-sound="none" aria-pressed={chosen === p.pid} disabled={!!out[p.pid]} onClick={() => onCard(p.pid)}>
      <span class="l-line-num t-num t-tab">{p.num}</span>
      <span class="l-line-name"><b class="t-cut">{p.data.label}</b><small>{out[p.pid] ?? [POS_LABEL[p.data.pos].name, ...(p.data.pos2 ?? []).map((x) => POS_LABEL[x].name.toLowerCase())].join(', ')}</small></span>
      <Flag code={p.data.nat} size=".8rem" decorative />
      <RatingBadge value={p.data.ovr} size="s" />
      {stamina?.[p.pid] !== undefined && <Fresh v={stamina[p.pid]} />}
    </button>
  );

  const sel = chosen ? player(chosen) : undefined;
  const benchView = (
    <div class="l-bench" data-zone="bench">
      {wide && <h2 class="t-head">Banc</h2>}
      <div class="l-list k-scroll" data-group>
        {bench.map((p) => line(p, 'bench'))}
        {!live && reserves.length > 0 && <h3 class="t-label t-soft l-list-title">Hors de la feuille de match</h3>}
        {!live && reserves.map((p) => line(p, 'reserve'))}
      </div>
    </div>
  );
  const tacticsView = <div class="l-tactics k-scroll">{wide && <h2 class="t-head">Tactique</h2>}<TacticsPanel tactics={setup.tactics} onChange={onTactics} /></div>;

  return (
    <div class={cx('l-editor', wide && 'l-editor--wide')} ref={root}>
      <div class="l-board-zone">
        <div class="l-board" style={{ '--ratio': view[2] / view[3] } as CSSProperties}>
          <CourtBoard view={view} line={0.09} dash={0.36} goal={false} keeperLine={false} sevenLine={false} class="l-court" />
          {POSITIONS.map(seat)}
        </div>
        <div class={cx('l-info', sel && 'is-open')} aria-live="polite">
          {sel ? (
            <>
              <p class="l-info-name"><b class="t-name">{sel.data.first} {sel.data.last}</b><span class="t-fine t-soft">{sel.data.tags?.map((t) => TAG_LABEL[t]).filter(Boolean).slice(0, 2).join(', ') || POS_LABEL[sel.data.pos].name}</span></p>
              <div class="l-info-actions">
                {onCaptain && byId.has(sel.pid) && <Button kind="pick" size="s" pressed={setup.captain === sel.pid} navKey="captain" onPress={() => onCaptain(sel.pid)}>Capitaine</Button>}
                {onSevenShooter && byId.has(sel.pid) && sel.data.pos !== 'GK' && <Button kind="pick" size="s" pressed={setup.sevenShooter === sel.pid} navKey="seven" onPress={() => onSevenShooter(sel.pid)}>Tireur de 7 m</Button>}
                {onPlayer && <Button kind="quiet" size="s" navKey="sheet" onPress={() => onPlayer(sel.pid)}>Sa fiche</Button>}
              </div>
            </>
          ) : <p class="t-fine t-soft">{live ? 'Choisissez un joueur du terrain, puis son remplaçant.' : 'Choisissez un joueur, puis celui qui prend sa place.'}</p>}
        </div>
      </div>
      {wide ? <>{benchView}{tacticsView}</> : (
        <div class="l-side">
          <Tabs compact label="Composition" value={tab} onChange={setTab} items={[{ id: 'bench', label: 'Banc', count: bench.length }, { id: 'tactics', label: 'Tactique' }]} />
          {tab === 'bench' ? benchView : tacticsView}
        </div>
      )}
    </div>
  );
}

const TEMPO = ['Posé', 'Équilibré', 'Rapide', 'Très rapide'];
const HARD = ['Prudente', 'Équilibrée', 'Rugueuse', 'Très dure'];
const word = (list: string[], v: number) => list[Math.min(list.length - 1, Math.floor(v * list.length))];

/** defence, attack, tempo, hardness, seventh player */
export function TacticsPanel({ tactics: t, onChange }: { tactics: Tactics; onChange: (patch: Partial<Tactics>) => void }) {
  const defence = DEFENCES.find((d) => d.value === t.defence)!;
  return (
    <div class="l-tactics-body">
      <div class="k-field">
        <span class="k-field-label" id="l-defence">Défense</span>
        <div class="l-defences" role="radiogroup" aria-labelledby="l-defence" data-group>
          {DEFENCES.map((d) => (
            <button type="button" role="radio" key={d.value} class="l-defence" aria-checked={d.value === t.defence} data-key={`defence-${d.value}`} data-sound="move" onClick={() => onChange({ defence: d.value })}>
              <DefenceDrawing system={d.value} /><span>{d.value === 'man' ? 'Indiv.' : d.label}</span>
              {d.value === t.defence && <i><Ball size="100%" /></i>}
            </button>
          ))}
        </div>
        <p class="k-field-hint">{defence.hint}</p>
      </div>
      <div class="k-field">
        <Select label="Attaque" navKey="play" value={t.play} onChange={(play) => onChange({ play })} options={PLAYS} />
        <p class="k-field-hint">{PLAYS.find((p) => p.value === t.play)?.hint}</p>
      </div>
      <Slider label="Rythme" value={t.tempo} format={(v) => word(TEMPO, v)} onChange={(tempo) => onChange({ tempo })} />
      <Slider label="Dureté en défense" value={t.aggression} format={(v) => word(HARD, v)} onChange={(aggression) => onChange({ aggression })} />
      <Toggle label="Sept joueurs de champ en attaque" hint="Le gardien sort : une passe de plus, mais le but est vide" value={t.sevenVsSix} onChange={(sevenVsSix) => onChange({ sevenVsSix })} />
    </div>
  );
}
