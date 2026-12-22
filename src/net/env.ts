/**
 * Clock and heartbeat of the online play. The heartbeat must go on when the tab is hidden: the host runs the match of
 * everybody. It comes from a worker, whose timers are not slowed down; a timer of the page itself always runs beside it,
 * in case no worker is allowed here.
 */

export interface Env {
  /** milliseconds, never goes back */
  now(): number;
  /** calls back about 60 times per second, hidden tab included; returns the function that stops it */
  every(cb: () => void): () => void;
}

const BEAT = 16;
/** same program as timer.worker.ts, for the pages where a worker cannot come from a file */
const SOURCE = `let id;onmessage=(e)=>{clearInterval(id);if(e.data>0)id=setInterval(()=>postMessage(0),e.data)}`;

/** ways to start the worker, tried one after the other until one beats */
const STARTERS: (() => Worker)[] = [
  () => new Worker(new URL('./timer.worker.ts', import.meta.url), { type: 'module' }),
  () => {
    const url = URL.createObjectURL(new Blob([SOURCE], { type: 'text/javascript' }));
    try { return new Worker(url); } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
  },
  () => new Worker(`data:text/javascript,${encodeURIComponent(SOURCE)}`),
];

export function browserEnv(): Env {
  const listeners = new Set<() => void>();
  let worker: Worker | null = null, timer: ReturnType<typeof setInterval> | undefined, watch: ReturnType<typeof setTimeout> | undefined;
  let last = 0;

  const beat = () => {
    // both timers call: one beat is enough
    const now = performance.now();
    if (now - last < BEAT * 0.6) return;
    last = now;
    for (const cb of [...listeners]) cb();
  };

  const start = (attempt: number) => {
    if (typeof Worker === 'undefined' || attempt >= STARTERS.length || !listeners.size) return;
    let alive = false;
    const next = () => {
      clearTimeout(watch);
      worker?.terminate();
      worker = null;
      start(attempt + 1);
    };
    try {
      const w = STARTERS[attempt]();
      worker = w;
      w.onmessage = () => { alive = true; beat(); };
      w.onerror = (e) => { e.preventDefault?.(); if (!alive && worker === w) next(); };
      w.postMessage(BEAT);
      watch = setTimeout(() => { if (!alive && worker === w) next(); }, 3000);
    } catch {
      next();
    }
  };

  return {
    now: () => performance.now(),
    every(cb) {
      listeners.add(cb);
      if (listeners.size === 1) {
        timer = setInterval(beat, BEAT);
        start(0);
      }
      return () => {
        if (!listeners.delete(cb) || listeners.size) return;
        clearInterval(timer);
        clearTimeout(watch);
        worker?.terminate();
        worker = null;
      };
    },
  };
}
