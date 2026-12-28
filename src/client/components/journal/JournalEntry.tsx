import type { JournalEntry as Entry, Item, Person, Photo as PhotoData } from "@shared/api";
import { asksWhichBuild, isOutcome, outcomeLabel, tagLabel } from "@shared/attempts";
import { dateFormat } from "@shared/date-format";
import { attemptPartsLabel } from "@shared/parts";
import { isOffTheBed, offTheBedLabel } from "@shared/print-progress";
import { fullTime, rowTime } from "@shared/time";
import { keepUnits } from "@shared/typography";
import { Link } from "@tanstack/react-router";
import { forwardRef, lazy, type ReactNode, Suspense, useState } from "react";
import { OutcomeChip, outcomeIcons } from "@/components/builds/Outcome";
import { SettingsLine } from "@/components/builds/SettingsLine";
import { summarizeSettings } from "@/components/builds/settings";
import { Avatar, ViaText } from "@/components/ui/Avatar";
import { coverPhoto, PhotoCountBadge, SlicerPreviewBadge } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { CutName } from "@/components/ui/CutName";
import {
  BuildsIcon,
  CheckIcon,
  FinishIcon,
  type Icon,
  IdeasIcon,
  PrintingIcon,
  ShelveIcon,
  SlicerFileIcon,
} from "@/components/ui/icons";
import { MetaList } from "@/components/ui/MetaList";
import { Photo } from "@/components/ui/Photo";
import { PhotoRow } from "@/components/ui/PhotoRow";
import { PrintProgress } from "@/components/ui/PrintProgress";
import { cn } from "@/lib/cn";
import { flight, heroClick } from "@/lib/hero";
import { itemName } from "@/lib/item-name";
import { coverOf, fileThumbSrc, photoSrc } from "@/lib/previews";
import { useTagOptions } from "@/lib/tag-options";
import { useNow } from "@/lib/use-now";

/** Where an entry leads: the attempt in its build, the build, or the idea. */
export function entryLink(entry: Entry, item: Pick<Item, "id" | "stage">) {
  if (entry.kind === "attempt" && entry.attemptId) {
    return { to: "/builds/$buildId", params: { buildId: item.id }, search: { attempt: entry.attemptId } } as const;
  }
  if (item.stage === "idea") return { to: "/ideas/$ideaId", params: { ideaId: item.id } } as const;
  return { to: "/builds/$buildId", params: { buildId: item.id } } as const;
}

const clock = (time: number) => dateFormat({ hour: "numeric", minute: "2-digit" }).format(time);
const weekday = (time: number) => dateFormat({ weekday: "short", day: "numeric", month: "short" }).format(time);
const timeWords = { time: clock, date: weekday, row: (time: number) => rowTime(time) };

interface JournalEntryProps {
  entry: Entry;
  item: Item;
  person?: Person;
  /** The agent it was made through. */
  via?: string;
  /** Picked with J and K on desktop. */
  selected?: boolean;
  /** "time" under a day heading ("14:05"), "date" under a week heading ("Tue 27"), "row" under neither: `rowTime`. */
  when: "time" | "date" | "row";
  /** One quiet row for every kind of entry, attempts included: Today's "Lately" uses it. */
  compact?: boolean;
  /** The identical prints this one stands for (shared/same-print.ts), newest first: under its card, one tap each. */
  same?: Entry[];
}

/**
 * One thing that happened. A print attempt is a card that leads with its
 * photo, and a spaghetti attempt gets the same care as a success: its failure
 * tags in plain view. Ideas captured and builds started, finished or shelved
 * are quieter rows between them. With `compact`, attempts are rows too.
 */
