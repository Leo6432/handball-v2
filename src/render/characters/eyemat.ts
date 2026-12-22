/** Eyes, teeth and tongue: one small material. The iris is drawn in the shader, below a real corneal dome that gives the highlight. */
import * as THREE from 'three';
import type { Appearance } from './look';
import { directLight, FRAGMENT_PARS, patch, VERTEX_MAIN, VERTEX_PARS } from './glsl';
import type { Uniforms } from './glsl';

export function eyeUniforms(l: Appearance): Uniforms {
  return { uIris: { value: new THREE.Color(l.iris[0], l.iris[1], l.iris[2]) }, uGaze: { value: new THREE.Vector2() }, uPupil: { value: 0.36 }, uAge: { value: Math.min(1, Math.max(0, (l.age - 20) / 30)) } };
}

export const EYE_PARS = /* glsl */`
uniform vec3 uIris;
uniform vec2 uGaze;
uniform float uPupil, uAge;
float gWetEye;
float hash12( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
float ringNoise( float a, float f ) { float x = a * f, i = floor( x ); float t = fract( x ); return mix( hash12( vec2( i, f ) ), hash12( vec2( mod( i + 1.0, f * 6.2831853 ), f ) ), t * t * ( 3.0 - 2.0 * t ) ); }

/** st: 0..1 on the front of the eyeball; view: direction to the camera in the tangent plane */
vec3 eyeColour( const in vec2 st, const in vec2 view ) {
  vec2 p = ( st - 0.5 ) * 2.0;
  vec2 q = p - uGaze;
  float r = length( q ) / 0.307;
  // the iris lies 2.5 mm behind the cornea
  vec2 i = ( q + view * 0.055 * smoothstep( 1.05, 0.3, r ) ) / 0.307;
  float ri = length( i ), a = atan( i.y, i.x ) + 3.1415927;
  float fibre = ringNoise( a, 11.0 ) * 0.5 + ringNoise( a, 23.0 ) * 0.5;
  vec3 iris = uIris * ( 0.55 + 0.95 * fibre * smoothstep( 0.25, 0.75, ri ) ) * mix( 1.35, 0.75, smoothstep( 0.4, 0.95, ri ) );
  iris = mix( iris, iris * vec3( 1.5, 1.15, 0.7 ), smoothstep( 0.62, 0.42, ri ) * 0.6 );
  iris *= 1.0 - 0.72 * smoothstep( 0.80, 1.0, ri );
  iris = mix( vec3( 0.004 ), iris, smoothstep( uPupil - 0.05, uPupil + 0.05, ri ) );
  // white: never white. Pink corners, a few vessels
  float corner = smoothstep( 0.35, 0.95, abs( p.x ) );
  vec3 white = mix( vec3( 0.60, 0.565, 0.53 ), vec3( 0.56, 0.36, 0.31 ), corner * 0.75 );
  float vein = smoothstep( 0.90, 1.0, 1.0 - abs( sin( p.y * 17.0 + sin( p.x * 13.0 ) * 1.7 + p.x * 5.0 ) ) ) * corner;
  white = mix( white, vec3( 0.52, 0.20, 0.16 ), vein * 0.35 );
  vec3 c = mix( iris, white, smoothstep( 0.93, 1.09, r ) );
  // shade of the lids, darker above
  float lid = 1.0 - 0.62 * smoothstep( 0.10, 0.42, -p.y ) - 0.35 * smoothstep( 0.18, 0.45, p.y );
  return c * lid * mix( 1.0, 0.62, smoothstep( 0.45, 0.85, abs( p.x ) ) );
}
`;

export function eyeMaterial(uniforms: Uniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0 });
  m.name = 'eyes';
  patch(m, 'athlete-eyes-1', uniforms, [
    ['#include <common>', `#include <common>\n${VERTEX_PARS}`],
    ['#include <uv_vertex>', `#include <uv_vertex>\n${VERTEX_MAIN}`],
  ], [
    ['#include <common>', `#include <common>\n${FRAGMENT_PARS}\n${EYE_PARS}`],
    ['#include <lights_physical_pars_fragment>', directLight(/* glsl */`
      float nl = clamp( ndl, 0.0, 1.0 ), soft = clamp( ( ndl + 0.3 ) / 1.69, 0.0, 1.0 );
      reflectedLight.directDiffuse += directLight.color * soft * BRDF_Lambert( material.diffuseContribution );
      reflectedLight.directSpecular += directLight.color * nl * BRDF_GGX( L, V, N, material ) * gWetEye;`)],
    ['#include <map_fragment>', /* glsl */`
      float code = floor( vAux.y * 255.0 + 0.5 );
      gWetEye = 1.0;`],
    ['#include <normal_fragment_maps>', /* glsl */`
      if ( code < 1.5 ) {
        mat3 f = frameOf( -vViewPosition, normal, vTex );
        vec3 v = normalize( vViewPosition );
        diffuseColor.rgb = eyeColour( vTex, vec2( dot( v, f[0] ), dot( v, f[1] ) ) );
        roughnessFactor = 0.07;
      } else {
        vec3 c = code < 2.5 ? vec3( 0.62, 0.55, 0.44 ) : code < 3.5 ? vec3( 0.36, 0.115, 0.10 ) : vec3( 0.36, 0.13, 0.12 );
        diffuseColor.rgb = c * vAux.x * vAux.x;
        roughnessFactor = 0.22; gWetEye = clamp( vAux.x, 0.0, 1.0 );
      }`],
    ['#include <aomap_fragment>', /* glsl */`
      {
        float ao = code < 1.5 ? 0.62 : vAux.x * 0.6;
        reflectedLight.indirectDiffuse *= ao;
        reflectedLight.indirectSpecular *= code < 1.5 ? 0.85 : ao;
      }`],
  ]);
  return m;
}
