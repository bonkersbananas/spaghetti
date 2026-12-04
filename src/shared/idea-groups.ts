/**
 * The Ideas inbox in time: "This week", "Last week", then a group for each earlier month, newest first, all by the
 * workspace's (Stockholm) calendar and not the browser's, as the Journal's months are (decision 0092).
 *
 * Full cards are for what just came in: an idea from today or the two days before (a Stockholm day each), as many as
 * `cards` allow across the whole list. Every other idea is a tile in its group. The list must already be newest first.
 */
import { addWeeks, mondayOf, startOfZonedDay, zonedParts } from "./week.ts";

const DAY = 86_400_000;

export interface IdeaGroup<T> {
  /** Stable across renders and filters: "this-week", "last-week", "m-2026-10". */
  key: string;
  /** "This week", "Last week", "October" (with the year when it isn't this year's). */
  label: string;
  /** Everything in the group, newest first. */
  items: T[];
  /** The ones that are full cards: the newest, within the last three days, up to the cap. */
  cards: T[];
  /** The rest, as small tiles. */
  tiles: T[];
}

/** How far back a full card goes: today and the two days before (Stockholm days). */
export const CARD_DAYS = 3;

export function groupIdeas<T extends { createdAt: number }>(
  items: T[],
  now: number,
  { cards: cap }: { cards: number },
): Array<IdeaGroup<T>> {
  const thisMonday = mondayOf(now);
  const lastMonday = addWeeks(thisMonday, -1);
  const today = zonedParts(now);
  const todayStart = startOfZonedDay(
    `${today.year}-${String(today.month).padStart(2, "0")}-${String(today.day).padStart(2, "0")}`,
  );
  // An hour out on the two days a year the clocks change: it is the edge of "the last three days", not a boundary.
  const cardsFrom = todayStart - (CARD_DAYS - 1) * DAY;
  const groups: Array<IdeaGroup<T>> = [];
  let spent = 0;
  for (const item of items) {
    const monday = mondayOf(item.createdAt);
    let key: string;
    let label: string;
    if (monday >= thisMonday) [key, label] = ["this-week", "This week"];
    else if (monday === lastMonday) [key, label] = ["last-week", "Last week"];
    else {
      const p = zonedParts(item.createdAt);
      key = `m-${p.year}-${p.month}`;
      label = new Date(Date.UTC(p.year, p.month - 1, 15)).toLocaleString("en-US", {
        timeZone: "UTC",
        month: "long",
        ...(p.year === today.year ? {} : { year: "numeric" }),
      });
    }
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, label, items: [], cards: [], tiles: [] };
      groups.push(group);
    }
    group.items.push(item);
    if (item.createdAt >= cardsFrom && spent < cap) {
      group.cards.push(item);
      spent++;
    } else group.tiles.push(item);
  }
  return groups;
}
