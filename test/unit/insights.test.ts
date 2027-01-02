import { describe, expect, it } from "vitest";
import type { AttemptSettings, Outcome } from "../../src/shared/attempts.ts";
import {
  changePhrases,
  computeInsights,
  fixSentence,
  type InsightAttempt,
  localClock,
  successRates,
} from "../../src/shared/insights.ts";

let n = 0;
const at = (
  itemId: string,
  day: number,
  outcome: Outcome | null,
  settings: AttemptSettings = {},
  failureTags: string[] = [],
  month = 2,
): InsightAttempt => ({
  id: `a${++n}`,
  itemId,
  outcome,
  printedAt: Date.UTC(2026, month, day, 12),
  createdAt: Date.UTC(2026, month, day, 12),
  failureTags,
  settings,
});

describe("localClock", () => {
  it("puts New Year's Eve late evening in the viewer's year", () => {
    const t = Date.UTC(2027, 0, 1, 1, 30);
    expect(localClock()(t).year).toBe(2027);
    expect(localClock(undefined, 120)(t).year).toBe(2026); // two hours behind UTC
  });

  it("counts a date by that day's clock, summer time too", () => {
    const july = Date.parse("2026-07-01T00:30:00+02:00");
    expect(localClock("Europe/Stockholm", -60)(july)).toEqual({ year: 2026, month: 6 });
    // The same print, seen from New York, is still June's.
    expect(localClock("America/New_York", 300)(july)).toEqual({ year: 2026, month: 5 });
    const newYearsEve = Date.parse("2026-12-31T23:30:00+01:00");
    expect(localClock("Europe/Stockholm", -60)(newYearsEve)).toEqual({ year: 2026, month: 11 });
    expect(localClock("Europe/Stockholm", -60)(newYearsEve + 60 * 60_000)).toEqual({ year: 2027, month: 0 });
  });

  it("goes by the minutes for a zone nobody knows", () => {
    const t = Date.UTC(2027, 0, 1, 1, 30);
    for (const zone of ["Mars/Olympus_Mons", "", undefined])
      expect(localClock(zone, 120)(t)).toEqual({ year: 2026, month: 11 });
    expect(localClock("Mars/Olympus_Mons")(t)).toEqual({ year: 2027, month: 0 });
  });
});

describe("changePhrases", () => {
  it("names changes so they add up across prints", () => {
    expect(changePhrases({ bedTemperature: 55 }, { bedTemperature: 65, brim: true }).sort()).toEqual([
      "a brim",
      "a warmer bed",
    ]);
    expect(changePhrases({ bedTemperature: 65 }, { bedTemperature: 55 })).toEqual(["a cooler bed"]);
    expect(changePhrases({ brim: true }, { brim: true })).toEqual([]);
  });
});

describe("successRates", () => {
  it("counts attempts with an outcome per group, biggest group first", () => {
    const rows = successRates(
      [
        { outcome: "success", settings: { filaments: [{ type: "PLA" }] } },
        { outcome: "failed", settings: { filaments: [{ type: "pla" }] } },
        { outcome: "success", settings: { filaments: [{ type: "PLA" }] } },
        { outcome: "success", settings: { filaments: [{ type: "PETG" }] } },
        { outcome: null, settings: { filaments: [{ type: "PETG" }] } },
        { outcome: "failed", settings: {} },
      ],
      (s) => s.filaments?.[0]?.type?.toUpperCase() ?? null,
    );
    expect(rows).toEqual([
      { label: "PLA", total: 3, worked: 2, percent: 67 },
      { label: "PETG", total: 1, worked: 1, percent: 100 },
    ]);
  });
});

