/** Sky of a late afternoon, and the water of the harbour that reflects it. */
import * as THREE from 'three';

/** towards the sun: from the west and a little from the south, so that the avenue and the square keep the light */
export const TO_SUN = new THREE.Vector3(-0.72, 0.58, 0.4).normalize();
export const SUN_COLOR = new THREE.Color(1, 0.83, 0.62);
export const HAZE = new THREE.Color(0.74, 0.70, 0.67);

const SKY = /* glsl */ `
  uniform vec3 uSun; uniform float uTime;
  float sh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float sn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(sh(i), sh(i + vec2(1, 0)), f.x), mix(sh(i + vec2(0, 1)), sh(i + 1.0), f.x), f.y); }
  float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * sn(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
  vec3 sky(vec3 d, float clouds) {
    float y = max(d.y, 0.0), s = max(dot(d, uSun), 0.0);
    vec3 c = mix(vec3(0.80, 0.72, 0.64), vec3(0.34, 0.50, 0.76), smoothstep(0.0, 0.30, y));
    c = mix(c, vec3(0.10, 0.21, 0.47), smoothstep(0.18, 0.95, y));
    c += vec3(1.0, 0.55, 0.22) * (0.30 * pow(s, 6.0) + 0.55 * pow(s, 60.0)) * (1.0 - 0.4 * y);
    if (clouds > 0.5 && d.y > 0.015) {
      vec2 p = d.xz / (d.y + 0.16) * 1.15 + uTime * 0.004;
      float f = fbm(p), k = smoothstep(0.50, 0.78, f + 0.06 * fbm(p * 5.0)) * smoothstep(0.015, 0.16, d.y);
      float shade = smoothstep(-0.05, 0.22, f - fbm(p + uSun.xz * 0.16));
      c = mix(c, mix(vec3(0.52, 0.53, 0.60), vec3(1.25, 1.05, 0.86), shade) * (0.85 + 0.5 * pow(s, 4.0)), k * 0.88);
    }
    return c;
  }
`;

export class Sky {
  readonly group = new THREE.Group();
  private readonly time = { value: 0 };
  private readonly disc = { value: 1 };
  private readonly dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private readonly water: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor(edge: number) {
    const shared = { uSun: { value: TO_SUN }, uTime: this.time };
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { ...shared, uDisc: this.disc },
      vertexShader: /* glsl */ `varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */ `varying vec3 vDir; uniform float uDisc; ${SKY}
        void main() {
          vec3 d = normalize(vDir), c = sky(d, 1.0);
          // hills on the other shore
          float a = atan(d.z, d.x), h = 0.018 + 0.034 * sn(vec2(a * 5.0, 1.0)) + 0.014 * sn(vec2(a * 17.0, 4.0));
          c = mix(c, vec3(0.36, 0.42, 0.52), 0.75 * (1.0 - smoothstep(h - 0.002, h + 0.002, d.y)));
          c += uDisc * vec3(14.0, 10.0, 6.5) * smoothstep(0.99955, 0.9998, dot(d, uSun));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.dome.frustumCulled = false; this.dome.renderOrder = -10; this.dome.name = 'ciel';
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(700, 420), new THREE.ShaderMaterial({
      uniforms: { ...shared, uHaze: { value: HAZE } },
      vertexShader: /* glsl */ `varying vec3 vAt; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vAt = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `varying vec3 vAt; uniform vec3 uHaze; ${SKY}
        void main() {
          vec3 eye = vAt - cameraPosition; float far = length(eye); eye /= far;
          vec2 p = vAt.xz; float t = uTime, calm = 1.0 / (1.0 + far * 0.02), k = 0.06;
          #define WAVE(q) (sn(q * 0.55 + vec2(t * 0.35, t * 0.2)) + 0.5 * sn(q * 1.7 - vec2(t * 0.5, -t * 0.35)) + 0.22 * sn(q * 4.6 + t * 0.8) * calm)
          float h = WAVE(p); vec3 n = normalize(vec3((h - WAVE((p + vec2(k, 0.0)))) * 0.75 * calm, k * 3.4, (h - WAVE((p + vec2(0.0, k)))) * 0.75 * calm));
          vec3 r = reflect(eye, n); r.y = abs(r.y);
          float f = 0.03 + 0.97 * pow(1.0 - max(dot(-eye, n), 0.0), 5.0);
          vec3 c = mix(vec3(0.012, 0.055, 0.065) + 0.02 * h, sky(r, 0.0), clamp(f, 0.0, 0.92));
          c += vec3(6.0, 4.2, 2.4) * pow(max(dot(r, uSun), 0.0), 700.0) + vec3(0.5, 0.33, 0.17) * pow(max(dot(r, uSun), 0.0), 40.0);
          gl_FragColor = vec4(mix(c, uHaze, smoothstep(60.0, 380.0, far)), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.water.rotation.x = -Math.PI / 2; this.water.position.set(0, -1.15, edge + 210); this.water.name = 'eau';
    this.group.add(this.dome, this.water);
  }

  /** the disc of the sun would leave bright spots in the light of the surroundings */
  photo(on: boolean): void { this.disc.value = on ? 0 : 1; }
  update(dt: number): void { this.time.value += dt; }
  dispose(): void { for (const m of [this.dome, this.water]) { m.geometry.dispose(); m.material.dispose(); } }
}
