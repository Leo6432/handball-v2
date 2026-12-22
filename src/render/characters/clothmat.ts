/**
 * Clothes, shoes and pads. The kit is not a texture: patterns, trims, piping and numbers are computed in the shader from the position on the
 * flat panels (metres), so they are sharp in a close-up and cost no memory. Folds come from a cloth simulation (normal and occlusion map).
 */
import * as THREE from 'three';
import type { CharacterSpec } from '../../shared/contracts';
import type { Kit, KitPattern } from '../../shared/types';
import type { CharacterAssets } from './assets';
import type { OutfitKind } from './body';
import type { Appearance } from './look';
import { DIGIT, NAME } from './lettering';
import type { Digits, NameField } from './lettering';
import { directLight, fabric, FRAGMENT_PARS, patch, VERTEX_MAIN, VERTEX_PARS } from './glsl';
import type { Uniforms } from './glsl';

export const PATTERNS: readonly KitPattern[] = ['plain', 'center', 'sides', 'sash', 'hoops', 'stripes', 'halves', 'gradient', 'chevron', 'shoulders'];

/** clothes of the referees and of the coaches do not come from the kit of the team */
const REFEREE: Kit = { shirt: '#f2d21c', shirt2: '#15161a', accent: '#15161a', shorts: '#15161a', socks: '#15161a', number: '#15161a', pattern: 'shoulders' };
const REFEREE_DARK: Kit = { shirt: '#17181c', shirt2: '#2b2d33', accent: '#d8dade', shorts: '#15161a', socks: '#15161a', number: '#d8dade', pattern: 'sides' };

export function wornKit(spec: CharacterSpec): Kit {
  if (spec.role === 'referee') {
    // both referees get the same colour, the one that differs most from the shirts of the match
    const c = new THREE.Color(spec.kit.shirt), yellowish = c.r > 0.45 && c.g > 0.3 && c.b < 0.25;
    return yellowish ? REFEREE_DARK : REFEREE;
  }
  return spec.kit;
}

const luminance = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const contrast = (a: THREE.Color, b: THREE.Color) => { const x = luminance(a) + 0.05, y = luminance(b) + 0.05; return x > y ? x / y : y / x; };

export interface ClothShared { assets: CharacterAssets; tile: THREE.Texture; digits: Digits; }

export function clothUniforms(s: ClothShared, outfit: OutfitKind): Uniforms {
  const { textures } = s.assets;
  return {
    uCloth: { value: outfit === 'S' ? textures.clothS : textures.clothL }, uClothTile: { value: s.tile }, uDigits: { value: s.digits.texture }, uName: { value: null },
    uShirt: { value: new THREE.Color() }, uShirt2: { value: new THREE.Color() }, uAccent: { value: new THREE.Color() }, uShorts: { value: new THREE.Color() }, uShorts2: { value: new THREE.Color() },
    uSocks: { value: new THREE.Color() }, uSocks2: { value: new THREE.Color() }, uInk: { value: new THREE.Color() }, uInkLine: { value: new THREE.Color() }, uShortsInk: { value: new THREE.Color() },
    uShoe: { value: new THREE.Color() }, uShoe2: { value: new THREE.Color() }, uSole: { value: new THREE.Color() }, uPad: { value: new THREE.Color() }, uBand: { value: new THREE.Color() }, uArmband: { value: new THREE.Color() },
    uPattern: { value: 0 }, uOutfit: { value: outfit === 'S' ? 0 : 1 }, uNum: { value: new THREE.Vector4(-1, -1, 0, 0) }, uNameHalf: { value: new THREE.Vector2(0, 0) }, uCaptain: { value: 0 }, uCoach: { value: 0 },
    uWetCloth: { value: 0 }, uClothClose: { value: 1 },
  };
}