export const JournalEntry = forwardRef<HTMLAnchorElement, JournalEntryProps>(function JournalEntry(props, ref) {
  if (props.entry.kind !== "attempt") return <EventRow {...props} ref={ref} />;
  if (props.compact) return <AttemptRow {...props} ref={ref} />;
  const asking = asksWhichBuild(
    props.item,
    props.item.attempts.find((one) => one.id === props.entry.attemptId),
  );
  if (props.same?.length)
    return (
      // One surface: the others belong to this card, and the rows after it don't.
      <div className="bg-cream shadow-soft flex flex-col rounded-lg">
        <AttemptCard {...props} ref={ref} />
        <Suspense fallback={<div aria-hidden className={props.when === "date" ? "h-36" : "h-32"} />}>
          <SamePrints
            entries={props.same}
            item={props.item}
            at={props.entry.at}
            group={props.when === "date" ? "week" : "day"}
          />
        </Suspense>
      </div>
    );
  if (!asking) return <AttemptCard {...props} ref={ref} />;
  // Still asking which build it is (decision 0076): the same line as on its card on the bed, right under this one (a
  // link can't hold its buttons). Its code comes only with such a print.
  return (
    <div className="flex flex-col gap-1.5">
      <AttemptCard {...props} ref={ref} />
      <Suspense fallback={<div aria-hidden className="bg-ink/4 h-12 rounded-md" />}>
        <JournalAsk itemId={props.item.id} attemptId={props.entry.attemptId ?? ""} />
      </Suspense>
    </div>
  );
});

const SamePrints = lazy(() => import("./SamePrints").then((m) => ({ default: m.SamePrints })));

const JournalAsk = lazy(() => import("@/components/builds/print-place-lazy").then((entry) => entry.loadJournalAsk()));

