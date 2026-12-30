import type { Person } from "@shared/api";
import { tagLabel } from "@shared/attempts";
import { fullTime, relativeTime } from "@shared/time";
import { m } from "motion/react";
import { forwardRef, type KeyboardEvent } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { ChangeLine } from "@/components/ui/ChangeLine";
import { ExpandIcon } from "@/components/ui/icons";
import { OpenLarge, openLarge } from "@/components/ui/OpenLarge";
import { Photo } from "@/components/ui/Photo";
import { rowHover, rowSelected } from "@/components/ui/PhotoRow";
import { PrinterMark } from "@/components/ui/PrinterMark";
import { TimeText } from "@/components/ui/TimeText";
import { useAfterFirstPaint } from "@/lib/after-paint";
import { changesOf } from "@/lib/attempt-diff";
import { cn } from "@/lib/cn";
import type { AttemptView, PhotoView } from "@/lib/items";
import { spring } from "@/lib/motion";
import { fileThumbSrc, photoSrc } from "@/lib/previews";
import { useTagOptions } from "@/lib/tag-options";
import { attemptLarge } from "./AttemptEntry";
import { AttemptMenu } from "./AttemptMenu";
import { OutcomeChip, outcomeDots, outcomeIcons, stepOf } from "./Outcome";
import { PlateThumb } from "./SlicerFile";

interface AttemptRowProps {
  attempt: AttemptView;
  photos: PhotoView[];
  person?: Person;
  /** Picked by the arrow keys (J/K) or focused: drawn as the picked row. */
  selected?: boolean;
  /** The oldest attempt: the story's thread stops at its dot. */
  last?: boolean;
  /** Opens the row in place into the attempt's full card. */
  onExpand: () => void;
  /** The card's "…" menu, here too: compare it with the attempt before, keep it as a recipe, move it. */
  onCompare?: () => void;
  onSaveRecipe?: () => void;
  onMove?: () => void;
}

/**
 * An earlier attempt in a build's story, folded to one compact row on the same thread as the cards: its picture (which
 * opens large), how it went, its number and when, the one line that matters (its note, else what went wrong, else what
 * worked) and what it changed from the attempt before. A tap, a click, Enter or Space opens it in place into the full
 * card (`AttemptEntry`). The newest attempt, a print still on the bed and one the printer asks about stay cards.
 */