describe("computeInsights", () => {
  const all = [
    at("b1", 1, "failed", { bedTemperature: 55 }, ["warping"]),
    at("b1", 2, "success", { bedTemperature: 65, brim: true, filaments: [{ type: "PLA" }] }),
    at("b2", 3, "failed", { brim: false }, ["warping", "stringing"]),
    at("b2", 4, "success", { brim: true }),
    at("b3", 5, "partial", { bedTemperature: 55 }, ["warping"]),
    at("b3", 6, "success", { bedTemperature: 65 }),
    at("b3", 7, "failed", {}, ["clog"], 3),
    at("b3", 8, null, {}, [], 3),
  ];
  const photo = (id: string, itemId: string, attemptId: string | null, createdAt: number) => ({
    id,
    itemId,
    attemptId,
    color: "#aaaaaa",
    createdAt,
  });
  const photos = [
    photo("cover", "b1", null, 1),
    photo("b1-final", "b1", all[1]?.id ?? null, 2),
    photo("b3-fail", "b3", all[6]?.id ?? null, 9),
    photo("b3-worked-old", "b3", all[5]?.id ?? null, 3),
    photo("b3-worked-new", "b3", all[5]?.id ?? null, 4),
  ];
  const old = { ...at("old", 1, "failed", {}, ["warping"]), printedAt: Date.UTC(2025, 11, 1) };
  const result = computeInsights(
    [...all, old],
    new Map([
      ["b3", { title: "Tugboat", coverPhotoId: null }],
      ["b1", { title: "Cube", coverPhotoId: "cover" }],
    ]),
    photos,
    2026,
  );

  it("credits a fix to the year of the failure, also when it worked only after New Year", () => {
    const failed = { ...at("nye", 1, "failed", { brim: false }, ["warping"]), printedAt: Date.UTC(2026, 11, 31, 12) };
    const worked = { ...at("nye", 2, "success", { brim: true }), printedAt: Date.UTC(2027, 0, 2, 12) };
    const year = (of: number) => computeInsights([failed, worked], new Map(), [], of).failures;
    expect(year(2026)).toMatchObject([{ slug: "warping", count: 1, fixes: [{ phrase: "a brim", count: 1 }] }]);
    expect(year(2027)).toEqual([]);
  });

  it("counts a year's outcomes and months, leaving out prints still printing", () => {
    expect(result.prints).toBe(7);
    expect(result.outcomes).toEqual({ success: 3, partial: 1, failed: 3 });
    expect(result.months[2]).toMatchObject({ month: 2, success: 3, partial: 1, failed: 2 });
    expect(result.months[3]).toMatchObject({ failed: 1 });
  });

  it("says what came right before a print that worked, for each failure tag", () => {
    const warping = result.failures.find((f) => f.slug === "warping");
    expect(warping?.count).toBe(3);
    expect(warping?.fixes).toContainEqual({ phrase: "a warmer bed", count: 2 });
    expect(warping?.fixes).toContainEqual({ phrase: "a brim", count: 2 });
    expect(result.failures.find((f) => f.slug === "clog")?.fixes).toEqual([]);
  });

  it("lists builds that took three or more attempts", () => {
    expect(result.longestBuilds).toEqual([
      {
        itemId: "b3",
        title: "Tugboat",
        attempts: 4,
        photo: { id: "b3-worked-new", color: "#aaaaaa" },
        outcomes: ["partial", "success", "failed", null],
        offBed: [false, false, false, false],
      },
    ]);
  });

  it("tells a print that came off the bed from one still printing", () => {
    const off = { ...at("ob", 5, null), endedAt: Date.UTC(2026, 2, 5, 14) };
    const built = computeInsights(
      [at("ob", 1, "failed"), at("ob", 3, "partial"), off, at("ob", 6, null)],
      new Map([["ob", { title: "Lid", coverPhotoId: null }]]),
      [],
      2026,
    );
    expect(built.longestBuilds[0]?.outcomes).toEqual(["failed", "partial", null, null]);
    expect(built.longestBuilds[0]?.offBed).toEqual([false, false, true, false]);
  });

  it("pictures a build as its card does, by its prints of every year", () => {
    const before = { ...at("two", 1, "success"), printedAt: Date.UTC(2025, 11, 30) };
    const reprint = at("two", 2, "success");
    const spanning = computeInsights(
      [before, reprint],
      new Map([["two", { title: "Hook", coverPhotoId: null }]]),
      [
        photo("own", "two", null, 1),
        photo("taken-last-year", "two", before.id, 2),
        { ...photo("frame", "two", reprint.id, 3), fromPrinter: true },
      ],
      2026,
    );
    expect(spanning.made.map((build) => build.photo.id)).toEqual(["taken-last-year"]);
  });

  it("makes a mosaic of builds that worked: the cover, else the picture of the attempt that worked", () => {
    expect(result.made.map((build) => [build.itemId, build.photo.id])).toEqual([
      ["b3", "b3-worked-new"],
      ["b1", "cover"],
    ]);
    expect(result.madeTotal).toBe(2);
  });

  it("builds the sentence", () => {
    expect(
      fixSentence([
        { phrase: "a brim", count: 3 },
        { phrase: "a warmer bed", count: 2 },
      ]),
    ).toBe("fixed 3 times by a brim and twice by a warmer bed");
    expect(fixSentence([])).toBeNull();
  });
});
