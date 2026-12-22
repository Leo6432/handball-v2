/** Level 2: the whole athlete (skin, eyes, clothes) in one draw call, with the same colours as the close materials. */
import * as THREE from 'three';
import { CLOTH_COLOUR, CLOTH_DIRECT, clothPars } from './clothmat';
import { EYE_PARS } from './eyemat';
import { directLight, FRAGMENT_PARS, patch, VERTEX_MAIN, VERTEX_PARS } from './glsl';
import type { Uniforms } from './glsl';
import { SKIN_PARS } from './skinmat';

export function farMaterial(uniforms: Uniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0, side: THREE.DoubleSide });
  m.name = 'far';
  m.shadowSide = THREE.FrontSide;
  // the fine tiles cannot be seen from there: they are not sampled, which keeps the number of textures low
  const skin = SKIN_PARS.replace('texture2D( uSkinTile, st * vec2( 34.0, 17.0 ) ).b', '0.5').replace(/if \( uFreckles[\s\S]*?\n {2}\}\n/, '');
  const cloth = CLOTH_COLOUR.replace(/vec4 weave = [^\n]*/, 'vec4 weave = vec4( 0.5, 0.5, 0.72, 0.5 );').replace(/vec4 soft_ = [^\n]*/, 'vec4 soft_ = vec4( 0.5 );');
  patch(m, 'athlete-far-1', uniforms, [
    ['#include <common>', `#include <common>\n${VERTEX_PARS}`],
    ['#include <uv_vertex>', `#include <uv_vertex>\n${VERTEX_MAIN}`],
  ], [
    ['#include <common>', `#include <common>\n${FRAGMENT_PARS}\n${skin}\n${clothPars()}\n${EYE_PARS}\nfloat gCloth;`],
    ['#include <lights_physical_pars_fragment>', directLight(/* glsl */`
      if ( gCloth > 0.5 ) { ${CLOTH_DIRECT} } else {
        vec3 w = vec3( 0.34, 0.15, 0.10 );
        vec3 dif = clamp( ( vec3( ndl ) + w ) / ( ( 1.0 + w ) * ( 1.0 + w ) ), 0.0, 1.0 );
        reflectedLight.directDiffuse += directLight.color * dif * BRDF_Lambert( material.diffuseContribution );
        reflectedLight.directSpecular += directLight.color * clamp( ndl, 0.0, 1.0 ) * BRDF_GGX( L, V, N, material ) * gGloss;
      }`)],
    ['#include <map_fragment>', /* glsl */`
      float farRough = 0.55, farAo = clamp( vAux.x, 0.004, 1.0 ), wetness = 0.0;
      vec2 bend = vec2( 0.0 );
      gCloth = vAux.w < 0.4 ? 1.0 : 0.0;
      if ( gCloth > 0.5 ) {
        ${cloth}
        diffuseColor.rgb = c; farRough = clothRough; farAo = ao;
        if ( panel < 6 ) bend = clothMap.rg * 2.0 - 1.0;
      } else if ( vAux.w < 0.97 ) {
        vec4 masks = texture2D( uMasks, vTex );
        diffuseColor.rgb = skinAlbedo( vTex, masks, vKit.xyz, 0.0 );
        gGloss = 0.75 + 0.5 * uSweat; farRough = 0.56 - 0.16 * uSweat;
      } else {
        diffuseColor.rgb = eyeColour( vTex, vec2( 0.0 ) ); farAo = 0.7; farRough = 0.3; gGloss = 0.6;
      }`],
    ['#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = farRough;'],
    ['#include <normal_fragment_maps>', /* glsl */`
      if ( gCloth > 0.5 ) normal = normalize( frameOf( -vViewPosition, normal, vTex ) * vec3( bend, sqrt( max( 0.04, 1.0 - dot( bend, bend ) ) ) ) );`],
    ['#include <aomap_fragment>', /* glsl */`
      reflectedLight.indirectDiffuse *= farAo; reflectedLight.indirectSpecular *= farAo * 0.8;
      reflectedLight.directDiffuse *= mix( 1.0, farAo, 0.45 ); reflectedLight.directSpecular *= farAo;`],
  ]);
  return m;
}
