/** Files of the hall: public/assets/arena, addresses relative to the page. */
import * as THREE from 'three';

const address = (name: string) => new URL(`assets/arena/${name}`, document.baseURI).href;

export async function loadJson<T>(name: string): Promise<T> {
  const r = await fetch(address(name));
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return (await r.json()) as T;
}
export async function loadBinary(name: string): Promise<ArrayBuffer> {
  const r = await fetch(address(name));
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return r.arrayBuffer();
}

/** picture decoded away from the main thread; first row at v = 0; the colours behind transparent pixels are kept */
export async function loadTexture(name: string, srgb: boolean, anisotropy = 4): Promise<THREE.Texture> {
  const r = await fetch(address(name));
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  const image = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(image);
  t.flipY = false; t.premultiplyAlpha = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = anisotropy;
  t.needsUpdate = true;
  // the memory of the decoded picture is given back as soon as the graphics card has its copy
  t.onUpdate = () => { image.close(); t.onUpdate = null; };
  return t;
}
