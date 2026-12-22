/** Small software renderer (z-buffer, flat shading, 4 samples per pixel) to make contact sheets in Node, much faster than a browser without GPU. */
import { deflateSync } from 'node:zlib';
import type { BodyMesh } from './animator.body';

export interface View {
  /** point looked at */
  x: number; y: number; z: number;
  /** where the camera is, in degrees around the vertical: 0 = on the +x side, 90 = on the +z side */
  azimuth: number;
  /** degrees above the horizon */
  elevation: number;
  /** metres shown in the height of the cell */
  size: number;
}

/** 3 x 5 pixels, one octal digit per line */
const GLYPH: Record<string, string> = {
  '0': '75557', '1': '26227', '2': '71747', '3': '71717', '4': '55711', '5': '74717', '6': '74757', '7': '71222', '8': '75757', '9': '75717',
  A: '25755', B: '65656', C: '34443', D: '65556', E: '74647', F: '74644', G: '34553', H: '55755', I: '72227', J: '11152', K: '55655', L: '44447', M: '57755', N: '65555', O: '25552',
  P: '65644', Q: '25573', R: '65655', S: '34216', T: '72222', U: '55557', V: '55552', W: '55775', X: '55255', Y: '55222', Z: '71247',
  '.': '00002', '-': '00700', _: '00007', ':': '02020', '=': '07070', '/': '11244', '+': '02720', '%': '51245', '(': '24442', ')': '21112', ',': '00024', '|': '22222', '>': '42124', '<': '12421',
};

export class Raster {
  /** 4 samples x 3 colours per pixel */
  private readonly color: Uint8Array;
  private readonly depth: Float32Array;

  constructor(readonly width: number, readonly height: number) {
    this.color = new Uint8Array(width * height * 12).fill(236);
    this.depth = new Float32Array(width * height * 4).fill(Infinity);
  }

  /** camera of one cell of the sheet, orthographic; the cell is the rectangle (cx, cy, cw, ch) in pixels */
  camera(cx: number, cy: number, cw: number, ch: number, v: View) {
    const a = (v.azimuth * Math.PI) / 180, e = (v.elevation * Math.PI) / 180;
    const fx = -Math.cos(a) * Math.cos(e), fy = -Math.sin(e), fz = -Math.sin(a) * Math.cos(e);
    const rx = Math.sin(a), rz = -Math.cos(a);
    return { cx, cy, cw, ch, fx, fy, fz, rx, rz, ux: -rz * fy, uy: rz * fx - rx * fz, uz: rx * fy, s: ch / v.size, v, x0: cx + cw / 2, y0: cy + ch / 2 };
  }

  project(c: Camera, x: number, y: number, z: number, out: Float32Array, o: number) {
    const dx = x - c.v.x, dy = y - c.v.y, dz = z - c.v.z;
    out[o] = c.x0 + (dx * c.rx + dz * c.rz) * c.s;
    out[o + 1] = c.y0 - (dx * c.ux + dy * c.uy + dz * c.uz) * c.s;
    out[o + 2] = dx * c.fx + dy * c.fy + dz * c.fz;
  }

