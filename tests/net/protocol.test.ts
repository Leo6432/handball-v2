import { describe, expect, it } from 'vitest';
import { cloneFrame, createFrame } from '../../src/shared/frame';
import { wrapAngle } from '../../src/shared/math';
import { Rng } from '../../src/shared/rng';
import { Btn } from '../../src/shared/types';
import type { FrameState, MatchEvent, PlayerInput } from '../../src/shared/types';
import { BitReader, BitWriter, fromBase64, toBase64 } from '../../src/net/bits';
import {
  KIND, MAX_PACKET, MatchCodec, decodeInput, decodeSnapshot, encodeInput, encodeSnapshot, quantiseInput,
} from '../../src/net/protocol';
import { StatsCodec, emptyStats } from '../../src/net/stats';
import { sampleConfig } from '../fixtures/sample';
import { StandInMatch } from './standin';

const controllers = [
  { id: 0, side: 0 as const, name: 'Léo', assist: 1 as const },
  { id: 1, side: 1 as const, name: 'Zoé', assist: 1 as const },
];
const config = () => sampleConfig({ controllers, halfSeconds: 60, seed: 5 });

/* Plain comparisons: hundreds of thousands of them, far too many for expect(). */
function same(what: string, tick: number, a: readonly unknown[], b: readonly unknown[]): void {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) throw new Error(`${what}[${i}] at tick ${tick}: ${String(a[i])} became ${String(b[i])}`);
}
function near(what: string, tick: number, a: number, b: number, tolerance: number): void {
  if (!(Math.abs(a - b) <= tolerance)) throw new Error(`${what} at tick ${tick}: ${a} became ${b}`);
}

