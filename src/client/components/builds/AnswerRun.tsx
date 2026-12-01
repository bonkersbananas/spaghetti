import { useRef } from "react";
import { toast } from "@/components/ui/Toast";
import { type AnswerRunState, useAnswerRun } from "@/lib/answer-run";
import { useBuilds } from "@/lib/items";
import { AttemptSheet } from "./AttemptSheet";

const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const countWord = (count: number) => {
  const word = NUMBER_WORDS[count] ?? String(count);
  return word.charAt(0).toUpperCase() + word.slice(1);
};

/**
 * The answer sheet over whatever screen the bed card was on, and the run it walks (lib/answer-run.tsx): Done (or
 * ⌘/Ctrl+Enter) moves straight to the next print waiting for its answer, in the order they came off the printer;
 * answering none leaves one waiting and goes on; closing stops, and nothing is lost (the sheet autosaves). After the
 * last of a run of two or more, one small toast says it, and then the sheet closes.
 */
export function AnswerRun() {
  const { run, setRun } = useAnswerRun();
  const { items } = useBuilds();
  // The sheet keeps what it last showed while it closes, so it leaves with its own animation.
  const shown = useRef<AnswerRunState | null>(null);
  if (run) shown.current = run;
  const current = run ?? shown.current;
  if (!current) return null;
  const find = (attemptId: string) => {
    for (const item of items) {
      const attempt = item.attempts.find((candidate) => candidate.id === attemptId);
      if (attempt) return { item, attempt };
    }
    return undefined;
  };
  // The print may have moved to another build (the sheet's own question): it is found by its id wherever it is.
  const found = find(current.attemptId);
  if (!found) return null;
  const waiting = (attemptId: string) => find(attemptId)?.attempt.outcome === null;
  const more = run ? run.rest.filter(waiting).length : 0;
  const onDone = (answered: boolean) => {
    if (!run) return;
    const count = run.answered + (answered ? 1 : 0);
    const next = run.rest.findIndex(waiting);
    if (next < 0) {
      setRun(null);
      if (count > 1) toast.delight("All plated", `${countWord(count)} answers in. The bed is clear.`);
      return;
    }
    setRun({
      ...run,
      attemptId: run.rest[next] as string,
      outcome: null,
      rest: run.rest.slice(next + 1),
      answered: count,
    });
  };
  return (
    <AttemptSheet
      key={current.session}
      item={found.item}
      attemptId={current.attemptId}
      open={!!run}
      onOpenChange={(open) => !open && setRun(null)}
      initialOutcome={current.outcome}
      run={{ more, onDone }}
    />
  );
}
