/**
 * One material for the whole town. The kind of each face (façade, roof, paving, court...) comes with its vertices and the details are
 * computed in the shader in metres: windows, beams, tiles, lines. No picture to download, sharp at any distance.
 */
import * as THREE from 'three';

export const K = {
  plain: 0, france: 1, germany: 2, denmark: 3, glass: 4, zinc: 5, tiles: 6, paving: 7, avenue: 8, square: 9, grass: 10, court: 11, planks: 12, awning: 13,
  railing: 14, metal: 15, shopfront: 16, brick: 17, lamp: 18, bark: 19, quay: 20, blind: 21,
} as const;

const HEAD = /* glsl */ `
  flat varying vec4 vFace; varying vec2 vMetre; varying vec3 vPlace;
  float tRough, tMetal; vec3 tGlow;
  float h1(float n) { return fract(sin(n * 127.1 + 3.7) * 43758.5453); }
  float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + 1.0), f.x), f.y); }
  float band(float v, float a, float b, float w) { return clamp((min(v + w, b) - max(v - w, a)) / (2.0 * w), 0.0, 1.0); }
  float rect(vec2 p, vec2 c, vec2 h, vec2 w) { return band(p.x, c.x - h.x, c.x + h.x, w.x) * band(p.y, c.y - h.y, c.y + h.y, w.y); }
  /** joints of a wall of stones or bricks: size of a stone, width of the joint */
  float joints(vec2 p, vec2 size, float joint, vec2 w) {
    float row = floor(p.y / size.y); vec2 q = vec2(mod(p.x + mod(row, 2.0) * size.x * 0.5, size.x), mod(p.y, size.y));
    float far = smoothstep(size.y * 0.25, size.y * 0.9, max(w.x, w.y) * 2.0);
    float lines = max(1.0 - band(q.x, joint, size.x - joint, w.x), 1.0 - band(q.y, joint, size.y - joint, w.y));
    return mix(lines, 2.0 * joint * (1.0 / size.x + 1.0 / size.y), far);
  }
  /** one window: p from its centre */
  void pane(inout vec3 c, vec2 p, vec2 s, vec2 w, float id, vec3 frame, float bars) {
    float outer = rect(p, vec2(0.0), s + 0.075, w), glass = rect(p, vec2(0.0), s, w);
    c = mix(c, frame, outer);
    float bar = band(p.x, -0.028, 0.028, w.x);
    if (bars > 0.5) { float step_ = 2.0 * s.y / (bars + 1.0); bar = max(bar, band(mod(p.y + s.y, step_), -0.022, 0.022, w.y) + band(mod(p.y + s.y, step_), step_ - 0.022, step_ + 0.022, w.y)); }
    glass *= 1.0 - bar;
    vec3 room = mix(vec3(0.012, 0.016, 0.02), vec3(0.05, 0.05, 0.048), h1(id) * smoothstep(s.y, -s.y, p.y));
    float drape = step(0.4, h1(id + 3.0)) * smoothstep(s.x * 0.42, s.x * 0.62, abs(p.x)) * (0.75 + 0.25 * sin(p.x * 70.0) * (1.0 - smoothstep(0.008, 0.02, max(w.x, w.y))));
    room = mix(room, vec3(0.36, 0.33, 0.28), drape * 0.7);
    float lit = step(0.83, h1(id + 7.0));
    c = mix(c, room, glass);
    tRough = mix(tRough, 0.07, glass); 
    tGlow += glass * lit * vec3(1.0, 0.58, 0.24) * (0.28 + 0.35 * drape);
    // the wall throws its shadow on the window that lies back
    c *= 1.0 - 0.55 * outer * smoothstep(s.y - 0.16, s.y + 0.05, p.y);
    tRough = mix(tRough, 0.6, outer * smoothstep(s.y - 0.16, s.y + 0.05, p.y));
    // sill
    float sill = rect(p, vec2(0.0, -s.y - 0.12), vec2(s.x + 0.14, 0.05), w); c = mix(c, frame * 1.05, sill);
    c *= 1.0 - 0.3 * rect(p, vec2(0.0, -s.y - 0.24), vec2(s.x + 0.12, 0.06), w);
  }
  /** lines of a handball court; p from its centre */
  vec3 court(vec2 p, vec2 w) {
    vec2 a = abs(p); float e = max(w.x, w.y), d = length(vec2(20.0 - a.x, max(a.y - 1.5, 0.0)));
    vec3 c = vec3(0.022, 0.13, 0.19);
    float inside = step(a.x, 20.0) * step(a.y, 10.0);
    c = mix(vec3(0.035, 0.05, 0.055), c, inside);
    c = mix(c, vec3(0.62, 0.14, 0.05), inside * (1.0 - smoothstep(6.0 - e, 6.0 + e, d)));
    c *= 0.86 + 0.24 * n2(p * 1.7) * n2(p * 9.0 + 4.0) + 0.1 * h2(floor(p * 90.0)) * (1.0 - smoothstep(0.002, 0.012, e));
    float ang = atan(max(a.y - 1.5, 0.0), 20.0 - a.x) * 9.0 + min(a.y, 1.5), dash = step(0.5, fract(ang / 0.3 * 0.5));
    dash = mix(dash, 0.5, smoothstep(0.08, 0.3, e));
    float l = band(a.y, 9.95, 10.0, w.y) * step(a.x, 20.0) + band(a.x, 19.95, 20.03, w.x) * step(a.y, 10.0) + band(p.x, -0.025, 0.025, w.x) * step(a.y, 10.0);
    l += (band(d, 5.95, 6.0, e) + band(d, 8.95, 9.0, e) * dash) * inside;
    l += band(a.x, 12.95, 13.0, w.x) * step(a.y, 0.5) + band(a.x, 15.95, 16.0, w.x) * step(a.y, 0.075) + band(length(p), 1.95, 2.0, e);
    return mix(c, vec3(0.86, 0.84, 0.78), clamp(l, 0.0, 1.0) * (0.72 + 0.28 * n2(p * 14.0)));
  }
`;

