import { MAX_TAGS, type TagUse, tagKey, tagUses } from "./idea-tags.ts";

/**
 * Suggested tags (decision 0101): a dashed offer on an idea, one tap to take, dismissible, never applied by itself. The
 * sources, cheapest first: the idea's own words name a tag in use; it came in a burst after an idea the same person
 * tagged; Claude saw something in its photos a tag would name. Pure, for the idea page and the capture sheet.
 */

export type TagSource = "words" | "burst" | "claude";

export interface TagSuggestion {
  key: string;
  label: string;
  source: TagSource;
  /** Claude's reason, in a few words ("the 40C3 logo on the badge"). */
  why?: string;
}

/** A capture this soon after the same person's previous one continues its burst (an event, an evening at the bench). */
export const BURST_MS = 3 * 60 * 60 * 1000;
/** The most suggestions an idea shows at once. */
export const MOST_SUGGESTIONS = 2;
/** A tag must be this long for its word in a note to count: "3D" or "PLA" in a note says little. */
const MIN_WORD_TAG = 3;

export interface SuggestFor {
  id: string;
  title?: string | null;
  note?: string;
  linkTitle?: string | null;
  tags?: readonly string[];
  createdBy: string;
  createdAt: number;
  /** Claude's offers, kept on the item (the API). */
  tagOffers?: readonly { label: string; why?: string | null }[];
  /** Tags (keys) someone dismissed for this idea: never offered again. */
  dismissedTags?: readonly string[];
  /** Made by the printer (a print's build) or through an agent: never part of a person's burst. */
  fromPrinter?: boolean;
  createdVia?: string | null;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether `text` names the tag as a word of its own ("40C3" in "badge from 40c3", not "gift" in "gifted"). */
export function namesTag(text: string, label: string): boolean {
  const key = tagKey(label);
  if ([...key].length < MIN_WORD_TAG) return false;
  const words = key.split(" ").map(escapeRegExp).join("[\\s_-]+");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${words}($|[^\\p{L}\\p{N}])`, "iu").test(text);
}

/** The tags in use whose words the idea's title, note or link name. */
export function fromWords(idea: SuggestFor, uses: readonly TagUse[]): TagUse[] {
  const text = [idea.title, idea.note, idea.linkTitle].filter(Boolean).join("\n");
  if (!text.trim()) return [];
  return uses.filter((use) => namesTag(text, use.label));
}

/**
 * The tags of the same person's idea just before this one, when it came less than `BURST_MS` before: at an event, tag
 * the first and the next ones offer it (and each one taken carries it on).
 */
export function fromBurst(idea: SuggestFor, items: readonly SuggestFor[]): string[] {
  let previous: SuggestFor | undefined;
  for (const other of items) {
    if (other.id === idea.id || other.createdBy !== idea.createdBy) continue;
    // A print started between two captures, or an agent's capture, isn't the person's previous idea.
    if (other.fromPrinter || other.createdVia) continue;
    if (other.createdAt > idea.createdAt || other.createdAt < idea.createdAt - BURST_MS) continue;
    if (other.createdAt === idea.createdAt && other.id > idea.id) continue;
    if (!previous || other.createdAt > previous.createdAt) previous = other;
  }
  return [...(previous?.tags ?? [])];
}

/**
 * What to offer an idea, at most `most`: from its words, then its burst, then Claude, never a tag it has or one
 * dismissed for it. `items` are the ideas and builds known (the idea itself may be among them).
 */
export function suggestTags(idea: SuggestFor, items: readonly SuggestFor[], most = MOST_SUGGESTIONS): TagSuggestion[] {
  // Full: nothing more could be taken.
  if ((idea.tags?.length ?? 0) >= MAX_TAGS) return [];
  const others = items.filter((item) => item.id !== idea.id);
  const uses = tagUses(others);
  const spelled = new Map(uses.map((use) => [use.key, use.label]));
  const skip = new Set([...(idea.tags ?? []).map(tagKey), ...(idea.dismissedTags ?? [])]);
  const out: TagSuggestion[] = [];
  const offer = (label: string, source: TagSource, why?: string | null) => {
    const key = tagKey(label);
    if (!key || skip.has(key) || out.length >= most) return;
    skip.add(key);
    out.push({ key, label: spelled.get(key) ?? label, source, ...(why ? { why } : {}) });
  };
  for (const use of fromWords(idea, uses)) offer(use.label, "words");
  for (const label of fromBurst(idea, others)) offer(label, "burst");
  for (const claude of idea.tagOffers ?? []) offer(claude.label, "claude", claude.why);
  return out;
}

/** Claude reads at most this many ideas' photos for tags a day, both people together. */
export const TAG_READS_PER_DAY = 30;
