import type { AttemptFile, AttemptHit, FixHit, ItemHit, Photo as PhotoData } from "@shared/api";
import { outcomeLabel, type TagKind, tagLabel } from "@shared/attempts";
import { itemName, noteAfterName } from "@shared/item-name";
import { displayName } from "@shared/people";
import { isOffTheBed } from "@shared/print-progress";
import { runWords } from "@shared/same-print";
import { excerpt, highlight, printNameMatch, type SearchTerm, snippetSegments, tagMatch } from "@shared/search";
import { inlineTime, relativeTime } from "@shared/time";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LinkProps } from "@tanstack/react-router";
import { forwardRef, lazy, type ReactNode, Suspense, useLayoutEffect, useRef, useState } from "react";
import { OutcomeChip } from "@/components/builds/Outcome";
import { SettingsLine } from "@/components/builds/SettingsLine";
import { filamentNames, summarizeSettings } from "@/components/builds/settings";
import { ACTION_ROOM, ActionCard } from "@/components/ui/ActionCard";
import { Chip, Words } from "@/components/ui/Chip";
import { Hash } from "@/components/ui/Hash";
import { Highlight } from "@/components/ui/Highlight";
import {
  BuildsIcon,
  CheckIcon,
  CommentIcon,
  FinishIcon,
  type Icon,
  IdeasIcon,
  PrinterIcon,
  ShelveIcon,
  SlicerFileIcon,
} from "@/components/ui/icons";
import { MetaList } from "@/components/ui/MetaList";
import { NameFacts } from "@/components/ui/NameFacts";
import { PhotoRow } from "@/components/ui/PhotoRow";
import { TimeText } from "@/components/ui/TimeText";
import { cn } from "@/lib/cn";
import { flight, heroClick } from "@/lib/hero";
import { cachedItem } from "@/lib/items";
import { coverOf, fileThumbSrc, photoSrc } from "@/lib/previews";
import { peopleQuery, sessionQuery } from "@/lib/queries";
import { useTagOptions } from "@/lib/tag-options";
import { useIsDesktop } from "@/lib/use-media-query";
import { useTimeText } from "@/lib/use-now";

/** Where a result leads. */
export function attemptLink(hit: AttemptHit): LinkProps {
  return { to: "/builds/$buildId", params: { buildId: hit.item.id }, search: { attempt: hit.attempt.id } };
}

export function itemLink(hit: ItemHit): LinkProps {
  // Found by a comment: open the page at the thread, with that comment lit for a moment (?thread=1&comment=…).
  const search = hit.comment ? ({ thread: 1, comment: hit.comment.id } as never) : undefined;
  return hit.item.stage === "idea"
    ? { to: "/ideas/$ideaId", params: { ideaId: hit.item.id }, search }
    : { to: "/builds/$buildId", params: { buildId: hit.item.id }, search };
}

/** "After Partly on 12 Oct · Warping": the failure a fix came after, and the problem it had. */
export function afterWords(after: FixHit["after"], tags: string[], now = Date.now()): string {
  const when = inlineTime(after.printedAt, now);
  // "yesterday", "3 days ago" read on their own; a date needs its "on".
  const on = /ago$|^yesterday$|^just now$/.test(when) ? when : `on ${when}`;
  return [`After ${outcomeLabel(after.outcome) ?? "a try"} ${on}`, tags.join(", ")].filter(Boolean).join(" · ");
}

interface RowProps {
  link: LinkProps;
  photo: PhotoData | null;
  /** Without a photo, the plate render the thing's cover falls back to (coverOf), when this device has it. */
  plate?: AttemptFile;
  fallbackIcon: Icon;
  /** Without a photo, a picture in the icon's place: a note-only idea's note card, as other rows draw it. */
  fallback?: ReactNode;
  selected: boolean;
  onPointerEnter?: () => void;
  onOpen?: () => void;
  /** An attempt result: a tap or click on its photo opens the attempt's photos large instead of the build, named so. */
  attempt?: AttemptHit;
  name?: string;
  /** Inside an `ActionCard`: the card draws the selection, and the last line leaves room for its button (this wide). */
  inCard?: keyof typeof ACTION_ROOM;
  children: ReactNode;
}

