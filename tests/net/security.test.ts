import { describe, expect, it } from 'vitest';
import type { LobbyState } from '../../src/shared/contracts';
import { Rng } from '../../src/shared/rng';
import { Btn } from '../../src/shared/types';
import { TEXTS } from '../../src/net/errors';
import { MAX_JSON, readGuestMessage, readHostMessage, writeMessage } from '../../src/net/messages';
import { cloneFrame } from '../../src/shared/frame';
import type { FrameState } from '../../src/shared/types';
import { KIND, PROTOCOL, decodeInput, encodeInput, encodePing, encodeSnapshot } from '../../src/net/protocol';
import { fingerprint } from '../../src/net/setup';
import type { MatchCodec } from '../../src/net/protocol';
import type { Transport } from '../../src/net/transport/types';
import { Device, FakeNet, GOOD, World, onlineSetup, randomHands } from './fakenet';
import type { StandInMatch } from './standin';

/** a room with one honest guest and one link that does what it wants */
async function room(seed = 1) {
  const world = new World(new Rng(seed)), net = new FakeNet(world);
  net.usual = { ...GOOD, loss: 0 };
  const host = new Device(world, net, 'Léo'), zoe = new Device(world, net, 'Zoé');
  const code = (await host.host(onlineSetup(host.db))).state.code;
  zoe.hands = randomHands(seed);
  await zoe.join(code);
  const got: Uint8Array[] = [];
  const evil: Transport & { closedBy?: string } = await world.wait(net.opener().join(code));
  evil.handler = { up() {}, down() {}, message: (_p, d) => { got.push(d); }, failed: (e) => { evil.closedBy = e.code; } };
  const to = evil.peers()[0];
  const say = (m: unknown) => evil.send(to, writeMessage(m as never), true);
  const hello = () => say({ k: 'hello', v: PROTOCOL, db: fingerprint(host.db), name: 'Eve', token: '', assist: 1 });
  return { world, net, host, zoe, evil, to, say, hello, got, code };
}

const engineOf = (d: Device) => (d.session as unknown as { match: StandInMatch }).match;
const people = (s: LobbyState) => s.members.map((m) => m.name);

async function begin(r: Awaited<ReturnType<typeof room>>): Promise<void> {
  r.zoe.lobby!.setReady(true);
  r.say({ k: 'ready', on: true });
  await r.world.run(300);
  r.host.lobby!.start();
  await r.world.run(3600);
}

