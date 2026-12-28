import type { Person } from "@shared/api";
import { asksWhichBuild, creditedTo, type Outcome } from "@shared/attempts";
import { attemptPartsLabel } from "@shared/parts";
import { isOffTheBed } from "@shared/print-progress";
import { Link } from "@tanstack/react-router";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { Fragment, lazy, Suspense, useRef, useState } from "react";
import { AutoHeight } from "@/components/ui/AutoHeight";
import { Avatar, ViaText } from "@/components/ui/Avatar";
import { Button, IconButton } from "@/components/ui/Button";
import { UnreadBadge } from "@/components/ui/Card";
import { CoverPicture } from "@/components/ui/CoverPicture";
import { CutName } from "@/components/ui/CutName";
import { BuildsIcon, CameraIcon } from "@/components/ui/icons";
import { MetaList } from "@/components/ui/MetaList";
import { PrintProgress } from "@/components/ui/PrintProgress";
import { Swatch } from "@/components/ui/Swatch";
import { afterPaint } from "@/lib/after-paint";
import { useAnswerHere } from "@/lib/answer-here";
import { useCapture } from "@/lib/capture";
import { cn } from "@/lib/cn";
import { useHasCamera } from "@/lib/has-camera";
import { itemName } from "@/lib/item-name";
import { type AttemptView, addPhotosToItem, type ItemView } from "@/lib/items";
import { duration, ease } from "@/lib/motion";
import { takePicked } from "@/lib/picked";
import { printCoverOf } from "@/lib/previews";
import { usePrintProgress } from "@/lib/print-progress";
import { useReadOnly } from "@/lib/read-only";
import { useIsDesktop } from "@/lib/use-media-query";
import { OffTheBed } from "./OffTheBed";
import { OutcomeChip, OutcomePicker } from "./Outcome";
import { PhotoReadNote } from "./PhotoReadNote";

// Which build a print the printer filed belongs to (decision 0076): its code comes only with such a print.
const PrintPlace = lazy(() => import("./print-place-lazy").then((entry) => entry.loadPrintPlace()));
const PrinterBy = lazy(() => import("./print-place-lazy").then((entry) => entry.loadPrinterBy()));

interface PrintingCardProps {
  item: ItemView;
  /** The attempt that is on the bed (its outcome is null). */
  attempt: AttemptView;
  /** Who started it. */
  person?: Person;
  via?: string;
  /**
   * Phones only: a small square picture beside the name instead of the big one on top, for the prints after
   * the first on Today (so three prints don't push the rest two screens down) and for every print in the Journal's
   * Now block. Desktop is unchanged.
   */
  compact?: boolean;
  /**
   * Phones only, with `compact`: the picture leads instead of the small square: wide (16:10, or 2:1 as "short" when several prints share the screen) with the Printing badge over
   * it, then the name, the time left and one row of actions, every card the same height. The Journal's Now block.
   */
  lead?: "wide" | "short";
  /**
   * Phones only, with `compact`: one card of the Journal's sideways row of prints (Now). Each part keeps to one line
   * (under a picture the name; "11:45 AM · how did it go?" beside the "Off the bed" badge; the attempt and its spools;
   * "Which build?" and "Keep it as its own"), and Claude's reason is left for the sheet, so the cards side by side come
   * out about as tall and each ends where its own words end, rather than one leaving a block of blank beside a taller
   * neighbour.
   */
  inRow?: boolean;
  /**
   * From `lg`: `row` (Today's column: the picture on two fifths, the text beside it), `half` (one print on the
   * Builds list: the picture beside the words, on half the card from xl at 4:3, the largest picture of any count), or the picture on top for prints side by side, `wide` (two
   * across, 16:9) or `stack` (three across, 4:3), so the focal cards' pictures are never smaller than the grid's below.
   */
  desktop?: "row" | "half" | "wide" | "stack";
  /**
   * The other person's unread comments, on the picture's corner as the grid's cards show them: Builds only. Today and
   * the Journal's Now say them in their own comment line under the prints, so their cards don't repeat it.
   */
  unread?: number;
}