/** colours, number and name of this athlete */
export function setKit(u: Uniforms, s: ClothShared, spec: CharacterSpec, l: Appearance, name: NameField | null): void {
  const kit = wornKit(spec);
  const set = (key: string, c: THREE.Color) => (u[key].value as THREE.Color).copy(c);
  const shirt = fabric(kit.shirt), shirt2 = fabric(kit.shirt2), accent = fabric(kit.accent), shorts = fabric(kit.shorts), socks = fabric(kit.socks), ink = fabric(kit.number);
  const coach = spec.role === 'coach';
  set('uShirt', shirt); set('uShirt2', shirt2); set('uAccent', accent);
  set('uShorts', coach ? fabric('#191b21') : shorts);
  // piping of the shorts: the colour of the kit that is seen best on them
  const best = (on: THREE.Color, list: THREE.Color[]) => list.reduce((a, b) => (contrast(on, b) > contrast(on, a) ? b : a));
  set('uShorts2', contrast(shorts, accent) > 1.7 ? accent : best(shorts, [accent, shirt2, shirt, ink]));
  set('uSocks', socks); set('uSocks2', contrast(socks, accent) > 1.7 ? accent : best(socks, [accent, shirt2, shirt]));
  set('uInk', ink);
  // outline of the numbers: accent or second colour when it helps, else a darker or lighter shade of the shirt
  const line = [accent, shirt2].filter((c) => contrast(c, ink) > 2.2).sort((a, b) => contrast(b, ink) - contrast(a, ink))[0] ?? (luminance(ink) > 0.25 ? shirt.clone().multiplyScalar(0.35) : fabric('#f4f4f2'));
  set('uInkLine', line);
  set('uShortsInk', contrast(shorts, ink) > 2.4 ? ink : best(shorts, [fabric('#f2f2f0'), fabric('#141519'), accent]));
  const [a, b, c] = l.shoes;
  set('uShoe', fabric(coach || spec.role === 'referee' ? '#191a1e' : a)); set('uShoe2', fabric(coach || spec.role === 'referee' ? '#e9e9ea' : b)); set('uSole', fabric(c));
  set('uPad', l.gear.dark ? fabric('#16171a') : fabric('#e6e6e4'));
  set('uBand', contrast(shirt, fabric('#16171a')) > 3 && l.gear.dark ? fabric('#16171a') : fabric('#ecece8'));
  set('uArmband', luminance(shirt) > 0.35 ? fabric('#c81e2b') : fabric('#f4d21f'));
  u.uPattern.value = PATTERNS.indexOf(kit.pattern);
  u.uCaptain.value = spec.captain ? 1 : 0;
  u.uCoach.value = coach ? 1 : 0;
  const num = spec.role === 'player' || spec.role === 'keeper' ? Math.max(0, Math.min(99, Math.round(spec.num))) : -1;
  const v = u.uNum.value as THREE.Vector4;
  if (num < 0) v.set(-1, -1, 0, 0);
  else if (num < 10) v.set(num, -1, s.digits.width[num], 0);
  else v.set(Math.floor(num / 10), num % 10, s.digits.width[Math.floor(num / 10)], s.digits.width[num % 10]);
  u.uName.value = name?.texture ?? null;
  (u.uNameHalf.value as THREE.Vector2).set(num >= 0 && name ? name.half : 0, name?.halfMono ?? 0);
}

const f = (n: number, d = 5) => n.toFixed(d);

