/** Everything above the picture during the walk in the town: map, money, what the action button does, challenges, panels. */
import './hud.css';
import { signal } from '@preact/signals';
import { render } from 'preact';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { TownExit } from '../../shared/contracts';
import type { FrameState, Kit, PlayerData } from '../../shared/types';
import { OUTFITS, clubOf, outfitOf } from '../../town/config';
import { GATES, PLACES, RACE, doorstep, quarterOf } from '../../town/plan';
import type { PlaceId } from '../../town/plan';
import type { TownHud, TownHudContext } from '../../town/run';
import { ME } from '../../town/session';
import type { Near, TownNote } from '../../town/session';
import { show } from '../../town/show';
import { Button, Dialog, Icon, KeyCap, RatingBadge, Shirt, activeDevice, cx, startNavigation, useNavMode } from '../kit';
import { NB, fullName } from '../lib/format';
import { earn, euros, wallet } from '../lib/wallet';
import { drawMap } from './map';
import { STAR_PAY, buyOutfit, keepRecords, keepTaken, owned, records, savedAvatar, keepAvatar } from './state';

const PAY = { coin: 20, all: 300, goal: 5, target: 40, star: STAR_PAY } as const;
type PanelName = PlaceId | 'star' | 'pause' | 'map' | 'result';
interface Note { id: number; text: string; gain: number; }
const s1 = (n: number) => n.toFixed(1).replace('.', ',');

class Hud implements TownHud {
  readonly root = document.createElement('div');
  readonly panel = signal<PanelName | null>(null);
  readonly near = signal<{ key: string; near: Near } | null>(null);
  readonly quarter = signal('');
  readonly challenge = signal<{ kind: 'race' | 'targets'; text: string; score: string; big: string } | null>(null);
  readonly notes = signal<Note[]>([]);
  readonly coins = signal(0);
  readonly result = signal<{ title: string; text: string; gain: number } | null>(null);
  readonly help = signal(true);
  readonly star = signal<{ slot: number; data: PlayerData; num: number; kit: Kit; pid: string } | null>(null);
  readonly outfit = signal(outfitOf(savedAvatar()?.outfit ?? 'club').id);
  readonly mini = document.createElement('canvas');
  private readonly tags = new Map<number, HTMLElement>();
  private readonly stops: (() => void)[] = [];
  private image = 0;
  private noteId = 1;
  private age = 0;

