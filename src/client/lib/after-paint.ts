import { useEffect, useState } from "react";

/**
 * Runs `work` once the frame that follows has painted, and gives back what cancels it. For reads of the page's
 * layout (`scrollY`, `clientWidth`) that a screen's first paint doesn't need: inside the frame each one forces a
 * layout of its own, which holds the paint of a tap back.
 */
export function afterPaint(work: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(work, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

/**
 * False for the first frame of a component that mounts, true from the paint after it. For what a first frame doesn't
 * need and costs: motion's `layout` makes every commit measure the page first (a forced layout of everything drawn
 * so far), and nothing can slide in the frame a screen opens in.
 */
export function useAfterFirstPaint() {
  const [ready, setReady] = useState(false);
  useEffect(() => afterPaint(() => setReady(true)), []);
  return ready;
}
