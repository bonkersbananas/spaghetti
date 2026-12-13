import { describe, expect, it } from "vitest";
import { groupIdeas, ideaDay } from "../../src/shared/idea-groups.ts";

const HOUR = 3_600_000;
// Thursday 3 Dec 2026, 10:00 in Stockholm (09:00 UTC): this week began Monday 30 Nov, last week Monday 23 Nov.
const NOW = Date.parse("2026-12-03T09:00:00Z");
const idea = (name: string, at: number) => ({ name, createdAt: at });
const names = (list: Array<{ name: string }>) => list.map((i) => i.name);
const shape = <T extends { name: string }>(g: { cards: T[]; groups: Array<{ label: string; tiles: T[] }> }) => ({
  cards: names(g.cards),
  groups: g.groups.map((group) => [group.label, names(group.tiles)]),
});

describe("grouping the inbox by when ideas came in", () => {
  it("cuts this week's cards by Stockholm day, in the app's day words", () => {
    const grouped = groupIdeas(
      [
        idea("this morning", NOW - HOUR),
        idea("just after midnight", Date.parse("2026-12-02T23:10:00Z")),
        idea("late wednesday", Date.parse("2026-12-02T22:50:00Z")),
        idea("wednesday", Date.parse("2026-12-02T09:00:00Z")),
        idea("monday", Date.parse("2026-11-30T08:00:00Z")),
        idea("last wednesday", Date.parse("2026-11-25T12:00:00Z")),
      ],
      NOW,
    );
    expect(grouped.days.map((day) => [day.key, day.label, names(day.cards)])).toEqual([
      ["2026-12-03", "Today", ["this morning", "just after midnight"]],
      ["2026-12-02", "Yesterday", ["late wednesday", "wednesday"]],
      ["2026-11-30", "Monday", ["monday"]],
    ]);
    expect(names(grouped.cards)).toEqual(grouped.days.flatMap((day) => names(day.cards)));
  });

  it("makes cards of the newest, then this week, last week and each earlier month, newest first", () => {
    const grouped = groupIdeas(
      [
        idea("today", NOW - HOUR),
        idea("monday", Date.parse("2026-11-30T08:00:00Z")),
        idea("last wednesday", Date.parse("2026-11-25T12:00:00Z")),
        idea("nov 12", Date.parse("2026-11-12T12:00:00Z")),
        idea("oct 20", Date.parse("2026-10-20T12:00:00Z")),
        idea("last year", Date.parse("2025-12-20T12:00:00Z")),
      ],
      NOW,
    );
    expect(shape(grouped)).toEqual({
      cards: ["today", "monday"],
      groups: [
        ["Last week", ["last wednesday"]],
        ["November", ["nov 12"]],
        ["October", ["oct 20"]],
        ["December 2025", ["last year"]],
      ],
    });
  });

  it("weeks start on Stockholm's Monday, not UTC's", () => {
    // Sunday 29 Nov 23:30 UTC is already Monday 00:30 in Stockholm: this week, so a card; 29 Nov 22:30 UTC is Sunday.
    const grouped = groupIdeas(
      [
        idea("just after midnight", Date.parse("2026-11-29T23:30:00Z")),
        idea("sunday", Date.parse("2026-11-29T22:30:00Z")),
      ],
      NOW,
    );
    expect(shape(grouped)).toEqual({ cards: ["just after midnight"], groups: [["Last week", ["sunday"]]] });
  });

  it("makes a card of every idea from this week, however many", () => {
    const list = Array.from({ length: 20 }, (_, n) => idea(`n${n}`, NOW - n * HOUR));
    list.push(idea("monday early", Date.parse("2026-11-29T23:30:00Z")));
    expect(groupIdeas(list, NOW).cards).toHaveLength(21);
    expect(groupIdeas(list, NOW).groups).toEqual([]);
  });

  it("on a Monday the weekend's ideas stay cards: cards reach back to the earlier of this Monday and two days ago", () => {
    // Monday 30 Nov, 10:00 in Stockholm: two days back is Saturday 28 Nov 00:00; Friday evening is last week's tile.
    const monday = Date.parse("2026-11-30T09:00:00Z");
    const grouped = groupIdeas(
      [
        idea("monday", monday - HOUR),
        idea("sunday", Date.parse("2026-11-29T12:00:00Z")),
        idea("saturday", Date.parse("2026-11-28T08:00:00Z")),
        idea("friday", Date.parse("2026-11-27T12:00:00Z")),
      ],
      monday,
    );
    expect(shape(grouped)).toEqual({ cards: ["monday", "sunday", "saturday"], groups: [["Last week", ["friday"]]] });
  });

  it("on a Sunday the whole week back to Monday is cards, and last week's Sunday is a tile", () => {
    const sunday = Date.parse("2026-12-06T12:00:00Z");
    const grouped = groupIdeas(
      [idea("tuesday", Date.parse("2026-12-01T12:00:00Z")), idea("last sunday", Date.parse("2026-11-29T12:00:00Z"))],
      sunday,
    );
    expect(shape(grouped)).toEqual({ cards: ["tuesday"], groups: [["Last week", ["last sunday"]]] });
  });

  it("counts the three days on Stockholm's calendar, not UTC's", () => {
    // Monday 30 Nov, 00:30 in Stockholm (Sunday 23:30 UTC). Today and the two days before: from Saturday 28 Nov 00:00
    // Stockholm (Friday 23:00 UTC). In UTC's days it would be Friday 27 Nov, and the Friday-evening idea a card.
    const now = Date.parse("2026-11-29T23:30:00Z");
    const grouped = groupIdeas(
      [
        idea("saturday just after midnight", Date.parse("2026-11-27T23:30:00Z")),
        idea("friday evening", Date.parse("2026-11-27T22:30:00Z")),
      ],
      now,
    );
    expect(names(grouped.cards)).toEqual(["saturday just after midnight"]);
    expect(grouped.groups.flatMap((g) => names(g.tiles))).toEqual(["friday evening"]);
  });

  it("counts the three days as calendar days across the clocks changing", () => {
    // Monday 26 Oct 2026, 10:00 in Stockholm. The clocks went back on Sunday 25 Oct (a 25-hour day), so two days back
    // by the calendar is Saturday 24 Oct 00:00 (Friday 22:00 UTC), an hour earlier than 48 hours before today's start.
    const now = Date.parse("2026-10-26T09:00:00Z");
    const grouped = groupIdeas([idea("saturday 00:30", Date.parse("2026-10-23T22:30:00Z"))], now);
    expect(names(grouped.cards)).toEqual(["saturday 00:30"]);
  });

  it("an empty inbox has no groups", () => {
    expect(groupIdeas([], NOW)).toEqual({ cards: [], days: [], groups: [] });
  });

  it("names the day it was cut on, which changes at Stockholm midnight", () => {
    expect(ideaDay(Date.parse("2026-11-29T22:59:00Z"))).toBe("2026-11-29");
    expect(ideaDay(Date.parse("2026-11-29T23:01:00Z"))).toBe("2026-11-30");
  });
});
