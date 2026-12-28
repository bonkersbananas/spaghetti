import { describe, expect, it } from "vitest";
import { crossings, knot } from "../../../src/client/wrapped/art/figures.ts";

describe("the knot two strands tie", () => {
  it("crosses six times, wherever they come from: the weave counts on it", () => {
    const { one, other } = knot(195, 300, 1, [[10, 260]], [[380, 340]]);
    const met = crossings(one, other);
    expect(met).toHaveLength(6);
    // Along the first in order, and the second passes through its loop on the way in and on the way out.
    expect(met.map((at) => at.one)).toEqual(met.map((at) => at.one).sort((a, b) => a - b));
    const order = [...met].sort((a, b) => a.other - b.other);
    expect(order.map((at) => met.indexOf(at))).toEqual([3, 4, 5, 0, 1, 2]);
  });
});
