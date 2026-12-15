import { useRef } from "react";
import { CoverPicture } from "@/components/ui/CoverPicture";
import { ArrowRightIcon, BuildsIcon } from "@/components/ui/icons";
import { afterPaint } from "@/lib/after-paint";
import { useAnswerHere, waitingRun } from "@/lib/answer-here";
import { cn } from "@/lib/cn";
import type { AttemptView, ItemView } from "@/lib/items";
import { printCoverOf } from "@/lib/previews";

/** The pictures in the stack: more than this and the count says the rest. */
const STACK = 4;

interface ToAnswerRowProps {
  /** The prints off the bed that nobody has answered (`printingAttempts`, any order: the oldest comes first here). */
  prints: Array<{ item: ItemView; attempt: AttemptView }>;
  className?: string;
}

/**
 * The prints waiting for "how did it go?" as one row, for a phone's lists: "3 prints to answer" with the prints' own
 * pictures as a small overlapping stack. One tap opens the answer sheet on the print that came off the printer first,
 * and the sheet walks the rest (decision 0086). A print is a picture and a name here, never a card of its own, so a
 * run of six after a long evening is one line, not two screens. Nothing is drawn with none waiting.
 */
export function ToAnswerRow({ prints, className }: ToAnswerRowProps) {
  const answerHere = useAnswerHere();
  const opening = useRef(false);
  const ids = waitingRun(prints, []);
  const ordered = ids.flatMap((id) => prints.filter(({ attempt }) => attempt.id === id));
  const first = ordered[0];
  if (!first) return null;
  const count = ordered.length;
  // The prints with a picture of their own lead the stack (the sheet still opens on the oldest), so a real photo is
  // never buried under placeholder tiles.
  const covers = ordered.map((print) => ({ ...print, cover: printCoverOf(print.item, print.attempt) }));
  const shown = [
    ...covers.filter(({ cover }) => cover.kind !== "note"),
    ...covers.filter(({ cover }) => cover.kind === "note"),
  ].slice(0, STACK);
  return (
    <button
      type="button"
      onClick={() => {
        // The sheet opens after the tap's own paint (as the bed card's does): drawn in the same task, the press
        // waited ~150 ms for the sheet's first render on a phone.
        if (opening.current) return;
        opening.current = true;
        afterPaint(() => {
          answerHere(first.attempt.id, null, first.item.id);
          opening.current = false;
        });
      }}
      className={cn(
        "bg-cream shadow-soft hover:shadow-raised pressable focus-ring flex min-h-16 w-full items-center gap-3 rounded-lg p-2.5 text-left",
        className,
      )}
    >
      <span className="relative flex shrink-0 items-center" aria-hidden>
        {shown.map(({ attempt, cover }, index) => (
          <span
            key={attempt.id}
            className={cn("bg-cream relative shrink-0 rounded-md", index > 0 && "-ml-4")}
            style={{ zIndex: STACK - index }}
          >
            <CoverPicture
              small
              cover={cover}
              glyph={<BuildsIcon size={18} aria-hidden />}
              inset="p-0"
              className="ring-cream size-12 rounded-md ring-2"
            />
          </span>
        ))}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body text-ink font-semibold">
          {count} {count === 1 ? "print" : "prints"} to answer
        </span>
        <span className="text-caption text-ink-faint truncate">How did they go?</span>
      </span>
      <ArrowRightIcon size={16} className="text-ink-faint shrink-0" aria-hidden />
    </button>
  );
}
