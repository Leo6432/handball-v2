/** What a device says for one image, still on the screen: the manager turns it into world axes. */
export interface Reading {
  /** left stick or keys: x to the right of the screen, y to the top, length 0..1 */
  x: number;
  y: number;
  /** aim on the goal as the shooter sees it (x to his right, y up), -1..1; null when the right stick or the thumb is at rest */
  face: { x: number; y: number } | null;
  /** quick push of the right stick: feint towards this side of the screen */
  flick: { x: number; y: number } | null;
  /** mask of Btn */
  btn: number;
}

export const emptyReading = (): Reading => ({ x: 0, y: 0, face: null, flick: null, btn: 0 });
