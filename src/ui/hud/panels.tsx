/** Panels above the picture: pause, half-time, end of the match. They stop the game when it may be stopped; online the match goes on behind them. */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { CameraMode, Settings } from '../../shared/contracts';
import type { MatchResult, Side } from '../../shared/types';
import { Button, Confirm, FocusScope, Icon, Segmented, Slider, Tabs, TeamCrest, Toggle, cx, uiSound } from '../kit';
import { NB } from '../lib/format';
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

function Sheet({ model, name, title, note, tabs, first, big, foot, onBack, onPause }: { model: HudModel; name: string; title: ComponentChildren; note?: ComponentChildren; tabs: readonly TabName[]; first?: TabName; big?: boolean; foot: ComponentChildren; onBack?: () => void; onPause?: () => void }) {
  const [tab, setTab] = useState<TabName>(first ?? tabs[0]);
  const narrow = tab === 'image' || tab === 'sound';
  return (
    <FocusScope class={cx('h-sheet on-floor', big && 'h-sheet--big', narrow && 'is-narrow')} data-solid role="dialog" aria-modal="true" aria-label={name} onBack={onBack} onPause={onPause}>
      <header class="h-sheet-head"><Score model={model} big={big} />{title}{note && <p class="h-sheet-note t-label"><Icon name="info" size="1.125rem" />{note}</p>}</header>
      <Tabs class="h-sheet-tabs k-scroll-x" compact label={name} value={tab} onChange={setTab} items={tabs.map((id) => ({ id, label: LABELS[id] }))} />
      <div class={cx('h-sheet-body', tab !== 'team' && 'k-scroll')} key={tab} data-tab={tab}><Content model={model} tab={tab} /></div>
      <footer class="h-sheet-foot">{foot}</footer>
    </FocusScope>
  );
}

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

/** the two teams and the score, on the line of the title */
function Score({ model, big }: { model: HudModel; big?: boolean }) {
  const { config, frame } = model.ctx.session;
  if (config.mode !== 'match' && config.mode !== 'shootout') return null;
  const team = (side: Side) => {
    const { team: t } = config.teams[side];
    return <span class={`h-sl-team h-sl-team--${side}`}><TeamCrest team={t} size={big ? '3.25rem' : '2rem'} /><b class="t-name t-cut">{big ? t.name : t.abbr}</b></span>;
  };
  return (
    <div class={cx('h-sl', big && 'h-sl--big')}>
      {team(0)}<strong class="t-num" aria-label={`${frame.teams[0].score} à ${frame.teams[1].score}`}><span>{frame.teams[0].score}</span><i /><span>{frame.teams[1].score}</span></strong>{team(1)}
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
        title={<p class="t-label h-sheet-when">{online ? 'Menu du match' : 'Pause'}{match && <span class="t-soft">{periodLong(frame.clock.period)}, {model.state.clock.value}</span>}</p>}
        note={model.reason.value || (online ? 'Le match continue pendant ce temps.' : '')}
        foot={<>
          <Button kind="quiet" icon="leave" class="h-leave" navKey="leave" onPress={() => leave(true)}>Quitter</Button>
          <Button kind="primary" icon="play" autofocus navKey="resume" onPress={close}>Reprendre</Button>
        </>} />
      {leaving && <Confirm title={match ? 'Quitter le match' : 'Quitter'} yes="Quitter" no="Continuer à jouer" onNo={() => leave(false)} onYes={() => model.quit()}
        text={!match ? 'La séance s’arrête ici.' : online ? 'L’ordinateur prendra votre place et l’adversaire continuera sans vous.' : 'Le score et les statistiques de ce match seront perdus.'} />}
    </>
  );
}

const BREAK: Record<number, string> = { 1: 'Mi-temps', 2: 'Avant la prolongation', 3: 'Mi-temps de la prolongation', 4: `Avant les jets de 7${NB}m` };

function Half({ model }: { model: HudModel }) {
  const { session } = model.ctx, name = BREAK[session.frame.clock.period] ?? 'Mi-temps';
  const close = () => model.close();
  return (
    <Sheet model={model} big name={name} tabs={['story', 'stats', 'players', ...(model.desks.length ? ['team' as const] : [])]} onBack={close} onPause={close}
      title={<h1 class="t-label h-sheet-when">{name}</h1>} note={session.canPause ? '' : 'Le match reprend dans un instant.'}
      foot={<Button kind="primary" icon="play" autofocus navKey="resume" onPress={close}>Reprendre le match</Button>} />
  );
}

/** « Victoire de Nantes après prolongation » */
export function outcome(result: MatchResult, names: readonly [string, string], period: number): string {
  if (result.winner === -1) return 'Match nul';
  const how = result.shootout ? ` aux jets de 7${NB}m, ${result.shootout[0]}–${result.shootout[1]}` : period > 2 ? ' après prolongation' : '';
  return `Victoire${NB}: ${names[result.winner]}${how}`;
}

function End({ model }: { model: HudModel }) {
  const { session } = model.ctx, { config, result, frame, net } = session;
  const quit = () => model.quit();
  if (!result) return null;
  const names = [config.teams[0].team.name, config.teams[1].team.name] as const;
  return (
    <Sheet model={model} big name="Fin du match" tabs={['story', 'stats', 'players']}
      title={<h1 class="t-label h-sheet-when">{net?.cut ? 'Match interrompu' : outcome(result, names, frame.clock.period)}<span class="t-soft">Mi-temps{NB}: {result.halfScore[0]}–{result.halfScore[1]}</span></h1>}
      note={net?.cut ? net.notice || 'La connexion avec l’hôte est perdue.' : ''}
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
