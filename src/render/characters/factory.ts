/** Athletes of the game: see docs/CHARACTERS.md. */
import type * as THREE from 'three';
import type { CharacterSpec, Quality } from '../../shared/contracts';
import type { Character, CharacterFactory } from '../types';
import { Athlete } from './character';
import { drawPortrait } from './portrait';
import { Resources } from './resources';

class Factory implements CharacterFactory {
  private quality: Quality = 'high';
  private resources: Resources | null = null;
  private loading: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  load(onProgress: (ratio: number) => void = () => {}): Promise<void> {
    this.loading ??= Resources.load(this.quality, onProgress).then((r) => { this.resources = r; });
    this.loading.catch(() => { this.loading = null; });
    return this.loading;
  }

  create(spec: CharacterSpec): Character {
    if (!this.resources) throw new Error('characters: load() first');
    return new Athlete(this.resources, spec);
  }

  /** one after the other: the portraits share one small scene */
  portrait(renderer: THREE.WebGLRenderer, spec: CharacterSpec, width: number, height: number): Promise<string> {
    const job = this.queue.then(async () => { await this.load(); return drawPortrait(this.resources!, renderer, spec, width, height); });
    this.queue = job.catch(() => undefined);
    return job;
  }

  /** chooses the size of the maps: used by the next load(). Athletes already built keep theirs, the view builds them again for a new match */
  setQuality(q: Quality): void { this.quality = q; }

  dispose(): void {
    this.resources?.dispose();
    this.resources = null;
    this.loading = null;
  }
}

export function createCharacterFactory(): CharacterFactory { return new Factory(); }
