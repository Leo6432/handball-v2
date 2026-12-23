/**
 * Interfaces between the big modules of the application (see docs/ARCHITECTURE.md).
 * Each module exports ONE factory that returns one of these interfaces.
 */
import type {
  Database, FrameState, Kit, Look, MatchConfig, MatchEvent, MatchResult, MatchStats, PlayerData, PlayerInput, Pos, Side, Tactics,
} from './types';

/* ---------------- settings (saved in localStorage by src/ui/settings.ts) ---------------- */

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type CameraMode = 'tv' | 'tvClose' | 'behind' | 'player';

export interface Settings {
  quality: 'auto' | Quality;
  camera: CameraMode;
  /** 0.7 .. 1.4 */
  cameraZoom: number;
  volumes: { master: number; crowd: number; effects: number; voice: number; music: number };
  /** voice: speech synthesis of the device; text: captions only */
  commentary: 'voice' | 'text' | 'off';
  replays: boolean;
  radar: boolean;
  hints: boolean;
  names: boolean;
  vibration: boolean;
  reducedMotion: boolean;
}

/* ---------------- session: where the frames come from ---------------- */

export interface Session {
  readonly kind: 'local' | 'host' | 'client';
  readonly config: MatchConfig;
  /** ids of the controllers played on this device; same order as `inputs` in update() */
  readonly localControllers: readonly number[];
  /** advances by dt seconds of real time (dt is clamped by the caller to 0.1) */
  update(dt: number, inputs: readonly PlayerInput[]): void;
  /** interpolated frame of the current instant (object reused) */
  readonly frame: FrameState;
  /** events that became visible since the last call */
  drainEvents(): MatchEvent[];
  readonly stats: MatchStats;
  readonly result: MatchResult | null;
  /** true when the whole game may be frozen (menus, replays): false online */
  readonly canPause: boolean;
  paused: boolean;
  skipIntro(): void;
  setTactics(side: Side, tactics: Partial<Tactics>): void;
  requestTimeout(side: Side): void;
  substitute(side: Side, outPid: string, inPid: string): void;
  /** hidden toy cannon: takes it out if needed and throws; `index` = place in localControllers */
  fireCannon?(index: number): boolean;
  /** hidden: the referee is paid; the event 'bribe' tells that he accepted. `index` = place in localControllers */
  payReferee?(index: number): boolean;
  /** online only: state of the connection, for the HUD */
  readonly net?: NetInfo;
  dispose(): void;
}

/** Connection during an online match. The same object is updated in place. */
export interface NetInfo {
  /** round trip in ms: guest = to the host, host = his slowest guest; 0 = not measured yet */
  ping: number;
  quality: 'good' | 'fair' | 'poor' | 'lost';
  /** short French sentence to show above the picture (somebody is still loading, connection lost, host gone...), '' = nothing */
  notice: string;
  /** people of the match, same order as config.controllers; here = false: the computer plays for him */
  people: { name: string; side: Side; here: boolean; ping: number }[];
  /** the match was stopped before its end (the host left): `result` holds the score and the statistics so far */
  cut: boolean;
}

/* ---------------- 3D view ---------------- */

export interface ScreenPoint { x: number; y: number; visible: boolean; }

export interface GameView {
  readonly canvas: HTMLCanvasElement;
  /** loads or builds everything needed for a match (arena, court, kits, 3D players) */
  load(cfg: MatchConfig, onProgress?: (ratio: number, label: string) => void): Promise<void>;
  /** draws one image */
  render(frame: FrameState, events: readonly MatchEvent[], dt: number): void;
  applySettings(s: Settings): void;
  /** unit vectors of the floor (x, z) that point to the top and to the right of the screen, for the sticks */
  readonly screenUp: readonly [number, number];
  readonly screenRight: readonly [number, number];
  /** world point to CSS pixels of the canvas */
  project(x: number, y: number, z: number, out?: ScreenPoint): ScreenPoint;
  /** true while a replay or a cinematic is on screen: the loop freezes the session if it can */
  readonly cinematic: boolean;
  skipCinematic(): void;
  /** optional, before load(): humans of this device, and whether the match can wait for a replay. Without it every controller is taken as local */
  setSession?(session: Pick<Session, 'localControllers' | 'canPause'>): void;
  /** optional, once per image after InputManager.poll: the inputs of this device, for steady stick directions and the mark of the receiver */
  noteInputs?(inputs: readonly PlayerInput[]): void;
  /** optional: place of the camera in the hall, for AudioEngine.setListener */
  readonly eye?: readonly [number, number, number];
  /** optional, walk in the town: the player is suddenly somewhere else */
  jump?(): void;
  /** optional, walk in the town: other shirt for a player who is there */
  dress?(pid: string, kit: Kit): void;
  /** optional, walk in the town: turns the camera (pixels of the mouse) and moves it closer or away (`step`) */
  orbit?(dx: number, dy: number, step?: number): void;
  /** half body portrait of a player with a shirt, as an image URL (cached) */
  portrait(p: PlayerData, kit: Kit, num: number, keeper: boolean): Promise<string>;
  resize(): void;
  dispose(): void;
}

