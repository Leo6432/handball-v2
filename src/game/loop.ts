/** Runs one match on the screen: inputs -> session -> 3D view, sound, HUD, until its end or until the player leaves. */
import type {
  AudioEngine, CreateHud, GameView, Hud, InputManager, PlayRequest, Session, Settings,
} from '../shared/contracts';
import { Phase } from '../shared/types';
import type { MatchEvent, MatchResult } from '../shared/types';

export interface Stage {
  /** element that covers the menus during a match; contains the canvas and the HUD */
  root: HTMLElement;
  hudHost: HTMLElement;
  view: GameView;
  audio: AudioEngine;
  input: InputManager;
  createHud: CreateHud;
  settings: { get(): Settings; set(patch: Partial<Settings>): void; subscribe(cb: (s: Settings) => void): () => void };
}

/** longest real time given to the session for one image: after a pause of the browser the match resumes calmly */
const MAX_DT = 0.1;
/** speed of the match while a shot is aimed, and for how long at most, s */
const AIM_PACE = 0.4, AIM_TIME = 1.6;
/** `?vitesse=8` in the address: the match runs faster, for the tests of a whole match */
const FASTER = Math.max(1, Math.min(40, Math.round(Number(new URLSearchParams(location.search).get('vitesse')) || 1)));

export async function runMatch(stage: Stage, req: PlayRequest, session: Session): Promise<MatchResult | null> {
  const { view, audio, input, settings } = stage;
  view.applySettings(settings.get());
  audio.applySettings(settings.get());
  await view.load(req.config, (ratio, label) => req.onProgress?.(ratio, label));
  input.assign(req.devices);

  return new Promise((resolve) => {
    let running = true;
    let raf = 0;
    let last = performance.now();
    let images = 0;
    let quit = false;

    stage.root.classList.add('playing');
    document.documentElement.classList.add('in-match');
    view.resize();
    input.attachTouch(stage.hudHost);
    input.setInMatch(true);
    audio.startMatch(req.config);

    const hud: Hud = stage.createHud({
      host: stage.hudHost, session, view, audio, input, settings: settings.get(), devices: req.devices,
      onQuit: () => { quit = true; },
      onSettings: (s) => settings.set(s),
    });

    const stopSettings = settings.subscribe((s) => { view.applySettings(s); audio.applySettings(s); });
    const onResize = () => view.resize();
    window.addEventListener('resize', onResize);
    let hidden = false;
    const onVisibility = () => {
      hidden = document.hidden;
      last = performance.now();
      if (session.canPause) audio.setPaused(hidden || hud.blocking);
    };
    document.addEventListener('visibilitychange', onVisibility);

    const finish = () => {
      if (!running) return;
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      stopSettings();
      const result = session.result;
      hud.dispose();
      input.setInMatch(false);
      audio.stopMatch();
      session.dispose();
      stage.root.classList.remove('playing');
      document.documentElement.classList.remove('in-match');
      resolve(result);
    };

    // alone on this device, the time slows down while a shot is aimed
    let pace = 1, aimed = 0;
    const slowed = (dt: number): number => {
      const { frame, localControllers: mine } = session, me = mine[0];
      const aiming = session.canPause && mine.length === 1 && frame.phase === Phase.Play && frame.aim[me] !== null && !frame.cannons.some((c) => c.slot === frame.controlled[me]);
      aimed = aiming ? aimed + dt : 0;
      const to = aiming && aimed < AIM_TIME ? AIM_PACE : 1;
      pace += (to - pace) * Math.min(1, dt * 14);
      return dt * pace;
    };
    let wasBlocked = false;
    const pending: MatchEvent[] = [];
    const image = (now: number) => {
      if (!running) return;
      raf = requestAnimationFrame(image);
      const dt = Math.min(MAX_DT, Math.max(0, (now - last) / 1000));
      last = now;
      try {
        const blocked = session.canPause && hud.blocking;
        if (blocked !== wasBlocked) { audio.setPaused(blocked); wasBlocked = blocked; }
        session.paused = session.canPause && (blocked || hidden || view.cinematic);
        const inputs = input.poll(view, session.frame, session.localControllers);
        pending.length = 0;
        const slow = slowed(dt);
        for (let i = session.canPause ? FASTER : 1; i > 0; i--) {
          session.update(slow, inputs);
          for (const e of session.drainEvents()) pending.push(e);
        }
        const viewDt = blocked ? 0 : slow;
        view.render(session.frame, pending, viewDt);
        if (!blocked) {
          audio.onEvents(pending, session.frame);
          audio.update(session.frame, dt);
        }
        hud.update(session.frame, pending, dt);
        if (++images === 3) req.onReady?.();
      } catch (e) {
        // one broken image must not end the match; a repeated failure does
        console.error(e);
        if (++errors > 30) quit = true;
      }
      if (quit) finish();
    };
    let errors = 0;
    raf = requestAnimationFrame(image);
  });
}

/** true while the match clock can still change: used to warn before leaving the page */
export const isPlaying = (s: Session | null) => !!s && s.frame.phase !== Phase.FullTime && !s.result;
