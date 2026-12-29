import { asksWhichBuild, OUTCOME_LABELS, OUTCOMES, type Outcome } from "@shared/attempts";
import { lazy, Suspense, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/Button";
import { CoverPicture } from "@/components/ui/CoverPicture";
import { BuildsIcon } from "@/components/ui/icons";
import { PickPicture } from "@/components/ui/PickPicture";
import type { SaveState } from "@/components/ui/SaveStatus";
import { cn } from "@/lib/cn";
import type { AttemptView, ItemView } from "@/lib/items";
import { printCoverOf } from "@/lib/previews";
import { RunFooter } from "./attempt-sheet/RunFooter";
import { OutcomePicker } from "./Outcome";

const PrintPlace = lazy(() => import("./print-place-lazy").then((entry) => entry.loadPrintPlace()));

export interface TogetherPrint {
  item: ItemView;
  attempt: AttemptView;
  /** Taken out: answered on its own, later in the run. */
  out: boolean;
}

/** "these 3", or "this one" once the others are taken out. */
const these = (count: number) => (count === 1 ? "this one" : `these ${count}`);

/**
 * The step of a run for prints that are the same print (decision 0110): their frames, and one tap on an outcome
 * answers all of them. A tap on a picture takes that print out, before the answer or after it. There is no note,
 * reason or photo here: words belong to one print, and it gets its own sheet for them.
 */
export function AnswerTogether({
  prints,
  picked,
  onPick,
  onToggle,
  onUndo,
  more,
  offline,
  locked,
  status,
  stepped,
  onDone,
  footerHost,
}: {
  prints: TogetherPrint[];
  picked: Outcome | null;
  onPick: (outcome: Outcome) => void;
  onToggle: (attemptId: string) => void;
  onUndo: () => void;
  /** Prints still waiting after this step, the ones taken out of it among them. */
  more: number;
  /** No connection: the answers go with the button, to be sent later. */
  offline: boolean;
  /** No connection, and the answer is saved already: only for reading until it is back. */
  locked: boolean;
  status: SaveState;
  stepped: boolean;
  onDone: () => void;
  footerHost: HTMLElement | null;
}) {
  const included = prints.filter((print) => !print.out).length;
  const asking = prints.find((print) => !print.out && asksWhichBuild(print.item, print.attempt));
  // A tap or key meant for the step before must not answer this one, or leave it.
  const arrivedAt = useRef(performance.now());
  const tooSoon = () => stepped && performance.now() - arrivedAt.current < 300;
  const host = useRef<HTMLDivElement>(null);
  // As a print's own step does: the keyboard goes on, 1/2/3 and ⌘/Ctrl+Enter without a tap.
  useEffect(() => {
    host.current?.querySelector<HTMLElement>('[role="radio"]')?.focus({ preventScroll: true });
  }, []);
  const done = () => {
    if (!tooSoon()) onDone();
  };
  const footer = (
    <RunFooter
      more={more}
      answered={!!picked && included > 0}
      quiet={!picked || !included}
      label={
        offline && !locked && picked && included
          ? `Finish ${included} ${included === 1 ? "print" : "prints"}`
          : undefined
      }
      // Locked, it says why the controls are dim, rather than "Saved".
      status={locked ? "waiting" : status}
      statusLabels={
        locked
          ? { waiting: status === "waiting" ? "Your last change saves when online" : "Read-only while offline" }
          : undefined
      }
      onDone={done}
    />
  );
  return (
    <>
      {footerHost && createPortal(footer, footerHost)}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: key shortcuts for the step's controls, not a control. */}
      <div
        ref={host}
        className="flex min-h-full flex-col gap-5 max-md:pb-2"
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            if (!event.repeat) done();
            return;
          }
          if (event.metaKey || event.ctrlKey || event.altKey || !OUTCOMES[Number(event.key) - 1]) return;
          const radios = event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]');
          event.preventDefault();
          radios[Number(event.key) - 1]?.focus();
          radios[Number(event.key) - 1]?.click();
        }}
      >
        <fieldset disabled={locked} className="flex flex-col gap-2.5">
          {/* Large, two across; from five prints on three, so the question stays in view. */}
          <div className={cn("grid gap-2.5", prints.length > 4 ? "grid-cols-3" : "grid-cols-2")}>
            {prints.map(({ item, attempt, out }) => (
              <PickPicture
                key={attempt.id}
                label={`Attempt ${attempt.number}`}
                caption={`Attempt ${attempt.number}`}
                outWords="On its own"
                out={out}
                onToggle={() => onToggle(attempt.id)}
                picture={
                  <CoverPicture
                    cover={printCoverOf(item, attempt)}
                    glyph={<BuildsIcon size={22} aria-hidden />}
                    inset="p-0"
                  />
                }
              />
            ))}
          </div>
          <p className="text-small text-ink-faint px-0.5">One went differently? Tap its picture.</p>
        </fieldset>
        {/* On a phone at the foot of the sheet, under the thumb, wherever the pictures end. */}
        <div className="flex flex-col gap-3 max-md:mt-auto">
          {asking && (
            <Suspense fallback={<div aria-hidden className="bg-ink/4 h-12 rounded-md" />}>
              <PrintPlace item={asking.item} attempt={asking.attempt} where="sheet" />
            </Suspense>
          )}
          <p className="text-body text-ink px-0.5 font-semibold">
            {included ? `How did ${these(included)} go?` : "Each on its own, then."}
          </p>
          <fieldset disabled={locked} className="contents">
            <OutcomePicker
              value={included ? picked : null}
              onChange={(outcome) => {
                if (included && !tooSoon()) onPick(outcome);
              }}
            />
          </fieldset>
          {/* Its room is kept, so nothing moves as the answer lands. */}
          <div className="flex min-h-8 items-center justify-between gap-3 px-0.5">
            {picked && included > 0 && (
              <>
                <p className="text-small text-ink-soft" role="status">
                  {included} marked {OUTCOME_LABELS[picked]}
                </p>
                <Button variant="quiet" size="sm" disabled={locked} onClick={onUndo}>
                  Undo
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