/* ---------------- audio ---------------- */

export type UiSound = 'move' | 'ok' | 'back' | 'error' | 'whoosh' | 'reveal';

export interface AudioEngine {
  /** must be called from a click or a key press */
  unlock(): Promise<void>;
  applySettings(s: Settings): void;
  /** hall ambience for a match; commentary uses the names of the config */
  startMatch(cfg: MatchConfig): void;
  update(frame: FrameState, dt: number): void;
  onEvents(events: readonly MatchEvent[], frame: FrameState): void;
  stopMatch(): void;
  ui(sound: UiSound): void;
  music(on: boolean): void;
  /** last sentence of the commentator, for the captions; `until` in the time base of performance.now() (ms); null when there is nothing to show */
  readonly caption: { text: string; until: number } | null;
  /** lowers everything (pause) */
  setPaused(paused: boolean): void;
  /** optional: place of the camera and floor vector to the right of the screen (GameView.screenRight), for the stereo image; guessed from Settings.camera when never called */
  setListener?(x: number, z: number, rightX: number, rightZ: number): void;
  /** optional: a replay or a cinematic starts / ends (short wipe sound, sounds of the court lowered meanwhile) */
  replay?(on: boolean): void;
}

/* ---------------- inputs ---------------- */

export type DeviceId = 'keyboard1' | 'keyboard2' | 'touch' | `pad${number}`;

export interface DeviceInfo { id: DeviceId; label: string; connected: boolean; }

export interface InputManager {
  readonly devices: readonly DeviceInfo[];
  /** calls back when a device appears, disappears or is used for the first time */
  onDevices(cb: (list: readonly DeviceInfo[]) => void): () => void;
  /** device of each local controller, same order as Session.localControllers */
  assign(devices: readonly DeviceId[]): void;
  /** one input per assigned device; the view gives the screen axes, the frame gives the direction of attack for aiming */
  poll(view: Pick<GameView, 'screenUp' | 'screenRight'>, frame: FrameState, controllers: readonly number[]): PlayerInput[];
  /** navigation in menus with a pad or the keyboard */
  onMenu(cb: (cmd: 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'pause' | 'tabLeft' | 'tabRight', device: DeviceId) => void): () => void;
  /** touch controls are drawn by the input module inside this element during a match */
  attachTouch(host: HTMLElement): void;
  setInMatch(on: boolean): void;
  rumble(device: DeviceId, strength: number, ms: number): void;
  /** text of the control for the hints, e.g. 'K' or 'A / ✕' */
  label(device: DeviceId, action: 'pass' | 'shoot' | 'feint' | 'sprint' | 'special' | 'jump' | 'tactic' | 'timeout' | 'move' | 'pause' | 'aim' | 'ok' | 'back'): string;
  /** optional: device that drives the local player `index` at this moment (a person alone may change device during the match; onDevices calls back) */
  current?(index: number): DeviceId;
  /** optional: false = the buttons of the mouse do nothing in the game (they turn the camera in the town) */
  mouseButtons?(on: boolean): void;
  /** optional: what the last poll() gave for the local player `index`, read only (hints of the HUD) */
  last?(index: number): Readonly<PlayerInput>;
}

/* ---------------- characters ---------------- */

export interface CharacterSpec {
  data: Pick<PlayerData, 'label' | 'height' | 'weight' | 'born' | 'hand'>;
  /** stable id: seeds the face, the hair and the small variations */
  id: string;
  look: Look | null;
  kit: Kit;
  num: number;
  role: 'player' | 'keeper' | 'referee' | 'coach';
  captain?: boolean;
  /** abbreviation of the team (2 to 4 letters) for the small round badge on the chest; no badge when missing */
  monogram?: string;
}


/* ---------------- HUD: everything drawn above the 3D picture during a match ---------------- */

