/** Runs the walk in the town on the screen, until the player goes in somewhere or leaves. */
import type { GameView, InputManager, TownExit, TownRequest } from '../shared/contracts';
import type { FrameState, MatchEvent } from '../shared/types';
import type { Stage } from '../game/loop';
import { COURT_AT } from './plan';
import type { TownSession } from './session';

export interface TownHud { update(frame: FrameState, dt: number): void; readonly blocking: boolean; dispose(): void; }
export interface TownHudContext { host: HTMLElement; session: TownSession; view: GameView; stage: Stage; request: TownRequest; leave(exit: TownExit): void; }

/** the aim of the matches works with the goals of the hall: the court of the town is moved there for it */
function aimView(view: GameView): Parameters<InputManager['poll']>[0] {
  return { get screenUp() { return view.screenUp; }, get screenRight() { return view.screenRight; }, project: (x: number, y: number, z: number) => view.project(x + COURT_AT.x, y, z + COURT_AT.z) } as Parameters<InputManager['poll']>[0];
}

export async function runTown(stage: Stage, req: TownRequest, session: TownSession, createHud: (ctx: TownHudContext) => TownHud): Promise<TownExit> {
  const { view, audio, input, settings } = stage;
  view.applySettings(settings.get());
  audio.applySettings(settings.get());
  await view.load(req.config, (ratio, label) => req.onProgress?.(ratio, label));
  input.assign([req.device]);
  return new Promise((resolve) => {
    let raf = 0, last = performance.now(), images = 0, errors = 0, exit: TownExit | null = null, wasBlocked = false;
    stage.root.classList.add('playing');
    document.documentElement.classList.add('in-match');
    view.resize();
    input.attachTouch(stage.hudHost);
    input.setInMatch(true);
    audio.startMatch(req.config);
    const hud = createHud({ host: stage.hudHost, session, view, stage, request: req, leave: (e) => { exit ??= e; } });
    const stopSettings = settings.subscribe((s) => { view.applySettings(s); audio.applySettings(s); });
    const onResize = () => view.resize();
    const onVisibility = () => { last = performance.now(); audio.setPaused(document.hidden || hud.blocking); };
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);

    /* the mouse turns the camera; on the court its left button throws */
    let drag: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => { if (e.pointerType === 'mouse' && !hud.blocking && !(e.target as HTMLElement).closest('button') && (e.button !== 0 || session.goal === 0)) drag = { x: e.clientX, y: e.clientY }; };
    const move = (e: PointerEvent) => { if (!drag || !e.buttons) { drag = null; return; } view.orbit?.(e.clientX - drag.x, e.clientY - drag.y); drag = { x: e.clientX, y: e.clientY }; };
    const up = () => { drag = null; };
    const wheel = (e: WheelEvent) => { if (!hud.blocking) view.orbit?.(0, 0, Math.sign(e.deltaY)); };
    stage.root.addEventListener('pointerdown', down); window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); stage.root.addEventListener('wheel', wheel, { passive: true });

    const finish = (e: TownExit) => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize); document.removeEventListener('visibilitychange', onVisibility);
      stage.root.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); stage.root.removeEventListener('wheel', wheel);
      stopSettings();
      hud.dispose();
      input.mouseButtons?.(true);
      input.setInMatch(false);
      audio.stopMatch();
      session.dispose();
      stage.root.classList.remove('playing');
      document.documentElement.classList.remove('in-match');
      resolve(e);
    };
    const axes = aimView(view), events: MatchEvent[] = [];
    const image = (now: number) => {
      raf = requestAnimationFrame(image);
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      try {
        const blocked = hud.blocking;
        if (blocked !== wasBlocked) { audio.setPaused(blocked); wasBlocked = blocked; }
        session.paused = blocked || document.hidden || view.cinematic;
        input.mouseButtons?.(session.goal !== 0);
        session.update(dt, input.poll(axes, session.frame, session.localControllers));
        events.length = 0; events.push(...session.drainEvents());
        if (session.jumped) { session.jumped = false; view.jump?.(); }
        view.render(session.frame, events, blocked ? 0 : dt);
        if (view.eye) audio.setListener?.(view.eye[0], view.eye[2], view.screenRight[0], view.screenRight[1]);
        if (!blocked) { audio.onEvents(events, session.frame); audio.update(session.frame, dt); }
        hud.update(session.frame, dt);
        if (++images === 3) req.onReady?.();
      } catch (e) {
        console.error(e);
        if (++errors > 30) exit ??= { do: 'home' };
      }
      if (exit) finish(exit);
    };
    raf = requestAnimationFrame(image);
  });
}
