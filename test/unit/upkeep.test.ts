import { describe, expect, it } from "vitest";
import {
  attemptMinutes,
  comingWords,
  dueLine,
  fitDueLine,
  type HoursAttempt,
  overdueWords,
  printHours,
  sinceDone,
  sinceWords,
  upkeepStatus,
} from "../../src/shared/upkeep.ts";
import { DEFAULT_UPKEEP } from "../../src/shared/upkeep-defaults.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.UTC(2026, 10, 10, 12);

const attempt = (over: Partial<HoursAttempt> & { settings?: HoursAttempt["settings"] } = {}): HoursAttempt => ({
  printedAt: now - 10 * DAY,
  endedAt: null,
  outcome: "success",
  settings: {},
  ...over,
});

describe("print hours", () => {
  it("takes the actual minutes first, then the bridge's, then the estimate", () => {
    expect(attemptMinutes(attempt({ settings: { actualMinutes: 90, estimatedMinutes: 120 } }), now)).toBe(90);
    const started = now - 3 * HOUR;
    expect(
      attemptMinutes(
        attempt({ printedAt: started, endedAt: started + 2.5 * HOUR, settings: { estimatedMinutes: 120 } }),
        now,
      ),
    ).toBe(150);
    expect(attemptMinutes(attempt({ settings: { estimatedMinutes: 120 } }), now)).toBe(120);
  });

  it("counts a failed print only as far as it got", () => {
    expect(
      attemptMinutes(attempt({ outcome: "failed", settings: { estimatedMinutes: 200, failedAtPercent: 25 } }), now),
    ).toBe(50);
  });

  it("counts a print still going by how long it has run, never past its estimate", () => {
    const running = attempt({ outcome: null, printedAt: now - 30 * 60_000, settings: { estimatedMinutes: 120 } });
    expect(attemptMinutes(running, now)).toBe(30);
    expect(attemptMinutes({ ...running, printedAt: now - 5 * HOUR }, now)).toBe(120);
    expect(attemptMinutes({ ...running, settings: {} }, now)).toBe(0);
  });

  it("counts nothing for an attempt that says nothing", () => {
    expect(attemptMinutes(attempt(), now)).toBe(0);
  });

  it("adds them up in hours, optionally only what started before a moment", () => {
    const list = [
      attempt({ printedAt: now - 5 * DAY, settings: { actualMinutes: 120 } }),
      attempt({ printedAt: now - 2 * DAY, settings: { estimatedMinutes: 60 } }),
    ];
    expect(printHours(list, now)).toBe(3);
    expect(printHours(list, now, now - 3 * DAY)).toBe(2);
    expect(printHours([], now)).toBe(0);
  });
});

