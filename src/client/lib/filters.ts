import { OUTCOME_FILTERS, type OutcomeFilter } from "@shared/outcomes";

/**
 * Apart from lib/journal.ts: the Journal's and Search's routes read their filters from the URL (validateSearch) in the
 * app's entry chunk, which must not pull the journal's queries and their code into every first load.
 */

/** What the journal and search can be narrowed to. Kept in the URL. */
export interface Filters {
  outcome?: OutcomeFilter;
  /** A filament type, uppercase: "PETG". */
  material?: string;
  /** A username: "sam". */
  person?: string;
  /** A failure tag or success note slug (search only). */
  tag?: string;
  /** A calendar year, where the viewer is (journal only: the Year page links with it). */
  year?: number;
}

/** Reads filters from a URL's search params, dropping anything unknown. */
export function readFilters(search: Record<string, unknown>): Filters {
  const text = (value: unknown, max = 48) =>
    typeof value === "string" && value.trim() && value.length <= max ? value.trim() : undefined;
  const outcome = OUTCOME_FILTERS.find((value) => value === search.outcome);
  // TAG_SLUG_MAX (shared/attempts.ts), written out: that module would add 1.5 kB to the Ideas page's first load.
  const tag = text(search.tag, 96);
  return {
    ...(outcome ? { outcome } : {}),
    ...(text(search.material) ? { material: text(search.material)?.toUpperCase() } : {}),
    ...(text(search.person) ? { person: text(search.person) } : {}),
    ...(tag && /^[a-z0-9-]+$/.test(tag) ? { tag } : {}),
  };
}

/** The year a URL names (the Year page's own, and the Journal's filter), dropping one that makes no sense. */
export function readYear(search: Record<string, unknown>): Pick<Filters, "year"> {
  const year = Number(search.year);
  return Number.isInteger(year) && year >= 2000 && year <= 2200 ? { year } : {};
}
