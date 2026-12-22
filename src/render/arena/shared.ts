/** State of the light of the hall, shared by reference by all its materials. */
import * as THREE from 'three';

export interface HallUniforms {
  uTime: { value: number };
  /** projectors of the court 0..1, and the light that the court sends back to the stands */
  uCourt: { value: number };
  /** lamps of the public, 0..1 */
  uHouse: { value: number };
  /** coloured light that runs over the stands: goal, presentation */
  uWash: { value: THREE.Color };
  /** colour of the light haze of the hall */
  uHaze: { value: THREE.Color };
}

export const createHallUniforms = (): HallUniforms => ({
  uTime: { value: 0 }, uCourt: { value: 1 }, uHouse: { value: 1 }, uWash: { value: new THREE.Color(0, 0, 0) }, uHaze: { value: new THREE.Color(0.010, 0.014, 0.024) },
});
