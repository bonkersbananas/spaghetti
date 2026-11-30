/**
 * The outcome names, apart from attempts.ts and journal.ts (which are big) so the route files that read search
 * params at start-up can check them without pulling those into every screen's first load.
 */

/** How an attempt went. A printing attempt has no outcome yet (null). */
export const OUTCOMES = ["success", "partial", "failed"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** Whether a value read from outside the types (a stored finish, a link, a cache) is one of the outcomes. */
export const isOutcome = (value: unknown): value is Outcome =>
  typeof value === "string" && (OUTCOMES as readonly string[]).includes(value);

/**
 * The outcome filter: one outcome, or "failures" (spaghetti and partly: every
 * attempt with something to learn from).
 */
export const OUTCOME_FILTERS = ["failures", ...OUTCOMES] as const;
export type OutcomeFilter = (typeof OUTCOME_FILTERS)[number];

/** A question that asked for failures ("what went wrong with the hook") when no attempt it found went wrong. */
export const nothingWentWrong = (
  intent: string | null | undefined,
  attempts: ReadonlyArray<{ attempt: { outcome: string | null } }>,
  /** Whether anything at all was found: with nothing, the empty state speaks and this stays quiet. */
  foundAnything = true,
) =>
  intent === "failed" &&
  foundAnything &&
  !attempts.some((hit) => hit.attempt.outcome === "failed" || hit.attempt.outcome === "partial");

/** What the search and the palette say then, before they show what they have. */
export const NOTHING_WENT_WRONG = "Nothing has gone wrong with this yet. Here is what the notebook has.";
