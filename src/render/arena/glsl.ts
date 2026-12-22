/** GLSL shared by the materials of the hall. */

/** hashes and value noise */
export const NOISE = /* glsl */ `
  float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
  float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  /** noise of Jorge Jimenez: neighbours differ as much as possible, a small blur hides it */
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

/**
 * Exact averages of simple shapes over the width of a pixel. Lines drawn this way stay sharp in a close-up and never flicker at the
 * distance of the television camera.
 */
export const FILTERS = /* glsl */ `
  /** part of the interval [s - w/2, s + w/2] inside [a, b] */
  float band(float s, float a, float b, float w) { return clamp((min(s + w * 0.5, b) - max(s - w * 0.5, a)) / w, 0.0, 1.0); }
  /** same for the half line s < a */
  float below(float s, float a, float w) { return clamp((a - s) / w + 0.5, 0.0, 1.0); }
  /** average of a periodic wave: 1 during the first \`on\` metres of each period */
  float dashes(float s, float period, float on, float w) {
    float a = (s - w * 0.5) / period, b = (s + w * 0.5) / period, k = on / period;
    return ((floor(b) * k + min(fract(b), k)) - (floor(a) * k + min(fract(a), k))) / max(b - a, 1e-5);
  }
`;

/** end of every fragment shader of the hall: works in a floating point target and directly on the canvas */
export const OUTPUT = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

/** full screen triangle: position is already in clip space */
export const SCREEN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
