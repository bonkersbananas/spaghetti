/**
 * Tags on ideas (decision 0100): short words people give an idea, such as "40C3", "Gifts" or "Kitchen", to narrow the
 * inbox by. Optional: an idea has none unless someone adds one. They are matched without regard to case and shown as
 * first typed: the first idea that used "40C3" decides how "40c3" reads everywhere after. A tag exists while an idea
 * uses it; nothing else stores it. An idea keeps its tags when it becomes a build.
 *
 * Pure and small: the Ideas screen's first load reads it.
 */

/** The longest tag, in characters: a word or two, never a sentence. */
export const MAX_TAG_LENGTH = 32;
/** The most tags an idea carries. */
export const MAX_TAGS = 12;

/**
 * A tag as people should see it: trimmed, inner spaces folded to one, a leading "#" dropped (people type hashtags),
 * cut at `MAX_TAG_LENGTH`. Empty when nothing is left, or only dots.
 */
export function cleanTag(typed: string): string {
  const folded = typed
    .replace(/[\s ]+/g, " ")
    .trim()
    .replace(/^#+\s*/, "")
    .replace(/[,;]+/g, " ")
    .replace(/ +/g, " ")
    .trim();
  const tag = [...folded].slice(0, MAX_TAG_LENGTH).join("").trim();
  // Only dots ("." or "..") would be read as a path step in the tag's address: no tag.
  return /^\.+$/.test(tag) ? "" : tag;
}

/** What two spellings of a tag share: "40C3", "40c3" and " #40c3 " are one tag. */
export const tagKey = (tag: string) => cleanTag(tag).toLocaleLowerCase("en");

/** Whether this idea carries the tag (by key). */
export const hasTag = (item: { tags?: readonly string[] }, key: string) =>
  !!item.tags?.some((tag) => tagKey(tag) === key);

export interface TagUse {
  key: string;
  /** As first typed. */
  label: string;
  /** How many of the ideas looked at carry it. */
  count: number;
}

/**
 * The tags these ideas use, most used first (then by name), each with how many carry it. The label is the first one
 * seen: the server gives every idea the tag's first spelling, so they agree.
 */
export function tagUses(items: readonly { tags?: readonly string[] }[]): TagUse[] {
  const uses = new Map<string, TagUse>();
  for (const item of items) {
    const seen = new Set<string>();
    for (const tag of item.tags ?? []) {
      const key = tagKey(tag);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const use = uses.get(key);
      if (use) use.count += 1;
      else uses.set(key, { key, label: cleanTag(tag), count: 1 });
    }
  }
  return [...uses.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "en"));
}

/**
 * What a tag filter on Ideas does: "only" keeps the ideas with the tag, "hide" keeps every idea without it (all but
 * this). One tag at a time.
 */
export interface TagFilter {
  key: string;
  mode: "only" | "hide";
}

/** The ideas a tag filter keeps; no filter keeps them all. */
export function filterByTag<T extends { tags?: readonly string[] }>(
  items: readonly T[],
  filter: TagFilter | null,
): T[] {
  if (!filter) return [...items];
  return items.filter((item) => hasTag(item, filter.key) === (filter.mode === "only"));
}

/**
 * The tag chips of a filter row: every tag the `all` ideas use, each counted among the `shown` ones, so a number says how
 * many ideas picking the chip would leave on the screen (0 when the other filters hide them all). Same order as `all`.
 */
export function tagUsesAmong<T extends { tags?: readonly string[] }>(all: readonly T[], shown: readonly T[]): TagUse[] {
  const counts = new Map(tagUses(shown).map((use) => [use.key, use.count]));
  return tagUses(all).map((use) => ({ ...use, count: counts.get(use.key) ?? 0 }));
}
