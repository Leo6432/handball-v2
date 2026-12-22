/** Low-poly body of the previews: decodes animator.body.json and applies skin matrices on the CPU. */
export interface BodyData {
  vertices: number; faces: number; unit: number;
  position: string; bone: string; weight: string; quad: string; color: string; palette: number[][];
}

export interface BodyMesh {
  position: Float32Array; bone: Uint8Array; weight: Uint8Array; quad: Uint16Array; color: Uint8Array; palette: number[][];
  /** joints of the reference skeleton scaled to this height give the bind pose of the mesh: vertices are scaled the same way */
  vertices: number; faces: number;
}

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export function decodeBody(d: BodyData): BodyMesh {
  const p = new Int16Array(bytes(d.position).buffer), position = new Float32Array(p.length);
  for (let i = 0; i < p.length; i++) position[i] = p[i] * d.unit;
  return {
    position, bone: bytes(d.bone), weight: bytes(d.weight), quad: new Uint16Array(bytes(d.quad).buffer), color: bytes(d.color), palette: d.palette,
    vertices: d.vertices, faces: d.faces,
  };
}

/** vertices of the body in the world for these skin matrices; `scale` = height / 1.9 */
export function skinBody(m: BodyMesh, bones: Float32Array, scale: number, out: Float32Array) {
  for (let i = 0; i < m.vertices; i++) {
    const x = m.position[i * 3] * scale, y = m.position[i * 3 + 1] * scale, z = m.position[i * 3 + 2] * scale;
    let a = 0, b = 0, c = 0;
    for (let k = 0; k < 4; k++) {
      const w = m.weight[i * 4 + k] / 255;
      if (w === 0) continue;
      const o = m.bone[i * 4 + k] * 16;
      a += w * (bones[o] * x + bones[o + 4] * y + bones[o + 8] * z + bones[o + 12]);
      b += w * (bones[o + 1] * x + bones[o + 5] * y + bones[o + 9] * z + bones[o + 13]);
      c += w * (bones[o + 2] * x + bones[o + 6] * y + bones[o + 10] * z + bones[o + 14]);
    }
    out[i * 3] = a; out[i * 3 + 1] = b; out[i * 3 + 2] = c;
  }
}
