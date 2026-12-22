/**
 * Portraits are drawn by the 3D view, one at a time: this queue serves the last request first (what is on screen now),
 * remembers the results and forgets the requests of the screens that were closed.
 */
type Load = () => Promise<string>;
interface Job { key: string; load: Load; resolve: (url: string | null) => void; cancelled: boolean; }

const done = new Map<string, string>();
const waiting: Job[] = [];
let busy = false;

async function run() {
  if (busy) return;
  busy = true;
  for (let job = waiting.pop(); job; job = waiting.pop()) {
    if (job.cancelled) { job.resolve(null); continue; }
    const known = done.get(job.key);
    if (known) { job.resolve(known); continue; }
    try {
      const url = await job.load();
      if (url) done.set(job.key, url);
      job.resolve(url || null);
    } catch {
      job.resolve(null); // the shirt is shown instead of the face
    }
  }
  busy = false;
}

export const knownPortrait = (key: string) => done.get(key) ?? null;

export function requestPortrait(key: string, load: Load): { url: Promise<string | null>; cancel: () => void } {
  let job!: Job;
  const url = new Promise<string | null>((resolve) => { job = { key, load, resolve, cancelled: false }; });
  waiting.push(job);
  // several cards of the same image ask in the same moment: start once they are all in the queue
  queueMicrotask(run);
  return { url, cancel: () => { job.cancelled = true; } };
}

/** forgets the images of a player after a change of appearance */
export function forgetPortraits(pid: string) {
  for (const key of [...done.keys()]) if (key.startsWith(`${pid}|`)) done.delete(key);
}
