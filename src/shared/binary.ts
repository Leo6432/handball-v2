/**
 * Binary files of the game. Some hosts (Claude artifacts) serve unknown extensions as downloads that invited people cannot
 * read: the published build carries them as text (vite.config.ts), the development server as they are.
 */
export async function loadBinary(url: string): Promise<ArrayBuffer> {
  const packed = import.meta.env?.PROD === true;
  const res = await fetch(packed ? `${url}.json` : url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  if (!packed) return res.arrayBuffer();
  const text = atob((await res.json()) as string), out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out.buffer;
}
