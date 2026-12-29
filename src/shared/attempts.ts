/**
 * Print attempts: outcomes, settings, failure tags and success notes, and
 * "what changed since the attempt before". Shared by the Worker and the app.
 *
 * Settings use the names of the .3mf reader's output (src/shared/threemf/types.ts)
 * where they overlap, so phase 5 can prefill an attempt from a slicer file.
 */

export { isOutcome, OUTCOMES, type Outcome } from "./outcomes.ts";

import { isOutcome, type Outcome } from "./outcomes.ts";

export const OUTCOME_LABELS: Record<Outcome, string> = {
  success: "Worked",
  partial: "Partly",
  failed: "Spaghetti",
};

/**
 * The app's word for an outcome ("Worked", "Partly", "Spaghetti"), or null for anything else: no outcome yet, or a value
 * read from outside the types (a cache from another version, a link). Always use this over `OUTCOME_LABELS[x]`, which
 * answers undefined (or an inherited function) for those and crashes at `.toLowerCase()`.
 */
export const outcomeLabel = (outcome: unknown): string | null => (isOutcome(outcome) ? OUTCOME_LABELS[outcome] : null);

/**
 * Whether "Which build is this?" is still asked of a print (decision 0076): only while its build is in progress. A
 * build that is done or shelved has settled where its prints are, so none of them asks any more.
 */
export const asksWhichBuild = (
  item: { stage: string } | null | undefined,
  attempt: { print?: { asking: boolean } | null } | null | undefined,
): boolean => item?.stage === "building" && !!attempt?.print?.asking;

/**
 * What to say of an attempt that has no (known) outcome: "off the bed" once the printer says it stopped, else
 * "printing". Capitalise it where it starts a sentence.
 */
export const unansweredWord = (attempt: { endedAt?: number | null }): "off the bed" | "printing" =>
  attempt.endedAt != null ? "off the bed" : "printing";

/** One spool used by an attempt. */
export interface AttemptFilament {
  /** Material, such as "PLA" or "PETG" (the reader's PlateFilament.type). */
  type?: string;
  /** "Bambu", "Polymaker"… */
  brand?: string;
  /** Lowercase #rrggbb (the reader's PlateFilament.colorHex). */
  colorHex?: string;
  /** What people call the color: "Jade white". */
  colorName?: string;
  /** The filament preset, such as "Bambu PLA Basic" (the reader's PlateFilament.profile). */
  profile?: string;
  /** The physical AMS slot, such as "A2", or "Ext" for the external spool. */
  amsSlot?: string;
  /** The spool on the shelf it came from, if picked from there. The values above stay, so the attempt reads the same without it. */
  spoolId?: string;
  /** Grams of this filament the print uses, from the slicer file (the reader's PlateFilament.usedGrams). It is what comes off the spool. */
  grams?: number;
}

export const NOZZLES = ["main", "auxiliary"] as const;
export type Nozzle = (typeof NOZZLES)[number];

export const SUPPORT_TYPES = ["normal", "tree"] as const;
export type SupportType = (typeof SUPPORT_TYPES)[number];

/**
 * What was printed and how. Every field is optional: people fill in what they
 * know. Plain values only, never an id that only makes sense in Bambu's cloud.
 */
export interface AttemptSettings {
  filaments?: AttemptFilament[];
  /** The plate, such as "Textured PEI Plate" (the reader's bedType). */
  bedType?: string;
  nozzle?: Nozzle;
  /** mm */
  nozzleDiameter?: number;
  /** mm */
  layerHeight?: number;
  /** Percent, 0-100. */
  infillDensity?: number;
  /** Wall loops (perimeters). */
  wallLoops?: number;
  supportEnabled?: boolean;
  supportType?: SupportType;
  brim?: boolean;
  /** The process preset, such as "0.20mm Standard @BBL X2D". */
  processPreset?: string;
  /** °C */
  nozzleTemperature?: number;
  bedTemperature?: number;
  chamberTemperature?: number;
  /** The slicer's estimate, in minutes. */
  estimatedMinutes?: number;
  actualMinutes?: number;
  /** Grams of filament used. */
  weightGrams?: number;
  /** Where it failed, if it did: percent of the print, or layer number. */
  failedAtPercent?: number;
  failedAtLayer?: number;
  filamentDried?: boolean;
}

