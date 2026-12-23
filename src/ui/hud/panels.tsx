/** Panels above the picture: pause, half-time, end of the match. They stop the game when it may be stopped; online the match goes on behind them. */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { CameraMode, Settings } from '../../shared/contracts';
import type { MatchResult, Side } from '../../shared/types';
import { Button, Confirm, FocusScope, Icon, Segmented, Slider, Tabs, TeamCrest, Toggle, arcPath, cx, freeThrowPath, uiSound } from '../kit';
import { NB } from '../lib/format';
import { euros, refereePrice, wallet } from '../lib/wallet';
import { LineupEditor } from '../lineup';
import { staminaOf, unavailable } from './desk';
import type { TeamDesk } from './desk';
import { Commands } from './help';
import type { HudModel } from './model';
import { PlayersView, Story, TeamsView } from './summary';
import type { SummaryProps } from './summary';
import { matchSeconds, periodLong } from './texts';

type TabName = 'team' | 'story' | 'stats' | 'players' | 'image' | 'sound' | 'keys';
const LABELS: Record<TabName, string> = { team: 'Équipe', story: 'Résumé', stats: 'Statistiques', players: 'Joueurs', image: 'Image', sound: 'Son', keys: 'Commandes' };

/* ---------------- frame of the three panels ---------------- */

/** the bar of the score and the tabs never move; under it the page ends where its content ends, and the match stays visible behind */
function Sheet({ model, name, head, tabs, big, foot, onBack, onPause }: { model: HudModel; name: string; head: ComponentChildren; tabs: readonly TabName[]; big?: boolean; foot: ComponentChildren; onBack?: () => void; onPause?: () => void }) {
  const [tab, setTab] = useState<TabName>(tabs[0]);
  return (
    <FocusScope class={cx('h-sheet on-floor', big && 'h-sheet--big')} data-solid data-tab={tab} role="dialog" aria-modal="true" aria-label={name} onBack={onBack} onPause={onPause}>
      <header class="h-sheet-head">{head}</header>
      <div class="h-sheet-tabs"><Tabs class="k-scroll-x" compact label={name} value={tab} onChange={setTab} items={tabs.map((id) => ({ id, label: LABELS[id] }))} /></div>
      <div class={cx('h-sheet-body', tab !== 'team' && 'k-scroll')} key={tab}><Content model={model} tab={tab} /></div>
      <footer class="h-sheet-foot">{foot}</footer>
    </FocusScope>
  );
}

const Note = ({ children }: { children: ComponentChildren }) => <p class="h-sheet-note t-label"><Icon name="info" size="1.125rem" />{children}</p>;

function Content({ model, tab }: { model: HudModel; tab: TabName }) {
  const { session, view } = model.ctx;
  const { frame, stats, config } = session;
  const props: SummaryProps = { config, stats, view, period: frame.clock.period, now: matchSeconds(frame.clock) };
  switch (tab) {
    case 'team': return <TeamTab model={model} />;
    case 'story': return <Story {...props} mvp={session.result?.mvp} />;
    case 'stats': return <TeamsView config={config} stats={stats} />;
    case 'players': return <PlayersView config={config} stats={stats} />;
    case 'image': return <ImageTab model={model} />;
    case 'sound': return <SoundTab model={model} />;
    case 'keys': return <KeysTab model={model} />;
  }
}

/** the two teams and the score, on one line */
function Score({ model }: { model: HudModel }) {
  const { config, frame } = model.ctx.session;
  if (config.mode !== 'match' && config.mode !== 'shootout') return null;
  const team = (side: Side) => <span class={`h-sl-team h-sl-team--${side}`}><TeamCrest team={config.teams[side].team} size="2rem" /><b class="t-name">{config.teams[side].team.abbr}</b></span>;
  return (
    <div class="h-sl">
      {team(0)}<strong class="t-num" aria-label={`${frame.teams[0].score} à ${frame.teams[1].score}`}><span>{frame.teams[0].score}</span><i /><span>{frame.teams[1].score}</span></strong>{team(1)}
    </div>
  );
}

