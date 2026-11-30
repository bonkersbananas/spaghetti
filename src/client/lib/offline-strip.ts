import { useSyncExternalStore } from "react";

/**
 * Where the offline strip is, for its compact form (OfflineNotice). The strip is at the top of the page, so on a page
 * scrolled past it, saved things dim with nothing in sight saying why: OfflineNotice watches the strip itself and
 * says here when it is out of sight, and a sticky detail bar says here that it is there to carry the compact form.
 */
let outOfSight = false;
let bars = 0;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function setStripOutOfSight(next: boolean) {
  if (next === outOfSight) return;
  outOfSight = next;
  notify();
}

/** A sticky detail bar is on screen: it carries the compact form (phones), and the strip's watcher leaves what it covers out of sight. */
export function registerStickyBar() {
  bars += 1;
  notify();
  return () => {
    bars -= 1;
    notify();
  };
}
export const stickyBarCount = () => bars;

export const useStripOutOfSight = () =>
  useSyncExternalStore(
    subscribe,
    () => outOfSight,
    () => false,
  );
export const useStickyBars = () =>
  useSyncExternalStore(
    subscribe,
    () => bars,
    () => 0,
  );