// A note-only idea's note card in miniature, as Ideas, Archived and Wishlists draw it: its own chunk, off Search's
// first load (blank note paper for the moment it takes).
const NoteThumb = lazy(() =>
  import("@/components/ui/NoteCardThumb").then((m) => ({
    default: ({ note }: { note: string }) => <m.NoteCardThumb raised letter={m.linkLetter(note)} />,
  })),
);

// The viewer (ui/LargePhotos.tsx), loaded when a photo is first pointed at.
/** A note longer than this starts at its match in a result. */
export const NOTE_MAX = 120;

/** The plate picture a build's own cover rule gives, for a result with no photo of its own (as item rows have). */
export function usePlateFallback(photo: unknown, itemId: string) {
  const queryClient = useQueryClient();
  const cached = photo ? undefined : cachedItem(queryClient, itemId);
  const cover = cached ? coverOf(cached) : undefined;
  return cover?.kind === "plate" ? cover.file : undefined;
}
const loadLarge = () => import("@/components/ui/large-photos-load");

/** A result: its photo first, the words that matched beside it. */
export const ResultRow = forwardRef<HTMLAnchorElement, RowProps>(function ResultRow(
  {
    link,
    photo,
    plate,
    fallbackIcon: FallbackIcon,
    fallback,
    selected,
    onPointerEnter,
    onOpen,
    attempt,
    name,
    inCard,
    children,
  },
  ref,
) {
  const queryClient = useQueryClient();
  return (
    <PhotoRow
      ref={ref}
      className={attempt && "[&_img]:cursor-zoom-in"}
      // Named by what it shows (outcome, title, the words that matched), as people see it.
      link={{
        ...link,
        onPointerEnter: attempt ? () => (onPointerEnter?.(), void loadLarge()) : onPointerEnter,
        viewTransition: flight(),
        onClick: (event) => {
          // A tap or click on an attempt's photo opens its photos large (ui/LargePhotos.tsx) instead of the build; the
          // rest of the row, and Enter, still lead there. A handler on the link: a button can't sit in it.
          if (
            attempt &&
            photo &&
            (event.target as Element).closest("img") &&
            !(event.metaKey || event.ctrlKey || event.shiftKey)
          ) {
            event.preventDefault();
            const opener = event.currentTarget;
            void loadLarge().then((step) =>
              step.showLargePhotos({
                photos: [photo],
                start: 0,
                title: `attempt ${attempt.number}`,
                place: name ? { name } : null,
                // The result carries one photo: the rest of the attempt's join it once the build has come.
                more: [queryClient, attempt.item.id],
                opener,
              }),
            );
            return;
          }
          heroClick(event, photo?.id);
          onOpen?.();
        },
      }}
      photo={
        photo
          ? { src: photoSrc(photo.id, "thumb"), color: photo.color || undefined }
          : plate
            ? { src: fileThumbSrc(plate), fit: "contain" }
            : null
      }
      tile={fallback ?? <FallbackIcon size={26} aria-hidden />}
      tileClassName={fallback ? "" : "bg-ink/5 text-ink-faint"}
      size="lg"
      align="start"
      selected={selected}
      bare={!!inCard}
    >
      <span className={cn("flex min-w-0 flex-1 flex-col gap-1.5 py-0.5", inCard && ACTION_ROOM[inCard])}>
        {children}
      </span>
    </PhotoRow>
  );
});

interface AttemptResultProps {
  hit: AttemptHit;
  terms: readonly SearchTerm[];
  selected: boolean;
  onHover: () => void;
  onOpen: () => void;
  /** A button of its own ("Start again"), inside the result's card on its last line. */
  action?: ReactNode;
  /** The numbers of the identical prints this one stands for, its own among them (shared/same-print.ts). */
  alike?: readonly number[];
}