export const CLOTH_PARS = /* glsl */`
uniform sampler2D uCloth, uClothTile, uDigits, uName;
uniform vec3 uShirt, uShirt2, uAccent, uShorts, uShorts2, uSocks, uSocks2, uInk, uInkLine, uShortsInk, uShoe, uShoe2, uSole, uPad, uBand, uArmband;
uniform int uPattern, uOutfit;
uniform vec4 uNum;       // digits (-1 = none) and their widths in heights
uniform vec2 uNameHalf;  // half widths of the name and of the monogram, in letter heights
uniform float uCaptain, uCoach, uWetCloth, uClothClose;
float gSheen, gSpec;

/** signed distance of the number (in heights of a digit, positive inside); p = position from its centre in heights, x to the right, y up */
float numberField( const in vec2 p, const in vec2 dx, const in vec2 dy ) {
  if ( uNum.x < 0.0 || abs( p.y ) > 0.62 ) return -1.0;
  float gap = 0.035, wa = uNum.z, wb = uNum.w, total = uNum.y < 0.0 ? wa : wa + wb + gap;
  float x = p.x + total * 0.5;
  float digit = uNum.x, cx = x - wa * 0.5;
  if ( uNum.y >= 0.0 && x > wa + gap * 0.5 ) { digit = uNum.y; cx = x - wa - gap - wb * 0.5; }
  float lim = ${f(DIGIT.cellW / 2 / DIGIT.height - 0.01)};
  if ( abs( cx ) > lim ) return -1.0;
  vec2 k = vec2( ${f(DIGIT.height / (DIGIT.cellW * 10))}, ${f(-DIGIT.height / DIGIT.cellH)} );
  vec2 st = vec2( ( digit + 0.5 ) * 0.1, 0.5 ) + vec2( cx, p.y ) * k;
  return ( textureGrad( uDigits, st, dx * k, dy * k ).r - 0.5 ) * ${f(2 * DIGIT.spread / DIGIT.height)};
}
/** same thing for the name (row 0) and the monogram (row 1), in heights of a capital */
float nameField( const in vec2 p, const in float row, const in vec2 dx, const in vec2 dy ) {
  float h = row < 0.5 ? ${f(NAME.letters, 1)} : 22.0, base = row < 0.5 ? 58.0 : 90.0;
  if ( abs( p.y ) > ( row < 0.5 ? 0.72 : 0.62 ) || abs( p.x ) * h > ${f(NAME.w / 2 - 1, 1)} ) return -1.0;
  vec2 k = vec2( h / ${f(NAME.w, 1)}, -h / ${f(NAME.h, 1)} );
  vec2 st = vec2( 0.5, ( base - h * 0.5 ) / ${f(NAME.h, 1)} ) + p * k;
  return ( textureGrad( uName, st, dx * k, dy * k ).r - 0.5 ) * ${f(2 * NAME.spread, 1)} / h;
}
/** letters with an outline over the colour c; sd in metres */
vec3 print( vec3 c, const in vec3 ink, const in vec3 line, const in float sd, const in float width, const in float px ) {
  c = mix( c, line, edge( sd + width, px ) );
  return mix( c, ink, edge( sd, px ) );
}

/** colour of the shirt: x, y = metres on the panel (y = height, 1.2 at the belly), h = height in the bind pose; back, sleeve: 0 or 1 */
vec3 shirtColour( const in int panel, const in vec2 k, const in float h, const in float dSeam, const in float dOpen, const in int kind, const in vec2 px, inout float relief ) {
  bool sleeve = panel > 1;
  float side = panel == 1 ? -1.0 : 1.0;       // both faces of the body with x towards the left of the athlete
  float x = k.x * side, ax = abs( k.x );
  float ex = px.x, ey = px.y;
  vec3 c = uShirt;
  float m = 0.0, a = 0.0;                     // second colour, accent
  if ( uPattern == 0 ) {
    // tone on tone: fine slanted lines that fade towards the top
    float t = fract( ( k.x + k.y * 0.55 ) / 0.016 );
    c *= 1.0 - 0.085 * smoothstep( 1.52, 1.0, h ) * smoothstep( 0.5 - 0.2, 0.5 + 0.2, abs( t - 0.5 ) * 2.0 ) * ( sleeve ? 0.0 : 1.0 ) * clamp( 1.0 - ex * 90.0, 0.0, 1.0 );
    if ( !sleeve ) m = edge( 0.030 - dSeam, ex ) * step( h, 1.40 );
  } else if ( uPattern == 1 ) {
    if ( !sleeve ) { m = edge( 0.082 - ax, ex ); a = edge( 0.0075 - abs( ax - 0.094 ), ex ); }
    else a = edge( 0.0055 - abs( k.y - 0.032 ), ey ) * float( 1 - uOutfit );
  } else if ( uPattern == 2 ) {
    // curved side panels, wide at the hip, that end in the armpit
    float w = mix( 0.112, 0.026, smoothstep( 0.93, 1.41, h ) ) + 0.018 * sin( ( h - 0.93 ) * 6.0 );
    if ( !sleeve ) { float d = w - dSeam; m = edge( d, ex ) * step( h, 1.44 ); a = edge( 0.0042 - abs( d + 0.0085 ), ex ) * step( h, 1.44 ); }
    else m = edge( 0.048 - abs( k.x ), ex );
  } else if ( uPattern == 3 ) {
    if ( !sleeve ) { float d = ( x * 1.18 + ( h - 1.275 ) ) * 0.6464; m = edge( 0.062 - abs( d ), ey ); a = edge( 0.0065 - abs( abs( d ) - 0.077 ), ey ); }
  } else if ( uPattern == 4 ) {
    float v = sleeve ? k.y + 0.04 : h - 0.945;
    float t = abs( fract( v / 0.152 ) - 0.5 ) * 0.152;
    m = edge( 0.038 - t, ey );
    if ( !sleeve ) a = edge( 0.0022 - abs( t - 0.0445 ), ey );
    if ( panel == 1 ) { float win = edge( 0.165 - ax, ex ) * edge( 0.152 - abs( k.y - 1.355 ), ey ); m *= 1.0 - win; a *= 1.0 - win; }
  } else if ( uPattern == 5 ) {
    float t = abs( fract( k.x / 0.118 + 0.5 ) - 0.5 ) * 0.118;
    m = edge( t - 0.0295, ex );
    if ( panel == 1 ) m *= 1.0 - edge( 0.150 - ax, ex ) * edge( 0.300 - abs( k.y - 1.30 ), ey );
  } else if ( uPattern == 6 ) {
    if ( sleeve ) m = panel == 2 ? 0.0 : 1.0; else { m = edge( x, ex ); a = edge( 0.0045 - ax, ex ) * 0.85; }
  } else if ( uPattern == 7 ) {
    float t = sleeve ? smoothstep( 0.20, -0.04, k.y ) * 0.75 : smoothstep( 1.40, 0.985, h );
    // rows of slanted lozenges that grow downwards
    vec2 g = mat2( 0.8, 0.6, -0.6, 0.8 ) * k / 0.0165; g = abs( fract( g ) - 0.5 );
    float r = t * 1.12 - ( g.x + g.y );
    float fine = clamp( 1.0 - ex / 0.0165 * 1.3, 0.0, 1.0 );
    m = mix( t, edge( r, ex / 0.0165 * 1.6 ), 0.62 * fine );
  } else if ( uPattern == 8 ) {
    float v = sleeve ? 1.0 : ( h - 1.365 ) - ax * 0.72 + ( panel == 1 ? 1.0 : 0.0 );
    v *= 0.81;
    m = edge( 0.031 - abs( v ), ey ); a = edge( 0.0085 - abs( v + 0.052 ), ey );
    if ( sleeve ) m = edge( 0.030 - abs( k.y - 0.055 ), ey ) * float( 1 - uOutfit );
  } else {
    // yoke and sleeves of the second colour, curved like a raglan cut
    if ( sleeve ) { m = 1.0; a = edge( 0.0055 - abs( k.y - 0.036 ), ey ) * float( 1 - uOutfit ); }
    else { float d = ( h - 1.505 ) + ax * ax * 3.1 + max( ax - 0.13, 0.0 ) * 0.55; m = edge( d, ey ); a = edge( 0.0042 - abs( d + 0.0105 ), ey ); }
  }
  c = mix( c, uShirt2, m );
  c = mix( c, uAccent, a );
  // seams: thin line of shade, double stitching beside it
  float close = uClothClose;
  if ( dSeam < 0.012 ) { relief -= 0.30 * smoothstep( 0.0022, 0.0, dSeam ); relief -= 0.12 * close * smoothstep( 0.0008, 0.0, abs( dSeam - 0.0050 ) ) * step( 0.4, fract( ( k.x + k.y ) / 0.0032 ) ); }
  if ( kind == 1 ) {
    // ribbed collar
    float t = edge( 0.0185 - dOpen, ey );
    vec3 r = contrastCollar();
    c = mix( c, r, t );
    relief -= t * ( 0.10 + 0.10 * close * sin( k.x * 2600.0 ) * clamp( 1.0 - ex * 900.0, 0.0, 1.0 ) ) - 0.05;
    relief -= 0.30 * smoothstep( 0.0014, 0.0, abs( dOpen - 0.0188 ) );
  } else if ( kind == 2 ) {
    float t = edge( 0.0150 - dOpen, ey );
    c = mix( c, uPattern == 9 ? uAccent : contrastCollar(), t );
    relief -= 0.22 * smoothstep( 0.0014, 0.0, abs( dOpen - 0.0155 ) );
  } else if ( kind == 3 ) relief -= 0.20 * smoothstep( 0.0014, 0.0, abs( dOpen - 0.0200 ) );
  return c;
}
`;

