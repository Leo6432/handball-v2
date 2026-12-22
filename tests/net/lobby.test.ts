import { describe, expect, it } from 'vitest';
import type { LobbyState } from '../../src/shared/contracts';
import { Rng } from '../../src/shared/rng';
import { SAY, TEXTS } from '../../src/net/errors';
import { sampleDatabase } from '../fixtures/sample';
import { Device, FakeNet, GOOD, World, onlineSetup, randomHands } from './fakenet';
import type { StandInMatch } from './standin';

async function room(names: string[], seed = 1, halfSeconds = 60) {
  const world = new World(new Rng(seed)), net = new FakeNet(world);
  net.usual = GOOD;
  const host = new Device(world, net, 'Léo');
  const code = (await host.host(onlineSetup(host.db, halfSeconds))).state.code;
  const guests: Device[] = [];
  for (const n of names) {
    const d = new Device(world, net, n);
    d.hands = randomHands(seed + guests.length);
    await d.join(code);
    guests.push(d);
  }
  await world.run(300);
  return { world, net, host, guests, code };
}

type Room = Awaited<ReturnType<typeof room>>;

/** what everybody sees of the room must be the same */
const shown = (s: LobbyState) => ({ phase: s.phase, setup: s.setup, countdown: s.countdown, members: s.members.map((m) => ({ ...m, ping: 0 })) });

async function begin({ world, host, guests }: Room): Promise<void> {
  for (const g of guests) if (g.lobby!.state.members.find((m) => m.id === g.lobby!.state.you)!.side !== null) g.lobby!.setReady(true);
  await world.run(400);
  host.lobby!.start();
  await world.run(3600);
}

const engineOf = (d: Device) => (d.session as unknown as { match: StandInMatch }).match;

async function toTheEnd({ world, host, guests }: Room): Promise<void> {
  for (let i = 0; i < 500 && !(host.session!.result && guests.every((g) => !g.session || g.session.result)); i++) await world.run(500);
}