export const AttemptRow = forwardRef<HTMLLIElement, AttemptRowProps>(function AttemptRow(
  { attempt, photos, person, selected, last, onExpand, onCompare, onSaveRecipe, onMove },
  ref,
) {
  const failureOptions = useTagOptions("failure");
  const successOptions = useTagOptions("success");
  const step = stepOf(attempt);
  const [lead] = photos;
  const outcome = attempt.outcome ?? "failed";
  const Icon = outcomeIcons[outcome];
  // The one line that matters: what someone wrote, else what went wrong, else what worked. The short reasons first, so
  // that only a sentence is ever cut.
  const named = (labels: string[]) => labels.sort((a, b) => Number(a.length > 30) - Number(b.length > 30)).join(" · ");
  const line = attempt.note.trim()
    ? attempt.note.trim()
    : attempt.failureTags.length
      ? named(attempt.failureTags.map((slug) => tagLabel("failure", slug, failureOptions)))
      : attempt.successNotes.length
        ? named(attempt.successNotes.map((slug) => tagLabel("success", slug, successOptions)))
        : null;
  // Enter opens the row here, before the page's Enter (open the picked attempt's sheet) can take it.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    onExpand();
  };
  const when = (
    <time dateTime={new Date(attempt.printedAt).toISOString()} title={fullTime(attempt.printedAt)}>
      <TimeText time={attempt.printedAt} />
    </time>
  );

  const changes = changesOf(attempt);
  // Entries slide when the story changes, not in the frame the page opens in (its measuring costs a forced layout).
  const settled = useAfterFirstPaint();

  return (
    <m.li
      ref={ref}
      layout={settled ? "position" : false}
      transition={spring.gentle}
      className="relative flex list-none gap-3.5 md:gap-4"
      aria-current={selected || undefined}
      data-attempt-id={attempt.id}
      data-attempt-row=""
    >
      {/* The story's thread, its dot on the chip's line as the card's is, so it stays put when the row opens. */}
      <div className="relative flex w-3 shrink-0 justify-center" aria-hidden>
        <span className={cn("bg-ink/10 absolute top-0 w-0.5", last ? "h-6" : "bottom-0")} />
        <span className={cn("ring-paper relative mt-5 size-3 rounded-full ring-4", outcomeDots[step])} />
      </div>

      <div className="min-w-0 flex-1 pb-2 md:pb-3">
        <div className={cn("duration-fast relative rounded-lg transition-colors", selected ? rowSelected : rowHover)}>
          <button
            type="button"
            onClick={onExpand}
            onKeyDown={onKeyDown}
            aria-expanded={false}
            aria-label={`Attempt ${attempt.number}: ${attempt.outcome ?? "no answer"}. Expand`}
            className="pressable focus-ring absolute inset-0 z-0 rounded-lg"
          />
          <div className="pointer-events-none relative flex items-start gap-3.5 px-3.5 pt-3 pb-2 md:gap-4 md:px-4">
            {lead ? (
              <OpenLarge
                label={
                  photos.length > 1
                    ? `Open attempt ${attempt.number}'s pictures large`
                    : `Open attempt ${attempt.number}'s picture large`
                }
                className="pointer-events-auto relative z-10 size-12 shrink-0 rounded-md md:size-16 lg:max-xl:size-12"
                data-photo-id={lead.id}
                onClick={(event) => openLarge(event, attemptLarge(attempt, photos, person, 0))}
              >
                <Photo src={photoSrc(lead.id, "thumb")} alt="" color={lead.color || undefined} className="size-full" />
                {photos.length > 1 && (
                  <span className="bg-veil text-on-veil text-caption tabular rounded-pill absolute right-1 bottom-1 px-1.5 leading-5 font-semibold">
                    +{photos.length - 1}
                  </span>
                )}
              </OpenLarge>
            ) : attempt.file?.hasThumb ? (
              // No photo, but the plate it printed: the slicer's picture of it.
              <PlateThumb src={fileThumbSrc(attempt.file)} alt="" className="size-12 md:size-16 lg:max-xl:size-12" />
            ) : (
              <span
                aria-hidden
                // Neutral: the chip and the thread's dot already say how it went, and a row stays quieter than the card.
                className="bg-ink/4 text-ink-faint flex size-12 shrink-0 items-center justify-center rounded-md md:size-16 lg:max-xl:size-12"
              >
                <Icon size={22} weight="bold" />
              </span>
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-1 py-0.5">
              <div className="flex items-center gap-1.5 md:gap-2.5 lg:max-xl:gap-1.5">
                <OutcomeChip outcome={attempt.outcome} />
                {/* It opens: the caret the card's name has, pointing down. Where a small phone has no room for it, it
                  wraps out of sight ("Spaghetti Attempt 12" at 360). Beside the photo on a small laptop the row is a phone's. */}
                <h3 className="text-body text-ink flex h-6 min-w-0 flex-wrap items-center gap-x-1 overflow-hidden font-sans font-semibold whitespace-nowrap md:gap-x-1.5 md:max-lg:shrink-0 xl:shrink-0">
                  Attempt {attempt.number}
                  <span className="flex h-6 items-center">
                    <ExpandIcon size={16} aria-hidden className="text-ink-faint" />
                  </span>
                </h3>
                {/* Who printed it and when, where the card has them on desktop; a phone's row has room for neither (when goes under). */}
                <span className="text-small text-ink-faint ml-auto flex min-w-0 items-center gap-2 whitespace-nowrap max-md:hidden lg:max-xl:hidden">
                  <span className="hidden min-w-0 truncate xl:inline">{when}</span>
                  <span className="hidden md:flex">
                    {attempt.fromPrinter ? (
                      <PrinterMark size="xs" decorative />
                    ) : (
                      person && <Avatar person={person} size="xs" />
                    )}
                  </span>
                </span>
                {/* Above the row's button, so it works. On a phone its own padding hangs over the row's. */}
                <span className="pointer-events-auto relative z-10 -my-1.5 flex shrink-0 max-md:-mr-4 max-md:ml-auto lg:max-xl:-mr-4 lg:max-xl:ml-auto">
                  <AttemptMenu
                    number={attempt.number}
                    onCompare={onCompare}
                    onSaveRecipe={onSaveRecipe}
                    onMove={onMove}
                    changed={changes.length > 0}
                  />
                </span>
              </div>
              {/* In the card's order: what it changed, then the words. */}
              <ChangeLine changes={changes} label={`Changed since attempt ${attempt.number - 1}: `} />
              {/* Below xl when starts this line (the first has no room for it). A phone's row, and one beside the photo on a
                small laptop, give the note three lines. */}
              <p
                className={cn(
                  "text-small line-clamp-3 min-w-0 text-pretty break-words md:line-clamp-1 lg:max-xl:line-clamp-3",
                  !line && "xl:hidden",
                )}
              >
                <span className="text-ink-faint xl:hidden">
                  {when}
                  {line && " · "}
                </span>
                {line && <span className="text-ink-soft">{line}</span>}
              </p>
            </div>
          </div>
        </div>
      </div>
    </m.li>
  );
});
