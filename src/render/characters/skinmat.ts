/**
 * Skin. One light and one dark photographic texture are normalised by their mean colour and mixed: six natural tones with real details.
 * Hairline, stubble, beard and brows are painted from distance maps, so that each face has its own. Blood and sweat follow the effort.
 */
import * as THREE from 'three';
import type { CharacterAssets } from './assets';
import type { Appearance, HairColor } from './look';
import { directLight, FRAGMENT_PARS, patch, VERTEX_MAIN, VERTEX_PARS } from './glsl';
import type { Uniforms } from './glsl';

/** mean colour of the skin (sRGB) for the tones 1 to 6 */
const TONES = ['#e2bba4', '#d6a98d', '#c39274', '#a17256', '#764e39', '#503427'];

export const HAIR_COLORS: Record<HairColor, string> = {
  black: '#141110', darkbrown: '#2c1e16', brown: '#46301f', lightbrown: '#6e4f33', blond: '#a5824f', red: '#8a4320', grey: '#8d8a86',
};

export function hairColor(l: Appearance): THREE.Color {
  const c = new THREE.Color(HAIR_COLORS[l.hairColor]);
  const k = 1 + l.hairShade * 0.22;
  return c.multiplyScalar(k);
}

export function skinTone(l: Appearance): THREE.Color {
  const t = THREE.MathUtils.clamp(l.skin, 1, 6) - 1, i = Math.min(4, Math.floor(t));
  const c = new THREE.Color(TONES[i]).lerp(new THREE.Color(TONES[i + 1]), t - i);
  c.r *= 1 + 0.035 * l.warmth; c.b *= 1 - 0.05 * l.warmth;
  return c;
}

export interface SkinShared { assets: CharacterAssets; tile: THREE.Texture; }

export const SKIN_PARS = /* glsl */`
uniform sampler2D uLight, uDark, uMasks, uRelief, uBrows, uSkinTile;
uniform vec3 uMeanL, uMeanD, uTone, uHair;
uniform float uMix, uFlush, uSweat, uFreckles, uCloseUp;
uniform vec4 uScalp;   // amount, hairline moved up (m), softness (m), density of the shaved sides
uniform vec2 uFade;    // bind height where the shaved sides begin and end
uniform vec4 uBeard;   // amount, line moved (m), softness (m), length look
uniform vec4 uBrowWin;
uniform vec2 uHeadEnd; // the head has the first corner of the texture
uniform vec3 uBrow;    // column, row, amount
uniform float uTape;
float gThin, gGloss, gWet;

float hairNoise( const in vec2 st ) { return texture2D( uSkinTile, st * vec2( 34.0, 17.0 ) ).b; }

vec3 skinAlbedo( const in vec2 st, const in vec4 masks, const in vec3 bind, const in float code ) {
  vec3 l = texture2D( uLight, st ).rgb / uMeanL, d = texture2D( uDark, st ).rgb / uMeanD;
  vec3 c = uTone * mix( l, d, uMix );
  // blood: cheeks, nose, ears, neck; the whole body a little
  float f = masks.b * uFlush;
  c *= mix( vec3( 1.0 ), vec3( 1.05, 0.72, 0.70 ), f * ( 1.0 - 0.55 * uMix ) );
  if ( uFreckles > 0.0 ) {
    float s = smoothstep( 0.62, 0.8, texture2D( uSkinTile, st * vec2( 9.0, 4.5 ) + 0.37 ).a ) * smoothstep( 0.0, 0.5, masks.b );
    c *= 1.0 - uFreckles * 0.28 * s * vec3( 0.5, 0.9, 1.1 );
  }
  // hair roots
  float dots = hairNoise( st ), grain = mix( 0.5, dots, uCloseUp );
  float line = ( masks.r - 0.5 ) * 0.08 - uScalp.y + ( grain - 0.5 ) * 0.005;
  float scalp = smoothstep( -uScalp.z, uScalp.z, line ) * uScalp.x * mix( uScalp.w, 1.0, smoothstep( uFade.x, uFade.y, bind.y ) );
  float edgeLine = ( masks.g - 0.5 ) * 0.05 + uBeard.y + ( grain - 0.5 ) * 0.005;
  float beard = smoothstep( -uBeard.z, uBeard.z, edgeLine ) * uBeard.x;
  // the masks are neutral outside of the head
  float roots = max( scalp, beard ) * step( st.x, uHeadEnd.x ) * step( st.y, uHeadEnd.y );
  c = mix( c, mix( uHair * 0.62, c * 0.55 + uHair * 0.10, 0.35 * ( 1.0 - roots ) ), roots * mix( 0.62, 1.0, max( grain, roots * roots ) ) );
  // brows
  vec2 q = ( st - uBrowWin.xy ) / ( uBrowWin.zw - uBrowWin.xy );
  if ( q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0 ) {
    float b = texture2D( uBrows, ( uBrow.xy + clamp( q, 0.01, 0.99 ) ) * vec2( 0.5, 0.25 ) ).r;
    c = mix( c, uHair * 0.7 + c * 0.05, clamp( b * uBrow.z, 0.0, 0.94 ) );
  }
  // athletic tape around fingers
  float id = code * 255.0, r = floor( id + 0.5 );
  if ( uTape > 0.0 && r > 0.5 && abs( id - r ) < 0.06 ) {
    float side = r > 99.5 ? 5.0 : 0.0; r = mod( r, 100.0 ) - 1.0;
    float finger = floor( r / 3.0 + 0.01 );
    if ( r - finger * 3.0 > 0.5 && r - finger * 3.0 < 1.5 && mod( floor( uTape / exp2( finger + side ) + 0.001 ), 2.0 ) > 0.5 ) c = vec3( 0.66, 0.64, 0.60 );
  }
  return c;
}
`;

