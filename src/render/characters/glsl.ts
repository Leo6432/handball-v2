/** Pieces of shader shared by the materials of the athletes. */
import * as THREE from 'three';

export const VERTEX_PARS = /* glsl */`
attribute vec4 aux;
attribute vec4 kit;
varying vec4 vAux;
varying vec4 vKit;
varying vec2 vTex;
`;
export const VERTEX_MAIN = /* glsl */`
vAux = aux;
vKit = kit * 1.99994;
vTex = uv;
`;
export const FRAGMENT_PARS = /* glsl */`
varying vec4 vAux;
varying vec4 vKit;
varying vec2 vTex;

/** tangent frame from the screen derivatives: x along u, y along v */
mat3 frameOf( const in vec3 eye, const in vec3 n, const in vec2 st ) {
  vec3 q0 = dFdx( eye ), q1 = dFdy( eye );
  vec2 s0 = dFdx( st ), s1 = dFdy( st );
  vec3 q1p = cross( q1, n ), q0p = cross( n, q0 );
  vec3 t = q1p * s0.x + q0p * s1.x, b = q1p * s0.y + q0p * s1.y;
  float d = max( dot( t, t ), dot( b, b ) );
  float k = d > 1e-24 ? inversesqrt( d ) : 0.0;
  return mat3( t * k, b * k, n );
}
/** 1 inside, 0 outside, soft over one pixel; d = signed distance (positive inside) */
float edge( const in float d, const in float px ) { return clamp( d / max( px, 1e-6 ) + 0.5, 0.0, 1.0 ); }
float luma( const in vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
`;

/**
 * The game lights the athletes with the light loop of three.js. This replaces its direct term: `model` is the body of
 * void RE_Direct_Athlete(...) with the variables L, V, N, ndl, H already computed.
 */
export function directLight(model: string): string {
  return /* glsl */`
#include <lights_physical_pars_fragment>
#undef RE_Direct
void RE_Direct_Athlete( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  vec3 L = directLight.direction, V = geometryViewDir, N = geometryNormal;
  float ndl = dot( N, L );
  ${model}
}
#define RE_Direct RE_Direct_Athlete
`;
}

export type Uniforms = Record<string, THREE.IUniform>;

/**
 * Last word on the colour of an athlete. Some graphics cards give an invalid number (0/0, power of a negative value) on the edge of a triangle:
 * the glow of the lamps would turn this single point into a big white light. The test reads the bits, no compiler can optimise it away.
 * A body never shines more than a white shirt either, so that sweat stays sweat.
 */
const SANE = /* glsl */`
{
  if ( any( equal( floatBitsToUint( outgoingLight ) & uvec3( 0x7f800000u ), uvec3( 0x7f800000u ) ) ) ) outgoingLight = clamp( diffuseColor.rgb, 0.0, 1.0 ) * 0.35;
  outgoingLight = max( outgoingLight, vec3( 0.0 ) );
  outgoingLight *= min( 1.0, 1.0 / max( max( outgoingLight.r, max( outgoingLight.g, outgoingLight.b ) ), 1e-3 ) );
}
#include <opaque_fragment>`;

/** adds uniforms and replaces chunks of a standard material; the same `key` = the same program for every athlete */
export function patch(m: THREE.MeshStandardMaterial, key: string, uniforms: Uniforms, vertex: [string, string][], fragment: [string, string][]): void {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    for (const [a, b] of vertex) { if (!s.vertexShader.includes(a)) throw new Error(`characters: ${key}: ${a}`); s.vertexShader = s.vertexShader.replace(a, b); }
    for (const [a, b] of [...fragment, ['#include <opaque_fragment>', SANE]]) { if (!s.fragmentShader.includes(a)) throw new Error(`characters: ${key}: ${a}`); s.fragmentShader = s.fragmentShader.replace(a, b); }
  };
  m.customProgramCacheKey = () => key;
}

/** colour of a kit in linear light, kept inside what real fabrics reflect */
export function fabric(hex: string): THREE.Color {
  const c = new THREE.Color(/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#888888');
  const top = Math.max(c.r, c.g, c.b);
  if (top > 0.8) c.multiplyScalar(0.8 / top);
  c.r = Math.max(c.r, 0.011); c.g = Math.max(c.g, 0.011); c.b = Math.max(c.b, 0.013);
  return c;
}
