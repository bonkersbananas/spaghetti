import { describe, expect, it } from "vitest";
import { wander } from "../../../src/client/wrapped/art/path.ts";
import { dice } from "../../../src/client/wrapped/art/stage.ts";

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
});