/**
 * What happened on one attempt rather than what was chosen for it: these are
 * not carried over to the next attempt and not part of "what changed".
 */
export const RESULT_KEYS = [
  "estimatedMinutes",
  "actualMinutes",
  "weightGrams",
  "failedAtPercent",
  "failedAtLayer",
] as const satisfies ReadonlyArray<keyof AttemptSettings>;

/** Every setting an attempt can carry, one by one (for following the server a setting at a time). */
export const SETTING_KEYS = [
  "filaments",
  "bedType",
  "nozzle",
  "nozzleDiameter",
  "layerHeight",
  "infillDensity",
  "wallLoops",
  "supportEnabled",
  "supportType",
  "brim",
  "processPreset",
  "nozzleTemperature",
  "bedTemperature",
  "chamberTemperature",
  "estimatedMinutes",
  "actualMinutes",
  "weightGrams",
  "failedAtPercent",
  "failedAtLayer",
  "filamentDried",
] as const satisfies ReadonlyArray<keyof AttemptSettings>;
export type SettingKey = (typeof SETTING_KEYS)[number];
/** Fails to compile when a setting is added to AttemptSettings but not to SETTING_KEYS. */
const _everySettingListed: Exclude<keyof AttemptSettings, SettingKey> extends never ? true : never = true;
void _everySettingListed;

/** "Same as last time": the settings a new attempt starts from. */
export function carryOver(settings: AttemptSettings | undefined): AttemptSettings {
  const next: AttemptSettings = { ...settings };
  for (const key of RESULT_KEYS) delete next[key];
  // What a file said this plate uses belongs to that attempt, not the next.
  if (next.filaments) next.filaments = next.filaments.map(({ grams: _grams, ...filament }) => filament);
  return next;
}

/** What a file's slicer-file settings fill in on an attempt: only what the attempt has no value for. Null when nothing. */
export function fillSettings(current: AttemptSettings, fromFile: AttemptSettings): AttemptSettings | null {
  const next: AttemptSettings = { ...current };
  let changed = false;
  for (const [key, value] of Object.entries(fromFile)) {
    if (value === undefined || (current as Record<string, unknown>)[key] !== undefined) continue;
    (next as Record<string, unknown>)[key] = value;
    changed = true;
  }
  return changed ? next : null;
}

/** Plates Bambu Studio offers; people can type another. */
export const BED_TYPES = [
  "Textured PEI Plate",
  "Smooth PEI Plate",
  "Cool Plate",
  "Engineering Plate",
  "High Temp Plate",
  "Supertack Plate",
] as const;

export const FILAMENT_TYPES = ["PLA", "PETG", "ABS", "ASA", "TPU", "PA", "PC", "PVA", "PLA-CF", "PETG-CF"] as const;
export const NOZZLE_DIAMETERS = [0.2, 0.4, 0.6, 0.8] as const;
export const LAYER_HEIGHTS = [0.08, 0.12, 0.16, 0.2, 0.24, 0.28] as const;

export type TagKind = "failure" | "success";

export interface TagDefinition {
  slug: string;
  label: string;
}

