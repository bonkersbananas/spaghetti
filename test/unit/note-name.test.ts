import { describe, expect, it } from "vitest";
import { noteName } from "../../src/shared/item-name.ts";

describe("noteName: what a card calls an idea by its note", () => {
  it("is the first sentence, without its full stop", () => {
    expect(noteName("Found this on the bed this morning. Retry the cable comb with a brim.")).toBe(
      "Found this on the bed this morning",
    );
  });
  it("keeps ?, ! and … as the words' own", () => {
    expect(noteName("Does this fit the Skadis board? Check first.")).toBe("Does this fit the Skadis board?");
  });
  it("shows a sentence of ordinary length whole", () => {
    const text = "Hook for the bike helmet, the stock one rattles";
    expect(noteName(text)).toBe(text);
  });
  it("ends a long sentence on a whole word with an ellipsis, never through one", () => {
    const name = noteName("Replacement knob for the oven with a six millimetre D-shaft and a grub screw");
    expect(name.endsWith("…")).toBe(true);
    expect(name.length).toBeLessThanOrEqual(49);
    const words = name.slice(0, -1).split(" ");
    expect("Replacement knob for the oven with a six millimetre D-shaft and a grub screw".split(" ")).toEqual(
      expect.arrayContaining(words),
    );
  });
  it("cuts a single very long word rather than keep it whole", () => {
    expect(noteName("Supercalifragilisticexpialidocious".repeat(3)).length).toBeLessThanOrEqual(49);
  });
});
