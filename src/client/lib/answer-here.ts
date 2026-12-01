import type { Outcome } from "@shared/attempts";
import { isOffTheBed } from "@shared/print-progress";
import { useAnswerRun } from "@/lib/answer-run";

/** The prints off the bed that nobody has answered, oldest first (the order they came off the printer), but those in `visited`. */
export function waitingRun(
  prints: ReadonlyArray<{ attempt: { id: string; outcome: unknown; endedAt: number | null; printedAt: number } }>,
  visited: readonly string[],
) {
  return prints
    .filter(({ attempt }) => !visited.includes(attempt.id) && isOffTheBed(attempt))
    .sort((a, b) => (a.attempt.endedAt ?? a.attempt.printedAt) - (b.attempt.endedAt ?? b.attempt.printedAt))
    .map(({ attempt }) => attempt.id);
}

/** What a bed card's tap calls: opens the sheet for this print; the other prints waiting follow it as a run. */
export function useAnswerHere() {
  return useAnswerRun().answer as (attemptId: string, outcome?: Outcome | null) => void;
}