const AttemptCard = forwardRef<HTMLAnchorElement, JournalEntryProps>(function AttemptCard(
  { entry, item, person, via, selected, when, same },
  ref,
) {
  const failureOptions = useTagOptions("failure");
  const successOptions = useTagOptions("success");
  const index = item.attempts.findIndex((a) => a.id === entry.attemptId);
  const attempt = item.attempts[index];
  if (!attempt) return null;
  const offBed = isOffTheBed(attempt);
  const partsLabel = attemptPartsLabel(attempt, item.parts);
  const photos = item.photos.filter((photo) => photo.attemptId === attempt.id);
  const [photo] = photos;
  // No photo yet, but the slicer's picture of the plate: shown in the photo's place and labeled as a preview.
  const plate = !photo && attempt.file?.hasThumb ? attempt.file : undefined;
  const picture = !!(photo || plate);
  const name = itemName(item);
  const filaments = attempt.settings.filaments ?? [];
  const settings = summarizeSettings(attempt.settings).slice(0, 3);
  const time = timeWords[when](attempt.printedAt);

  return (
    <Link
      ref={ref}
      {...entryLink(entry, item)}
      viewTransition={flight()}
      onClick={(event) => heroClick(event, photo?.id)}
      aria-current={selected || undefined}
      className={cn(
        "group bg-cream hover:bg-lifted pressable focus-ring rounded-lg p-1.5",
        !same?.length && "shadow-soft hover:shadow-raised",
        // A render isn't the result: on a phone it is a small picture beside the title, under a top row that says what
        // it is, with the progress and settings full width below; from md it is the card's picture at the left.
        plate
          ? "grid max-md:grid-cols-[auto_minmax(0,1fr)] md:grid-cols-5 md:grid-rows-[auto_1fr]"
          : "flex flex-col md:flex-row",
        selected && "shadow-ring hover:shadow-ring",
      )}
    >
      {plate && (
        <>
          {/* Phones: the top row says what this is (a render, not a photo of the result) and how it went. */}
          <div className="col-span-2 row-start-1 flex items-center gap-2 px-1 pt-1 pb-2 md:hidden">
            <OutcomeChip outcome={attempt.outcome} offTheBed={offBed} />
            <span className="text-caption text-ink-faint inline-flex items-center gap-1 font-semibold">
              <SlicerFileIcon size={12} weight="fill" aria-hidden />
              From the model
            </span>
            <Meta at={attempt.printedAt} time={time} person={person} via={via} printer={attempt.fromPrinter} />
          </div>
          <div className="relative col-start-1 row-start-2 size-24 overflow-hidden rounded-md md:col-span-2 md:row-span-2 md:row-start-1 md:aspect-4/3 md:h-auto md:w-full">
            {/* A render, not a photo: the whole plate on the well, not cropped to fill. */}
            <Photo
              src={fileThumbSrc(plate)}
              alt=""
              fit="contain"
              frame="render"
              className="size-full p-1.5 md:p-3"
              imgClassName="group-hover:scale-[1.02] transition-[opacity,transform] duration-slow"
            />
            <span className="absolute top-2 left-2 max-md:hidden">
              <SlicerPreviewBadge />
            </span>
            <OutcomeChip
              outcome={attempt.outcome}
              offTheBed={offBed}
              onPhoto
              className="shadow-soft absolute bottom-2 left-2 max-md:hidden"
            />
          </div>
        </>
      )}
      {photo && (
        // A tap or click on the photo opens the attempt's photos large (ui/LargePhotos.tsx) instead of the build; the
        // rest of the card, and Enter, open the build, where every photo opens large too. A handler, not a button: a
        // button can't sit in the card's link, and taking the card apart weighed more than the Journal's first load had.
        // biome-ignore lint/a11y/noStaticElementInteractions: the card's link is the control; this is its photo's shortcut
        // biome-ignore lint/a11y/useKeyWithClickEvents: the card's link is the control; this is its photo's shortcut
        <div
          onClick={(event) => {
            // A modified click (a new tab or window) is still the card's link.
            if (event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            const opener = event.currentTarget.closest("a");
            void import("@/components/ui/large-photos-load").then((step) =>
              step.showLargePhotos({
                photos,
                start: 0,
                title: `attempt ${index + 1}`,
                // The build's name leads, and leads there: the card's own link, with this attempt picked.
                place: opener && { name: name.text, link: opener },
                badge: <OutcomeChip outcome={attempt.outcome} offTheBed={offBed} />,
                detail: person ? `${person.name} · ${time}` : time,
                opener,
              }),
            );
          }}
          className="relative aspect-4/3 shrink-0 cursor-zoom-in overflow-hidden rounded-md md:w-2/5"
        >
          <Photo
            src={photoSrc(photo.id, "large")}
            // The card's own text names it; the picture would only repeat that.
            alt=""
            color={photo.color || undefined}
            className="size-full"
            imgClassName="group-hover:scale-[1.02] transition-[opacity,transform] duration-slow"
          />
          <OutcomeChip
            outcome={attempt.outcome}
            offTheBed={offBed}
            onPhoto
            className="shadow-soft absolute bottom-2 left-2"
          />
          {/* The cue that the photo opens its own way (the rest of the card opens the build), in the corner a plate's
              3D pill takes: the photos glyph and how many. */}
          <span className="absolute right-2 bottom-2">
            <PhotoCountBadge count={photos.length} />
          </span>
        </div>
      )}
      <div className={plate ? "contents" : "flex min-w-0 flex-1 flex-col gap-2.5 px-2.5 pt-3 pb-2.5 md:px-4 md:py-3"}>
        <div
          className={cn(
            "flex flex-col gap-2.5",
            plate &&
              "col-start-2 row-start-2 min-w-0 pt-0.5 pl-3 md:col-span-3 md:col-start-3 md:row-start-1 md:px-4 md:pt-3",
          )}
        >
          {/* Without a picture, the outcome leads the card. */}
          {!picture && (
            <div className="flex items-center gap-2">
              <OutcomeChip outcome={attempt.outcome} offTheBed={offBed} />
              <Meta at={attempt.printedAt} time={time} person={person} via={via} printer={attempt.fromPrinter} />
            </div>
          )}
          <div className="flex items-baseline gap-2">
            <h3 className="text-body text-ink min-w-0 flex-1 font-sans">
              <MetaList>
                <span className={cn("min-w-0 break-words", name.titled ? "font-semibold" : "font-medium")}>
                  {name.text}
                </span>
                <span className="text-small text-ink-faint font-medium whitespace-nowrap">attempt {index + 1}</span>
              </MetaList>
            </h3>
            {picture && (
              <Meta
                at={attempt.printedAt}
                time={time}
                person={person}
                via={via}
                className={cn(plate && "max-md:hidden")}
              />
            )}
          </div>
          {partsLabel && <p className="text-small text-ink-soft -mt-1.5 break-words">{partsLabel}</p>}
        </div>
        <div
          className={cn(
            "flex flex-1 flex-col gap-2.5",
            plate &&
              "col-span-2 row-start-3 px-2.5 pt-3 pb-2.5 md:col-span-3 md:col-start-3 md:row-start-2 md:px-4 md:pt-2.5 md:pb-3",
          )}
        >
          {attempt.outcome === null && !offBed && (
            <PrintProgress
              startedAt={attempt.printedAt}
              estimatedMinutes={attempt.settings.estimatedMinutes}
              attemptId={attempt.id}
            />
          )}
          {offBed && attempt.endedAt !== null && (
            <MetaList className="text-small text-ink-soft">
              <span className="text-ink font-semibold">{offTheBedLabel(attempt.endedAt)}</span>
              <span className="whitespace-nowrap">how did it go?</span>
            </MetaList>
          )}
          {attempt.note && <p className="text-body text-ink line-clamp-3 break-words">{attempt.note}</p>}
          {(attempt.failureTags.length > 0 || attempt.successNotes.length > 0) && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
              {attempt.failureTags.map((slug) => (
                <li key={`f-${slug}`}>
                  <Chip tone="tomato">{tagLabel("failure", slug, failureOptions)}</Chip>
                </li>
              ))}
              {attempt.successNotes.map((slug) => (
                <li key={`s-${slug}`}>
                  <Chip tone="basil" icon={CheckIcon}>
                    {tagLabel("success", slug, successOptions)}
                  </Chip>
                </li>
              ))}
            </ul>
          )}
          {(filaments.length > 0 || settings.length > 0) && (
            <SettingsLine
              filaments={filaments}
              parts={settings}
              name={(filament) => [filament.colorName, filament.type].filter(Boolean).join(" ") || "Filament"}
              className="text-small text-ink-faint mt-auto"
              filamentClassName="text-ink-soft"
            />
          )}
        </div>
      </div>
    </Link>
  );
});