describe('the room', () => {
  it('gives a code, names, sides, and shows the same thing to everybody', async () => {
    const r = await room(['  Zoé <b>', 'léo', '']), { host, guests, code } = r;
    expect(code).toMatch(/^[CDFGHJKMNPQRTVWXY34679]{5}$/);
    const { members, phase } = host.lobby!.state;
    expect(phase).toBe('lobby');
    expect(members.map((m) => m.host)).toEqual([true, false, false, false]);
    expect(members[1].name).not.toMatch(/[<>]/);
    expect(new Set(members.map((m) => m.name.toLowerCase())).size).toBe(4);
    expect(members.map((m) => m.side)).toEqual([0, 1, 1, 0]);
    for (const [i, g] of guests.entries()) {
      expect(shown(g.lobby!.state)).toEqual(shown(host.lobby!.state));
      expect(g.lobby!.state.you).toBe(members[i + 1].id);
    }
  });

  it('answers clearly to a wrong or unknown code, to a full room, to another version', async () => {
    const { world, net, code } = await room(['A', 'B', 'C']);
    const d = new Device(world, net, 'Max');
    await expect(world.wait(d.net.join('ab', 'Max'))).rejects.toMatchObject({ code: 'badCode', message: TEXTS.badCode });
    await expect(world.wait(d.net.join(code === 'CCCCC' ? 'DDDDD' : 'CCCCC', 'Max'))).rejects.toMatchObject({ code: 'unknownCode' });
    await expect(world.wait(d.net.join(code, 'Max'))).rejects.toMatchObject({ code: 'full' });
    // the code can be typed in small letters, with spaces
    const other = await room([]), late = new Device(other.world, other.net, 'Max');
    await late.join(` ${other.code.slice(0, 2).toLowerCase()} ${other.code.slice(2)}`);
    const old = new Device(other.world, other.net, 'Ana', { db: sampleDatabase(2) });
    await expect(other.world.wait(old.net.join(other.code, 'Ana'))).rejects.toMatchObject({ code: 'version', message: TEXTS.version });
  });

  it('lets each one change only what is his', async () => {
    const { world, host, guests: [zoe] } = await room(['Zoé']), db = host.db, setup = () => host.lobby!.state.setup;
    const team = (id: string) => ({ id, kit: 'home' as const });
    zoe.lobby!.setReady(true);
    await world.run(300);
    expect(host.lobby!.state.members[1].ready).toBe(true);
    // a guest: his team, nothing else
    zoe.lobby!.setSetup({ halfSeconds: 600, teams: [team(db.teams[2].id), team(db.teams[3].id)] });
    await world.run(300);
    expect(setup().halfSeconds).toBe(60);
    expect(setup().teams.map((t) => t.id)).toEqual([db.teams[0].id, db.teams[3].id]);
    expect(host.lobby!.state.members[1].ready).toBe(true); // his own choice
    // the host changes the rules: Zoé must agree again
    host.lobby!.setSetup({ halfSeconds: 120, teams: [team(db.teams[2].id), setup().teams[1]] });
    await world.run(300);
    expect(shown(zoe.lobby!.state)).toEqual(shown(host.lobby!.state));
    expect(zoe.lobby!.state.setup.halfSeconds).toBe(120);
    expect(zoe.lobby!.state.members[1].ready).toBe(false);
    // nonsense is ignored
    host.lobby!.setSetup({ halfSeconds: NaN, teams: [team('nowhere'), team('')] });
    expect(setup().halfSeconds).toBe(120);
    expect(setup().teams[0].id).toBe(db.teams[2].id);
    zoe.lobby!.setSide(0);
    expect(zoe.lobby!.state.members[1].side).toBe(0); // shown at once
    await world.run(300);
    expect(host.lobby!.state.members[1].side).toBe(0);
  });

  it('starts when everybody is ready, after a countdown that can be stopped', async () => {
    const { world, host, guests: [zoe] } = await room(['Zoé']), counts: (number | undefined)[] = [];
    host.lobby!.start();
    expect(host.lobby!.state.error).toBe(SAY.notReady);
    zoe.lobby!.setReady(true);
    await world.run(300);
    zoe.lobby!.onChange((s) => { if (counts[counts.length - 1] !== s.countdown) counts.push(s.countdown); });
    host.lobby!.start();
    expect(host.lobby!.state.error).toBeUndefined();
    await world.run(1500);
    zoe.lobby!.setReady(false);
    await world.run(3000);
    expect(host.session).toBeNull();
    expect(host.lobby!.state.countdown).toBeUndefined();
    zoe.lobby!.setReady(true);
    await world.run(300);
    host.lobby!.start();
    await world.run(3500);
    expect(counts.filter((c) => c !== undefined)).toEqual([3, 2, 3, 2, 1]);
    expect(host.session!.kind).toBe('host');
    expect(zoe.session!.kind).toBe('client');
    expect(zoe.session!.config).toEqual(host.session!.config);
    expect(host.session!.localControllers).toEqual([0]);
    expect(zoe.session!.localControllers).toEqual([1]);
    expect(host.session!.config.controllers.map((c) => [c.id, c.name, c.side])).toEqual([[0, 'Léo', 0], [1, 'Zoé', 1]]);
    expect(host.lobby!.state.phase).toBe('match');
    expect(zoe.lobby!.state.phase).toBe('match');
  });

  it('refuses to start alone, or without anybody on the court', async () => {
    const alone = await room([]);
    alone.host.lobby!.start();
    expect(alone.host.lobby!.state.error).toBe(SAY.alone);
    const { world, host, guests: [zoe] } = await room(['Zoé']);
    host.lobby!.setSide(null);
    zoe.lobby!.setSide(null);
    await world.run(300);
    host.lobby!.start();
    expect(host.lobby!.state.error).toBe(SAY.nobodyPlays);
  });

  it('removes somebody, and tells everybody when the host leaves', async () => {
    const { world, host, guests: [zoe, max] } = await room(['Zoé', 'Max']);
    host.lobby!.kick!(host.lobby!.state.members[1].id);
    await world.run(1500);
    expect(zoe.lobby!.state).toMatchObject({ phase: 'closed', error: TEXTS.removed });
    expect(max.lobby!.state.members.map((m) => m.name)).toEqual(['Léo', 'Max']);
    host.lobby!.leave();
    await world.run(300);
    expect(max.lobby!.state).toMatchObject({ phase: 'closed', error: TEXTS.hostLeft });
    expect(host.lobby!.state.phase).toBe('closed');
    expect(host.lobby!.state.error).toBeUndefined();
  });

  it('frees the place of a guest who leaves', async () => {
    const { world, net, host, guests: [zoe], code } = await room(['Zoé', 'Max', 'Ana']);
    zoe.lobby!.leave();
    await world.run(300);
    expect(host.lobby!.state.members.map((m) => m.name)).toEqual(['Léo', 'Max', 'Ana']);
    const eva = new Device(world, net, 'Eva');
    await eva.join(code);
    expect(eva.lobby!.state.members).toHaveLength(4);
  });
});

