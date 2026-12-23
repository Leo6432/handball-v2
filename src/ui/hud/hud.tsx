/**
 * HUD of a match: everything drawn above the 3D picture. How it is built:
 *
 *   MatchReader (reader.ts)   frames and events -> signals (state.ts): score, clock, messages. The components redraw only what changed
 *   LiveLayer (live.ts)       what moves at each image: names at the feet, loading of the shot, mini court. Transforms and canvas only
 *   HudModel (model.ts)       open panel, who owns the keys, settings, vibrations
 */
import './hud.css';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { CreateHud, Hud, HudContext } from '../../shared/contracts';
import type { FrameState, MatchEvent } from '../../shared/types';
import { Button, FocusScope, Icon, cx, startNavigation } from '../kit';
import { CannonButtons, Money, Tools } from './buttons';
import { LiveLayer } from './live';
import { Banners, Caption, HintLines, Intro, Notes } from './lower';
import { HudModel } from './model';
import { Panels } from './panels';
import { lowZone } from './place';
import { Scoreboard, TrainingBoard } from './scoreboard';
import { TimeoutPanel } from './timeout';

/** the button that was pressed for the shot must not skip its replay */
const SKIP_AFTER = 450;

function Skip({ model, label }: { model: HudModel; label: string }) {
  const since = useRef(performance.now());
  const skip = () => { if (performance.now() - since.current > SKIP_AFTER) model.skip(); };
  return (
    <FocusScope class="h-skip" onBack={skip} onPause={() => model.open('pause')}>
      {label && <span class="h-skip-label t-label">{label}</span>}
      <Button kind="secondary" iconEnd="next" autofocus onPress={skip}>Passer</Button>
    </FocusScope>
  );
}

/** held upright the game works, but the court is wide: said once, at the beginning */
function TurnAdvice({ model }: { model: HudModel }) {
  const query = '(orientation: portrait)';
  const [show, set] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const change = () => { if (!m.matches) set(false); };
    m.addEventListener('change', change);
    const timer = window.setTimeout(() => set(false), 9000);
    return () => { m.removeEventListener('change', change); clearTimeout(timer); };
  }, []);
  if (!show || !model.touch.value) return null;
  return (
    <p class="h-turn t-label">
      <svg viewBox="0 0 40 40" width="2.25rem" height="2.25rem" aria-hidden="true"><rect x="4" y="13" width="32" height="18" rx="3" /><path d="M13 7a14 14 0 0 1 14 0M27 7l-5.500-.500M27 7l-1.500-5" /></svg>
      Tournez le téléphone pour voir tout le terrain.
      <button type="button" class="h-turn-close" tabIndex={-1} aria-label="Fermer" data-sound="none" onClick={() => set(false)}><Icon name="close" size="1.125rem" /></button>
    </p>
  );
}

function Notice({ model }: { model: HudModel }) {
  const text = model.state.net.value?.notice;
  return text ? <p class="h-notice t-label" role="alert"><Icon name="online" size="1.25rem" />{text}</p> : null;
}

