/**
 * Match sheets packed as text: 14 characters per player instead of 200, so a whole season with the complete statistics of every match
 * stays far below 300 KB. One character = one number from 0 to 61, in a fixed order.
 */
import { clamp } from '../../shared/math';
import type { PlayerStats, Side } from '../../shared/types';

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const VALUE: Record<string, number> = {};
for (let i = 0; i < DIGITS.length; i++) VALUE[DIGITS[i]] = i;
const digit = (v: number) => DIGITS[clamp(Math.round(v), 0, 61)];

const SIZE = 14;

/** `time` is kept to the nearest two minutes and `note` to the nearest 0.2, everything else is exact */
export function packSheet(roster: readonly string[], stats: Record<string, PlayerStats>, side: Side): string {
  let out = '';
  roster.forEach((pid, i) => {
    const s = stats[pid];
    // only the players who took part; one character can name 62 of them
    if (!s || s.side !== side || i >= DIGITS.length || (s.time < 1 && !s.shots && !s.faced)) return;
    out += digit(i) + digit(Math.max(s.time > 0 ? 1 : 0, s.time / 120)) + digit(s.goals) + digit(s.shots) + digit(s.sevenGoals) + digit(s.sevenShots)
      + digit(s.assists) + digit(s.steals) + digit(s.blocks) + digit(s.turnovers) + digit(s.saves) + digit(s.faced - s.saves)
      + digit(clamp(s.yellow, 0, 1) + 2 * clamp(s.twoMin, 0, 3) + 8 * clamp(s.red, 0, 1)) + digit(s.note * 5);
  });
  return out;
}

export function unpackSheet(roster: readonly string[], sheet: string, side: Side): PlayerStats[] {
  const out: PlayerStats[] = [];
  for (let at = 0; at + SIZE <= sheet.length; at += SIZE) {
    const v = (k: number) => VALUE[sheet[at + k]] ?? 0;
    const pid = roster[v(0)];
    if (!pid) continue;
    const cards = v(12), saves = v(10);
    out.push({
      pid, side, time: v(1) * 120, goals: v(2), shots: v(3), sevenGoals: v(4), sevenShots: v(5), assists: v(6), steals: v(7), blocks: v(8),
      turnovers: v(9), saves, faced: saves + v(11), yellow: cards & 1, twoMin: (cards >> 1) & 3, red: cards >> 3, note: v(13) / 5,
    });
  }
  return out;
}
