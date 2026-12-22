/**
 * LED boards around the court: strips of light drawn once on a canvas, a playlist, and a big reaction to the goals. The same GLSL
 * function gives the light of the boards to the varnished floor, so that the reflection always shows the message of the moment.
 */
import * as THREE from 'three';
import { OUTPUT } from './glsl';
import { BOARDS } from './plan';
import type { HallUniforms } from './shared';
import { canvas2d, fitText, WIDE } from './textures';
import { brighten, darken, luminance, mixHex, upper } from './theme';
import type { Theme } from './theme';

const STRIPS = 8, WIDTH = 2048, HEIGHT = 128, PAD = 8;
/** metres shown by one strip */
export const STRIP_LENGTH = (WIDTH / (HEIGHT - 2 * PAD)) * BOARDS.height;

export const enum Strip { Title, Sept, Home, Away, Words, Noise, GoalHome, GoalAway, Live }

export interface BoardTeam { name: string; abbr: string; color: string; second: string; }

/** light of the boards at a place: `s` metres along the wall, `v` 0 bottom .. 1 top */
export const LED = /* glsl */ `
  uniform sampler2D uLedMap, uLedLive, uLedGlow;
  /** strip shown, next strip, progress of the change 0..1, kind of change */
  uniform vec4 uLedShow;
  /** scroll in metres, white flash, level, time */
  uniform vec4 uLedMood;
  const float LED_LENGTH = ${STRIP_LENGTH.toFixed(4)};

  vec3 ledStrip(float strip, vec2 uv, vec2 gx, vec2 gy) {
    float y = (${PAD}.0 + clamp(uv.y, 0.0, 1.0) * ${HEIGHT - 2 * PAD}.0) / ${HEIGHT}.0;
    float k = ${((HEIGHT - 2 * PAD) / HEIGHT).toFixed(4)};
    if (strip > 7.5) return textureGrad(uLedLive, vec2(uv.x, y), gx * vec2(1.0, k), gy * vec2(1.0, k)).rgb;
    return textureGrad(uLedMap, vec2(uv.x, (${STRIPS - 1}.0 - strip + y) / ${STRIPS}.0), gx * vec2(1.0, k / ${STRIPS}.0), gy * vec2(1.0, k / ${STRIPS}.0)).rgb;
  }
  /** 0 = first strip, 1 = second one; the changes run along the wall or roll from the top */
  float ledChange(float s, float v) {
    float t = uLedShow.z;
    if (t <= 0.0) return 0.0;
    if (t >= 1.0) return 1.0;
    if (uLedShow.w < 0.5) return step(fract(s / 4.6 + v * 0.16), t);
    if (uLedShow.w < 1.5) return step(1.0 - t, v);
    return step(abs(fract(s / LED_LENGTH) - 0.5) * 2.0, t);
  }
  vec3 ledLight(float s, float v) {
    vec2 uv = vec2((s + uLedMood.x) / LED_LENGTH, v), gx = dFdx(uv), gy = dFdy(uv);
    vec3 c = ledChange(s, v) < 0.5 ? ledStrip(uLedShow.x, uv, gx, gy) : ledStrip(uLedShow.y, uv, gx, gy);
    return (c + uLedMood.y) * uLedMood.z;
  }
  /** same light, very blurred: average over the height of the wall */
  vec3 ledGlow(float s) {
    float x = (s + uLedMood.x) / LED_LENGTH, k = ledChange(s, 0.5);
    float a = (uLedShow.x + 0.5) / 9.0, b = (uLedShow.y + 0.5) / 9.0;
    return (mix(texture2D(uLedGlow, vec2(x, a)).rgb, texture2D(uLedGlow, vec2(x, b)).rgb, k) + uLedMood.y) * uLedMood.z;
  }
`;

