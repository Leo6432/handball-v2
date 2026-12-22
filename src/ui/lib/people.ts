/** Several people on one device: who plays where, with what. Pure functions. */
import type { DeviceId } from '../../shared/contracts';
import type { Side } from '../../shared/types';

/** somebody on this device, for « À plusieurs » */
export interface Person { name: string; side: Side; device: DeviceId | null; }

export const MOST_PEOPLE = 4;
export const PERSON_NAME = 12;

/** colour of the mark under the player of each person, the same as in the match (src/render/view/markers.ts) */
export const PERSON_COLOURS = ['#ff6a4d', '#36c5ff', '#ffc933', '#b78bff'] as const;

/** order in which the devices are given: the pads first, the screen of a phone, then the two halves of the keyboard */
const rank = (d: DeviceId, first?: DeviceId) => (d === first ? -1 : d.startsWith('pad') ? Number(d.slice(3)) : d === 'touch' ? 10 : d === 'keyboard1' ? 11 : 12);

/** everybody gets a device of his own: the choices stay while they are possible, the free devices go to the others */
export function giveDevices(people: readonly Person[], devices: readonly DeviceId[], first?: DeviceId): Person[] {
  const taken = new Set<DeviceId>();
  const kept = people.map((p) => {
    const ok = p.device !== null && devices.includes(p.device) && !taken.has(p.device);
    if (ok) taken.add(p.device!);
    return ok ? p : { ...p, device: null };
  });
  const free = devices.filter((d) => !taken.has(d)).sort((a, b) => rank(a, first) - rank(b, first));
  return kept.map((p) => (p.device === null && free.length ? { ...p, device: free.shift()! } : p));
}

/** a device already used changes hands: the two people exchange theirs */
export function chooseDevice(people: readonly Person[], who: number, device: DeviceId): Person[] {
  const mine = people[who].device;
  return people.map((p, i) => (i === who ? { ...p, device } : p.device === device ? { ...p, device: mine } : p));
}

/** the third and the fourth person go to the team that has fewer people */
export function addPerson(people: readonly Person[]): Person[] {
  if (people.length >= MOST_PEOPLE) return [...people];
  const home = people.filter((p) => p.side === 0).length;
  let n = people.length + 1;
  while (people.some((p) => p.name === `Joueur ${n}`)) n++;
  return [...people, { name: `Joueur ${n}`, side: home > people.length - home ? 1 : 0, device: null }];
}

/** two people against each other, with the names of the last time */
export function firstPeople(raw: unknown): Person[] {
  const saved = (Array.isArray(raw) ? raw : []).slice(0, MOST_PEOPLE).filter((p): p is Person => !!p && typeof p === 'object' && typeof (p as Person).name === 'string');
  let people: Person[] = saved.map((p) => ({ name: p.name.slice(0, PERSON_NAME), side: p.side === 1 ? 1 : 0, device: null }));
  while (people.length < 2) people = addPerson(people);
  return people;
}
