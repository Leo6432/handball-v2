/** Matches between real teams, AI against AI: npx tsx tools/sim/real.ts psg nantes [matches] [half seconds] [difficulty] */
import { readFileSync } from 'node:fs';
import { matchConfig } from '../../src/modes/config';
import type { Database, FieldAttrs } from '../../src/shared/types';
import { Phase } from '../../src/shared/types';
import { Match } from '../../src/sim/match';

const [home, away, n = '3', half = '1800', difficulty = '2'] = process.argv.slice(2);
const db = JSON.parse(readFileSync(new URL('../../public/data/db.json', import.meta.url), 'utf8')) as Database;
const total = new Map<string, number>(), by: Record<string, number> = {};
const all = { goals: 0, shots: 0, poss: 0, seven: 0, sevenIn: 0, two: 0, turn: 0, fast: 0 };
for (let s = 1; s <= Number(n); s++) {
  const cfg = matchConfig(db, { teams: [{ id: home, team: home, teamId: home }, { id: away, team: away, teamId: away }], players: [], halfSeconds: Number(half), difficulty: Number(difficulty) as 2, knockout: false, seed: s * 977 } as never);
  const m = new Match(cfg);
  for (let i = 0; i < 60 * 60 * 140 && !m.result; i++) { if (m.frame.phase === Phase.Intro) m.skipIntro(); m.step([]); m.drainEvents(); }
  const r = m.result; if (!r) throw new Error('the match does not end');
  for (const p of Object.values(r.stats.players)) {
    total.set(p.pid, (total.get(p.pid) ?? 0) + p.goals);
    by[db.players[p.pid].pos] = (by[db.players[p.pid].pos] ?? 0) + p.goals;
  }
  for (const t of r.stats.teams as never as Record<string, number>[]) { all.goals += t.goals ?? 0; all.shots += t.shots ?? 0; all.poss += t.attacks ?? t.possessions ?? 0; all.seven += t.sevenShots ?? 0; all.sevenIn += t.sevenGoals ?? 0; all.two += t.twoMin ?? 0; all.turn += t.turnovers ?? 0; all.fast += t.fastBreakGoals ?? 0; }
  console.log(`seed ${s}: ${(r as { score: number[] }).score.join('-')}`);
}
const k = 2 * Number(n);
console.log(Object.entries(all).map(([a, v]) => `${a} ${(v / k).toFixed(1)}`).join('  '), `conv ${(100 * all.goals / all.shots).toFixed(0)}%`);
const sum = Object.values(by).reduce((a, b) => a + b, 0);
console.log(Object.entries(by).map(([a, v]) => `${a} ${(100 * v / sum).toFixed(0)}%`).join('  '));
console.log([...total].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([p, g]) => { const d = db.players[p], a = d.a as FieldAttrs; return `${d.last} ${(g / Number(n)).toFixed(1)} (${d.pos} ${d.ovr} loin${a.loin} pui${a.pui})`; }).join(', '));
