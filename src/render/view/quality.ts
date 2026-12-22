/**
 * Choice of the quality level and dynamic resolution. The aim is a constant number of images per second: the resolution moves in small
 * steps, comes back carefully, and gives up when the graphics card is not what slows the game down.
 */
import type { Quality } from '../../shared/contracts';
import { clamp } from '../../shared/math';

export const QUALITY_ORDER: readonly Quality[] = ['low', 'medium', 'high', 'ultra'];

export interface DeviceInfoForQuality {
  /** name of the graphics card as given by WebGL, '' when the browser hides it */
  gpu: string;
  mobile: boolean;
  /** gigabytes, 0 = unknown */
  memory: number;
  cores: number;
  /** real pixels of the screen */
  pixels: number;
}

/** starting level for a device that was never measured */
export function guessQuality(d: DeviceInfoForQuality): Quality {
  const gpu = d.gpu.toLowerCase();
  const has = (r: RegExp) => r.test(gpu);
  if (has(/swiftshader|llvmpipe|softpipe|basic render|software/)) return 'low';
  if (d.mobile || has(/adreno|mali|powervr|xclipse|immortalis/)) {
    const adreno = /adreno[^0-9]*(\d{3})/.exec(gpu);
    if (adreno) return +adreno[1] >= 730 || (+adreno[1] >= 640 && +adreno[1] < 700) ? 'medium' : 'low';
    if (has(/immortalis|mali-g(7[1-9]|7[1-9]\d|6[1-9]5)/)) return 'medium';
    if (has(/xclipse/)) return 'medium';
    if (has(/apple/)) return d.cores >= 6 || d.cores === 0 ? 'medium' : 'low';
    return 'low';
  }
  if (has(/nvidia|geforce|quadro|rtx|gtx/)) {
    const m = /(?:rtx|gtx|geforce|gt)[^0-9]*(\d{3,4})/.exec(gpu);
    const n = m ? +m[1] : 0;
    if (has(/rtx/) || n >= 1060 || (n >= 970 && n < 1000)) return 'high';
    return n >= 950 || n === 0 ? 'medium' : 'low';
  }
  if (has(/apple m\d|apple gpu|apple/)) return 'high';
  if (has(/radeon/)) return has(/rx\s?(4[78]0|5[5-9]0|5\d{3}|6\d{3}|7\d{3}|8\d{3}|9\d{3})|radeon pro|vega (56|64)/) ? 'high' : 'medium';
  if (has(/arc/)) return 'high';
  if (has(/iris|uhd/)) return 'medium';
  if (has(/intel/)) return 'low';
  // hidden name: the number of cores and the memory of the machine are the only hints
  if (d.cores >= 8 && (d.memory === 0 || d.memory >= 8)) return 'high';
  return d.cores >= 4 ? 'medium' : 'low';
}

/** limits of the resolution of each level: pixels per CSS pixel, and total number of pixels */
const LIMITS: Record<Quality, { ratio: number; pixels: number; least: number }> = {
  low: { ratio: 1, pixels: 1.0e6, least: 0.6 },
  medium: { ratio: 1.35, pixels: 1.75e6, least: 0.62 },
  high: { ratio: 1.6, pixels: 2.9e6, least: 0.62 },
  ultra: { ratio: 2, pixels: 4.8e6, least: 0.6 },
};

/** resolution of a level on a canvas, before the dynamic scale */
export function baseRatio(q: Quality, width: number, height: number, deviceRatio: number): number {
  const l = LIMITS[q];
  const most = Math.sqrt(l.pixels / Math.max(1, width * height));
  return clamp(Math.min(deviceRatio, l.ratio), 0.4, Math.max(0.4, most));
}

/** images measured before a decision */
const WINDOW = 40;
const STEP = 0.94;

export type Advice = 'none' | 'resolution' | 'lowerQuality';

export class Governor {
  /** factor applied to the resolution of the level, 0.6 .. 1 */
  scale = 1;
  private readonly times: number[] = [];
  private wait = 1.5;
  /** time to stay calm before a try upwards; doubles after each failure */
  private patience = 5;
  private calm = 0;
  private tried = false;
  /** mean time of the last slow window, 0 = the pace was held */
  private before = 0;
  /** steps down in a row that did not make the images faster, and the scale before the first of them */
  private useless = 0;
  private trusted = 1;
  /** the processor is the limit: the resolution stays, for this time */
  private leave = 0;
  private slowTime = 0;
  least = 0.6;

  /** `target` = wanted seconds per image */
  constructor(public target = 1 / 60) {}

  reset(quality: Quality): void {
    this.scale = 1; this.times.length = 0; this.wait = 1.5; this.patience = 5; this.calm = 0; this.tried = false;
    this.before = 0; this.useless = 0; this.trusted = 1; this.leave = 0; this.slowTime = 0;
    this.least = LIMITS[quality].least;
  }

