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
 * cut at `MAX_TAG_LENGTH`. Empty when nothing is left.
 */
export function cleanTag(typed: string): string {
  const folded = typed
    .replace(/[\s ]+/g, " ")
    .trim()
    .replace(/^#+\s*/, "")
    .replace(/[,;]+/g, " ")
    .replace(/ +/g, " ")
    .trim();
  return [...folded].slice(0, MAX_TAG_LENGTH).join("").trim();
}

/** What two spellings of a tag share: "40C3", "40c3" and " #40c3 " are one tag. */
export const tagKey = (tag: string) => cleanTag(tag).toLocaleLowerCase("en");

/** Whether this idea carries the tag (by key). */
export const hasTag = (item: { tags?: readonly string[] }, key: string) =>
  !!item.tags?.some((tag) => tagKey(tag) === key);

/** Adds a tag to a list, unless one like it is there: the list as it then is. */
export function withTag(tags: readonly string[] | undefined, tag: string): string[] {
  const list = [...(tags ?? [])];
  const key = tagKey(tag);
  if (!key || list.some((existing) => tagKey(existing) === key)) return list;
  return [...list, cleanTag(tag)];
}

/** Takes a tag off a list (by key). */
export const withoutTag = (tags: readonly string[] | undefined, tag: string) =>
  (tags ?? []).filter((existing) => tagKey(existing) !== tagKey(tag));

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
