import { describe, expect, it } from "vitest";
import { foldSame, isPhotographed, runWords, samePrintKey } from "../../src/shared/same-print.ts";

const print = {
  itemId: "build",
  outcome: "success",
  note: "",
  failureTags: [],
  successNotes: [],
  settings: { layerHeight: 0.2, filaments: [{ type: "PLA", colorHex: "#f2c230", amsSlot: "A2" }], actualMinutes: 51 },
  fromPrinter: true,
};
const key = samePrintKey(print, { name: "headband", plate: 1 }, false);

describe("samePrintKey", () => {
  it("is shared by the same file printed again, whatever it took and whichever slot fed it", () => {
    const settings = { filaments: [{ type: "PLA", colorHex: "#f2c230", amsSlot: "B1" }], layerHeight: 0.2 };
    expect(key).not.toBeNull();
    expect(samePrintKey({ ...print, settings }, { name: "headband(2)", plate: 1 }, false)).toBe(key);
  });

  it("differs by plate, and by a filament's brand or preset", () => {
    expect(samePrintKey(print, { name: "headband", plate: 2 }, false)).not.toBe(key);
    for (const other of [{ brand: "Eryone" }, { profile: "Bambu PLA Matte" }]) {
      const filaments = [{ type: "PLA", colorHex: "#f2c230", ...other }];
      const settings = { ...print.settings, filaments };
      expect(samePrintKey({ ...print, settings }, { name: "headband", plate: 1 }, false)).not.toBe(key);
    }
  });

  it("differs by build, file, colour or a setting", () => {
    expect(samePrintKey({ ...print, itemId: "other" }, { name: "headband", plate: 1 }, false)).not.toBe(key);
    expect(samePrintKey(print, { name: "headband-v2", plate: 1 }, false)).not.toBe(key);
    expect(
      samePrintKey(
        { ...print, settings: { ...print.settings, layerHeight: 0.16 } },
        { name: "headband", plate: 1 },
        false,
      ),
    ).not.toBe(key);
    const blue = { ...print.settings, filaments: [{ type: "PLA", colorHex: "#0000ff" }] };
    expect(samePrintKey({ ...print, settings: blue }, { name: "headband", plate: 1 }, false)).not.toBe(key);
  });

  it("differs by what the slicer said, estimate and weight, and by a colour's name without a hex", () => {
    const small = { ...print, settings: { ...print.settings, estimatedMinutes: 20, weightGrams: 5 } };
    const large = { ...print, settings: { ...print.settings, estimatedMinutes: 180, weightGrams: 80 } };
    const job = { name: "headband", plate: 1 };
    expect(samePrintKey(small, job, false)).not.toBe(samePrintKey(large, job, false));
    const named = (colorName: string) => ({
      ...print,
      settings: { ...print.settings, filaments: [{ type: "PLA", colorName }] },
    });
    expect(samePrintKey(named("Black"), job, false)).not.toBe(samePrintKey(named("White"), job, false));
  });

  it("is nothing for a print a person took a photo of", () => {
    expect(samePrintKey(print, { name: "headband", plate: 1 }, true)).toBeNull();
    const photos = [{ attemptId: "a", fromPrinter: true }, { attemptId: "b" }, { attemptId: null }];
    expect([isPhotographed(photos, "a"), isPhotographed(photos, "b"), isPhotographed(photos, "c")]).toEqual([
      false,
      true,
      false,
    ]);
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
      expect(samePrintKey({ ...print, ...own }, { name: "headband", plate: 1 }, false)).toBeNull();
    expect(samePrintKey(print, null, false)).toBeNull();
  });
});

describe("runWords", () => {
  it("counts a run", () => {
    expect(runWords([3])).toBe("attempt 3");
    // Never "attempts 5–7": an attempt is a try here, and it would read as two failures.
    expect(runWords([7, 6, 5])).toBe("3 prints alike");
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
