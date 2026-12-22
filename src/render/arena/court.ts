/**
 * Floor of the hall: vinyl laid in rolls, painted lines, lettering, wear, varnish.
 *
 * The lines are not in a texture: the shader computes which part of the pixel they cover, so they are sharp in a close-up and calm from
 * the television camera. The varnish reflects the hall (environment map corrected for the size of the hall), the LED boards (computed
 * exactly, with the message of the moment) and, in high quality, the players (mirror image, blurred by their height).
 */
import * as THREE from 'three';
import { COURT, GOAL } from '../../shared/constants';
import type { LedBoards } from './boards';
import { LED } from './boards';
import { FILTERS, NOISE, OUTPUT } from './glsl';
import type { CourtLights, FloorShade } from './lights';
import { AMBIENT } from './lights';
import { BOARDS } from './plan';
import type { HallPlan } from './plan';
import type { HallUniforms } from './shared';
import { FIELD_RANGE, PAINT } from './textures';
import type { Theme } from './theme';

const VERTEX = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vAmbient;
  uniform samplerCube uEnv;
  uniform float uEnvLod;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    // light that falls on the floor from the whole hall: the same for every point
    vAmbient = textureLod(uEnv, vec3(0.0, 1.0, 0.0), uEnvLod).rgb;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const f = (n: number) => n.toFixed(4);

