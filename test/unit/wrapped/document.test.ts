import { describe, expect, it } from "vitest";
import { wrappedSchema } from "../../../scripts/wrapped/schema.ts";
import { WRAPPED_UNTIL, wrappedIsOn } from "../../../src/shared/wrapped/gate.ts";
import { inventedDocument } from "../../../src/shared/wrapped/invented.ts";

describe("the year's story", () => {
  it("is on until the end of January 6, 2027, in Stockholm", () => {
    expect(wrappedIsOn(Date.parse("2026-12-29T12:00:00Z"))).toBe(true);
    // 23:59:59 on the 6th and 00:00 on the 7th, an hour ahead of UTC.
    expect(wrappedIsOn(Date.parse("2027-01-06T22:59:59.999Z"))).toBe(true);
    expect(wrappedIsOn(Date.parse("2027-01-06T23:00:00Z"))).toBe(false);
    expect(new Date(WRAPPED_UNTIL).toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" })).toBe(
      "2027-01-07 00:00:00",
    );
  });

  it("has an invented document of the right shape, with and without its photos", () => {
    const { error, data } = wrappedSchema.safeParse(inventedDocument((name) => name));
    expect(error?.issues ?? []).toEqual([]);
    expect(data?.photos.shots.length).toBeGreaterThan(10);
    const bare = inventedDocument(() => null);
    expect(bare.top.every(({ photo }) => photo === null)).toBe(true);
    expect(bare.photos.shots).toEqual([]);
  });

  it("is refused when its numbers disagree, or a sentence doesn't fit its place", () => {
    const doc = inventedDocument((name) => name);
    const wrong = (change: Partial<typeof doc>) =>
      wrappedSchema.safeParse({ ...doc, ...change }).error?.issues.map(({ message }) => message) ?? [];
    expect(wrong({ days: { ...doc.days, total: doc.days.total + 1 } })).toEqual([
      "The days don't add up to the total.",
      "The hours of the day don't add up to the total.",
    ]);
    expect(wrong({ night: { ...doc.night, headline: "04:00" } })).toEqual(["The headline isn't the busiest hour."]);
    expect(wrong({ hours: { ...doc.hours, layers: 3 } })).toEqual(["The tower has a layer too many or too few."]);
    expect(wrong({ top: [...doc.top].reverse() })).toEqual(["The top five isn't in order."]);
    expect(wrong({ streak: { ...doc.streak, headline: "in a row, and then some, without a failure" } })).toHaveLength(
      1,
    );
  });
});
