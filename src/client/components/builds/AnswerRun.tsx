import { isOffTheBed } from "@shared/print-progress";
import { useEffect, useRef, useState } from "react";
import { EmptyPot } from "@/components/illustrations/EmptyPot";
import { Moment } from "@/components/ui/Moment";
import { toast } from "@/components/ui/Toast";
import { waitingRun } from "@/lib/answer-here";
import { type AnswerRunState, useAnswerRun } from "@/lib/answer-run";
import { printingAttempts } from "@/lib/builds";
import { useBuilds, useItem } from "@/lib/items";
import { AttemptSheet } from "./AttemptSheet";

/**
 * The answer sheet over whatever screen the bed card was on, and the run it walks (lib/answer-run.tsx): Done (or
 * ⌘/Ctrl+Enter) moves straight to the next print waiting for its answer, in the order they came off the printer;
 * answering none leaves one waiting and goes on; closing stops, and nothing is lost (the sheet autosaves). After the
 * last of a run of two or more that leaves something waiting, one small toast says how many were answered. When the
 * answers leave no print waiting at all (a single print answered from its card too), the sheet closes on the pot
 * steaming for a second, "All answered" (ui/Moment.tsx): once per run, and never after Skip for now.
 */
export function AnswerRun() {
  const { run, setRun } = useAnswerRun();
  const { items, isPending } = useBuilds();
  // The sheet keeps what it last showed while it closes, so it leaves with its own animation.
  const shown = useRef<AnswerRunState | null>(null);
  if (run) shown.current = run;
  const current = run ?? shown.current;
  // The build the card was on, kept for finding the print when the list of builds isn't there (offline, a page opened
  // straight from a link): its own page has it.
  const { item: own, isPending: ownPending } = useItem(current?.itemId ?? null);
  const find = (attemptId: string) => {
    for (const item of own ? [own, ...items] : items) {
      const attempt = item.attempts.find((candidate) => candidate.id === attemptId);
      if (attempt) return { item, attempt };
    }
    return undefined;
  };
  // The print may have moved to another build (the sheet's own question): it is found by its id wherever it is.
  const found = current ? find(current.attemptId) : undefined;
  // What is still to come, live: the prints waiting for their answer that the run has not been on, in the order they
  // came off the printer (one that comes off mid-run joins it; one answered elsewhere leaves it).
  const queue = run ? waitingRun(printingAttempts(items), run.visited) : [];
  const more = queue.length;
  // The pot that steams after the last answer: it outlives the run (the sheet is gone, the moment is not).
  const [moment, setMoment] = useState(false);
  const onDone = (answered: boolean) => {
    if (!run) return;
    const count = run.answered + (answered ? 1 : 0);
    const next = queue[0];
    if (next === undefined) {
      setRun(null);
      if (count > 0) {
        // What still waits for its answer (skipped, came off meanwhile; a print still on the bed does not) decides whether the bed is clear.
        const stillWaiting = items.some(
          (item) =>
            item.stage === "building" &&
            item.attempts.some((attempt) => isOffTheBed(attempt) && (attempt.id !== run.attemptId || !answered)),
        );
        if (!stillWaiting) setMoment(true);
        else if (count > 1) toast.message(`${count} answers in · the rest are still waiting`);
      }
      return;
    }
    setRun({
      ...run,
      attemptId: next,
      outcome: null,
      visited: [...run.visited, next],
      answered: count,
      steps: run.steps + 1,
    });
  };
  // The print being answered is gone (the other phone deleted it, or its build was scrapped): the run goes on with the
  // next one, or ends, rather than leaving the sheet vanished and the run set for when the print comes back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the print stops being found.
  useEffect(() => {
    if (run && !found && !isPending && (!current?.itemId || !ownPending)) onDone(false);
  }, [run, found, isPending, ownPending]);
  const pot = (
    <Moment open={moment} onDone={() => setMoment(false)} picture={<EmptyPot quick className="w-28" />}>
      All answered
    </Moment>
  );
  if (!current || !found) return pot;
  return (
    <>
      <AttemptSheet
        key={current.session}
        item={found.item}
        attemptId={current.attemptId}
        open={!!run}
        onOpenChange={(open) => !open && setRun(null)}
        initialOutcome={current.outcome}
        run={{ more, stepped: current.steps > 0, onDone }}
      />
      {pot}
    </>
  );
}
