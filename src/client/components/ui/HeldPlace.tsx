import { useCallback } from "react";
import { Skeleton } from "./Skeleton";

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

interface HeldPlaceProps {
  /** What `useKeepHeight` keeps the height under, once the real thing is drawn. */
  name: string;
  /** Its height the first time, before this device has drawn it: about what it will be ("h-44"). */
  className: string;
}

/**
 * The place of something whose code or answer is still on its way, as tall as it was when this device last drew it, so
 * nothing under it moves when it comes. Put `ref={useKeepHeight(name)}` on what takes its place.
 */
export function HeldPlace({ name, className }: HeldPlaceProps) {
  return (
    <div aria-hidden className={className} style={{ height: heldHeight(name) }}>
      <Skeleton className="h-full rounded-lg" />
    </div>
  );
}
