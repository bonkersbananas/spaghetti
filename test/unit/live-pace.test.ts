import { describe, expect, it } from "vitest";
import { IDEAS_POLL_MS, POLL_MS, pollPace, TICK_MS } from "../../src/client/lib/live-pace.ts";
import { ENDING_POLL_MS } from "../../src/client/lib/print-ending.ts";

describe("pollPace", () => {
  it("asks every ten seconds away from Ideas", () => {
    expect(POLL_MS).toBe(10_000);
    for (const path of ["/", "/today", "/builds", "/builds/b1", "/ideas/i1", "/journal", "/ideasx"]) {
      expect(pollPace(path, false)).toBe(POLL_MS);
    }
  });
  it("asks about every three seconds while the Ideas list is open", () => {
    expect(IDEAS_POLL_MS).toBe(3000);
    expect(pollPace("/ideas", false)).toBe(IDEAS_POLL_MS);
    expect(pollPace("/ideas/", false)).toBe(IDEAS_POLL_MS);
  });
  it("keeps the quickest pace while a print is ending, on Ideas too", () => {
    expect(pollPace("/builds/b1", true)).toBe(ENDING_POLL_MS);
    expect(pollPace("/ideas", true)).toBe(ENDING_POLL_MS);
  });
  it("ticks often enough for every pace to land on time", () => {
    for (const pace of [POLL_MS, IDEAS_POLL_MS, ENDING_POLL_MS]) expect(pace % TICK_MS).toBe(0);
  });
});