/** compares two frames with the precision promised by the protocol */
export function expectSameFrame(a: FrameState, b: FrameState): void {
  const t = a.tick;
  same('frame', t, [a.tick, a.phase, a.possession, a.passive, a.clock.period, a.clock.running, a.spot === null, a.controlled.length],
    [b.tick, b.phase, b.possession, b.passive, b.clock.period, b.clock.running, b.spot === null, b.controlled.length]);
  near('phaseT', t, a.phaseT, b.phaseT, 0.011);
  near('clock', t, a.clock.seconds, b.clock.seconds, 0.006);
  same('controlled', t, a.controlled, b.controlled);
  a.charge.forEach((c, i) => near('charge', t, c, b.charge[i], 0.005));
  a.aim.forEach((m, i) => {
    same('aim', t, [m === null], [b.aim[i] === null]);
    if (m) { near('aim z', t, m[0], b.aim[i]![0], 0.006); near('aim y', t, m[1], b.aim[i]![1], 0.006); }
  });
  if (a.spot) { near('spot', t, a.spot.x, b.spot!.x, 0.003); near('spot', t, a.spot.z, b.spot!.z, 0.003); }
  a.teams.forEach((x, i) => {
    const y = b.teams[i], facts = (v: typeof x) => [v.score, v.dir, v.timeoutsLeft, v.yellows, v.emptyGoal, v.tactics.defence, v.tactics.play, v.tactics.sevenVsSix, v.suspensions.length];
    same('team', t, facts(x), facts(y));
    near('tempo', t, x.tactics.tempo, y.tactics.tempo, 0.0051); near('aggression', t, x.tactics.aggression, y.tactics.aggression, 0.0051);
    x.suspensions.forEach((s, k) => {
      same('suspension', t, [s.pid, s.num], [y.suspensions[k].pid, y.suspensions[k].num]);
      near('suspension', t, s.left, y.suspensions[k].left, 0.051);
    });
  });
  for (const k of ['x', 'y', 'z'] as const) near(`ball.${k}`, t, a.ball[k], b.ball[k], 0.0026);
  for (const k of ['vx', 'vy', 'vz'] as const) near(`ball.${k}`, t, a.ball[k], b.ball[k], 0.026);
  for (const k of ['sx', 'sy', 'sz'] as const) near(`ball.${k}`, t, a.ball[k], b.ball[k], 0.51);
  same('ball', t, [a.ball.state, a.ball.owner, a.ball.shot], [b.ball.state, b.ball.owner, b.ball.shot]);
  a.players.forEach((p, i) => {
    const q = b.players[i];
    same('player', t, [p.slot, p.side, p.pid, p.num, p.pos, p.on], [q.slot, q.side, q.pid, q.num, q.pos, q.on]);
    if (!p.on) return;
    same('player state', t, [p.stance, p.act, p.act ? p.actVar : 0, p.hand, p.ball, p.contact, p.human], [q.stance, q.act, q.actVar, q.hand, q.ball, q.contact, q.human]);
    near('x', t, p.x, q.x, 0.0026); near('y', t, p.y, q.y, 0.0026); near('z', t, p.z, q.z, 0.0026);
    for (const k of ['vx', 'vz', 'wx', 'wz'] as const) near(k, t, p[k], q[k], 0.026);
    near('yaw', t, wrapAngle(p.yaw - q.yaw), 0, Math.PI / 512 + 1e-6);
    near('stamina', t, p.stamina, q.stamina, 0.005);
    near('dribble', t, p.dribble, q.dribble, 1 / 64 + 1e-9);
    near('lx', t, p.lx, q.lx, 0.031); near('ly', t, p.ly, q.ly, 0.031); near('lz', t, p.lz, q.lz, 0.031);
    if (!p.act) return;
    near('actT', t, p.actT, q.actT, 0.0026); near('actKey', t, p.actKey, q.actKey, 0.0026); near('actDur', t, p.actDur, q.actDur, 0.0026);
    near('tx', t, p.tx, q.tx, 0.0026); near('ty', t, p.ty, q.ty, 0.0051); near('tz', t, p.tz, q.tz, 0.0026);
  });
  a.referees.forEach((p, i) => {
    const q = b.referees[i];
    same('referee', t, [p.act], [q.act]);
    near('referee x', t, p.x, q.x, 0.0026); near('referee z', t, p.z, q.z, 0.0026); near('referee vx', t, p.vx, q.vx, 0.026); near('referee arg', t, p.arg, q.arg, 0.0051);
    near('referee yaw', t, wrapAngle(p.yaw - q.yaw), 0, Math.PI / 512 + 1e-6);
    if (p.act) { near('referee actT', t, p.actT, q.actT, 0.0026); near('referee actDur', t, p.actDur, q.actDur, 0.0026); }
  });
}

function sameData(what: string, tick: number, a: unknown, b: unknown): void {
  if (typeof a === 'number' && typeof b === 'number') { near(what, tick, a, b, 1e-6 * Math.max(1, Math.abs(a))); return; }
  if (a === null || typeof a !== 'object') { same(what, tick, [a], [b]); return; }
  const x = Object.entries(a).filter(([, v]) => v !== undefined), y = b as Record<string, unknown>;
  same(what, tick, [x.length, Array.isArray(a)], [Object.keys(y).length, Array.isArray(b)]);
  for (const [k, v] of x) sameData(`${what}.${k}`, tick, v, y[k]);
}

export function expectSameEvent(a: MatchEvent, b: MatchEvent): void {
  same(a.type, a.tick, [a.type, a.tick, a.side, a.pid, a.other], [b.type, b.tick, b.side, b.pid, b.other]);
  for (const k of ['x', 'y', 'z', 'value'] as const) {
    if (a[k] === undefined) same(`${a.type}.${k}`, a.tick, [undefined], [b[k]]);
    else near(`${a.type}.${k}`, a.tick, a[k]!, b[k]!, 0.006);
  }
  sameData(`${a.type}.data`, a.tick, a.data, b.data);
}