/** Failure tags from docs/printer.md, section 7. Slugs are stable; labels can change. */
export const FAILURE_TAGS: readonly TagDefinition[] = [
  { slug: "spaghetti", label: "Spaghetti" },
  { slug: "bed-adhesion", label: "Bed adhesion" },
  { slug: "warping", label: "Warping" },
  { slug: "layer-shift", label: "Layer shift" },
  { slug: "surface-holes", label: "Surface holes" },
  { slug: "top-layer-scruffy", label: "Scruffy top layer" },
  { slug: "bottom-layer-scruffy", label: "Scruffy bottom layer" },
  { slug: "clog", label: "Clog" },
  { slug: "under-extrusion", label: "Under-extrusion" },
  { slug: "over-extrusion", label: "Over-extrusion" },
  { slug: "stringing", label: "Stringing" },
  { slug: "elephants-foot", label: "Elephant's foot" },
  { slug: "ams-feed", label: "AMS feed" },
  { slug: "ams-tangle", label: "AMS tangle" },
  { slug: "purge-chute-jam", label: "Purge chute jam" },
  { slug: "wet-filament", label: "Wet filament" },
  { slug: "brittle", label: "Brittle" },
  { slug: "bad-overhang", label: "Bad overhang" },
  { slug: "support-trouble", label: "Support trouble" },
  { slug: "color-bleed", label: "Color bleed" },
  { slug: "seam-or-banding", label: "Seam or banding" },
  { slug: "power-or-pause", label: "Power or pause" },
  { slug: "other", label: "Something else" },
];

/** Success notes from docs/printer.md, section 7: what worked, to find again later. */
export const SUCCESS_NOTES: readonly TagDefinition[] = [
  { slug: "great-first-layer", label: "Great first layer" },
  { slug: "clean-supports", label: "Clean supports" },
  { slug: "strong-and-tight-fit", label: "Strong, tight fit" },
  { slug: "nice-surface", label: "Nice surface" },
  { slug: "colors-crisp", label: "Crisp colors" },
  { slug: "fast-profile-ok", label: "Fast profile was fine" },
  { slug: "dried-filament-helped", label: "Drying helped" },
  { slug: "settings-worth-reusing", label: "Settings worth reusing" },
  { slug: "would-print-again", label: "Would print again" },
];

export const BUILT_IN_TAGS: Record<TagKind, readonly TagDefinition[]> = {
  failure: FAILURE_TAGS,
  success: SUCCESS_NOTES,
};

/** The longest reason or note in someone's own words (a sentence). */
export const TAG_LABEL_MAX = 80;
/**
 * The longest slug: room for a whole label, so two long reasons that begin alike stay two. Slugs stored while it was
 * 48 were made from labels of 40 characters at most, so none of them was cut and none changes.
 */
export const TAG_SLUG_MAX = 96;

/** The built-in tag some words name, by its slug or by its label typed out ("Scruffy top layer"). */
export const builtInTag = (kind: TagKind, slug: string): TagDefinition | undefined =>
  BUILT_IN_TAGS[kind].find((tag) => tag.slug === slug) ??
  BUILT_IN_TAGS[kind].find((tag) => slugify(tag.label) === slug);

/** "Nozzle hit the part!" → "nozzle-hit-the-part". Empty when nothing usable is left. */
export function slugify(label: string): string {
  return label
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, TAG_SLUG_MAX)
    .replace(/-+$/, "");
}