/** The spools on one line: the first with its swatch, and "+N" for the others (their names are on the build). */
function FilamentGlance({ filaments }: { filaments: NonNullable<AttemptView["settings"]["filaments"]> }) {
  const [first, ...rest] = filaments;
  if (!first) return null;
  const name = (filament: typeof first) => [filament.colorName, filament.type].filter(Boolean).join(" ") || "Filament";
  const more = rest.length > 0 ? ` +${rest.length}` : "";
  return (
    <span className="tabular flex min-w-0 items-center gap-1.5 font-medium" title={filaments.map(name).join(", ")}>
      {first.colorHex && <Swatch color={first.colorHex} />}
      {/* The colour's name gives way, never what it is made of or how many more there are. */}
      <CutName
        keep={(first.colorName ? (first.type ?? "") : "") + more}
        draw={(words) => {
          const end = words.length - (words.endsWith(more) ? more.length : 0);
          return (
            <>
              {words.slice(0, end)}
              <span className="text-ink-faint font-normal">{words.slice(end)}</span>
            </>
          );
        }}
      >
        {name(first) + more}
      </CutName>
    </span>
  );
}

/** What `desktop` changes from `lg`, over the md row. */
const desktopLayouts = {
  // The row's picture takes the height the text gives it (never less than min-h), so a short card ends where its words end.
  row: { card: "", picture: "md:aspect-auto md:min-h-32", head: "", body: "" },
  // One print on the Builds list: the biggest picture of any count, half the card from xl (4:3), two fifths below,
  // never cropped taller than 4:3 by the words (it stays at the top; the camera's frame is 16:9). The card's width is
  // BedCards' (the In progress grid's first three columns at xl), its height the words' or the picture's.
  half: {
    card: "xl:grid-cols-2",
    picture: "md:aspect-4/3 lg:self-start xl:col-span-1",
    head: "xl:col-span-1",
    body: "xl:col-span-1",
  },
  wide: {
    card: "lg:grid-cols-1 lg:grid-rows-[auto_auto_1fr]",
    picture: "md:aspect-4/3 lg:col-span-1 lg:row-span-1 lg:aspect-video",
    head: "lg:col-span-1 lg:px-2 lg:pt-3",
    body: "lg:col-span-1 lg:px-2 lg:pb-2",
  },
  stack: {
    card: "lg:grid-cols-1 lg:grid-rows-[auto_auto_1fr]",
    picture: "md:aspect-4/3 lg:col-span-1 lg:row-span-1",
    head: "lg:col-span-1 lg:px-2 lg:pt-3",
    body: "lg:col-span-1 lg:px-2 lg:pb-2",
  },
} as const;

/** The card's grid on phones, big or compact; from md both are the same row: picture on two fifths, text beside. */
const layouts = {
  big: { card: "grid-cols-1", picture: "aspect-4/3", head: "px-2 pt-2.5", body: "px-2 pt-2.5 pb-2" },
  lead: { card: "grid-cols-1", picture: "aspect-[16/10]", head: "px-2 pt-2.5", body: "px-2 pt-2 pb-1" },
  leadShort: { card: "grid-cols-1", picture: "aspect-2/1", head: "px-2 pt-2", body: "px-2 pt-2 pb-1" },
  compact: {
    card: "grid-cols-[auto_minmax(0,1fr)]",
    picture: "size-20 self-start",
    head: "pr-2 pl-3",
    body: "col-span-2 px-2 pt-2.5 pb-2",
  },
} as const;

/**
 * A print on the bed, big and warm: the build's picture, its name in Fraunces (the one card title that is,
 * because this is the screen's focal point), how far along it is, and one way to log it. The card leads to
 * the build; while it prints, "How did it go?" (the build page's own question and words) goes to the build with
 * the attempt's sheet open. When the print should be done, the button gives way to the outcomes themselves, one
 * tap next to the printer, which open the sheet with that answer chosen.
 */
