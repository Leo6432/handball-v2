import { describe, expect, it } from 'vitest';
import { createCompetition, nextEdition, nextMatch, simulateAll, simulateDay } from '../../src/modes/competition';
import type { Competition } from '../../src/modes/competition';
import { packText, unpackText } from '../../src/modes/pack';
import { SAVE_SLOTS, exportText, importText, openSaves } from '../../src/modes/save';
import { Rng, hash } from '../../src/shared/rng';
import { fullDatabase } from './helpers';

const db = fullDatabase();
const start = createCompetition(db, { league: 'starligue', users: [{ name: 'Léa « la foudre » 🤾', team: 'psg' }], seed: 3 });
const half = simulateAll(db, start, 12);
const end = simulateAll(db, start);

/** localStorage of a browser, with a limited place */
function fakeStorage(limit = Infinity) {
  const texts = new Map<string, string>();
  return {
    texts,
    getItem: (k: string) => texts.get(k) ?? null,
    setItem(k: string, v: string) {
      const others = [...texts].reduce((sum, [key, text]) => sum + (key === k ? 0 : text.length), 0);
      if (others + v.length > limit) throw new DOMException('full', 'QuotaExceededError');
      texts.set(k, v);
    },
    removeItem: (k: string) => { texts.delete(k); },
  };
}
const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
const competition = (r: ReturnType<typeof importText>): Competition => { if (!r.ok) throw new Error(r.error); return r.competition; };

describe('packed text', { timeout: 60_000 }, () => {
  it('comes back exactly, whatever the characters', () => {
    const rng = new Rng(2);
    const random = Array.from({ length: 5000 }, () => String.fromCharCode(rng.int(0xd7ff))).join('');
    for (const text of ['', 'a', 'Équipe « Sept Mètres » 🤾', '\u0000\uffff'.repeat(60), 'x'.repeat(70000), random, JSON.stringify(half)]) {
      const { data, length } = packText(text);
      expect(data).toMatch(/^[\w-]*$/);
      expect(unpackText(data, length)).toBe(text);
    }
  });

  it('is much shorter', () => {
    expect(packText(JSON.stringify(start)).data.length).toBeLessThan(10_000);
    expect(packText(JSON.stringify(end)).data.length).toBeLessThan(65_000);
    expect(packText(JSON.stringify(end)).data.length).toBeLessThan(0.45 * JSON.stringify(end).length);
  });
});

describe('export and import', { timeout: 60_000 }, () => {
  it('gives back the same competition, that goes on in the same way', () => {
    for (const c of [start, half, end, nextEdition(db, end)]) expect(competition(importText(exportText(c), db))).toEqual(JSON.parse(JSON.stringify(c)));
    const back = competition(importText(exportText(half), db));
    expect(simulateAll(db, back)).toEqual(simulateAll(db, half));
    expect(nextMatch(back)).toEqual(nextMatch(half));
  });

  it('accepts line breaks, spaces and words around the code', () => {
    const code = exportText(half), lines = code.replace(/(.{60})/g, '$1\r\n  ');
    expect(competition(importText(`Voici ma partie :\n${lines}\nBon match !`, db))).toEqual(JSON.parse(JSON.stringify(half)));
  });

  it('explains in French why a text cannot be used', () => {
    const code = exportText(half);
    const error = (text: string) => { const r = importText(text, db); return r.ok ? '' : r.error; };
    expect(error('bonjour')).toMatch(/n’est pas une sauvegarde/);
    expect(error('')).toMatch(/n’est pas une sauvegarde/);
    expect(error(code.slice(0, -50))).toMatch(/incomplet ou abîmé/);
    expect(error(code.slice(0, 20))).toMatch(/incomplet ou abîmé/);
    expect(error(code.slice(0, 3000) + (code[3000] === 'A' ? 'B' : 'A') + code.slice(3001))).toMatch(/incomplet ou abîmé/);
    expect(error(code.replace('SEPTM1', 'SEPTM2'))).toMatch(/version plus récente/);
    expect(error('SEPTM1.zzzzzzz.1.AAAA')).toMatch(/incomplet ou abîmé/);
    const other = { ...db, teams: db.teams.filter((t) => t.id !== 'nimes') };
    const r = importText(code, other);
    expect(r.ok ? '' : r.error).toMatch(/ne sont plus dans le jeu/);
  });

  it('refuses a competition made by hand that would break the game', () => {
    const text = JSON.stringify(simulateDay(db, start));
    const forge = (change: (c: Record<string, any>) => void) => {
      const c = JSON.parse(text) as Record<string, any>;
      change(c);
      const json = JSON.stringify(c), { data, length } = packText(json);
      return importText(`SEPTM1.${length.toString(36)}.${hash(json).toString(36)}.${data}`, db).ok;
    };
    expect(forge(() => undefined)).toBe(true);
    const wrong: ((c: Record<string, any>) => void)[] = [
      (c) => { delete c.rosters; }, (c) => { c.format = 'poker'; }, (c) => { c.day = 99; }, (c) => { c.day = -1; }, (c) => { c.users[0].team = 'kiel'; }, (c) => { c.users = null; },
      (c) => { c.fixtures[3].id = 7; }, (c) => { c.fixtures[3].home = 'kiel'; }, (c) => { c.fixtures[3].of = 'Z'; }, (c) => { c.fixtures[3].day = 400; }, (c) => { c.fixtures[3].date = 'hier'; },
      (c) => { c.fixtures[3].result.score = [30]; }, (c) => { c.fixtures[3].result.score = [30, -4]; }, (c) => { c.fixtures[3].result.sheet = 'x'; }, (c) => { c.stages[0].groups[0].teams = [4]; },
      (c) => { c.stages[1].ties[0].slots = ['L1']; }, (c) => { c.stages = {}; }, (c) => { c.days = []; }, (c) => { c.lineups = [1]; }, (c) => { c.history = [{}]; }, (c) => { c.options.difficulty = 9; },
      (c) => { c.fixtures.pop(); c.fixtures.unshift(c.fixtures.pop()); }, (c) => { c.v = 0; }, (c) => { c.rosters.psg = [1, 2]; }, (c) => { c.league = 'nowhere'; },
    ];
    wrong.forEach((change, i) => { expect([i, forge(change)]).toEqual([i, false]); });
  });
});