  private triangle(c: Camera, s: Float32Array, i: number, j: number, k: number, r: number, g: number, b: number) {
    const ax = s[i], ay = s[i + 1], bx = s[j], by = s[j + 1], gx = s[k], gy = s[k + 1];
    const area = (bx - ax) * (gy - ay) - (by - ay) * (gx - ax);
    if (Math.abs(area) < 1e-6) return;
    const x0 = Math.max(c.cx, Math.floor(Math.min(ax, bx, gx))), x1 = Math.min(c.cx + c.cw - 1, Math.ceil(Math.max(ax, bx, gx)));
    const y0 = Math.max(c.cy, Math.floor(Math.min(ay, by, gy))), y1 = Math.min(c.cy + c.ch - 1, Math.ceil(Math.max(ay, by, gy)));
    const inv = 1 / area, { color, depth, width } = this;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let n = 0; n < 4; n++) {
      const px = x + 0.25 + (n & 1) * 0.5, py = y + 0.25 + (n >> 1) * 0.5;
      const u = ((bx - px) * (gy - py) - (by - py) * (gx - px)) * inv, v = ((gx - px) * (ay - py) - (gy - py) * (ax - px)) * inv, w = 1 - u - v;
      if (u < 0 || v < 0 || w < 0) continue;
      const d = u * s[i + 2] + v * s[j + 2] + w * s[k + 2], q = (y * width + x) * 4 + n;
      if (d >= depth[q]) continue;
      depth[q] = d;
      color[q * 3] = r; color[q * 3 + 1] = g; color[q * 3 + 2] = b;
    }
  }

  private dot(x: number, y: number, d: number, r: number, g: number, b: number) {
    const q = (y * this.width + x) * 4;
    for (let n = q; n < q + 4; n++) if (d < this.depth[n]) { this.color[n * 3] = r; this.color[n * 3 + 1] = g; this.color[n * 3 + 2] = b; }
  }

  line(c: Camera, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, g: number, b: number) {
    const p = new Float32Array(6);
    this.project(c, x0, y0, z0, p, 0); this.project(c, x1, y1, z1, p, 3);
    const n = Math.min(4000, Math.ceil(Math.hypot(p[3] - p[0], p[4] - p[1])));
    for (let i = 0; i <= n; i++) {
      const t = i / Math.max(1, n), x = Math.round(p[0] + (p[3] - p[0]) * t), y = Math.round(p[1] + (p[4] - p[1]) * t);
      if (x >= c.cx && y >= c.cy && x < c.cx + c.cw && y < c.cy + c.ch) this.dot(x, y, p[2] + (p[5] - p[2]) * t, r, g, b);
    }
  }

  /** floor lines every 50 cm (metres darker) around the point looked at */
  floor(c: Camera, half = 2) {
    const x = Math.round(c.v.x), z = Math.round(c.v.z);
    for (let k = -half * 2; k <= half * 2; k++) {
      const s = k % 2 === 0 ? 192 : 218;
      this.line(c, x + k / 2, 0, z - half, x + k / 2, 0, z + half, s, s, s + 6);
      this.line(c, x - half, 0, z + k / 2, x + half, 0, z + k / 2, s, s, s + 6);
    }
  }

  /** `tint` replaces the blue of the shirt, to tell two teams apart */
  body(c: Camera, mesh: BodyMesh, verts: Float32Array, tint: number[] | null = null) {
    const n = mesh.vertices, s = new Float32Array(n * 3), q = mesh.quad;
    for (let i = 0; i < n; i++) this.project(c, verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2], s, i * 3);
    for (let f = 0; f < mesh.faces; f++) {
      const i = q[f * 4] * 3, j = q[f * 4 + 1] * 3, k = q[f * 4 + 2] * 3, l = q[f * 4 + 3] * 3;
      const ux = verts[k] - verts[i], uy = verts[k + 1] - verts[i + 1], uz = verts[k + 2] - verts[i + 2];
      const vx = verts[l] - verts[j], vy = verts[l + 1] - verts[j + 1], vz = verts[l + 2] - verts[j + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      const facing = nx * c.fx + ny * c.fy + nz * c.fz;
      if (facing > 0.12) continue;
      const light = 0.42 + 0.58 * Math.max(0, Math.min(1, ny * 0.5 - facing * 0.55 + nx * 0.18));
      const pal = mesh.palette[mesh.color[f]], col = tint && pal[0] === 70 && pal[1] === 120 ? tint : pal;
      this.triangle(c, s, i, j, k, col[0] * light, col[1] * light, col[2] * light);
      this.triangle(c, s, i, k, l, col[0] * light, col[1] * light, col[2] * light);
    }
  }

  ball(c: Camera, x: number, y: number, z: number, radius = 0.0945, r = 235, g = 140, b = 30) {
    const p = new Float32Array(3);
    this.project(c, x, y, z, p, 0);
    const R = radius * c.s;
    for (let py = Math.floor(p[1] - R); py <= p[1] + R; py++) for (let px = Math.floor(p[0] - R); px <= p[0] + R; px++) {
      if (px < c.cx || py < c.cy || px >= c.cx + c.cw || py >= c.cy + c.ch) continue;
      for (let n = 0; n < 4; n++) {
        const dx = (px + 0.25 + (n & 1) * 0.5 - p[0]) / R, dy = (py + 0.25 + (n >> 1) * 0.5 - p[1]) / R, e = dx * dx + dy * dy;
        if (e > 1) continue;
        const h = Math.sqrt(1 - e), q = (py * this.width + px) * 4 + n, d = p[2] - h * radius;
        if (d >= this.depth[q]) continue;
        const light = 0.45 + 0.55 * Math.max(0, h * 0.6 - dy * 0.6);
        this.depth[q] = d;
        this.color[q * 3] = r * light; this.color[q * 3 + 1] = g * light; this.color[q * 3 + 2] = b * light;
      }
    }
  }

  text(x: number, y: number, s: string, size = 2, r = 30, g = 30, b = 40) {
    for (const ch of s.toUpperCase()) {
      const gl = GLYPH[ch] ?? '00000';
      for (let j = 0; j < 5 * size; j++) for (let i = 0; i < 3 * size; i++) {
        const px = x + i, py = y + j;
        if (!((Number(gl[Math.floor(j / size)]) >> (2 - Math.floor(i / size))) & 1) || px < 0 || py < 0 || px >= this.width || py >= this.height) continue;
        for (let n = 0; n < 4; n++) { const q = ((py * this.width + px) * 4 + n) * 3; this.color[q] = r; this.color[q + 1] = g; this.color[q + 2] = b; }
      }
      x += 4 * size;
    }
  }

  png(): Buffer {
    const { width: w, height: h, color } = this, raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) {
      const q = (y * w + x) * 12 + k;
      raw[y * (w * 3 + 1) + 1 + x * 3 + k] = (color[q] + color[q + 3] + color[q + 6] + color[q + 9]) >> 2;
    }
    const chunk = (type: string, data: Buffer) => {
      const out = Buffer.alloc(12 + data.length);
      out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8);
      out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
      return out;
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
  }
}

export type Camera = ReturnType<Raster['camera']>;

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc(b: Buffer) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