describe('hostile guests', () => {
  it('random bytes change nothing, in the room and in a match', async () => {
    const r = await room(2), { world, host, zoe, evil, to, hello } = r, rng = new Rng(9);
    hello();
    await world.run(300);
    expect(people(host.lobby!.state)).toEqual(['Léo', 'Zoé', 'Eve']);
    let match = 0;
    const noise = async (n: number) => {
      for (let i = 0; i < n; i++) {
        const d = new Uint8Array(rng.int(300));
        for (let k = 0; k < d.length; k++) d[k] = rng.int(256);
        if (d.length > 1 && rng.chance(0.8)) { d[0] = rng.pick(Object.values(KIND)); d[1] = match & 255; }
        evil.send(to, d, rng.chance(0.5));
        await world.run(25);
      }
    };
    const before = JSON.stringify({ ...host.lobby!.state, members: null });
    await noise(150);
    expect(JSON.stringify({ ...host.lobby!.state, members: null })).toBe(before);
    await world.run(3000); // so many wrong messages: the next ones would be refused
    await begin(r);
    const { config } = host.session!;
    match = (host.session as unknown as { o: { id: number } }).o.id;
    await noise(300);
    expect(host.session!.result).toBeNull();
    expect(host.session!.config).toBe(config);
    expect(zoe.session!.net!.quality).toBe('good');
    expect(engineOf(host).calls).toEqual([]);
  });

  it('altered packets of inputs give at most a full stick and known buttons', () => {
    const rng = new Rng(4), sample = { mx: 0.6, mz: -0.8, aimSide: -1, aimHigh: 0.5, btn: Btn.Shoot | Btn.Sprint };
    let read = 0;
    for (let i = 0; i < 4000; i++) {
      const d = encodeInput(5, { sent: i, echo: 3, held: 4, events: 6, away: false, seq: 40 + i, samples: [sample, sample, { ...sample, mx: 0 }] });
      for (let k = 0; k < 1 + rng.int(3); k++) d[1 + rng.int(d.length - 1)] = rng.int(256);
      let p;
      try { p = decodeInput(rng.chance(0.2) ? d.subarray(0, rng.int(d.length)) : d, 5); } catch (e) { expect(e).toBeInstanceOf(RangeError); continue; }
      if (!p) continue;
      read++;
      expect(p.samples.length).toBeLessThanOrEqual(15);
      for (const s of p.samples) {
        expect(Math.hypot(s.mx, s.mz)).toBeLessThanOrEqual(1.0001);
        expect(Math.max(Math.abs(s.aimSide), Math.abs(s.aimHigh))).toBeLessThanOrEqual(1);
        expect(Number.isInteger(s.btn) && s.btn >= 0 && s.btn < 2048).toBe(true);
      }
    }
    expect(read).toBeGreaterThan(500);
  });

  it('a guest drives only his own athlete, and commands only his own team', async () => {
    const r = await room(3), { world, host, evil, to, say, hello } = r;
    hello();
    say({ k: 'side', side: 0 });
    await begin(r);
    await world.run(4000);
    const match = r.got.map((d) => (d[0] === KIND.json ? readHostMessage(d) : null)).find((m) => m?.k === 'start');
    if (match?.k !== 'start') throw new Error('no match');
    const seen: unknown[][] = [], engine = engineOf(host), step = engine.step.bind(engine);
    engine.step = (inputs) => { seen.push(inputs.map((i) => ({ ...i }))); step(inputs); };
    say({ k: 'loaded', match: match.match });
    // Eve (controller 2) sends inputs all the time, for this match and for others
    for (let n = 1; n < 60; n++) {
      evil.send(to, encodeInput(match.match, { sent: 0, echo: -1, held: 0, events: 0, away: false, seq: n * 2, samples: [{ mx: 1, mz: 0, aimSide: 0, aimHigh: 0, btn: 1 }, { mx: 1, mz: 0, aimSide: 0, aimHigh: 0, btn: 1 }] }), false);
      await world.run(33);
    }
    const late = seen.slice(-60) as { mx: number; btn: number }[][];
    expect(late.every((i) => i.length === 3)).toBe(true);
    expect(late.filter((i) => i[2].mx === 1).length).toBeGreaterThan(50);
    expect(late.every((i) => i[0].mx === 0 && i[0].btn === 0)).toBe(true); // the host does not touch anything
    // orders: another match, another team, unknown people, wrong types
    const { calls } = engine, from = calls.length, squad = (s: 0 | 1) => host.session!.config.teams[s].squad.map((p) => p.pid);
    const order = async (o: unknown, id = match.match) => { say({ k: 'order', match: id, order: o }); await world.run(150); };
    await order({ o: 'timeout' }, match.match + 1);
    await order({ o: 'sub', out: squad(1)[1], in: squad(1)[9] });
    await order({ o: 'sub', out: squad(0)[1], in: 'nobody' });
    await order({ o: 'sub', out: squad(0)[1], in: squad(0)[1] });
    await order({ o: 'score', side: 0, value: 99 });
    await order({ o: 'sub', out: 3, in: null });
    expect(calls.length).toBe(from);
    await order({ o: 'tactics', t: { defence: 'x', tempo: 'fast', aggression: Infinity, play: '__proto__', sevenVsSix: 1, side: 1 } });
    expect(engine.frame.teams[1].tactics).toEqual(host.session!.config.teams[1].tactics);
    expect(Object.values(engine.frame.teams[0].tactics).every((v) => v !== 'x' && v !== 'fast' && v !== null)).toBe(true);
    await order({ o: 'timeout' });
    expect(calls[calls.length - 1]).toContain('0');
  });

  it('a flood closes the link of its author, and the others play on', async () => {
    const r = await room(5), { world, host, zoe, evil, to, hello } = r;
    hello();
    await begin(r);
    await world.run(2000);
    // each one is valid
    const pong = encodePing(KIND.pong, 3);
    for (let i = 0; i < 400; i++) { for (let k = 0; k < 10; k++) evil.send(to, pong, false); await world.run(5); }
    await world.run(2000);
    expect(evil.closedBy).toBeDefined();
    expect(people(host.lobby!.state)).toEqual(['Léo', 'Zoé']);
    const tick = zoe.session!.frame.tick;
    await world.run(1000);
    expect(zoe.session!.frame.tick - tick).toBeGreaterThan(50);
    expect(zoe.session!.net!.quality).toBe('good');
  });

  it('a link that never says hello, or speaks another version, is closed', async () => {
    const r = await room(6), { world, evil, say, got } = r;
    say({ k: 'ready', on: true });
    say({ k: 'side', side: 0 });
    await world.run(500);
    expect(got.some((d) => d[0] === KIND.json && readHostMessage(d)?.k === 'state')).toBe(false);
    expect(people(r.host.lobby!.state)).toEqual(['Léo', 'Zoé']);
    await world.run(9000);
    expect(evil.closedBy).toBeDefined();
    const other = await room(7);
    other.say({ k: 'hello', v: PROTOCOL + 1, db: fingerprint(other.host.db), name: 'Eve', token: '', assist: 1 });
    await other.world.run(1500);
    expect(other.got.map((d) => (d[0] === KIND.json ? readHostMessage(d) : null))).toContainEqual({ k: 'refuse', why: 'version' });
    expect(other.evil.closedBy).toBeDefined();
  });

  it('the key of a seat is only told to its owner', async () => {
    const r = await room(8), { world, got, hello } = r;
    hello();
    await world.run(3500);
    const text = got.filter((d) => d[0] === KIND.json).map((d) => new TextDecoder().decode(d.subarray(1)));
    expect(text.length).toBeGreaterThan(1);
    expect(new Set(text.join('').match(/[0-9a-f]{32}/g)).size).toBe(1);
  });
});

