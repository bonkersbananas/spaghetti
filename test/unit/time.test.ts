import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clockTime, daysAgo, rowTime } from "../../src/shared/time.ts";

const DAY = 24 * 60 * 60_000;
const now = Date.UTC(2026, 10, 10, 12);

describe("daysAgo", () => {
  it("says today within a day, then counts whole days", () => {
    expect(daysAgo(now, now)).toBe("today");
    expect(daysAgo(now - 23 * 60 * 60_000, now)).toBe("today");
    expect(daysAgo(now - DAY, now)).toBe("1\u00A0d ago");
    expect(daysAgo(now - 12.9 * DAY, now)).toBe("12\u00A0d ago");
  });

  it("never reads negative if the clocks disagree", () => {
    expect(daysAgo(now + DAY, now)).toBe("today");
  });
});

describe("rowTime", () => {
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "Europe/Stockholm";
  });
  afterAll(() => {
    process.env.TZ = zone;
  });
  const at = (time: string) => Date.parse(time);
  const date = (time: number, year?: "numeric") =>
    new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year }).format(time);

  it("says the time today, yesterday with its time, and the day before that", () => {
    const now = at("2026-12-28T09:30:00+01:00");
    const [today, yesterday, before] = ["28T00:05", "27T00:05", "26T23:55"].map((t) => at(`2026-12-${t}:00+01:00`));
    expect(rowTime(today as number, now)).toBe(clockTime(today as number));
    expect(rowTime(yesterday as number, now)).toBe(`Yesterday, ${clockTime(yesterday as number)}`);
    expect(rowTime(before as number, now)).toBe(date(before as number));
  });

  it("goes by the calendar across New Year", () => {
    const newYearsEve = at("2026-12-31T20:00:00+01:00");
    const newYearsDay = at("2027-01-01T10:00:00+01:00");
    expect(rowTime(newYearsEve, at("2027-01-01T00:10:00+01:00"))).toBe(`Yesterday, ${clockTime(newYearsEve)}`);
    expect(rowTime(newYearsDay, at("2027-01-02T09:00:00+01:00"))).toBe(`Yesterday, ${clockTime(newYearsDay)}`);
    expect(rowTime(newYearsEve, at("2027-01-02T09:00:00+01:00"))).toBe(date(newYearsEve));
  });

  it("goes by the calendar across a clock change, whose day has 23 or 25 hours", () => {
    // Summer time ends on Sunday October 25, 2026: 24.5 hours before Monday 00:15 is still Sunday.
    const long = at("2026-10-25T00:45:00+02:00");
    expect(rowTime(long, at("2026-10-26T00:15:00+01:00"))).toBe(`Yesterday, ${clockTime(long)}`);
    // It begins on Sunday March 28, 2027: 23.5 hours before Monday 00:15 is already Saturday.
    const short = at("2027-03-27T23:45:00+01:00");
    expect(rowTime(short, at("2027-03-29T00:15:00+02:00"))).toBe(date(short));
  });

  it("says the year once the day could be taken for this year's", () => {
    const old = at("2026-09-24T12:00:00+02:00");
    expect(rowTime(old, at("2027-01-02T12:00:00+01:00"))).toBe(date(old, "numeric"));
    expect(rowTime(old, at("2027-01-02T12:00:00+01:00"))).toMatch(/2026/);
  });
});