/** end of the court seen from above, at its real proportions: the score is in the goal area, the two teams on the wings */
function Hero({ model, title, detail, note, beaten }: { model: HudModel; title: string; detail: string; note: string; beaten: Side | -1 }) {
  const { config, frame } = model.ctx.session;
  const team = (side: Side) => <span class={`h-hero-team h-hero-team--${side}`}><TeamCrest team={config.teams[side].team} size="var(--crest)" /><b class="t-name">{config.teams[side].team.name}</b></span>;
  const goals = (side: Side) => <span class={beaten === side ? 'is-beaten' : undefined}>{frame.teams[side].score}</span>;
  return (
    <div class="h-hero">
      <svg viewBox="-18 -.5 36 7.2" aria-hidden="true">
        <path d={`${arcPath(6)}Z`} fill="var(--area)" />
        <g fill="none" stroke="var(--line)" stroke-width=".1"><path d="M-10 6.7V0H10V6.7" /><path d={arcPath(6)} stroke-width=".13" /><path d={freeThrowPath} stroke-dasharray=".42 .42" /></g>
      </svg>
      <div class="h-hero-when"><h1 class="t-title">{title}</h1>{detail && <p class="t-label t-soft">{detail}</p>}{note && <Note>{note}</Note>}</div>
      {team(0)}
      <strong class="h-hero-score t-num" aria-label={`${frame.teams[0].score} à ${frame.teams[1].score}`}>{goals(0)}<i />{goals(1)}</strong>
      {team(1)}
    </div>
  );
}

/* ---------------- the three panels ---------------- */

export function Panels({ model }: { model: HudModel }) {
  switch (model.panel.value) {
    case 'pause': return <Pause model={model} />;
    case 'half': return <Half model={model} />;
    case 'end': return <End model={model} />;
    default: return null;
  }
}

function Pause({ model }: { model: HudModel }) {
  const [leaving, leave] = useState(false);
  const { session } = model.ctx, { frame, config } = session;
  const online = !session.canPause, match = config.mode === 'match';
  const close = () => model.close();
  const tabs: TabName[] = [...(model.desks.length && match ? ['team' as const] : []), ...(match ? ['stats' as const] : []), 'image', 'sound', 'keys'];
  return (
    <>
      <Sheet model={model} name="Pause" tabs={tabs} onBack={close} onPause={close}
        head={<>
          <Score model={model} />
          <p class="t-label h-sheet-when">{online ? 'Menu du match' : 'Pause'}{match && <span class="t-soft">{periodLong(frame.clock.period)}, {model.state.clock.value}</span>}</p>
          {(model.reason.value || online) && <Note>{model.reason.value || 'Le match continue pendant ce temps.'}</Note>}
        </>}
        foot={<>
          <Button kind="quiet" icon="leave" class="h-leave" navKey="leave" onPress={() => leave(true)}>Quitter</Button>
          {session.fireCannon && session.localControllers.length > 0 && <Button kind="secondary" navKey="cannon" onPress={() => { close(); model.fireCannon(); }}>Sortir le canon</Button>}
          {session.payReferee && match && session.localControllers.length > 0 && <Button kind="secondary" navKey="referee" onPress={() => { close(); model.payReferee(); }}>{`Payer l’arbitre (${euros(refereePrice(model.paid.value))})`}</Button>}
          {session.dropBomb && match && session.localControllers.length > 0 && <Button kind="secondary" navKey="bomb" onPress={() => { close(); model.dropBomb(); }}>Lâcher la bombe</Button>}
          <Button kind="primary" icon="play" autofocus navKey="resume" onPress={close}>Reprendre</Button>
        </>} />
      {leaving && <Confirm title={match ? 'Quitter le match' : 'Quitter'} yes="Quitter" no="Continuer à jouer" onNo={() => leave(false)} onYes={() => model.quit()}
        text={!match ? 'La séance s’arrête ici.' : online ? 'L’ordinateur prendra votre place et l’adversaire continuera sans vous.' : 'Le score et les statistiques de ce match seront perdus.'} />}
    </>
  );
}

