import { describe, expect, it } from "vitest";
import { foldSame, runWords, samePrintKey } from "../../src/shared/same-print.ts";

const print = {
  itemId: "build",
  outcome: "success",
  note: "",
  failureTags: [],
  successNotes: [],
  settings: { layerHeight: 0.2, filaments: [{ type: "PLA", colorHex: "#f2c230", amsSlot: "A2" }], actualMinutes: 51 },
  fromPrinter: true,
};
const key = samePrintKey(print, "headband");

describe("samePrintKey", () => {
  it("is shared by the same file printed again, whatever it took and whichever slot fed it", () => {
    const settings = { filaments: [{ type: "PLA", colorHex: "#f2c230", amsSlot: "B1" }], layerHeight: 0.2 };
    expect(key).not.toBeNull();
    expect(samePrintKey({ ...print, settings }, "headband(2)")).toBe(key);
  });

  it("differs by build, file, colour or a setting", () => {
    expect(samePrintKey({ ...print, itemId: "other" }, "headband")).not.toBe(key);
    expect(samePrintKey(print, "headband-v2")).not.toBe(key);
    expect(samePrintKey({ ...print, settings: { ...print.settings, layerHeight: 0.16 } }, "headband")).not.toBe(key);
    const blue = { ...print.settings, filaments: [{ type: "PLA", colorHex: "#0000ff" }] };
    expect(samePrintKey({ ...print, settings: blue }, "headband")).not.toBe(key);
  });

  it("is nothing for a print with something of its own to say", () => {
    for (const own of [
      { outcome: "failed" },
      { outcome: "partial" },
      { outcome: null },
      { note: "The good one." },
      { successNotes: ["nice-surface"] },
      { parts: [{ partId: "p", count: 1 }] },
      { fromPrinter: false },
    ])
      expect(samePrintKey({ ...print, ...own }, "headband")).toBeNull();
    expect(samePrintKey(print, null)).toBeNull();
  });
});

describe("runWords", () => {
  it("names a run by its ends, and counts one with others between", () => {
    expect(runWords([3])).toBe("attempt 3");
    expect(runWords([7, 6, 5])).toBe("attempts 5–7");
    expect(runWords([7, 5, 2])).toBe("3 prints alike");
  });
});

describe("foldSame", () => {
  it("keeps every one, the later under the first, and leaves the rest in place", () => {
    const folded = foldSame(["a1", "b", "a2", "c", "a3"], (one) => (one.startsWith("a") ? "a" : null));
    expect(folded).toEqual([
      { head: "a1", same: ["a2", "a3"] },
      { head: "b", same: [] },
      { head: "c", same: [] },
    ]);
  });
});
