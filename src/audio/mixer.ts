/**
 * Mixing desk: one bus per family of sounds, common reverberation of the hall, limiter.
 *
 *   beds, reactions ─► crowd ─┐                       (the reverberation of the public is already in the files)
 *   court ─► effects ─────────┤
 *      └─► send ─► hall ──────┼─► match (pause) ─┐
 *   pa ─► loudspeakers ───────┘                  ├─► master ─► limiter ─► soft clip ─► output
 *   music, ui ───────────────────────────────────┘
 */
import type { Settings } from '../shared/contracts';

export const undb = (d: number) => 10 ** (d / 20);

/** position of a slider to gain: 0.8 (default) = as mixed, 1 = +4 dB, 0.5 = -8 dB, 0 = silence */
export const sliderGain = (v: number) => (Math.max(0, Math.min(1, v)) / 0.8) ** 2;

/** change of a parameter without a click: exponential approach that lasts about three times `tau` */
export function glide(p: AudioParam, value: number, at: number, tau: number): void {
  p.setTargetAtTime(value, at, tau);
}

/** exact line below 0.75, then a curve that never reaches 1: what the limiter lets through cannot crackle */
function softClip(): Float32Array<ArrayBuffer> {
  const n = 4097, knee = 0.75, top = 0.97;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 2; // the shaper receives half of the signal: range -2..2
    const a = Math.abs(x);
    curve[i] = Math.sign(x) * (a < knee ? a : knee + (top - knee) * Math.tanh((a - knee) / (top - knee)));
  }
  return curve;
}

const LIMIT = { threshold: -5, knee: 3, ratio: 20 };

export class Mixer {
  readonly beds: GainNode;
  readonly reactions: GainNode;
  readonly court: GainNode;
  readonly send: GainNode;
  readonly pa: GainNode;
  readonly music: GainNode;
  readonly ui: GainNode;

  private readonly crowd: GainNode;
  private readonly talk: GainNode;
  private readonly effects: GainNode;
  private readonly effectsWet: GainNode;
  private readonly speakers: GainNode;
  private readonly match: GainNode;
  private readonly wall: BiquadFilterNode;
  private readonly master: GainNode;
  private readonly hall: ConvolverNode;
  private readonly nodes: AudioNode[] = [];

  constructor(readonly ctx: BaseAudioContext, output: AudioNode = ctx.destination) {
    const gain = (value = 1) => { const g = ctx.createGain(); g.gain.value = value; this.nodes.push(g); return g; };
    this.master = gain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = LIMIT.threshold; limiter.knee.value = LIMIT.knee; limiter.ratio.value = LIMIT.ratio;
    limiter.attack.value = 0.002; limiter.release.value = 0.14;
    // browsers add a make-up gain of (full scale gain)^-0.6: it is taken back here, together with the range of the soft clip
    const makeUp = -0.6 * (LIMIT.threshold * (1 - 1 / LIMIT.ratio));
    const back = gain(undb(-makeUp) / 2);
    const clip = ctx.createWaveShaper();
    clip.curve = softClip();
    this.master.connect(limiter).connect(back).connect(clip).connect(output);
    this.nodes.push(limiter, clip);

    this.match = gain();
    // closed door between the player and the hall when the game is paused
    this.wall = ctx.createBiquadFilter();
    this.wall.type = 'lowpass';
    this.wall.frequency.value = 20000;
    this.wall.Q.value = 0.4;
    this.nodes.push(this.wall);
    this.match.connect(this.wall).connect(this.master);

    this.talk = gain();
    this.crowd = gain();
    this.beds = gain();
    this.reactions = gain();
    this.beds.connect(this.crowd);
    this.reactions.connect(this.crowd);
    this.crowd.connect(this.talk).connect(this.match);

    this.effects = gain();
    this.court = gain();
    this.court.connect(this.effects).connect(this.match);
    this.effectsWet = gain();
    this.send = gain();
    this.hall = ctx.createConvolver();
    this.hall.normalize = false;
    this.nodes.push(this.hall);
    this.send.connect(this.hall).connect(this.effectsWet).connect(this.match);

    // loudspeakers under the roof: no bass, no treble, a lot of hall
    this.pa = gain();
    this.speakers = gain();
    const low = ctx.createBiquadFilter(), high = ctx.createBiquadFilter(), presence = ctx.createBiquadFilter();
    low.type = 'highpass'; low.frequency.value = 170;
    high.type = 'lowpass'; high.frequency.value = 5200;
    presence.type = 'peaking'; presence.frequency.value = 1700; presence.Q.value = 0.8; presence.gain.value = 4;
    this.nodes.push(low, high, presence);
    this.pa.connect(low).connect(presence).connect(high).connect(this.speakers);
    this.speakers.connect(this.match);
    const speakersWet = gain(0.55);
    this.speakers.connect(speakersWet).connect(this.hall);

    this.music = gain();
    this.ui = gain();
    this.music.connect(this.master);
    this.ui.connect(this.master);
  }

  /** impulse response of the hall, cut shorter on small devices */
  setImpulse(source: AudioBuffer, start: number, seconds: number): void {
    const rate = this.ctx.sampleRate, n = Math.floor(seconds * rate);
    const ir = this.ctx.createBuffer(2, n, rate);
    for (let c = 0; c < 2; c++) {
      const from = source.getChannelData(Math.min(c, source.numberOfChannels - 1)), to = ir.getChannelData(c);
      const k = source.sampleRate / rate;
      for (let i = 0; i < n; i++) {
        const p = start * source.sampleRate + i * k, a = Math.floor(p), f = p - a;
        to[i] = (from[a] ?? 0) * (1 - f) + (from[a + 1] ?? 0) * f;
      }
      const tail = Math.floor(n * 0.35);
      for (let i = 0; i < tail; i++) to[n - 1 - i] *= Math.sin(((i / tail) * Math.PI) / 2) ** 2;
    }
    // constant energy: the amount of reverberation is chosen by the sends
    let energy = 0;
    for (let c = 0; c < 2; c++) for (const v of ir.getChannelData(c)) energy += v * v;
    const g = energy > 0 ? 1 / Math.sqrt(energy / 2) : 0;
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < n; i++) d[i] *= g; }
    this.hall.buffer = ir;
  }

  setVolumes(v: Settings['volumes'], tau = 0.05): void {
    const t = this.ctx.currentTime;
    glide(this.master.gain, sliderGain(v.master), t, tau);
    glide(this.crowd.gain, sliderGain(v.crowd), t, tau);
    glide(this.effects.gain, sliderGain(v.effects), t, tau);
    glide(this.effectsWet.gain, sliderGain(v.effects), t, tau);
    glide(this.ui.gain, sliderGain(v.effects), t, tau);
    glide(this.music.gain, sliderGain(v.music), t, tau);
    glide(this.speakers.gain, sliderGain(Math.min(1, v.music * 1.3)), t, tau);
  }

  /** the public makes room for the commentator */
  duck(on: boolean): void {
    const t = this.ctx.currentTime;
    glide(this.talk.gain, on ? undb(-5) : 1, t, on ? 0.07 : 0.35);
  }

  setPaused(on: boolean): void {
    const t = this.ctx.currentTime;
    glide(this.match.gain, on ? undb(-13) : 1, t, on ? 0.12 : 0.25);
    glide(this.wall.frequency, on ? 520 : 20000, t, on ? 0.1 : 0.3);
  }

  /** the court is further away during a replay */
  setReplay(on: boolean): void {
    glide(this.court.gain, on ? undb(-10) : 1, this.ctx.currentTime, 0.12);
  }

  dispose(): void { for (const n of this.nodes) n.disconnect(); }
}
