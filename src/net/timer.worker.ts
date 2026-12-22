/** Beats at the asked interval (ms). A page that is hidden slows its own timers down to one per second, not those of a worker. */
let id: ReturnType<typeof setInterval> | undefined;
self.onmessage = (e: MessageEvent<number>) => {
  clearInterval(id);
  if (e.data > 0) id = setInterval(() => (self as unknown as Worker).postMessage(0), e.data);
};