describe('bits', () => {
  it('reads back what was written, whatever the sizes', () => {
    const rng = new Rng(3);
    const w = new BitWriter(4), log: [string, number | string, number][] = [];
    for (let i = 0; i < 4000; i++) {
      const n = 1 + rng.int(32), v = Math.floor(rng.next() * 2 ** n);
      switch (rng.int(6)) {
        case 0: w.bits(v, n); log.push(['bits', v, n]); break;
        case 1: w.uint(v * 1000, 4); log.push(['uint', v * 1000, 4]); break;
        case 2: w.int(-v, 7); log.push(['int', -v || 0, 7]); break;
        case 3: { const x = rng.chance(0.5) ? rng.gauss() * 1e5 : rng.int(9) - 4; w.exact(x); log.push(['exact', x, 0]); break; }
        case 4: w.text('é«’» ok'); log.push(['text', 'é«’» ok', 0]); break;
        default: w.flag(v % 2 === 0); log.push(['flag', v % 2 === 0 ? 1 : 0, 0]);
      }
    }
    const r = new BitReader(w.done());
    for (const [kind, v, n] of log) {
      const got = kind === 'bits' ? r.bits(n) : kind === 'uint' ? r.uint(n) : kind === 'int' ? r.int(n) : kind === 'exact' ? r.exact() : kind === 'text' ? r.text(99) : +r.flag();
      expect(got).toBe(v);
    }
  });

  it('forgets what comes after a rewind', () => {
    for (let start = 0; start < 20; start++) {
      const a = new BitWriter(2), b = new BitWriter(2);
      for (let i = 0; i < start; i++) { a.bits(1, 1); b.bits(1, 1); }
      const at = a.length;
      a.bits(0xffffffff, 32); a.bits(0xffffffff, 32);
      a.rewind(at);
      a.bits(5, 9); b.bits(5, 9);
      expect(a.done()).toEqual(b.done());
    }
  });

  it('refuses a short packet and a text that is too long', () => {
    const w = new BitWriter();
    w.text('abcdef');
    expect(() => new BitReader(w.done()).text(3)).toThrow(RangeError);
    expect(() => new BitReader(w.done().slice(0, 4)).text(99)).toThrow(RangeError);
  });

  it('base64 gives the same bytes back and refuses other characters', () => {
    const rng = new Rng(9);
    for (let n = 0; n < 70; n++) {
      const data = Uint8Array.from({ length: n }, () => rng.int(256));
      const text = toBase64(data);
      expect(text).toBe(btoa(String.fromCharCode(...data)).replace(/=+$/, ''));
      expect(fromBase64(text)).toEqual(data);
    }
    expect(fromBase64('ab<d')).toBeNull();
    expect(fromBase64('abcde')).toBeNull();
    expect(fromBase64('abcé')).toBeNull();
  });
});