export const SKIN_DIRECT = /* glsl */`
  // light spreads under the skin: the red part goes further than the blue one, so the terminator is soft and warm
  vec3 w = vec3( 0.34, 0.15, 0.10 );
  vec3 dif = clamp( ( vec3( ndl ) + w ) / ( ( 1.0 + w ) * ( 1.0 + w ) ), 0.0, 1.0 );
  dif += gThin * clamp( 0.30 - 0.70 * ndl, 0.0, 1.0 ) * vec3( 0.15, 0.07, 0.045 );
  reflectedLight.directDiffuse += directLight.color * dif * BRDF_Lambert( material.diffuseContribution );
  float nl = clamp( ndl, 0.0, 1.0 );
  PhysicalMaterial film = material;
  film.roughness = max( material.roughness * 0.58, 0.16 );
  vec3 spec = mix( BRDF_GGX( L, V, N, material ), BRDF_GGX( L, V, N, film ), 0.28 + 0.5 * gWet );
  // short invisible hairs catch the light at grazing angles
  float fuzz = pow( 1.0 - clamp( dot( N, V ), 0.0, 1.0 ), 4.0 );
  reflectedLight.directSpecular += directLight.color * nl * spec * gGloss + directLight.color * dif * fuzz * 0.045 * material.diffuseColor;
`;

/** normal of the skin: relief of the photo, pores, then drops of sweat */
const NORMAL = /* glsl */`
vec4 relief = texture2D( uRelief, vTex );
{
  vec2 slope = ( relief.xy * 2.0 - 1.0 ) * 1.15;
  if ( uCloseUp > 0.0 ) {
    vec2 st = vTex * vec2( 30.0, 15.0 );
    slope += ( texture2D( uSkinTile, st ).xy * 2.0 - 1.0 ) * 0.34 * uCloseUp;
    if ( uSweat > 0.02 ) {
      vec2 sw = vTex * vec2( 15.0, 7.5 ), e = vec2( 1.0 / 256.0, 0.0 );
      float h = texture2D( uSkinTile, sw ).a;
      vec2 g = vec2( texture2D( uSkinTile, sw + e.xy ).a - h, texture2D( uSkinTile, sw + e.yx ).a - h );
      drops = smoothstep( 1.0 - 0.75 * uSweat, 1.12 - 0.7 * uSweat, h ) * uCloseUp;
      slope -= g * 1.9 * drops;
    }
  }
  normal = normalize( frameOf( -vViewPosition, normal, vTex ) * vec3( slope, 1.0 ) );
}
`;

