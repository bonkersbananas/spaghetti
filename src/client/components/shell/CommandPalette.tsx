import type { AttemptHit, FixHit, ItemHit, SearchResponse, Spool } from "@shared/api";
import { tagLabel } from "@shared/attempts";
import { isFailure } from "@shared/fixes";
import { NOTHING_WENT_WRONG, nothingWentWrong } from "@shared/outcomes";
import { isOffTheBed } from "@shared/print-progress";
import { excerpt, highlight, printNameMatch, searchTerms, words } from "@shared/search";
import { isShortcut, keycaps, type ShortcutId, shortcutKeys } from "@shared/shortcuts";
import { inlineTime, relativeTime } from "@shared/time";
import { addWeeks, mondayOf } from "@shared/week";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { OutcomeChip } from "@/components/builds/Outcome";
import { summarizeSettings } from "@/components/builds/settings";
import { afterWords, attemptLink, itemLink } from "@/components/search/Results";
import { coverPhoto } from "@/components/ui/Card";
import { CutName } from "@/components/ui/CutName";
import { Highlight } from "@/components/ui/Highlight";
import {
  BuildsIcon,
  CalendarIcon,
  CommentIcon,
  type Icon,
  IdeasIcon,
  KeyboardIcon,
  MoonIcon,
  PaletteIcon,
  PantryIcon,
  PlusIcon,
  SignOutIcon,
  SunIcon,
  SystemThemeIcon,
  TrashIcon,
} from "@/components/ui/icons";
import {
  PaletteDialog,
  type PaletteGroup,
  type PaletteRow,
  PaletteSurface,
  takeEarlyQuery,
} from "@/components/ui/Palette";
import { useCapture } from "@/lib/capture";
import { comboOf, isMac } from "@/lib/hotkeys";
import { type ItemView, useBuilds, useIdeas } from "@/lib/items";
import { type ScreenAction, screenActions, usePalette } from "@/lib/palette";
import { coverOf, photoSrc } from "@/lib/previews";
import { itemName, type RecentItem, recentItems } from "@/lib/recent";
import { focusSearch, searchQuery } from "@/lib/search";
import { useTheme } from "@/lib/theme";
import { unreadQuery } from "@/lib/unread-comments";
import { useIsDesktop } from "@/lib/use-media-query";
import { useSignOut } from "@/lib/use-sign-out";
import { useWarmHits } from "@/lib/warm-hits";
import { sections, workshop } from "./sections";

/** How long typing pauses before the search runs. */
const DEBOUNCE_MS = 90;
/** Most results shown from each kind. */
const PER_KIND = 5;

interface Entry {
  id: string;
  group: string;
  row: PaletteRow;
  run: () => void;
  /** Opens a page: it starts at once, with the palette closing over it, instead of after the palette has gone. */
  page?: true;
}

const caps = (id: ShortcutId | undefined) => {
  const first = id ? shortcutKeys(id)[0] : undefined;
  return first ? keycaps(first, isMac) : undefined;
};

/**
 * ⌘K from anywhere on a laptop: jump to any idea, build or attempt (the
 * search API), or run an action. What fits the screen comes first; before
 * typing it shows recent items. There is none on phones.
 */
export function CommandPalette() {
  const { paletteOpen, setPaletteOpen } = usePalette();
  const isDesktop = useIsDesktop();
  // What the chosen row does, once the palette has gone: a sheet that opened over it would fight its focus.
  const pending = useRef<(() => void) | null>(null);
  return (
    <PaletteDialog
      open={paletteOpen && isDesktop}
      onOpenChange={setPaletteOpen}
      onClosed={(event) => {
        const run = pending.current;
        pending.current = null;
        if (!run) return;
        event.preventDefault();
        run();
      }}
    >
      <PaletteBody
        close={() => setPaletteOpen(false)}
        choose={(run, page) => {
          // A page opens at once (the exit animation would add a fifth of a second before it starts); focus then
          // stays where the page puts it. An action that opens a sheet waits until the palette has gone.
          pending.current = page ? () => {} : run;
          if (page) run();
          setPaletteOpen(false);
        }}
      />
    </PaletteDialog>
  );
}

