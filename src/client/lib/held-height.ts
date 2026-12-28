import { useCallback, useEffect, useState } from "react";
import { useIdle } from "./use-idle";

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
      const save = () => {
        try {
          localStorage.setItem(at(key), String(element.offsetHeight));
        } catch {
          // Storage blocked: nothing is kept.
        }
      };
      // At once too: an observer never speaks of something that draws nothing, and nothing (0) holds no place.
      save();
      const observer = new ResizeObserver(save);
      observer.observe(element);
      return () => observer.disconnect();
    },
    [key],
  );
}

/**
 * For something that grows a line once the page is idle ("Dry first", its rules load late): it is at least as tall as
 * this device drew it last until that line has had the time to come, then follows what is in it. Spread the answer on
 * the element.
 */
export function useSettlingHeight(name: string) {
  const keep = useKeepHeight(name);
  const [held] = useState(() => heldHeight(name));
  const idle = useIdle();
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!idle) return;
    const timer = setTimeout(() => setSettled(true), 3000);
    return () => clearTimeout(timer);
  }, [idle]);
  return settled ? { ref: keep } : { style: { minHeight: held } };
}