  constructor(readonly ctx: TownHudContext) {
    const { host, session, stage } = ctx;
    this.root.className = 'sm t-root'; host.appendChild(this.root);
    this.mini.className = 't-mini'; this.mini.setAttribute('aria-hidden', 'true');
    this.stops.push(startNavigation(stage.input, (s) => stage.audio.ui(s)));
    this.stops.push(stage.input.onMenu((cmd) => { if (cmd === 'pause' && this.panel.peek() === null) this.open('pause'); }));
    const keys = (e: KeyboardEvent) => {
      if (this.panel.peek() !== null || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyE' || e.key === 'Enter') { e.preventDefault(); this.act(); } else if (e.key.toLowerCase() === 'm') { e.preventDefault(); this.open('map'); }
    };
    window.addEventListener('keydown', keys);
    this.stops.push(() => window.removeEventListener('keydown', keys));
    session.onAction = () => this.act();
    session.onNote = (n) => this.hear(n);
    this.coins.value = show.coins.filter((c) => c.on).length;
    const layer = document.createElement('div'); layer.className = 't-layer';
    const names = document.createElement('div'); names.className = 't-names'; names.setAttribute('aria-hidden', 'true');
    for (const p of session.frame.players) if (p.on && p.slot !== ME) { const tag = document.createElement('span'), d = this.member(p.slot)!; tag.innerHTML = '<b></b><small></small>'; tag.firstElementChild!.textContent = d.data.label; tag.lastElementChild!.textContent = clubOf(ctx.request.db, p.pid)?.short ?? ''; names.appendChild(tag); this.tags.set(p.slot, tag); }
    this.root.append(names, layer);
    render(<View hud={this} />, layer);
    this.stops.push(() => render(null, layer));
  }

  member(slot: number) { const p = this.ctx.session.frame.players[slot]; return this.ctx.session.config.teams[p.side].squad.find((m) => m.pid === p.pid); }

  get blocking(): boolean { return this.panel.value !== null; }
  open(name: PanelName): void {
    this.help.value = false;
    this.panel.value = name;
    this.ctx.stage.input.setInMatch(false);
    this.ctx.stage.audio.ui('ok');
  }
  close = (): void => {
    this.panel.value = null; this.star.value = null; this.ctx.session.talking = -1;
    // the key that closed the panel must not act in the town
    window.setTimeout(() => { if (this.panel.peek() === null) this.ctx.stage.input.setInMatch(true); }, 60);
  };
  leave(exit: TownExit): void { this.ctx.leave(exit); }

  /** action button: goes in, talks, or gives the challenge up */
  act(): void {
    const { session } = this.ctx, n = session.near;
    if (this.panel.peek() !== null || session.challenge || !n) return;
    if ('place' in n) { this.open(n.place.id); return; }
    const m = this.member(n.slot);
    if (!m) return;
    session.talking = n.slot;
    this.star.value = { slot: n.slot, data: m.data, num: m.num, kit: m.kit!, pid: m.pid };
    this.open('star');
  }

  private note(text: string, gain = 0): void {
    const id = this.noteId++;
    earn(gain);
    this.notes.value = [...this.notes.value.slice(-3), { id, text, gain }];
    window.setTimeout(() => { this.notes.value = this.notes.value.filter((n) => n.id !== id); }, 2600);
  }

  private hear(n: TownNote): void {
    const { audio } = this.ctx.stage;
    switch (n.t) {
      case 'coin':
        this.coins.value = n.left;
        keepTaken(show.coins.flatMap((c, i) => (c.on ? [] : [i])));
        audio.ui('ok');
        this.note(n.left ? `Ballon doré, encore ${n.left}` : 'Tous les ballons dorés du jour', n.left ? PAY.coin : PAY.coin + PAY.all);
        if (!n.left) audio.ui('reveal');
        break;
      case 'goal': this.note(`But à ${Math.round(n.speed)}${NB}km/h`, PAY.goal); break;
      case 'hit': audio.ui('ok'); this.note('Cible touchée', PAY.target); break;
      case 'close': audio.ui('error'); this.note('Tirez derrière la ligne des 6 mètres'); break;
      case 'gate': audio.ui('ok'); break;
      case 'race': {
        const r = records(), best = n.medal >= 0 && (r.race === null || n.time < r.race), gain = RACE.pay[n.medal as 0 | 1 | 2] ?? 0;
        if (best) keepRecords({ ...r, race: n.time });
        earn(gain);
        this.finish(n.medal < 0 ? 'Trop tard' : ['Médaille d’or', 'Médaille d’argent', 'Médaille de bronze'][n.medal], `${s1(n.time)}${NB}secondes${best ? ', votre meilleur temps' : r.race !== null ? `, record ${s1(r.race)}` : ''}`, gain);
        break;
      }
      case 'targets': {
        const r = records(), best = n.score > r.targets;
        if (best) keepRecords({ ...r, targets: n.score });
        this.finish(`${n.score} cible${n.score > 1 ? 's' : ''}`, best ? 'Votre meilleur score' : `Record${NB}: ${r.targets}`, n.score * PAY.target);
      }
    }
  }
  private finish(title: string, text: string, gain: number): void { this.ctx.stage.audio.ui(gain ? 'reveal' : 'error'); this.result.value = { title, text, gain }; this.open('result'); }

  update(frame: FrameState, dt: number): void {
    const { session, view } = this.ctx, me = frame.players[ME], n = session.near, c = session.challenge;
    if (!this.blocking) this.age += dt;
    if (this.age > 14 && this.help.value) this.help.value = false;
    const key = !n ? '' : 'place' in n ? n.place.id : `s${n.slot}`;
    if (key !== (this.near.peek()?.key ?? '')) this.near.value = n ? { key, near: n } : null;
    for (const [slot, tag] of this.tags) {
      const p = frame.players[slot], d = Math.hypot(p.x - me.x, p.z - me.z), at = d < 15 && !this.blocking ? view.project(p.x, p.y + 2.18, p.z) : null, on = !!at?.visible;
      if (tag.hidden === on) tag.hidden = !on;
      if (on) { tag.style.transform = `translate(${at!.x.toFixed(1)}px, ${at!.y.toFixed(1)}px) translate(-50%, -100%)`; tag.style.opacity = String(Math.min(1, (15 - d) / 4).toFixed(2)); }
    }
    if (this.image++ % 3) return;
    this.quarter.value = quarterOf(me.x, me.z);
    if (this.mini.isConnected) drawMap(this.mini, session, 62);
    const old = this.challenge.peek(), now = !c ? null : c.kind === 'targets'
      ? { kind: c.kind, text: s1(Math.max(0, c.time)), score: `${c.score} cible${c.score > 1 ? 's' : ''}`, big: '' }
      : { kind: c.kind, text: s1(Math.max(0, c.time)), score: `Porte ${Math.min(GATES.length, show.gate + 1)} sur ${GATES.length}`, big: c.time < 0 ? String(Math.ceil(-c.time)) : c.time < 0.8 ? 'Partez' : '' };
    if (JSON.stringify(old) !== JSON.stringify(now)) this.challenge.value = now;
  }

  dispose(): void { for (const stop of this.stops) stop(); this.root.remove(); }
}

/* ---------------- above the picture ---------------- */

/** a tap that works with a thumb already on the stick */
function Tap({ class: cls, label, onPress, children }: { class: string; label: string; onPress: () => void; children: ComponentChildren }) {
  const second = useRef(-Infinity);
  return <button type="button" class={cls} tabIndex={-1} aria-label={label} data-sound="none" onPointerUp={(e) => { if (e.pointerType === 'touch' && !e.isPrimary) { second.current = e.timeStamp; onPress(); } }} onClick={(e) => { if (e.timeStamp - second.current > 600) onPress(); }}>{children}</button>;
}

function View({ hud }: { hud: Hud }) {
  const mode = useNavMode(), near = hud.near.value, c = hud.challenge.value, free = hud.panel.value === null, box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.prepend(hud.mini); }, [free]);
  const star = near && 'slot' in near.near ? hud.member(near.near.slot) : null, place = near && 'place' in near.near ? near.near.place : null;
  return (
    <>
      {free && <>
        <div class="t-place"><button type="button" class="t-map" tabIndex={-1} aria-label="Ouvrir la carte" data-sound="none" onClick={() => hud.open('map')}><span ref={box} /></button><p><b class="t-num">{hud.quarter.value}</b><span>{hud.coins.value ? `${hud.coins.value} ballon${hud.coins.value > 1 ? 's' : ''} doré${hud.coins.value > 1 ? 's' : ''} à trouver` : 'Tous les ballons dorés trouvés'}</span></p></div>
        <div class="t-corner"><p class="t-purse t-num" aria-label="Votre argent">{euros(wallet.value)}</p><Tap class="t-tool" label="Pause" onPress={() => hud.open('pause')}><Icon name="pause" size="1.375rem" /></Tap></div>
        {c && <div class={cx('t-challenge', c.kind === 'targets' && Number(c.text.replace(',', '.')) < 6 && 'is-late')} role="status"><b class="t-num t-tab">{c.text}</b><span>{c.score}</span><Tap class="t-stop" label="Arrêter le défi" onPress={() => hud.ctx.session.stopChallenge()}><Icon name="close" size="1.125rem" /></Tap></div>}
        {c?.big && <p class="t-count t-num" key={c.big} aria-live="polite">{c.big}</p>}
        {near && !c && <Tap class="t-act" label={place ? place.name : `Parler à ${star?.data.label}`} onPress={() => hud.act()}>{mode !== 'touch' && <kbd>{mode === 'pad' ? hud.ctx.stage.input.label(activeDevice(), 'pass') : 'E'}</kbd>}<span><b>{place ? place.name : star && fullName(star.data)}</b><small>{place ? place.text : 'Le défier'}</small></span></Tap>}
        {hud.help.value && !near && !c && mode !== 'touch' && <p class="t-help">{mode === 'pad' ? <><KeyCap>Stick</KeyCap> marcher <KeyCap>{hud.ctx.stage.input.label(activeDevice(), 'sprint')}</KeyCap> courir <KeyCap>{hud.ctx.stage.input.label(activeDevice(), 'shoot')}</KeyCap> tirer</> : <><KeyCap>Z Q S D</KeyCap> marcher <KeyCap>Maj</KeyCap> courir <KeyCap>K</KeyCap> tirer <KeyCap>Souris</KeyCap> cliquer et glisser pour tourner la vue <KeyCap>M</KeyCap> carte</>}</p>}
      </>}
      <ul class="t-notes" aria-live="polite">{hud.notes.value.map((n) => <li key={n.id}>{n.gain > 0 && <b class="t-num">+{euros(n.gain)}</b>}{n.text}</li>)}</ul>
      <Panel hud={hud} />
    </>
  );
}

