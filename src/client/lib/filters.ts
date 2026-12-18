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
}

/** Reads filters from a URL's search params, dropping anything unknown. */
export function readFilters(search: Record<string, unknown>): Filters {
  const text = (value: unknown, max = 48) =>
    typeof value === "string" && value.trim() && value.length <= max ? value.trim() : undefined;
  const outcome = OUTCOME_FILTERS.find((value) => value === search.outcome);
  const tag = text(search.tag);
  return {
    ...(outcome ? { outcome } : {}),
    ...(text(search.material) ? { material: text(search.material)?.toUpperCase() } : {}),
    ...(text(search.person) ? { person: text(search.person) } : {}),
    ...(tag && /^[a-z0-9-]+$/.test(tag) ? { tag } : {}),
  };
}