describe('matches of a room', () => {
  it('four people, two against two, then a rematch with other teams', async () => {
    const r = await room(['Zoé', 'Max', 'Ana'], 3, 30), { world, host, guests } = r;
    guests[1].lobby!.setSide(0);
    guests[2].lobby!.setSide(1);
    await world.run(300);
    await begin(r);
    expect(host.session!.config.controllers.map((c) => [c.name, c.side])).toEqual([['Léo', 0], ['Zoé', 1], ['Max', 0], ['Ana', 1]]);
    await toTheEnd(r);
    for (const g of guests) expect(g.session!.result).toEqual(host.session!.result);
    expect(host.lobby!.state.phase).toBe('lobby');
    const first = host.session!.config;
    for (const d of [host, ...guests]) { d.close(); expect(d.lobby!.state.phase).toBe('lobby'); }
    expect(guests[0].lobby!.state.members.every((m) => !m.ready)).toBe(true);

    host.lobby!.setSetup({ teams: [{ id: host.db.teams[2].id, kit: 'home' }, { id: host.db.teams[3].id, kit: 'away' }] });
    await world.run(300);
    await begin(r);
    expect(host.sessions).toHaveLength(2);
    expect(guests[0].sessions).toHaveLength(2);
    expect(host.session!.config.teams[0].team.id).toBe(host.db.teams[2].id);
    expect(host.session!.config.seed).not.toBe(first.seed);
    await toTheEnd(r);
    for (const g of guests) expect(g.session!.result).toEqual(host.session!.result);
  }, 60000);

  it('together against the computer, one more who watches', async () => {
    const r = await room(['Zoé', 'Max'], 4, 30), { world, host, guests: [zoe, max] } = r;
    zoe.lobby!.setSide(0);
    max.lobby!.setSide(null);
    await world.run(300);
    await begin(r);
    expect(host.session!.config.controllers).toHaveLength(2);
    expect(max.session!.localControllers).toEqual([]);
    await world.run(5000);
    expect(max.session!.frame.tick).toBeGreaterThan(200);
    expect(engineOf(host).controllers.map((c) => c.name)).toEqual(['Léo', 'Zoé']);
    // a watcher commands nothing
    const calls = engineOf(host).calls.length;
    max.session!.requestTimeout(0);
    max.session!.setTactics(1, { attackPace: 2 } as never);
    await world.run(300);
    expect(engineOf(host).calls.length).toBe(calls);
    await toTheEnd(r);
    expect(max.session!.result).toEqual(host.session!.result);
  }, 30000);

  it('sends the orders of the bench of each team, never those of the other', async () => {
    const r = await room(['Zoé'], 5), { world, host, guests: [zoe] } = r;
    await begin(r);
    await world.run(6000);
    const { calls } = engineOf(host), before = calls.length, squad = zoe.session!.config.teams[1].squad, f = zoe.session!.frame;
    zoe.session!.requestTimeout(0);
    zoe.session!.substitute(0, host.session!.config.teams[0].squad[2].pid, host.session!.config.teams[0].squad[9].pid);
    await world.run(300);
    expect(calls.length).toBe(before);
    zoe.session!.requestTimeout(1);
    await world.run(200);
    const out = f.players[9].pid, into = squad.find((s) => !f.players.some((p) => p.pid === s.pid) && s.data.pos !== 'GK')!.pid;
    zoe.session!.substitute(1, out, into);
    await world.run(300);
    expect(calls.slice(before).join(' ')).toContain('1');
    expect(calls.length).toBe(before + 2);
  }, 30000);
});

