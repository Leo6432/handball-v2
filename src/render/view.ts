/**
 * The 3D view of a match: puts together the hall, the people, the ball, the cameras, the television direction and the post-processing.
 *
 * Order of an image: direction (which instant, which camera) -> poses -> ball -> levels of detail -> hall -> helps on the floor
 * -> picture. During a replay the frames come from the memory of the view while the match waits (`cinematic`).
 */
import * as THREE from 'three';
import type { CharacterSpec, GameView, Quality, ScreenPoint, Session, Settings } from '../shared/contracts';
import { POSITIONS } from '../shared/court';
import { createFrame } from '../shared/frame';
import { clamp, lerp, wrapAngle } from '../shared/math';
import { hash } from '../shared/rng';
import { Phase } from '../shared/types';
import type { FrameState, Kit, MatchConfig, MatchEvent, PlayerData, PlayerInput } from '../shared/types';
import type { AnimatorFactory, Arena, ArenaConfig, CharacterFactory, PostFx } from './types';
import { BallView } from './view/ball';
import { TownCamera } from './town/camera';
import { GameCamera } from './view/cameras';
import { CannonView } from './view/cannon';
import type { LocalPlayer } from './view/cameras';
import { Director } from './view/director';
import { copyPose, createPose } from './view/framing';
import type { CameraPose } from './view/framing';
import { Markers } from './view/markers';
import { Overlay } from './view/overlay';
import { faceId, People } from './view/players';
import { baseRatio, Governor, GpuClock, guessQuality, QUALITY_ORDER, readDevice } from './view/quality';
import { Recorder } from './view/recorder';
import { standInAnimations, standInArena, standInFactory, standInPost } from './view/standins';

const modules = import.meta.glob(['./arena/index.ts', './post/index.ts', './characters/factory.ts', './anim/animator.ts']);
const standing = new Set<string>();
const use = async <T>(path: string, name: string, stand: T): Promise<T> => {
  const off = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('standins') ?? '' : '';
  if (modules[path] && !off.split(',').some((o) => o && path.includes(o))) {
    try { const real = ((await modules[path]()) as Record<string, T>)[name]; if (real) { standing.delete(name); return real; } } catch (e) { console.warn('stand-in for', path, e); }
  }
  standing.add(name);
  return stand;
};

/** exposure of the broadcast cameras, seconds: length of the blur of the ball */
const SHUTTER = 1 / 130;
const PORTRAIT = { width: 384, height: 480 };

/** competition whose colours the hall wears */
function leagueOf(cfg: MatchConfig): string {
  const name = cfg.info?.competition ?? '', [a, b] = [cfg.teams[0].team, cfg.teams[1].team];
  if (/starligue/i.test(name)) return 'starligue';
  if (/bundesliga|hbl/i.test(name)) return 'hbl';
  if (/champions/i.test(name)) return 'ehfcl';
  if (/monde|mondial/i.test(name) || (a.kind === 'nation' && b.kind === 'nation')) return 'wc2027';
  if (a.country !== b.country) return '';
  return a.country === 'FRA' ? 'starligue' : a.country === 'GER' ? 'hbl' : '';
}

function hallOf(cfg: MatchConfig): ArenaConfig {
  const home = cfg.teams[0].team, away = cfg.teams[1].team, league = leagueOf(cfg);
  // a big name fills the hall; the rest changes from one evening to the next
  const evening = (hash(`${home.id}${away.id}${cfg.seed}`) % 1000) / 1000;
  const attendance = cfg.mode === 'match' ? 0.76 + (away.ratings.ovr - 74) * 0.011 + (league === 'ehfcl' || cfg.knockout ? 0.12 : 0) + evening * 0.1 : 0.08;
  return { home, away, homeKit: cfg.teams[0].kit, awayKit: cfg.teams[1].kit, league, capacity: home.arena?.capacity ?? 4500, attendance: clamp(attendance, 0.05, 1), seed: cfg.seed };
}

const NEAR = 0.12, FAR = 160;

