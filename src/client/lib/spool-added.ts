import { useSyncExternalStore } from "react";

/** How long a spool just added stays marked in All spools. */
export const MARK_MS = 2600;

let current: string | null = null;
let timer: number | undefined;
const listeners = new Set<() => void>();

/** A spool was just added: the pantry, if it is on screen, scrolls to it and marks it for a moment. */
export function markSpoolAdded(id: string) {
  current = id;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    current = null;
    for (const listener of listeners) listener();
  }, MARK_MS);
  for (const listener of listeners) listener();
}

/** The id of the spool added a moment ago, or null. */
export function useSpoolJustAdded(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => null,
  );
}

/** The id of the "Added to the pantry" toast for a spool: its own page takes the toast away when it opens. */
export const addedToastId = (spoolId: string) => `spool-added-${spoolId}`;