const VERTEX = /* glsl */ `
  attribute vec2 aLed;
  varying vec2 vLed;
  varying vec3 vToEye;
  varying vec3 vNormalW;
  void main() {
    vLed = aLed; vNormalW = normal;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vToEye = cameraPosition - w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec2 vLed;
  varying vec3 vToEye;
  varying vec3 vNormalW;
  ${LED}
  void main() {
    vec3 c = ledLight(vLed.x, vLed.y / ${BOARDS.height.toFixed(3)});
    // the lamps are 8 mm apart: visible only in a close-up
    vec2 cell = vLed / 0.008;
    float size = max(length(dFdx(cell)), length(dFdy(cell)));
    float near = 1.0 - smoothstep(0.16, 0.5, size);
    if (near > 0.0) {
      vec2 q = fract(cell) - 0.5;
      float dot2 = 1.0 - smoothstep(0.30 - size, 0.36 + size, length(q));
      c *= mix(1.0, dot2 * 2.3 + 0.12, near);
    }
    // seen from the side the lamps look darker
    float facing = clamp(dot(normalize(vToEye), vNormalW), 0.0, 1.0);
    c = c * mix(0.62, 1.0, smoothstep(0.0, 0.5, facing)) + 0.004;
    gl_FragColor = vec4(c, 1.0);
    ${OUTPUT}
  }
`;

/** order of the evening, in seconds */
const PLAYLIST: readonly [Strip, number, number][] = [
  // strip, duration, speed of the scroll in m/s
  [Strip.Title, 9, 0], [Strip.Home, 7, 0.35], [Strip.Sept, 8, 0], [Strip.Words, 8, -0.4], [Strip.Title, 8, 0], [Strip.Noise, 6, 0], [Strip.Sept, 7, 0.35], [Strip.Away, 5, 0], [Strip.Words, 7, 0],
];

export class LedBoards {
  readonly uniforms: { uLedMap: { value: THREE.Texture | null }; uLedLive: { value: THREE.Texture | null }; uLedGlow: { value: THREE.Texture | null }; uLedShow: { value: THREE.Vector4 }; uLedMood: { value: THREE.Vector4 } };
  readonly material: THREE.ShaderMaterial;
  /** average light of the boards now: used by the wash on the first rows */
  private readonly live = canvas2d(WIDTH, HEIGHT);
  private readonly glow = canvas2d(64, 9);
  private readonly map: THREE.CanvasTexture;
  private readonly liveMap: THREE.CanvasTexture;
  private readonly glowMap: THREE.CanvasTexture;
  private index = 0;
  private left: number;
  private speed = 0;
  private change = 1;
  /** urgent messages: goal, time-out, half-time */
  private readonly queue: { strip: Strip; time: number; speed: number; kind: number }[] = [];
  private flash = 0;

  constructor(private readonly theme: Theme, private readonly teams: readonly [BoardTeam, BoardTeam], hall: HallUniforms) {
    const atlas = canvas2d(WIDTH, HEIGHT * STRIPS);
    for (let i = 0; i < STRIPS; i++) this.strip(atlas, i);
    this.map = texture(atlas.canvas);
    this.liveMap = texture(this.live.canvas);
    this.glow.imageSmoothingQuality = 'high';
    this.glow.drawImage(atlas.canvas, 0, 0, WIDTH, HEIGHT * STRIPS, 0, 0, 64, STRIPS);
    this.glowMap = texture(this.glow.canvas);
    this.glowMap.generateMipmaps = false; this.glowMap.minFilter = THREE.LinearFilter; this.glowMap.flipY = false;
    this.uniforms = {
      uLedMap: { value: this.map }, uLedLive: { value: this.liveMap }, uLedGlow: { value: this.glowMap },
      uLedShow: { value: new THREE.Vector4(PLAYLIST[0][0], PLAYLIST[0][0], 0, 0) }, uLedMood: { value: new THREE.Vector4(0, 0, 1, 0) },
    };
    this.left = PLAYLIST[0][1];
    this.message('SEPT MÈTRES', theme.led, theme.ledInk);
    this.material = new THREE.ShaderMaterial({ name: 'panneaux', vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: { ...this.uniforms, uHaze: hall.uHaze } });
  }

  /* ---------------- drawings ---------------- */