describe('slots', { timeout: 60_000 }, () => {
  it('keep several competitions, listed without reading them', () => {
    const storage = fakeStorage(), saves = openSaves(storage);
    expect(saves.persistent).toBe(true);
    expect(saves.list()).toEqual([]);
    expect(saves.free()).toBe(1);
    expect(saves.write(1, half, 1000)).toBeNull();
    expect(saves.write(3, end, 2000)).toBeNull();
    expect(saves.free()).toBe(2);
    expect(saves.list()).toEqual([
      { slot: 1, savedAt: 1000, league: 'starligue', format: 'starligue', name: 'Daikin StarLigue', season: '2026-27', edition: 1, users: half.users, day: 12, days: 34, progress: 'Journée 13' },
      expect.objectContaining({ slot: 3, savedAt: 2000, day: 34, progress: 'Terminée' }),
    ]);
    // another visit
    const later = openSaves(storage);
    expect(competition(later.read(1, db))).toEqual(JSON.parse(JSON.stringify(half)));
    later.remove(1);
    expect(later.list().map((s) => s.slot)).toEqual([3]);
    expect(later.read(1, db)).toEqual({ ok: false, error: 'Cet emplacement est vide.' });
    expect(later.write(0, half)).toMatch(/emplacements/);
  });

  it('are all used one day', () => {
    const saves = openSaves(fakeStorage());
    for (let i = 1; i <= SAVE_SLOTS; i++) { expect(saves.free()).toBe(i); saves.write(i, start); }
    expect(saves.free()).toBeNull();
    expect(saves.list().length).toBe(SAVE_SLOTS);
  });

  it('a full device keeps the previous save and says it', () => {
    const storage = fakeStorage(30_000), saves = openSaves(storage);
    expect(saves.write(1, start, 1)).toBeNull();
    expect(saves.write(1, end, 2)).toMatch(/^La sauvegarde n’a pas pu être enregistrée/);
    expect(competition(saves.read(1, db)).day).toBe(0);
  });

  it('a device without storage plays in memory', () => {
    const saves = openSaves(null);
    expect(saves.persistent).toBe(false);
    expect(saves.write(2, half)).toBeNull();
    expect(competition(saves.read(2, db)).day).toBe(12);
  });

  it('never throw, even when the storage does', () => {
    const saves = openSaves(broken);
    expect(saves.list()).toEqual([]);
    expect(saves.write(1, half)).toMatch(/appareil/);
    expect(saves.read(1, db).ok).toBe(false);
    expect(() => saves.remove(1)).not.toThrow();
    const storage = fakeStorage();
    storage.texts.set('sept-metres.save.1', 'not a save');
    storage.texts.set('sept-metres.save.2', '{"slot":2}\nSEPTM1.zz');
    const strange = openSaves(storage);
    expect(strange.list()).toEqual([]);
    expect(strange.free()).toBe(1);
    expect(strange.read(1, db).ok).toBe(false);
    expect(strange.read(2, db).ok).toBe(false);
  });

  it('a competition saved after every day goes on after every visit', () => {
    const saves = openSaves(fakeStorage());
    let c = createCompetition(db, { league: 'wc2027', users: [], seed: 4 });
    const direct = simulateAll(db, c);
    while (c.day < c.days.length) {
      c = simulateDay(db, c);
      expect(saves.write(1, c)).toBeNull();
      c = competition(saves.read(1, db));
    }
    expect(c).toEqual(JSON.parse(JSON.stringify(direct)));
  });
});
