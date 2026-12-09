import type { Item } from "@shared/api";
import { describe, expect, it } from "vitest";
import { ENDING_POLL_MS, FRAME_WAIT_MS, printEndingSoon } from "../../src/client/lib/print-ending.ts";

const MIN = 60_000;
const now = 1_000_000_000_000;
const item = (attempt: Record<string, unknown>, stage = "building") =>
  ({
    stage,
    attempts: [
      {
        id: "a1",
        outcome: null,
        endedAt: null,
        printedAt: now - 10 * MIN,
        settings: { estimatedMinutes: 60 },
        ...attempt,
      },
    ],
  }) as unknown as Item;
const bridge = (remainingMinutes: number | null, at = now) => ({
  attemptId: "a1",
  percent: 90,
  remainingMinutes,
  layer: null,
  totalLayers: null,
  at,
});

describe("printEndingSoon", () => {
  it("is quiet while a print has long to go, and for ideas, answered or ended prints", () => {
    expect(ENDING_POLL_MS).toBe(2000);
    expect(printEndingSoon([item({})], null, now)).toBe(false);
    expect(printEndingSoon([item({ printedAt: now - 59 * MIN }, "idea")], null, now)).toBe(false);
    expect(printEndingSoon([item({ printedAt: now - 59 * MIN, outcome: "worked" })], null, now)).toBe(false);
    expect(printEndingSoon([item({ printedAt: now - 59 * MIN, endedAt: now })], null, now)).toBe(false);
    expect(printEndingSoon([item({ settings: {} })], null, now)).toBe(false);
  });
  it("speeds up from a minute before the slicer's estimate until well after it", () => {
    expect(printEndingSoon([item({ printedAt: now - 59.5 * MIN })], null, now)).toBe(true);
    expect(printEndingSoon([item({ printedAt: now - 70 * MIN })], null, now)).toBe(true);
    expect(printEndingSoon([item({ printedAt: now - 5 * 60 * MIN })], null, now)).toBe(false);
  });
  it("trusts the printer's remaining time while its report is fresh", () => {
    expect(printEndingSoon([item({})], bridge(0.5), now)).toBe(true);
    expect(printEndingSoon([item({ printedAt: now - 59.5 * MIN })], bridge(30), now)).toBe(false);
    // A stale report falls back to the estimate.
    expect(printEndingSoon([item({})], bridge(0.5, now - 10 * MIN), now)).toBe(false);
  });
  it("keeps asking for a printer's print that ended without its camera frame, for a minute and a half", () => {
    const ended = (extra: Record<string, unknown> = {}, photos: unknown[] = []) =>
      ({
        ...item({ fromPrinter: true, endedAt: now - 5_000, printedAt: now - 70 * MIN, ...extra }),
        photos,
      }) as unknown as Item;
    expect(printEndingSoon([ended()], null, now)).toBe(true);
    expect(printEndingSoon([ended({ endedAt: now - FRAME_WAIT_MS })], null, now)).toBe(true);
    expect(printEndingSoon([ended({ endedAt: now - FRAME_WAIT_MS - 1 })], null, now)).toBe(false);
    // Its frame is in (a photo of this attempt), or somebody else's photo only.
    expect(printEndingSoon([ended({}, [{ attemptId: "a1" }])], null, now)).toBe(false);
    expect(printEndingSoon([ended({}, [{ attemptId: "other" }, { attemptId: null }])], null, now)).toBe(true);
    // A person's print, an answered one, and an idea are none of its business.
    expect(printEndingSoon([ended({ fromPrinter: false })], null, now)).toBe(false);
    expect(printEndingSoon([ended({ outcome: "success" })], null, now)).toBe(false);
  });
});
