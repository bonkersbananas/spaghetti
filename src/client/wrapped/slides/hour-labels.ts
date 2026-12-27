import { PAGE } from "../art/stage.ts";

/** How wide one of the day's hours is (px). */
export const HOUR = PAGE / 24;

/** The hours written under the skyline and their left edges (px): four, and the busiest, which its neighbours would run into. */
export function hourLabels(busiest: number) {
  const fixed = [0, 6, 12, 18].filter((hour) => Math.abs(hour - busiest) > 1);
  return [...fixed, busiest].map((hour) => ({ hour, left: Math.min(hour * HOUR + 2, PAGE - 24) }));
}
