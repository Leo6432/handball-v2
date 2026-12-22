import { describe, expect, it } from 'vitest';
import {
  addDays, daysBetween, dealt, doubleRoundRobin, longestSeries, realRounds, returnRounds, roundDates, seasonDates, singleRoundRobin, weekday,
} from '../../src/modes/competition/calendar';
import type { Pairing, RealMatch } from '../../src/modes/competition/calendar';
import { officialMatches } from '../../src/modes/competition/calendars';
import { Rng } from '../../src/shared/rng';
import { EHFCL, HBL, STARLIGUE } from './helpers';

const pair = ([a, b]: Pairing) => (a < b ? `${a}-${b}` : `${b}-${a}`);

describe('days', () => {
  it('never depend on the time zone', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-27', 2)).toBe('2027-03-29');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(daysBetween('2026-09-04', '2027-06-05')).toBe(274);
    expect(weekday('2026-12-22')).toBe(2);
    expect(weekday('2027-06-05')).toBe(6);
  });
});

describe('round robin', () => {
  const sizes = Array.from({ length: 23 }, (_, i) => i + 2);

  it('single: everybody meets everybody once, one match per round and team', () => {
    for (const n of sizes) {
      const rounds = singleRoundRobin(n), all = rounds.flat();
      expect(rounds.length).toBe(n % 2 ? n : n - 1);
      expect(all.length).toBe((n * (n - 1)) / 2);
      expect(new Set(all.map(pair)).size).toBe(all.length);
      for (const round of rounds) expect(new Set(round.flat()).size).toBe(round.length * 2);
    }
  });

  it('home and away: each pair twice, once in each hall', () => {
    for (const n of sizes) {
      const rounds = doubleRoundRobin(n), all = rounds.flat();
      expect(all.length).toBe(n * (n - 1));
      expect(new Set(all.map(([h, a]) => `${h}>${a}`)).size).toBe(all.length);
      for (const round of rounds) expect(new Set(round.flat()).size).toBe(round.length * 2);
      for (let t = 0; t < n; t++) {
        expect(all.filter(([h]) => h === t).length).toBe(n - 1);
        expect(all.filter(([, a]) => a === t).length).toBe(n - 1);
      }
      // the same opponent does not come back at once
      if (n > 4) for (let r = 1; r < rounds.length; r++) expect(rounds[r].some((m) => rounds[r - 1].some((o) => pair(o) === pair(m)))).toBe(false);
    }
  });

  it('home and away matches alternate: two in a row at most, balanced at half season', () => {
    for (const n of sizes) {
      const rounds = doubleRoundRobin(n), first = rounds.slice(0, rounds.length / 2).flat();
      expect(longestSeries(rounds)).toBeLessThanOrEqual(2);
      for (let t = 0; t < n; t++) {
        const home = first.filter(([h]) => h === t).length, away = first.filter(([, a]) => a === t).length;
        expect(Math.abs(home - away)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('is dealt at random, always the same way for a seed', () => {
    expect(dealt(STARLIGUE, new Rng(3))).toEqual(dealt(STARLIGUE, new Rng(3)));
    expect(dealt(STARLIGUE, new Rng(3))).not.toEqual(dealt(STARLIGUE, new Rng(4)));
    expect(dealt(STARLIGUE, new Rng(3)).sort()).toEqual(STARLIGUE.slice().sort());
  });
});

describe('official calendars', () => {
  const rounds = { starligue: realRounds(STARLIGUE, officialMatches('starligue', STARLIGUE))!, hbl: realRounds(HBL, officialMatches('hbl', HBL))! };
  const ehf = Object.values(EHFCL).flat();

  it('are complete round robins', () => {
    expect(rounds.starligue.length).toBe(15);
    expect(rounds.starligue.flat().length).toBe(120);
    expect(rounds.hbl.length).toBe(34);
    expect(rounds.hbl.flat().length).toBe(306);
    for (const group of Object.values(EHFCL)) expect(realRounds(group, officialMatches('ehfcl', ehf))!.length).toBe(6);
  });

  it('are only used with the clubs of the real season', () => {
    expect(officialMatches('starligue', STARLIGUE.slice(1))).toEqual([]);
    expect(officialMatches('wc2027', STARLIGUE)).toEqual([]);
  });

  it('are found again without the numbers of the rounds, postponed matches included', () => {
    for (const [league, teams] of [['starligue', STARLIGUE], ['hbl', HBL]] as const) {
      const list = officialMatches(league, teams).map(({ round: _, ...m }): RealMatch => m);
      const found = realRounds(teams, dealt(list, new Rng(5)))!;
      const key = (r: RealMatch[]) => r.map((m) => `${m.home}>${m.away}`).sort().join();
      expect(found.map(key).sort()).toEqual(rounds[league].map(key).sort());
    }
    // a match of the third round played three months later goes back to its round
    const late = officialMatches('hbl', HBL).map(({ round, ...m }, i) => (round === 3 && i % 9 === 0 ? { ...m, date: '2026-12-15' } : m));
    const found = realRounds(HBL, late)!;
    expect(found.length).toBe(34);
    for (const round of found) expect(new Set(round.flatMap((m) => [m.home, m.away])).size).toBe(18);
  });

  it('refuses incomplete or strange lists', () => {
    const list = officialMatches('hbl', HBL);
    expect(realRounds(HBL, list.slice(1))).toBeNull();
    expect(realRounds(HBL, [])).toBeNull();
    expect(realRounds(HBL.slice(1), list)).toBeNull();
    expect(realRounds(HBL, list.map((m) => ({ ...m, date: 'soon' })))).toBeNull();
    expect(realRounds(HBL, [...list, ...list, { date: '2026-10-10', home: 'kiel', away: 'nobody' }])?.length).toBe(34);
  });

  it('can be completed by the return matches', () => {
    const at = (id: string) => STARLIGUE.indexOf(id);
    const first = rounds.starligue.map((r) => r.map((m): Pairing => [at(m.home), at(m.away)])), all = [...first, ...returnRounds(first)];
    expect(all.length).toBe(30);
    expect(new Set(all.flat().map(([h, a]) => `${h}>${a}`)).size).toBe(240);
    expect(longestSeries(all)).toBeLessThanOrEqual(3);
  });
});

describe('dates', () => {
  it('spread the rounds over the season, outside the breaks', () => {
    const breaks = [['2026-12-28', '2027-02-04']] as const;
    for (const count of [6, 22, 30, 34, 38]) {
      const dates = seasonDates(count, '2026-09-04', '2027-05-19', breaks);
      expect(dates.length).toBe(count);
      expect(dates.every((d, i) => i === 0 || d.day > dates[i - 1].day)).toBe(true);
      expect(dates.some((d) => d.day >= breaks[0][0] && d.day <= breaks[0][1])).toBe(false);
      expect(dates.every((d) => weekday(d.day) === (d.midweek ? 3 : 6))).toBe(true);
    }
  });

  it('never run out of days', () => {
    const dates = seasonDates(60, '2026-09-04', '2026-10-04');
    expect(dates.length).toBe(60);
    expect(new Set(dates.map((d) => d.day)).size).toBe(60);
  });

  it('a postponed match does not stretch its round', () => {
    expect(roundDates(['2026-10-01', '2026-10-02', '2026-10-03', '2026-12-15'])).toEqual({ from: '2026-10-01', to: '2026-10-03' });
  });
});
