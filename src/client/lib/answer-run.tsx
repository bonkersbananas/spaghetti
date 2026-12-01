import type { Outcome } from "@shared/attempts";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";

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
  /** Prints still to come, in print order, from when the run began (null until the list of builds has come, when the sheet was opened before it): the ones answered elsewhere meanwhile are skipped. */
  rest: string[] | null;
  /** How many of the run were answered here, for the closing moment. */
  answered: number;
  /** How many times the sheet went on to another print (a press right after one is ignored, see EditAttempt). */
  steps: number;
  /** One per time the sheet is opened (not per step), so a reopened sheet starts from its card's pick again. */
  session: number;
}

interface AnswerRunValue {
  run: AnswerRunState | null;
  /** Opens the sheet for this print; `others` are the prints off the bed that wait too (the run, in print order). */
  answer: (attemptId: string, outcome: Outcome | null | undefined, others: string[] | null) => void;
  setRun: (next: AnswerRunState | null) => void;
}

const AnswerRunContext = createContext<AnswerRunValue | null>(null);

export function AnswerRunProvider({ children }: { children: ReactNode }) {
  const [run, setRun] = useState<AnswerRunState | null>(null);
  const sessions = useRef(0);
  const answer = useCallback<AnswerRunValue["answer"]>((attemptId, outcome, others) => {
    sessions.current += 1;
    setRun({ attemptId, outcome: outcome ?? null, rest: others, answered: 0, steps: 0, session: sessions.current });
  }, []);
  const value = useMemo(() => ({ run, answer, setRun }), [run, answer]);
  return <AnswerRunContext value={value}>{children}</AnswerRunContext>;
}

export function useAnswerRun(): AnswerRunValue {
  const value = useContext(AnswerRunContext);
  if (!value) throw new Error("useAnswerRun must be used inside <AnswerRunProvider>");
  return value;
}
