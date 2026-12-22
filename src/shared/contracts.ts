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
  dispose(): void;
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
  /** last sentence of the commentator, for the captions */
  readonly caption: { text: string; until: number } | null;
  /** lowers everything (pause) */
  setPaused(paused: boolean): void;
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
  label(device: DeviceId, action: 'pass' | 'shoot' | 'feint' | 'sprint' | 'special' | 'jump' | 'tactic' | 'timeout' | 'move' | 'pause'): string;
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

export interface LobbyMember { id: string; name: string; side: Side | null; ready: boolean; host: boolean; ping: number; }

export interface LobbyState {
  code: string;
  you: string;
  phase: 'connecting' | 'lobby' | 'match' | 'closed';
  members: LobbyMember[];
  setup: OnlineSetup;
  /** message in French when something went wrong */
  error?: string;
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
}
