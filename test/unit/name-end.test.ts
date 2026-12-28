import { expect, test } from "vitest";
import { cutName, nameEnd } from "../../src/shared/name-end";
import { keepUnits } from "../../src/shared/typography";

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

test("cuts the middle at a space or an underscore, never inside a measurement", () => {
  const box = keepUnits("Pocket Slide Box (T1) 40x70x15 mm R10 1R2C");
  const upTo = (most: number) => (text: string) => text.length <= most;
  expect(cutName(box, upTo(34))).toBe("Pocket Slide Box (T1) … R10 1R2C");
  expect(cutName(box, upTo(31))).toBe("Pocket Slide Box … R10 1R2C");
  expect(cutName(box, upTo(19))).toBe("Pocket … R10 1R2C");
  // No room for a word and the end: cut at its end, between words all the same.
  expect(cutName(box, upTo(10))).toBe("Pocket…");
  // The words that say what it is made of stay, straight after what is left of the colour.
  expect(cutName("Sunflower yellow Mint Lime PLA +1", upTo(26), false, "PLA +1")).toBe("Sunflower yellow… PLA +1");
  // No room beside them: cut at its end, still between words.
  expect(cutName("Anycubic PLA Silk · dual color", upTo(26), false, "PLA Silk · dual color")).toBe(
    "Anycubic PLA Silk · dual…",
  );
  // Not even the first word: the line cuts it as any other.
  expect(cutName(box, upTo(5))).toBeNull();
  const drawer = keepUnits("Spool holder for drawer 40x70x15 mm v2 final.gcode.3mf");
  expect(cutName(drawer, upTo(45), true)).toBe("Spool holder for drawer … v2 final.gcode.3mf");
  // Plain words at the end: cut there, still at a space.
  expect(cutName("Spiral vase lampshade Large 110%, no supports", upTo(30))).toBe("Spiral vase lampshade Large…");
  const file = keepUnits("Pocket Slide Box (T1) 40x70x15 mm R10 1R2C_Plate 1.gcode.3mf");
  expect(cutName(file, upTo(50), true)).toBe("Pocket Slide Box (T1) … Plate 1.gcode.3mf");
});
