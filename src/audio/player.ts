/** Plays one sound of the bank: level, pitch, place in the stereo picture, distance. Everything it creates disappears with the sound. */
import type { Bank } from './bank';
import { LEVEL } from './levels';
import { undb } from './mixer';

export interface PlayOptions {
  /** where the sound goes */
  to: AudioNode;
  /** part of the sound sent to the hall */
  send?: { to: AudioNode; amount: number };
  /** time of the context; now when absent */
  at?: number;
  /** dB relative to the usual level of the sound */
  gain?: number;
  /** speed of reading: 1 = original pitch */
  rate?: number;
  pan?: number;
  /** low pass (Hz): distance, bodies in front of the sound */
  cut?: number;
  variant?: number;
  /** shorter version: seconds, with a soft end */
  seconds?: number;
}

export interface Playing { until: number; gain: GainNode; stop(at?: number, fade?: number): void; }

export class Player {
  /** sounds that are being heard, for the polyphony limit */
  active = 0;

  constructor(private readonly ctx: BaseAudioContext, private readonly bank: Bank, private readonly random: () => number, private readonly most = 36) {}

  play(name: string, o: PlayOptions): Playing | null {
    if (this.active >= this.most) return null;
    const sound = this.bank.sound(name, this.random, o.variant);
    if (!sound) return null;
    const { ctx } = this;
    const at = Math.max(ctx.currentTime, o.at ?? 0), rate = o.rate ?? 1;
    const seconds = Math.min(sound.seconds, o.seconds ?? Infinity);
    const source = ctx.createBufferSource();
    source.buffer = sound.buffer;
    source.playbackRate.value = rate;
    const gain = ctx.createGain();
    const level = undb((LEVEL[name] ?? -24) - sound.loud + (o.gain ?? 0));
    gain.gain.value = level;
    const nodes: AudioNode[] = [source, gain];
    let tail: AudioNode = source.connect(gain);
    if (o.cut && o.cut < 16000) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.cut;
      f.Q.value = 0.5;
      tail = tail.connect(f);
      nodes.push(f);
    }
    if (o.send && o.send.amount > 0) {
      const s = ctx.createGain();
      s.gain.value = o.send.amount;
      tail.connect(s).connect(o.send.to);
      nodes.push(s);
    }
    if (o.pan !== undefined && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, o.pan));
      tail = tail.connect(p);
      nodes.push(p);
    }
    tail.connect(o.to);
    const until = at + seconds / rate;
    if (seconds < sound.seconds) {
      gain.gain.setValueAtTime(level, until - 0.06);
      gain.gain.linearRampToValueAtTime(0, until);
    }
    source.start(at, sound.start, seconds);
    this.active++;
    source.onended = () => { this.active--; for (const n of nodes) n.disconnect(); };
    return {
      until, gain,
      stop(when = 0, fade = 0.15) {
        const t = Math.max(ctx.currentTime, when);
        if (t >= until) return;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setTargetAtTime(0, t, fade / 3);
        source.stop(t + fade * 1.6);
      },
    };
  }
}

/** Looping bed: two readers of the same file at slightly different speeds and places, so that the ear never finds the loop. */
export class BedLoop {
  readonly gain: GainNode;
  private readonly sources: AudioBufferSourceNode[] = [];
  private readonly drift: GainNode[] = [];
  private readonly swap: AudioNode[] = [];
  private readonly level: number;

  constructor(private readonly ctx: BaseAudioContext, buffer: AudioBuffer, start: number, end: number, loud: number, target: number, to: AudioNode, private readonly random: () => number, voices = 2) {
    this.level = undb(target - loud) / Math.sqrt(voices);
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(to);
    for (let i = 0; i < voices; i++) {
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.loop = true;
      s.loopStart = start;
      s.loopEnd = end;
      s.playbackRate.value = voices === 1 ? 1 : i ? 1.031 : 0.973;
      const g = ctx.createGain();
      g.gain.value = 1;
      s.connect(g);
      if (i % 2 && buffer.numberOfChannels === 2) { // the second reader looks at the hall from the other side
        const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
        g.connect(split);
        split.connect(merge, 0, 1);
        split.connect(merge, 1, 0);
        merge.connect(this.gain);
        this.swap.push(split, merge);
      } else g.connect(this.gain);
      s.start(ctx.currentTime, voices === 1 ? start : start + random() * (end - start));
      this.sources.push(s);
      this.drift.push(g);
    }
  }

  /** `db` = 0: full level of the bed; under -46 it is silent */
  set(db: number, tau: number): void {
    this.gain.gain.setTargetAtTime(db < -46 ? 0 : this.level * undb(db), this.ctx.currentTime, tau);
  }

  /** small independent swells of the two readers; called once in a while */
  wander(tau = 1.6): void {
    for (const g of this.drift) g.gain.setTargetAtTime(undb((this.random() - 0.5) * 5), this.ctx.currentTime, tau);
  }

  stop(fade = 0.6): void {
    const t = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setTargetAtTime(0, t, fade / 3);
    const last = this.sources[0];
    for (const s of this.sources) s.stop(t + fade * 1.6);
    last.onended = () => { for (const n of [this.gain, ...this.sources, ...this.drift, ...this.swap]) n.disconnect(); };
  }
}