/** main part of the albedo: fills `c`, `relief` (shade of stitches), `rough`, `wetness` */
export const CLOTH_COLOUR = /* glsl */`
vec4 clothMap = texture2D( uCloth, vTex );
int panel = int( vAux.x * 255.0 / 30.0 + 0.5 );
float dOpen = vAux.y * 0.102, dSeam = vAux.z * 0.102;
float flags = floor( vAux.w * 255.0 + 0.5 );
int kind = int( mod( flags, 8.0 ) );
float inside = clamp( floor( flags / 8.0 ), 0.0, 2.0 );
vec2 px = max( fwidth( vKit.xy ), vec2( 1e-5 ) );
float relief = 0.0, clothRough = 0.74, bright = 1.0;
vec2 ddxK = dFdx( vKit.xy ), ddyK = dFdy( vKit.xy );
vec3 c = vec3( 0.5 );
gSheen = 1.0; gSpec = 1.0;
float ao = clothMap.b;
if ( panel < 4 ) {
  c = shirtColour( panel, vKit.xy, vKit.z, dSeam, dOpen, kind, px, relief );
  float p = max( px.x, px.y );
  if ( panel == 1 ) {
    float s = numberField( ( vKit.xy - vec2( 0.0, 1.335 ) ) / 0.255, ddxK / 0.255, ddyK / 0.255 ) * 0.255;
    c = print( c, uInk, uInkLine, s, 0.0075, p );
    if ( uNameHalf.x > 0.0 ) {
      float n = nameField( ( vKit.xy - vec2( 0.0, 1.508 + 0.010 * ( 1.0 - 60.0 * vKit.x * vKit.x ) ) ) / 0.062, 0.0, ddxK / 0.062, ddyK / 0.062 ) * 0.062;
      c = print( c, uInk, uInkLine, n, 0.0030, p );
    }
  } else if ( panel == 0 ) {
    float s = numberField( ( vKit.xy - vec2( 0.0, 1.295 ) ) / 0.112, ddxK / 0.112, ddyK / 0.112 ) * 0.112;
    c = print( c, uInk, uInkLine, s, 0.0046, p );
    if ( uNameHalf.y > 0.0 ) {
      vec2 q = vKit.xy - vec2( 0.088, 1.425 );
      float ring = length( q * vec2( 1.0, 0.92 ) ) - 0.0290;
      c = mix( c, uShirt2, edge( -ring, p ) * step( 0.0, uNameHalf.y ) );
      c = mix( c, uAccent, edge( 0.0016 - abs( ring ), p ) );
      float n = nameField( q / 0.0165, 1.0, ddxK / 0.0165, ddyK / 0.0165 ) * 0.0165;
      c = mix( c, luma( uShirt2 ) > 0.30 ? vec3( 0.02 ) : vec3( 0.78 ), edge( n, p ) );
    }
    if ( uCoach > 0.5 ) {
      // zip of the track suit jacket
      float z = abs( vKit.x );
      c = mix( c, uAccent * 0.9, edge( 0.0060 - z, px.x ) * 0.9 );
      relief -= 0.45 * edge( 0.0022 - z, px.x );
    }
  } else if ( panel == 2 && uCaptain > 0.5 ) {
    float y = uOutfit == 0 ? vKit.y - 0.062 : vKit.y - 0.335;
    float t = edge( 0.0300 - abs( y ), px.y );
    c = mix( c, uArmband, t );
    c = mix( c, vec3( 0.03 ), edge( 0.0018 - abs( abs( y ) - 0.0235 ), px.y ) );
    relief -= 0.35 * smoothstep( 0.0022, 0.0, abs( abs( y ) - 0.0305 ) );
  }
} else if ( panel < 6 ) {
  c = uShorts;
  float s = abs( vKit.x );
  if ( uOutfit == 0 ) {
    // side insert that opens towards the hem
    float w = 0.010 + 0.020 * smoothstep( 0.24, 0.0, vKit.y );
    c = mix( c, uShorts2, edge( w - s, px.x ) );
    relief -= 0.22 * smoothstep( 0.0014, 0.0, abs( s - w ) );
    // number on the right thigh
    if ( panel == 5 ) {
      vec2 q = ( vKit.xy - vec2( -0.115, 0.095 ) ) / 0.088;
      float n = numberField( q, ddxK / 0.088, ddyK / 0.088 ) * 0.088;
      c = mix( c, uShortsInk, edge( n, max( px.x, px.y ) ) );
    }
  } else {
    c = mix( c, uShorts2, edge( 0.0045 - abs( s - 0.012 ), px.x ) );
    // knees and thighs of the goalkeepers are padded
    float pad = smoothstep( 0.0, 0.004, 0.075 - max( abs( vKit.x + ( panel == 4 ? 0.13 : -0.13 ) ), abs( vKit.y - 0.47 ) * 0.62 ) );
    relief -= ( uCoach > 0.5 ? 0.0 : 0.16 ) * pad * ( 1.0 - pad ) * 4.0;
  }
  if ( kind == 3 ) relief -= 0.20 * smoothstep( 0.0014, 0.0, abs( dOpen - 0.0220 ) );
  if ( dSeam < 0.012 ) relief -= 0.25 * smoothstep( 0.0020, 0.0, dSeam );
} else if ( panel == 6 ) {
  c = uSocks;
  float y = vKit.y;
  c = mix( c, uSocks2, max( edge( 0.0065 - abs( y - 0.026 ), px.y ), edge( 0.0065 - abs( y - 0.050 ), px.y ) ) );
  float rib = sin( vKit.x * 1570.0 ) * clamp( 1.0 - px.x * 520.0, 0.0, 1.0 );
  relief -= 0.13 - 0.13 * rib * ( y < 0.075 ? 1.0 : 0.65 );
  clothRough = 0.92; gSheen = 1.6; gSpec = 0.5;
  ao = 1.0;
} else if ( panel == 7 ) {
  // detail, accent, sole, lining
  float det = clothMap.r * 2.0;
  c = mix( uShoe, uShoe2, clothMap.g );
  c = mix( c, mix( uShoe, vec3( 0.6 ), 0.35 ) * 0.7, clothMap.a * 0.5 );
  float mid = smoothstep( 0.20, 0.32, clothMap.b ), out_ = smoothstep( 0.70, 0.85, clothMap.b );
  c = mix( c, uSole, mid );
  c = mix( c, vec3( 0.32, 0.17, 0.07 ), out_ );
  relief = det - 1.0;
  clothRough = mix( mix( 0.62, 0.42, clothMap.g ), 0.55, mid );
  gSheen = 0.25; gSpec = 1.0; ao = 1.0;
} else {
  // pads, sleeves, head band
  c = vAux.y > 0.75 ? uBand : uPad;
  clothRough = 0.86; ao = 1.0 - 0.55 * vAux.z; gSpec = 0.6;
  relief -= 0.10 * vAux.w;
}
vec4 weave = texture2D( uClothTile, vTex * ( panel == 7 ? 14.0 : 30.0 ) );
vec4 soft_ = texture2D( uClothTile, vTex * 2.3 );
if ( panel < 6 ) {
  c *= 1.0 + ( weave.b - 0.72 ) * 0.42 * uClothClose + ( soft_.a - 0.5 ) * 0.10;
  // sweat: chest, middle of the back, under the arms
  float zone = 0.0;
  if ( panel < 2 ) zone = smoothstep( 0.17, 0.02, abs( vKit.x ) ) * smoothstep( 1.06, 1.24, vKit.z ) * smoothstep( 1.55, 1.42, vKit.z ) + smoothstep( 0.07, 0.0, dSeam ) * smoothstep( 1.28, 1.37, vKit.z );
  else if ( panel < 4 ) zone = smoothstep( 0.13, 0.20, abs( vKit.x ) ) * 0.9;
  wetness = smoothstep( 0.62, 0.95, uWetCloth * ( 0.35 + zone ) + ( soft_.a - 0.5 ) * 0.7 );
  c *= 1.0 - 0.34 * wetness; clothRough -= 0.14 * wetness; gSheen *= 1.0 - 0.7 * wetness;
}
c *= clamp( 1.0 + relief, 0.25, 1.6 );
// inner side of the cloth: seen through the sleeves and the legs of the shorts
if ( !gl_FrontFacing || inside > 1.5 ) { c *= 0.42; ao *= 0.45; }
`;