describe('frames and events', () => {
  it('a whole match survives the trip within the promised precision, in few bytes', () => {
    const cfg = config(), match = new StandInMatch(cfg), codec = new MatchCodec(cfg);
    const out = createFrame(), seen = new Set<string>();
    let bytes = 0, most = 0, frames = 0, events = 0, eventBits = 0;
    while (!match.result) {
      match.step([]);
      const w = new BitWriter(900);
      codec.writeFrame(w, match.frame);
      const data = w.done();
      bytes += data.length; most = Math.max(most, data.length); frames++;
      codec.readFrame(new BitReader(data), out);
      expectSameFrame(match.frame, out);
      for (const e of match.drainEvents()) {
        const we = new BitWriter();
        codec.writeEvent(we, e, match.frame.tick + 3);
        events++; eventBits += we.length;
        expectSameEvent(e, codec.readEvent(new BitReader(we.done()), match.frame.tick + 3));
        seen.add(e.type);
      }
    }
    expect(frames).toBeGreaterThan(7000);
    expect(seen.size).toBeGreaterThan(24);
    console.log(`frame ${Math.round(bytes / frames)} bytes on average, ${most} at most; event ${(eventBits / events / 8).toFixed(1)} bytes (${events})`);
    expect(bytes / frames).toBeLessThan(450);
    expect(most).toBeLessThan(700);
  }, 30000);

  it('strange numbers never break a packet', () => {
    const cfg = config(), match = new StandInMatch(cfg), codec = new MatchCodec(cfg);
    const f = cloneFrame(match.frame);
    f.players[3].x = NaN; f.players[4].x = 1e9; f.players[5].vx = -Infinity; f.players[6].yaw = NaN; f.players[2].act = 4; f.players[2].actT = 99;
    f.ball.y = -3; f.ball.vx = 400; f.players[1].pid = 'inconnu'; f.controlled = [-1, 99]; f.phaseT = NaN;
    const w = new BitWriter();
    codec.writeFrame(w, f);
    const out = codec.readFrame(new BitReader(w.done()), createFrame());
    for (const p of out.players) for (const k of ['x', 'z', 'vx', 'yaw', 'actT'] as const) expect(Number.isFinite(p[k])).toBe(true);
    expect(out.players[4].x).toBeCloseTo(40.955, 2);
    expect(out.ball.y).toBe(0);
    expect(out.players[1].pid).toBe('');
    expect(out.controlled).toEqual([-1, 13]);
  });

  it('snapshots carry the oldest unconfirmed events first and never exceed one packet', () => {
    const cfg = config(), match = new StandInMatch(cfg), codec = new MatchCodec(cfg);
    const log: MatchEvent[] = [];
    while (log.length < 300 && !match.result) { match.step([]); log.push(...match.drainEvents()); }
    expect(log.length).toBeGreaterThanOrEqual(300);
    const echoes = [{ guest: 2, seq: 4211, waiting: 3, sent: 65001, held: 12 }];
    let next = 0, packets = 0;
    while (next < log.length) {
      const data = encodeSnapshot(codec, 7, 300, 123456, echoes, match.frame, next, log.slice(next));
      expect(data.length).toBeLessThanOrEqual(MAX_PACKET);
      const s = decodeSnapshot(codec, data, 7, createFrame())!;
      expect(s.firstEvent).toBe(next);
      expect(s.echoes).toEqual(echoes);
      expect([s.time, s.count]).toEqual([123456 & 0xffff, 300 & 255]);
      s.events.forEach((e, i) => expectSameEvent(log[next + i], e));
      expect(s.events.length).toBeGreaterThan(20);
      next += s.events.length;
      packets++;
    }
    expect(packets).toBeLessThan(12);
    // a packet of the previous match is ignored
    expect(decodeSnapshot(codec, encodeSnapshot(codec, 6, 0, 0, [], match.frame, 0, []), 7, createFrame())).toBeNull();
  });

  it('damaged packets throw or give a valid frame, never a crash or an endless loop', () => {
    const cfg = config(), match = new StandInMatch(cfg), codec = new MatchCodec(cfg), stats = new StatsCodec(cfg, codec);
    const rng = new Rng(77);
    for (let i = 0; i < 400; i++) match.step([]);
    const good = [
      encodeSnapshot(codec, 1, 9, 5, [], match.frame, 0, match.drainEvents().slice(0, 30)),
      encodeInput(1, { sent: 1, echo: 2, held: 3, events: 4, away: false, seq: 50, samples: [{ mx: 1, mz: 0, aimSide: 0, aimHigh: 0, btn: 3 }] }),
      stats.encode(1, 400, stats.nothing(), stats.flatten(match.stats), match.stats.timeline)!,
    ];
    let refused = 0;
    for (let n = 0; n < 6000; n++) {
      const data = rng.pick(good).slice();
      for (let k = 0; k <= rng.int(6); k++) data[2 + rng.int(data.length - 2)] = rng.int(256);
      const cut = rng.chance(0.3) ? data.slice(0, rng.int(data.length)) : data;
      try {
        if (cut[0] === KIND.snapshot) {
          const s = decodeSnapshot(codec, cut, 1, createFrame());
          for (const p of s!.frame.players) expect(Math.abs(p.x) + Math.abs(p.z) + p.act).toBeLessThan(200);
        } else if (cut[0] === KIND.input) {
          for (const s of decodeInput(cut, 1)!.samples) expect(Math.hypot(s.mx, s.mz)).toBeLessThanOrEqual(1);
        } else stats.decode(cut, 1, stats.nothing());
      } catch (e) {
        expect(e).toBeInstanceOf(RangeError);
        refused++;
      }
    }
    expect(refused).toBeGreaterThan(500);
  });
});

