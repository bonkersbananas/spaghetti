/**
 * The Ideas inbox in time (decision 0092): the newest ideas as full cards, the rest as tiles in groups: "This week",
 * "Last week", then a group for each earlier month, newest first, all by the workspace's (Stockholm) calendar and not
 * the browser's, as the Journal's months are.
 *
 * Full cards are for what just came in: an idea from today or the two days before (a Stockholm calendar day each), as
 * many as `cards` allow. They come first and have no heading; every other idea is a tile in its group, and the group
 * that would have been "This week" says "Earlier this week" when cards sit above it. The list must already be newest
 * first.
 */
import { addWeeks, mondayOf, startOfZonedDay, zonedParts } from "./week.ts";

export interface IdeaGroup<T> {
  /** Stable across renders and filters: "this-week", "last-week", "m-2026-10". */
  key: string;
  /** "Earlier this week", "This week", "Last week", "October" (with the year when it isn't this year's). */
  label: string;
  /** The tiles of the group, newest first. */
  tiles: T[];
}

export interface IdeaGroups<T> {
  /** The newest ideas, as full cards: no heading. */
  cards: T[];
  /** Everything else, by when it came in; a group with no tiles isn't there. */
  groups: Array<IdeaGroup<T>>;
}

/** How far back a full card goes: today and the two days before. */
export const CARD_DAYS = 3;

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The start of the Stockholm day `days` before the one `now` falls in. Counted on the calendar, not in hours: on the two
 * days a year the clocks change a day is 23 or 25 hours long.
 */
function startOfDaysAgo(now: number, days: number): number {
  const p = zonedParts(now);
  return startOfZonedDay(new Date(Date.UTC(p.year, p.month - 1, p.day - days)).toISOString().slice(0, 10));
}

/** The calendar day `now` falls in, for keeping what is worked out from it: it changes at Stockholm midnight, and only then. */
export function ideaDay(now: number): string {
  const p = zonedParts(now);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function groupIdeas<T extends { createdAt: number }>(
  items: T[],
  now: number,
  { cards: cap }: { cards: number },
): IdeaGroups<T> {
  const thisMonday = mondayOf(now);
  const lastMonday = addWeeks(thisMonday, -1);
  const year = zonedParts(now).year;
  const cardsFrom = startOfDaysAgo(now, CARD_DAYS - 1);
  const cards: T[] = [];
  const groups: Array<IdeaGroup<T>> = [];
  for (const item of items) {
    if (item.createdAt >= cardsFrom && cards.length < cap) {
      cards.push(item);
      continue;
    }
    const monday = mondayOf(item.createdAt);
    let key: string;
    let label: string;
    if (monday >= thisMonday) [key, label] = ["this-week", cards.length ? "Earlier this week" : "This week"];
    else if (monday === lastMonday) [key, label] = ["last-week", "Last week"];
    else {
      const p = zonedParts(item.createdAt);
      key = `m-${p.year}-${p.month}`;
      label = new Date(Date.UTC(p.year, p.month - 1, 15)).toLocaleString("en-US", {
        timeZone: "UTC",
        month: "long",
        ...(p.year === year ? {} : { year: "numeric" }),
      });
    }
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, label, tiles: [] };
      groups.push(group);
    }
    group.tiles.push(item);
  }
  return { cards, groups };
}