const BREAK: Record<number, string> = { 1: 'Mi-temps', 2: 'Avant la prolongation', 3: 'Mi-temps de la prolongation', 4: `Avant les jets de 7${NB}m` };

function Half({ model }: { model: HudModel }) {
  const { session } = model.ctx, { info } = session.config, name = BREAK[session.frame.clock.period] ?? 'Mi-temps';
  const close = () => model.close();
  return (
    <Sheet model={model} big name={name} tabs={['story', 'stats', 'players', ...(model.desks.length ? ['team' as const] : [])]} onBack={close} onPause={close}
      head={<Hero model={model} title={name} detail={[info?.competition, info?.round].filter(Boolean).join(', ')} note={session.canPause ? '' : 'Le match reprend dans un instant.'} beaten={-1} />}
      foot={<Button kind="primary" icon="play" autofocus navKey="resume" onPress={close}>Reprendre le match</Button>} />
  );
}

/** what the match is for the people of this device: « Victoire », « Défaite »; the name of the winner when both teams or nobody play here */
export function outcome(result: MatchResult, names: readonly [string, string], period: number, sides: readonly Side[]): { title: string; detail: string } {
  const { winner, shootout, halfScore } = result;
  const title = winner === -1 ? 'Match nul' : sides.length === 1 ? (winner === sides[0] ? 'Victoire' : 'Défaite') : `Victoire${NB}: ${names[winner]}`;
  if (period === 5 && !shootout) return { title, detail: `Jets de 7${NB}m` }; // seven metre throws only
  const how = shootout ? `Jets de 7${NB}m${NB}: ${shootout[0]}–${shootout[1]}` : period > 2 ? 'Après prolongation' : '';
  return { title, detail: [how, `${how ? 'mi' : 'Mi'}-temps${NB}: ${halfScore[0]}–${halfScore[1]}`].filter(Boolean).join(', ') };
}

function End({ model }: { model: HudModel }) {
  const { session } = model.ctx, { config, result, frame, net } = session;
  const quit = () => model.quit();
  if (!result) return null;
  const { title, detail } = outcome(result, [config.teams[0].team.short, config.teams[1].team.short], frame.clock.period, model.desks.map((d) => d.side));
  return (
    <Sheet model={model} big name="Fin du match" tabs={['story', 'stats', 'players']}
      head={<Hero model={model} title={net?.cut ? 'Match interrompu' : title} detail={detail} note={net?.cut ? net.notice || 'La connexion avec l’hôte est perdue.' : model.won.value ? `Argent gagné${NB}: ${euros(model.won.value)}. Vous avez ${euros(wallet.value)}.` : ''} beaten={result.winner === -1 || net?.cut ? -1 : ((1 - result.winner) as Side)} />}
      foot={<Button kind="primary" iconEnd="next" autofocus navKey="continue" onPress={quit}>Continuer</Button>} />
  );
}

/* ---------------- contents of the pause ---------------- */

function TeamTab({ model }: { model: HudModel }) {
  const [side, setSide] = useState(0);
  const { session } = model.ctx;
  const desk: TeamDesk = model.desks[Math.min(side, model.desks.length - 1)];
  // read again at each choice: the wishes of the desk are signals
  void desk.court.value; void desk.tactics.value;
  return (
    <div class="h-team-tab">
      {model.desks.length > 1 && <Segmented label="Équipe" hideLabel fill={false} value={side} onChange={setSide} options={model.desks.map((d, i) => ({ value: i, label: session.config.teams[d.side].team.short }))} />}
      <LineupEditor key={desk.side} live setup={desk.board} stamina={staminaOf(session.frame, desk.side)} out={unavailable(session.frame, session.stats, desk.side)}
        onSwap={(out, into) => desk.swap(out, into)} onTactics={(patch) => desk.set(patch)} />
    </div>
  );
}

