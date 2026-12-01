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

/**
 * A question that asked for failures ("what went wrong with the hook") when the notebook has none for those words
 * and no outcome is picked: the server says so (`failureFound`, from one MATCH over every attempt), because the few
 * attempts it lists could all be successes. Quiet when nothing at all was found: the empty state speaks then.
 */
export const nothingWentWrong = (found: {
  intent?: string | null;
  failureFound?: boolean;
  attempts: readonly unknown[];
  builds: readonly unknown[];
  ideas: readonly unknown[];
}) =>
  found.intent === "failed" &&
  found.failureFound === false &&
  found.attempts.length + found.builds.length + found.ideas.length > 0;

/** What the search and the palette say then. */
export const NOTHING_WENT_WRONG = "Nothing has gone wrong with this yet.";