  /** ignores the next images: loading, change of size, return of a hidden page */
  pause(seconds: number): void { this.times.length = 0; this.wait = Math.max(this.wait, seconds); }

  /**
   * To call with the real time between two images. `gpu` = measured time of the graphics card in seconds, when the browser gives it.
   * Returns 'resolution' when `scale` changed, 'lowerQuality' when even the smallest resolution is too slow for a long time.
   */
  update(dt: number, gpu = 0): Advice {
    if (dt <= 0 || dt > 0.25) return 'none';
    if (this.wait > 0) { this.wait -= dt; return 'none'; }
    this.times.push(dt);
    if (this.times.length < WINDOW) return 'none';
    // the slowest images are accidents (garbage collection, sound): the middle of the distribution decides
    const sorted = this.times.slice().sort((a, b) => a - b);
    this.times.length = 0;
    const kept = sorted.slice(2, Math.floor(WINDOW * 0.9));
    const mean = kept.reduce((s, v) => s + v, 0) / kept.length;
    const slow = mean > this.target * 1.12;

    if (slow) {
      this.calm = 0;
      if (this.tried) { this.patience = Math.min(80, this.patience * 2); this.tried = false; }
      this.slowTime += WINDOW * mean;
      this.leave = Math.max(0, this.leave - WINDOW * mean);
      const stuck = this.leave > 0 || this.scale <= this.least + 1e-3;
      if (stuck && this.slowTime > 6 && mean > this.target * 1.3) { this.slowTime = 0; this.before = 0; this.useless = 0; this.leave = 0; return 'lowerQuality'; }
      if (stuck) return 'none';
      // fewer pixels did not help twice: the processor is the limit, not the graphics card. A sharp picture comes back
      if (this.before && mean > this.before * 0.985) this.useless++; else { this.useless = 0; this.trusted = this.scale; }
      this.before = mean;
      this.wait = 0.35;
      if (this.useless >= 2) { this.useless = 0; this.before = 0; this.leave = 25; this.scale = this.trusted; return 'resolution'; }
      this.scale = Math.max(this.least, this.scale * clamp(Math.sqrt(this.target / mean), 0.88, STEP));
      return 'resolution';
    }

    this.before = 0; this.useless = 0; this.leave = 0; this.slowTime = Math.max(0, this.slowTime - WINDOW * mean);
    this.calm += WINDOW * mean;
    if (this.tried && this.calm > 3) this.tried = false;
    const room = gpu > 0 ? gpu < this.target * 0.72 : this.calm > this.patience;
    if (this.scale < 1 && room && this.calm > 2) {
      this.scale = Math.min(1, this.scale / STEP);
      this.calm = 0; this.tried = true; this.wait = 0.35;
      return 'resolution';
    }
    return 'none';
  }
}

/** measures the time of the graphics card where the browser allows it (Chrome on a computer) */
export class GpuClock {
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private readonly waiting: WebGLQuery[] = [];
  private current: WebGLQuery | null = null;
  /** seconds, smoothed; 0 = unknown */
  seconds = 0;

  constructor(private readonly gl: WebGL2RenderingContext) { this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as never; }

  begin(): void {
    if (!this.ext || this.waiting.length > 3) return;
    this.current = this.gl.createQuery();
    if (this.current) this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.current);
  }

  end(): void {
    if (!this.ext) return;
    if (this.current) { this.gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.waiting.push(this.current); this.current = null; }
    const first = this.waiting[0];
    if (!first || !this.gl.getQueryParameter(first, this.gl.QUERY_RESULT_AVAILABLE)) return;
    this.waiting.shift();
    if (!this.gl.getParameter(this.ext.GPU_DISJOINT_EXT)) {
      const s = (this.gl.getQueryParameter(first, this.gl.QUERY_RESULT) as number) / 1e9;
      this.seconds = this.seconds ? this.seconds * 0.9 + s * 0.1 : s;
    }
    this.gl.deleteQuery(first);
  }

  /** the queries of a lost context are gone */
  forget(): void { this.waiting.length = 0; this.current = null; this.seconds = 0; }
}

export function readDevice(gl: WebGL2RenderingContext): DeviceInfoForQuality {
  let gpu = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
  } catch { /* some browsers forbid it: the other hints are used */ }
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  const mobile = nav.userAgentData?.mobile ?? (/android|iphone|ipad|mobile/i.test(nav.userAgent) || (/mac/i.test(nav.platform ?? '') && nav.maxTouchPoints > 1));
  return {
    gpu, mobile, memory: nav.deviceMemory ?? 0, cores: nav.hardwareConcurrency ?? 0,
    pixels: screen.width * screen.height * devicePixelRatio * devicePixelRatio,
  };
}
