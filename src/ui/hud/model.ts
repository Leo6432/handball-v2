/** Heart of the HUD: receives the images of the match, knows which panel is open and who owns the keys (the game or the panels). */
import { batch, signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import { BOMB } from '../../shared/constants';
import type { DeviceId, HudContext, Settings } from '../../shared/contracts';
import { earn, euros, finalReward, refereePrice, rewardOf, wallet } from '../lib/wallet';
import { Btn, Phase } from '../../shared/types';
import type { FrameState, MatchEvent, Side } from '../../shared/types';
import { Coach } from './coach';
import { TeamDesk, changesText, nextTactic } from './desk';
import { feelOf } from './feel';
import { Lessons } from './lessons';
import { MatchReader } from './reader';
import { createHudState } from './state';
import type { HudState } from './state';

/** pause and halfTime stop the game; end is the last page of the match */
export type PanelName = 'pause' | 'half' | 'end';

/** seconds of pictures before the summary comes: the joy, the players who leave the court */
const HALF_AFTER = 2.2, END_AFTER = 4.2;
/** after this time the director shows the scorer: the helps drawn at the feet of the athletes have no place there */
const GOAL_CLOSE_UP = 0.9, GOAL_BACK = 3.1;

export class HudModel {
  readonly state: HudState = createHudState();
  readonly panel: Signal<PanelName | null> = signal<PanelName | null>(null);
  readonly settings: Signal<Settings>;
  /** the fingers play: buttons and places of the messages change */
  readonly touch: Signal<boolean>;
  /** a goal banner may come during the replay, everything else waits */
  readonly lessons = new Lessons();
  /** teams played on this device */
  readonly desks: readonly TeamDesk[];
  readonly reader: MatchReader;
  /** why the pause opened by itself, '' when the player asked */
  readonly reason = signal('');

  private readonly coach: Coach;
  private inMatch = true;
  private halfDone = false;
  private endDone = false;
  private wantsTimeout = 0;
  private readonly stops: (() => void)[] = [];

  /** people whose cannon was announced; time of the last picture with a cannon of this device */
  private readonly armed = new Set<number>();
  private cannonSeen = 0;

  /** teams of the people of this device */
  private readonly sides: readonly Side[];
  /** times the referee was paid, and money won, in this match */
  readonly paid = signal(0);
  readonly won = signal(0);
  private settled = false;

  constructor(readonly ctx: HudContext) {
    this.sides = [...new Set(ctx.session.config.controllers.filter((c) => ctx.session.localControllers.includes(c.id)).map((c) => c.side))];
    const { session, input, devices } = ctx, { config } = session;
    this.settings = signal(ctx.settings);
    this.touch = signal(this.device(0) === 'touch' && session.localControllers.length > 0);
    const sides = new Set<Side>();
    for (const id of session.localControllers) { const c = config.controllers.find((x) => x.id === id); if (c) sides.add(c.side); }
    this.desks = [...sides].map((side) => new TeamDesk(session, side, config.teams[side]));
    this.reader = new MatchReader(config, this.state, () => session.stats, sides);
    this.coach = new Coach(input, devices, session.localControllers, this.lessons, this.state);

    // pads and focus are handled by the navigation of the interface; the keyboard is in the hands of the input module during the match
    this.stops.push(input.onMenu((cmd, device) => { if (cmd === 'pause' && !device.startsWith('pad') && this.inMatch) this.open('pause'); }));
    this.stops.push(input.onDevices(() => this.onDevices()));
    const away = () => { if (document.hidden) this.interrupt(''); };
    const blur = () => this.interrupt('');
    document.addEventListener('visibilitychange', away);
    window.addEventListener('blur', blur);
    // C fires the toy cannon as fast as it is pressed, or in a burst while it is held; V drops the bomb; B pays the referee. The release counts when something else kept the press
    const heard = new Set<string>();
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const which = e.code === 'KeyC' || e.key?.toLowerCase() === 'c' ? 'c' : e.code === 'KeyV' || e.key?.toLowerCase() === 'v' ? 'v' : e.code === 'KeyB' || e.key?.toLowerCase() === 'b' ? 'b' : '';
      if (!which) return;
      const known = heard.has(which), down = e.type === 'keydown';
      if (down) heard.add(which); else heard.delete(which);
      if (this.panel.value !== null) return;
      if (which === 'c') { if (down || !known) this.fireCannon(); } else if (!known && which === 'v') this.dropBomb(); else if (!known) this.payReferee();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key, true);
    this.stops.push(() => { window.removeEventListener('keydown', key, true); window.removeEventListener('keyup', key, true); });
    this.stops.push(() => { document.removeEventListener('visibilitychange', away); window.removeEventListener('blur', blur); });
  }

  /* ---------------- people ---------------- */

  device(i: number): DeviceId { return this.ctx.input.current?.(i) ?? this.ctx.devices[i] ?? 'keyboard1'; }

  /** team of the person who plays on the screen */
  get touchSide(): Side | null {
    const { session } = this.ctx;
    const i = session.localControllers.findIndex((_, n) => this.device(n) === 'touch');
    return i < 0 ? null : session.config.controllers.find((c) => c.id === session.localControllers[i])?.side ?? null;
  }

  private onDevices(): void {
    const { session, input } = this.ctx;
    this.touch.value = this.touchSide !== null;
    const gone = session.localControllers.some((_, i) => { const d = this.device(i); return d.startsWith('pad') && input.devices.some((x) => x.id === d && !x.connected); });
    if (gone) this.interrupt('Une manette est débranchée.');
  }

  /* ---------------- one image ---------------- */

  update(frame: FrameState, events: readonly MatchEvent[], dt: number): void {
    const { session, view, audio } = this.ctx, s = this.state;
    const time = this.blocking && session.canPause ? 0 : dt;
    batch(() => {
      this.reader.read(frame, events, time, view.cinematic);
      const net = session.net;
      const known = s.net.value;
      if (net && (!known || known.quality !== net.quality || known.notice !== net.notice || Math.abs(known.ping - net.ping) > 8)) s.net.value = { quality: net.quality, ping: net.ping, notice: net.notice };
      const c = audio.caption;
      s.caption.value = c && performance.now() < c.until ? c.text : '';
      this.phases(frame, time);
      this.readCannons(frame);
      this.money(events);
      this.coach.update(frame, time, this.settings.value.hints);
    });
    this.timeoutAsked(frame);
    if (time > 0 && this.settings.value.vibration && events.length) this.feel(frame, events);
    this.sync();
  }

  /** helps near the athletes: only on the game camera, never on the pictures of the director */
  liveVisible(frame: FrameState): boolean {
    return this.state.scene.value === 'play' && this.panel.value === null && !(frame.phase === Phase.Goal && frame.phaseT > GOAL_CLOSE_UP && frame.phaseT < GOAL_BACK);
  }

  private phases(frame: FrameState, dt: number): void {
    const { session } = this.ctx;
    if (frame.phase === Phase.HalfTime) {
      if (!this.halfDone && frame.phaseT > HALF_AFTER && dt > 0 && this.panel.value === null) { this.halfDone = true; this.open('half'); }
    } else {
      this.halfDone = false;
      // online the match goes on without waiting for the reader
      if (this.panel.value === 'half') this.close();
    }
    const cut = session.net?.cut === true;
    if (!this.endDone && session.result && (cut || (frame.phase === Phase.FullTime && frame.phaseT > END_AFTER))) { this.endDone = true; this.open('end'); }
  }

  private timeoutAsked(frame: FrameState): void {
    const { session, input } = this.ctx;
    session.localControllers.forEach((id, i) => {
      const bit = 1 << i;
      const down = ((input.last?.(i).btn ?? 0) & Btn.Timeout) !== 0;
      if (down && !(this.wantsTimeout & bit)) { const c = session.config.controllers.find((x) => x.id === id); if (c) this.tellTimeout(frame, c.side); }
      if (down) this.wantsTimeout |= bit; else this.wantsTimeout &= ~bit;
    });
  }

  private feel(frame: FrameState, events: readonly MatchEvent[]): void {
    const { session, input } = this.ctx;
    session.localControllers.forEach((id, i) => {
      const c = session.config.controllers.find((x) => x.id === id);
      if (!c) return;
      const me = { side: c.side, pid: frame.players[frame.controlled[id]]?.pid ?? '' };
      let best = null;
      for (const e of events) { const f = feelOf(e, me); if (f && (!best || f.strength > best.strength)) best = f; }
      if (best) input.rumble(this.device(i), best.strength, best.ms);
    });
  }

  /** the keys belong to the game only while it is on the screen without a panel */
  sync(): void {
    const play = this.panel.value === null && this.state.scene.value === 'play';
    if (play === this.inMatch) return;
    this.inMatch = play;
    this.ctx.input.setInMatch(play);
  }

  /* ---------------- actions ---------------- */

  get blocking(): boolean { return this.panel.value === 'pause' || this.panel.value === 'half'; }

  open(panel: PanelName, reason = ''): void {
    if (this.panel.value === 'end' || this.panel.value === panel) return;
    batch(() => {
      for (const d of this.desks) d.open();
      this.reason.value = reason;
      this.panel.value = panel;
    });
    this.sync();
  }

  close(): void {
    if (this.panel.value === null || this.panel.value === 'end') return;
    const { frame } = this.ctx.session;
    for (const d of this.desks) {
      const list = d.close();
      if (list.length && frame.phase !== Phase.HalfTime) this.reader.tell('info', 'Au prochain arrêt', changesText(list, (pid) => this.reader.people.get(pid)?.name ?? ''), d.side);
    }
    this.panel.value = null;
    this.lessons.flush();
    this.sync();
  }

  toggle(): void { if (this.panel.value === null) this.open('pause'); else if (this.panel.value === 'pause') this.close(); }

  /** something took the player away: call, other window, pad without battery */
  private interrupt(reason: string): void {
    const { session } = this.ctx;
    if (session.canPause && !session.result && this.panel.value === null) this.open('pause', reason);
  }

  skip(): void {
    const { session, view } = this.ctx;
    if (this.state.scene.value === 'intro') session.skipIntro();
    view.skipCinematic();
  }

  set(patch: Partial<Settings>): void {
    this.settings.value = { ...this.settings.value, ...patch };
    this.ctx.onSettings(this.settings.value);
  }

  changeTactic(): void {
    const side = this.touchSide;
    if (side === null) return;
    this.ctx.session.setTactics(side, nextTactic(this.ctx.session.frame, side));
  }

  askTimeout(): void {
    const side = this.touchSide;
    if (side === null) return;
    this.ctx.session.requestTimeout(side);
    this.tellTimeout(this.ctx.session.frame, side);
  }

  private tellTimeout(frame: FrameState, side: Side): void {
    if (frame.phase === Phase.Timeout) return;
    const left = frame.teams[side].timeoutsLeft;
    this.reader.tell('clock', 'Temps mort', left > 0 ? 'Accordé au prochain arrêt, avec le ballon' : 'Il n’en reste plus', side);
  }

  /** hidden, the C key or a press on the clock: takes out the cannon of everybody on this device and throws; it goes away by itself */
  fireCannon(): void {
    const { session } = this.ctx, count = session.localControllers.length, say = (text: string) => this.reader.tell('bolt', 'Canon', text);
    if (!session.fireCannon) return;
    if (!count) { say('Il faut diriger un joueur'); return; }
    let on = false;
    for (let i = 0; i < count; i++) on = session.fireCannon(i) || on;
    if (on && !this.state.cannon.value) say(this.touch.value ? 'Bouton Canon pour tirer' : 'C en rafale, V\u00a0: bombe');
    if (!on) say('Attendez la reprise du jeu');
    this.state.cannon.value = on;
    if (on) this.cannonSeen = performance.now();
  }

  /** online: when somebody takes out his cannon, the others learn how to have theirs. Once per person */
  private readCannons(frame: FrameState): void {
    const { session } = this.ctx, mine = session.localControllers;
    const out = mine.some((id) => { const slot = frame.controlled[id]; return slot >= 0 && frame.cannons.some((c) => c.slot === slot); });
    // online the answer of the host takes a moment
    if (out) this.cannonSeen = performance.now();
    else if (this.state.cannon.value && performance.now() - this.cannonSeen > 700) this.state.cannon.value = false;
    if (!session.net || !frame.cannons.length) return;
    frame.controlled.forEach((slot, i) => {
      if (slot < 0 || this.armed.has(i) || !frame.cannons.some((c) => c.slot === slot)) return;
      this.armed.add(i);
      const c = session.config.controllers[i];
      if (!c || mine.includes(c.id)) return;
      this.reader.tell('bolt', c.name, !mine.length ? 'Canon à ballons' : this.touch.value ? 'Canon\u00a0! Touchez le chronomètre' : 'Canon\u00a0! Touche C pour le vôtre');
    });
  }

  /** money won and spent on this device */
  private money(events: readonly MatchEvent[]): void {
    const { session } = this.ctx, { mode } = session.config;
    if (mode !== 'match' && mode !== 'shootout') return;
    let won = 0;
    for (const e of events) {
      won += rewardOf(e, this.sides);
      if (e.type === 'bribe' && session.localControllers.includes(e.value ?? -1)) { earn(-refereePrice(this.paid.value)); this.paid.value++; }
    }
    const { result } = session;
    if (result && !this.settled) { this.settled = true; if (session.net?.cut !== true) won += finalReward(result.winner, this.sides); }
    if (won) { this.won.value += won; earn(won); }
  }

  /** the B key or a press on the money: the referee whistles for him, against money of the game */
  payReferee(): void {
    const { session } = this.ctx, { phase } = session.frame, price = refereePrice(this.paid.value), say = (text: string) => this.reader.tell('info', 'Arbitre', text);
    if (!session.payReferee) return;
    if (!session.localControllers.length) { say('Il faut diriger un joueur'); return; }
    if (session.config.mode !== 'match' || phase === Phase.Shootout) { say('Seulement pendant un match'); return; }
    if (wallet.value < price) { say(`Il demande ${euros(price)}, vous avez ${euros(wallet.value)}`); return; }
    if (!session.payReferee(0)) say('Attendez la reprise du jeu');
  }

  /** hidden, the V key: a cartoon bomb falls on the court and gives a point to the person who asked for it */
  dropBomb(): void {
    const { session } = this.ctx, { frame } = session, say = (text: string) => this.reader.tell('bolt', 'Bombe', text);
    if (!session.dropBomb) return;
    if (!session.localControllers.length) { say('Il faut diriger un joueur'); return; }
    if (session.config.mode !== 'match' || frame.phase === Phase.Shootout) { say('Seulement pendant un match'); return; }
    if (frame.bomb) { if (frame.bomb.t > BOMB.fall) say('La suivante dans un instant'); return; }
    if (!session.dropBomb(0)) say('Attendez la reprise du jeu');
  }

  quit(): void { this.ctx.onQuit(); }

  dispose(): void {
    for (const stop of this.stops) stop();
    this.lessons.flush();
  }
}
