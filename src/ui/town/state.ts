/** What stays on the device between two walks: the player, his shirts, the golden balls of the day, the records. */
import { signal } from '@preact/signals';
import type { Avatar } from '../../town/config';
import { load, save } from '../lib/storage';

export const today = () => Math.floor(Date.now() / 86_400_000);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
export const savedAvatar = () => load<Partial<Avatar> | null>('town', null);
export const keepAvatar = (a: Avatar) => { save('town', a); };
export const owned = signal<string[]>(['club', ...list(load<unknown>('town.outfits', [])).filter((x) => x !== 'club')]);
export const buyOutfit = (id: string) => { owned.value = [...owned.value, id]; save('town.outfits', owned.value); };

export function takenToday(): number[] {
  const s = load<{ day?: number; taken?: number[] } | null>('town.coins', null);
  return s?.day === today() && Array.isArray(s.taken) ? s.taken.filter((n) => Number.isInteger(n)) : [];
}
export const keepTaken = (taken: number[]) => { save('town.coins', { day: today(), taken }); };

export interface Records { race: number | null; targets: number; }
export const records = (): Records => { const r = load<Partial<Records> | null>('town.records', null); return { race: typeof r?.race === 'number' ? r.race : null, targets: typeof r?.targets === 'number' ? r.targets : 0 }; };
export const keepRecords = (r: Records) => { save('town.records', r); };

/** bonus for a challenge won against a player met in the town */
export const STAR_PAY = 300;
