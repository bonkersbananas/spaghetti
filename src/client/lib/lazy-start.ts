/**
 * Starts something whose code stays out of the first load: once the app is idle it loads `load()` and runs `run` with
 * the module, which returns its stop. A chunk that can't load (no service worker in control yet, an evicted cache, a
 * network blip in the first seconds) is tried again after a short wait and at once when the device comes back online or
 * the tab is shown, until it loads. Returns the stop for the whole thing.
 */
const RETRY_MS = [2000, 5000, 15000];

export function startWhenIdle<M>(load: () => Promise<M>, run: (module: M) => (() => void) | undefined): () => void {
  let gone = false;
  let loading = false;
  let loaded = false;
  let stop: (() => void) | undefined;
  let tries = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const attempt = () => {
    if (gone || loaded || loading) return;
    clearTimeout(retry);
    loading = true;
    load().then(
      (module) => {
        loading = false;
        if (gone) return;
        loaded = true;
        stop = run(module);
      },
      () => {
        loading = false;
        if (gone) return;
        retry = setTimeout(attempt, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
      },
    );
  };
  const again = () => {
    if (document.visibilityState !== "hidden") attempt();
  };
  window.addEventListener("online", again);
  document.addEventListener("visibilitychange", again);

  const idle = "requestIdleCallback" in window;
  const timer = idle ? requestIdleCallback(attempt, { timeout: 4000 }) : window.setTimeout(attempt, 1500);
  return () => {
    gone = true;
    window.removeEventListener("online", again);
    document.removeEventListener("visibilitychange", again);
    clearTimeout(retry);
    if (idle) cancelIdleCallback(timer);
    else clearTimeout(timer);
    stop?.();
  };
}