/**
 * The file name the printer gave a print, as one quiet line, when the words matched only that (a build with a title
 * of its own, found by "v2" or "40mm"): without it a result looks like a wrong one. Cut around the match, so the
 * match stays in view on a phone.
 */
function PrintNameLine({
  name,
  terms,
  file,
}: {
  name: string | null;
  terms: readonly SearchTerm[];
  /** The name is a model file's (or an object in one), not what the printer called a print. */
  file?: boolean;
}) {
  if (!name) return null;
  const Glyph = file ? SlicerFileIcon : PrinterIcon;
  return (
    <span className="text-small text-ink-faint flex items-center gap-1.5">
      <Glyph size={14} aria-hidden className="text-ink-faint shrink-0" />
      <span className="sr-only">{file ? "Model file " : "Printed as "}</span>
      <Highlight text={excerpt(name, terms, 28)} terms={terms} className="min-w-0 truncate" />
    </span>
  );
}

/** The tags that were the reason an idea or build was found, as one quiet line (a hash and the tag), like the print's name. */
function TagLine({ tags, terms }: { tags: readonly string[]; terms: readonly SearchTerm[] }) {
  if (!tags.length) return null;
  return (
    <span className="text-small text-ink-faint flex items-center gap-1.5">
      <span className="sr-only">Tagged </span>
      <span aria-hidden className="inline-flex w-3.5 shrink-0 justify-center">
        <Hash className="text-ink-faint" />
      </span>
      <Highlight text={tags.join(" · ")} terms={terms} className="min-w-0 truncate" />
    </span>
  );
}