/** everything after the albedo is common to the close skin and to the far uber material */
export function skinUniforms(s: SkinShared, l: Appearance): Uniforms {
  const { assets, tile } = s, { header, textures } = assets;
  const [x0, y0, x1, y1] = header.browWindow;
  const mean = (c: number[]) => new THREE.Color(c[0], c[1], c[2]);
  return {
    uLight: { value: textures.light }, uDark: { value: textures.dark }, uMasks: { value: textures.masks }, uRelief: { value: textures.relief }, uBrows: { value: textures.brows }, uSkinTile: { value: tile },
    uMeanL: { value: mean(header.skin.meanLight) }, uMeanD: { value: mean(header.skin.meanDark) }, uTone: { value: skinTone(l) }, uHair: { value: hairColor(l) },
    uMix: { value: THREE.MathUtils.smoothstep(l.skin, 1.9, 5.2) }, uFlush: { value: 0.35 }, uSweat: { value: 0 }, uFreckles: { value: l.freckles }, uCloseUp: { value: 1 },
    uScalp: { value: new THREE.Vector4(0, 0, 0.006, 1) }, uFade: { value: new THREE.Vector2(0, 0.01) }, uBeard: { value: new THREE.Vector4(0, 0, 0.006, 0) },
    uHeadEnd: { value: new THREE.Vector2(header.skin.headBox[2] / 2048, header.skin.headBox[3] / 1024) }, uBrowWin: { value: new THREE.Vector4(x0 / 2048, y0 / 1024, x1 / 2048, y1 / 1024) }, uBrow: { value: new THREE.Vector3(l.brow % 2, Math.floor(l.brow / 2), 0.8) }, uTape: { value: l.gear.tape },
  };
}

export function skinMaterial(uniforms: Uniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0 });
  m.name = 'skin';
  patch(m, 'athlete-skin-1', uniforms, [
    ['#include <common>', `#include <common>\n${VERTEX_PARS}`],
    ['#include <uv_vertex>', `#include <uv_vertex>\n${VERTEX_MAIN}`],
  ], [
    ['#include <common>', `#include <common>\n${FRAGMENT_PARS}\n${SKIN_PARS}`],
    ['#include <lights_physical_pars_fragment>', directLight(SKIN_DIRECT)],
    ['#include <map_fragment>', /* glsl */`
      vec4 masks = texture2D( uMasks, vTex );
      float drops = 0.0;
      diffuseColor.rgb = skinAlbedo( vTex, masks, vKit.xyz, vAux.y );
      gThin = vAux.z;`],
    ['#include <normal_fragment_maps>', NORMAL],
    ['#include <lights_physical_fragment>', /* glsl */`
      float hairy = max( smoothstep( 0.0, 0.004, ( masks.r - 0.5 ) * 0.08 - uScalp.y ) * uScalp.x, smoothstep( 0.0, 0.004, ( masks.g - 0.5 ) * 0.05 ) * uBeard.x );
      // forehead, nose and cheek bones shine first; the lips are always moist
      float oily = clamp( masks.b * 0.9, 0.0, 1.0 );
      gWet = clamp( uSweat * ( 0.45 + 0.55 * oily ) + drops, 0.0, 1.0 );
      roughnessFactor = mix( 0.60 - 0.13 * oily, 0.30, gWet * 0.75 );
      roughnessFactor = mix( roughnessFactor, 0.40, masks.a );
      roughnessFactor = mix( roughnessFactor, 0.78, hairy * 0.7 );
      roughnessFactor = clamp( roughnessFactor + ( 0.5 - relief.z ) * 0.25, 0.16, 1.0 );
      gGloss = clamp( 0.62 + ( relief.z - 0.5 ) * 1.2 + gWet * 0.5, 0.2, 1.4 ) * ( 1.0 - 0.45 * hairy );
      diffuseColor.rgb *= 1.0 - 0.16 * gWet;
      #include <lights_physical_fragment>
      material.specularColor = vec3( 0.030 ) * ( 1.0 + 0.35 * gWet );
      material.specularColorBlended = material.specularColor;`],
    ['#include <aomap_fragment>', /* glsl */`
      {
        // between two samples of an edge the value can leave 0..1, and the power of a negative number is invalid
        float ao = clamp( vAux.x, 0.004, 1.0 );
        // light that bounced inside a fold of skin comes back red
        reflectedLight.indirectDiffuse *= pow( vec3( ao ), vec3( 0.90, 1.0, 1.04 ) );
        reflectedLight.indirectSpecular *= computeSpecularOcclusion( clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 ), ao, material.roughness ) * gGloss;
        reflectedLight.directDiffuse *= mix( 1.0, ao, 0.35 );
        reflectedLight.directSpecular *= mix( 1.0, ao, 0.75 );
      }`],
  ]);
  return m;
}
