import { describe, expect, it } from "vitest";
import { endAfterSilence, expectedEnd, type LastWord, lastWord } from "../../src/shared/print-end.ts";

const MIN = 60_000;
const T = 1_800_000_000_000;
const word = (minute: number, remainingMinutes: number | null, paused = false): LastWord => ({
  attemptId: "a",
  heardAt: T + minute * MIN,
  remainingMinutes,
  paused,
});

describe("the printer's last word", () => {
  it("is the latest report while the bridge is heard every minute, even when the minutes stall", () => {
    expect(lastWord(word(0, 30), word(1, 29), undefined)).toEqual(word(1, 29));
    expect(lastWord(word(0, 0), word(9, 0), undefined)).toEqual(word(9, 0));
    expect(lastWord(word(0, 30), word(1, 45), T - 60 * MIN)).toEqual(word(1, 45));
  });

  it("is not a waking bridge repeating what it knew before the silence", () => {
    const woke = T + 16 * MIN;
    expect(lastWord(word(0, 30), word(16, 30), woke)).toEqual(word(0, 30));
    // Its state can be a minute ahead of what it last managed to send.
    expect(lastWord(word(0, 30), word(16, 29), woke)).toEqual(word(0, 30));
    // The printer's own, counted down over the silence.
    expect(lastWord(word(0, 30), word(16, 13), woke)).toEqual(word(16, 13));
    // A pause says so, and another print is another print.
    expect(lastWord(word(0, 30), word(16, 30, true), woke)).toEqual(word(16, 30, true));
    expect(lastWord(word(0, 30), { ...word(16, 30), attemptId: "b" }, woke).attemptId).toBe("b");
    // Still saying it minutes later, awake: it is so.
    expect(lastWord(word(0, 30), word(19, 30), woke)).toEqual(word(19, 30));
  });
});

describe("no minutes left", () => {
  it("says nothing by itself, as while the printer prepares", () => {
    expect(lastWord(undefined, word(0, 0), undefined).remainingMinutes).toBeNull();
    expect(lastWord({ ...word(0, 9), attemptId: "b" }, word(1, 0), undefined).remainingMinutes).toBeNull();
    expect(lastWord(word(0, null), word(1, 0), undefined).remainingMinutes).toBeNull();
  });

  it("counts down what the print said before", () => {
    expect(lastWord(word(0, 1), word(1, 0), undefined)).toEqual(word(1, 0));
    expect(lastWord(word(0, 20), word(1, 0), undefined)).toEqual(word(1, 19));
  });
});

describe("when a print ended", () => {
  it("leaves an end heard promptly as it was said", () => {
    expect(endAfterSilence(word(0, 30), "a", T + 2 * MIN)).toBeNull();
    expect(endAfterSilence(word(0, 30), "a", T + 5 * MIN)).toBeNull();
  });

  it("goes back to when the printer expected it, after a silence", () => {
    expect(endAfterSilence(word(0, 5), "a", T + 17 * MIN)).toBe(T + 5 * MIN);
    expect(endAfterSilence(word(0, 0), "a", T + 17 * MIN)).toBe(T);
  });

  it("is never later than said", () => {
    expect(endAfterSilence(word(0, 40), "a", T + 17 * MIN)).toBe(T + 17 * MIN);
  });

  it("can't tell after a pause, for another print, or without minutes left", () => {
    expect(endAfterSilence(word(0, 5, true), "a", T + 17 * MIN)).toBeNull();
    expect(endAfterSilence(word(0, 5), "b", T + 17 * MIN)).toBeNull();
    expect(endAfterSilence(word(0, null), "a", T + 17 * MIN)).toBeNull();
    expect(expectedEnd(undefined, "a")).toBeNull();
  });
});
