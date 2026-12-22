/**
 * From the light of the hall to the picture of the television: exposure, curve, colours. The same GLSL function is used by the last
 * pass and, when the scene is drawn directly on the canvas, by the materials themselves.
 */
import * as THREE from 'three';

/** gain before the curve */
export const EXPOSURE = 1.06;

export const TONE = /* glsl */ `
  /**
   * Curve of Uchimura ("Gran Turismo"): the middle tones stay linear like in a television camera, deep blacks, soft shoulder.
   * Compared by eye with AgX (greyish shirts, dull floor) and ACES (orange skin, crushed stands) on the same pictures.
   */
  vec3 tvCurve(vec3 x) {
    const float m = 0.24, a = 1.06, l = 0.34, c = 1.28;
    const float l0 = (1.0 - m) * l / a, s0 = m + l0, s1 = m + a * l0, c2 = a / (1.0 - s1);
    vec3 toe = m * pow(max(x, 0.0) / m, vec3(c)), line = m + a * (x - m), shoulder = 1.0 - (1.0 - s1) * exp(-c2 * (x - s0));
    vec3 w0 = 1.0 - smoothstep(0.0, m, x), w2 = step(s0, x);
    return toe * w0 + line * (1.0 - w0 - w2 * (1.0 - w0)) * (1.0 - w2) + shoulder * w2;
  }
  vec3 tvTone(vec3 x) {
    // very strong lights lose their colour, like on a sensor
    float peak = max(x.r, max(x.g, x.b));
    x = mix(x, vec3(peak), 0.42 * smoothstep(1.2, 7.0, peak));
    x = tvCurve(x);
    // grading: a little more colour, cold shadows, warm lights
    float y = dot(x, vec3(0.2126, 0.7152, 0.0722));
    x = mix(vec3(y), x, 1.10);
    x *= mix(vec3(0.965, 0.995, 1.055), vec3(1.012, 1.0, 0.982), smoothstep(0.02, 0.45, y));
    return clamp(x, 0.0, 1.0);
  }
`;

/** makes the curve available to every material through renderer.toneMapping = CustomToneMapping */
export function installTone(): void {
  const chunk = THREE.ShaderChunk as Record<string, string>, name = 'tonemapping_pars_fragment', stub = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
  if (chunk[name].includes(stub)) chunk[name] = chunk[name].replace(stub, `${TONE}\nvec3 CustomToneMapping( vec3 color ) { return tvTone( color * toneMappingExposure ); }`);
}