/* ---------------- panels ---------------- */

const Choice = ({ title, text, onPress, first, disabled }: { title: string; text: string; onPress: () => void; first?: boolean; disabled?: boolean }) => (
  <button type="button" class="t-choice" data-autofocus={first ? '' : undefined} disabled={disabled} onClick={onPress}><b class="t-head">{title}</b><span>{text}</span></button>
);

function Panel({ hud }: { hud: Hud }) {
  const { ctx, close } = hud, { db } = ctx.request, name = hud.panel.value, mine = ctx.session.config.teams[0].team;
  switch (name) {
    case null: return null;
    case 'pause': return (
      <Dialog title="La Ville" onClose={close}>
        <Choice first title="Reprendre" text="Continuer la promenade" onPress={close} />
        <Choice title="Carte" text="Voir la ville et se déplacer d’un coup" onPress={() => hud.open('map')} />
        <Choice title="Vestiaire" text="Changer de joueur" onPress={() => hud.leave({ do: 'lockers' })} />
        <Choice title="Quitter la ville" text="Retour au menu" onPress={() => hud.leave({ do: 'home' })} />
      </Dialog>);
    case 'map': return <TownMap hud={hud} />;
    case 'palace': return (
      <Dialog title="Palais des sports" onClose={close}>
        <Choice first title="Match surprise" text={`${mine.short} contre un club tiré au sort. Victoire${NB}: ${euros(500)}, et ${euros(100)} par but.`} onPress={() => { const l = db.teams.filter((t) => t.kind === mine.kind && t.id !== mine.id && Math.abs(t.ratings.ovr - mine.ratings.ovr) < 9), t = l[Math.floor(Math.random() * l.length)]; hud.leave({ do: 'match', team: t?.id }); }} />
        <Choice title="Choisir l’affiche" text="Les deux équipes, la durée et le niveau" onPress={() => hud.leave({ do: 'screen', name: 'match' })} />
      </Dialog>);
    case 'gym': return (
      <Dialog title="Gymnase" onClose={close}>
        <Choice first title="Au tir" text="Seul face au gardien, de toutes les places" onPress={() => hud.leave({ do: 'train', kind: 'shoot' })} />
        <Choice title="Dans le but" text="Vous arrêtez les tirs des autres" onPress={() => hud.leave({ do: 'train', kind: 'keeper' })} />
      </Dialog>);
    case 'seven': return (
      <Dialog title="Salle des 7 mètres" onClose={close}>
        <Choice first title="Séance de 7 mètres" text={`Cinq tirs chacun. Victoire${NB}: ${euros(500)}.`} onPress={() => hud.leave({ do: 'seven' })} />
      </Dialog>);
    case 'cafe': return (
      <Dialog title="Café des sports" onClose={close}>
        <Choice first title="Jouer en ligne" text="Créer un salon, ou rejoindre un ami avec son code" onPress={() => hud.leave({ do: 'screen', name: 'online' })} />
      </Dialog>);
    case 'cups': return (
      <Dialog title="Maison des coupes" onClose={close}>
        <Choice first title="Compétitions" text="Championnats, coupe et Mondial" onPress={() => hud.leave({ do: 'screen', name: 'competitions' })} />
      </Dialog>);
    case 'lockers': return (
      <Dialog title="Vestiaire" onClose={close}>
        <Choice first title="Changer de joueur" text="Prendre un autre joueur, d’une autre équipe si vous voulez" onPress={() => hud.leave({ do: 'lockers' })} />
      </Dialog>);
    case 'shop': return <Shop hud={hud} />;
    case 'targets': { const r = records(); return (
      <Dialog title="Tir aux cibles" onClose={close} actions={<Button kind="primary" autofocus onPress={() => { ctx.session.startTargets(); close(); }}>Commencer</Button>}>
        <p class="t-lead">Touchez le plus de cibles possible en 40 secondes, derrière la ligne des 6 mètres. Chaque cible rapporte {euros(PAY.target)}.</p>
        <p class="t-soft">Maintenez le tir, visez avec les flèches ou la souris, puis relâchez.{r.targets ? ` Record${NB}: ${r.targets}.` : ''}</p>
      </Dialog>); }
    case 'race': { const r = records(); return (
      <Dialog title="Course de la ville" onClose={close} actions={<Button kind="primary" autofocus onPress={() => { ctx.session.startRace(); close(); }}>Prendre le départ</Button>}>
        <p class="t-lead">Passez les {GATES.length} portes en courant{NB}: le port, le quartier français, puis retour sur la place.</p>
        <ul class="t-medals">{([['Or', RACE.gold], ['Argent', RACE.silver], ['Bronze', RACE.bronze]] as const).map(([m, t], i) => <li key={m}><b>{m}</b><span>{t}{NB}s</span><span class="t-num">{euros(RACE.pay[i])}</span></li>)}</ul>
        {r.race !== null && <p class="t-soft">Votre meilleur temps{NB}: {s1(r.race)}{NB}s.</p>}
      </Dialog>); }
    case 'result': { const r = hud.result.value; return r && (
      <Dialog title={r.title} onClose={close} actions={<Button kind="primary" autofocus onPress={close}>Continuer</Button>}>
        <p class="t-lead">{r.text}.</p>{r.gain > 0 && <p class="t-gain t-num">+{euros(r.gain)}</p>}
      </Dialog>); }
    case 'star': { const s = hud.star.value; if (!s) return null; const club = clubOf(db, s.pid, mine.id), same = !club || club.id === mine.id; return (
      <Dialog title={fullName(s.data)} onClose={close}>
        <div class="t-star"><Shirt kit={s.kit} name={s.data.label} num={s.num} size="6.5rem" /><p><b>{clubOf(db, s.pid)?.name}</b><span class="t-soft">Vous l’avez croisé dans {quarterOf(ctx.session.me.x, ctx.session.me.z).replace(/^Le /, 'le ').replace(/^La /, 'la ')}.</span></p><RatingBadge value={s.data.ovr} /></div>
        {same ? <p class="t-lead">Un coéquipier{NB}: pas de défi entre vous.</p> : <>
          <Choice first title="Défi aux 7 mètres" text={`Contre ${club.short}, cinq tirs chacun. Victoire${NB}: ${euros(PAY.star)} de plus.`} onPress={() => hud.leave({ do: 'seven', team: club.id, star: s.data.label })} />
          <Choice title={`Match contre ${club.short}`} text={`Un match entier. Victoire${NB}: ${euros(PAY.star)} de plus.`} onPress={() => hud.leave({ do: 'match', team: club.id, star: s.data.label })} />
        </>}
      </Dialog>); }
  }
}