export interface HudContext {
  host: HTMLElement;
  session: Session;
  view: GameView;
  audio: AudioEngine;
  input: InputManager;
  settings: Settings;
  /** device of each local controller */
  devices: readonly DeviceId[];
  /** the player leaves the match (after a confirmation drawn by the HUD) or closes the final screen */
  onQuit(): void;
  onSettings(s: Settings): void;
}

export interface Hud {
  /** called every image; the HUD itself decides how often it redraws the slow parts */
  update(frame: FrameState, events: readonly MatchEvent[], dt: number): void;
  /** a panel that stops the game is open (pause, tactics, substitutions) */
  readonly blocking: boolean;
  dispose(): void;
}

export type CreateHud = (ctx: HudContext) => Hud;

/* ---------------- online play ---------------- */

/** small description from which every device builds the same MatchConfig with its own database */
export interface OnlineSetup {
  seed: number;
  teams: [OnlineTeam, OnlineTeam];
  halfSeconds: number;
  difficulty: MatchConfig['difficulty'];
  knockout: boolean;
}
export interface OnlineTeam {
  id: string;
  kit: 'home' | 'away';
  lineup?: Record<Pos, string>;
  squad?: string[];
  tactics?: Partial<Tactics>;
}

export interface LobbyMember {
  id: string; name: string;
  /** null = watches the match */
  side: Side | null;
  ready: boolean; host: boolean; ping: number;
  /** the connection is lost for the moment, or the page is hidden */
  away?: boolean;
}

export interface LobbyState {
  code: string;
  you: string;
  phase: 'connecting' | 'lobby' | 'match' | 'closed';
  members: LobbyMember[];
  setup: OnlineSetup;
  /** message in French when something went wrong */
  error?: string;
  /** seconds left before the match begins, only during the countdown */
  countdown?: number;
  /** how this device is connected */
  kind?: TransportKind;
}

export interface Lobby {
  readonly state: LobbyState;
  onChange(cb: (s: LobbyState) => void): () => void;
  setSide(side: Side | null): void;
  setReady(ready: boolean): void;
  /** host: everything; guest: only the team of his side */
  setSetup(patch: Partial<OnlineSetup>): void;
  /** host only, when everybody is ready */
  start(): void;
  /** the match begins: a host session for the host, a client session for the others */
  onStart(cb: (session: Session) => void): () => void;
  /** guest, while state.phase is 'match' and his own session was closed: goes back into the running match (calls onStart again) */
  resume?(): void;
  /** host only: removes somebody from the room */
  kick?(id: string): void;
  leave(): void;
}

export type TransportKind = 'room' | 'peer' | 'local';

export interface NetService {
  /** transports that work in this page: 'room' (Claude artifact), 'peer' (WebRTC through a public broker), 'local' (other tab of this browser) */
  available(): Promise<TransportKind[]>;
  host(name: string, setup: OnlineSetup, kind?: TransportKind): Promise<Lobby>;
  join(code: string, name: string, kind?: TransportKind): Promise<Lobby>;
}

/* ---------------- services given to the menus ---------------- */

export interface PlayRequest {
  config: MatchConfig;
  /** device of each local controller of the config, same order */
  devices: DeviceId[];
  /** online match: the session is already created by the lobby */
  session?: Session;
  /** the menus draw the loading screen (above everything): progress 0..1 with a French label */
  onProgress?(ratio: number, label: string): void;
  /** the first images are drawn: the loading screen may disappear */
  onReady?(): void;
}

/** why the walk in the town stops; `team`: opponent, `star`: the player who was challenged */
export type TownExit =
  | { do: 'home' } | { do: 'lockers' } | { do: 'screen'; name: 'online' | 'competitions' | 'match' }
  | { do: 'match' | 'seven'; team?: string; star?: string } | { do: 'train'; kind: 'shoot' | 'keeper' };
export interface TownRequest {
  config: MatchConfig;
  device: DeviceId;
  /** day of the golden balls, and those already taken */
  day: number;
  taken: readonly number[];
  db: Database;
  onProgress?(ratio: number, label: string): void;
  onReady?(): void;
}

export interface AppServices {
  db: Database;
  audio: AudioEngine;
  input: InputManager;
  net: NetService;
  settings: { get(): Settings; set(patch: Partial<Settings>): void; subscribe(cb: (s: Settings) => void): () => void };
  /** face and shirt of a player, as an image URL */
  portrait(pid: string, kit?: Kit): Promise<string>;
  /** loads and plays a match above the menus; null when it was left before the end */
  play(req: PlayRequest): Promise<MatchResult | null>;
  /** walk in the town above the menus; null when it could not start */
  town(req: TownRequest): Promise<TownExit | null>;
}
