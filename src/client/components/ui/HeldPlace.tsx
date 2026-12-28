import { type ReactNode, useCallback, useState } from "react";
import { Skeleton } from "./Skeleton";

const at = (name: string) => `sg-height-${name}`;

/** A width and the height drawn at it (px). */
type Drawn = [width: number, height: number];
/** Widths this near are one layout: a scrollbar comes and goes. */
const NEAR = 16;

/** What this device drew under `name`, the last three widths, newest first: one block may stand on two pages. */
function drawn(name: string): Drawn[] {
  try {
    return JSON.parse(localStorage.getItem(at(name)) ?? "[]");
  } catch {
    // Storage blocked (Safari without site data): every open is a first one.
    return [];
  }
}

const heightAt = (name: string, width: number) => drawn(name).find(([other]) => Math.abs(other - width) <= NEAR)?.[1];
const px = (height?: number) => (height ? `${height}px` : "");

/** How tall something was when this device last drew it, at any width; 0 when it drew nothing, or never did. */
export const lastHeight = (name: string) => drawn(name)[0]?.[1] ?? 0;

/**
 * Keeps the element's height under `name`, with the width it was drawn at, as it changes: the ref of the real thing,
 * never of a skeleton. Put in the name what else decides the height (how many cards), so a place held for one print
 * isn't the height of three.
 */
export function useKeepHeight(name: string) {
  return useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      const save = () => {
        const { offsetWidth: width, offsetHeight: height } = element;
        const others = drawn(name).filter(([other]) => Math.abs(other - width) > NEAR);
        try {
          localStorage.setItem(at(name), JSON.stringify([[width, height], ...others.slice(0, 2)]));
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
    [name],
  );
}

/**
 * For something that grows a line once the page is idle ("Dry first", its rules load late): the ref of an element that
 * is at least as tall as this device drew it last at this width until that line has had the time to come, then follows
 * what is in it.
 */
export function useSettlingHeight(name: string) {
  const keep = useKeepHeight(name);
  // useIdle waits 1.5 s at most; three more for the code and the answer.
  const [until] = useState(() => performance.now() + 4500);
  return useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      const left = until - performance.now();
      const held = left > 0 && heightAt(name, element.offsetWidth);
      // Nothing to hold: kept as it grows from the start, also on a visit that is over before then.
      if (!held) return keep(element);
      element.style.minHeight = px(held);
      let stop: (() => void) | undefined;
      const timer = setTimeout(() => {
        element.style.minHeight = "";
        stop = keep(element);
      }, left);
      return () => {
        clearTimeout(timer);
        element.style.minHeight = "";
        stop?.();
      };
    },
    [name, keep, until],
  );
}

interface HeldPlaceProps {
  /** What `useKeepHeight` keeps the height under, once the real thing is drawn. */
  name: string;
  /** Its height when this device never drew it at this width: about what it will be ("h-44"). None: its shape's own. */
  className?: string;
  /** The shape of what is coming, `h-full` (`BedPlace`, `UpkeepPlace`); a low strip needs none. */
  children?: ReactNode;
}

/**
 * The place of something whose code or answer is still on its way, as tall as it was when this device last drew it at
 * this width, so nothing under it moves when it comes. Put `ref={useKeepHeight(name)}` on what takes its place.
 */
export function HeldPlace({ name, className, children }: HeldPlaceProps) {
  // Read in the ref, before the paint: only there is the width known.
  const hold = useCallback(
    (element: HTMLElement | null) => {
      if (element) element.style.height = px(heightAt(name, element.offsetWidth));
    },
    [name],
  );
  return (
    <div ref={hold} data-place={name} className={className}>
      {children ?? <Skeleton className="h-full rounded-lg" />}
    </div>
  );
}