function Meta({
  at,
  time,
  person,
  via,
  printer,
  className,
}: {
  at: number;
  time: string;
  person?: Person;
  via?: string;
  /** A print from the printer: the printer's mark, or `person` when someone said they started it (decision 0076). */
  printer?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "text-small text-ink-faint tabular ml-auto flex shrink-0 items-center gap-2 self-center pl-2",
        className,
      )}
    >
      {!printer && <ViaText name={via} person={person?.name} className="hidden md:inline" />}
      <time dateTime={new Date(at).toISOString()} title={fullTime(at)}>
        {time}
      </time>
      {printer ? <Printer person={person} /> : person && <Avatar person={person} size="xs" via={via} />}
    </span>
  );
}

const events: Record<Exclude<Entry["kind"], "attempt">, { icon: Icon; label: (item: Item) => string }> = {
  idea: { icon: IdeasIcon, label: () => "Captured an idea" },
  started: {
    icon: BuildsIcon,
    label: (item) =>
      item.startedAt !== null && item.startedAt - item.createdAt > 60_000 ? "Started building" : "Started a build",
  },
  finished: {
    icon: FinishIcon,
    label: (item) => {
      const tries = item.attempts.length;
      return tries ? `Finished after ${tries} ${tries === 1 ? "attempt" : "attempts"}` : "Finished";
    },
  },
  shelved: { icon: ShelveIcon, label: () => "Shelved for now" },
};

