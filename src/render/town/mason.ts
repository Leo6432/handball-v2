/** Collects the triangles of the town; each face knows its kind (surface.ts), its size and its place on the wall in metres. */
import * as THREE from 'three';

type P3 = readonly [number, number, number];
const color = new THREE.Color();

export class Mason {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly color: number[] = [];
  private readonly face: number[] = [];
  private readonly metre: number[] = [];
  private readonly index: number[] = [];
  private rgb: [number, number, number] = [1, 1, 1];
  private kind = 0;
  private seed = 0;
  private m: THREE.Matrix4 | null = null;
  private readonly v = new THREE.Vector3();

  paint(hex: string, kind = 0, seed = 0): this { color.set(hex); this.rgb = [color.r, color.g, color.b]; this.kind = kind; this.seed = seed; return this; }
  /** next faces are placed here; yaw turns +z towards +x */
  at(x: number, y: number, z: number, yaw = 0): this { this.m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z); return this; }
  world(): this { this.m = null; return this; }

  /** corners counter-clockwise seen from outside; uv of the first and of the third corner, in metres */
  quad(a: P3, b: P3, c: P3, d: P3, uv?: readonly [number, number, number, number], normals?: readonly [P3, P3, P3, P3]): this {
    const len = (p: P3, q: P3) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const [u0, v0, u1, v1] = uv ?? [0, 0, len(a, b), len(b, c)];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    const n: P3 = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx], i = this.position.length / 3;
    [a, b, c, d].forEach((p, k) => {
      const v = this.v.set(...p); if (this.m) v.applyMatrix4(this.m); this.position.push(v.x, v.y, v.z);
      const q = v.set(...(normals ? normals[k] : n)); if (this.m) q.transformDirection(this.m); else q.normalize(); this.normal.push(q.x, q.y, q.z);
      this.color.push(...this.rgb); this.face.push(this.kind, this.seed, Math.abs(u1 - u0), Math.abs(v1 - v0));
      this.metre.push(k === 0 || k === 3 ? u0 : u1, k < 2 ? v0 : v1);
    });
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
    return this;
  }

  /** `skip`: faces that nobody sees, any of 'xXyYzZ' (small = minus side) */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip = 'y'): this {
    if (!skip.includes('Z')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    if (!skip.includes('z')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    if (!skip.includes('X')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    if (!skip.includes('x')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    if (!skip.includes('Y')) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    if (!skip.includes('y')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
    return this;
  }

  /** floor patch: its metres are those of the town, or start from a centre */
  floor(x0: number, z0: number, x1: number, z1: number, y: number, cx = 0, cz = 0): this {
    return this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [x0 - cx, z1 - cz, x1 - cx, z0 - cz]);
  }

  /** column, cone, lamp: radius at the bottom and at the top */
  tube(x: number, y0: number, z: number, r0: number, r1: number, y1: number, sides = 10, cap = true): this {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2, b = ((i + 1) / sides) * Math.PI * 2, slope = (r0 - r1) / Math.max(0.01, y1 - y0);
      const p = (t: number, r: number, y: number): P3 => [x + Math.cos(t) * r, y, z + Math.sin(t) * r], n = (t: number): P3 => { const l = Math.hypot(1, slope); return [Math.cos(t) / l, slope / l, Math.sin(t) / l]; };
      this.quad(p(b, r0, y0), p(a, r0, y0), p(a, r1, y1), p(b, r1, y1), [b * Math.max(r0, 0.3), y0, a * Math.max(r0, 0.3), y1], [n(b), n(a), n(a), n(b)]);
      if (cap && r1 > 0.02) this.quad([x, y1, z], p(b, r1, y1), p(a, r1, y1), p(a, r1, y1));
    }
    return this;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), set = (name: string, list: number[], n: number) => g.setAttribute(name, new THREE.Float32BufferAttribute(list, n));
    set('position', this.position, 3); set('normal', this.normal, 3); set('color', this.color, 3); set('aFace', this.face, 4); set('aMetre', this.metre, 2);
    g.setIndex(this.index);
    g.computeBoundingSphere();
    return g;
  }
}