class View implements GameView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(26, 16 / 9, NEAR, FAR);
  private readonly gameCamera = new GameCamera();
  /** set during a walk in the town: its own camera, without direction nor replays */
  private walk: TownCamera | null = null;
  private readonly director: Director;
  private readonly recorder = new Recorder(12);
  private readonly markers = new Markers();
  readonly standing = standing;
  private readonly overlay = new Overlay();
  private readonly governor = new Governor();
  private readonly gpu: GpuClock;

  /** what every match uses */
  private assets: Promise<void> | null = null;
  private factory: CharacterFactory | null = null;
  private animators: AnimatorFactory | null = null;
  private post: PostFx | null = null;
  /** what belongs to one match */
  private config: MatchConfig | null = null;
  private session: Pick<Session, 'localControllers' | 'canPause'> | null = null;
  private people: People | null = null;
  private arena: Arena | null = null;
  private ball: BallView | null = null;
  private cannon: CannonView | null = null;
  private lamps: { light: THREE.Light; full: number }[] = [];
  private dimmed = 0;

  private quality: Quality;
  private automatic = true;
  private width = 1;
  private height = 1;
  private ratio = 1;
  private lastImage = 0;
  /** the graphics card took everything back: nothing is drawn until all is built again */
  private lost = false;
  private readonly pose: CameraPose = createPose();
  private readonly scratch: FrameState = createFrame();
  private readonly point = new THREE.Vector3();
  private readonly place: [number, number, number] = [0, 9, 22];

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    this.gpu = new GpuClock(gl);
    this.quality = guessQuality(readDevice(gl));
    this.camera.rotation.order = 'YXZ';
    this.director = new Director(this.recorder, { head: (id, out) => this.people?.head(id, out) ?? false, place: (id) => this.people?.place(id) ?? null });
    this.scene.add(this.markers.group);
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
  }

  /* ---------------- loading ---------------- */

  /** what does not depend on the match: bodies, movements, post-processing. The portraits of the menus need it too */
  private ready(onProgress?: (ratio: number) => void): Promise<void> {
    if (!this.assets) {
      this.assets = (async () => {
        const [makeFactory, loadClips, makePost] = await Promise.all([
          use('./characters/factory.ts', 'createCharacterFactory', standInFactory),
          use('./anim/animator.ts', 'loadAnimations', standInAnimations),
          use('./post/index.ts', 'createPostFx', standInPost),
        ]);
        const factory = this.factory = makeFactory();
        factory.setQuality(this.quality);
        [, this.animators] = await Promise.all([factory.load(onProgress), loadClips()]);
        this.post = makePost(this.renderer);
        this.post.setQuality(this.quality);
      })();
      // a failure of the network must not forbid the next try
      this.assets.catch(() => { this.assets = null; });
    }
    return this.assets;
  }

  async load(cfg: MatchConfig, onProgress: (ratio: number, label: string) => void = () => {}): Promise<void> {
    this.release();
    this.config = cfg;
    onProgress(0.01, cfg.mode === 'town' ? 'Ouverture de la ville' : 'Ouverture de la salle');
    await this.ready((r) => onProgress(0.01 + r * 0.24, 'Arrivée des joueurs'));
    const town = cfg.mode === 'town' ? await import('./town') : null;
    const makeArena = town ? town.createTown : await use<(r: THREE.WebGLRenderer) => Arena>('./arena/index.ts', 'createArena', standInArena);
    const arena = makeArena(this.renderer);
    if (town) { this.walk = new TownCamera(); this.scene.fog = town.haze(); }
    this.camera.near = town ? 0.25 : NEAR; this.camera.far = town ? 460 : FAR;
    arena.setQuality(this.quality);
    await arena.load(hallOf(cfg), (r) => onProgress(0.25 + r * 0.3, town ? 'Construction de la ville' : 'Ouverture de la salle'));
    this.arena = arena;
    this.scene.add(arena.group);
    this.scene.environment = arena.environment;
    this.lamps = []; this.dimmed = 0;
    arena.group.traverse((o) => { const l = o as THREE.Light; if (l.isLight) this.lamps.push({ light: l, full: l.intensity }); });

    const people = this.people = new People(this.factory!, this.animators!);
    people.setQuality(this.quality);
    this.scene.add(people.group);
    await people.build(cfg, { bench: arena.benchSeats, coach: arena.coachSpots }, (r) => onProgress(0.55 + r * 0.33, 'Préparation des joueurs'));
    this.ball = new BallView();
    this.scene.add(this.ball.group);
    this.cannon = new CannonView();
    this.scene.add(this.cannon.group);

    this.gameCamera.noteSticks(null); this.markers.sticks = null;
    this.governor.reset(this.quality);
    this.resize();
    onProgress(0.9, town ? 'Lever de rideau' : 'Allumage des projecteurs');
    await this.warmUp(cfg);
    if (!town) this.director.begin(cfg);
    this.applySession();
    this.gameCamera.reset();
    onProgress(1, 'Coup d’envoi');
  }

  /** compiles the shaders and sends the textures to the graphics card behind the loading screen: no jerk during the first attack */
  private async warmUp(cfg: MatchConfig): Promise<void> {
    await new Promise((done) => setTimeout(done));                     // lets the page draw the last label
    const f = createFrame();
    f.phase = Phase.ThrowOff;
    for (const p of f.players) {
      p.on = true; p.pid = cfg.teams[p.side].lineup[POSITIONS[p.slot % 7]];
      p.x = (p.side ? 1 : -1) * (2 + (p.slot % 7)); p.z = (p.slot % 7) * 1.5 - 5; p.yaw = Math.PI / 2;
    }
    const { people, ball, arena, post, camera } = this;
    if (!people || !ball || !arena || !post) return;
    people.jump();
    people.update(f, [], 1 / 60, false);
    copyPose(this.walk ? this.walk.update(f, 1 / 60, camera.aspect) : this.gameCamera.update(f, 1 / 60, camera.aspect), this.pose);
    this.walk?.reset();
    this.applyPose();
    ball.reset(); ball.update(f, people, 1 / 60, SHUTTER, camera.position);
    people.show(camera, 720, true);
    arena.update(f, [], 1 / 60, camera);
    await this.renderer.compileAsync(this.scene, camera).catch(() => undefined);
    // the first pass of the post-processing compiles its own programs; with and without depth of field
    for (const focus of [6, null]) {
      post.setFocus(focus, 1);
      arena.prepare(this.renderer, this.scene, camera);
      post.render(this.scene, camera, 1 / 60);
    }
    people.jump(); ball.reset();
  }

  /** frees everything that belongs to the match */
  private release(): void {
    this.people?.dispose(); this.people = null;
    this.ball?.dispose(); this.ball = null;
    this.cannon?.dispose(); this.cannon = null;
    if (this.arena) { this.scene.remove(this.arena.group); this.arena.dispose(); this.arena = null; }
    this.scene.environment = null; this.scene.environmentIntensity = 1; this.scene.fog = null; this.walk = null;
    this.lamps = [];
    this.config = null;
    this.recorder.clear();
  }

  /* ---------------- one image ---------------- */

  render(frame: FrameState, events: readonly MatchEvent[], dt: number): void {
    const { people, ball, arena, post, director, camera } = this;
    if (this.lost || !people || !ball || !arena || !post) return;
    this.measure();
    if (this.walk) { this.stroll(this.walk, frame, dt); return; }
    director.aspect = camera.aspect;
    const shown = director.update(frame, events, dt);
    if (shown.jump) this.prime(people, ball, shown.replay);

    people.update(shown.frame, shown.events, shown.dt, shown.replay);
    // the game camera goes on under the live shots, and waits with the match during a replay
    const game = this.gameCamera.update(frame, director.cinematic ? 0 : dt, camera.aspect);
    copyPose(shown.pose ?? game, this.pose);
    this.applyPose();
    ball.update(shown.frame, people, shown.dt, SHUTTER * shown.speed, camera.position, !shown.replay);
    this.cannon?.update(shown.frame, people);
    people.show(camera, this.height * this.ratio, shown.cut);

    const p = ball.position, v = ball.velocity;
    arena.touchNet(p.x, p.y, p.z, v.x, v.y, v.z);
    arena.update(shown.frame, shown.events, shown.dt, camera);
    this.dim(shown.dark);

    const playing = shown.pose === null && !shown.replay && frame.phase !== Phase.Intro;
    this.markers.update(frame, dt, playing);
    this.overlay.point(playing ? this.markers.tracked : [], this.toScreen, dt);
    this.overlay.wipeProgress = director.wipe;
    this.overlay.black = director.fade;

    post.setFocus(this.pose.focus, this.pose.aperture);
    this.renderer.info.reset();
    this.gpu.begin();
    arena.prepare(this.renderer, this.scene, camera);
    post.render(this.scene, camera, dt);
    this.overlay.draw(this.renderer);
    this.gpu.end();
  }

  /** one image of the walk in the town */
  private stroll(walk: TownCamera, frame: FrameState, dt: number): void {
    const { people, ball, arena, post, camera } = this;
    if (!people || !ball || !arena || !post) return;
    people.update(frame, [], dt, false);
    copyPose(walk.update(frame, dt, camera.aspect), this.pose);
    this.applyPose();
    ball.update(frame, people, dt, SHUTTER, camera.position);
    people.show(camera, this.height * this.ratio, false);
    const p = ball.position, v = ball.velocity;
    arena.touchNet(p.x, p.y, p.z, v.x, v.y, v.z);
    arena.update(frame, [], dt, camera);
    post.setFocus(null, 1);
    this.renderer.info.reset();
    this.gpu.begin();
    arena.prepare(this.renderer, this.scene, camera);
    post.render(this.scene, camera, dt);
    this.gpu.end();
  }

  jump(): void { this.walk?.reset(); this.people?.jump(); this.ball?.reset(); }
  dress(pid: string, kit: Kit): void { this.people?.dress(pid, kit); }

  /** the mouse turns the camera of the walk; `step`: wheel */
  orbit(dx: number, dy: number, step = 0): void { this.walk?.orbit(dx / this.height, dy / this.height); if (step) this.walk?.zoom(step); }

  /** the picture jumps to another instant: the bodies take the pose they would have if they had lived the moment before */
  private prime(people: People, ball: BallView, replay: boolean): void {
    ball.reset();
    people.jump();
    if (this.recorder.empty) return;
    const to = this.director.instant, step = 1 / 30;
    for (let t = Math.max(this.recorder.start, to - 0.4); t < to; t += step) people.update(this.recorder.sample(t, this.scratch), [], step, replay);
  }

  /** the lights of the hall for the entrance of the teams: the lamps and the reflections go down together */
  private dim(dark: number): void {
    if (dark === this.dimmed) return;
    this.dimmed = dark;
    const k = lerp(1, 0.16, dark);
    for (const l of this.lamps) l.light.intensity = l.full * k;
    this.scene.environmentIntensity = k;
  }

  private applyPose(): void {
    const p = this.pose, c = this.camera;
    c.position.set(p.x, p.y, p.z);
    c.rotation.set(p.pitch, -p.yaw - Math.PI / 2, p.roll);
    c.fov = p.fov;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    this.place[0] = p.x; this.place[1] = p.y; this.place[2] = p.z;
  }

  /** follows the pace of the images; the special pictures of the direction do not count */
  private measure(): void {
    const now = performance.now(), dt = (now - this.lastImage) / 1000;
    this.lastImage = now;
    if (this.director.replaying) { this.governor.pause(0.5); return; }
    const advice = this.governor.update(dt, this.gpu.seconds);
    if (advice === 'resolution') this.applySize();
    else if (advice === 'lowerQuality' && this.automatic) {
      const i = QUALITY_ORDER.indexOf(this.quality);
      if (i > 0) this.setQuality(QUALITY_ORDER[i - 1]);
    }
  }

  /* ---------------- settings and session ---------------- */

  applySettings(s: Settings): void {
    this.gameCamera.configure(s.camera, s.cameraZoom, s.reducedMotion);
    this.director.replaysAllowed = s.replays;
    this.director.calm = s.reducedMotion;
    const automatic = s.quality === 'auto';
    // in automatic mode the measured level stays: the guess is only the start
    if (automatic && !this.automatic) this.setQuality(guessQuality(readDevice(this.renderer.getContext() as WebGL2RenderingContext)));
    else if (!automatic && s.quality !== this.quality) this.setQuality(s.quality as Quality);
    this.automatic = automatic;
  }

  private setQuality(q: Quality): void {
    this.quality = q;
    this.factory?.setQuality(q); this.post?.setQuality(q); this.arena?.setQuality(q); this.people?.setQuality(q);
    this.governor.reset(q);
    this.applySize();
  }

  setSession(s: Pick<Session, 'localControllers' | 'canPause'>): void {
    this.session = s;
    this.applySession();
  }

  /** without a session every controller is played here, and the direction finds out by itself that a match does not wait */
  private applySession(): void {
    const s = this.session;
    this.director.canPause = s?.canPause ?? true;
    const locals: LocalPlayer[] = [];
    this.config?.controllers.forEach((c, i) => { if (!s || s.localControllers.includes(c.id)) locals.push({ controller: i, manualKeeper: !!c.manualKeeper }); });
    this.gameCamera.setLocals(locals);
    this.markers.setLocals(locals);
  }

  noteInputs(inputs: readonly PlayerInput[]): void {
    const sticks = inputs.map((i) => (Math.hypot(i.mx, i.mz) > 0.15 ? { x: i.mx, z: i.mz } : null));
    this.gameCamera.noteSticks(sticks);
    this.markers.sticks = sticks;
  }

  /* ---------------- questions of the other modules ---------------- */

  get screenUp(): readonly [number, number] { return this.walk?.up ?? this.gameCamera.axes.up; }
  get screenRight(): readonly [number, number] { return this.walk?.right ?? this.gameCamera.axes.right; }
  get eye(): readonly [number, number, number] { return this.place; }
  /** also true while the graphics card is being filled again: nobody can play without a picture */
  get cinematic(): boolean { return (!this.walk && this.director.cinematic) || this.lost; }
  skipCinematic(): void { this.director.skip(); }

  private readonly toScreen = (x: number, y: number, z: number): { x: number; y: number; visible: boolean; behind: boolean } => {
    const v = this.point.set(x, y, z).applyMatrix4(this.camera.matrixWorldInverse);
    const behind = v.z > -this.camera.near;
    v.applyMatrix4(this.camera.projectionMatrix);
    return { x: (v.x * 0.5 + 0.5) * this.width, y: (0.5 - v.y * 0.5) * this.height, behind, visible: !behind && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1 };
  };

  project(x: number, y: number, z: number, out: ScreenPoint = { x: 0, y: 0, visible: false }): ScreenPoint {
    const p = this.toScreen(x, y, z);
    out.x = p.x; out.y = p.y; out.visible = p.visible;
    return out;
  }

  /* ---------------- portraits ---------------- */

  private readonly portraits = new Map<string, Promise<string>>();
  private portraitQueue: Promise<unknown> = Promise.resolve();

  portrait(p: PlayerData, kit: Kit, num: number, keeper: boolean): Promise<string> {
    const key = JSON.stringify([faceId(p), p.look ?? null, p.height, p.weight, kit, num, keeper]);
    let url = this.portraits.get(key);
    if (!url) {
      const spec: CharacterSpec = { data: p, id: faceId(p), look: p.look ?? null, kit, num, role: keeper ? 'keeper' : 'player' };
      // one after the other, with a breath in between: a page of 16 players does not freeze the menu
      url = this.portraitQueue.then(async () => {
        await this.ready();
        await new Promise((done) => setTimeout(done));
        return this.factory!.portrait(this.renderer, spec, PORTRAIT.width, PORTRAIT.height);
      });
      this.portraitQueue = url.catch(() => undefined);
      this.portraits.set(key, url);
      url.catch(() => this.portraits.delete(key));
    }
    return url;
  }

  /* ---------------- size, loss of the graphics card, end ---------------- */

  resize(): void {
    this.width = Math.max(1, this.canvas.clientWidth || this.canvas.width);
    this.height = Math.max(1, this.canvas.clientHeight || this.canvas.height);
    this.governor.pause(0.6);
    this.applySize();
  }

  private applySize(): void {
    this.ratio = baseRatio(this.quality, this.width, this.height, window.devicePixelRatio || 1) * this.governor.scale;
    this.post?.setSize(this.width, this.height, this.ratio);
    this.overlay.resize(this.width, this.height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
  }

  private readonly onLost = (e: Event): void => { e.preventDefault(); this.lost = true; this.director.skip(); };

  /** textures and buffers of the graphics card are gone: everything is built again, the match waits (see `cinematic`) */
  private readonly onRestored = (): void => {
    this.gpu.forget();
    const cfg = this.config;
    this.release();
    this.post?.dispose(); this.post = null;
    this.factory?.dispose(); this.factory = null;
    this.assets = null;
    const done = () => { this.lost = false; };
    if (cfg) this.load(cfg).then(done, (e) => { console.error(e); done(); }); else done();
  };

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.release();
    this.markers.dispose(); this.overlay.dispose(); this.post?.dispose(); this.factory?.dispose();
    this.post = null; this.factory = null; this.assets = null;
    this.portraits.clear();
    this.renderer.dispose();
  }
}

export function createGameView(canvas: HTMLCanvasElement): GameView { return new View(canvas); }
