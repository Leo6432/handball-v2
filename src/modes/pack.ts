/**
 * Long texts made short: a season of 170 KB becomes about 60 KB of plain letters and digits, that can be stored, copied and pasted.
 *
 * Each bit is predicted from the two characters before it, and an arithmetic coder writes only what could not be guessed. The
 * prediction uses nothing but additions, multiplications and divisions: they give exactly the same numbers in every browser, so a text
 * packed on a phone can be read on a computer.
 */

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const SIZE = 1 << 20;

/** what usually comes after two given characters, learnt while reading or writing: nothing has to be sent */
class Model {
  /** probability of a 1 in each situation, and how many times it was met */
  private readonly chance = new Float32Array(SIZE).fill(0.5);
  private readonly met = new Uint8Array(SIZE);
  private before = 0;
  /** bits of the current character already known, after a leading 1 */
  private known = 1;
  private at = 1;

  /** probability that the next bit is 1, out of 65536 */
  next(): number {
    return Math.max(16, Math.min(65520, Math.floor(this.chance[this.at] * 65536)));
  }

  learn(bit: number): void {
    const { at } = this;
    this.chance[at] += (bit - this.chance[at]) / (this.met[at] + 1.6);
    if (this.met[at] < 30) this.met[at]++;
    this.known = (this.known << 1) | bit;
    if (this.known > 255) {
      this.before = ((this.before << 8) | (this.known & 255)) & 0xffff;
      this.known = 1;
    }
    this.at = ((Math.imul(this.before, 0x9e3779b1) >>> 12) + Math.imul(this.known, 0x2f35)) & (SIZE - 1);
  }
}

function squeeze(bytes: Uint8Array): number[] {
  const model = new Model(), out: number[] = [];
  let low = 0, high = 0xffffffff;
  for (const byte of bytes) {
    for (let k = 7; k >= 0; k--) {
      const bit = (byte >> k) & 1;
      const cut = low + Math.floor((high - low) / 65536) * model.next();
      if (bit) high = cut; else low = cut + 1;
      model.learn(bit);
      while (((low ^ high) & 0xff000000) === 0) {
        out.push(high >>> 24);
        low = (low << 8) >>> 0;
        high = ((high << 8) | 255) >>> 0;
      }
    }
  }
  for (let k = 24; k >= 0; k -= 8) out.push((low >>> k) & 255);
  return out;
}

function restore(data: Uint8Array, length: number): Uint8Array {
  const model = new Model(), out = new Uint8Array(length);
  let low = 0, high = 0xffffffff, at = 0, code = 0;
  for (let k = 0; k < 4; k++) code = ((code << 8) | (data[at++] ?? 0)) >>> 0;
  for (let n = 0; n < length; n++) {
    let byte = 0;
    for (let k = 0; k < 8; k++) {
      const cut = low + Math.floor((high - low) / 65536) * model.next();
      const bit = code <= cut ? 1 : 0;
      if (bit) high = cut; else low = cut + 1;
      model.learn(bit);
      byte = (byte << 1) | bit;
      while (((low ^ high) & 0xff000000) === 0) {
        low = (low << 8) >>> 0;
        high = ((high << 8) | 255) >>> 0;
        code = ((code << 8) | (data[at++] ?? 0)) >>> 0;
      }
    }
    out[n] = byte;
  }
  return out;
}

/** the text as letters, digits, '-' and '_'; `length` (in bytes) is needed to read it again */
export function packText(text: string): { data: string; length: number } {
  const bytes = new TextEncoder().encode(text), packed = squeeze(bytes);
  let data = '';
  for (let i = 0; i < packed.length; i += 3) {
    const v = (packed[i] << 16) | ((packed[i + 1] ?? 0) << 8) | (packed[i + 2] ?? 0);
    data += LETTERS[v >> 18] + LETTERS[(v >> 12) & 63] + LETTERS[(v >> 6) & 63] + LETTERS[v & 63];
  }
  return { data, length: bytes.length };
}

/** never throws: damaged data give another text, the caller compares a checksum */
export function unpackText(data: string, length: number): string {
  const value: Record<string, number> = {};
  for (let i = 0; i < LETTERS.length; i++) value[LETTERS[i]] = i;
  const bytes = new Uint8Array(Math.floor(data.length / 4) * 3);
  for (let i = 0, k = 0; k < bytes.length; i += 4, k += 3) {
    let v = 0;
    for (let c = 0; c < 4; c++) v = (v << 6) | (value[data[i + c]] ?? 0);
    bytes[k] = v >> 16; bytes[k + 1] = (v >> 8) & 255; bytes[k + 2] = v & 255;
  }
  return new TextDecoder().decode(restore(bytes, length));
}
