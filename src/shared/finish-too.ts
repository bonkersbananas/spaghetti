import type { ItemStage } from "./api";
import type { Outcome } from "./attempts";

/**
 * Whether the answer sheet offers "Finish build too" (decision 0090): the print being answered Worked, its build is
 * still being built, and no other print of the build is still to be answered or still on the bed (a build with more
 * prints coming is not done). Off the bed or on it, a print without an outcome is one of those.
 */
export function offersFinishBuild(
  item: { stage: ItemStage; attempts: readonly { id: string; outcome: unknown }[] },
  attemptId: string,
  outcome: Outcome | null,
): boolean {
  if (outcome !== "success" || item.stage !== "building") return false;
  return !item.attempts.some((attempt) => attempt.id !== attemptId && attempt.outcome === null);
}