const COLOR = /* glsl */ `
  #include <color_fragment>
  {
    int kind = int(vFace.x + 0.5); float seed = abs(vFace.y); vec2 m = vMetre, size = vFace.zw, w = max(fwidth(m) * 0.5, vec2(1e-4)); vec3 c = diffuseColor.rgb;
    float e = max(w.x, w.y);
    tRough = 0.82; tMetal = 0.0; tGlow = vec3(0.0);
    if (kind == ${K.france} || kind == ${K.germany} || kind == ${K.denmark}) {
      bool fr = kind == ${K.france}, de = kind == ${K.germany};
      float ground = fr ? 4.2 : 3.4, tall = fr ? 3.0 : 2.8, bay = fr ? 2.3 : de ? 2.0 : 1.75;
      float bays = max(1.0, floor(size.x / bay + 0.35)), wide = size.x / bays, ix = floor(m.x / wide);
      vec2 q; q.x = m.x - (ix + 0.5) * wide;
      // dirt that runs down, wear near the ground
      c *= 0.9 + 0.14 * n2(vec2(m.x * 1.3 + seed, m.y * 0.35)) * n2(m * 4.0 + seed);
      c *= mix(0.74, 1.0, smoothstep(0.0, 0.9, m.y + 0.35 * n2(vec2(m.x * 2.0, seed))));
      if (fr) c *= 1.0 - 0.13 * joints(m + vec2(0.0, 0.1), vec2(1.1, 0.5), 0.012, w);
      if (m.y > ground && m.y < size.y - 0.25) {
        float iy = floor((m.y - ground) / tall); q.y = m.y - ground - iy * tall; float id = seed * 13.0 + ix * 7.0 + iy * 31.0;
        if (de) {
          vec3 beam = mix(vec3(0.10, 0.052, 0.028), vec3(0.06, 0.036, 0.026), h1(seed + 2.0)) * (0.8 + 0.4 * n2(m * vec2(30.0, 3.0)));
          float side = abs(q.x) - wide * 0.5, t = max(band(side, -0.085, 0.085, w.x), max(band(q.y, 0.0, 0.17, w.y), band(q.y, tall - 0.12, tall, w.y)));
          float cell = h1(id + 0.5);
          if (cell > 0.62) { vec2 f = vec2((q.x / wide + 0.5), q.y / tall); float dg = abs(cell > 0.81 ? f.x - f.y : f.x + f.y - 1.0) * tall * 0.75; t = max(t, band(dg, -0.09, 0.09, e)); }
          else { pane(c, q - vec2(0.0, 1.45), vec2(0.44, 0.56), w, id, vec3(0.62, 0.58, 0.5), 1.0);
            float box = rect(q, vec2(0.0, 0.72), vec2(0.5, 0.09), w), fl = h2(floor(m * 16.0));
            c = mix(c, fl > 0.55 ? (h1(id) > 0.5 ? vec3(0.55, 0.03, 0.05) : vec3(0.6, 0.2, 0.3)) : vec3(0.05, 0.13, 0.03), box); }
          c = mix(c, beam, t);
        } else if (fr) {
          pane(c, q - vec2(0.0, 1.32), vec2(0.52, 1.12), w, id, vec3(0.66, 0.62, 0.54), 2.0);
          c *= 1.0 + 0.12 * rect(q, vec2(0.0, 2.62), vec2(0.78, 0.09), w);
        } else pane(c, q - vec2(0.0, 1.42), vec2(0.47, 0.78), w, id, vec3(0.78, 0.77, 0.73), 2.0);
        c *= 1.0 - 0.22 * band(q.y, tall - 0.09, tall, w.y);
      } else if (m.y <= ground && vFace.y > 0.0) {
        // shops: a wooden front, a big window, a door in the middle bay
        float shop = h1(seed + 5.0); q.y = m.y;
        vec3 wood = shop < 0.2 ? vec3(0.02, 0.09, 0.075) : shop < 0.4 ? vec3(0.16, 0.02, 0.03) : shop < 0.6 ? vec3(0.03, 0.05, 0.12) : shop < 0.8 ? vec3(0.05, 0.05, 0.05) : vec3(0.3, 0.17, 0.05);
        float top = ground - 0.75, front = band(m.x, 0.35, size.x - 0.35, w.x) * band(m.y, 0.0, top + 0.5, w.y);
        c = mix(c, wood, front);
        bool door = ix == floor(bays * 0.5);
        vec2 half_ = door ? vec2(0.48, 1.12) : vec2(wide * 0.5 - 0.12, (top - 0.62) * 0.5);
        if (front > 0.5) {
          vec2 at = door ? vec2(0.0, 1.2) : vec2(0.0, 0.62 + half_.y); float g = rect(q, at, half_, w);
          // shelves with things to sell, lit from above
          float shelf = 0.52, sy = m.y - 0.62, r = floor(sy / shelf), sx = m.x / 0.26 + h1(r + seed) * 9.0, id = h2(vec2(floor(sx), r + seed)); vec2 s_ = vec2(fract(sx), mod(sy, shelf));
          float tall_ = 0.12 + 0.26 * id, thing = step(0.24, id) * band(s_.x, 0.12, 0.88, w.x / 0.26) * band(s_.y, 0.04, tall_, w.y) * step(r, 3.0) * (door ? 0.0 : 1.0), board = band(s_.y, 0.0, 0.035, w.y) * (door ? 0.0 : 1.0) * step(r, 4.0);
          float hue = h1(id * 91.0), light = 0.35 + 0.65 * smoothstep(0.0, shelf, s_.y) * (0.6 + 0.4 * smoothstep(0.5, 3.2, m.y));
          vec3 stuff = hue < 0.2 ? vec3(0.62, 0.16, 0.06) : hue < 0.4 ? vec3(0.06, 0.26, 0.32) : hue < 0.6 ? vec3(0.66, 0.6, 0.48) : hue < 0.8 ? vec3(0.6, 0.38, 0.06) : vec3(0.1, 0.12, 0.16);
          vec3 goods = mix(mix(vec3(0.075, 0.05, 0.032), vec3(0.24, 0.15, 0.08), board), stuff, thing);
          c = mix(c, goods * 0.35, g); tRough = mix(0.55, 0.06, g);
          tGlow += g * goods * vec3(1.25, 0.95, 0.66) * light * (door ? 1.4 : 0.85);
          c *= 1.0 - 0.5 * g * smoothstep(at.y + half_.y - 0.3, at.y + half_.y, q.y);
        }
      }
      c *= 1.0 - 0.16 * smoothstep(size.y - 0.5, size.y, m.y);
    } else if (kind == ${K.blind}) {
      c *= 0.88 + 0.14 * n2(m * 1.2 + seed) + 0.05 * n2(m * 9.0);
    } else if (kind == ${K.glass}) {
      vec2 g = vec2(2.0, 3.2), q = mod(m, g), id = floor(m / g);
      float bar = max(1.0 - band(q.x, 0.05, g.x - 0.05, w.x), 1.0 - band(q.y, 0.09, g.y - 0.09, w.y));
      vec3 inside_ = mix(vec3(0.02, 0.035, 0.045), vec3(0.05, 0.07, 0.08), h2(id));
      c = mix(inside_, vec3(0.55, 0.57, 0.58), bar); tRough = mix(0.05, 0.4, bar); tMetal = 0.35 * bar;
      // lamps of the hall behind, brighter near the ceiling of each floor
      tGlow += (1.0 - bar) * vec3(1.0, 0.70, 0.40) * (id.y < 1.0 ? 0.16 : 0.03 + 0.10 * step(0.72, h2(id + 3.0))) * (0.25 + 1.1 * smoothstep(0.2, g.y, q.y) + 1.6 * smoothstep(0.13, 0.05, length(vec2(q.x - 1.0, (q.y - 2.75) * 1.6))));
    } else if (kind == ${K.zinc}) {
      float s = mod(m.x, 0.62); c *= 0.9 + 0.16 * n2(m * vec2(1.5, 0.5) + seed) - 0.3 * band(s, 0.0, 0.05, w.x); tRough = 0.42; tMetal = 0.35;
    } else if (kind == ${K.tiles}) {
      vec2 t = vec2(0.24, 0.32); float row = floor(m.y / t.y); vec2 q = vec2(mod(m.x + mod(row, 2.0) * 0.12, t.x), mod(m.y, t.y)); float fine = 1.0 - smoothstep(0.05, 0.2, e);
      c *= mix(0.86, (0.72 + 0.42 * h2(vec2(floor((m.x + mod(row, 2.0) * 0.12) / t.x), row))) * (1.0 - 0.5 * smoothstep(0.24, 0.32, q.y)) * (0.8 + 0.2 * sin(q.x / t.x * 3.14)), fine);
      c *= 0.8 + 0.3 * n2(m * 0.7 + seed);
    } else if (kind == ${K.paving}) {
      vec2 q = m; float j = joints(q, vec2(0.62, 0.31), 0.008, w), row = floor(q.y / 0.31), id = h2(vec2(floor((q.x + mod(row, 2.0) * 0.31) / 0.62), row));
      c *= (0.84 + 0.2 * mix(id, 0.5, smoothstep(0.06, 0.3, e))) * (1.0 - 0.45 * j) * (0.82 + 0.3 * n2(m * 0.35)); tRough = 0.7 + 0.2 * id;
    } else if (kind == ${K.avenue}) {
      vec2 q = m; float j = joints(q.yx, vec2(1.2, 0.8), 0.01, w); c *= (1.0 - 0.4 * j) * (0.84 + 0.26 * n2(m * 0.4) + 0.08 * n2(m * 7.0)); tRough = 0.66;
      float edge = band(abs(m.y), 2.92, 3.08, w.y); c = mix(c, vec3(0.42, 0.13, 0.06), edge * 0.85);
    } else if (kind == ${K.square}) {
      float r = length(m), a = atan(m.y, m.x), ring = floor(r / 0.7), n = max(6.0, floor(ring * 5.2)), id = h2(vec2(floor((a / 6.2832 + 0.5) * n), ring));
      float arc = min(mod(r, 0.7), 0.7 - mod(r, 0.7)), ray = abs(fract((a / 6.2832 + 0.5) * n) - 0.5) * 6.2832 * r / n; 
      float gap = max(1.0 - smoothstep(0.012, 0.012 + 2.0 * e, arc), smoothstep(6.2832 * r / n * 0.5 - 0.012 - 2.0 * e, 6.2832 * r / n * 0.5 - 0.012, ray));
      c *= (0.84 + 0.2 * id) * (1.0 - 0.4 * gap * (1.0 - smoothstep(0.1, 0.4, e)));
      // the goal area drawn in the stones: six, seven and nine metres from the ball
      c = mix(c, vec3(0.50, 0.13, 0.055), 0.85 * band(r, 3.4, 6.0, e)); c = mix(c, vec3(0.8, 0.76, 0.68), 0.9 * band(r, 5.94, 6.06, e));
      c = mix(c, vec3(0.8, 0.76, 0.68), 0.9 * band(r, 8.94, 9.06, e) * step(0.5, fract(a * 9.0 / 6.2832 * 10.0)));
      c = mix(c, vec3(0.62, 0.42, 0.12), 0.7 * band(r, 13.0, 13.25, e)); c *= 0.86 + 0.24 * n2(m * 0.5); tRough = 0.62;
    } else if (kind == ${K.grass}) {
      float a = n2(m * 0.6), b = n2(m * 13.0), k = n2(m * 60.0); c = mix(vec3(0.05, 0.11, 0.018), vec3(0.13, 0.19, 0.035), 0.55 * a + 0.3 * b) * (0.75 + 0.5 * k * (1.0 - smoothstep(0.01, 0.06, e))); tRough = 0.95;
      float path = min(abs(m.y + 26.0 + 0.8 * sin(m.x * 0.13)), min(abs(m.x + 49.5 + 0.5 * sin(m.y * 0.4)) + max(0.0, -26.0 - m.y) * 9.0, 99.0)) + 0.25 * n2(m * 3.0);
      c = mix(vec3(0.42, 0.34, 0.24) * (0.8 + 0.3 * k), c, smoothstep(1.15, 1.35, path));
      float flower = step(0.965, h2(floor(m * 4.0))) * step(0.62, n2(m * 0.45 + 9.0)) * (1.0 - smoothstep(0.02, 0.09, e)); c = mix(c, h2(floor(m * 4.0) + 5.0) > 0.5 ? vec3(0.8, 0.75, 0.6) : vec3(0.75, 0.4, 0.05), flower * step(1.5, path));
    } else if (kind == ${K.court}) { c = court(m, w); tRough = 0.62; }
    else if (kind == ${K.planks} || kind == ${K.quay}) {
      if (kind == ${K.planks}) { float r = floor(m.y / 0.18); c *= (0.72 + 0.4 * h1(r + floor(m.x / 3.1) * 7.0)) * (1.0 - 0.6 * (1.0 - band(mod(m.y, 0.18), 0.008, 0.172, w.y)) * (1.0 - smoothstep(0.03, 0.12, e))) * (0.8 + 0.3 * n2(m * vec2(2.0, 40.0))); }
      else c *= (1.0 - 0.35 * joints(m, vec2(2.2, 1.1), 0.014, w)) * (0.8 + 0.32 * n2(m * 0.8) + 0.06 * n2(m * 9.0));
    } else if (kind == ${K.awning}) { float s = step(0.5, fract(m.x / 0.7)); c = mix(vec3(0.78, 0.74, 0.66), c, s); tRough = 0.9; }
    else if (kind == ${K.railing}) {
      float s = max(max(band(mod(m.x, 0.13), 0.0, 0.022, w.x), band(m.y, size.y - 0.05, size.y, w.y)), max(band(m.y, 0.06, 0.09, w.y), band(length(vec2(mod(m.x, 0.52) - 0.26, m.y - 0.5)), 0.17, 0.2, e)));
      if (mix(s, 0.35, smoothstep(0.03, 0.1, e)) < 0.3) discard; tRough = 0.5;
    } else if (kind == ${K.metal}) { tRough = 0.3; tMetal = 0.9; }
    else if (kind == ${K.brick}) { float j = joints(m, vec2(0.24, 0.08), 0.006, w), row = floor(m.y / 0.08); c *= (1.0 - 0.3 * j) * (0.78 + 0.3 * n2(m * vec2(9.0, 24.0)) + 0.14 * n2(m * 0.5));
      if (size.x > 14.0 && size.y > 6.0) { float wide = size.x / floor(size.x / 4.6); vec2 q = vec2(mod(m.x, wide) - wide * 0.5, m.y - 4.6); if (vFace.y > 0.0) pane(c, q, vec2(1.5, 2.1), w, seed + floor(m.x / wide), vec3(0.06, 0.075, 0.08), 4.0); } }
    else if (kind == ${K.lamp}) {
      // a lamp of the street, or the lit hall behind a glass door
      if (size.y > 2.0) { float up = m.y / size.y; c = vec3(0.10, 0.07, 0.045); tGlow = mix(vec3(0.16, 0.09, 0.045), vec3(0.95, 0.62, 0.32), smoothstep(0.05, 1.0, up)) * (0.75 + 0.35 * n2(m * 1.7)); tRough = 0.06; }
      else tGlow = vec3(1.0, 0.72, 0.4) * 2.2;
    }
    else if (kind == ${K.bark}) { c *= 0.6 + 0.6 * n2(m * vec2(14.0, 2.5) + seed); tRough = 0.95; }
    diffuseColor.rgb = c;
  }
`;

export function townMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, name: 'ville' });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aFace; attribute vec2 aMetre;\nflat varying vec4 vFace; varying vec2 vMetre; varying vec3 vPlace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFace = aFace; vMetre = aMetre; vPlace = position;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${HEAD}`)
      .replace('#include <color_fragment>', COLOR)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = tRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = tMetal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += tGlow;');
  };
  m.customProgramCacheKey = () => 'sept-metres-ville-3';
  return m;
}
