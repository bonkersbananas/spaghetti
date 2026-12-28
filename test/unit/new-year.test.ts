import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readYear } from "../../src/client/lib/filters.ts";
import { filterParams } from "../../src/client/lib/journal.ts";
import { computeInsights, type InsightAttempt, localClock } from "../../src/shared/insights.ts";
import { groupJournal, monthLabel } from "../../src/shared/journal.ts";
import { sinceLabel } from "../../src/shared/since.ts";
import { needsYear, relativeTime } from "../../src/shared/time.ts";
import { mondayOf, weekRangeLabel } from "../../src/shared/week.ts";
import { neighbourYears, printsOf, shownYear, yearsWithPrints } from "../../src/shared/years.ts";

// The app runs on phones in Stockholm; the dates below are its clock (UTC+1 in winter).
const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Stockholm";
});
afterAll(() => {
  process.env.TZ = zone;
});

const at = (time: string) => Date.parse(time);
const printed = (...times: Array<[string, string | null]>) => ({
  attempts: times.map(([time, outcome]) => ({ printedAt: at(time), outcome })),
});

describe("the year the Year page shows", () => {
  const newYearsDay = () => new Date().getFullYear();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at("2027-01-01T00:10:00+01:00"));
  });
  afterEach(() => vi.useRealTimers());

  it("counts a print by the device's year, and only one with a verdict", () => {
    const items = [
      printed(["2026-12-31T23:55:00+01:00", "success"]),
      printed(["2027-01-01T00:05:00+01:00", null]),
      printed(["2025-06-01T12:00:00+02:00", "failed"]),
    ];
    expect(yearsWithPrints(items)).toEqual([2025, 2026]);
  });

  it("stays on the year just ended until the new one has a print with a verdict", () => {
    expect(shownYear(undefined, newYearsDay(), [2026])).toBe(2026);
    // The Journal's "See the year" under a January with nothing to add up asks for the new year by name.
    expect(shownYear(2027, newYearsDay(), [2026])).toBe(2026);
    expect(shownYear(undefined, newYearsDay(), [2026, 2027])).toBe(2027);
    expect(shownYear(2026, newYearsDay(), [2026, 2027])).toBe(2026);
  });

  it("shows this year when no year has anything, and an empty one asked for by name", () => {
    expect(shownYear(undefined, newYearsDay(), [])).toBe(2027);
    expect(shownYear(2025, newYearsDay(), [2026])).toBe(2025);
  });

  it("steps only to years with something in them", () => {
    expect(neighbourYears(2026, [2026])).toEqual({ previous: undefined, next: undefined });
    expect(neighbourYears(2026, [2026, 2027])).toEqual({ previous: undefined, next: 2027 });
    expect(neighbourYears(2029, [2026, 2027, 2029])).toEqual({ previous: 2027, next: undefined });
  });
});

describe("a print ten minutes into the new year", () => {
  const print = at("2027-01-01T00:10:00+01:00");

  it("is in 2027 on the Year page and in the Journal, and in the week that began in 2026", () => {
    const attempt: InsightAttempt = {
      id: "a",
      itemId: "i",
      outcome: "success",
      printedAt: print,
      createdAt: print,
      failureTags: [],
      settings: {},
    };
    const clock = localClock("Europe/Stockholm");
    expect(computeInsights([attempt], new Map(), [], 2027, clock).prints).toBe(1);
    expect(computeInsights([attempt], new Map(), [], 2026, clock).prints).toBe(0);
    expect(groupJournal([{ at: print }], print)[0]?.key).toBe("2027-01");
    expect(mondayOf(print)).toBe("2026-12-28");
    expect(weekRangeLabel("2026-12-28")).toMatch(/2026.*2027/);
  });
});

