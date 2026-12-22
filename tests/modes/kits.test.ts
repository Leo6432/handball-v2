import { describe, expect, it } from 'vitest';
import type { Kit, KitPattern, TeamData } from '../../src/shared/types';
import { KIT_CLASH, chooseKits, colourDistance, inkOn, kitDistance, kitsClash, shirtDistance } from '../../src/modes/kits';
import type { KitWish } from '../../src/modes/kits';
import { fullDatabase } from './helpers';

const kit = (shirt: string, shorts = shirt, shirt2 = shirt, pattern: KitPattern = 'plain'): Kit => ({
  shirt, shirt2, accent: '#ffffff', shorts, socks: shirt, number: inkOn(shirt), pattern,
});
const [model] = fullDatabase().teams;
const club = (id: string, home: Kit, away: Kit, gk = kit('#8bd13f'), gkAway = kit('#f2c21a')): TeamData => ({ ...model, id, kits: { home, away, gk, gkAway } });

const NAVY = '#0b1f4b', WHITE = '#f5f7fa', RED = '#c8102e', GREEN = '#0f7a4a', BLACK = '#16181d', YELLOW = '#ffd800', ORANGE = '#f28c1c', SKY = '#75b5e8';
const EVERY = [NAVY, WHITE, RED, GREEN, BLACK, YELLOW, ORANGE, SKY, '#7d0a1d', '#1b6fd8', '#8bd13f', '#463271', '#7a3fd1', '#8b949e', '#ff4d9d', '#20c9c0', '#0b3d91', '#ffffff', '#000000'];

describe('distance of two colours', () => {
  it('follows the eye', () => {
    expect(colourDistance(NAVY, NAVY)).toBe(0);
    expect(colourDistance(NAVY, BLACK)).toBeLessThan(0.08);
    expect(colourDistance(NAVY, RED)).toBeGreaterThan(0.2);
    expect(colourDistance('#fff', '#ffffff')).toBe(0);
    expect(colourDistance(WHITE, '#000')).toBeGreaterThan(0.5);
    expect(colourDistance(RED, GREEN)).toBe(colourDistance(GREEN, RED));
  });

  it('survives an unreadable colour', () => {
    expect(Number.isFinite(colourDistance('bleu', '#12'))).toBe(true);
  });

  it('counts the second colour of a large pattern', () => {
    const striped = kit(RED, RED, WHITE, 'stripes');
    expect(shirtDistance(kit(RED), striped)).toBeGreaterThan(0.1);
    expect(shirtDistance(kit(RED), kit(RED, RED, WHITE, 'plain'))).toBe(0);
  });
});

describe('kits of a match', () => {
  it('uses the home kit at home and the away kit on the road', () => {
    const a = club('a', kit(NAVY), kit(WHITE)), b = club('b', kit(RED), kit(WHITE));
    expect(chooseKits(a, b).names).toEqual(['home', 'away']);
  });

  it('changes the visitors first when the shirts look the same', () => {
    const a = club('a', kit(WHITE), kit(NAVY)), b = club('b', kit(RED), kit(WHITE));
    const kits = chooseKits(a, b);
    expect(kits.names).toEqual(['home', 'home']);
    expect(kits.field[1].shirt).toBe(RED);
  });

  it('changes the home team when it is the only way', () => {
    const a = club('a', kit(NAVY), kit(WHITE)), b = club('b', kit(BLACK), kit('#101a3a'));
    const kits = chooseKits(a, b);
    expect(kits.names[0]).toBe('away');
    expect(kitsClash(...kits.field)).toBe(false);
  });

  it('gives a spare kit to the visitors when everything clashes', () => {
    const a = club('a', kit(NAVY), kit(NAVY)), b = club('b', kit(BLACK), kit(NAVY));
    const kits = chooseKits(a, b);
    expect(kits.names).toEqual(['home', null]);
    expect(kitDistance(...kits.field)).toBeGreaterThan(0.2);
  });

  it('keeps the kits asked for, unless nobody could tell the teams apart', () => {
    const a = club('a', kit(NAVY), kit(WHITE)), b = club('b', kit(RED), kit(WHITE));
    expect(chooseKits(a, b, ['away', 'home']).names).toEqual(['away', 'home']);
    expect(chooseKits(a, b, ['away', 'away']).names).not.toEqual(['away', 'away']);
    expect(kitsClash(...chooseKits(a, b, ['away', 'away']).field)).toBe(false);
  });

  it('never mixes up two teams or a goalkeeper, whatever the colours', () => {
    const wishes: KitWish[] = ['auto', 'home', 'away'];
    let worst = 1, worstKeeper = 1;
    for (const h of EVERY) for (const h2 of [WHITE, NAVY, h]) for (const a of EVERY) for (const a2 of [WHITE, BLACK, a]) {
      const wish = wishes[(h.length + EVERY.indexOf(a) + EVERY.indexOf(h)) % 3];
      const k = chooseKits(club('h', kit(h), kit(h2), kit(a), kit(h)), club('a', kit(a), kit(a2), kit(h), kit(a2)), [wish, 'auto']);
      worst = Math.min(worst, kitDistance(...k.field), shirtDistance(...k.field));
      for (const [g, others] of [[k.keeper[0], [...k.field, k.keeper[1]]], [k.keeper[1], k.field]] as const) {
        for (const o of others) worstKeeper = Math.min(worstKeeper, shirtDistance(g, o));
      }
    }
    expect(worst).toBeGreaterThanOrEqual(KIT_CLASH);
    expect(worstKeeper).toBeGreaterThanOrEqual(0.18);
  });

  it('writes numbers that can be read', () => {
    for (const c of EVERY) expect(colourDistance(inkOn(c), c)).toBeGreaterThan(0.2);
  });
});
