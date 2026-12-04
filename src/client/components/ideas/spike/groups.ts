/** Spike helpers for the Ideas options (draft PR, not for merge). */

import { itemName } from "@/lib/item-name";
import type { ItemView } from "@/lib/items";

const DAY = 86_400_000;

export interface WhenGroup {
  key: string;
  label: string;
  items: ItemView[];
  /** This week: full cards; older groups are small tiles. */
  recent: boolean;
}

/** "This week", "Last week", then a month each, newest first (the list must already be newest first). */
export function groupByWhen(items: ItemView[], now = Date.now()): WhenGroup[] {
  const groups: WhenGroup[] = [];
  for (const item of items) {
    const age = now - item.createdAt;
    const created = new Date(item.createdAt);
    const sameYear = created.getFullYear() === new Date(now).getFullYear();
    const [key, label, recent] =
      age < 7 * DAY
        ? ["this-week", "This week", true]
        : age < 14 * DAY
          ? ["last-week", "Last week", false]
          : [
              `m-${created.getFullYear()}-${created.getMonth()}`,
              created.toLocaleString("en-US", { month: "long", ...(sameYear ? {} : { year: "numeric" }) }),
              false,
            ];
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(item);
    else groups.push({ key: key as string, label: label as string, items: [item], recent: recent as boolean });
  }
  return groups;
}

const STOP = new Set(
  "the a an and or for of with in on to from by at is it its that this these those your our my into over under no not without one two three four five set mini small big large tiny pocket compact layered twist wall desk spiral flat".split(
    " ",
  ),
);

const CHRISTMAS =
  /ornament|snowflake|snowman|star|reindeer|wreath|tree|gift|candy|bell|snow|angel|gingerbread|santa|candle|tealight/i;

export interface WordChip {
  word: string;
  label: string;
  match: (item: ItemView) => boolean;
  count: number;
}

const textOf = (item: ItemView) => `${itemName(item).text} ${item.note.replace(/https?:\/\/\S+/g, "")}`.toLowerCase();
const stem = (word: string) =>
  word
    .replace(/(ies)$/, "y")
    .replace(/(es|s)$/, (s) => (s === "es" && /(ch|sh|x|ss)$/.test(word.slice(0, -2)) ? "" : s === "es" ? "e" : ""));

/** A season, then the words that turn up in the most titles (three or more ideas). */
export function wordChips(items: ItemView[], limit = 7): WordChip[] {
  const titles = items.map((item) => ({
    item,
    words: new Set(((item.title ?? "").toLowerCase().match(/[a-z]{3,}/g) ?? []).map(stem)),
  }));
  const counts = new Map<string, number>();
  for (const { words } of titles)
    for (const word of words) if (!STOP.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1);
  const chips: WordChip[] = [];
  const christmas = (item: ItemView) => CHRISTMAS.test(textOf(item));
  const c = items.filter(christmas).length;
  if (c >= 3) chips.push({ word: "christmas", label: "Christmas", match: christmas, count: c });
  const words = [...counts]
    .filter(([, n]) => n >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);
  for (const [word, count] of words)
    chips.push({
      word,
      label: word[0]?.toUpperCase() + word.slice(1),
      count,
      match: (item) => titles.find((t) => t.item.id === item.id)?.words.has(word) ?? false,
    });
  return chips;
}