describe('messages', () => {
  const good = { k: 'hello', v: 1, db: 'x', name: 'Zoé', token: '', assist: 1 };

  it('only lets through the expected fields', () => {
    expect(readGuestMessage(writeMessage({ ...good, admin: true } as never))).toEqual(good);
    for (const bad of [{ ...good, v: '1' }, { ...good, name: 5 }, { ...good, assist: 9 }, { ...good, db: 'x'.repeat(100) }, { k: 'side', side: 2 }, { k: 'ready', on: 1 }, { k: 'constructor' }, { k: 'team', team: [] }, { k: 'loaded', match: 1.5 }, [], null, 3, 'x']) {
      expect(readGuestMessage(writeMessage(bad as never))).toBeNull();
    }
    expect(readGuestMessage(writeMessage({ ...good, name: 'x'.repeat(MAX_JSON) } as never))).toBeNull();
    expect(readGuestMessage(new Uint8Array([KIND.json, 123, 34]))).toBeNull();
    expect(readGuestMessage(new Uint8Array(0))).toBeNull();
  });

  it('a wrong host cannot hurt a guest either', async () => {
    for (const bad of [
      { k: 'state', state: { phase: 'match', members: [{}], setup: {} } }, { k: 'state', state: null }, { k: 'people', here: [1], ping: [], wait: [] },
      { k: 'people', here: [], ping: [NaN], wait: [] }, { k: 'start' }, { k: 'over', match: -1 }, { k: 'welcome', you: 'g1', token: 'x', state: {} },
    ]) expect(readHostMessage(writeMessage(bad as never))).toBeNull();
    expect(readHostMessage(writeMessage({ k: 'refuse', why: '<img onerror=alert(1)>' } as never))).toEqual({ k: 'refuse', why: 'refused' });

    const r = await room(12), { world, net, host, zoe } = r, rng = new Rng(3);
    await world.run(100);
    r.evil.close();
    zoe.lobby!.setReady(true);
    await world.run(1500);
    host.lobby!.start();
    await world.run(6000);
    // everything that the host sends is altered from time to time
    const [h] = net.transports, send = h.send.bind(h);
    h.send = (to, data, reliable) => {
      const d = data.slice();
      if (rng.chance(0.3) && d[0] !== KIND.json) for (let k = 0; k < 4; k++) d[1 + rng.int(d.length - 1)] = rng.int(256);
      send(to, d, reliable);
    };
    await world.run(5000);
    // well written, but impossible: hours in advance, thousands of events in advance
    const s = host.session as unknown as { codec: MatchCodec; now: FrameState; o: { id: number } }, far = cloneFrame(s.now);
    far.tick += 700000;
    send(null, encodeSnapshot(s.codec, s.o.id, 0, 0, [], far, 0, []), false);
    send(null, encodeSnapshot(s.codec, s.o.id, 0, 0, [], s.now, 900000, []), false);
    expect(zoe.lobby!.state.phase).toBe('match');
    expect(zoe.session!.frame.players.every((p) => Number.isFinite(p.x + p.z + p.yaw + p.actT) && Math.abs(p.x) < 60)).toBe(true);
    h.send = send;
    const told = zoe.events.length;
    await world.run(3000);
    expect(zoe.events.length).toBeGreaterThan(told + 5);
    expect(Math.abs(zoe.session!.frame.tick - host.session!.frame.tick)).toBeLessThan(20);
    expect(zoe.lobby!.state.error).toBeUndefined();
    expect(TEXTS.refused.length).toBeGreaterThan(0);
  });
});