function Shop({ hud }: { hud: Hud }) {
  const { ctx } = hud, club = ctx.session.config.teams[0].team.kits.home, me = ctx.session.me, m = hud.member(ME)!;
  const take = (id: string) => {
    const o = outfitOf(id);
    if (!owned.value.includes(id)) { if (wallet.value < o.price) { ctx.stage.audio.ui('error'); return; } earn(-o.price); buyOutfit(id); ctx.stage.audio.ui('reveal'); }
    hud.outfit.value = id;
    const a = savedAvatar(); if (a?.team && a.pid) keepAvatar({ team: a.team, pid: a.pid, outfit: id });
    ctx.view.dress?.(me.pid, o.kit ?? club);
  };
  return (
    <Dialog title="Boutique" onClose={hud.close} wide actions={<Button kind="primary" onPress={hud.close}>Sortir</Button>}>
      <p class="t-lead">Vous avez <b>{euros(wallet.value)}</b>.</p>
      <div class="t-shop">{OUTFITS.map((o) => { const has = owned.value.includes(o.id), on = hud.outfit.value === o.id; return (
        <button type="button" key={o.id} class={cx('t-outfit', on && 'is-on')} data-autofocus={on ? '' : undefined} data-sound="move" aria-pressed={on} disabled={!has && wallet.value < o.price} onClick={() => take(o.id)}>
          <Shirt kit={o.kit ?? club} name={m.data.label} num={m.num} size="5.5rem" /><b>{o.name}</b><span class="t-num">{on ? 'Portée' : has ? 'Porter' : euros(o.price)}</span>
        </button>); })}</div>
    </Dialog>
  );
}

function TownMap({ hud }: { hud: Hud }) {
  const canvas = useRef<HTMLCanvasElement>(null), { session } = hud.ctx;
  useEffect(() => { const draw = () => canvas.current && drawMap(canvas.current, session, null); draw(); const o = new ResizeObserver(draw); o.observe(canvas.current!); return () => o.disconnect(); }, []);
  const travel = (i: number) => {
    const p = PLACES[i], [x, z] = doorstep(p), me = session.me;
    session.travel(x, z, Math.atan2(p.z - z, p.x - x) || me.yaw);
    hud.close();
  };
  return (
    <Dialog title="Carte" onClose={hud.close} wide class="t-atlas">
      <div class="t-atlas-body"><canvas ref={canvas} aria-hidden="true" /><div class="t-atlas-list">{PLACES.map((p, i) => <button type="button" key={p.id} class="t-goto" data-autofocus={i === 0 ? '' : undefined} onClick={() => travel(i)}><i>{i + 1}</i><b>{p.name}</b><span>{p.text}</span></button>)}</div></div>
    </Dialog>
  );
}

export function createTownHud(ctx: TownHudContext): TownHud { return new Hud(ctx); }