const FRAGMENT = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vAmbient;
  uniform vec3 uCourtColor, uAreaColor, uOutColor, uLineColor, uCircleColor, uInk, uInkOut;
  uniform sampler2D uPaint, uGrain, uShade;
  uniform vec4 uShadeRect;
  uniform vec3 uLampA, uLampB;
  uniform samplerCube uEnv;
  uniform float uEnvLod, uEnvLevel;
  uniform vec3 uBoxMin, uBoxMax;
  uniform vec3 uWash;
  /** light spots of the presentation: x, z, radius, strength */
  uniform vec4 uSpots[4];
  uniform vec3 uSpotColors[4];
  #ifdef MIRROR
    uniform sampler2D uMirror;
    uniform mat4 uMirrorMatrix;
  #endif
  ${FILTERS}
  ${NOISE}
  ${LED}

  const float HL = ${f(COURT.halfLength)}, HW = ${f(COURT.halfWidth)}, LW = ${f(COURT.lineWidth)}, GW = ${f(GOAL.halfWidth)};

  /** size of the pixel along a direction of the floor */
  float along(vec2 g, vec2 dx, vec2 dy) { return max(length(vec2(dot(g, dx), dot(g, dy))), 1e-5); }

  /** part of the pixel covered by the lines; returns also the part inside the court, the goal areas, the throw-off disc */
  float lines(vec2 p, vec2 dx, vec2 dy, out float court, out float area, out float disc) {
    vec2 a = abs(p);
    float wx = along(vec2(1.0, 0.0), dx, dy), wz = along(vec2(0.0, 1.0), dx, dy);
    court = below(a.x, HL, wx) * below(a.y, HW, wz);
    float inside = below(a.x, HL - LW, wx) * below(a.y, HW - LW, wz);
    float line = court - inside;
    // goal line between the posts
    line = max(line, band(a.x, HL - ${f(COURT.goalLineWidth)}, HL, wx) * band(p.y, -GW, GW, wz));
    // goal area and free throw line: distance to the segment between the posts
    vec2 q = vec2(HL - a.x, max(0.0, a.y - GW));
    float d = length(q);
    vec2 g = d > 1e-4 ? vec2(-sign(p.x) * q.x, sign(p.y) * q.y) / d : vec2(1.0, 0.0);
    float w = along(g, dx, dy);
    area = below(d, ${f(COURT.goalArea)}, w) * court;
    line = max(line, band(d, ${f(COURT.goalArea - COURT.lineWidth)}, ${f(COURT.goalArea)}, w) * court);
    // dashes of 15 cm, symmetrical from the middle of the goal
    float arc = a.y < GW ? a.y : GW + atan(q.y, max(q.x, 1e-4)) * ${f(COURT.freeThrow - COURT.lineWidth / 2)};
    float wa = along(vec2(-g.y, g.x), dx, dy);
    line = max(line, band(d, ${f(COURT.freeThrow - COURT.lineWidth)}, ${f(COURT.freeThrow)}, w) * dashes(arc + 0.075, 0.30, 0.15, wa) * inside);
    // seven metre line, line of the goalkeeper
    line = max(line, band(a.x, HL - ${f(COURT.sevenMetre)}, HL - ${f(COURT.sevenMetre - COURT.lineWidth)}, wx) * band(p.y, -0.5, 0.5, wz));
    line = max(line, band(a.x, HL - ${f(COURT.goalkeeperLine)}, HL - ${f(COURT.goalkeeperLine - COURT.lineWidth)}, wx) * band(p.y, -0.075, 0.075, wz));
    // centre line, disc of the throw-off
    line = max(line, band(p.x, -LW * 0.5, LW * 0.5, wx) * inside);
    float c = length(p), wc = along(c > 1e-4 ? p / c : vec2(1.0, 0.0), dx, dy);
    disc = below(c, ${f(COURT.throwOffRadius)}, wc);
    line = max(line, disc - below(c, ${f(COURT.throwOffRadius - COURT.lineWidth)}, wc));
    // substitution lines: 15 cm on both sides of the side line of the benches
    line = max(line, band(a.x, ${f(COURT.subZone - COURT.lineWidth)}, ${f(COURT.subZone)}, wx) * band(p.y, HW - 0.15, HW + 0.15, wz));
    return line;
  }

  /** light that comes along a direction from the hall: the cube was taken in the middle of a box of this size */
  vec3 hall(vec3 p, vec3 r, float rough) {
    vec3 far = max((uBoxMax - p) / r, (uBoxMin - p) / r);
    vec3 dir = p + r * min(min(far.x, far.y), far.z) - vec3(0.0, 1.5, 0.0);
    return textureLod(uEnv, dir, uEnvLod * rough * (2.0 - rough)).rgb * uEnvLevel;
  }

  float cdf(float x) { return smoothstep(-1.0, 1.0, x); }

  /** reflection of the boards: exact wall, height blurred by the way of the light; alpha = part of the reflection that they fill */
  vec4 boards(vec3 p, vec3 r, float cone) {
    vec3 total = vec3(0.0); float cover = 0.0;
    vec4 t = vec4((${f(BOARDS.farZ)} - p.z) / r.z, (${f(BOARDS.endX)} - p.x) / r.x, (-${f(BOARDS.endX)} - p.x) / r.x, (${f(BOARDS.nearZ)} - p.z) / r.z);
    for (int i = 0; i < 4; i++) {
      float d = i == 0 ? t.x : i == 1 ? t.y : i == 2 ? t.z : t.w;
      if (d <= 0.0 || d > 60.0) continue;
      vec3 h = p + r * d;
      float s = i == 0 ? h.x : i == 1 ? h.z : i == 2 ? -h.z : -h.x;
      float half_ = i == 0 ? 21.6 : i == 3 ? 18.0 : 10.8, soft = d * cone;
      float k = cdf((h.y - 0.06) / soft) - cdf((h.y - ${f(0.06 + BOARDS.height)}) / soft);
      k *= cdf((half_ - abs(s)) / (soft * 0.5 + 0.05));
      if (k > 0.001) { total += ledGlow(s) * k; cover += k; }
    }
    return vec4(total, min(cover, 1.0));
  }

  void main() {
    vec2 p = vWorld.xz, dx = dFdx(p), dy = dFdy(p);
    float pixel = max(length(dx), length(dy));

    /* paint */
    float court, area, disc;
    float line = lines(p, dx, dy, court, area, disc);
    vec4 paint = texture2D(uPaint, vec2(p.x, p.y) / vec2(${f(2 * PAINT.halfX)}, ${f(2 * PAINT.halfZ)}) + 0.5);
    float range = ${f((2 * PAINT.halfX) / 2048 * FIELD_RANGE * 2)};
    float within = step(abs(p.x), ${f(PAINT.halfX)}) * step(abs(p.y), ${f(PAINT.halfZ)});
    vec2 letters = clamp((paint.rg - 0.5) * range / max(pixel, 0.004) + 0.5, 0.0, 1.0) * within;
    vec3 albedo = mix(uOutColor, uCourtColor, court);
    albedo = mix(albedo, uInk, letters.x * court);
    albedo = mix(albedo, uAreaColor, area);
    albedo = mix(albedo, uCircleColor, disc);
    albedo = mix(albedo, uInkOut, letters.y * (1.0 - court));
    albedo = mix(albedo, uLineColor, line);

    /* material: rolls of two metres, clouds, marks of the shoes, fine grain */
    vec4 clouds = texture2D(uGrain, p * 0.043), wide = texture2D(uGrain, p.yx * 0.0131 + 0.37);
    vec2 cell = p / 0.34;
    vec4 grain = texture2D(uGrain, cell);
    float detail = 1.0 - smoothstep(0.0012, 0.006, pixel);
    float seam = band(fract((p.y + 1.0) * 0.5) * 2.0, 0.0, 0.004, along(vec2(0.0, 1.0), dx, dy));
    float roll = hash11(floor((p.y + 1.0) * 0.5) + 3.0) - 0.5;
    float marks = paint.b * within;
    albedo *= 0.955 + 0.09 * (clouds.b * 0.6 + wide.b * 0.4) + roll * 0.018;
    albedo *= 1.0 - marks * 0.42;
    albedo *= 1.0 - seam * 0.35;
    albedo *= mix(1.0, 0.94 + 0.12 * grain.a, detail);

    /* light */
    vec2 at = (p - uShadeRect.xy) / uShadeRect.zw;
    vec2 texel = 0.62 / vec2(textureSize(uShade, 0));
    vec3 shade = (texture2D(uShade, at + texel).rgb + texture2D(uShade, at - texel).rgb + texture2D(uShade, at + vec2(texel.x, -texel.y)).rgb + texture2D(uShade, at + vec2(-texel.x, texel.y)).rgb) * 0.25;
    vec2 edge = smoothstep(vec2(0.0), vec2(0.015), at) * smoothstep(vec2(0.0), vec2(0.015), 1.0 - at);
    shade = mix(vec3(1.0), shade, edge.x * edge.y);
    // the projectors are turned towards the court: the light fades around it
    float outside = max(abs(p.x) - HL, (abs(p.y) - HW) * 1.15);
    float pool = (1.0 - 0.62 * smoothstep(0.2, 6.5, outside)) * (1.05 - 0.17 * dot(p / vec2(22.0, 12.0), p / vec2(22.0, 12.0)) * 0.5);
    vec3 light = (uLampA * shade.r + uLampB * shade.g) * pool + vAmbient * uEnvLevel * shade.b * mix(1.0, pool, 0.5);
    light += uWash * 0.05;
    for (int i = 0; i < 4; i++) {
      vec4 s = uSpots[i];
      if (s.w <= 0.0) continue;
      float r = length(p - s.xy) / s.z;
      light += uSpotColors[i] * s.w * (1.0 - smoothstep(0.72, 1.0, r)) * (0.75 + 0.25 * r) * mix(1.0, shade.r, 0.6);
    }
    vec3 color = albedo * light;

    /* varnish */
    vec3 toEye = cameraPosition - vWorld;
    float dist = length(toEye);
    vec3 v = toEye / dist;
    // the floor is never perfectly flat: long soft waves, then the grain in a close-up
    vec2 slope = (clouds.rg - 0.5) * 0.010 + (texture2D(uGrain, p * 0.21).rg - 0.5) * 0.012 + (grain.rg - 0.5) * 0.09 * detail;
    vec3 n = normalize(vec3(slope.x, 1.0, slope.y));
    vec3 r = reflect(-v, n);
    r.y = abs(r.y);
    float gloss = clamp(0.30 + (clouds.b - 0.5) * 0.10 - paint.a * within * 0.45 + marks * 0.35 + (1.0 - detail) * 0.02 + roll * 0.03, 0.13, 0.7);
    float cosine = clamp(dot(v, n), 0.0, 1.0);
    float fresnel = 0.035 + (0.72 - 0.42 * gloss) * pow(1.0 - cosine, 5.0);
    vec4 led = boards(vWorld, r, 0.05 + gloss * 0.42);
    vec3 mirror = mix(hall(vWorld, r, gloss), led.rgb, led.a);
    #ifdef MIRROR
      vec4 m = uMirrorMatrix * vec4(vWorld, 1.0);
      vec2 uv = m.xy / m.w + slope * vec2(0.9, 2.4) * clamp(6.0 / dist, 0.1, 1.0);
      vec4 bodies = texture2D(uMirror, uv);
      mirror = mirror * (1.0 - bodies.a) + bodies.rgb;
    #endif
    color = color * (1.0 - fresnel) + mirror * fresnel;
    gl_FragColor = vec4(color, 1.0);
    ${OUTPUT}
  }