/** An attempt found: how it went, the note, the tags and filaments that matched. */
export const AttemptResult = forwardRef<HTMLAnchorElement, AttemptResultProps>(function AttemptResult(
  { hit, terms, selected, onHover, onOpen, action, alike },
  ref,
) {
  const failureOptions = useTagOptions("failure");
  const successOptions = useTagOptions("success");
  const { attempt, item } = hit;
  const plate = usePlateFallback(hit.photo, item.id);
  const title = item.title?.trim() || "Untitled build";
  const filaments = attempt.settings.filaments ?? [];
  // The settings the words matched come first ("bed 70 °C" for "bed temp"), then the usual ones.
  const matches = (part: string) => highlight(part, terms).some((piece) => piece.match);
  const settings = summarizeSettings(attempt.settings)
    .sort((x, y) => Number(matches(y)) - Number(matches(x)))
    // Beside a button the line is shorter: three, so it stays one line next to it.
    .slice(0, action ? 3 : 4);
  const ago = useTimeText((now) =>
    alike ? `last ${inlineTime(attempt.printedAt, now)}` : relativeTime(attempt.printedAt, now),
  );
  const printNames = hit.printName ? [hit.printName] : [];
  const shownName = printNameMatch(
    [...printNames, ...(hit.fileNames ?? [])],
    [
      title,
      attempt.note,
      hit.coachIdea ?? "",
      hit.partsLabel ?? "",
      ...attempt.failureTags.map((slug) => tagLabel("failure", slug, failureOptions)),
      ...attempt.successNotes.map((slug) => tagLabel("success", slug, successOptions)),
      ...settings,
      ...filaments.map((f) => [f.colorName, f.brand, f.type].filter(Boolean).join(" ")),
    ],
    terms,
  );
  // What the words matched comes first, so it is what a phone's one row shows.
  const tags = [
    ...attempt.failureTags.map((slug) => ({
      key: `f-${slug}`,
      kind: "failure" as const,
      label: tagLabel("failure", slug, failureOptions),
    })),
    ...attempt.successNotes.map((slug) => ({
      key: `s-${slug}`,
      kind: "success" as const,
      label: tagLabel("success", slug, successOptions),
    })),
  ].sort((a, b) => Number(matches(b.label)) - Number(matches(a.label)));
  const row = (
    <ResultRow
      ref={ref}
      link={attemptLink(hit)}
      photo={hit.photo}
      plate={plate}
      attempt={hit}
      name={title}
      fallbackIcon={BuildsIcon}
      selected={selected}
      onPointerEnter={onHover}
      onOpen={onOpen}
      inCard={action ? "sm" : undefined}
    >
      {/* Under "What worked" every row worked: the chip would only cost a line, so the time follows the name instead. */}
      {!action && (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <OutcomeChip outcome={attempt.outcome} offTheBed={isOffTheBed(attempt)} />
          <span className="text-small text-ink-faint ml-auto shrink-0 whitespace-nowrap">
            <span className="md:hidden">attempt {hit.number} · </span>
            <TimeText time={attempt.printedAt} />
          </span>
        </span>
      )}
      <NameFacts
        name={<Highlight text={title} terms={terms} />}
        className="text-body text-ink font-semibold"
        // On a phone a row with its chip says the number beside the time, above; "What worked" has no chip, and says both
        // on a line of their own under the name.
        fromMd={action ? undefined : runWords(alike ?? [hit.number])}
        factClassName={cn("text-small text-ink-faint font-medium", !!action && "max-md:basis-full")}
      >
        {action && `${runWords(alike ?? [hit.number])} · ${ago}`}
        {hit.partsLabel}
      </NameFacts>
      {attempt.note && (
        // A long note starts at the match, so the line that shows why it was found shows it.
        <Highlight
          text={excerpt(attempt.note, terms, NOTE_MAX)}
          terms={terms}
          className="text-body text-ink-soft line-clamp-2"
        />
      )}
      {hit.coachIdea && (
        <span className="text-small text-ink-soft flex items-center gap-1.5">
          <IdeasIcon size={14} aria-hidden className="text-ink-faint shrink-0" />
          <span className="min-w-0 truncate">
            <span className="text-ink-faint">Claude suggested </span>
            <Highlight text={hit.coachIdea} terms={terms} />
          </span>
        </span>
      )}
      {tags.length > 0 && (
        <TagRow>
          {tags.map((tag) => (
            <TagChip key={tag.key} kind={tag.kind} label={tag.label} terms={terms} />
          ))}
        </TagRow>
      )}
      <PrintNameLine name={shownName} terms={terms} file={!!shownName && !printNames.includes(shownName)} />
      {(filaments.length > 0 || settings.length > 0) && (
        <SettingsLine
          filaments={filaments}
          parts={settings}
          names={filamentNames(filaments)}
          keepEndTogether
          renderText={(text) => <Highlight text={text} terms={terms} />}
          className="text-small text-ink-faint"
          filamentClassName="text-ink-soft"
        />
      )}
    </ResultRow>
  );
  return action ? (
    <ActionCard selected={selected} action={action}>
      {row}
    </ActionCard>
  ) : (
    row
  );
});

/**
 * Tags on a phone stay on one row, as many as fit and then "+2", so a result keeps its height; on a laptop they wrap.
 * All chips are drawn in a row that doesn't wrap; the ones past the edge are hidden once measured.
 */