const EventRow = forwardRef<HTMLAnchorElement, JournalEntryProps>(function EventRow(
  { entry, item, person, via, selected, when },
  ref,
) {
  // A title that comes to a row drawn without one (Claude naming an idea just saved) fades in where it lands.
  const [untitled] = useState(!item.title?.trim());
  if (entry.kind === "attempt") return null;
  const event = events[entry.kind];
  const EventIcon = event.icon;
  // The thing's cover by the one rule (coverOf): its best photo, else its newest plate render; else the event's icon.
  const cover = coverOf(item);
  const photo = cover.kind === "photo" ? cover.photo : undefined;
  const name = itemName(item);
  const finished = entry.kind === "finished";
  // A build the printer made for a print: its start says so with the printer's mark, as an attempt row does.
  const fromPrinter = entry.kind === "started" && item.fromPrinter;
  return (
    <PhotoRow
      ref={ref}
      link={{ ...entryLink(entry, item), viewTransition: flight(), onClick: (event) => heroClick(event, photo?.id) }}
      photo={coverPhoto(cover, "") ?? null}
      tile={<EventIcon size={finished ? 26 : 22} aria-hidden />}
      tileClassName={finished ? "bg-basil-soft text-basil-ink" : "bg-ink/5 text-ink-faint"}
      size={finished ? "md" : "sm"}
      faded={entry.kind === "shelved"}
      selected={selected}
      className="-mx-2"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <MetaList className="text-small">
          <span
            className={cn("flex items-center gap-1.5 font-semibold", finished ? "text-basil-ink" : "text-ink-faint")}
          >
            {/* One icon per row: the tile has it when no photo fills the tile; with a photo this is the only mark of the kind. */}
            {photo && <EventIcon size={15} weight={finished ? "fill" : "regular"} aria-hidden />}
            {event.label(item)}
          </span>
          <time
            dateTime={new Date(entry.at).toISOString()}
            title={fullTime(entry.at)}
            className="text-ink-faint tabular font-medium whitespace-nowrap"
          >
            {timeWords[when](entry.at)}
          </time>
        </MetaList>
        {
          // While Claude names it (decision 0072) the name's place says so.
          item.titleJob?.status === "naming" && !name.titled ? (
            <Naming since={item.titleJob.since}>{name.text}</Naming>
          ) : (
            <span
              key={name.titled ? "title" : "note"}
              className={cn(
                finished ? "font-display text-title break-words" : "text-body",
                name.titled ? "text-ink font-semibold" : "text-ink-soft font-medium",
                name.titled && untitled && "sg-arrive",
              )}
            >
              {/* A finished print is the day's event: its name is whole, on as many lines as it takes. */}
              {finished ? keepUnits(name.text) : <CutName>{name.text}</CutName>}
            </span>
          )
        }
      </span>
      {fromPrinter ? (
        <Printer person={person} className="text-small" />
      ) : (
        <>
          <ViaText name={via} person={person?.name} className="text-small hidden md:inline" />
          {person && <Avatar person={person} size="xs" via={via} className="shrink-0" />}
        </>
      )}
    </PhotoRow>
  );
});

const outcomeInk = {
  success: "text-basil-ink",
  partial: "text-semolina-ink",
  failed: "text-tomato-ink",
  printing: "text-semolina-ink",
} as const;

/**
 * An attempt as one quiet row, like the event rows: a thumbnail (its photo, the
 * plate's picture, or the build's icon), the outcome's icon and word in its
 * ink with the time, then the build's name and "attempt 2".
 */