export const CLOTH_NORMAL = /* glsl */`
if ( panel < 6 ) {
  vec2 xy = ( clothMap.rg * 2.0 - 1.0 ) * ( 1.0 - 0.5 * min( inside, 1.0 ) );
  vec3 n = vec3( xy, sqrt( max( 0.04, 1.0 - dot( xy, xy ) ) ) );
  n.xy += ( weave.xy * 2.0 - 1.0 ) * 0.42 * uClothClose + ( soft_.xy * 2.0 - 1.0 ) * 0.0;
  normal = normalize( frameOf( -vViewPosition, normal, vTex ) * n );
} else if ( panel == 6 ) {
  float slope = cos( vKit.x * 1570.0 ) * clamp( 1.0 - px.x * 520.0, 0.0, 1.0 );
  normal = normalize( frameOf( -vViewPosition, normal, vKit.xy ) * vec3( -0.45 * slope, 0.0, 1.0 ) );
} else if ( panel == 7 ) {
  // relief of the shoe from its own detail plane
  vec2 e = vec2( 1.0 / 1024.0, 0.0 );
  float h = clothMap.r, hx = texture2D( uCloth, vTex + e.xy ).r - h, hy = texture2D( uCloth, vTex + e.yx ).r - h;
  normal = normalize( frameOf( -vViewPosition, normal, vTex ) * vec3( -hx * 1.8, -hy * 1.8, 1.0 ) );
}
`;

