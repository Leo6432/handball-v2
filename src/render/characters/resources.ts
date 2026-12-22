/** What all the athletes share: files, small computed textures, clothes meshes, textures of the names. */
import type * as THREE from 'three';
import type { Quality } from '../../shared/contracts';
import { disposeAssets, loadAssets } from './assets';
import type { BoundPart, CharacterAssets } from './assets';
import { Outfit } from './body';
import type { OutfitKind } from './body';
import type { ClothShared } from './clothmat';
import { digits, loadShirtFont, nameField } from './lettering';
import type { NameField } from './lettering';
import type { SkinShared } from './skinmat';
import { clothTile, skinTile } from './tiles';

const GEAR = ['kneeL', 'kneeR', 'sleeveL', 'sleeveR', 'wristL', 'wristR', 'headband'];

export class Resources {
  private readonly outfits = new Map<OutfitKind, Outfit>();
  private readonly names = new Map<string, { field: NameField; users: number }>();
  readonly skin: SkinShared;
  readonly cloth: ClothShared;

  private constructor(readonly assets: CharacterAssets, readonly finest: 0 | 1) {
    this.skin = { assets, tile: skinTile() };
    this.cloth = { assets, tile: clothTile(), digits: digits() };
  }

  /** low quality: maps at half size, no close-up level */
  static async load(quality: Quality, onProgress: (ratio: number) => void): Promise<Resources> {
    const low = quality === 'low';
    const [assets] = await Promise.all([loadAssets(low ? 0.5 : 1, onProgress), loadShirtFont()]);
    return new Resources(assets, low ? 1 : 0);
  }

  outfit(kind: OutfitKind): Outfit {
    let o = this.outfits.get(kind);
    if (!o) {
      const gear = GEAR.map((n) => this.assets.bound[n]).filter((g): g is BoundPart => !!g && (kind === 'S' || g.name === 'headband'));
      this.outfits.set(kind, o = new Outfit(this.assets, kind, this.finest, gear));
    }
    return o;
  }

  takeName(key: string, name: string, monogram: string): void {
    const n = this.names.get(key);
    if (n) n.users++; else this.names.set(key, { field: nameField(name, monogram), users: 1 });
  }
  name(key: string): NameField { return this.names.get(key)!.field; }
  releaseName(key: string): void {
    const n = this.names.get(key);
    if (n && --n.users <= 0) { n.field.texture.dispose(); this.names.delete(key); }
  }

  dispose(): void {
    disposeAssets(this.assets);
    this.skin.tile.dispose(); this.cloth.tile.dispose(); this.cloth.digits.texture.dispose();
    for (const n of this.names.values()) n.field.texture.dispose();
    this.names.clear(); this.outfits.clear();
  }
}

/** three.js deletes the buffers of every attribute of a disposed geometry: the shared ones are taken out first */
export function freeGeometry(g: THREE.BufferGeometry, own: readonly string[]): void {
  for (const n of Object.keys(g.attributes)) if (!own.includes(n)) g.deleteAttribute(n);
  g.index = null;
  g.dispose();
}
