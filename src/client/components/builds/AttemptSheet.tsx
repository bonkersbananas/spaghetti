import { asksWhichBuild, type Outcome } from "@shared/attempts";
import { offTheBedLabel } from "@shared/print-progress";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { AnimatePresence, m, useIsPresent, useReducedMotion } from "motion/react";
import { lazy, Suspense, useEffect, useState } from "react";
import { IconButton } from "@/components/ui/Button";
import { CoverPicture } from "@/components/ui/CoverPicture";
import { BuildsIcon, NextIcon, PreviousIcon } from "@/components/ui/icons";
import { Sheet } from "@/components/ui/Sheet";
import { itemName } from "@/lib/item-name";
import type { ItemView } from "@/lib/items";
import { duration, ease } from "@/lib/motion";
import { printCoverOf } from "@/lib/previews";
import { EditAttempt } from "./attempt-sheet/EditAttempt";
import { LogAttempt } from "./attempt-sheet/LogAttempt";

interface AttemptSheetProps {
  item: ItemView;
  /** Edit (or finish) this attempt; without one, log a new attempt. */
  attemptId?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Open with the failure tags or the settings already showing. */
  initialOutcome?: Outcome | null;
  /** A slicer file dropped on the build or the attempt: read it into the sheet. */
  incomingFile?: { file: File; key: number } | null;
  /** Steps the open attempt to the one before or after it (the header's arrows); without it there are none. */
  onStep?: (attemptId: string) => void;
  /**
   * Answering a run of prints in place (components/builds/AnswerRun.tsx): how many more wait, and what finishing this
   * one does (it goes on to the next print; `answered` is false when this one is left waiting).
   */
  run?: { more: number; stepped: boolean; onDone: (answered: boolean) => void };
  /**
   * In a run, this step is several prints that are the same (components/builds/AnswerTogether.tsx): how many, and what
   * is drawn in place of the one print's fields.
   */
  together?: { count: number; body: (footerHost: HTMLElement | null) => React.ReactNode };
}

// The printer's "which build is this?" (decision 0076): its code comes only with such a print.
const PrintPlace = lazy(() => import("./print-place-lazy").then((entry) => entry.loadPrintPlace()));

/**
 * The sheet's body scrolls, and stays from one attempt to the next: each arrives at its top, not where the last was
 * read to. Run as the new step is put in, after the old one has faded out; focus stays where it is.
 */
const toTop = (step: HTMLDivElement | null) => {
  if (step?.parentElement) step.parentElement.scrollTop = 0;
};

/** One attempt's fields, crossfading in and out; while it leaves it is inert, so a key pressed then never reaches it. */
function Step({ children, reduce, fill }: { children: React.ReactNode; reduce: boolean; fill?: boolean }) {
  const present = useIsPresent();
  return (
    <m.div
      ref={toTop}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduce ? 0 : duration.fast / 2, ease: ease.out }}
      inert={!present}
      // Several prints at once put their question at the foot of the sheet: the step is as tall as the sheet's body.
      className={fill ? "h-full" : undefined}
    >
      {children}
    </m.div>
  );
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * Logging an attempt, standing next to the printer: the outcome is one tap,
 * the time is now, and everything else (photos, a line, tags, settings) is
 * one more tap away. A bottom sheet on phones, a side panel on desktop.
 *
 * This file only chooses between the two modes; the parts live in `attempt-sheet/`:
 * `LogAttempt` (a new attempt, with a draft that survives closing), `EditAttempt`
 * (an existing one, autosaved, and finishing a print), `AttemptFields` (the fields
 * both share), `WhenField`, and `SheetSlicerFile` (reading a .3mf into the sheet).
 */