export const CLOTH_DIRECT = /* glsl */`
  float nl = clamp( ndl, 0.0, 1.0 );
  // thin fabric: a little light goes around the folds
  float soft = clamp( ( ndl + 0.12 ) / 1.2544, 0.0, 1.0 );
  reflectedLight.directDiffuse += directLight.color * soft * BRDF_Lambert( material.diffuseContribution );
  reflectedLight.directSpecular += directLight.color * nl * BRDF_GGX( L, V, N, material ) * gSpec;
  float rim = pow( 1.0 - clamp( dot( N, V ), 0.0, 1.0 ), 3.0 );
  reflectedLight.directSpecular += directLight.color * soft * rim * gSheen * 0.055 * ( material.diffuseColor + 0.06 );
`;

export function clothMaterial(uniforms: Uniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0, side: THREE.DoubleSide });
  m.name = 'cloth';
  m.shadowSide = THREE.FrontSide;
  patch(m, 'athlete-cloth-1', uniforms, [
    ['#include <common>', `#include <common>\n${VERTEX_PARS}`],
    ['#include <uv_vertex>', `#include <uv_vertex>\n${VERTEX_MAIN}`],
  ], [
    ['#include <common>', `#include <common>\n${FRAGMENT_PARS}\n${clothPars()}`],
    ['#include <lights_physical_pars_fragment>', directLight(CLOTH_DIRECT)],
    ['#include <map_fragment>', `float wetness = 0.0;\n${CLOTH_COLOUR}\ndiffuseColor.rgb = c;`],
    ['#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clothRough;'],
    ['#include <normal_fragment_maps>', CLOTH_NORMAL],
    ['#include <aomap_fragment>', /* glsl */`
      {
        float k = ao * ( 0.35 + 0.65 * smoothstep( 0.0, 0.5, ao ) );
        reflectedLight.indirectDiffuse *= k;
        reflectedLight.indirectSpecular *= k * gSpec;
        reflectedLight.directDiffuse *= mix( 1.0, k, 0.55 );
        reflectedLight.directSpecular *= k;
      }`],
  ]);
  return m;
}

/** the collar and the cuffs take the accent, or the second colour when the accent cannot be seen on the shirt */
export function clothPars(): string {
  const [head, tail] = CLOTH_PARS.split('/** colour of the shirt:');
  return `${head}
vec3 contrastCollar() { return abs( luma( uAccent ) - luma( uShirt ) ) + length( uAccent - uShirt ) * 0.5 > 0.06 ? uAccent : uShirt2; }
/** colour of the shirt:${tail}`;
}
