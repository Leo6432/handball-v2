/**
 * Sounds of public/assets/audio, made by tools/audio/build.py.
 *
 * An MP3 decoder may add or remove a few milliseconds at the start of a file, differently in every browser. Loops do not care:
 * they are written with a periodic margin, any window of one exact period is seamless. Sprites start with a short pulse: its place
 * in the decoded samples gives the shift of all the sounds of the file.
 */

interface LoopEntry { file: string; start: number; end: number; loud: number; }
/** [start, seconds, loudness in LUFS] */
type Take = [number, number, number];
interface SpriteEntry { file: string; sync: number; sounds: Record<string, Take[]>; }
export interface Manifest { version: number; loops: Record<string, LoopEntry>; sprites: Record<string, SpriteEntry>; }

export interface Sound { buffer: AudioBuffer; start: number; seconds: number; loud: number; }
export interface Loop { buffer: AudioBuffer; start: number; end: number; loud: number; }

/** seconds searched for the synchronisation pulse */
const SYNC_WINDOW = 0.13;

/** time (s) of the strongest sample at the beginning of the buffer */
export function findSync(samples: Float32Array, rate: number): number {
  const n = Math.min(samples.length, Math.round(SYNC_WINDOW * rate));
  let best = 0, at = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.abs(samples[i]);
    if (v > best) { best = v; at = i; }
  }
  return best > 0.2 ? at / rate : -1;
}

export type Fetcher = (file: string) => Promise<ArrayBuffer>;

const fromPage: Fetcher = async (file) => {
  const res = await fetch(new URL(`assets/audio/${file}`, document.baseURI));
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  return res.arrayBuffer();
};

export class Bank {
  private manifest: Promise<Manifest> | null = null;
  private readonly files = new Map<string, Promise<void>>();
  private readonly loops = new Map<string, Loop>();
  private readonly sounds = new Map<string, Sound[]>();
  /** last variant played of each sound */
  private readonly last = new Map<string, number>();

  /** `decoder`: a context at the wanted sample rate (32 kHz is enough for the hall and saves a third of the memory) */
  constructor(private readonly decoder: BaseAudioContext, private readonly get: Fetcher = fromPage) {}

  /** loads loops and sprites by name; a file that cannot be read stays silent and is tried again by the next call */
  async load(...names: string[]): Promise<void> {
    this.manifest ??= this.get('manifest.json').then((b) => JSON.parse(new TextDecoder().decode(b)) as Manifest);
    let m: Manifest;
    try { m = await this.manifest; } catch { this.manifest = null; return; }
    await Promise.all(names.map((name) => {
      let job = this.files.get(name);
      if (!job) {
        job = this.read(m, name).catch(() => { this.files.delete(name); });
        this.files.set(name, job);
      }
      return job;
    }));
  }

  private async read(m: Manifest, name: string): Promise<void> {
    const loop = m.loops[name], sprite = m.sprites[name];
    if (!loop && !sprite) return;
    const data = await this.get((loop ?? sprite).file);
    // the callback form also works in the oldest Safari
    const buffer = await new Promise<AudioBuffer>((ok, ko) => { this.decoder.decodeAudioData(data, ok, ko)?.catch(ko); });
    if (loop) {
      if (this.files.has(name)) this.loops.set(name, { buffer, start: loop.start, end: loop.end, loud: loop.loud });
      return;
    }
    const at = findSync(buffer.getChannelData(0), buffer.sampleRate);
    const shift = at < 0 ? 0 : at - sprite.sync;
    for (const [sound, takes] of Object.entries(sprite.sounds)) {
      this.sounds.set(sound, takes.map(([start, seconds, loud]) => ({ buffer, start: Math.max(0, start + shift), seconds, loud })));
    }
  }

  loop(name: string): Loop | undefined { return this.loops.get(name); }

  /** a variant different from the last one, or the given one */
  sound(name: string, random: () => number, variant?: number): Sound | undefined {
    const list = this.sounds.get(name);
    if (!list) return undefined;
    if (variant !== undefined) return list[variant % list.length];
    let i = Math.floor(random() * list.length);
    if (list.length > 1 && i === this.last.get(name)) i = (i + 1 + Math.floor(random() * (list.length - 1))) % list.length;
    this.last.set(name, i);
    return list[i];
  }

  names(): string[] { return [...this.sounds.keys()]; }
  count(name: string): number { return this.sounds.get(name)?.length ?? 0; }

  /** gives the memory of a loop back (the menu theme during a match) */
  release(name: string): void {
    this.files.delete(name);
    this.loops.delete(name);
  }
}