const CAMERAS: { value: CameraMode; label: string }[] = [
  { value: 'tv', label: 'Télévision' }, { value: 'tvClose', label: 'Télévision, plan serré' }, { value: 'behind', label: 'Derrière l’attaque' }, { value: 'player', label: 'Derrière le joueur' },
];

function ImageTab({ model }: { model: HudModel }) {
  const s = model.settings.value, set = (p: Partial<Settings>) => model.set(p);
  return (
    <div class="h-form">
      <div class="k-field" role="radiogroup" aria-label="Caméra">
        <span class="k-field-label">Caméra</span>
        <div class="h-choices" data-group>{CAMERAS.map((c) => <Button key={c.value} kind="pick" sound="move" pressed={s.camera === c.value} onPress={() => set({ camera: c.value })}>{c.label}</Button>)}</div>
      </div>
      <Slider label="Zoom" min={0.7} max={1.4} step={0.05} value={s.cameraZoom} format={(v) => `${Math.round(v * 100)}${NB}%`} onChange={(cameraZoom) => set({ cameraZoom })} />
      <Toggle label="Mini-terrain" value={s.radar} onChange={(radar) => set({ radar })} />
      <Toggle label="Noms des joueurs" value={s.names} onChange={(names) => set({ names })} />
      <Toggle label="Ralentis" value={s.replays} onChange={(replays) => set({ replays })} />
      <Toggle label="Mouvements réduits" hint="Caméra plus calme, animations de l’interface coupées" value={s.reducedMotion} onChange={(reducedMotion) => set({ reducedMotion })} />
      <FullScreen />
    </div>
  );
}

/** a phone gains a third of its height without the bars of the browser; Android also accepts to stay on its side */
function FullScreen() {
  const root = document.documentElement;
  const [on, set] = useState(!!document.fullscreenElement);
  if (!root.requestFullscreen || !document.fullscreenEnabled) return null;
  const change = async (v: boolean) => {
    try {
      if (v) {
        await root.requestFullscreen({ navigationUI: 'hide' });
        await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape').catch(() => undefined);
      } else await document.exitFullscreen();
    } catch { uiSound('error'); }
    set(!!document.fullscreenElement);
  };
  return <Toggle label="Plein écran" value={on} onChange={(v) => void change(v)} />;
}

const VOLUMES: [keyof Settings['volumes'], string][] = [['master', 'Général'], ['crowd', 'Public'], ['effects', 'Terrain'], ['voice', 'Commentateur'], ['music', 'Musique']];

function SoundTab({ model }: { model: HudModel }) {
  const s = model.settings.value;
  return (
    <div class="h-form">
      <Segmented label="Commentaires" value={s.commentary} onChange={(commentary) => model.set({ commentary })} options={[{ value: 'voice', label: 'Voix' }, { value: 'text', label: 'Texte' }, { value: 'off', label: 'Aucun' }]} />
      {VOLUMES.map(([key, label]) => <Slider key={key} label={label} value={s.volumes[key]} onChange={(v) => model.set({ volumes: { ...model.settings.peek().volumes, [key]: v } })} />)}
    </div>
  );
}

function KeysTab({ model }: { model: HudModel }) {
  const { input, session } = model.ctx, s = model.settings.value;
  const [again, setAgain] = useState(false);
  const used = session.localControllers.map((_, i) => model.device(i));
  return (
    <div class="h-keys-tab">
      <Commands input={input} devices={used.length ? used : ['keyboard1']} />
      <div class="h-form">
        <Toggle label="Conseils pendant le match" hint="Les touches utiles, jusqu’à ce que vous les connaissiez" value={s.hints} onChange={(hints) => model.set({ hints })} />
        {s.hints && <Button kind="secondary" icon="reset" disabled={again} onPress={() => { model.lessons.forget(); setAgain(true); }}>{again ? 'Les conseils reviendront' : 'Revoir tous les conseils'}</Button>}
        <Toggle label="Vibrations" value={s.vibration} onChange={(vibration) => model.set({ vibration })} />
      </div>
    </div>
  );
}
