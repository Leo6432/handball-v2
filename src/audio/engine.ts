/** Everything that is heard: hall, public, court, music, interface, commentator. Silent until unlock() is called from a click. */
import type { AudioEngine, CameraMode, Settings, UiSound } from '../shared/contracts';
import { Rng } from '../shared/rng';
import type { FrameState, MatchConfig, MatchEvent } from '../shared/types';
import { Bank } from './bank';
import { Commentary } from './commentary';
import { CourtSounds, guessEar } from './court';
import { Crowd } from './crowd';
import { Mixer } from './mixer';
import { HallMusic, MenuMusic } from './music';
import { BedLoop, Player } from './player';
import { BED } from './levels';

const UI: Record<UiSound, string> = { move: 'uiMove', ok: 'uiOk', back: 'uiBack', error: 'uiError', whoosh: 'uiWhoosh', reveal: 'uiReveal' };
const MATCH = ['court', 'goals', 'reactions', 'murmur', 'buzz', 'cheer', 'claps', 'protest', 'hall', 'chants', 'stingers'];

interface Desk { ctx: AudioContext; bank: Bank; mixer: Mixer; player: Player; menu: MenuMusic; }
/** in the town only the ball is heard: no public, no hall */
interface Live { crowd: Crowd | null; court: CourtSounds; hall: HallMusic | null; air: BedLoop | null; }

export function createAudio(): AudioEngine {
  let desk: Desk | null = null, live: Live | null = null, cfg: MatchConfig | null = null, talk: Commentary | null = null;
  let volumes: Settings['volumes'] = { master: 0.8, crowd: 0.8, effects: 0.8, voice: 0.8, music: 0.6 };
  let mode: Settings['commentary'] = 'text', camera: CameraMode = 'tv', wantMusic = false, given = false, paused = false;
  const rng = new Rng(20262027), random = () => rng.next();

  /** a sound that fails must never stop the match */
  const safe = (job: () => void) => { try { job(); } catch (e) { console.warn('audio', e); } };

  function open(): Desk | null {
    if (desk) return desk;
    const Ctx = globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    const ctx = new Ctx({ latencyHint: 'interactive' });
    const Off = globalThis.OfflineAudioContext;
    const bank = new Bank(Off ? new Off(2, 32000, 32000) : ctx);
    const mixer = new Mixer(ctx), player = new Player(ctx, bank, random);
    mixer.setVolumes(volumes);
    desk = { ctx, bank, mixer, player, menu: new MenuMusic(ctx, bank, mixer) };
    void bank.load('ui');
    void bank.load('space').then(() => {
      const s = bank.sound('space', random);
      if (s) safe(() => mixer.setImpulse(s.buffer, s.start, Math.min(s.seconds, 2.2)));
    });
    return desk;
  }

  function enter(): void {
    if (!desk || !cfg || live) return;
    const { ctx, bank, mixer, player } = desk;
    void bank.load(...MATCH);
    if (cfg.mode === 'town') { live = { crowd: null, court: new CourtSounds(ctx, mixer, player, rng), hall: null, air: null }; return; }
    live = { crowd: new Crowd(ctx, bank, mixer, player, rng, cfg), court: new CourtSounds(ctx, mixer, player, rng), hall: new HallMusic(ctx, bank, mixer, player, rng, cfg), air: null };
  }

  return {
    async unlock() {
      const d = open();
      if (!d) return;
      if (d.ctx.state !== 'running') await Promise.race([d.ctx.resume(), new Promise((r) => setTimeout(r, 600))]).catch(() => undefined);
      if (cfg) enter();
      else if (wantMusic) d.menu.set(true);
    },
    applySettings(s) {
      volumes = s.volumes; mode = s.commentary; camera = s.camera;
      desk?.mixer.setVolumes(volumes);
      if (talk) { talk.mode = mode; talk.volume = volumes.voice * volumes.master * 1.4; }
    },
    startMatch(config) {
      this.stopMatch();
      cfg = config; given = false; paused = false;
      talk = config.mode === 'town' ? null : new Commentary(config, (on) => desk?.mixer.duck(on));
      if (talk) { talk.mode = mode; talk.volume = volumes.voice * volumes.master * 1.4; }
      desk?.menu.set(config.mode === 'town');
      desk?.mixer.setPaused(false);
      enter();
    },
    update(frame, dt) {
      talk?.update();
      if (!live || !desk) return;
      safe(() => {
        if (!live || !desk) return;
        if (!given) guessEar(camera, frame, live.court.ear);
        live.crowd?.update(frame, dt);
        live.court.follow(frame);
        live.hall?.update(frame);
        const l = live.crowd && !live.air && desk.bank.loop('hall');
        if (l) { live.air = new BedLoop(desk.ctx, l.buffer, l.start, l.end, l.loud, BED.hall, desk.mixer.beds, random); live.air.set(0, 0.6); }
      });
    },
    onEvents(events: readonly MatchEvent[], frame: FrameState) {
      if (!events.length) return;
      safe(() => talk?.onEvents(events, frame));
      if (!live) return;
      safe(() => { live?.court.onEvents(events, frame); live?.hall?.onEvents(events, frame); for (const e of events) live?.crowd?.onEvent(e, frame); });
    },
    stopMatch() {
      talk?.stop(); talk = null; cfg = null;
      safe(() => { live?.crowd?.stop(); live?.hall?.stop(); live?.air?.stop(); });
      live = null;
      desk?.mixer.setPaused(false);
    },
    ui(sound) { if (desk) safe(() => desk?.player.play(UI[sound], { to: desk.mixer.ui })); },
    music(on) { wantMusic = on; if (!cfg) desk?.menu.set(on); },
    get caption() { return talk?.caption ?? null; },
    setPaused(on) { if (on === paused) return; paused = on; desk?.mixer.setPaused(on); talk?.setPaused(on); },
    setListener(x, z, rightX, rightZ) { if (!live) return; given = true; Object.assign(live.court.ear, { x, z, rx: rightX, rz: rightZ, near: 14 }); },
    replay(on) { desk?.mixer.setReplay(on); if (on && desk) safe(() => desk?.player.play('wipe', { to: desk.mixer.music })); },
  };
}
