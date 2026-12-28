import { describe, expect, it } from "vitest";
import { compactEstimate, estimateLabel, estimateWords, printEstimate } from "../../src/shared/print-estimate.ts";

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
    expect(estimateWords(estimate as NonNullable<typeof estimate>)).toBe("~4h");
    expect(estimateLabel(estimate as NonNullable<typeof estimate>)).toBe("Prints in about 4\u00A0h");
  });

  it("is that estimate when the files agree, and 'from' the shortest when they differ; never a total", () => {
    expect(printEstimate({ files: [file(70), file(70)] })).toEqual({ minutes: 70, from: false, source: "files" });
    const differ = printEstimate({ files: [file(190), file(70), file()] });
    expect(differ).toEqual({ minutes: 70, from: true, source: "files" });
    expect(estimateWords(differ as NonNullable<typeof differ>)).toBe("~1h+");
    expect(estimateLabel(differ as NonNullable<typeof differ>)).toBe("Prints in 1\u00A0h 10\u00A0min or more");
  });
});

describe("printEstimate with MakerWorld's prediction", () => {
  const modelTime = { minutes: 210, from: false };

  it("counts only when no kept file has an estimate", () => {
    const estimate = printEstimate({ files: [], modelTime });
    expect(estimate).toEqual({ minutes: 210, from: false, source: "makerworld" });
    expect(estimateWords(estimate as NonNullable<typeof estimate>)).toBe("~4h");
    expect(estimateLabel(estimate as NonNullable<typeof estimate>)).toBe("Prints in about 3\u00A0h 30\u00A0min");
    expect(printEstimate({ files: [file()], modelTime })?.source).toBe("makerworld");
  });

  it("loses to a sliced file, even a longer one", () => {
    expect(printEstimate({ files: [file(400)], modelTime })).toEqual({ minutes: 400, from: false, source: "files" });
  });

  it("keeps 'from' when the profiles differed, and ignores nothing-values", () => {
    const differ = printEstimate({ modelTime: { minutes: 70, from: true } });
    expect(estimateWords(differ as NonNullable<typeof differ>)).toBe("~1h+");
    expect(printEstimate({ modelTime: null })).toBeNull();
    expect(printEstimate({ modelTime: { minutes: 0, from: false } })).toBeNull();
  });
});

describe("compactEstimate", () => {
  it("is 5-minute steps under an hour, half hours to 3 h, whole hours above", () => {
    expect([3, 15, 22, 58, 59].map(compactEstimate)).toEqual(["5m", "15m", "20m", "1h", "1h"]);
    expect([60, 70, 75, 100, 130, 165].map(compactEstimate)).toEqual(["1h", "1h", "1½h", "1½h", "2h", "3h"]);
    expect([175, 200, 240, 252, 750].map(compactEstimate)).toEqual(["3h", "3h", "4h", "4h", "13h"]);
  });

  it("is never longer than five characters with its tilde and plus, up to 99 h", () => {
    for (let minutes = 1; minutes <= 99 * 60; minutes++) {
      expect(`~${compactEstimate(minutes)}+`.length).toBeLessThanOrEqual(5);
    }
  });
});
