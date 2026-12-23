import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/shared/rng';
import { createFrame } from '../../src/shared/frame';
import { NO_INPUT } from '../../src/shared/types';
import { Match } from '../../src/sim/match';
import { readGuestMessage, writeMessage } from '../../src/net/messages';
import { MatchCodec } from '../../src/net/protocol';
import { BitReader, BitWriter } from '../../src/net/bits';
import { sampleConfig } from '../fixtures/sample';
import { Device, FakeNet, GOOD, World, onlineSetup } from './fakenet';

async function duel(seed: number) {
  const world = new World(new Rng(seed)), net = new FakeNet(world), engine = (c: ConstructorParameters<typeof Match>[0]) => new Match(c);
  net.usual = GOOD;
  const host = new Device(world, net, 'Ana', { engine }), guest = new Device(world, net, 'Zoé', { engine });
  const lobby = await host.host(onlineSetup(host.db, 120));
  await guest.join(lobby.state.code);
  guest.lobby!.setReady(true);
  await world.run(500);
  host.lobby!.start();
  await world.run(4000);
  host.session!.skipIntro(); guest.session!.skipIntro();
  await world.run(6000);
  host.hands = guest.hands = () => NO_INPUT;
  return { world, host, guest };
}
const carriers = (d: Device) => d.session!.frame.cannons.map((c) => d.session!.frame.controlled.indexOf(c.slot)).sort();

describe('hidden cannon and bomb online', () => {
  it('travel in the pictures', () => {
    const f = createFrame(), out = createFrame(), codec = new MatchCodec(sampleConfig());
    f.cannons = [{ slot: 3, heat: 1, foe: 9 }, { slot: 12, heat: 0, foe: -1 }];
    f.shells = Array.from({ length: 24 }, (_, i) => ({ id: 70 + i, x: -25 + i * 2, y: 1.5, z: 13 - i }));
    for (const bomb of [{ x: -12.3, z: 3.2, t: 4.51 }, null]) {
      const w = new BitWriter(900);
      f.bomb = bomb;
      codec.writeFrame(w, f);
      codec.readFrame(new BitReader(w.done()), out);
      expect(out.cannons).toEqual(f.cannons);
      expect(out.shells.map((s) => s.id)).toEqual(f.shells.map((s) => s.id));
      out.shells.forEach((s, i) => { for (const k of ['x', 'y', 'z'] as const) expect(s[k]).toBeCloseTo(f.shells[i][k], 2); });
      if (!bomb) expect(out.bomb).toBeNull();
      else for (const k of ['x', 'z', 't'] as const) expect(out.bomb![k]).toBeCloseTo(bomb[k], 1);
    }
  });

  it('are orders like the others', () => {
    const order = (o: unknown) => readGuestMessage(writeMessage({ k: 'order', match: 1, order: o } as never));
    for (const o of ['fire', 'bomb', 'bribe']) expect(order({ o, x: 4 })).toEqual({ k: 'order', match: 1, order: { o } });
    expect(order({ o: 'cannon', on: true })).toBeNull();
  });

  it('fires in bursts for the one who presses, on both screens, then goes away', async () => {
    for (const side of [0, 1] as const) {
      const { world, host, guest } = await duel(4), d = side === 0 ? host : guest;
      let foam = 0;
      guest.onImage = (s) => { foam = Math.max(foam, s.frame.shells.length); };
      const from = guest.events.length;
      for (let i = 0; i < 25; i++) { d.session!.fireCannon!(0); await world.run(100); if (i === 15) expect([carriers(host), carriers(guest)]).toEqual([[side], [side]]); }
      expect(foam).toBeGreaterThan(5);
      expect(guest.events.slice(from).filter((e) => e.type === 'cannon' && e.side === side).length).toBeGreaterThan(18);
      await world.run(8000);
      expect([carriers(host), carriers(guest)]).toEqual([[], []]);
    }
  }, 30000);

  it('the referee whistles for the one who paid, and tells everybody who it was', async () => {
    const { world, host, guest } = await duel(4);
    for (const [d, id] of [[guest, 1], [host, 0]] as const) {
      const from = guest.events.length;
      expect(d.session!.payReferee!(0)).toBe(true);
      await world.run(1000);
      expect(guest.events.slice(from).filter((e) => e.type === 'bribe').map((e) => [e.side, e.value])).toEqual([[id, id]]);
      expect(guest.events.slice(from).find((e) => e.type === 'sevenMetre')).toMatchObject({ side: id });
      await world.run(20000);
    }
  }, 30000);

  it('the bomb gives its point to the one who asked, on both screens', async () => {
    const { world, host, guest } = await duel(4);
    for (const [d, side] of [[guest, 1], [host, 0]] as const) {
      const from = guest.events.length;
      expect(d.session!.dropBomb!(0)).toBe(true);
      await world.run(1000);
      expect(guest.session!.frame.bomb).not.toBeNull();
      await world.run(12000);
      const mine = guest.events.slice(from).filter((e) => e.type === 'goal' && (e.data as { bomb?: boolean }).bomb);
      expect(mine.map((e) => e.side)).toEqual([side]);
      expect(guest.session!.frame.bomb).toBeNull();
      expect(guest.session!.frame.teams.map((t) => t.score)).toEqual(host.session!.frame.teams.map((t) => t.score));
    }
  }, 30000);
});