describe("a date from last year", () => {
  const now = at("2027-01-01T12:00:00+01:00");

  it("goes without its year through the winter, and says it once it could be taken for this year's", () => {
    expect(needsYear(at("2026-12-20T12:00:00+01:00"), now)).toBe(false);
    expect(relativeTime(at("2026-12-20T12:00:00+01:00"), now)).not.toMatch(/2026/);
    expect(relativeTime(at("2026-09-20T12:00:00+02:00"), now)).toMatch(/2026/);
    expect(sinceLabel(at("2026-12-20T12:00:00+01:00"), now)).not.toMatch(/2026/);
    expect(sinceLabel(at("2026-09-20T12:00:00+02:00"), now)).toMatch(/2026/);
    // A year on, the same November day could be taken for this November's.
    expect(needsYear(at("2026-11-21T12:00:00+01:00"), at("2027-11-22T12:00:00+01:00"))).toBe(true);
  });

  it("heads its month with the year", () => {
    expect(monthLabel(at("2026-12-01T00:00:00+01:00"), now)).toMatch(/2026/);
  });
});

describe("the Journal's year", () => {
  it("runs from one New Year's midnight to the next on the device's clock", () => {
    const params = filterParams({ outcome: "failed", year: 2026 }, undefined);
    expect(params.get("outcome")).toBe("failed");
    const from = Number(params.get("from"));
    const to = Number(params.get("to"));
    expect(from).toBe(at("2026-01-01T00:00:00+01:00"));
    expect(to).toBe(at("2027-01-01T00:00:00+01:00") - 1);
    // New Year's Eve at 23:30 is the old year's; 00:01 the new one's. The Year page's own clock says the same.
    const clock = localClock("Europe/Stockholm");
    for (const [time, year] of [
      ["2025-12-31T23:59:00+01:00", 2025],
      ["2026-01-01T00:01:00+01:00", 2026],
      ["2026-12-31T23:30:00+01:00", 2026],
      ["2026-12-31T23:59:59+01:00", 2026],
      ["2027-01-01T00:01:00+01:00", 2027],
    ] as const) {
      expect(at(time) >= from && at(time) <= to, time).toBe(year === 2026);
      expect(clock(at(time)).year, time).toBe(year);
    }
  });

  it("is read from the URL, and is no filter when it makes no sense", () => {
    expect(readYear({ year: 2026 })).toEqual({ year: 2026 });
    expect(readYear({ year: "2026" })).toEqual({ year: 2026 });
    for (const year of [undefined, "soon", 12, 2026.5]) expect(readYear({ year })).toEqual({});
    expect(filterParams({ outcome: "failed" }, undefined).toString()).toBe("outcome=failed");
  });
});

describe("the prints of a year, first to last", () => {
  const print = (id: string, time: string, outcome: string | null, created = time) => ({
    id,
    outcome,
    printedAt: at(time),
    createdAt: at(created),
  });
  const items = [
    {
      name: "hook",
      attempts: [
        print("eve", "2026-12-31T23:59:00+01:00", "failed"),
        print("day", "2027-01-01T00:01:00+01:00", "success"),
      ],
    },
    {
      name: "cube",
      attempts: [
        print("old", "2025-12-31T23:59:00+01:00", "success"),
        print("asking", "2026-01-01T00:01:00+01:00", null),
        print("second", "2026-01-01T00:30:00+01:00", "success", "2026-01-03T12:00:00+01:00"),
        print("first", "2026-01-01T00:30:00+01:00", "failed", "2026-01-02T12:00:00+01:00"),
      ],
    },
  ];

  it("are the ones with a verdict from one New Year's midnight to the next, a failure like any other", () => {
    expect(printsOf(items, 2026).map(({ item, attempt }) => `${item.name} ${attempt.id}`)).toEqual([
      "cube first",
      "cube second",
      "hook eve",
    ]);
    expect(printsOf(items, 2027).map(({ attempt }) => attempt.id)).toEqual(["day"]);
    expect(printsOf(items, 2024)).toEqual([]);
  });
});
