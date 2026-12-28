import { scrollBehavior } from "./motion";

/**
 * Brings the picked chip or tile of a row that scrolls sideways whole into view, in the middle where it can be. Only
 * the row scrolls: scrollIntoView would also push a sheet's own clipped content sideways (WebKit at 375 px cut the
 * first letters off every line). Does nothing in a row that wraps.
 */
export function centreInRow(picked: HTMLElement | null | undefined) {
  const row = picked?.parentElement;
  if (!picked || !row) return;
  const at = picked.getBoundingClientRect();
  const in_ = row.getBoundingClientRect();
  const left = row.scrollLeft + (at.left - in_.left) - (row.clientWidth - at.width) / 2;
  row.scrollTo({ left: Math.max(0, left), behavior: scrollBehavior() });
}
