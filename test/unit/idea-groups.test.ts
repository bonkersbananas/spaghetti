import { describe, expect, it } from "vitest";
import { groupIdeas } from "../../src/shared/idea-groups.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Thursday 3 Dec 2026, 10:00 in Stockholm (09:00 UTC): this week began Monday 30 Nov, last week Monday 23 Nov.
const NOW = Date.parse("2026-12-03T09:00:00Z");
const idea = (name: string, at: number) => ({ name, createdAt: at });
const names = (list: Array<{ name: string }>) => list.map((i) => i.name);

describe("grouping the inbox by when ideas came in", () => {
  it("makes this week, last week and a group for each earlier month, newest first", () => {
    const groups = groupIdeas(
      [
        idea("today", NOW - HOUR),
        idea("monday", Date.parse("2026-11-30T08:00:00Z")),
        idea("last wednesday", Date.parse("2026-11-25T12:00:00Z")),
        idea("nov 12", Date.parse("2026-11-12T12:00:00Z")),
        idea("oct 20", Date.parse("2026-10-20T12:00:00Z")),
        idea("last year", Date.parse("2025-12-20T12:00:00Z")),
      ],
      NOW,
      { cards: 6 },
    );
    expect(groups.map((g) => [g.label, names(g.items)])).toEqual([
      ["This week", ["today", "monday"]],
      ["Last week", ["last wednesday"]],
      ["November", ["nov 12"]],
      ["October", ["oct 20"]],
      ["December 2025", ["last year"]],
    ]);
  });

  it("weeks start on Stockholm's Monday, not UTC's", () => {
    // Sunday 29 Nov 23:30 UTC is already Monday 00:30 in Stockholm: this week.
    const groups = groupIdeas([idea("just after midnight", Date.parse("2026-11-29T23:30:00Z"))], NOW, { cards: 6 });
    expect(groups[0]?.label).toBe("This week");
  });

  it("keeps full cards for the last three Stockholm days, up to the cap, the rest as tiles", () => {
    const list = [
      idea("a", NOW - HOUR),
      idea("b", NOW - 2 * HOUR),
      idea("c", Date.parse("2026-12-01T10:00:00Z")),
      idea("two days", Date.parse("2026-12-01T00:30:00Z")),
      idea("four days", Date.parse("2026-11-30T20:00:00Z")),
    ];
    const [week] = groupIdeas(list, NOW, { cards: 6 });
    expect(names(week?.cards ?? [])).toEqual(["a", "b", "c", "two days"]);
    expect(names(week?.tiles ?? [])).toEqual(["four days"]);
    const [capped] = groupIdeas(list, NOW, { cards: 2 });
    expect(names(capped?.cards ?? [])).toEqual(["a", "b"]);
    expect(names(capped?.tiles ?? [])).toEqual(["c", "two days", "four days"]);
  });

  it("an empty inbox has no groups", () => {
    expect(groupIdeas([], NOW, { cards: 6 })).toEqual([]);
  });
});