  private strip(g: CanvasRenderingContext2D, i: Strip): void {
    const t = this.theme, [home, away] = this.teams;
    g.save();
    g.beginPath(); g.rect(0, i * HEIGHT, WIDTH, HEIGHT); g.clip();
    g.translate(0, i * HEIGHT);
    switch (i) {
      case Strip.Title: this.pattern(g, t.led, t.ledAccent); this.row(g, [t.title, t.title], t.ledInk, t.ledAccent); break;
      case Strip.Sept: this.pattern(g, mixHex(t.led, '#000000', 0.35), t.ledInk, 0.07); this.row(g, ['SEPT MÈTRES', t.place, 'SEPT MÈTRES'], t.ledInk, t.ledAccent); break;
      case Strip.Home: this.pattern(g, darken(home.color, 0.12), brighten(home.second, 0.2), 0.2); this.row(g, [upper(home.name)], '#ffffff', brighten(home.second, 0.35)); break;
      case Strip.Away: this.pattern(g, darken(away.color, 0.12), brighten(away.second, 0.2), 0.2); this.row(g, [upper(away.name)], '#ffffff', brighten(away.second, 0.35)); break;
      case Strip.Words: this.pattern(g, mixHex(t.ledAccent, '#000000', 0.62), t.ledAccent, 0.16); this.row(g, [t.words[0], t.words[2], t.words[3]], '#ffffff', t.ledAccent); break;
      case Strip.Noise: this.pattern(g, darken(home.color, 0.1), t.ledAccent, 0.25); this.row(g, ['FAITES DU BRUIT !', `ALLEZ ${upper(home.abbr)} !`], '#ffffff', t.ledAccent); break;
      default: this.goal(g, i === Strip.GoalHome ? home : away);
    }
    g.restore();
  }

  /** dark base with slanted bands: the light of the letters stands out */
  private pattern(g: CanvasRenderingContext2D, base: string, light: string, strength = 0.14): void {
    g.fillStyle = base; g.fillRect(0, 0, WIDTH, HEIGHT);
    for (let k = 0; k < 8; k++) {
      const x = (k * WIDTH) / 8;
      const grad = g.createLinearGradient(x, 0, x + WIDTH / 8, 0);
      grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, light);
      g.globalAlpha = strength; g.fillStyle = grad;
      g.beginPath(); g.moveTo(x + 40, 0); g.lineTo(x + WIDTH / 8 + 40, 0); g.lineTo(x + WIDTH / 8 - 24, HEIGHT); g.lineTo(x - 24, HEIGHT); g.fill();
    }
    g.globalAlpha = 1;
  }

  private row(g: CanvasRenderingContext2D, texts: readonly string[], ink: string, accent: string): void {
    const cell = WIDTH / texts.length;
    texts.forEach((text, i) => {
      g.fillStyle = ink;
      const x = (i + 0.5) * cell;
      const used = fitText(g, text, x, HEIGHT / 2, cell * 0.8, HEIGHT * 0.74, 800, WIDE, 0.05);
      // three slanted lines on both sides
      g.fillStyle = accent;
      for (const e of [-1, 1]) for (let k = 0; k < 3; k++) {
        const c = x + e * (used / 2 + 42 + k * 24);
        if (Math.abs(c - x) > cell / 2 - 14) break;
        g.globalAlpha = 1 - k * 0.28;
        g.beginPath(); g.moveTo(c + 14, 34); g.lineTo(c + 25, 34); g.lineTo(c - 2, HEIGHT - 34); g.lineTo(c - 13, HEIGHT - 34); g.fill();
      }
      g.globalAlpha = 1;
    });
  }

  private goal(g: CanvasRenderingContext2D, team: BoardTeam): void {
    const light = luminance(team.color) > 0.5, base = light ? team.color : brighten(team.color, 0.1), ink = light ? darken(team.second, 0.08) : '#ffffff';
    g.fillStyle = base; g.fillRect(0, 0, WIDTH, HEIGHT);
    for (let k = 0; k < 6; k++) {
      const x = (k + 0.5) * (WIDTH / 6);
      g.fillStyle = k % 2 ? mixHex(base, '#ffffff', 0.14) : mixHex(base, '#000000', 0.22);
      g.beginPath(); g.moveTo(x - 150, 0); g.lineTo(x + 190, 0); g.lineTo(x + 150, HEIGHT); g.lineTo(x - 190, HEIGHT); g.fill();
      g.fillStyle = ink;
      fitText(g, 'BUT !', x, HEIGHT / 2, 270, HEIGHT * 0.9, 900, WIDE, 0.03);
    }
  }

  /** message written during the match on the last strip */
  private message(text: string, base: string, ink: string): void {
    const g = this.live;
    this.pattern(g, base, ink, 0.1);
    const size = text.length > 20 ? 1 : 2;
    for (let i = 0; i < size; i++) { g.fillStyle = ink; fitText(g, text, ((i + 0.5) * WIDTH) / size, HEIGHT / 2, (WIDTH / size) * 0.88, HEIGHT * 0.76, 800, WIDE, 0.04); }
    this.liveMap.needsUpdate = true;
    this.glow.drawImage(this.live.canvas, 0, 0, WIDTH, HEIGHT, 0, STRIPS, 64, 1);
    this.glowMap.needsUpdate = true;
  }

  /* ---------------- life ---------------- */

  /** a goal: the whole hall takes the colour of the team, then the scorer and the score */
  goalOf(side: 0 | 1, text: string): void {
    const team = this.teams[side];
    this.message(text, darken(team.color, 0.11), '#ffffff');
    this.queue.length = 0;
    this.queue.push({ strip: side ? Strip.GoalAway : Strip.GoalHome, time: 2.6, speed: 3.2, kind: 2 }, { strip: Strip.Live, time: 3.6, speed: 0, kind: 1 });
    this.flash = 1;
    this.left = 0;
  }

  announce(text: string, time: number): void {
    this.message(text, this.theme.led, this.theme.ledInk);
    this.queue.length = 0;
    this.queue.push({ strip: Strip.Live, time, speed: 0, kind: 0 });
    this.left = 0;
  }

  update(dt: number, level: number, time: number): void {
    const show = this.uniforms.uLedShow.value, mood = this.uniforms.uLedMood.value;
    this.left -= dt;
    if (this.left <= 0 && this.change >= 1) {
      const next = this.queue.shift();
      if (!next) this.index = (this.index + 1) % PLAYLIST.length;
      const [strip, duration, speed] = next ? [next.strip, next.time, next.speed] : PLAYLIST[this.index];
      if (strip !== show.x) { show.y = strip; show.w = next ? next.kind : this.index % 2; this.change = 0; }
      this.left = duration; this.speed = speed;
    }
    if (this.change < 1) {
      this.change = Math.min(1, this.change + dt / (this.flash > 0.2 ? 0.28 : 0.8));
      show.z = this.change;
      if (this.change >= 1) { show.x = show.y; show.z = 0; }
    }
    this.flash = Math.max(0, this.flash - dt / 0.9);
    mood.x = (mood.x + this.speed * dt) % (STRIP_LENGTH * 16);
    mood.y = this.flash > 0 ? 0.55 * this.flash * (0.5 + 0.5 * Math.sin(time * 44)) : 0;
    mood.z = level; mood.w = time;
  }

  dispose(): void { this.map.dispose(); this.liveMap.dispose(); this.glowMap.dispose(); this.material.dispose(); }
}

