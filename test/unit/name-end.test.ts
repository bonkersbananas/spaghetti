import { expect, test } from "vitest";
import { nameEnd } from "../../src/shared/name-end";

test("keeps the figures that tell a long name from its siblings", () => {
  expect(nameEnd("Pocket Slide Box (T1) 40x70x15 mm R10 1R2C")).toEqual([
    "Pocket Slide Box (T1) 40x70x15 mm",
    " R10 1R2C",
  ]);
  expect(nameEnd("Bath tugboat, hull in two halves with a brim (110%)")[1]).toBe(" (110%)");
  expect(nameEnd("PLA Foxy Headband Large 110%")[1]).toBe(" 110%");
});

test("a short name, one that ends in words and one long word stay in one piece", () => {
  for (const name of [
    "Lid clip v2",
    "Self-watering planter with a water window",
    "Donaudampfschifffahrtselektrizitätenhauptbetriebswerk",
    "",
  ])
    expect(nameEnd(name)).toEqual([name, ""]);
});

test("the two parts are the name", () => {
  for (const name of ["Hook  for the AMS 2 Pro\u00a0(X2D) v3", "Lithophane lamp, 0.12 mm, curved 120° shade "])
    expect(nameEnd(name).join("")).toBe(name);
});
