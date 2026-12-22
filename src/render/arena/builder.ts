/** Small tool that collects the triangles of static objects with one colour per vertex. */
import * as THREE from 'three';

export type P3 = readonly [number, number, number];

const c = new THREE.Color();

export class Builder {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly color: number[] = [];
  /** free value per vertex: roughness of the furniture, kind of surface of the hall */
  readonly extra: number[] = [];
  readonly uv: number[] = [];
  readonly index: number[] = [];
  private rgb: [number, number, number] = [1, 1, 1];
  private value = 0;
  private m: THREE.Matrix4 | null = null;
  private readonly v = new THREE.Vector3();
  private readonly n = new THREE.Vector3();

  /** colour (sRGB) and free value of the next faces */
  paint(hex: string, extra = this.value): this { c.set(hex); this.rgb = [c.r, c.g, c.b]; this.value = extra; return this; }
  /** next faces are placed with this matrix (rotation and translation only); null = world */
  place(m: THREE.Matrix4 | null): this { this.m = m; return this; }
  at(x: number, y: number, z: number, yaw = 0): this { return this.place(new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z)); }

  get count(): number { return this.position.length / 3; }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u = 0, v = 0): number {
    const p = this.v.set(x, y, z), n = this.n.set(nx, ny, nz);
    if (this.m) { p.applyMatrix4(this.m); n.transformDirection(this.m); }
    this.position.push(p.x, p.y, p.z); this.normal.push(n.x, n.y, n.z); this.color.push(...this.rgb); this.extra.push(this.value); this.uv.push(u, v);
    return this.position.length / 3 - 1;
  }

  /** corners in the order seen from outside: counter-clockwise */
  quad(a: P3, b: P3, d: P3, e: P3, uv: readonly [number, number, number, number] = [0, 0, 1, 1]): this {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = e[0] - a[0], vy = e[1] - a[1], vz = e[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const i = this.vertex(a[0], a[1], a[2], nx, ny, nz, uv[0], uv[1]);
    this.vertex(b[0], b[1], b[2], nx, ny, nz, uv[2], uv[1]); this.vertex(d[0], d[1], d[2], nx, ny, nz, uv[2], uv[3]); this.vertex(e[0], e[1], e[2], nx, ny, nz, uv[0], uv[3]);
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
    return this;
  }

  /** box between two corners; `skip` = faces that nobody sees: any of 'x X y Y z Z' (small = towards the minus side) */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip = ''): this {
    if (!skip.includes('X')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    if (!skip.includes('x')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    if (!skip.includes('Y')) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    if (!skip.includes('y')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
    if (!skip.includes('Z')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    if (!skip.includes('z')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    return this;
  }

  /** box with small bevels that catch the light; `b` = size of the bevel */
  bevelBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, b: number): this {
    const s = [[x0, x1], [y0, y1], [z0, z1]];
    // six faces, twelve edges, eight corners
    const at = (i: number, j: number, k: number, axis: number): P3 => {
      const e = [i, j, k].map((q, a) => (q ? s[a][1] : s[a][0]) + (a === axis ? 0 : q ? -b : b));
      return [e[0], e[1], e[2]];
    };
    for (let axis = 0; axis < 3; axis++) for (const q of [0, 1]) {
      const [u, w] = [(axis + 1) % 3, (axis + 2) % 3];
      const p = (a: number, d: number) => { const t = [0, 0, 0]; t[axis] = q; t[u] = a; t[w] = d; return at(t[0], t[1], t[2], axis); };
      if (q) this.quad(p(0, 0), p(1, 0), p(1, 1), p(0, 1)); else this.quad(p(0, 0), p(0, 1), p(1, 1), p(1, 0));
    }
    for (let axis = 0; axis < 3; axis++) { // edges parallel to `axis`
      const u = (axis + 1) % 3, w = (axis + 2) % 3;
      for (const a of [0, 1]) for (const d of [0, 1]) {
        const p = (along: number, face: number) => { const t = [0, 0, 0]; t[axis] = along; t[u] = a; t[w] = d; return at(t[0], t[1], t[2], face); };
        if (a === d) this.quad(p(0, u), p(1, u), p(1, w), p(0, w)); else this.quad(p(0, w), p(1, w), p(1, u), p(0, u));
      }
    }
    for (let i = 0; i < 8; i++) {
      const t = [i & 1, (i >> 1) & 1, (i >> 2) & 1], q = [0, 1, 2].map((a) => at(t[0], t[1], t[2], a));
      const [e, g, h] = (t[0] + t[1] + t[2]) % 2 ? q : [q[0], q[2], q[1]];
      const n = [t[0] * 2 - 1, t[1] * 2 - 1, t[2] * 2 - 1].map((v) => v / Math.sqrt(3)) as [number, number, number];
      const k = this.vertex(...e, ...n); this.vertex(...g, ...n); this.vertex(...h, ...n);
      this.index.push(k, k + 1, k + 2);
    }
    return this;
  }

  /** round tube along points; closed ends are not drawn */
  tube(path: readonly P3[], radius: number, sides = 8): this {
    const t = new THREE.Vector3(), u = new THREE.Vector3(0, 1, 0), a = new THREE.Vector3(), b = new THREE.Vector3(), first = this.count;
    path.forEach((p, i) => {
      const before = path[Math.max(0, i - 1)], after = path[Math.min(path.length - 1, i + 1)];
      t.set(after[0] - before[0], after[1] - before[1], after[2] - before[2]).normalize();
      if (i === 0) { u.set(0, 1, 0); if (Math.abs(t.y) > 0.9) u.set(1, 0, 0); }
      a.crossVectors(u, t).normalize(); b.crossVectors(t, a).normalize(); u.copy(b);
      for (let k = 0; k < sides; k++) {
        const c1 = Math.cos((k / sides) * Math.PI * 2), s1 = Math.sin((k / sides) * Math.PI * 2);
        const nx = a.x * c1 + b.x * s1, ny = a.y * c1 + b.y * s1, nz = a.z * c1 + b.z * s1;
        this.vertex(p[0] + nx * radius, p[1] + ny * radius, p[2] + nz * radius, nx, ny, nz, k / sides, i);
      }
    });
    for (let i = 0; i < path.length - 1; i++) for (let k = 0; k < sides; k++) {
      const p = first + i * sides + k, q = first + i * sides + ((k + 1) % sides);
      this.index.push(p, q, q + sides, p, q + sides, p + sides);
    }
    return this;
  }

  /** vertical cylinder or cone frustum with a lid */
  drum(x: number, y0: number, z: number, y1: number, r0: number, r1 = r0, sides = 14, lid = true): this {
    const first = this.count, slope = (r0 - r1) / Math.max(1e-6, y1 - y0);
    for (let k = 0; k <= sides; k++) {
      const c1 = Math.cos((k / sides) * Math.PI * 2), s1 = Math.sin((k / sides) * Math.PI * 2), l = Math.hypot(1, slope);
      this.vertex(x + c1 * r0, y0, z + s1 * r0, c1 / l, slope / l, s1 / l, k / sides, 0); this.vertex(x + c1 * r1, y1, z + s1 * r1, c1 / l, slope / l, s1 / l, k / sides, 1);
    }
    for (let k = 0; k < sides; k++) { const p = first + k * 2; this.index.push(p, p + 1, p + 3, p, p + 3, p + 2); }
    if (lid) {
      const m = this.vertex(x, y1, z, 0, 1, 0, 0.5, 0.5);
      for (let k = 0; k <= sides; k++) this.vertex(x + Math.cos((k / sides) * Math.PI * 2) * r1, y1, z + Math.sin((k / sides) * Math.PI * 2) * r1, 0, 1, 0);
      for (let k = 0; k < sides; k++) this.index.push(m, m + k + 2, m + k + 1);
    }
    return this;
  }

  /** mirror image of everything built since `from` across the plane x = 0 */
  mirrorX(from: number, fromIndex: number): this {
    const n = this.count, shift = n - from;
    for (let i = from; i < n; i++) {
      this.position.push(-this.position[i * 3], this.position[i * 3 + 1], this.position[i * 3 + 2]);
      this.normal.push(-this.normal[i * 3], this.normal[i * 3 + 1], this.normal[i * 3 + 2]);
      this.color.push(this.color[i * 3], this.color[i * 3 + 1], this.color[i * 3 + 2]);
      this.extra.push(this.extra[i]); this.uv.push(this.uv[i * 2], this.uv[i * 2 + 1]);
    }
    const m = this.index.length;
    for (let i = fromIndex; i < m; i += 3) this.index.push(this.index[i] + shift, this.index[i + 2] + shift, this.index[i + 1] + shift);
    return this;
  }

  geometry(extraName = 'aExtra'): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(this.normal, (v) => Math.round(v * 127)), 3, true));
    // linear colours need more than eight bits in the dark tones
    g.setAttribute('color', new THREE.BufferAttribute(Uint16Array.from(this.color, (v) => Math.round(Math.min(1, Math.max(0, v)) * 65535)), 3, true));
    g.setAttribute(extraName, new THREE.Float32BufferAttribute(this.extra, 1));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.index, 1) : new THREE.Uint16BufferAttribute(this.index, 1));
    return g;
  }
}