/** A tag's label: built in, one people added, or the slug made readable. */
export function tagLabel(kind: TagKind, slug: string, custom: readonly TagDefinition[] = []): string {
  const found = BUILT_IN_TAGS[kind].find((tag) => tag.slug === slug) ?? custom.find((tag) => tag.slug === slug);
  if (found) return found.label;
  const words = slug.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export * from "./attempt-changes.ts";

/** The least summarizeBuild needs to know of an attempt. */
export interface SummarizableAttempt {
  /** Null while it is printing. */
  outcome: Outcome | null;
  /** When the printer bridge saw it stop: with no outcome yet, it is off the bed, not printing. */
  endedAt?: number | null;
  settings: AttemptSettings;
}

export interface BuildSummary {
  counts: Record<Outcome | "printing", number>;
  /** "1 spaghetti, 1 partly, printing now"; empty without attempts. */
  words: string;
  /**
   * Time on the bed from the finished attempts: what each took, else its
   * estimate (cut short to the point where it failed, when that is known). `approximate` when any of them had to be guessed or had nothing,
   * so it reads "about 6 h 22 min". Null when no figure is known at all.
   */
  minutes: { value: number; approximate: boolean } | null;
  /** Grams from the finished attempts; `atLeast` when some have none. Null when none has one. */
  grams: { value: number; atLeast: boolean } | null;
  /** Every filament used, once each (by spool, else by type and color), in the order first used. */
  filaments: AttemptFilament[];
}

const OUTCOME_WORDS: Array<[Outcome, string]> = [
  ["failed", "spaghetti"],
  ["partial", "partly"],
  ["success", "worked"],
];

/** "1 spaghetti, 1 partly, printing now". */
export function outcomeWords(counts: Record<Outcome | "printing", number>): string {
  const parts = OUTCOME_WORDS.filter(([outcome]) => counts[outcome] > 0).map(
    ([outcome, word]) => `${counts[outcome]} ${word}`,
  );
  if (counts.printing > 0) parts.push(counts.printing === 1 ? "printing now" : `${counts.printing} printing now`);
  return parts.join(", ");
}

const filamentIdentity = (filament: AttemptFilament) =>
  filament.spoolId
    ? `spool:${filament.spoolId}`
    : `${(filament.type ?? "").toLowerCase()}|${(filament.colorHex ?? filament.colorName ?? "").toLowerCase()}`;

/**
 * What a build's attempts add up to: how they went, the time and filament
 * spent, and what was used. An attempt still printing has spent nothing yet,
 * so it counts for the words but not the sums. Time never claims more than
 * it knows: a guess reads "about", and a total with gaps reads "at least".
 */
export function summarizeBuild(attempts: readonly SummarizableAttempt[]): BuildSummary {
  const counts: Record<Outcome | "printing", number> = { success: 0, partial: 0, failed: 0, printing: 0 };
  let offBed = 0;
  let minutes = 0;
  let minutesKnown = false;
  let minutesApproximate = false;
  let grams = 0;
  let gramsKnown = false;
  let gramsMissing = false;
  const filaments: AttemptFilament[] = [];
  const seen = new Set<string>();
  for (const attempt of attempts) {
    if (attempt.outcome === null && attempt.endedAt != null) offBed += 1;
    else counts[attempt.outcome ?? "printing"] += 1;
    for (const filament of attempt.settings.filaments ?? []) {
      const identity = filamentIdentity(filament);
      if (identity === "|" || seen.has(identity)) continue;
      seen.add(identity);
      filaments.push(filament);
    }
    // Still printing has spent nothing yet; one off the bed has spent what the printer says it took.
    if (attempt.outcome === null && attempt.endedAt == null) continue;
    const { actualMinutes, estimatedMinutes, weightGrams, failedAtPercent } = attempt.settings;
    if (actualMinutes !== undefined) {
      minutes += actualMinutes;
      minutesKnown = true;
    } else if (estimatedMinutes !== undefined) {
      // A print that failed part-way only ran that far, so the slicer's full estimate would overstate it.
      const ran = failedAtPercent === undefined ? 1 : Math.min(1, Math.max(0, failedAtPercent / 100));
      minutes += estimatedMinutes * ran;
      minutesKnown = true;
      minutesApproximate = true;
    } else {
      minutesApproximate = true;
    }
    if (weightGrams !== undefined) {
      grams += weightGrams;
      gramsKnown = true;
    } else {
      gramsMissing = true;
    }
  }
  return {
    counts,
    words: [outcomeWords(counts), offBed > 0 ? (offBed === 1 ? "off the bed" : `${offBed} off the bed`) : ""]
      .filter(Boolean)
      .join(", "),
    minutes: minutesKnown ? { value: minutes, approximate: minutesApproximate } : null,
    grams: gramsKnown ? { value: grams, atLeast: gramsMissing } : null,
    filaments,
  };
}

/**
 * The person an attempt is credited to (decision 0076): whoever logged it, or for a print from the printer whoever a
 * person said started it, and nobody until then. The printer bridge's prints are never the owner's: pairing the
 * bridge doesn't start anyone's prints.
 */
export function creditedTo(attempt: {
  createdBy: string;
  fromPrinter?: boolean;
  startedBy?: string | null;
}): string | null {
  return attempt.fromPrinter ? (attempt.startedBy ?? null) : attempt.createdBy;
}
