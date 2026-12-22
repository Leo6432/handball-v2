import { describe, expect, it } from 'vitest';
import { cloneFrame } from '../../src/shared/frame';
import { lerp } from '../../src/shared/math';
import { Rng } from '../../src/shared/rng';
import type { Session } from '../../src/shared/contracts';
import type { FrameState, MatchEvent } from '../../src/shared/types';
import type { ClientSession } from '../../src/net/client';
import { AWFUL, Device, FakeNet, GOOD, MOBILE, World, onlineSetup, randomHands } from './fakenet';
import type { Quality } from './fakenet';

async function room(guests: number, quality: Quality, seed: number, halfSeconds = 60, rate: 30 | 20 = 30) {
  const world = new World(new Rng(seed)), net = new FakeNet(world);
  net.usual = quality;
  net.rate = rate;
  const host = new Device(world, net, 'Léo');
  const lobby = await host.host(onlineSetup(host.db, halfSeconds));
  const others: Device[] = [];
  for (let i = 0; i < guests; i++) {
    const d = new Device(world, net, ['Zoé', 'Max', 'Ana'][i]);
    d.hands = randomHands(seed * 10 + i);
    await d.join(lobby.state.code);
    d.lobby!.setReady(true);
    others.push(d);
  }
  host.hands = randomHands(seed * 10 + 9);
  await world.run(500);
  return { world, net, host, guests: others };
}

/** every tick of the host: an image can bring two of them */
function record(host: Session, into: Map<number, FrameState>): void {
  const { before, now } = host as unknown as { before: FrameState; now: FrameState };
  for (const f of [before, now]) if (!into.has(f.tick)) into.set(f.tick, cloneFrame(f));
}

const percentile = (list: number[], p: number) => list.sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))] ?? 0;

const bare = (e: MatchEvent) => [e.type, e.tick, e.side, e.pid, e.other].join('/');

describe('a complete match', () => {
  const cases: [string, Quality, number, 30 | 20, { median: number; most: number; delay: number }][] = [
    ['good network', GOOD, 1, 30, { median: 0.004, most: 0.12, delay: 130 }],
    ['mobile network', MOBILE, 2, 30, { median: 0.01, most: 0.35, delay: 230 }],
    ['awful network', AWFUL, 3, 30, { median: 0.03, most: 0.8, delay: 420 }],
    ['room of an artifact, 20 pictures per second', { delay: 60, jitter: 50, loss: 0.02, double: 0 }, 4, 20, { median: 0.02, most: 0.5, delay: 300 }],
  ];

  for (const [name, quality, seed, rate, limits] of cases) {
    it(`${name}: the guest sees the same match`, async () => {
      const { world, net, host, guests: [guest] } = await room(1, quality, seed, 60, rate);
      host.lobby!.start();
      await world.run(4000);
      expect(guest.session).not.toBeNull();
      const truth = new Map<number, FrameState>(), log: MatchEvent[] = [];
      const errors: number[] = [], delays: number[] = [], ahead: number[] = [], jumps: number[] = [];
      let last: { x: number; z: number; slot: number } | null = null;
      host.onImage = (s) => record(s, truth);
      const client = guest.session as ClientSession;
      guest.onImage = (s) => {
        if (s.result) return;
        const at = client.playout.position, a = truth.get(Math.floor(at)), b = truth.get(Math.floor(at) + 1), f = s.frame, before = last;
        last = null;
        const newest = Math.max(...[...truth.keys()].slice(-3));
        delays.push(((newest - at) * 1000) / 60);
        if (!a || !b || at < 30) return;
        const t = at - Math.floor(at), mine = f.controlled[1];
        for (const p of f.players) {
          const p0 = a.players[p.slot], p1 = b.players[p.slot];
          if (!p.on || !p0.on || !p1.on || p0.pid !== p1.pid || p.pid !== p0.pid || Math.hypot(p0.x - p1.x, p0.z - p1.z) > 0.5) continue;
          const d = Math.hypot(p.x - lerp(p0.x, p1.x, t), p.z - lerp(p0.z, p1.z, t));
          if (p.slot === mine) ahead.push(d); else errors.push(d);
          if (p.slot === mine) {
            if (before && before.slot === mine) jumps.push(Math.hypot(p.x - before.x, p.z - before.z));
            last = { x: p.x, z: p.z, slot: mine };
          }
        }
      };
      for (let i = 0; i < 400 && !(host.session!.result && guest.session!.result); i++) await world.run(500);

      // same result, to the last decimal
      expect(host.session!.result).not.toBeNull();
      expect(guest.session!.result).toEqual(host.session!.result);
      expect(guest.session!.stats).toEqual(host.session!.stats);

      // the picture is never far from the truth
      const summary = `${name}: error median ${(percentile(errors, 0.5) * 100).toFixed(1)} cm, 99 % ${(percentile(errors, 0.99) * 100).toFixed(1)} cm, 99.9 % ${(percentile(errors, 0.999) * 100).toFixed(1)} cm`
        + ` | drawn ${percentile(delays, 0.5).toFixed(0)} ms after the host (95 % ${percentile(delays, 0.95).toFixed(0)})`
        + ` | own athlete ahead ${(percentile(ahead, 0.5) * 100).toFixed(0)} cm, longest step ${(percentile(jumps, 0.999) * 100).toFixed(0)} cm | ping ${client.net.ping.toFixed(0)}`;
      console.log(summary);
      expect(percentile(errors, 0.5)).toBeLessThan(limits.median);
      expect(percentile(errors, 0.999)).toBeLessThan(limits.most);
      expect(percentile(delays, 0.5)).toBeLessThan(limits.delay);
      expect(percentile(ahead, 1)).toBeLessThan(1.6);
      expect(percentile(jumps, 0.999)).toBeLessThan(0.25); // 7.5 m/s = 12.5 cm per image

      // every event once, in order, at its instant
      log.push(...host.events);
      const seen = guest.events.map(bare), sent = log.map(bare), first = sent.indexOf(seen[0]);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(seen.slice(0, 2000)).toEqual(sent.slice(first, first + seen.length).slice(0, 2000));
      const h = net.transports[0].sent, g = net.transports[1].sent, k = (m: typeof h) => [...m].map(([kind, v]) => `${kind}: ${v.packets} x ${Math.round(v.bytes / v.packets)}`).join(', ');
      console.log(`  host sent ${k(h)} | guest sent ${k(g)} (packets x bytes)`);
    }, 60000);
  }
});
