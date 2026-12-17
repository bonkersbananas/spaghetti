import { describe, expect, it } from "vitest";
import { estimateLabel, estimateWords, printEstimate, roundedEstimate } from "../../src/shared/print-estimate.ts";

const file = (estimatedMinutes?: number) => ({ prefill: estimatedMinutes === undefined ? {} : { estimatedMinutes } });

describe("printEstimate", () => {
  it("is nothing for an idea with no file, or no estimate in its files", () => {
    expect(printEstimate({})).toBeNull();
    expect(printEstimate({ files: [] })).toBeNull();
    expect(printEstimate({ files: [file(), file(0), { prefill: null }] })).toBeNull();
  });

  it("is the one file's estimate, said in the app's words, with a label for screen readers", () => {
    const estimate = printEstimate({ files: [file(240)] });
    expect(estimate).toEqual({ minutes: 240, from: false, source: "files" });
    expect(estimateWords(estimate as NonNullable<typeof estimate>)).toBe("est. 4 h");
    expect(estimateLabel(estimate as NonNullable<typeof estimate>)).toBe("Prints in about 4 h");
  });

  it("is that estimate when the files agree, and 'from' the shortest when they differ; never a total", () => {
    expect(printEstimate({ files: [file(70), file(70)] })).toEqual({ minutes: 70, from: false, source: "files" });
    const differ = printEstimate({ files: [file(190), file(70), file()] });
    expect(differ).toEqual({ minutes: 70, from: true, source: "files" });
    expect(estimateWords(differ as NonNullable<typeof differ>)).toBe("est. 1 h+");
    expect(estimateLabel(differ as NonNullable<typeof differ>)).toBe("Prints in 1 h 10 min or more");
  });
});

describe("printEstimate with MakerWorld's prediction", () => {
  const modelTime = { minutes: 210, from: false };

  it("counts only when no kept file has an estimate", () => {
    const estimate = printEstimate({ files: [], modelTime });
    expect(estimate).toEqual({ minutes: 210, from: false, source: "makerworld" });
    expect(estimateWords(estimate as NonNullable<typeof estimate>)).toBe("est. 3½ h");
    expect(estimateLabel(estimate as NonNullable<typeof estimate>)).toBe("Prints in about 3 h 30 min");
    expect(printEstimate({ files: [file()], modelTime })?.source).toBe("makerworld");
  });

  it("loses to a sliced file, even a longer one", () => {
    expect(printEstimate({ files: [file(400)], modelTime })).toEqual({ minutes: 400, from: false, source: "files" });
  });

  it("keeps 'from' when the profiles differed, and ignores nothing-values", () => {
    const differ = printEstimate({ modelTime: { minutes: 70, from: true } });
    expect(estimateWords(differ as NonNullable<typeof differ>)).toBe("est. 1 h+");
    expect(printEstimate({ modelTime: null })).toBeNull();
    expect(printEstimate({ modelTime: { minutes: 0, from: false } })).toBeNull();
  });
});

describe("roundedEstimate", () => {
  it("rounds to 5 minutes under an hour and to the half hour above", () => {
    expect([3, 22, 58, 59].map(roundedEstimate)).toEqual(["5 min", "20 min", "1 h", "1 h"]);
    expect([60, 70, 75, 100, 200, 240, 252].map(roundedEstimate)).toEqual([
      "1 h",
      "1 h",
      "1½ h",
      "1½ h",
      "3½ h",
      "4 h",
      "4 h",
    ]);
  });
});
