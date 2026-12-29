/**
 * While someone types their own reason: the reasons there already are that say the same, so the same trouble keeps
 * the same name.
 */
import { BUILT_IN_TAGS, slugify, type TagDefinition, type TagKind } from "./attempts.ts";
import { words } from "./search.ts";

/** Words too common to say anything about which reason is meant. */
const SMALL = new Set("a an and are at but in is it of on or so the then to too was with".split(" "));

/** How many are offered at once. */
export const MAX_OFFERS = 4;

const starts = (typed: string, word: string) => word.startsWith(typed) || (word.length >= 4 && typed.startsWith(word));

/**
 * The options that match what is typed, best first (ties keep the order given): every typed word starts a word of the
 * label, or two of them do, or the label's own words are all in there ("some stringing again").
 */
export function tagOffers<T extends TagDefinition>(options: readonly T[], typed: string): T[] {
  const said = words(typed).filter((word) => !SMALL.has(word));
  if (said.join("").length < 2) return [];
  return options
    .flatMap((option) => {
      const label = words(option.label).filter((word) => !SMALL.has(word));
      if (!label.length) return [];
      const found = said.filter((word) => label.some((other) => starts(word, other))).length;
      const covered = label.filter((other) => said.some((word) => starts(word, other))).length;
      if (!found || (found < said.length && found < 2 && covered < label.length)) return [];
      return [{ option, score: found / said.length + covered / label.length }];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_OFFERS)
    .map(({ option }) => option);
}

/** The built-in tag some words name, by its slug or by its label typed out ("Scruffy top layer"). */
export const builtInTag = (kind: TagKind, slug: string): TagDefinition | undefined =>
  BUILT_IN_TAGS[kind].find((tag) => tag.slug === slug) ??
  BUILT_IN_TAGS[kind].find((tag) => slugify(tag.label) === slug);