function PaletteBody({ close, choose }: { close: () => void; choose: (run: () => void, page?: true) => void }) {
  const navigate = useNavigate();
  // Whatever was typed while the frame was waiting for this code carries over.
  const [query, setQuery] = useState(takeEarlyQuery);
  const [asked, setAsked] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const terms = useMemo(() => searchTerms(query), [query]);

  // The search follows typing a beat later; the rows that need no network answer at once.
  useEffect(() => {
    const timer = setTimeout(() => setAsked(query.trim()), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);
  const searching = searchTerms(asked).length > 0;
  const results = useQuery({ ...searchQuery(asked, new URLSearchParams(), true), enabled: searching });
  const answered = terms.length > 0 && results.data?.q === query.trim();
  const waiting = terms.length > 0 && !answered && !results.isError;
  const found = terms.length > 0 ? results.data : undefined;
  const foundTerms = useMemo(() => found?.terms ?? searchTerms(found?.q ?? ""), [found?.terms, found?.q]);
  // Enter opens the first answer: its data and page code are made ready while the answers are read.
  useWarmHits(
    useMemo(
      () =>
        found
          ? [
              ...(found.fixes ?? []).map((fix) => ({ itemId: fix.item.id, link: attemptLink(fix) })),
              ...[...found.builds, ...found.ideas].map((hit) => ({ itemId: hit.item.id, link: itemLink(hit) })),
              ...found.attempts.map((hit) => ({ itemId: hit.item.id, link: attemptLink(hit) })),
            ]
          : [],
      [found],
    ),
  );

  const { setOpen: openCapture } = useCapture();
  const { resolved, preference, setPreference } = useTheme();
  const { setHelpOpen } = usePalette();
  const signOut = useSignOut();
  // Read once, when the palette opens: the screen's actions and the recent list.
  const [context] = useState(screenActions);
  const [recent] = useState(recentItems);
  // Threads where the other person said something you haven't read: one row each, newest first, above everything else.
  const unread = useQuery(unreadQuery).data?.threads;
  const ideasList = useIdeas().items;
  const buildsList = useBuilds().items;
  // What this device holds of each thing, so a row shows its cover by the one rule (coverOf).
  const cached = useMemo(
    () => new Map([...ideasList, ...buildsList].map((item) => [item.id, item])),
    [ideasList, buildsList],
  );
  const unreadRows = useMemo(
    () =>
      (unread ?? []).flatMap((thread) => {
        const found = [...ideasList, ...buildsList].find((item) => item.id === thread.itemId);
        return found ? [{ item: found, count: thread.count }] : [];
      }),
    [unread, ideasList, buildsList],
  );

  const entries = useMemo<Entry[]>(() => {
    const action = (
      id: string,
      group: string,
      label: string,
      icon: Icon,
      run: () => void,
      shortcut?: ShortcutId,
      keywords = "",
    ): Entry & { words: string[] } => ({
      id,
      group,
      words: words(`${label} ${keywords}`),
      run,
      row: { id, label, title: <Highlight text={label} terms={terms} />, icon, keys: caps(shortcut) },
    });

    const here = context.flatMap(({ group, actions }) =>
      actions.map((a: ScreenAction) => action(`here-${a.id}`, group, a.label, a.icon, a.run, a.shortcut, a.keywords)),
    );
    const goTo = [...sections, ...workshop].map((section) =>
      action(
        `go-${section.to}`,
        "Go to",
        section.label,
        section.icon,
        () => {
          void navigate({ to: section.to });
          if (section.to === "/search") focusSearch();
        },
        section.shortcut,
        `go to open ${section.to.slice(1)}`,
      ),
    );
    // The styleguide has left the sidebar: it is one palette row away.
    goTo.push(
      action(
        "go-/styleguide",
        "Go to",
        "Styleguide",
        PaletteIcon,
        () => void navigate({ to: "/styleguide" }),
        undefined,
        "go to open design tokens components kitchen tools",
      ),
    );
    goTo.push(
      action(
        "go-/deleted",
        "Go to",
        "Recently deleted",
        TrashIcon,
        () => void navigate({ to: "/deleted" }),
        undefined,
        "go to open restore undo deleted trash bin",
      ),
    );
    goTo.push(
      action(
        "go-/year",
        "Go to",
        "The year",
        CalendarIcon,
        () => void navigate({ to: "/year" }),
        undefined,
        "go to open year review insights statistics success rate so far",
      ),
    );
    // The look back at a week: this one so far, and the one before.
    for (const [id, label, weeks] of [
      ["go-week-this", "This week", 0],
      ["go-week-last", "Last week", -1],
    ] as const) {
      goTo.push(
        action(
          id,
          "Go to",
          label,
          CalendarIcon,
          () => void navigate({ to: "/week/$monday", params: { monday: addWeeks(mondayOf(Date.now()), weeks) } }),
          undefined,
          "go to open week look back digest summary weekly",
        ),
      );
    }
    const general = [
      action("new-idea", "Actions", "New idea", PlusIcon, () => openCapture(true), "capture", "capture add photo note"),
      action(
        "theme",
        "Actions",
        resolved === "dark" ? "Switch to light theme" : "Switch to dark theme",
        resolved === "dark" ? SunIcon : MoonIcon,
        () => setPreference(resolved === "dark" ? "light" : "dark"),
        undefined,
        "appearance mode night day",
      ),
      ...(preference === "system"
        ? []
        : [
            action(
              "theme-system",
              "Actions",
              "Match the system theme",
              SystemThemeIcon,
              () => setPreference("system"),
              undefined,
              "appearance theme automatic",
            ),
          ]),
      action(
        "help",
        "Actions",
        "Show the shortcuts",
        KeyboardIcon,
        () => setHelpOpen(true),
        "help",
        "keyboard keys hotkeys help",
      ),
      action("sign-out", "Actions", "Sign out", SignOutIcon, () => void signOut(), undefined, "log out logout leave"),
    ];
    const matching = <T extends { words: string[] }>(list: T[]) =>
      list.filter((entry) => terms.every((term) => entry.words.some((word) => word.startsWith(term.text))));

    const unreadEntries = unreadRows.map(({ item, count }) => ({
      ...unreadEntry(item, count, navigate),
      page: true as const,
    }));
    if (!terms.length) {
      const items = recent
        .slice(context.length ? 1 : 0)
        .map((item) => ({ ...recentEntry(item, navigate, cached.get(item.id)), page: true as const }));
      return [...here, ...unreadEntries, ...items, ...general, ...goTo];
    }

    // What fixed a problem is said once, under its own caption.
    const fixed = new Set((found?.fixes ?? []).map((fix) => fix.attempt.id));
    const hits = found
      ? (() => {
          const fixes = (found.fixes ?? [])
            .slice(0, PER_KIND)
            .map((fix) => fixEntry(fix, foundTerms, navigate, cached.get(fix.item.id)));
          const worked = found.attempts
            .filter((hit) => hit.attempt.outcome === "success" && !fixed.has(hit.attempt.id))
            .slice(0, PER_KIND)
            .map((hit) => attemptEntry(hit, foundTerms, navigate, "What worked", cached.get(hit.item.id)));
          const things = [
            ...found.builds
              .slice(0, PER_KIND)
              .map((hit) => itemEntry(hit, "Builds", foundTerms, navigate, cached.get(hit.item.id))),
            ...found.ideas
              .slice(0, PER_KIND)
              .map((hit) => itemEntry(hit, "Ideas", foundTerms, navigate, cached.get(hit.item.id))),
          ];
          const failedOnes = found.attempts.filter(
            (hit) => !fixed.has(hit.attempt.id) && isFailure(hit.attempt.outcome),
          );
          // Under what fixed it, the failures are the times it happened (as on the search page); when the question
          // asked what went wrong they lead as that. A print still printing or not answered is just an attempt.
          const failures = failedOnes
            .slice(0, PER_KIND)
            .map((hit) =>
              attemptEntry(
                hit,
                foundTerms,
                navigate,
                found.intent === "failed" ? "What went wrong" : fixed.size ? "Times it happened" : "Attempts",
                cached.get(hit.item.id),
              ),
            );
          const unanswered = found.attempts
            .filter(
              (hit) =>
                !fixed.has(hit.attempt.id) && hit.attempt.outcome !== "success" && !isFailure(hit.attempt.outcome),
            )
            .slice(0, PER_KIND)
            .map((hit) => attemptEntry(hit, foundTerms, navigate, "Attempts", cached.get(hit.item.id)));
          const spools = (found.spools ?? [])
            .slice(0, PER_KIND)
            .map((spool) => spoolEntry(spool, foundTerms, navigate));
          // A problem's words: what fixed it comes first. Then what worked (a settings question is asked to copy the
          // answer), unless the question asked what went wrong: then the failures lead.
          return (
            found.intent === "failed"
              ? [...failures, ...fixes, ...worked, ...things, ...unanswered, ...spools]
              : [...fixes, ...worked, ...things, ...failures, ...unanswered, ...spools]
          ).map((entry) => ({ ...entry, page: true as const }));
        })()
      : [];
    const unreadMatches = unreadEntries.filter((entry) =>
      terms.every((term) => `${entry.row.label} new comment unread`.toLowerCase().includes(term.text)),
    );
    return [...matching(here), ...unreadMatches, ...hits, ...matching([...general, ...goTo])];
  }, [
    context,
    recent,
    unreadRows,
    terms,
    found,
    foundTerms,
    navigate,
    openCapture,
    resolved,
    preference,
    setPreference,
    setHelpOpen,
    signOut,
    cached,
  ]);

  const groups = useMemo<PaletteGroup[]>(() => {
    const result: PaletteGroup[] = [];
    for (const entry of entries) {
      const label = entry.group;
      const last = result[result.length - 1];
      if (last && last.label === label) last.rows.push(entry.row);
      else result.push({ id: `${result.length}`, label, rows: [entry.row] });
    }
    return result;
  }, [entries]);

  const active = entries.find((entry) => entry.id === activeId) ?? entries[0];
  const move = (by: number) => {
    if (!entries.length) return;
    const index = active ? entries.indexOf(active) : 0;
    setActiveId(entries[(index + by + entries.length) % entries.length]?.id ?? null);
  };
  const run = (entry: Entry | undefined) => entry && choose(entry.run, entry.page);

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    const combo = comboOf(event.nativeEvent);
    const act = (fn: () => void) => {
      event.preventDefault();
      fn();
    };
    if (isShortcut("paletteNext", combo)) act(() => move(1));
    else if (isShortcut("palettePrevious", combo)) act(() => move(-1));
    else if (isShortcut("paletteRun", combo)) act(() => run(active));
    else if (isShortcut("paletteClose", combo) || isShortcut("palette", combo)) act(close);
  }

  const failed = results.isError && terms.length > 0;
  return (
    <PaletteSurface
      query={query}
      onQueryChange={(next) => {
        setQuery(next);
        setActiveId(null);
      }}
      groups={groups}
      activeId={active?.id}
      onActiveChange={setActiveId}
      onKeyDown={onKeyDown}
      onRun={(id) => run(entries.find((entry) => entry.id === id))}
      pending={waiting}
      stale={waiting && !!found}
      note={found && answered ? paletteNote(found) : undefined}
      empty={
        failed
          ? { title: "Can't reach the pot", text: "Actions still work. Results come back with the connection." }
          : {
              title: "Nothing in the pot",
              text: "No idea, build, attempt or action goes by that name. Try fewer words.",
            }
      }
      hints={[
        { keys: ["↑", "↓"], label: "Move" },
        { keys: caps("paletteRun") ?? [], label: "Open" },
        { keys: caps("paletteClose") ?? [], label: "Close" },
      ]}
    />
  );
}

type Navigate = ReturnType<typeof useNavigate>;

function unreadEntry(item: ItemView, count: number, navigate: Navigate): Entry {
  const id = `unread-${item.id}`;
  const isIdea = item.stage === "idea";
  const name = itemName(item, isIdea ? "idea" : "build");
  return {
    id,
    group: "New comments",
    run: () =>
      void navigate(
        isIdea
          ? { to: "/ideas/$ideaId", params: { ideaId: item.id }, search: { thread: 1 } as never }
          : { to: "/builds/$buildId", params: { buildId: item.id }, search: { thread: 1 } as never },
      ),
    row: {
      id,
      label: name,
      title: name,
      subtitle: `${count === 1 ? "1 new comment" : `${count} new comments`} · ${isIdea ? "Idea" : "Build"}`,
      photo: rowPicture(item, null),
      icon: CommentIcon,
    },
  };
}

/** A thing's picture in a row: its cover by the one rule when this device has it, else the photo kept or found. */
function rowPicture(cached: ItemView | undefined, photo: { id: string; color: string | null } | null | undefined) {
  if (cached) return coverPhoto(coverOf(cached), "") ?? null;
  return photo ? { src: photoSrc(photo.id, "thumb"), color: photo.color || undefined } : null;
}

/** An attempt's own photo, else its build's cover by the one rule (a plate render), as the build's rows have. */
function attemptPicture(photo: { id: string; color: string | null } | null | undefined, cached?: ItemView) {
  if (photo) return { src: photoSrc(photo.id, "thumb"), color: photo.color || undefined };
  return cached ? rowPicture(cached, null) : null;
}

function recentEntry(item: RecentItem, navigate: Navigate, cached?: ItemView): Entry {
  const id = `recent-${item.id}`;
  return {
    id,
    group: "Recent",
    run: () =>
      void navigate(
        item.kind === "idea"
          ? { to: "/ideas/$ideaId", params: { ideaId: item.id } }
          : { to: "/builds/$buildId", params: { buildId: item.id } },
      ),
    row: {
      id,
      label: item.title,
      title: <CutName>{item.title}</CutName>,
      subtitle: item.kind === "idea" ? "Idea" : "Build",
      photo: rowPicture(cached, item.photo),
      icon: item.kind === "idea" ? IdeasIcon : BuildsIcon,
    },
  };
}

const stageWords = { idea: "Idea", building: "In progress", done: "Done", shelved: "Shelved" } as const;

/** A build's or idea's name with what matched marked: one line, its telling end kept. */
const markedName = (name: string, terms: ReturnType<typeof searchTerms>) => (
  <CutName draw={(part) => <Highlight text={part} terms={terms} />}>{name}</CutName>
);

function itemEntry(
  hit: ItemHit,
  group: string,
  terms: ReturnType<typeof searchTerms>,
  navigate: Navigate,
  cached?: ItemView,
): Entry {
  const id = `item-${hit.item.id}`;
  const name = itemName(hit.item, hit.item.stage === "idea" ? "idea" : "build");
  const isIdea = hit.item.stage === "idea";
  const file = printNameMatch([...(hit.printNames ?? []), ...(hit.fileNames ?? [])], [name, hit.item.note], terms);
  const meta: ReactNode = isIdea
    ? `${hit.item.archivedAt ? "Archived idea" : "Idea"} · captured ${inlineTime(hit.item.createdAt)}`
    : `${stageWords[hit.item.stage]}${hit.attempts ? ` · ${hit.attempts} ${hit.attempts === 1 ? "attempt" : "attempts"}` : ""}`;
  // Found only by the name the printer gave a print or a model file's: the line says so, cut around the match.
  const subtitle: ReactNode = file ? <Highlight text={`${meta} · ${excerpt(file, terms, 26)}`} terms={terms} /> : meta;
  return {
    id,
    group,
    run: () => void navigate(itemLink(hit)),
    row: {
      id,
      label: name,
      title: markedName(name, terms),
      subtitle,
      photo: rowPicture(cached, hit.photo),
      icon: isIdea ? IdeasIcon : BuildsIcon,
      trailing: !isIdea && hit.lastOutcome ? <OutcomeChip outcome={hit.lastOutcome} /> : undefined,
    },
  };
}

function spoolEntry(spool: Spool, terms: ReturnType<typeof searchTerms>, navigate: Navigate): Entry {
  const id = `spool-${spool.id}`;
  const name = [spool.colorName, spool.brand].filter(Boolean).join(" · ") || spool.material;
  return {
    id,
    group: "Spools",
    run: () => void navigate({ to: "/pantry/$spoolId", params: { spoolId: spool.id } }),
    row: {
      id,
      label: `${name}, spool`,
      title: <Highlight text={name} terms={terms} />,
      subtitle: [spool.finish, spool.material, spool.slot ? `loaded in ${spool.slot}` : null].filter(Boolean).join(" "),
      photo: spool.photo ? { src: photoSrc(spool.photo.id, "thumb"), color: spool.photo.color || undefined } : null,
      icon: PantryIcon,
    },
  };
}

function attemptEntry(
  hit: AttemptHit,
  terms: ReturnType<typeof searchTerms>,
  navigate: Navigate,
  group: string,
  cached?: ItemView,
): Entry {
  const id = `attempt-${hit.attempt.id}`;
  const name = itemName(hit.item, "build");
  // The settings the words matched ("bed 70 °C"), so the row shows why it was found.
  const all = summarizeSettings(hit.attempt.settings);
  const hits = (part: string) => highlight(part, terms).some((piece) => piece.match);
  const matched = all.filter(hits).slice(0, 2);
  // Matched through a tag or the note: that part, cut around the match, so the row says why even on one line.
  const tags = [
    ...hit.attempt.failureTags.map((slug) => tagLabel("failure", slug)),
    ...hit.attempt.successNotes.map((slug) => tagLabel("success", slug)),
  ].filter(hits);
  if (!matched.length) matched.push(...tags.slice(0, 1));
  if (!matched.length && hits(hit.attempt.note)) matched.push(excerpt(hit.attempt.note, terms, 40));
  // Found only by the name the printer gave the print: say so, cut around the match (the row is one line).
  const file = printNameMatch(
    [...(hit.printName ? [hit.printName] : []), ...(hit.fileNames ?? [])],
    [name, hit.attempt.note, ...all],
    terms,
  );
  if (file) matched.push(excerpt(file, terms, 26));
  return {
    id,
    group,
    run: () => void navigate(attemptLink(hit)),
    row: {
      id,
      label: `${name}, attempt ${hit.number}`,
      title: markedName(name, terms),
      subtitle: (
        <Highlight
          text={[`Attempt ${hit.number} · ${relativeTime(hit.attempt.printedAt)}`, ...matched].join(" · ")}
          terms={terms}
        />
      ),
      photo: attemptPicture(hit.photo, cached),
      icon: BuildsIcon,
      trailing: <OutcomeChip outcome={hit.attempt.outcome} offTheBed={isOffTheBed(hit.attempt)} />,
    },
  };
}

/** What fixed a problem: the build, the failure it came after and what changed since ("dried the filament"). */
function fixEntry(fix: FixHit, terms: ReturnType<typeof searchTerms>, navigate: Navigate, cached?: ItemView): Entry {
  const id = `fix-${fix.attempt.id}`;
  const name = itemName(fix.item, "build");
  // The problem is what was typed: the line says when, and what changed.
  const after = afterWords(fix.after, []);
  const hits = (part: string) => highlight(part, terms).some((piece) => piece.match);
  // The change the words matched goes first, then the rest; when none did, the note around the match.
  const changes = [...fix.changes.filter(hits), ...fix.changes.filter((change) => !hits(change))];
  const why = !fix.changes.some(hits) && hits(fix.attempt.note) ? [excerpt(fix.attempt.note, terms, 40)] : [];
  return {
    id,
    group: "What fixed it",
    run: () => void navigate(attemptLink(fix)),
    row: {
      id,
      label: `${name}, attempt ${fix.number}`,
      title: markedName(name, terms),
      // What changed comes before when it came after: the row is one line, and the end is what gets cut.
      subtitle: (
        <Highlight
          text={[`Attempt ${fix.number}`, ...why, ...changes, after.charAt(0).toLowerCase() + after.slice(1)].join(
            " · ",
          )}
          terms={terms}
        />
      ),
      photo: attemptPicture(fix.photo, cached),
      icon: BuildsIcon,
      trailing: <OutcomeChip outcome={fix.attempt.outcome} offTheBed={isOffTheBed(fix.attempt)} />,
    },
  };
}

/** The one quiet line above the rows when the answer is not quite what was asked. */
function paletteNote(found: SearchResponse): string | undefined {
  if (found.closest)
    return `${found.closest.length === 2 ? "Nothing has both." : "Nothing has all of them."} Closest first.`;
  return nothingWentWrong(found) ? NOTHING_WENT_WRONG : undefined;
}