describe('inputs', () => {
  it('fifteen samples travel in a few bytes and come back identical', () => {
    const rng = new Rng(4);
    let steady = 0, moving = 0;
    for (let n = 0; n < 500; n++) {
      const analog = n % 2 === 1;
      let s: PlayerInput = quantiseInput({ mx: rng.range(-1, 1), mz: rng.range(-1, 1), aimSide: 0, aimHigh: 0, btn: 0 });
      const samples = Array.from({ length: 15 }, () => {
        if (analog || rng.chance(0.1)) s = quantiseInput({ mx: rng.range(-1, 1), mz: rng.range(-1, 1), aimSide: rng.chance(0.2) ? rng.range(-1, 1) : 0, aimHigh: 0, btn: rng.chance(0.5) ? Btn.Shoot | Btn.Sprint : 0 });
        return s;
      });
      const p = { sent: rng.int(65536), echo: rng.chance(0.5) ? rng.int(65536) : -1, held: 0, events: rng.int(20000), away: rng.chance(0.1), seq: rng.int(300000), samples };
      const data = encodeInput(3, p);
      if (analog) moving = Math.max(moving, data.length); else steady = Math.max(steady, data.length);
      expect(decodeInput(data, 3)).toEqual(p);
    }
    console.log(`inputs: ${steady} bytes at most with a keyboard, ${moving} with a stick that never stops`);
    expect(moving).toBeLessThan(110);
  });

  it('a cheater cannot push the stick further than its edge', () => {
    const q = quantiseInput({ mx: 40, mz: -30, aimSide: 9, aimHigh: NaN, btn: 0xffff });
    expect(Math.hypot(q.mx, q.mz)).toBeLessThanOrEqual(1);
    expect(quantiseInput(q)).toEqual(q);
    expect(q).toMatchObject({ aimSide: 1, aimHigh: 0, btn: 255 });
  });
});

describe('statistics', () => {
  it('differences rebuild the statistics, and the final result is exactly the same', () => {
    const cfg = config(), match = new StandInMatch(cfg), codec = new MatchCodec(cfg), stats = new StatsCodec(cfg, codec);
    const guest = emptyStats(cfg), base = stats.nothing();
    let sent = stats.nothing(), bytes = 0, messages = 0;
    while (!match.result) {
      match.step([]);
      if (match.frame.tick % 120 !== 0) continue;
      const now = stats.flatten(match.stats), data = stats.encode(9, match.frame.tick, sent, now, match.stats.timeline);
      sent = now;
      if (!data) continue;
      bytes += data.length; messages++;
      const got = stats.decode(data, 9, base)!;
      stats.apply(got.numbers, got.from, got.goals, guest);
      for (const [pid, p] of Object.entries(match.stats.players)) {
        const q = guest.players[pid];
        expect([q.goals, q.shots, q.saves, q.twoMin, q.yellow]).toEqual([p.goals, p.shots, p.saves, p.twoMin, p.yellow]);
        expect(Math.abs(q.time - p.time)).toBeLessThan(0.51);
        expect(Math.abs(q.note - p.note)).toBeLessThan(0.051);
      }
      expect(guest.timeline.map((g) => [g.score, g.pid])).toEqual(match.stats.timeline.map((g) => [g.score, g.pid]));
      expect(guest.teams[0].byZone.six).toEqual(match.stats.teams[0].byZone.six);
    }
    const data = stats.encodeResult(9, match.frame.tick, match.result);
    console.log(`statistics: ${Math.round(bytes / messages)} bytes per message; final result ${data.length} bytes`);
    expect(stats.decodeResult(data, 9)!.result).toEqual(match.result);
    expect(stats.decodeResult(data, 8)).toBeNull();
    expect(data.length).toBeLessThan(3000);
  });
});
