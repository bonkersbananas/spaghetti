import { expect, it } from "vitest";
import { hourLabels } from "../../../src/client/wrapped/slides/hour-labels.ts";

/** How wide two figures are in the story's own letters (px). */
const FIGURES = 20;

it("keeps the hours under the skyline apart and on the page, whichever is the busiest", () => {
  for (let busiest = 0; busiest < 24; busiest++) {
    const labels = hourLabels(busiest).sort((a, b) => a.left - b.left);
    expect(labels.filter(({ hour }) => hour === busiest)).toHaveLength(1);
    expect(labels.length).toBeGreaterThanOrEqual(4);
    for (const [i, { left }] of labels.entries())
      expect(left + FIGURES, `${busiest}`).toBeLessThanOrEqual(labels[i + 1]?.left ?? 390);
  }
});