function texture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 8;
  return t;
}

/** faces of the boards: one mesh for the four sides */
export function boardGeometry(): THREE.BufferGeometry {
  const position: number[] = [], normal: number[] = [], led: number[] = [], index: number[] = [];
  const y0 = 0.06, y1 = y0 + BOARDS.height;
  /** a and b: left and right ends for somebody who looks at the board */
  const face = (ax: number, az: number, bx: number, bz: number, nx: number, nz: number, s0: number) => {
    const n = position.length / 3, length = Math.hypot(bx - ax, bz - az);
    for (const [x, z, s] of [[ax, az, s0], [bx, bz, s0 + length]]) for (const y of [y0, y1]) { position.push(x, y, z); normal.push(nx, 0, nz); led.push(s, y - y0); }
    index.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
  };
  for (const f of BOARD_FACES) face(...f);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('aLed', new THREE.Float32BufferAttribute(led, 2));
  g.setIndex(index);
  return g;
}

/** ax, az, bx, bz, normal x, z, first metre of the message. The coordinate along the wall is x, z, -x or -z plus a constant (see the floor) */
export const BOARD_FACES: readonly [number, number, number, number, number, number, number][] = [
  [-21.6, BOARDS.farZ, 21.6, BOARDS.farZ, 0, 1, -21.6],
  [BOARDS.endX, -10.8, BOARDS.endX, 10.8, -1, 0, -10.8],
  [-BOARDS.endX, 10.8, -BOARDS.endX, -10.8, 1, 0, -10.8],
  [18, BOARDS.nearZ, -18, BOARDS.nearZ, 0, -1, -18],
];
