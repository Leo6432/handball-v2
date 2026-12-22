import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/shared/rng';
import { createFrame } from '../../src/shared/frame';
import { Btn, NO_INPUT } from '../../src/shared/types';
import { Match } from '../../src/sim/match';
import { readGuestMessage, writeMessage } from '../../src/net/messages';
import { MatchCodec } from '../../src/net/protocol';
import { BitReader, BitWriter } from '../../src/net/bits';
import { sampleConfig } from '../fixtures/sample';
import { Device, FakeNet, GOOD, World, onlineSetup } from './fakenet';

async function duel(seed: number) {
  const world = new World(new Rng(seed)), net = new FakeNet(world), engine = (c: ConstructorParameters<typeof Match>[0]) => new Match(c);
  net.usual = GOOD;
  const host = new Device(world, net, 'Léo', { engine }), guest = new Device(world, net, 'Zoé', { engine });
  const lobby = await host.host(onlineSetup(host.db, 120));
  await guest.join(lobby.state.code);
  guest.lobby!.setReady(true);
  await world.run(500);
  host.lobby!.start();
  await world.run(4000);
  host.session!.skipIntro(); guest.session!.skipIntro();
  await world.run(6000);
  return { world, net, host, guest };
}
const carriers = (d: Device) => d.session!.frame.cannons.map((c) => d.session!.frame.controlled.indexOf(c.slot)).sort();

describe('toy cannon online', () => {
  it('travels in the pictures', () => {
    const f = createFrame(), out = createFrame(), codec = new MatchCodec(sampleConfig()), w = new BitWriter(900);
    f.cannons = [{ slot: 3, heat: 1 }, { slot: 12, heat: 0 }];
    f.shells = [{ id: 70, x: -12.3, y: 1.5, z: 4.2 }, { id: 71, x: 25, y: 0.1, z: -13 }];
    codec.writeFrame(w, f);
    codec.readFrame(new BitReader(w.done()), out);
    expect(out.cannons).toEqual(f.cannons);
    expect(out.shells.map((s) => s.id)).toEqual([70, 71]);
    out.shells.forEach((s, i) => { for (const k of ['x', 'y', 'z'] as const) expect(s[k]).toBeCloseTo(f.shells[i][k], 2); });
  });

  it('lets through only well formed orders', () => {
    const order = (o: unknown) => readGuestMessage(writeMessage({ k: 'order', match: 1, order: o } as never));
    expect(order({ o: 'cannon', on: true, slot: 3 })).toEqual({ k: 'order', match: 1, order: { o: 'cannon', on: true } });
    expect(order({ o: 'cannon', on: 1 })).toBeNull();
    expect(order({ o: 'cannon' })).toBeNull();
  });

  it('is seen and used by both, each with his own', async () => {
    const { world, host, guest } = await duel(4);
    expect(guest.session!.toggleCannon!(0)).toBe(true);
    await world.run(800);
    expect([carriers(host), carriers(guest)]).toEqual([[1], [1]]);
    expect(host.session!.toggleCannon!(0)).toBe(true);
    await world.run(800);
    expect([carriers(host), carriers(guest)]).toEqual([[0, 1], [0, 1]]);
    // both press the button of the shot now and then: everybody sees the foam and hears the same throws
    let foam = 0;
    guest.onImage = (s) => { foam = Math.max(foam, s.frame.shells.length); };
    const from = guest.events.length;
    host.hands = guest.hands = (tick) => (tick % 60 < 6 ? { ...NO_INPUT, btn: Btn.Shoot } : NO_INPUT);
    await world.run(15000);
    expect(foam).toBeGreaterThan(0);
    expect(new Set(guest.events.slice(from).filter((e) => e.type === 'cannon').map((e) => e.side))).toEqual(new Set([0, 1]));
    expect(guest.session!.toggleCannon!(0)).toBe(false);
    await world.run(800);
    expect([carriers(host), carriers(guest)]).toEqual([[0], [0]]);
  }, 30000);

  it('is still there after the link was lost for a moment', async () => {
    const { world, net, host, guest } = await duel(6);
    guest.session!.toggleCannon!(0);
    await world.run(800);
    net.cut(net.transports[1], net.transports[0], 300, 3000);
    await world.run(2500);
    expect(carriers(host)).toEqual([]);
    await world.run(6000);
    expect([carriers(host), carriers(guest)]).toEqual([[1], [1]]);
  }, 30000);
});
