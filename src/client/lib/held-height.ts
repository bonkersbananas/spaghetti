import { useCallback } from "react";

const at = (key: string) => `sg-height-${key}`;

/**
 * How tall something was when this device last drew it (px), or undefined before it ever has: the height its place is
 * held at while its code or its answer is on the way, so what is under it doesn't move when it comes.
 */
export function heldHeight(key: string): number | undefined {
  try {
    return Number(localStorage.getItem(at(key))) || undefined;
  } catch {
    // Storage blocked (Safari without site data): every open is a first one.
    return undefined;
  }
}

/**
 * Keeps the element's height under `key`, as it changes. Put in the key what decides the height (how many cards, a
 * phone or a desktop), so a place held for one print isn't the height of three.
 */
export function useKeepHeight(key: string) {
  return useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      const observer = new ResizeObserver(() => {
        try {
          if (element.offsetHeight) localStorage.setItem(at(key), String(element.offsetHeight));
        } catch {
          // Storage blocked: nothing is kept.
        }
      });
      observer.observe(element);
      return () => observer.disconnect();
    },
    [key],
  );
}