function TagRow({ children }: { children: ReactNode[] }) {
  const desktop = useIsDesktop();
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const list = children.flat().filter(Boolean);
  const [fit, setFit] = useState(list.length);
  // The row's width when chips are left out: just the ones shown, so the "+2" sits right after the last of them.
  const [shown, setShown] = useState<number>();
  // A sentence among the tags (someone's own reason): every chip is shown, whole, on as many lines as it takes.
  const [wrap, setWrap] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when the number of tags changes.
  useLayoutEffect(() => {
    const measure = () => {
      const kids = Array.from(inner.current?.children ?? []) as HTMLElement[];
      const room = outer.current?.clientWidth ?? 0;
      const right = (i: number) => (kids[i]?.offsetLeft ?? 0) + (kids[i]?.offsetWidth ?? 0);
      const sentence = kids.some((kid) => kid.offsetHeight > 32) || (kids[0]?.offsetWidth ?? 0) > room - 40;
      setWrap(sentence);
      let n = kids.length;
      // Everything fits, or leave room for the "+N" (about 2.5rem).
      if (!sentence && right(n - 1) > room) for (n = kids.length; n > 1 && right(n - 1) > room - 40; n--);
      setFit(n);
      setShown(n < kids.length ? right(n - 1) : undefined);
    };
    measure();
    // Again when the row's width changes (turning the phone) or a chip's does (a font arriving).
    const watch = new ResizeObserver(measure);
    if (outer.current) watch.observe(outer.current);
    for (const kid of Array.from(inner.current?.children ?? [])) watch.observe(kid);
    return () => watch.disconnect();
  }, [list.length]);
  const oneLine = !desktop && !wrap;
  const hidden = oneLine ? list.length - fit : 0;
  return (
    <span ref={outer} className="flex items-center gap-1.5">
      <span
        ref={inner}
        style={oneLine ? { maxWidth: shown } : undefined}
        className={cn("relative flex min-w-0 gap-1.5 overflow-hidden", !oneLine && "flex-wrap")}
      >
        {list.map((chip, i) => (
          <span
            key={(chip as { key?: string }).key ?? i}
            className={cn(oneLine ? "shrink-0" : "max-w-full min-w-0", oneLine && i >= fit && "invisible")}
          >
            {chip}
          </span>
        ))}
      </span>
      {hidden > 0 && <span className="text-small text-ink-faint shrink-0 font-medium">+{hidden}</span>}
    </span>
  );
}

/** A tag on a result; one the search matched is ringed, the way a picked tag is. */
function TagChip({ kind, label, terms }: { kind: TagKind; label: string; terms: readonly SearchTerm[] }) {
  const matched = highlight(label, terms).some((piece) => piece.match);
  return (
    <Chip
      tone={kind === "failure" ? "tomato" : "basil"}
      icon={kind === "success" ? CheckIcon : undefined}
      className={cn(
        matched && "ring-1 ring-inset",
        matched && (kind === "failure" ? "ring-tomato/50" : "ring-basil/50"),
      )}
    >
      {matched && <span className="sr-only">Matched: </span>}
      <Words long={label.length > 30}>{label}</Words>
    </Chip>
  );
}

const stageLook = {
  idea: { icon: IdeasIcon, label: "Idea", tone: "neutral" },
  building: { icon: BuildsIcon, label: "In progress", tone: "neutral" },
  done: { icon: FinishIcon, label: "Done", tone: "basil" },
  shelved: { icon: ShelveIcon, label: "Shelved", tone: "neutral" },
} as const;

interface ItemResultProps {
  hit: ItemHit;
  terms: readonly SearchTerm[];
  selected: boolean;
  onHover: () => void;
  onOpen: () => void;
}

