import type { Outcome } from "@shared/attempts";
import { isOffTheBed } from "@shared/print-progress";
import { useCallback } from "react";
import { useAnswerRun } from "@/lib/answer-run";
import { printingAttempts } from "@/lib/builds";
import { useBuilds } from "@/lib/items";

/** The prints off the bed that nobody has answered, oldest first (the order they came off the printer). */
export function waitingRun(
  prints: ReadonlyArray<{ attempt: { id: string; outcome: unknown; endedAt: number | null; printedAt: number } }>,
  except: string,
) {
  return prints
    .filter(({ attempt }) => attempt.id !== except && isOffTheBed(attempt))
    .sort((a, b) => (a.attempt.endedAt ?? a.attempt.printedAt) - (b.attempt.endedAt ?? b.attempt.printedAt))
    .map(({ attempt }) => attempt.id);
}

/** What a bed card's tap calls: opens the sheet for this print, with the other prints waiting as the run after it. */
export function useAnswerHere() {
  const { answer } = useAnswerRun();
  const { items, isPending } = useBuilds();
  return useCallback(
    (attemptId: string, outcome?: Outcome | null) =>
      answer(attemptId, outcome, isPending ? null : waitingRun(printingAttempts(items), attemptId)),
    [answer, items, isPending],
  );
}
