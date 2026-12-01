import type { Outcome } from "@shared/attempts";
import { isOffTheBed } from "@shared/print-progress";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import { printingAttempts } from "@/lib/builds";
import { useBuilds } from "@/lib/items";

/**
 * Answering "How did it go?" where you are (decision 0086): a bed card's tap opens the attempt's sheet over the screen
 * it is on, and when other prints wait for their answer too the sheet walks them one after another (a run). The sheet's
 * code is loaded on demand (`components/builds/AnswerRun.tsx`); this file is only what asks for it, so it stays small.
 */
export interface AnswerRunState {
  /** The print being answered. */
  attemptId: string;
  /** Picked on the card, taken as the sheet opens. */
  outcome: Outcome | null;
  /** Prints still to come, in print order, from when the run began: the ones answered elsewhere meanwhile are skipped. */
  rest: string[];
  /** How many of the run were answered here, for the closing moment. */
  answered: number;
  /** One per time the sheet is opened (not per step), so a reopened sheet starts from its card's pick again. */
  session: number;
}

interface AnswerRunValue {
  run: AnswerRunState | null;
  /** Opens the sheet for this print; `others` are the prints off the bed that wait too (the run, in print order). */
  answer: (attemptId: string, outcome: Outcome | null | undefined, others: string[]) => void;
  setRun: (next: AnswerRunState | null) => void;
}

const AnswerRunContext = createContext<AnswerRunValue | null>(null);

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

export function AnswerRunProvider({ children }: { children: ReactNode }) {
  const [run, setRun] = useState<AnswerRunState | null>(null);
  const sessions = useRef(0);
  const answer = useCallback<AnswerRunValue["answer"]>((attemptId, outcome, others) => {
    sessions.current += 1;
    setRun({ attemptId, outcome: outcome ?? null, rest: others, answered: 0, session: sessions.current });
  }, []);
  const value = useMemo(() => ({ run, answer, setRun }), [run, answer]);
  return <AnswerRunContext value={value}>{children}</AnswerRunContext>;
}

export function useAnswerRun(): AnswerRunValue {
  const value = useContext(AnswerRunContext);
  if (!value) throw new Error("useAnswerRun must be used inside <AnswerRunProvider>");
  return value;
}

/** What a bed card's tap calls: opens the sheet for this print, with the other prints waiting as the run after it. */
export function useAnswerHere() {
  const { answer } = useAnswerRun();
  const { items } = useBuilds();
  return useCallback(
    (attemptId: string, outcome?: Outcome | null) =>
      answer(attemptId, outcome, waitingRun(printingAttempts(items), attemptId)),
    [answer, items],
  );
}