export function PrintingCard({
  item,
  attempt,
  person,
  via,
  compact = false,
  lead: leadAsked,
  inRow = false,
  desktop = "row",
  unread = 0,
}: PrintingCardProps) {
  // The build's cover, with the plate on the bed first when there is no photo.
  const cover = printCoverOf(item, attempt);
  // A wide lead keeps its picture slot when the print has no picture yet (a calm tile with the build's glyph), so
  // cards side by side in a strip stay the same height.
  const lead = leadAsked;
  const layout = layouts[lead === "wide" ? "lead" : lead === "short" ? "leadShort" : compact ? "compact" : "big"];
  // A small square on a phone (compact without `lead`): too small for words or the state chip.
  const square = compact && !lead;
  const wide = desktopLayouts[desktop];
  // Each time a compact card becomes the big one on a phone (or back), its content is swapped and fades in; from
  // md both layouts are the same row, so nothing is swapped there, and a change of breakpoint never remounts it.
  const isDesktop = useIsDesktop();
  const hasCamera = useHasCamera();
  const swaps = useRef(0);
  const lastCompact = useRef(compact);
  if (lastCompact.current !== compact) {
    lastCompact.current = compact;
    if (!isDesktop) swaps.current += 1;
  }
  const reduce = useReducedMotion();
  const readOnly = useReadOnly(item.pending);
  const offBed = isOffTheBed(attempt);
  // Answered already, but still asking which build it is (Today and the Journal's Now keep it until it is placed):
  // its outcome where the progress would be, and the question.
  const answered = attempt.outcome !== null;
  const progress = usePrintProgress(attempt.id, attempt.printedAt, attempt.settings.estimatedMinutes);
  const due = progress.state === "due";
  const showUnread = unread > 0;
  // Its name is right beside the picture, in Fraunces: a build with only a name shows the glyph, not its name twice.
  // So does a compact card's small square on a phone, too small for words (from md it is the full row).
  const glyph = cover.kind === "note" ? <BuildsIcon size={square ? 28 : lead ? (inRow ? 44 : 28) : 36} /> : undefined;
  const name = itemName(item);
  const partsLabel = attemptPartsLabel(attempt, item.parts);
  const filaments = attempt.settings.filaments ?? [];
  // The printer asks which build this is, or says why it put it in this one.
  const asking = asksWhichBuild(item, attempt);
  const placed = !asking && !!attempt.print?.reasons.length;

  // "Snap this print": on a phone the camera opens at once and the photo lands in the capture sheet already aimed at
  // this print; on desktop (no camera) the sheet opens aimed, ready for a drop or a note.
  const { snapPrint } = useCapture();
  const camera = useRef<HTMLInputElement>(null);
  const aim = { itemId: item.id, attemptId: attempt.id, name: item.title || "the build", number: attempt.number };

  // On a card off the bed the photo goes straight onto this print (and Claude reads it, as "Take photo" did); on a
  // printing card it opens the capture sheet aimed at this print.
  const snapButton = (
    <IconButton
      icon={CameraIcon}
      label="Snap this print"
      variant="soft"
      size="sm"
      onClick={() => (hasCamera ? camera.current?.click() : snapPrint(aim))}
    />
  );
  const snapInput = (
    <input
      ref={camera}
      type="file"
      accept="image/*"
      capture="environment"
      hidden
      data-testid="snap-camera-input"
      onChange={(event) => {
        void takePicked(event.target).then((files) => {
          if (!files.length) return;
          if (offBed) addPhotosToItem(item.id, files, attempt.id);
          else snapPrint(aim, files);
        });
      }}
    />
  );

  // The tap answers in its own frame (the tile picked, the button held), and the build page with its sheet follows
  // after that paint: drawn in the same task, the page held the tap's response back past 100 ms on a phone.
  const [opening, setOpening] = useState<Outcome | "ask" | null>(null);
  // The sheet opens over this screen (decision 0086), not on the build's page; the other prints waiting follow it.
  const answerHere = useAnswerHere();
  const finish = (outcome?: Outcome) => {
    if (opening) return;
    setOpening(outcome ?? "ask");
    afterPaint(() => {
      answerHere(attempt.id, outcome, item.id);
      setOpening(null);
    });
  };
  const picked = opening === "ask" ? null : opening;

  const to = { to: "/builds/$buildId", params: { buildId: item.id }, search: { attempt: attempt.id } } as const;

  return (
    // On Today a compact card that becomes the first turns into the big one: Today's AutoHeight grows the box, and
    // the new layout fades in here (the compact one leaves at once), so nothing slides through anything.
    <article className="bg-cream shadow-soft hover:shadow-raised hover:bg-lifted duration-fast relative h-full rounded-lg p-1.5 transition-shadow has-[a:focus-visible]:shadow-[var(--sg-ring)]">
      {/* One camera input for the whole card, whichever layout it is in: the camera is another app on a phone, and
          the card changing (the print ending, a photo read arriving) meanwhile must not unmount what the photo returns to. */}
      {snapInput}
      <m.div
        key={swaps.current}
        initial={swaps.current > 0 && !reduce ? { opacity: 0 } : false}
        animate={{ opacity: 1, transition: { duration: duration.base } }}
        className={cn(
          "grid md:h-full md:grid-cols-5 md:grid-rows-[auto_1fr]",
          // In Now's row on phones the cards stretch to one height, and the spare room goes to the picture (a taller
          // neighbour makes it a little taller, never a hole between the question and the time): the name, the state
          // and the buttons keep their places under it.
          inRow && "max-md:h-full max-md:grid-rows-[1fr_auto_auto]",
          layout.card,
          wide.card,
        )}
      >
        <div
          className={cn(
            "relative overflow-hidden rounded-md md:col-span-2 md:row-span-2 md:h-auto md:w-full md:self-stretch",
            // A picture with a fixed ratio would sit at the top of a taller row: it is told to fill it.
            // (A picture with a ratio is not stretched across: its width follows its stretched height, so it is told
            // the card's width as well, or a taller neighbour makes it wider than the card.)
            inRow && "max-md:w-full max-md:self-stretch",
            // A big card with only a note keeps a shorter strip on phones: a 4:3 index card would only push the
            // print's state down; the slicer's plate picture (a render, not the result) gets a calmer 16:9.
            // A print with no frame, plate render or photo yet keeps only a short band (picture first is not a large
            // blank), except in Now's sideways row, whose cards share one height.
            lead && !inRow && cover.kind === "note"
              ? "aspect-5/1 max-md:min-h-14"
              : compact || lead
                ? layout.picture
                : cover.kind === "note"
                  ? "aspect-5/2"
                  : cover.kind === "plate"
                    ? "aspect-video"
                    : layout.picture,
            wide.picture,
            // The line of words the card's own photo button used to add is gone: keep the picture as large.
            offBed && desktop === "row" && "md:min-h-60",
          )}
        >
          {/* From md the picture is laid over the frame, not in it, so a tall picture (a square plate render) never
              sets the card's height: the frame takes it from the text. */}
          <div className="size-full md:absolute md:inset-0">
            {/* No picture yet: a calm tile with the build's glyph, never its note (cut off in a frame) or another print's photo. */}
            <CoverPicture
              cover={cover}
              // A compact card's square on a phone is too small to carry it; from md it is the full row's picture. An
              // unread badge takes the corner, as on the grid's cards.
              label={showUnread ? false : square || lead ? "md" : true}
              glyph={glyph}
              inset={square ? "p-1 md:p-3" : "p-3"}
              className="size-full"
            />
          </div>
          {/* The picture and the name lead to the build, each with its own area; the progress below has its own, so
              nothing presses through a button. This one is for the pointer only: the name's link is the stop for the keyboard. */}
          <Link {...to} tabIndex={-1} aria-hidden className="absolute inset-0 z-10" />
          {showUnread && (
            <span
              className={cn(
                "pointer-events-none absolute z-20",
                square ? "top-1.5 left-1.5 md:top-2 md:left-2" : "top-2 left-2",
              )}
            >
              <UnreadBadge count={unread} />
            </span>
          )}
          {/* On a compact card the words under it say the same, and a chip would cover the small picture. Off the bed
              the line beside the picture says so ("Off the bed at 10:42 · how did it go?"), so it isn't said twice. */}
          {!offBed && !answered && (
            <OutcomeChip
              outcome={null}
              onPhoto
              className={cn(
                "shadow-soft pointer-events-none absolute bottom-2 left-2 z-20",
                // Under "Now" the bar already says it is printing: the badge shows only on a state that differs.
                (square || lead) && "max-md:hidden",
              )}
            />
          )}
          {/* One rule for the chip on the picture: it says only what the line under it doesn't. An answered print says its
              answer here (the words under it are only the question); a print off the bed says "Off the bed at 7:04 AM"
              below, so no chip, except in Now's row, whose line is only the time ("7:04 AM · how did it go?"). */}
          {answered && lead && (
            <OutcomeChip
              outcome={attempt.outcome}
              className="shadow-soft pointer-events-none absolute bottom-2 left-2 z-20 md:hidden"
            />
          )}
          {offBed && lead && inRow && (
            <OutcomeChip
              outcome={null}
              offTheBed
              onPhoto
              className="shadow-soft pointer-events-none absolute bottom-2 left-2 z-20 md:hidden"
            />
          )}
        </div>
        <div
          className={cn(
            "pointer-events-none relative flex min-w-0 flex-col md:col-span-3 md:px-4 md:pt-3",
            compact ? "gap-1.5 md:gap-2.5" : "gap-2.5",
            layout.head,
            wide.head,
          )}
        >
          <Link
            {...to}
            className="pointer-events-auto absolute inset-0 z-0 rounded-lg shadow-none outline-none focus-visible:shadow-none"
          >
            <span className="sr-only">
              {name.text}, attempt {attempt.number}
              {partsLabel ? `, ${partsLabel}` : ""}
            </span>
          </Link>
          <div className="flex items-start gap-3">
            <h3
              className={cn(
                "font-display text-ink min-w-0 flex-1 break-words",
                // A MakerWorld-length name gets a third or fourth line (on a tablet, whose column is narrow, any long one a third), so it is not cut with room beneath.
                name.text.length > 96
                  ? "line-clamp-4"
                  : name.text.length > 72
                    ? "line-clamp-3"
                    : "line-clamp-2 md:max-lg:line-clamp-3",
                compact ? "text-lead md:text-title" : "text-title",
              )}
            >
              {name.text}
            </h3>
            {!attempt.fromPrinter && person && (
              <span className="mt-1.5 flex shrink-0 items-center gap-2">
                <ViaText name={via} person={person?.name} className="hidden md:inline" />
                <Avatar person={person} size="xs" via={via} />
              </span>
            )}
          </div>
          {/* The attempt, the spools and (for the printer's own prints) "From the printer" on one wrapping line: the
              title keeps the whole row beside the picture, and the mark follows its words. */}
          <MetaList className="text-small text-ink-faint">
            <span className="whitespace-nowrap">Attempt {attempt.number}</span>
            {partsLabel && <span>{partsLabel}</span>}
            {filaments.length > 0 && <FilamentGlance filaments={filaments} />}
            {attempt.fromPrinter && (
              // The printer's, not whoever paired the bridge; a tap says who started it (decision 0076).
              <Suspense fallback={<span aria-hidden className="inline-block min-h-6 w-24" />}>
                <PrinterBy
                  attempt={attempt}
                  person={person}
                  itemId={item.id}
                  readOnly={readOnly}
                  words="always"
                  className="pointer-events-auto z-10"
                />
              </Suspense>
            )}
          </MetaList>
          {placed && (
            <Suspense fallback={null}>
              <PrintPlace item={item} attempt={attempt} where="card" className="pointer-events-auto relative z-10" />
            </Suspense>
          )}
        </div>
        <div
          className={cn(
            "pointer-events-none relative flex min-w-0 flex-col gap-2.5 md:col-span-3 md:px-4 md:pt-2.5 md:pb-3",
            layout.body,
            wide.body,
          )}
        >
          {/* "Is this Herb planter?" right above "How did it go?": both answered standing at the printer. Its room is
              kept while its code comes (the size of its line), so the card doesn't jump. */}
          {asking && (
            <Suspense
              // In Now's row the question is its buttons alone, so its place is a button tall: a taller one stretched
              // every card in the row for a moment.
              fallback={<div aria-hidden className={cn("bg-ink/4 rounded-md", inRow ? "h-8 md:h-12" : "h-12")} />}
            >
              <PrintPlace item={item} attempt={attempt} where="card" brief={inRow} className="pointer-events-auto" />
            </Suspense>
          )}
          {answered ? (
            // The outcome is in: only which build is left, and the question above says it.
            <OutcomeChip
              outcome={attempt.outcome}
              className={cn("self-start md:mt-auto", lead && "max-md:hidden", inRow && "max-md:mt-auto")}
            />
          ) : offBed && attempt.endedAt !== null ? (
            // The printer says it stopped: no bar to draw, only the calm question and the three answers.
            <OffTheBed
              endedAt={attempt.endedAt}
              onPick={(outcome) => finish(outcome)}
              picked={picked}
              photoRead={attempt.photoRead}
              withTags={false}
              flat
              brief={inRow && !!lead}
              reasonHidden={inRow}
              // Offline a saved build can't be changed (decision 0005), as in the attempt sheet: no photo then.
              snap={readOnly ? undefined : snapButton}
              className={cn(
                "pointer-events-auto",
                // The answer row follows the card's words, whatever its height: a card stretched to a taller neighbour
                // keeps its spare room at the foot, not between the question and the buttons (grid cards).
                desktop === "row" && "md:mt-auto",
                desktop === "half" && "md:mt-3 lg:mt-auto",
                (desktop === "wide" || desktop === "stack") && "md:mt-3 lg:mt-0",
                inRow && "max-md:mt-auto",
              )}
            />
          ) : (
            <>
              {/* At the card's foot, so cards side by side have their "How did it go?" buttons on one line. */}
              <div className={cn("flex flex-col gap-1.5 md:mt-auto", inRow && "max-md:mt-auto")}>
                <PrintProgress
                  startedAt={attempt.printedAt}
                  estimatedMinutes={attempt.settings.estimatedMinutes}
                  attemptId={attempt.id}
                  showLabel={false}
                />
                <div
                  className={cn(
                    "flex items-center justify-between gap-3 md:flex-wrap md:gap-y-2",
                    compact && !lead && "max-md:flex-wrap max-md:gap-y-2",
                  )}
                >
                  <p
                    className={cn(
                      "text-small tabular min-w-0 flex-1 md:basis-full",
                      // A compact card is narrow: the time left reads whole on its own line, the buttons under it.
                      compact && !lead && "max-md:basis-full",
                      progress.state === "due" ? "text-semolina-ink font-semibold" : "text-ink-soft",
                    )}
                  >
                    {/* "Layer 70 of 205 · 30 min left" breaks between its parts, never inside "30 min left". */}
                    {progress.label.split(" · ").map((part, index, parts) => (
                      <Fragment key={part}>
                        {index > 0 && <span className={cn(compact && "max-md:hidden")}> · </span>}
                        {/* A compact card on a phone has room for one part (the time left, which the bar doesn't say): its line never wraps, so the cards are alike. */}
                        <span
                          className={cn("whitespace-nowrap", compact && index < parts.length - 1 && "max-md:hidden")}
                        >
                          {part}
                        </span>
                      </Fragment>
                    ))}
                  </p>
                  <div
                    className={cn(
                      "pointer-events-auto flex shrink-0 items-center gap-1.5 md:ml-auto",
                      compact && !lead && "max-md:ml-auto",
                    )}
                  >
                    {!readOnly && snapButton}
                    {!due && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => finish()}
                        // Held pressed until the sheet is up: the tap's answer in the frame it happened ("held": touch-press leaves it).
                        data-pressed={opening === "ask" ? "held" : undefined}
                        className="shrink-0"
                      >
                        How did it go?
                      </Button>
                    )}
                  </div>
                </div>
              </div>
              {due && (
                <div className="pointer-events-auto flex flex-col gap-2 md:mt-auto">
                  <p className="text-body text-ink font-semibold">How did it go?</p>
                  <OutcomePicker
                    value={picked}
                    onChange={(outcome) => {
                      finish(outcome);
                    }}
                    size="md"
                    flat
                    suggested={attempt.photoRead?.outcome ?? null}
                  />
                  {/* Left for the sheet in Now's row: the suggested answer keeps its sparkle. */}
                  {attempt.photoRead?.status === "read" && (
                    <PhotoReadNote read={attempt.photoRead} withTags={false} className={cn(inRow && "max-md:hidden")} />
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </m.div>
    </article>
  );
}

interface BedCardsProps {
  /** What is physically on the plate: printing, or off the bed and waiting for "how did it go?" (`printingAttempts`). */
  prints: Array<{ item: ItemView; attempt: AttemptView }>;
  people: ReadonlyMap<string, Person>;
  via: (createdVia: string | null | undefined) => string | undefined;
  /**
   * The Builds list, which has the whole width: from `lg` one print is one card on the In progress grid's columns (the row below xl, its first three of
   * four from xl; picture half the card at 4:3 from xl), two or four sit two across and three (or more) three across, pictures on top. Today's column keeps one row each.
   */
  spread?: boolean;
  /** How many unread comments a build has (Builds passes it; `PrintingCard`'s `unread`). */
  unread?: (itemId: string) => number;
  className?: string;
}

/**
 * The prints on the bed as `PrintingCard`s, on Today and at the top of Builds. On phones one print is the big card and
 * two or more are all compact, so the one that waits for an answer is still on the first screen. A print that gets its
 * answer fades and collapses while the others move up, and a last one left grows into the big card; with reduced
 * motion everything is at its end state at once.
 */
export function BedCards({ prints, people, via, spread = false, unread, className }: BedCardsProps) {
  const reduce = useReducedMotion();
  const isDesktop = useIsDesktop();
  const compact = prints.length > 1;
  const count = prints.length;
  const desktop: PrintingCardProps["desktop"] = !spread
    ? "row"
    : count === 1
      ? "half"
      : count === 2 || count === 4
        ? "wide"
        : "stack";
  const cardProps = (item: ItemView, attempt: AttemptView) => ({
    compact,
    // The picture leads on a phone, whatever the count (one layout for the print on the bed, as in the Journal's Now):
    // wide for one print, shorter for several so they share the screen.
    lead: compact ? ("short" as const) : ("wide" as const),
    desktop,
    unread: unread?.(item.id),
    item,
    attempt,
    person: people.get(creditedTo(attempt) ?? ""),
    via: via(attempt.createdVia),
  });
  return (
    <div
      className={cn(
        "flex flex-col",
        spread && "lg:grid lg:gap-5",
        spread &&
          (desktop === "wide"
            ? "lg:grid-cols-2"
            : desktop === "stack"
              ? "lg:grid-cols-3"
              : "lg:grid-cols-1 xl:grid-cols-4"),
        className,
      )}
    >
      <AnimatePresence initial={false}>
        {prints.map(({ item, attempt }) => (
          <m.div
            key={attempt.id}
            // The space under a card is its own padding, so a card that leaves takes its gap with it (in the spread
            // grid the gap is the grid's).
            className={cn("pb-4 last:pb-0", spread && "lg:pb-0", desktop === "half" && "xl:col-span-3")}
            exit={{
              opacity: 0,
              height: 0,
              paddingBottom: 0,
              overflow: "hidden",
              // Faded before the collapse shows a clipped slice of it.
              transition: reduce
                ? { duration: 0 }
                : { duration: duration.base, ease: ease.inOut, opacity: { duration: duration.fast } },
            }}
          >
            {spread && isDesktop ? (
              // Side by side, the cards of a row are as tall as each other; on desktop a card never changes between
              // big and compact, so there is nothing for AutoHeight to animate.
              <PrintingCard {...cardProps(item, attempt)} />
            ) : (
              <AutoHeight trigger={isDesktop ? "row" : compact}>
                <PrintingCard {...cardProps(item, attempt)} />
              </AutoHeight>
            )}
          </m.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
