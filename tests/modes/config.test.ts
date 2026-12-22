import { describe, expect, it } from 'vitest';
import {
  DIFFICULTIES, HALF_CHOICES, defaultOnlineSetup, localControllers, matchConfig, newSeed, onlineConfig, returnMatch, shootoutConfig, sparringPartner, trainingConfig,
} from '../../src/modes/config';
import { kitsClash } from '../../src/modes/kits';
import type { Controller } from '../../src/shared/types';
import { sampleDatabase } from '../fixtures/sample';
import { fullDatabase } from './helpers';

const db = fullDatabase();
const NBSP = '\u00a0';

describe('people on this device', () => {
  it('become controllers in the same order', () => {
    const list = localControllers([{ side: 0, name: '  Léa ' }, { side: 1, assist: 0, locked: 'PV' }, { side: 0, manualKeeper: true }]);
    expect(list.map((c) => c.id)).toEqual([0, 1, 2]);
    expect(list.map((c) => c.name)).toEqual(['Léa', 'Joueur 2', 'Joueur 3']);
    expect(list[1]).toMatchObject({ side: 1, assist: 0, locked: 'PV', manualKeeper: false });
    expect(list[2]).toMatchObject({ side: 0, assist: 1, locked: null, manualKeeper: true });
  });
});

describe('quick match', () => {
  it('has sensible values when nothing is chosen', () => {
    const c = matchConfig(db, { teams: [{ id: 'psg' }, { id: 'nantes' }] });
    expect(c).toMatchObject({ mode: 'match', halfSeconds: 300, difficulty: 1, knockout: false, strictHandling: false });
    expect(c.controllers).toHaveLength(1);
    expect(c.teams.map((t) => t.team.id)).toEqual(['psg', 'nantes']);
    expect(kitsClash(c.teams[0].kit, c.teams[1].kit)).toBe(false);
    expect(Number.isInteger(c.seed) && c.seed >= 0).toBe(true);
  });

  it('is the same match when it is built twice', () => {
    const choice = { teams: [{ id: 'psg', tactics: { tempo: 0.8 } }, { id: 'nantes', kit: 'home' as const }] as const, seed: 42, players: [{ side: 1 as const }], halfSeconds: 600, difficulty: 3 as const, knockout: true };
    expect(JSON.stringify(matchConfig(db, choice))).toBe(JSON.stringify(matchConfig(fullDatabase(), choice)));
  });

  it('corrects impossible values', () => {
    const c = matchConfig(db, { teams: [{ id: 'psg' }, { id: 'nantes' }], halfSeconds: 5, difficulty: 9 as never, players: [] });
    expect(c.halfSeconds).toBe(60);
    expect(c.difficulty).toBe(4);
    expect(c.controllers).toEqual([]);
  });

  it('offers levels and lengths with correct French texts', () => {
    expect(DIFFICULTIES.map((d) => d.value)).toEqual([0, 1, 2, 3, 4]);
    expect(HALF_CHOICES.every((h) => h.label.includes(NBSP) || h.label.includes('×'))).toBe(true);
  });

  it('changes sides for the return match, people keep their team', () => {
    const c = matchConfig(db, { teams: [{ id: 'psg' }, { id: 'nantes' }], players: [{ side: 0, name: 'Léa' }, { side: 1, name: 'Tom' }], seed: 1 });
    const r = returnMatch(c, 2);
    expect(r.teams.map((t) => t.team.id)).toEqual(['nantes', 'psg']);
    expect(r.controllers.map((x) => [x.name, x.side])).toEqual([['Léa', 1], ['Tom', 0]]);
    expect(r.seed).toBe(2);
    expect(c.controllers[0].side).toBe(0);
  });
});

describe('other modes', () => {
  it('shoot-out: always a winner', () => {
    expect(shootoutConfig(db, { teams: [{ id: 'fra' }, { id: 'den' }] })).toMatchObject({ mode: 'shootout', knockout: true });
  });

  it('training: your team first, a partner of about the same level', () => {
    const shoot = trainingConfig(db, { kind: 'shoot', team: { id: 'nantes' }, player: { name: 'Léa', assist: 2 } });
    expect(shoot).toMatchObject({ mode: 'trainingShoot', knockout: false });
    expect(shoot.teams[0].team.id).toBe('nantes');
    expect(shoot.controllers).toEqual([expect.objectContaining({ side: 0, name: 'Léa', assist: 2, manualKeeper: false })]);
    const goal = trainingConfig(db, { kind: 'keeper', team: { id: 'nantes' }, opponent: { id: 'kiel' } });
    expect(goal.mode).toBe('trainingKeeper');
    expect(goal.teams[1].team.id).toBe('kiel');
    expect(goal.controllers[0].manualKeeper).toBe(true);
  });

  it('finds a partner for every team', () => {
    for (const t of db.teams) {
      const partner = db.teams.find((x) => x.id === sparringPartner(db, t.id))!;
      expect(partner.id).not.toBe(t.id);
      expect(partner.kind).toBe(t.kind);
    }
    expect(() => sparringPartner({ ...db, teams: [db.teams[0]] }, db.teams[0].id)).toThrow();
  });
});

describe('online match', () => {
  const people: Controller[] = [{ id: 0, side: 0, name: 'Léa', assist: 1 }, { id: 1, side: 1, name: 'Tom', assist: 1 }];

  it('is exactly the same on two devices', () => {
    const setup = { ...defaultOnlineSetup(db, 'psg', 99), halfSeconds: 480 };
    // the setup travels as text between the devices, each one has its own copy of the database
    const received = JSON.parse(JSON.stringify(setup)) as typeof setup;
    const a = onlineConfig(db, setup, people), b = onlineConfig(fullDatabase(), received, JSON.parse(JSON.stringify(people)) as Controller[]);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a).toMatchObject({ seed: 99, halfSeconds: 480, knockout: true, mode: 'match' });
    expect(a.controllers).not.toBe(people);
  });

  it('accepts chosen line-ups and repairs impossible ones in the same way everywhere', () => {
    const setup = defaultOnlineSetup(db, 'psg', 5);
    setup.teams[0] = { id: 'psg', kit: 'away', lineup: { GK: 'psg-7', LW: 'psg-8', LB: 'x', CB: 'psg-10', RB: 'psg-4', RW: 'psg-5', PV: 'psg-6' }, squad: ['psg-7'], tactics: { defence: '4-2' } };
    const a = onlineConfig(db, setup, people), b = onlineConfig(fullDatabase(), setup, people);
    expect(a.teams[0].lineup).toEqual(b.teams[0].lineup);
    expect(a.teams[0].lineup).toMatchObject({ GK: 'psg-7', LW: 'psg-8', CB: 'psg-10' });
    expect(a.teams[0].tactics.defence).toBe('4-2');
  });

  it('proposes two different teams, whatever the database', () => {
    for (const base of [db, sampleDatabase()]) {
      const s = defaultOnlineSetup(base, 'unknown', newSeed());
      expect(s.teams[0].id).not.toBe(s.teams[1].id);
    }
  });
});
