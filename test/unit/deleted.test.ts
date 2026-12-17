import { describe, expect, it } from "vitest";
import { beganAsIdea, daysLeft, PURGE_AFTER_MS, thingsHeading } from "../../src/shared/deleted.ts";

describe("beganAsIdea", () => {
  it("is true for a build started after it was captured", () => {
    expect(beganAsIdea({ stage: "building", createdAt: 1000, startedAt: 5000 })).toBe(true);
    expect(beganAsIdea({ stage: "done", createdAt: 1000, startedAt: 5000 })).toBe(true);
  });
  it("is false for a build that started when it was made, and for ideas", () => {
    expect(beganAsIdea({ stage: "building", createdAt: 1000, startedAt: 1000 })).toBe(false);
    expect(beganAsIdea({ stage: "idea", createdAt: 1000, startedAt: null })).toBe(false);
    expect(beganAsIdea({ stage: "building", createdAt: 1000, startedAt: null })).toBe(false);
  });
});

describe("daysLeft", () => {
  const day = 24 * 60 * 60 * 1000;
  it("counts whole days until the purge, never below one", () => {
    expect(daysLeft(0, 0)).toBe(30);
    expect(daysLeft(0, 10 * day)).toBe(20);
    expect(daysLeft(0, PURGE_AFTER_MS - 1000)).toBe(1);
    expect(daysLeft(0, PURGE_AFTER_MS + day)).toBe(1);
  });
  it("never says more than the 30 it is kept, whatever the clock says", () => {
    expect(daysLeft(10 * day, 0)).toBe(30);
  });
});

describe("thingsHeading", () => {
  const of = (...kinds: string[]) => thingsHeading(kinds.map((kind) => ({ kind })) as never);
  it("names one or two kinds, the most frequent first", () => {
    expect(of("twist")).toBe("Twists");
    expect(of("twist", "spool", "twist")).toBe("Twists and spools");
    expect(of("comment", "file")).toBe("Files and comments");
  });
  it("names the most frequent of three or more, and more", () => {
    expect(of("comment", "file", "upkeep")).toBe("Files and more");
    expect(of("comment", "upkeep", "upkeep", "twist")).toBe("Upkeep and more");
  });
});
