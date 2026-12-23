import { describe, expect, it } from "vitest";
import { moreWords, runCaptions } from "../../src/shared/same-print-words.ts";

const at = (day: number, hour: number) => new Date(2026, 9, day, hour, 5).getTime();

describe("moreWords", () => {
  it("says the span it counts, as other prints of the run may be outside it", () => {
    expect(moreWords(5, at(21, 9), "day", at(21, 12))).toBe("And 5 more today, the same print");
    expect(moreWords(5, at(20, 9), "day", at(21, 12))).toBe("And 5 more that day, the same print");
    expect(moreWords(5, at(1, 9), "week", at(21, 12))).toBe("And 5 more that week, the same print");
    expect(moreWords(1, at(20, 9), "day", at(21, 12))).toBe("And once more that day, the same print");
  });
});

describe("runCaptions", () => {
  it("is the time under a day", () => {
    const captions = runCaptions([at(21, 9), at(21, 8)], at(21, 10), "day");
    expect(captions.every((one) => one.day === undefined && /05/.test(one.time ?? ""))).toBe(true);
  });

  it("is the day under a week, with the time where two share one, the card's own print counted", () => {
    const [shared, alone] = runCaptions([at(7, 9), at(5, 9)], at(7, 10), "week");
    expect(shared).toMatchObject({ day: expect.stringContaining("7"), time: expect.stringContaining("05") });
    expect(alone?.day).toContain("5");
    expect(alone?.time).toBeUndefined();
  });
});