`;

const color = (hex: string) => new THREE.Color(hex);

export class CourtFloor {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;

  constructor(theme: Theme, plan: HallPlan, boards: LedBoards, hall: HallUniforms, private readonly lights: CourtLights, shade: FloorShade, paint: THREE.Texture, grain: THREE.Texture) {
    this.material = new THREE.ShaderMaterial({
      name: 'sol', vertexShader: VERTEX, fragmentShader: FRAGMENT,
      uniforms: {
        uCourtColor: { value: color(theme.court) }, uAreaColor: { value: color(theme.area) }, uOutColor: { value: color(theme.runoff) }, uLineColor: { value: color('#f4f6f8') },
        uCircleColor: { value: color(theme.circle) }, uInk: { value: color(theme.ink) }, uInkOut: { value: color(theme.inkOut) },
        uPaint: { value: paint }, uGrain: { value: grain }, uShade: { value: shade.target.texture }, uShadeRect: { value: lights.rect },
        uLampA: { value: new THREE.Color() }, uLampB: { value: new THREE.Color() },
        uEnv: { value: null }, uEnvLod: { value: 5 }, uEnvLevel: { value: AMBIENT },
        uBoxMin: { value: new THREE.Vector3(plan.walls.x0 * 0.78, -0.5, plan.walls.z0 * 0.78) }, uBoxMax: { value: new THREE.Vector3(plan.walls.x1 * 0.78, plan.lamps[0].y, plan.walls.z1 * 0.78) },
        uSpots: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) }, uSpotColors: { value: Array.from({ length: 4 }, () => new THREE.Color()) },
        uMirror: { value: null }, uMirrorMatrix: { value: new THREE.Matrix4() },
        uWash: hall.uWash, ...boards.uniforms,
      },
    });
    const g = new THREE.PlaneGeometry(plan.walls.x1 - plan.walls.x0, plan.walls.z1 - plan.walls.z0);
    g.rotateX(-Math.PI / 2);
    g.translate((plan.walls.x1 + plan.walls.x0) / 2, 0, (plan.walls.z1 + plan.walls.z0) / 2);
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.name = 'sol';
    this.mesh.receiveShadow = false;
    // drawn first: it fills most of the picture, and its shader is the most expensive one, but nothing is hidden behind it for long
    this.mesh.renderOrder = -1;
  }

  setEnvironment(texture: THREE.Texture | null, lod: number): void { this.material.uniforms.uEnv.value = texture; this.material.uniforms.uEnvLod.value = lod; }

  setMirror(texture: THREE.Texture | null, matrix: THREE.Matrix4): void {
    const u = this.material.uniforms, on = !!texture;
    u.uMirror.value = texture; u.uMirrorMatrix.value = matrix;
    if (on !== !!this.material.defines.MIRROR) { if (on) this.material.defines.MIRROR = 1; else delete this.material.defines.MIRROR; this.material.needsUpdate = true; }
  }

  /** light of this image */
  update(ambient: number): void {
    const u = this.material.uniforms;
    u.uLampA.value.copy(this.lights.tint).multiplyScalar(this.lights.floorPower(0));
    u.uLampB.value.copy(this.lights.tint).multiplyScalar(this.lights.floorPower(1));
    u.uEnvLevel.value = ambient;
  }

  spot(i: number, x: number, z: number, radius: number, strength: number, tint: THREE.Color): void {
    const u = this.material.uniforms;
    u.uSpots.value[i].set(x, z, radius, strength); u.uSpotColors.value[i].copy(tint);
  }

  dispose(): void { this.mesh.geometry.dispose(); this.material.dispose(); }
}