describe('troubles', () => {
  it('a lost guest is replaced by the computer, then plays again; nothing is missing at the end', async () => {
    const r = await room(['Zoé'], 6), { world, net, host, guests: [zoe] } = r;
    await begin(r);
    await world.run(5000);
    const [h, g] = net.transports, engine = engineOf(host);
    expect(engine.controllers).toHaveLength(2);
    net.cut(g, h, 3000, 9000);
    await world.run(2500);
    expect(engine.controllers.map((c) => c.name)).toEqual(['Léo']);
    expect(host.session!.net!.people[1].here).toBe(false);
    expect(host.session!.net!.notice).toBe(SAY.playerGone('Zoé'));
    expect(host.session!.net!.quality).toBe('lost');
    expect(zoe.session!.net!.quality).toBe('lost');
    expect(zoe.session!.net!.notice).toBe(SAY.hostSilent);
    await world.run(3000);
    expect(zoe.session!.net!.notice).toBe(SAY.retrying);
    expect(host.lobby!.state.members[1].away).toBe(true);
    expect(host.session!.frame.controlled[1]).toBe(-1);
    await world.run(6500);
    expect(engine.controllers.map((c) => c.name)).toEqual(['Léo', 'Zoé']);
    expect(host.session!.net!.people[1].here).toBe(true);
    expect(zoe.sessions).toHaveLength(1); // the same session goes on
    expect(zoe.session!.net!.quality).toBe('good');
    expect(zoe.session!.net!.notice).not.toBe(SAY.retrying);
    await toTheEnd(r);
    expect(zoe.session!.result).toEqual(host.session!.result);
    expect(zoe.session!.stats).toEqual(host.session!.stats);
  }, 30000);

  it('a page loaded again finds its place in the match', async () => {
    const store = new Map<string, string>();
    Object.assign(globalThis, { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } });
    try {
      const r = await room(['Zoé'], 7), { world, net, host, guests: [zoe], code } = r;
      await begin(r);
      await world.run(8000);
      // the page disappears without a word
      zoe.session = null;
      net.transports[1].close();
      const again = new Device(world, net, 'Une autre');
      again.hands = randomHands(5);
      await world.run(1500);
      await again.join(code);
      await world.run(3000);
      expect(again.lobby!.state.members.map((m) => m.name)).toEqual(['Léo', 'Zoé']);
      expect(again.session!.localControllers).toEqual([1]);
      expect(engineOf(host).controllers).toHaveLength(2);
      expect(Math.abs(again.session!.frame.tick - host.session!.frame.tick)).toBeLessThan(15);
      // the past is not told again
      expect(again.events.every((e) => e.tick > 400)).toBe(true);
      const late = { ...r, guests: [again] };
      await toTheEnd(late);
      expect(again.session!.result).toEqual(host.session!.result);
      expect(again.session!.stats).toEqual(host.session!.stats);
    } finally { Reflect.deleteProperty(globalThis, 'sessionStorage'); }
  }, 30000);

  it('the match goes on when the page of the host or of a guest is hidden', async () => {
    const r = await room(['Zoé'], 8), { world, host, guests: [zoe] } = r;
    await begin(r);
    await world.run(5000);
    host.hidden = true;
    const from = zoe.session!.frame.tick;
    await world.run(5000);
    expect(zoe.session!.frame.tick - from).toBeGreaterThan(285);
    expect(engineOf(host).controllers.map((c) => c.name)).toEqual(['Zoé']);
    expect(zoe.session!.net!.people[0].here).toBe(false);
    host.hidden = false;
    await world.run(1500);
    expect(engineOf(host).controllers.map((c) => c.name)).toEqual(['Léo', 'Zoé']);
    zoe.hidden = true;
    await world.run(3000);
    expect(engineOf(host).controllers.map((c) => c.name)).toEqual(['Léo']);
    zoe.hidden = false;
    await world.run(1500);
    expect(engineOf(host).controllers).toHaveLength(2);
    expect(zoe.session!.net!.quality).toBe('good');
    await toTheEnd(r);
    expect(zoe.session!.result).toEqual(host.session!.result);
  }, 30000);

  it('ends cleanly when the host leaves the room, with the score so far', async () => {
    const r = await room(['Zoé'], 9), { world, host, guests: [zoe] } = r;
    await begin(r);
    await world.run(45000);
    const score = host.session!.frame.teams.map((t) => t.score), goals = host.session!.stats.teams.map((t) => t.goals);
    expect(score[0] + score[1]).toBeGreaterThan(0);
    host.lobby!.leave();
    host.close();
    await world.run(1000);
    const { result, net, stats } = zoe.session!;
    expect(net).toMatchObject({ cut: true, notice: SAY.hostGone });
    expect(result!.score).toEqual(score);
    expect(stats.teams.map((t) => t.goals)).toEqual(goals);
    expect(zoe.lobby!.state).toMatchObject({ phase: 'closed', error: TEXTS.hostLeft });
  }, 30000);

  it('the host stops the match but stays in the room', async () => {
    const r = await room(['Zoé'], 10), { world, host, guests: [zoe] } = r;
    await begin(r);
    await world.run(6000);
    host.close();
    await world.run(500);
    expect(zoe.session!.net).toMatchObject({ cut: true, notice: SAY.matchStopped });
    expect(zoe.session!.result).not.toBeNull();
    expect(zoe.lobby!.state.phase).toBe('lobby');
    zoe.close();
    await begin(r);
    expect(zoe.session!.result).toBeNull();
    expect(zoe.sessions).toHaveLength(2);
  }, 30000);

  it('a guest leaves the match and comes back into it; a friend arrives and watches', async () => {
    const r = await room(['Zoé'], 11), { world, net, host, guests: [zoe], code } = r;
    await begin(r);
    await world.run(5000);
    zoe.close();
    await world.run(500);
    expect(engineOf(host).controllers.map((c) => c.name)).toEqual(['Léo']);
    expect(zoe.lobby!.state.phase).toBe('match');
    zoe.lobby!.resume!();
    await world.run(2500);
    expect(zoe.sessions).toHaveLength(2);
    expect(engineOf(host).controllers).toHaveLength(2);
    const max = new Device(world, net, 'Max');
    await max.join(code);
    await world.run(500);
    expect(max.session).toBeNull();
    expect(max.lobby!.state.phase).toBe('match');
    max.lobby!.resume!();
    await world.run(2000);
    expect(max.session!.localControllers).toEqual([]);
    await toTheEnd({ ...r, guests: [zoe, max] });
    expect(max.session!.result).toEqual(host.session!.result);
    expect(zoe.session!.result).toEqual(host.session!.result);
    expect(max.events.every((e) => e.tick > 300)).toBe(true);
  }, 30000);

  it('waits for a slow device, with a message, but not for ever', async () => {
    const r = await room(['Zoé', 'Max'], 12), { world, host, guests: [zoe, max] } = r;
    zoe.loading = 6000;
    max.loading = 1e9;
    await begin(r);
    await world.run(2000);
    expect(host.session!.net!.notice).toBe(SAY.waitingFor(['Zoé', 'Max']));
    expect(host.session!.frame.tick).toBe(0);
    await world.run(5000);
    expect(host.session!.net!.notice).toBe(SAY.waitingFor(['Max']));
    expect(zoe.session!.net!.notice).toBe(SAY.waitingFor(['Max']));
    await world.run(25000);
    expect(host.session!.frame.tick).toBeGreaterThan(60);
    expect(engineOf(host).controllers.map((c) => c.name)).toEqual(['Léo', 'Zoé']);
  }, 30000);
});