export function AttemptSheet({
  item,
  attemptId,
  open,
  onOpenChange,
  initialOutcome,
  incomingFile,
  onStep,
  run,
  together,
}: AttemptSheetProps) {
  const attempt = attemptId ? item.attempts.find((a) => a.id === attemptId) : undefined;
  // The attempt was deleted (here or elsewhere) while open.
  useEffect(() => {
    if (open && attemptId && !attempt) onOpenChange(false);
  }, [open, attemptId, attempt, onOpenChange]);
  const reduce = useReducedMotion();
  // The sheet's frame (title, arrows, footer) stays put when stepping; only what is inside it changes.
  const [footerHost, setFooterHost] = useState<HTMLElement | null>(null);
  const [menuHost, setMenuHost] = useState<HTMLElement | null>(null);
  const navigate = useNavigate();
  const onOwnPage = useLocation({ select: (location) => location.pathname === `/builds/${item.id}` });
  const away = !!run && !onOwnPage;
  if (attemptId) {
    if (!attempt) return null;
    const printing = attempt.outcome === null;
    const index = item.attempts.findIndex((a) => a.id === attempt.id);
    const before = item.attempts[index - 1];
    const after = item.attempts[index + 1];
    return (
      <Sheet
        open={open}
        onOpenChange={onOpenChange}
        desktop="panel"
        // A phone's sheet has one height from its first frame: an answer adds its tags under the tiles without moving them.
        tall
        // Away from its build's own page (answering in place, a run) the build leads, with its picture, so each print
        // reads as another at a glance; on the build's page it is "Attempt N" under the build's name, as before.
        title={away || together ? itemName(item).text : `Attempt ${attempt.number}`}
        titleMark={
          away && !together ? (
            <CoverPicture
              small
              cover={printCoverOf(item, attempt)}
              glyph={<BuildsIcon size={18} aria-hidden />}
              inset="p-0"
              className="size-11 shrink-0 rounded-md"
            />
          ) : undefined
        }
        // The build's name, as the new attempt's sheet says it: when it printed is the when line's to say.
        description={
          together
            ? `${together.count} of the same`
            : away
              ? [
                  `Attempt ${attempt.number}`,
                  attempt.endedAt !== null ? lowerFirst(offTheBedLabel(attempt.endedAt)) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")
              : [item.title, printing && attempt.endedAt !== null ? lowerFirst(offTheBedLabel(attempt.endedAt)) : ""]
                  .filter(Boolean)
                  .join(" · ") || undefined
        }
        headerActions={
          <>
            {onStep && item.attempts.length > 1 && (
              <>
                <IconButton
                  icon={PreviousIcon}
                  label="Previous attempt"
                  size="sm"
                  disabled={!before}
                  onClick={() => before && onStep(before.id)}
                />
                <IconButton
                  icon={NextIcon}
                  label="Next attempt"
                  size="sm"
                  disabled={!after}
                  onClick={() => after && onStep(after.id)}
                />
              </>
            )}
            <span ref={setMenuHost} className="contents" />
          </>
        }
        footer={<div ref={setFooterHost} className="contents" />}
      >
        {/* Crossfades between attempts over duration.fast (half out, half in; none with reduced motion). The
            one leaving saves what was typed as it goes: autosave makes stepping away mid-edit safe. */}
        <AnimatePresence mode="wait" initial={false}>
          <Step key={together ? `together:${attempt.id}` : attempt.id} reduce={!!reduce} fill={!!together}>
            {/* A finish queued on this device remounts it, so it starts again from the finished attempt rather than autosaving its draft. */}
            {together ? (
              together.body(footerHost)
            ) : (
              <EditAttempt
                key={`${attempt.id}${attempt.finishQueued ? ":queued" : ""}`}
                item={item}
                attempt={attempt}
                open={open}
                onOpenChange={onOpenChange}
                initialOutcome={initialOutcome}
                incomingFile={incomingFile}
                run={run}
                footerHost={footerHost}
                menuHost={menuHost}
                // The printer's question, with the outcome and right above it (the sheet's foot on a phone, in the
                // thumb's reach): answering the outcome leaves it be, and a move takes the sheet along to the build the
                // print went to, which opens it again there.
                ask={
                  asksWhichBuild(item, attempt) && (
                    <Suspense fallback={<div aria-hidden className="bg-ink/4 h-12 rounded-md" />}>
                      <PrintPlace
                        item={item}
                        attempt={attempt}
                        where="sheet"
                        // In a run the sheet stays where it is (it finds its print in the build it moved to), and the move's
                        // own rule follows the print when the page behind is the build that went with it.
                        follow={
                          run
                            ? undefined
                            : (buildId, fromGoes) =>
                                void navigate({
                                  to: "/builds/$buildId",
                                  params: { buildId },
                                  search: { attempt: attempt.id, finish: "open" },
                                  // Taking the place of the page of a build that went with its print: back must not
                                  // lead to it.
                                  replace: fromGoes && window.location.pathname === `/builds/${item.id}`,
                                })
                        }
                      />
                    </Suspense>
                  )
                }
              />
            )}
          </Step>
        </AnimatePresence>
      </Sheet>
    );
  }
  return (
    <LogAttempt
      item={item}
      open={open}
      onOpenChange={onOpenChange}
      initialOutcome={initialOutcome}
      incomingFile={incomingFile}
    />
  );
}