const AttemptRow = forwardRef<HTMLAnchorElement, JournalEntryProps>(function AttemptRow(
  { entry, item, person, via, selected, when },
  ref,
) {
  const index = item.attempts.findIndex((a) => a.id === entry.attemptId);
  const attempt = item.attempts[index];
  if (!attempt) return null;
  const [photo] = item.photos.filter((candidate) => candidate.attemptId === attempt.id);
  // No photo or file of its own: the build's render (its own files, or its twist's model), else the glyph.
  const cover = photo || attempt.file?.hasThumb ? undefined : coverOf(item);
  const plate = photo
    ? undefined
    : attempt.file?.hasThumb
      ? attempt.file
      : cover?.kind === "plate"
        ? cover.file
        : undefined;
  const name = itemName(item);
  const offBed = isOffTheBed(attempt);
  const OutcomeIcon = isOutcome(attempt.outcome) ? outcomeIcons[attempt.outcome] : offBed ? FinishIcon : PrintingIcon;
  const ink = outcomeInk[attempt.outcome ?? "printing"];
  const estimated = attempt.outcome === null && !offBed && attempt.settings.estimatedMinutes !== undefined;
  return (
    <Link
      ref={ref}
      {...entryLink(entry, item)}
      viewTransition={flight()}
      onClick={(event) => heroClick(event, photo?.id)}
      aria-current={selected || undefined}
      className={cn(
        "pressable focus-ring hover:bg-ink/4 -mx-1.5 flex items-center gap-3.5 rounded-lg p-1.5",
        selected && "shadow-ring",
      )}
    >
      {photo ? (
        <Photo
          src={photoSrc(photo.id, "thumb")}
          alt=""
          color={photo.color || undefined}
          className="size-12 shrink-0 rounded-md"
        />
      ) : plate ? (
        <Photo
          src={fileThumbSrc(plate)}
          alt=""
          fit="contain"
          frame="render-tile"
          className="size-12 shrink-0 rounded-md p-1"
        />
      ) : (
        <span className="bg-ink/5 text-ink-faint flex size-12 shrink-0 items-center justify-center rounded-md">
          <BuildsIcon size={22} aria-hidden />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <MetaList className="text-small">
          <span className={cn("flex items-center gap-1.5 font-semibold", ink)}>
            <OutcomeIcon size={15} aria-hidden />
            {outcomeLabel(attempt.outcome) ?? (offBed ? "Off the bed" : "Printing")}
          </span>
          <time
            dateTime={new Date(attempt.printedAt).toISOString()}
            title={fullTime(attempt.printedAt)}
            className="text-ink-faint tabular font-medium whitespace-nowrap"
          >
            {timeWords[when](attempt.printedAt)}
          </time>
        </MetaList>
        <span className="text-body flex min-w-0 items-baseline gap-2">
          <CutName className={name.titled ? "text-ink font-semibold" : "text-ink-soft font-medium"}>
            {name.text}
          </CutName>
          <span className="text-small text-ink-faint font-medium whitespace-nowrap">attempt {index + 1}</span>
        </span>
      </span>
      {estimated && (
        <PrintProgress
          variant="ring"
          startedAt={attempt.printedAt}
          estimatedMinutes={attempt.settings.estimatedMinutes}
          attemptId={attempt.id}
        />
      )}
      {attempt.fromPrinter ? (
        <Printer person={person} className="text-small" />
      ) : (
        <>
          <ViaText name={via} person={person?.name} className="text-small hidden md:inline" />
          {person && <Avatar person={person} size="xs" via={via} className="shrink-0" />}
        </>
      )}
    </Link>
  );
});

/**
 * A captured idea's name while Claude names it (decision 0072): the plain words "Naming…", for 15 seconds at most, then
 * its name as before. Plain words and the clock the Journal already has, so its first load doesn't carry the cards'
 * sparkle. The 15 s is `NAMING_TIMEOUT_MS` (shared/naming.ts) written out: imported, it would be a chunk of its own in
 * the Journal's first load, which is at its ceiling; test/unit/naming.test.ts keeps the two equal.
 */
function Naming({ since, children }: { since: number; children: ReactNode }) {
  const now = useNow(5000);
  if (now >= since + 15_000) return <span className="text-body text-ink-soft truncate font-medium">{children}</span>;
  return <span className="text-small text-ink-faint min-h-6">Naming…</span>;
}

/**
 * A print from the printer where a person would be (decision 0076): the printer's mark and, from tablet width up, "From
 * the printer"; once someone said who started it, their avatar with the printer's small mark. Drawn here, small, as the
 * Journal and Lately are first loads (the line itself is `PrinterByline`, ui/PrinterMark.tsx).
 */
function Printer({ person, className }: { person?: Person; className?: string }) {
  return (
    <>
      <span className={cn("text-ink-faint hidden whitespace-nowrap md:inline", className)}>
        {person ? `${person.name} · from the printer` : "From the printer"}
      </span>
      {person ? (
        <Avatar person={person} size="xs" printer className="shrink-0" />
      ) : (
        <span role="img" aria-label="The printer" title="The printer" className="printer-mark size-6 shrink-0" />
      )}
    </>
  );
}
