/** Numbers written on as many bits as they need, in an array of bytes; base64 for the channels that only carry text. */

const scratch = new DataView(new ArrayBuffer(8));
const utf8 = new TextEncoder();
const utf8Reader = new TextDecoder('utf-8', { fatal: false });

export class BitWriter {
  private bytes: Uint8Array;
  private at = 0;

  constructor(capacity = 256) { this.bytes = new Uint8Array(capacity); }

  /** length so far, in bits */
  get length(): number { return this.at; }

  /** `value` = integer 0 .. 2^count - 1, count = 1..32 */
  bits(value: number, count: number): void {
    const end = this.at + count;
    if (end > this.bytes.length * 8) {
      const more = new Uint8Array(Math.max(this.bytes.length * 2, (end >> 3) + 8));
      more.set(this.bytes);
      this.bytes = more;
    }
    while (count > 0) {
      const free = 8 - (this.at & 7), n = Math.min(free, count);
      count -= n;
      this.bytes[this.at >> 3] |= ((value >>> count) & ((1 << n) - 1)) << (free - n);
      this.at += n;
    }
  }

  flag(on: boolean): boolean {
    this.bits(on ? 1 : 0, 1);
    return on;
  }

  /** real number stored as min + k * step on `count` bits; anything outside is brought back to the nearest end */
  real(value: number, min: number, step: number, count: number): void {
    const top = 2 ** count - 1;
    const k = Math.round((value - min) / step);
    this.bits(k > 0 ? Math.min(k, top) : 0, count); // NaN gives 0
  }

  /** angle in radians, on a full turn */
  angle(value: number, count: number): void {
    const n = 2 ** count, k = Math.round((value / (2 * Math.PI)) * n) % n;
    this.bits(Number.isFinite(k) ? (k + n) % n : 0, count);
  }

  /** positive integer below 2^53, in groups of `group` bits: small numbers are short */
  uint(value: number, group = 7): void {
    let v = value > 0 ? Math.min(Math.floor(value), Number.MAX_SAFE_INTEGER) : 0;
    const base = 2 ** group;
    while (v >= base) {
      this.bits(1, 1);
      this.bits(v % base, group);
      v = Math.floor(v / base);
    }
    this.bits(0, 1);
    this.bits(v, group);
  }

  int(value: number, group = 7): void {
    const v = Number.isFinite(value) ? Math.trunc(value) : 0;
    this.uint(v < 0 ? -v * 2 - 1 : v * 2, group);
  }

  float32(value: number): void {
    scratch.setFloat32(0, value);
    this.bits(scratch.getUint32(0), 32);
  }

  /** any number, without any loss; whole numbers stay short */
  exact(value: number): void {
    if (value === 0) this.bits(0, 2);
    else if (Number.isSafeInteger(value)) { this.bits(value > 0 ? 1 : 2, 2); this.uint(Math.abs(value), 4); }
    else {
      this.bits(3, 2);
      scratch.setFloat64(0, value);
      this.bits(scratch.getUint32(0), 32);
      this.bits(scratch.getUint32(4), 32);
    }
  }

  text(value: string): void {
    const raw = utf8.encode(value);
    this.uint(raw.length);
    for (const b of raw) this.bits(b, 8);
  }

  /** forgets everything written after `length` */
  rewind(length: number): void {
    if (length >= this.at) return;
    const byte = length >> 3;
    this.bytes[byte] &= 0xff00 >> (length & 7);
    this.bytes.fill(0, byte + 1, (this.at >> 3) + 1);
    this.at = length;
  }

  done(): Uint8Array { return this.bytes.slice(0, (this.at + 7) >> 3); }
}

/** Every read is checked: a short or damaged packet throws RangeError, the caller then ignores the packet. */
export class BitReader {
  private at = 0;
  private readonly end: number;

  constructor(private readonly bytes: Uint8Array) { this.end = bytes.length * 8; }

  /** bits not read yet */
  get left(): number { return this.end - this.at; }

  bits(count: number): number {
    if (this.at + count > this.end) throw new RangeError('packet too short');
    let value = 0;
    while (count > 0) {
      const free = 8 - (this.at & 7), n = Math.min(free, count);
      value = value * 2 ** n + ((this.bytes[this.at >> 3] >>> (free - n)) & ((1 << n) - 1));
      this.at += n;
      count -= n;
    }
    return value;
  }

  flag(): boolean { return this.bits(1) === 1; }
  real(min: number, step: number, count: number): number { return min + this.bits(count) * step; }

  angle(count: number): number {
    const n = 2 ** count, k = this.bits(count);
    return ((k >= n / 2 ? k - n : k) / n) * 2 * Math.PI;
  }

  uint(group = 7): number {
    let value = 0, scale = 1;
    while (this.bits(1)) {
      value += this.bits(group) * scale;
      scale *= 2 ** group;
      if (scale > 2 ** 53) throw new RangeError('number too long');
    }
    value += this.bits(group) * scale;
    if (value > Number.MAX_SAFE_INTEGER) throw new RangeError('number too long');
    return value;
  }

  int(group = 7): number {
    const v = this.uint(group);
    return v % 2 ? -(v + 1) / 2 : v / 2;
  }

  float32(): number {
    scratch.setUint32(0, this.bits(32));
    return scratch.getFloat32(0);
  }

  exact(): number {
    const kind = this.bits(2);
    if (kind === 0) return 0;
    if (kind < 3) return this.uint(4) * (kind === 1 ? 1 : -1);
    scratch.setUint32(0, this.bits(32));
    scratch.setUint32(4, this.bits(32));
    return scratch.getFloat64(0);
  }

  text(maxBytes: number): string {
    const length = this.uint();
    if (length > maxBytes) throw new RangeError('text too long');
    const raw = new Uint8Array(length);
    for (let i = 0; i < length; i++) raw[i] = this.bits(8);
    return utf8Reader.decode(raw);
  }
}

/* ---------------- base64 ---------------- */

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const VALUES = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) VALUES[LETTERS.charCodeAt(i)] = i;

/** without the final '=' */
export function toBase64(data: Uint8Array): string {
  let out = '';
  for (let i = 0; i < data.length; i += 3) {
    const left = data.length - i;
    const v = (data[i] << 16) | ((left > 1 ? data[i + 1] : 0) << 8) | (left > 2 ? data[i + 2] : 0);
    out += LETTERS[v >> 18] + LETTERS[(v >> 12) & 63];
    if (left > 1) out += LETTERS[(v >> 6) & 63];
    if (left > 2) out += LETTERS[v & 63];
  }
  return out;
}

/** null when the text is not base64 */
export function fromBase64(text: string): Uint8Array | null {
  const rest = text.length % 4;
  if (rest === 1) return null;
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let at = 0, v = 0, n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i), k = c < 128 ? VALUES[c] : -1;
    if (k < 0) return null;
    v = ((v << 6) | k) & 0xffffff;
    n += 6;
    if (n >= 8) { n -= 8; out[at++] = (v >> n) & 255; }
  }
  return out;
}
