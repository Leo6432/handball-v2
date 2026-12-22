/** Calendars: rounds of a round robin, rounds found again in a list of real fixtures, dates of a season. */
import type { Rng } from '../../shared/rng';

/* ---------------- ISO days ---------------- */

const DAY = 86400000;
/** days since 1970; the time zone never matters */
const dayNumber = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY);
const isoDay = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
export const addDays = (iso: string, days: number) => isoDay(dayNumber(iso) + days);
export const daysBetween = (from: string, to: string) => dayNumber(to) - dayNumber(from);
/** 0 = Sunday ... 6 = Saturday */
export const weekday = (iso: string) => (((dayNumber(iso) + 4) % 7) + 7) % 7;

/* ---------------- round robin ---------------- */

export type Pairing = [home: number, away: number];

/**
 * Everybody meets everybody once (circle method). Home and away alternate as much as it is possible: over the whole half season nobody
 * has more than one extra home match, and never more than two in a row. With an odd number of teams one team rests in each round.
 */
export function singleRoundRobin(teams: number): Pairing[][] {
  const n = teams + (teams % 2), fixed = n - 1;
  const rounds: Pairing[][] = [];
  for (let r = 0; r < n - 1; r++) {
    const round: Pairing[] = [r % 2 ? [fixed, r] : [r, fixed]];
    for (let k = 1; k < n / 2; k++) {
      const a = (r + k) % (n - 1), b = (r - k + n - 1) % (n - 1);
      round.push(k % 2 ? [a, b] : [b, a]);
    }
    rounds.push(round.filter(([h, a]) => h < teams && a < teams));
  }
  return rounds;
}

/** longest series of matches at home, or away, of any team */
export function longestSeries(rounds: readonly (readonly Pairing[])[]): number {
  const last = new Map<number, { home: boolean; length: number }>();
  let longest = 0;
  for (const round of rounds) {
    for (const pair of round) {
      pair.forEach((team, i) => {
        const before = last.get(team), home = i === 0;
        const length = before?.home === home ? before.length + 1 : 1;
        last.set(team, { home, length });
        longest = Math.max(longest, length);
      });
    }
  }
  return longest;
}

/**
 * Second half of a season: the same rounds with home and away exchanged. It may begin with the second round (or a later one, the first
 * ones then come at the end), so that nobody plays three matches in a row at home or away around the winter break.
 */
export function returnRounds(first: readonly (readonly Pairing[])[]): Pairing[][] {
  const mirror = first.map((round) => round.map(([h, a]): Pairing => [a, h]));
  let best = mirror, series = longestSeries([...first, ...mirror]);
  for (let k = 1; k < first.length / 2; k++) {
    const turned = [...mirror.slice(k), ...mirror.slice(0, k)], length = longestSeries([...first, ...turned]);
    if (length < series) { best = turned; series = length; }
  }
  return best;
}

export function doubleRoundRobin(teams: number): Pairing[][] {
  const first = singleRoundRobin(teams);
  return [...first, ...returnRounds(first)];
}

/** the same calendar with the teams dealt at random */
export function dealt<T>(teams: readonly T[], rng: Rng): T[] {
  const out = teams.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const k = rng.int(i + 1);
    [out[i], out[k]] = [out[k], out[i]];
  }
  return out;
}

/* ---------------- real fixtures ---------------- */

export interface RealMatch { date: string; home: string; away: string; venue?: string; round?: number; }

/** a postponed match is as far away as a match of the next week: beyond this, more days change nothing */
const FAR = 5;
const MAX_STEPS = 400000;

/**
 * Rounds of a real calendar, or null when the list is not a complete round robin of these teams (single, or home and away). When the
 * numbers of the rounds are missing they are found again: each round is the set of matches where every team plays once with the closest
 * dates; a postponed match goes back to the round it was taken from.
 */
export function realRounds(teams: readonly string[], list: readonly RealMatch[]): RealMatch[][] | null {
  const known = new Set(teams);
  const unique = new Map<string, RealMatch>();
  for (const m of list) if (known.has(m.home) && known.has(m.away) && m.home !== m.away && /^\d{4}-\d{2}-\d{2}/.test(m.date)) unique.set(`${m.home} ${m.away}`, m);
  const matches = [...unique.values()];
  const n = teams.length;
  if (n < 2 || n % 2) return null;
  const pairs = new Set(matches.map((m) => (m.home < m.away ? `${m.home} ${m.away}` : `${m.away} ${m.home}`)));
  const single = (n * (n - 1)) / 2;
  if (pairs.size !== single || (matches.length !== single && matches.length !== 2 * single)) return null;
  const count = matches.length / (n / 2);
  return numberedRounds(matches, n, count) ?? rebuiltRounds(teams, matches, count);
}

