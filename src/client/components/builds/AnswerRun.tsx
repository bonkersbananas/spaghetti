import { useEffect, useRef } from "react";
import { toast } from "@/components/ui/Toast";
import { waitingRun } from "@/lib/answer-here";
import { type AnswerRunState, useAnswerRun } from "@/lib/answer-run";
import { printingAttempts } from "@/lib/builds";
import { useBuilds } from "@/lib/items";
import { AttemptSheet } from "./AttemptSheet";

/**
 * The answer sheet over whatever screen the bed card was on, and the run it walks (lib/answer-run.tsx): Done (or
 * ⌘/Ctrl+Enter) moves straight to the next print waiting for its answer, in the order they came off the printer;
 * answering none leaves one waiting and goes on; closing stops, and nothing is lost (the sheet autosaves). After the
 * last of a run of two or more, one small toast says how many were answered, and then the sheet closes.
 */
export function AnswerRun() {
  const { run, setRun } = useAnswerRun();
  const { items, isPending } = useBuilds();
  // The sheet keeps what it last showed while it closes, so it leaves with its own animation.
  const shown = useRef<AnswerRunState | null>(null);
  if (run) shown.current = run;
  const current = run ?? shown.current;
  const find = (attemptId: string) => {
    for (const item of items) {
      const attempt = item.attempts.find((candidate) => candidate.id === attemptId);
      if (attempt) return { item, attempt };
    }
    return undefined;
  };
  // The print may have moved to another build (the sheet's own question): it is found by its id wherever it is.
  const found = current ? find(current.attemptId) : undefined;
  const waiting = (attemptId: string) => find(attemptId)?.attempt.outcome === null;
  const more = run ? (run.rest ?? []).filter(waiting).length : 0;
  const onDone = (answered: boolean) => {
    if (!run) return;
    const count = run.answered + (answered ? 1 : 0);
    const rest = run.rest ?? [];
    const next = rest.findIndex(waiting);
    if (next < 0) {
      setRun(null);
      if (count > 1) {
        // What still waits (skipped, came off meanwhile, still printing) decides whether the bed is clear.
        const stillWaiting = items.some(
          (item) =>
            item.stage === "building" &&
            item.attempts.some((attempt) => attempt.outcome === null && (attempt.id !== run.attemptId || !answered)),
        );
        // The sparkle is for a bed that is clear; an everyday run with something left over gets a plain line.
        if (stillWaiting) toast.message(`${count} answers in · the rest are still waiting`);
        else toast.delight(`All plated · ${count} answers in`);
      }
      return;
    }
    setRun({
      ...run,
      attemptId: rest[next] as string,
      outcome: null,
      rest: rest.slice(next + 1),
      answered: count,
      steps: run.steps + 1,
    });
  };
  // The print being answered is gone (the other phone deleted it, or its build was scrapped): the run goes on with the
  // next one, or ends, rather than leaving the sheet vanished and the run set for when the print comes back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the print stops being found.
  useEffect(() => {
    if (run && !found && !isPending) onDone(false);
  }, [run, found, isPending]);
  // Opened before the list of builds had come (a build page opened straight from a link): the run is filled in when it does.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the list arrives.
  useEffect(() => {
    if (run && run.rest === null && !isPending) {
      setRun({ ...run, rest: waitingRun(printingAttempts(items), run.attemptId) });
    }
  }, [run, isPending]);
  if (!current || !found) return null;
  return (
    <AttemptSheet
      key={current.session}
      item={found.item}
      attemptId={current.attemptId}
      open={!!run}
      onOpenChange={(open) => !open && setRun(null)}
      initialOutcome={current.outcome}
      run={{ more, stepped: current.steps > 0, onDone }}
    />
  );
}
