import { useSyncExternalStore } from "react";

/**
 * Who just arrived: the items the other person made, for a few seconds. Kept apart from lib/live.ts (the change feed) so
 * the lists that read it don't carry the feed's code in their first load; the feed loads once the app is idle.
 */

/** How long something the other person made counts as "just arrived" (it lands with the capture bounce when it mounts). */
const ARRIVED_MS = 6000;

let arrived: ReadonlySet<string> = new Set();
const arrivedListeners = new Set<() => void>();

export function markArrived(ids: string[]) {
  if (!ids.length) return;
  arrived = new Set([...arrived, ...ids]);
  for (const listener of arrivedListeners) listener();
  setTimeout(() => {
    const next = new Set(arrived);
    for (const id of ids) next.delete(id);
    arrived = next;
    for (const listener of arrivedListeners) listener();
  }, ARRIVED_MS);
}

/** Ids of items the other person just made (or made a build): their cards land with the little bounce. */
export function useArrived(): ReadonlySet<string> {
  return useSyncExternalStore(
    (listener) => {
      arrivedListeners.add(listener);
      return () => arrivedListeners.delete(listener);
    },
    () => arrived,
    () => arrived,
  );
}
