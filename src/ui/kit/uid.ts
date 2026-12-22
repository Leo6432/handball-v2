import { useState } from 'preact/hooks';

let count = 0;
/**
 * Id unique in the whole page, for the labels and the masks of the drawings. The useId of Preact starts again in every
 * root, and the dialogs are drawn in their own root: a mask would then cut the wrong drawing.
 */
export const useUid = () => useState(() => `sm${++count}`)[0];
