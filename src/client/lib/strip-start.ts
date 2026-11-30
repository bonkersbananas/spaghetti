import { useLayoutEffect, useRef } from "react";

/**
 * A sideways strip with CSS scroll snap follows the card it had snapped to when the cards around it change: a card
 * arriving in front (a print coming off the bed) pushes a strip that was at its start along, so the new card sits out
 * of sight to the left. This keeps a strip that was at its start at its start when `order` changes; one scrolled by
 * hand keeps following its card.
 */
export function useStripStart<T extends HTMLElement>(order: string) {
  const scroller = useRef<T>(null);
  const atStart = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the order changes.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atStart.current && el.scrollLeft !== 0) el.scrollLeft = 0;
  }, [order]);
  return {
    ref: scroller,
    onScroll: () => {
      const el = scroller.current;
      if (el) atStart.current = el.scrollLeft < 8;
    },
  };
}
