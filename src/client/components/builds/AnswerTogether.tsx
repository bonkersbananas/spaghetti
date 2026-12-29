import { asksWhichBuild, OUTCOME_LABELS, type Outcome } from "@shared/attempts";
import { clockTime } from "@shared/time";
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
import { answerByKey, fromElsewhere } from "./attempt-sheet/AttemptFields";
import { RunFooter } from "./attempt-sheet/RunFooter";
import { OutcomePicker, outcomeIcons, selectedStyles } from "./Outcome";

const PrintPlace = lazy(() => import("./print-place-lazy").then((entry) => entry.loadPrintPlace()));

export interface TogetherPrint {
  item: ItemView;
  attempt: AttemptView;
  /** Taken out: answered on its own, later in the run. */
  out: boolean;
  /** Answered elsewhere since the step began: it keeps its place, and says so. */
  gone: boolean;
}

/** "these 3", or "this one" once the others are taken out. */
const these = (count: number) => (count === 1 ? "this one" : `these ${count}`);

/** When each came off the bed, which tells boxes on a table apart; with the day when they are not one day's. */
function offTimes(prints: TogetherPrint[]): string[] {
  const at = prints.map(({ attempt }) => new Date(attempt.endedAt ?? attempt.printedAt));
  const days = new Set(at.map((time) => time.toDateString()));
  return at.map((time) => {
    const clock = clockTime(time.getTime());
    if (days.size === 1 || time.toDateString() === new Date().toDateString()) return clock;
    return `${time.toLocaleDateString("en-US", { weekday: "short" })} ${clock}`;
  });
}

/**
 * How many columns of twelve each picture takes: rows of two, three or (from seven on) four, so no row has a hole and
 * the pictures are as large as leaves the question in view.
 */
function spans(count: number): string[] {
  const rows = Math.ceil(count / (count === 4 ? 2 : count <= 6 ? 3 : 4));
  return Array.from({ length: rows }, (_, row) => {
    const inRow = Math.floor(count / rows) + (row < count % rows ? 1 : 0);
    return Array<string>(inRow).fill(inRow === 2 ? "col-span-6" : inRow === 3 ? "col-span-4" : "col-span-3");
  }).flat();
}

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
  const included = prints.filter((print) => !print.out && !print.gone).length;
  const asking = prints.find((print) => !print.out && !print.gone && asksWhichBuild(print.item, print.attempt));
  const times = offTimes(prints);
  const widths = spans(prints.length);
  const mark = picked
    ? { icon: outcomeIcons[picked], className: cn(selectedStyles[picked], "ring-2 ring-inset") }
    : undefined;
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
          if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return answerByKey(event);
          if (fromElsewhere(event)) return;
          event.preventDefault();
          if (!event.repeat) done();
        }}
      >
        <fieldset disabled={locked} className="flex flex-col gap-2.5">
          <div className="grid grid-cols-12 gap-2.5">
            {prints.map(({ item, attempt, out, gone }, index) => (
              <PickPicture
                key={attempt.id}
                className={widths[index]}
                label={`Attempt ${attempt.number}`}
                caption={times[index] ?? ""}
                outWords={gone ? "Answered already" : out ? "On its own" : undefined}
                disabled={gone}
                mark={mark}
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
          <p className="text-small text-ink-faint px-0.5">One went differently, or needs a word? Tap its picture.</p>
        </fieldset>
        {/* On a phone at the foot of the sheet, under the thumb, wherever the pictures end. */}
        <div className="flex flex-col gap-3 max-md:mt-auto">
          {asking && (
            <Suspense fallback={<div aria-hidden className="bg-ink/4 h-12 rounded-md" />}>
              <PrintPlace item={asking.item} attempt={asking.attempt} where="sheet" />
            </Suspense>
          )}
          <p className="text-body text-ink px-0.5 font-semibold">
            {included
              ? `How did ${these(included)} go?`
              : prints.every((print) => print.gone)
                ? "Answered already."
                : "Each on its own, then."}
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