const complete = (round: readonly RealMatch[], n: number) => round.length === n / 2 && new Set(round.flatMap((m) => [m.home, m.away])).size === n;

function numberedRounds(matches: readonly RealMatch[], n: number, count: number): RealMatch[][] | null {
  const byRound = new Map<number, RealMatch[]>();
  for (const m of matches) {
    if (m.round === undefined) return null;
    byRound.set(m.round, [...(byRound.get(m.round) ?? []), m]);
  }
  const rounds = [...byRound.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r);
  return rounds.length === count && rounds.every((r) => complete(r, n)) ? rounds : null;
}

const median = (days: readonly number[]) => days.slice().sort((a, b) => a - b)[days.length >> 1];

function rebuiltRounds(teams: readonly string[], matches: readonly RealMatch[], count: number): RealMatch[][] | null {
  const half = teams.length / 2;
  let left = matches.map((m) => ({ m, day: dayNumber(m.date) })).sort((a, b) => a.day - b.day);
  const rounds: RealMatch[][] = [];
  let steps = 0;
  while (rounds.length < count) {
    // the next round takes place around the next matches of the list
    const day = median(left.slice(0, half).map((x) => x.day));
    const cost = (x: { day: number }) => Math.min(FAR, Math.abs(x.day - day));
    const byTeam = new Map<string, typeof left>(teams.map((t) => [t, []]));
    for (const x of left) { byTeam.get(x.m.home)!.push(x); byTeam.get(x.m.away)!.push(x); }
    for (const options of byTeam.values()) options.sort((a, b) => cost(a) - cost(b) || a.day - b.day);

    let best: typeof left | null = null, bestCost = Infinity;
    const used = new Set<string>(), chosen: typeof left = [];
    // cheapest set of matches where everybody plays once: depth first, cheapest matches first, cut as soon as it costs too much
    const search = (spent: number) => {
      if (spent >= bestCost || ++steps > MAX_STEPS) return;
      const team = teams.find((t) => !used.has(t));
      if (team === undefined) { best = chosen.slice(); bestCost = spent; return; }
      for (const x of byTeam.get(team)!) {
        if (used.has(x.m.home) || used.has(x.m.away)) continue;
        if (spent + cost(x) >= bestCost) break;
        used.add(x.m.home); used.add(x.m.away); chosen.push(x);
        search(spent + cost(x));
        used.delete(x.m.home); used.delete(x.m.away); chosen.pop();
      }
    };
    search(0);
    if (!best || steps > MAX_STEPS) return null;
    const taken = new Set<unknown>(best);
    rounds.push((best as typeof left).map((x) => x.m));
    left = left.filter((x) => !taken.has(x));
  }
  const when = (round: readonly RealMatch[]) => median(round.map((m) => dayNumber(m.date)));
  return rounds.sort((a, b) => when(a) - when(b));
}

/** first and last day of a round; a match played weeks later does not count */
export function roundDates(dates: readonly string[]): { from: string; to: string } {
  const days = dates.map(dayNumber), centre = median(days);
  const near = days.filter((d) => Math.abs(d - centre) <= 4);
  return { from: isoDay(Math.min(...near)), to: isoDay(Math.max(...near)) };
}

/* ---------------- invented dates ---------------- */

/** `day` = the Saturday of the round, or a Wednesday */
export interface MatchDate { day: string; midweek: boolean; }

/**
 * `count` match days between two dates: Saturdays outside the breaks, and Wednesdays spread over the season when there are not enough
 * Saturdays.
 */
export function seasonDates(count: number, first: string, last: string, breaks: readonly (readonly [string, string])[] = []): MatchDate[] {
  const free = (iso: string) => !breaks.some(([a, b]) => iso >= a && iso <= b);
  const saturdays: string[] = [], wednesdays: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) {
    if (!free(d)) continue;
    if (weekday(d) === 6) saturdays.push(d);
    if (weekday(d) === 3) wednesdays.push(d);
  }
  const spread = (list: string[], wanted: number) => Array.from({ length: Math.min(wanted, list.length) }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / Math.min(wanted, list.length))]);
  const chosen = count <= saturdays.length ? spread(saturdays, count) : [...saturdays, ...spread(wednesdays, count - saturdays.length)].sort();
  // a very long season in a very short time goes on after the last day, twice a week
  while (chosen.length < count) chosen.push(addDays(chosen[chosen.length - 1] ?? first, 3));
  return chosen.map((day) => ({ day, midweek: weekday(day) !== 6 }));
}
