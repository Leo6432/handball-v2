/**
 * Settings of the game, saved on the device. Defaults depend on the device: a phone gets a closer camera, no radar and vibrations.
 */
import type { AppServices, CameraMode, Quality, Settings } from '../shared/contracts';
import { load, save } from './lib/storage';

const isPhone = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const wantsStillness = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function defaultSettings(phone = isPhone(), still = wantsStillness()): Settings {
  return {
    quality: 'auto',
    camera: phone ? 'tvClose' : 'tv',
    cameraZoom: 1,
    volumes: { master: 0.8, crowd: 0.8, effects: 0.9, voice: 0.9, music: 0.5 },
    commentary: 'voice',
    replays: true,
    radar: !phone,
    hints: true,
    names: true,
    vibration: true,
    reducedMotion: still,
  };
}

const QUALITIES: readonly (Settings['quality'])[] = ['auto', 'low', 'medium', 'high', 'ultra'] satisfies ('auto' | Quality)[];
const CAMERAS: readonly CameraMode[] = ['tv', 'tvClose', 'behind', 'player'];
const COMMENTARY: readonly Settings['commentary'][] = ['voice', 'text', 'off'];

const oneOf = <T>(list: readonly T[], v: unknown, fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
const number = (v: unknown, min: number, max: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback);
const flag = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

/** any saved object, even damaged or from an older version, becomes valid settings */
export function cleanSettings(raw: unknown, base = defaultSettings()): Settings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Settings>;
  const v = (s.volumes && typeof s.volumes === 'object' ? s.volumes : {}) as Partial<Settings['volumes']>;
  return {
    quality: oneOf(QUALITIES, s.quality, base.quality),
    camera: oneOf(CAMERAS, s.camera, base.camera),
    cameraZoom: number(s.cameraZoom, 0.7, 1.4, base.cameraZoom),
    volumes: {
      master: number(v.master, 0, 1, base.volumes.master), crowd: number(v.crowd, 0, 1, base.volumes.crowd), effects: number(v.effects, 0, 1, base.volumes.effects),
      voice: number(v.voice, 0, 1, base.volumes.voice), music: number(v.music, 0, 1, base.volumes.music),
    },
    commentary: oneOf(COMMENTARY, s.commentary, base.commentary),
    replays: flag(s.replays, base.replays),
    radar: flag(s.radar, base.radar),
    hints: flag(s.hints, base.hints),
    names: flag(s.names, base.names),
    vibration: flag(s.vibration, base.vibration),
    reducedMotion: flag(s.reducedMotion, base.reducedMotion),
  };
}

export type SettingsStore = AppServices['settings'] & { reset(): void };

export function createSettings(): SettingsStore {
  let current = cleanSettings(load<unknown>('settings', null));
  const listeners = new Set<(s: Settings) => void>();
  const publish = () => {
    if (typeof document !== 'undefined') document.documentElement.dataset.motion = current.reducedMotion ? 'reduced' : 'full';
    for (const cb of [...listeners]) cb(current);
  };
  publish();
  return {
    get: () => current,
    set(patch) {
      current = cleanSettings({ ...current, ...patch, volumes: { ...current.volumes, ...patch.volumes } });
      save('settings', current);
      publish();
    },
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    reset() {
      current = defaultSettings();
      save('settings', null);
      publish();
    },
  };
}

/** the settings of this page */
export const settings = createSettings();