/** A build or an idea found: its title and the part of its note that matched. */
export const ItemResult = forwardRef<HTMLAnchorElement, ItemResultProps>(function ItemResult(
  { hit, terms, selected, onHover, onOpen },
  ref,
) {
  const { item } = hit;
  // The server picks the best photo (the cover rule's first step); without one, the render this device knows of.
  const queryClient = useQueryClient();
  const cached = hit.photo ? undefined : cachedItem(queryClient, item.id);
  const cover = cached ? coverOf(cached) : undefined;
  const { data: people } = useQuery(peopleQuery);
  const { data: me } = useQuery(sessionQuery);
  const look = stageLook[item.stage];
  const title = item.title?.trim();
  // The name it has everywhere (shared/item-name.ts): a link idea's page title, never its raw address.
  const name = itemName(item);
  const snippet = hit.snippet ? snippetSegments(hit.snippet) : null;
  // Under the name, the words it doesn't already say: an untitled thing's note goes on after the line it is named by.
  const rest = noteAfterName(item);
  // A time sits under the name, in the same place on every row, and a count after it: never behind the name, which a
  // long one would cut or push onto a line of its own.
  const count =
    item.stage !== "idea" && hit.attempts
      ? `${hit.attempts}\u00a0${hit.attempts === 1 ? "attempt" : "attempts"}`
      : null;
  const meta = useTimeText((now) =>
    item.stage === "idea"
      ? item.archivedAt
        ? `Archived ${inlineTime(item.archivedAt, now)}`
        : `Captured ${inlineTime(item.createdAt, now)}`
      : `Started ${inlineTime(item.startedAt ?? item.createdAt, now)}`,
  );
  const shownName = printNameMatch(
    [...(hit.printNames ?? []), ...(hit.fileNames ?? [])],
    [
      title ?? "",
      item.note,
      hit.snippet
        ? snippetSegments(hit.snippet)
            .map((piece) => piece.text)
            .join("")
        : "",
    ],
    terms,
  );
  const shownTags = tagMatch(
    hit.tags ?? [],
    [
      name.from === "none" ? "" : name.text,
      item.note,
      shownName ?? "",
      hit.snippet ? (snippet?.map((piece) => piece.text).join("") ?? "") : "",
    ],
    terms,
  );
  return (
    <ResultRow
      ref={ref}
      link={itemLink(hit)}
      photo={hit.photo}
      plate={cover?.kind === "plate" ? cover.file : undefined}
      fallbackIcon={look.icon}
      fallback={
        item.stage === "idea" ? (
          <Suspense fallback={<span className="note-thumb-raised bg-note block size-full rounded-md" />}>
            <NoteThumb note={item.note} />
          </Suspense>
        ) : undefined
      }
      selected={selected}
      onPointerEnter={onHover}
      onOpen={onOpen}
    >
      {/* Under the Ideas heading every row is an idea: a stage chip would only say it again. Builds keep theirs (In
          progress, Done) and their last outcome. Every row says its time in one place, under its name. */}
      {item.stage !== "idea" && (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Chip tone={look.tone} icon={look.icon}>
            {look.label}
          </Chip>
          {hit.lastOutcome && <OutcomeChip outcome={hit.lastOutcome} />}
        </span>
      )}
      {/* Two lines, then an ellipsis: a long page title wraps rather than being cut mid-word. */}
      <span
        className={cn(
          "text-body line-clamp-2 break-words",
          name.from === "none" ? "text-ink-faint font-medium" : "text-ink font-semibold",
        )}
      >
        <Highlight text={name.text} terms={terms} />
      </span>
      <MetaList className="text-small text-ink-faint -mt-1">
        {meta}
        {count}
      </MetaList>
      {hit.comment && snippet ? (
        // Found in the thread: who said it and when, then their words.
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-caption text-ink-faint flex items-center gap-1.5 font-medium">
            <CommentIcon size={14} aria-hidden />
            <span>
              {hit.comment.authorId === me?.id
                ? "You"
                : displayName(
                    people?.find((person) => person.id === hit.comment?.authorId),
                    "Someone",
                  )}{" "}
              · <TimeText time={hit.comment.createdAt} />
            </span>
          </span>
          <Highlight segments={snippet} className="text-body text-ink-soft line-clamp-2" />
        </span>
      ) : (
        rest &&
        (snippet && name.titled ? (
          <Highlight segments={snippet} className="text-body text-ink-soft line-clamp-2" />
        ) : (
          <Highlight text={rest} terms={terms} className="text-body text-ink-soft line-clamp-2" />
        ))
      )}
      <PrintNameLine name={shownName} terms={terms} file={!!shownName && !hit.printNames?.includes(shownName)} />
      <TagLine tags={shownTags} terms={terms} />
    </ResultRow>
  );
});
