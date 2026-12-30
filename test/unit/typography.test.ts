import { describe, expect, it } from "vitest";
import { keepSizes, keepUnits } from "../../src/shared/typography.ts";

describe("keepUnits", () => {
  it("keeps a number on the line of its unit", () => {
    expect(keepUnits("Drawer bins, 42 mm grid")).toBe("Drawer bins, 42 mm grid");
    expect(keepUnits("0.2 mm layers at 215 °C, 15 % infill, 2 h")).toBe("0.2 mm layers at 215 °C, 15 % infill, 2 h");
  });

  it("leaves words that only start like a unit alone", () => {
    expect(keepUnits("3 mice and 2 hooks")).toBe("3 mice and 2 hooks");
  });
});

it("a size stays in one piece, so a cut never leaves half of it", () => {
  expect(keepSizes("Plate sticker, 256 × 256 mm")).toBe("Plate sticker, 256\u00A0×\u00A0256\u00A0mm");
});