function View({ model }: { model: HudModel }) {
  const { state } = model, { session } = model.ctx, { config } = session;
  const scene = state.scene.value, panel = model.panel.value;
  const training = config.mode === 'trainingShoot' || config.mode === 'trainingKeeper';
  const board = scene === 'play' || scene === 'replay' || scene === 'timeout';
  const free = panel === null;
  const { settings, touch } = model;
  return (
    <FocusScope class="h-view" onPause={() => model.open('pause')}>
      {free && board && (training ? <TrainingBoard state={state} keeper={config.mode === 'trainingKeeper'} onSecret={() => model.fireCannon()} /> : <Scoreboard config={config} state={state} onSecret={() => model.fireCannon()} />)}
      {free && scene === 'play' && <Tools state={state} touch={touch.value} onPause={() => model.open('pause')} onTactic={() => model.changeTactic()} onTimeout={config.mode === 'match' ? () => model.askTimeout() : null} />}
      {free && scene === 'play' && touch.value && state.cannon.value && <CannonButtons onFire={() => model.fireCannon()} onBomb={config.mode === 'match' ? () => model.dropBomb() : null} />}
      {free && scene === 'play' && config.mode === 'match' && session.localControllers.length > 0 && <Money paid={model.paid.value} keys={!touch.value} onPay={() => model.payReferee()} />}
      {free && <div class="h-top"><Notice model={model} />{(board || scene === 'intro') && <Notes config={config} state={state} />}{(scene === 'play' || scene === 'intro') && <TurnAdvice model={model} />}</div>}
      {free && scene === 'play' && settings.value.hints && !touch.value && <HintLines state={state} many={session.localControllers.length > 1} />}
      {free && scene === 'intro' && config.mode === 'match' && <Intro config={config} state={state} />}
      {free && scene === 'timeout' && model.desks.length > 0 && <TimeoutPanel model={model} />}
      {free && (
        <div class={cx('h-low', scene === 'timeout' && 'is-aside')}>
          {scene !== 'intro' && <Banners config={config} state={state} />}
          {scene === 'play' && settings.value.hints && touch.value && <HintLines state={state} many={false} />}
          <Caption state={state} />
        </div>
      )}
      {free && scene === 'intro' && <Skip model={model} label="" />}
      {free && scene === 'replay' && <Skip model={model} label="Ralenti" />}
      {!free && <Notice model={model} />}
      <Panels model={model} />
    </FocusScope>
  );
}

class MatchHud implements Hud {
  private readonly root = document.createElement('div');
  private readonly model: HudModel;
  private readonly live: LiveLayer;
  private readonly observer: ResizeObserver;
  private readonly stops: (() => void)[] = [];

  constructor(private readonly ctx: HudContext) {
    const { host, session, view, input, audio } = ctx;
    this.root.className = 'sm h-root';
    host.appendChild(this.root);
    // the navigation is counted: it already runs under the menus, and starts here on the dev page
    this.stops.push(startNavigation(input, (s) => audio.ui(s)));
    this.model = new HudModel(ctx);
    this.live = new LiveLayer({ host: this.root, view, config: session.config, people: this.model.reader.people, locals: session.localControllers });
    this.stops.push(this.model.touch.subscribe(() => this.place()));
    this.stops.push(this.model.state.banner.subscribe((b) => this.root.classList.toggle('has-banner', b !== null)));
    this.stops.push(this.model.panel.subscribe((p) => this.root.classList.toggle('has-panel', p !== null)));
    this.observer = new ResizeObserver(() => this.place());
    this.observer.observe(this.root);
    const layer = document.createElement('div');
    layer.className = 'h-layer';
    this.root.appendChild(layer);
    render(<View model={this.model} />, layer);
    this.stops.push(() => render(null, layer));
  }

  /** measures once per size, gives the numbers to the styles */
  private place(): void {
    const { root } = this, touch = this.model.touch.peek();
    const css = getComputedStyle(root), px = (v: string) => parseFloat(v) || 0;
    const w = root.clientWidth, h = root.clientHeight;
    if (!w || !h) return;
    const low = lowZone(w, h, { top: px(css.paddingTop), right: px(css.paddingRight), bottom: px(css.paddingBottom), left: px(css.paddingLeft) }, touch);
    root.style.setProperty('--low-l', `${low.left}px`);
    root.style.setProperty('--low-r', `${low.right}px`);
    root.style.setProperty('--low-b', `${low.bottom}px`);
    root.classList.toggle('is-touch', touch);
    root.classList.toggle('is-tall', h > w);
    this.live.resize(w, h);
  }

  update(frame: FrameState, events: readonly MatchEvent[], dt: number): void {
    const { model } = this;
    model.update(frame, events, dt);
    const stopped = model.blocking && this.ctx.session.canPause;
    this.live.update(frame, stopped ? 0 : dt, model.liveVisible(frame), model.settings.peek(), (c) => model.device(this.ctx.session.localControllers.indexOf(c)) === 'touch');
  }

  get blocking(): boolean { return this.model.blocking; }

  dispose(): void {
    this.observer.disconnect();
    for (const stop of this.stops.reverse()) stop();
    this.model.dispose();
    this.live.dispose();
    this.root.remove();
  }
}

export const createHud: CreateHud = (ctx) => new MatchHud(ctx);
