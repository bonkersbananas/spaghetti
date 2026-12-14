/**
 * The Ideas inbox in time (decisions 0092 and 0099): this week's ideas as full cards, the rest as tiles in groups:
 * "Last week", then a group for each earlier month, newest first, all by the workspace's (Stockholm) calendar and not
 * the browser's, as the Journal's months are.
 *
 * Full cards are for what just came in, with no cap: every idea from this week (Monday first) and from today and the
 * two days before, whichever reaches further back (on a Monday the weekend stays cards). They come first and have no
 * heading; every other idea is a tile in its group. The list must already be newest first.
 */
import { addWeeks, mondayOf, startOfZonedDay, zonedParts } from "./week.ts";

export interface IdeaGroup<T> {
  /** Stable across renders and filters: "last-week", "m-2026-10". */
  key: string;
  /** "Last week", "October" (with the year when it isn't this year's). */
  label: string;
  /** The tiles of the group, newest first. */
  tiles: T[];
}

/** One Stockholm day of this week's cards: "Today", "Yesterday", "Saturday". */
export interface IdeaDay<T> {
  /** The calendar day, "2026-12-12": stable across renders and filters. */
  key: string;
  label: string;
  cards: T[];
}

export interface IdeaGroups<T> {
  /** The newest ideas, as full cards: no heading. */
  cards: T[];
  /** The same cards by the day they came in, newest first: the page says the day once they span two or more. */
  days: Array<IdeaDay<T>>;
  /** Everything else, by when it came in; a group with no tiles isn't there. */
  groups: Array<IdeaGroup<T>>;
}

/** A full card goes back at least this many days: today and the two days before (and to this week's Monday if that is further). */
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

export function groupIdeas<T extends { createdAt: number }>(items: T[], now: number): IdeaGroups<T> {
  const thisMonday = mondayOf(now);
  const lastMonday = addWeeks(thisMonday, -1);
  const year = zonedParts(now).year;
  const cardsFrom = Math.min(startOfDaysAgo(now, CARD_DAYS - 1), startOfZonedDay(thisMonday));
  const cards: T[] = [];
  const days: Array<IdeaDay<T>> = [];
  const groups: Array<IdeaGroup<T>> = [];
  const today = ideaDay(now);
  const yesterday = ideaDay(startOfDaysAgo(now, 1));
  for (const item of items) {
    if (item.createdAt >= cardsFrom) {
      cards.push(item);
      const key = ideaDay(item.createdAt);
      let day = days[days.length - 1];
      if (!day || day.key !== key) {
        day = { key, label: dayWord(key, today, yesterday), cards: [] };
        days.push(day);
      }
      day.cards.push(item);
      continue;
    }
    const monday = mondayOf(item.createdAt);
    let key: string;
    let label: string;
    if (monday === lastMonday) [key, label] = ["last-week", "Last week"];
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
  return { cards, days, groups };
}

/**
 * The app's day words for a day of this week's cards: "Today", "Yesterday", else the weekday ("Saturday"); cards go
 * back at most a week, so a weekday is never ambiguous.
 */
function dayWord(day: string, today: string, yesterday: string): string {
  if (day === today) return "Today";
  if (day === yesterday) return "Yesterday";
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleString("en-US", { timeZone: "UTC", weekday: "long" });
}
