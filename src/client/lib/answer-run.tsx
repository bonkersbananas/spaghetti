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
  /** The build the card was on: where the print is found when the list of builds is not there (offline, or not asked for yet). */
  itemId?: string;
  /** Picked on the card, taken as the sheet opens. */
  outcome: Outcome | null;
  /** The prints the run has been on (and left, answered or skipped): the waiting prints not in it are still to come. */
  visited: string[];
  /** How many of the run were answered here, for the closing moment. */
  answered: number;
  /** How many times the sheet went on to another print (a press right after one is ignored, see EditAttempt). */
  steps: number;
  /** One per time the sheet is opened (not per step), so a reopened sheet starts from its card's pick again. */
  session: number;
}

/** Opens the sheet for this print; the prints waiting for their answer follow it as a run. */
type Answer = (attemptId: string, outcome?: Outcome | null, itemId?: string) => void;

interface AnswerRunValue {
  run: AnswerRunState | null;
  answer: Answer;
  setRun: (next: AnswerRunState | null) => void;
}

const AnswerRunContext = createContext<AnswerRunValue | null>(null);
// The way in is its own context and never changes: every bed card asks for it, and none of them has to draw again
// when the sheet opens or steps (that was every card of the screen re-rendering inside the tap).
const AnswerContext = createContext<Answer | null>(null);

export function AnswerRunProvider({ children }: { children: ReactNode }) {
  const [run, setRun] = useState<AnswerRunState | null>(null);
  const sessions = useRef(0);
  const answer = useCallback<Answer>((attemptId, outcome, itemId) => {
    sessions.current += 1;
    setRun({
      attemptId,
      itemId,
      outcome: outcome ?? null,
      visited: [attemptId],
      answered: 0,
      steps: 0,
      session: sessions.current,
    });
  }, []);
  const value = useMemo(() => ({ run, answer, setRun }), [run, answer]);
  return (
    <AnswerContext value={answer}>
      <AnswerRunContext value={value}>{children}</AnswerRunContext>
    </AnswerContext>
  );
}

/** What a bed card's tap calls: stable, so a card does not draw again when the sheet opens. */
export function useAnswer(): Answer {
  const value = useContext(AnswerContext);
  if (!value) throw new Error("useAnswer must be used inside <AnswerRunProvider>");
  return value;
}

export function useAnswerRun(): AnswerRunValue {
  const value = useContext(AnswerRunContext);
  if (!value) throw new Error("useAnswerRun must be used inside <AnswerRunProvider>");
  return value;
}
