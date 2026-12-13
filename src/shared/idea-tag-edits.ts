import { cleanTag, MAX_TAGS, type TagUse, tagKey, tagUses } from "./idea-tags.ts";

/* Changing an idea's tags and offering them (decision 0100): kept apart from idea-tags.ts, which every first load reads. */

/** Adds a tag to a list, unless one like it is there or it holds `MAX_TAGS` already: the list as it then is. */
export function withTag(tags: readonly string[] | undefined, tag: string): string[] {
  const list = [...(tags ?? [])];
  const key = tagKey(tag);
  if (!key || list.length >= MAX_TAGS || list.some((existing) => tagKey(existing) === key)) return list;
  return [...list, cleanTag(tag)];
}

/** Takes a tag off a list (by key). */
export const withoutTag = (tags: readonly string[] | undefined, tag: string) =>
  (tags ?? []).filter((existing) => tagKey(existing) !== tagKey(tag));

/**
 * The tags to offer while someone types one: those that start with what is typed first, then those that hold it, most
 * used first; the idea's own tags are left out. With nothing typed, the most used.
 */
export function tagOffers(uses: readonly TagUse[], typed: string, own: readonly string[] = [], most = 8): TagUse[] {
  const mine = new Set(own.map(tagKey));
  const key = tagKey(typed);
  const open = uses.filter((use) => !mine.has(use.key));
  if (!key) return open.slice(0, most);
  const starts = open.filter((use) => use.key.startsWith(key));
  const holds = open.filter((use) => !use.key.startsWith(key) && use.key.includes(key));
  return [...starts, ...holds].slice(0, most);
}

/**
 * The tags in use, the most recently used first: by the newest idea or build that carries each (then most used, then
 * by name). Capture offers the first few of these (at an event the tag of the last capture leads), the rest a tap away.
 */
export function recentTagUses(items: readonly { tags?: readonly string[]; createdAt: number }[]): TagUse[] {
  const latest = new Map<string, number>();
  for (const item of items) {
    for (const tag of item.tags ?? []) {
      const key = tagKey(tag);
      if (key && item.createdAt > (latest.get(key) ?? -Infinity)) latest.set(key, item.createdAt);
    }
  }
  return tagUses(items).sort((a, b) => (latest.get(b.key) ?? 0) - (latest.get(a.key) ?? 0));
}
