import { describe, expect, it } from "vitest";
import { type Point, relax, resample, through, wander } from "../../../src/client/wrapped/art/path.ts";
import { dice } from "../../../src/client/wrapped/art/stage.ts";

/** The tightest bend of a line, as the radius of the circle through three of its points, 6 apart. */
const tightest = (points: readonly Point[]) => {
  const { points: line } = resample(points, 3);
  let least = Number.POSITIVE_INFINITY;
  for (let i = 2; i < line.length - 2; i++) {
    const [[ax, ay], [bx, by], [cx, cy]] = [line[i - 2], line[i], line[i + 2]] as [Point, Point, Point];
    const area = Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay));
    const sides = Math.hypot(bx - ax, by - ay) * Math.hypot(cx - bx, cy - by) * Math.hypot(ax - cx, ay - cy);
    if (area > 1e-6) least = Math.min(least, sides / (2 * area));
  }
  return least;
};

describe("a strand with no plan", () => {
  it("stays under the roof it is given, and near its box, in rooms of every height", () => {
    // From a phone on its side to the tallest page there is.
    for (let height = 480; height <= 960; height += 4) {
      const pile = height * 0.67;
      const roll = dice(77);
      for (let i = 0; i < 6; i++) {
        const start = [[60 + i * 50, pile + 80]] as const;
        const line = wander(roll, start, [16, pile + 40, 374, height + 24], pile + 12, 118);
        const [xs, ys] = [line.map(([x]) => x), line.map(([, y]) => y)];
        // The curve through its points swings out by a hair.
        expect(Math.min(...ys), `${height}, ${i}`).toBeGreaterThan(pile + 4);
        expect(Math.max(...ys), `${height}, ${i}`).toBeLessThan(height + 240);
        expect(Math.min(...xs), `${height}, ${i}`).toBeGreaterThan(-220);
        expect(Math.max(...xs), `${height}, ${i}`).toBeLessThan(610);
      }
    }
  });

  it("never folds: a strand as thick as those of the heap can follow it", () => {
    for (let seed = 1; seed < 60; seed++) {
      const height = 560 + seed * 6;
      const pile = height * 0.67;
      const line = wander(dice(seed * 77), [[90, pile + 80]], [16, pile + 40, 374, height + 24], pile + 12, 118);
      expect(tightest(line), `${seed}`).toBeGreaterThan(9);
    }
  });
});

describe("a line with its bends opened up", () => {
  it("turns nowhere much closer than it is told, and ends where it did", () => {
    const line = through([
      [0, 0],
      [80, 10],
      [84, 14],
      [10, 40],
      [90, 60],
      [90, 90],
      [200, 90],
    ]);
    expect(tightest(line)).toBeLessThan(5);
    const eased = relax(line, 10);
    expect(tightest(eased)).toBeGreaterThan(7);
    expect(eased[0]).toEqual(line[0]);
    expect(eased.at(-1)).toEqual(line.at(-1));
  });

  it("leaves a line alone that has room enough", () => {
    const line = through([
      [0, 0],
      [100, 40],
      [200, 0],
      [300, 40],
    ]);
    const { points } = resample(line);
    expect(relax(line, 12)).toEqual(points);
  });
});
