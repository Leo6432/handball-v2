/**
 * Material of everything that is built: stands, walls, roof. One cheap shader without lights: the light of the court is baked per vertex,
 * the details (joints, seats, steps, windows) are computed in pixels, so that they do not flicker in the distance.
 */
import * as THREE from 'three';
import { FILTERS, NOISE, OUTPUT } from './glsl';
import { courtGlow } from './glow';
import type { Builder } from './builder';
import type { HallUniforms } from './shared';

const VERTEX = /* glsl */ `
  attribute float aKind;
  attribute float aGlow;
  varying vec3 vColor;
  varying vec3 vNormalW;
  varying vec3 vWorld;
  varying vec2 vPlace;
  varying float vKind;
  varying float vGlow;
  void main() {
    vColor = color; vNormalW = normal; vPlace = uv; vKind = aKind; vGlow = aGlow;
    vWorld = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vNormalW;
  varying vec3 vWorld;
  varying vec2 vPlace;
  varying float vKind;
  varying float vGlow;
  uniform float uCourt, uHouse, uLamps, uTime;
  uniform vec3 uWash, uHaze, uHouseColor, uCourtColor;
  ${NOISE}
  ${FILTERS}

  void main() {
    vec3 albedo = vColor, emit = vec3(0.0), n = normalize(vNormalW);
    float kind = floor(vKind + 0.5), gloss = 0.0, open = 1.0;
    float wu = max(length(vec2(dFdx(vPlace.x), dFdy(vPlace.x))), 1e-5), wv = max(length(vec2(dFdx(vPlace.y), dFdy(vPlace.y))), 1e-5);
    vec3 toEye = cameraPosition - vWorld;
    float dist = length(toEye);
    if (kind < 0.5) {                                    // concrete, steel in the dark
      albedo *= 0.9 + 0.2 * vnoise(vWorld.xz * 0.7 + vWorld.y * 0.9);
    } else if (kind < 1.5) {                             // seats: gap of 6 cm between two shells, round corners
      float s = fract(vPlace.x), place = floor(vPlace.x), w = wu;
      float shell = below(abs(s - 0.5), 0.44, w);
      float corner = length(max(vec2(abs(s - 0.5) - 0.36, vPlace.y - 0.92), 0.0) * vec2(1.0, 0.9));
      shell *= 1.0 - smoothstep(0.075 - w, 0.085 + w, corner);
      if (shell < 0.35 && w < 0.4) discard;
      float r = hash12(vec2(place, floor(vWorld.y * 3.1) + floor(vWorld.x * 0.11) * 7.0));
      albedo *= 0.82 + 0.36 * r;
      open = vPlace.y < 0.5 ? 0.62 + 0.38 * smoothstep(0.5, 0.1, vPlace.y) : 0.72 + 0.28 * smoothstep(0.5, 0.95, vPlace.y);
      gloss = 0.35;
    } else if (kind < 2.5) {                             // steps: bright edge
      float edge = band(vPlace.y, 0.0, 0.045, wv);
      albedo = mix(albedo * (0.86 + 0.28 * vnoise(vWorld.xz * 1.7)), vec3(0.42, 0.40, 0.33), edge * 0.55);
      open = 0.55 + 0.45 * smoothstep(0.9, 0.0, vPlace.y);
    } else if (kind < 3.5) {                             // rails, trusses
      gloss = 0.8;
    } else if (kind < 4.5) {                             // light sources; the strength is in v
      emit = vColor * vPlace.y;
      albedo = vec3(0.02);
    } else if (kind < 5.5) {                             // corridor behind the seats: neon light on a pale wall
      float v = vPlace.y, side = abs(fract(vPlace.x / 2.6) - 0.5);
      emit = mix(vec3(0.34, 0.31, 0.25), vec3(0.62, 0.58, 0.48), v) * (0.30 + 0.70 * smoothstep(0.0, 0.7, v));
      emit *= 0.16 + 0.84 * smoothstep(1.0, 0.55, v + side * 0.2);
      albedo = vec3(0.03);
    } else if (kind < 6.5) {                             // boxes behind glass
      float cell = floor(vPlace.x / 3.2), s = fract(vPlace.x / 3.2) * 3.2, h = hash11(cell * 1.7 + floor(vWorld.y) * 3.1);
      float frame = 1.0 - band(s, 0.06, 3.14, wu);
      float lit = h > 0.28 ? 0.35 + 0.65 * h : 0.05;
      vec3 warm = mix(vec3(1.0, 0.72, 0.42), vec3(0.85, 0.92, 1.0), step(0.86, h));
      // light under the ceiling, people standing behind the glass
      float people = 0.0;
      for (int i = 0; i < 4; i++) {
        float x = 0.4 + 0.75 * float(i) + (hash12(vec2(cell, float(i))) - 0.5) * 0.4, tall = 0.62 + 0.12 * hash12(vec2(float(i), cell + 9.0));
        people = max(people, step(0.35, hash12(vec2(cell + 4.0, float(i) * 3.0))) * max(smoothstep(0.24 + wu, 0.18, abs(s - x)) * step(vPlace.y, tall - 0.14), smoothstep(0.11 + wu, 0.07, length(vec2(s - x, (vPlace.y - tall + 0.04) * 2.2)))));
      }
      emit = warm * lit * (0.10 + 0.42 * smoothstep(0.1, 1.0, vPlace.y)) * (1.0 - 0.82 * people) * (1.0 - 0.9 * frame) * (0.45 + 0.55 * uHouse);
      albedo = vec3(0.02);
      gloss = 0.5;
    } else if (kind < 7.5) {                             // panels of two metres, thin joints
      float joint = 1.0 - band(fract(vPlace.x / 2.4) * 2.4, 0.012, 2.388, wu);
      albedo *= (0.94 + 0.12 * hash11(floor(vPlace.x / 2.4))) * (1.0 - 0.55 * joint);
      gloss = 0.25;
    } else {                                             // hanging cloth: folds
      albedo *= 0.72 + 0.4 * vnoise(vec2(vPlace.x * 3.1, vPlace.y * 0.15 + 3.0));
    }
    vec3 v = toEye / dist;
    // lamps of the public shine from the ceiling
    float down = 0.55 + 0.45 * n.y;
    vec3 light = uCourtColor * vGlow * uCourt + uHouseColor * uHouse * down * open + uWash * (0.35 + 0.65 * max(0.0, -n.y * 0.2 + 0.6));
    vec3 color = albedo * light + emit * mix(1.0, uLamps, step(3.5, kind) * step(kind, 4.5) * step(4.0, vPlace.y));
    // smooth surfaces catch the light of the court
    float rim = pow(1.0 - abs(dot(v, n)), 4.0);
    color += (gloss * (0.04 + 0.5 * rim)) * light * 0.35;
    // the air of the hall is not completely clear
    float air = 1.0 - exp(-dist * 0.0065);
    color = mix(color, uHaze * (0.25 + 0.75 * uCourt), air);
    gl_FragColor = vec4(color, 1.0);
    ${OUTPUT}
  }
`;

export interface HouseLight { color: string; level: number; }

export class HallMaterial {
  readonly material: THREE.ShaderMaterial;
  /** 1 = lamps as the camera sees them, less when they are photographed for the environment map */
  readonly lamps = { value: 1 };

  constructor(hall: HallUniforms, house: THREE.Color, court: THREE.Color) {
    this.material = new THREE.ShaderMaterial({
      name: 'salle', vertexShader: VERTEX, fragmentShader: FRAGMENT, vertexColors: true, side: THREE.DoubleSide,
      uniforms: { uCourt: hall.uCourt, uHouse: hall.uHouse, uWash: hall.uWash, uHaze: hall.uHaze, uTime: hall.uTime, uLamps: this.lamps, uHouseColor: { value: house }, uCourtColor: { value: court } },
    });
  }

  /** geometry with the light of the court on each vertex */
  static bake(b: Builder): THREE.BufferGeometry {
    const g = b.geometry('aKind'), n = b.count, glow = new Float32Array(n), { position: p, normal: q } = b;
    for (let i = 0; i < n; i++) glow[i] = courtGlow(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], q[i * 3], q[i * 3 + 1], q[i * 3 + 2]);
    g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
    return g;
  }

  dispose(): void { this.material.dispose(); }
}