describe("what is due", () => {
  const both = { intervalHours: 20, intervalDays: 14 };
  it("goes by whichever limit comes first", () => {
    expect(upkeepStatus(both, 10, 3)).toMatchObject({ due: false, by: "hours", fraction: 0.5 });
    expect(upkeepStatus(both, 5, 21)).toMatchObject({ due: true, by: "days", fraction: 1.5 });
    expect(upkeepStatus(both, 20, 0)).toMatchObject({ due: true, by: "hours" });
  });

  it("works with only hours or only days, and with neither", () => {
    expect(upkeepStatus({ intervalHours: 10, intervalDays: null }, 5, 400).fraction).toBe(0.5);
    expect(upkeepStatus({ intervalHours: null, intervalDays: 10 }, 400, 5).fraction).toBe(0.5);
    expect(upkeepStatus({ intervalHours: null, intervalDays: null }, 400, 400)).toEqual({
      fraction: 0,
      due: false,
      by: null,
    });
  });

  it("counts from the last Done, or from when the task was added when it never was", () => {
    const list = [
      attempt({ printedAt: now - 20 * DAY, settings: { actualMinutes: 600 } }),
      attempt({ printedAt: now - DAY, settings: { actualMinutes: 300 } }),
    ];
    const added = now - 5 * DAY;
    const never = sinceDone({ ...both, lastHours: null, lastAt: null, createdAt: added }, list, now);
    expect(never.sinceHours).toBe(5);
    expect(never.sinceDays).toBe(5);
    const done = sinceDone({ ...both, lastHours: 12, lastAt: now - 2 * DAY, createdAt: added }, list, now);
    expect(done.sinceHours).toBe(3);
    expect(done.sinceDays).toBe(2);
  });

  it("says it in words, and as one quiet line for Today", () => {
    const status = upkeepStatus({ intervalHours: 20, intervalDays: null }, 42.6, 3);
    expect(sinceWords(status, 42.6, 3)).toBe("42 print hours since");
    expect(sinceWords(upkeepStatus({ intervalHours: null, intervalDays: 14 }, 1, 63), 1, 63)).toBe("63 days since");
    const plate = {
      name: "Clean the build plate",
      by: "hours" as const,
      intervalHours: 20,
      intervalDays: null,
      fraction: 2.1,
      sinceHours: 42.6,
      sinceDays: 3,
    };
    expect(dueLine([plate])).toEqual({
      text: "Clean the build plate: 22 print hours overdue",
      name: "Clean the build plate",
      words: "22 print hours overdue",
      shortWords: "22\u00A0h overdue",
      more: null,
    });
    expect(dueLine([plate, { ...plate, name: "Check the belts", fraction: 1.1 }])).toEqual({
      text: "Clean the build plate: 22 print hours overdue",
      name: "Clean the build plate",
      words: "22 print hours overdue",
      shortWords: "22\u00A0h overdue",
      more: "1 more due",
    });
    expect(dueLine([])).toBeNull();
  });

  it("fits a due line to a short row: the count goes, then the words shorten, then the name is cut at a word", () => {
    const line = {
      name: "Clean the nozzle and wiper",
      words: "25 print hours overdue",
      shortWords: "25\u00A0h overdue",
      more: "2 more due",
    };
    const within = (chars: number) => (text: string) => text.length <= chars;
    expect(fitDueLine(line, within(80))).toMatchObject({ more: "2 more due" });
    expect(fitDueLine(line, within(52))).toEqual({ name: line.name, words: line.words, more: null });
    expect(fitDueLine(line, within(42))).toEqual({ name: line.name, words: "25\u00A0h overdue", more: null });
    expect(fitDueLine(line, within(35))).toEqual({
      name: "Clean the nozzle and…",
      words: "25\u00A0h overdue",
      more: null,
    });
    expect(fitDueLine(line, within(5)).name).toBe("Clean the nozzle and wiper");
  });
});

describe("how far off a task is, short", () => {
  const hours = { by: "hours" as const, intervalHours: 50, intervalDays: 30 };
  const days = { by: "days" as const, intervalHours: null, intervalDays: 14 };
  it("says how late a due task is", () => {
    expect(overdueWords({ ...hours, sinceHours: 160, sinceDays: 10 })).toBe("110 print hours overdue");
    expect(overdueWords({ ...days, sinceHours: 0, sinceDays: 24.5 })).toBe("10 days overdue");
    expect(overdueWords({ ...days, sinceHours: 0, sinceDays: 15.2 })).toBe("1 day overdue");
    expect(overdueWords({ ...days, sinceHours: 0, sinceDays: 400 })).toBe("13 months overdue");
    expect(overdueWords({ ...hours, sinceHours: 50.2, sinceDays: 1 })).toBe("due now");
  });
  it("says how long a task that is not due has left", () => {
    expect(comingWords({ ...hours, sinceHours: 10, sinceDays: 2 })).toBe("in 40 print hours");
    expect(comingWords({ ...days, sinceHours: 0, sinceDays: 11.5 })).toBe("in 3 days");
    expect(comingWords({ ...days, intervalDays: 90, sinceHours: 0, sinceDays: 69 })).toBe("in 3 weeks");
    expect(comingWords({ ...days, intervalDays: 180, sinceHours: 0, sinceDays: 10 })).toBe("in 6 months");
  });
});

describe("the starting list", () => {
  it("has the seven X2D tasks, each with an interval", () => {
    expect(DEFAULT_UPKEEP.map((task) => task.name)).toEqual([
      "Clean the build plate",
      "Clean the nozzle and wiper",
      "Empty the purge chute",
      "Replace the AMS desiccant",
      "Lubricate the rods",
      "Check the belts",
      "Replace the air filter",
    ]);
    for (const task of DEFAULT_UPKEEP) expect(task.intervalHours || task.intervalDays).toBeTruthy();
    expect(new Set(DEFAULT_UPKEEP.map((task) => task.id)).size).toBe(DEFAULT_UPKEEP.length);
  });
});
