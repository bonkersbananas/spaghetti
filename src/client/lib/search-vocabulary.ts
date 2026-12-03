import { FILAMENT_TYPES } from "@shared/attempts";
import { fold, type SearchTerm } from "@shared/search";
import { SPOOL_MATERIALS } from "@shared/spools";

/** Words of a setting or an outcome: what a search for "what worked" is made of, not a thing's name. */
const SETTING_WORDS = [
  "infill",
  "nozzle",
  "brim",
  "support",
  "supports",
  "layer",
  "layers",
  "bed",
  "temp",
  "temperature",
  "speed",
  "wall",
  "walls",
  "plate",
  "raft",
  "retraction",
  "cooling",
  "fan",
  "flow",
  "seam",
  "ironing",
  "draft",
  "filament",
  "dry",
  "dried",
  "drying",
  "settings",
  "setting",
  "profile",
  "pei",
  "ams",
  "worked",
  "work",
  "failed",
  "fail",
  "failure",
  "failures",
  "partly",
  "success",
  "fix",
  "fixed",
];

const VOCABULARY = new Set(
  [...FILAMENT_TYPES, ...SPOOL_MATERIALS, ...SETTING_WORDS].flatMap((word) => [
    fold(word),
    ...fold(word).split(/[^a-z0-9]+/),
  ]),
);

/** A term is a word start while typing ("pet", "warp"): three letters or more start a word of the vocabulary. */
function startsWord(words: ReadonlySet<string>, term: SearchTerm): boolean {
  if (words.has(term.text)) return true;
  if (!term.prefix || term.text.length < 3) return false;
  for (const word of words) if (word.startsWith(term.text)) return true;
  return false;
}

/**
 * Whether the words are "what worked" vocabulary (a material, a setting, an outcome or one of the failure and success
 * tags) rather than a thing's name: then the prints answer first, otherwise the build or idea that has the words does.
 * `tagWords` are the words of the tag labels, so a person's own tag counts too.
 */
export function isPrintVocabulary(terms: readonly SearchTerm[], tagWords: ReadonlySet<string>): boolean {
  return terms.some((term) => startsWord(VOCABULARY, term) || startsWord(tagWords, term));
}

/** The folded words of tag labels ("Bed adhesion" → bed, adhesion). */
export const tagLabelWords = (labels: readonly string[]) =>
  new Set(
    labels.flatMap((label) =>
      fold(label)
        .split(/[^a-z0-9]+/)
        .filter(Boolean),
    ),
  );
