import { filterByTag, tagUses, tagUsesAmong } from "@shared/idea-tags";
import { modelOf } from "@shared/model-mark";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import type { UpNextMenu } from "@/components/ideas/IdeaCard";
import { IdeaFilters, useTagFilter } from "@/components/ideas/IdeaFilters";
import { IdeaGroups } from "@/components/ideas/IdeaGroups";
import { LazyStartedIdeas, useStartedDrawn } from "@/components/ideas/LazyStartedIdeas";
import { startedIdeas } from "@/components/ideas/started";
import { UpNextStrip } from "@/components/ideas/UpNextStrip";
import { EmptyPot } from "@/components/illustrations/EmptyPot";
import { PageHeader } from "@/components/shell/PageHeader";
import { RecentlyDeletedLink } from "@/components/shell/RecentlyDeletedLink";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { FootButton } from "@/components/ui/FootButton";
import { ArchiveIcon, PlusIcon } from "@/components/ui/icons";
import { Section } from "@/components/ui/Section";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { WayIn } from "@/components/ui/WayIn";
import { useVia } from "@/lib/agents-query";
import { useArrived } from "@/lib/arrived";
import { capturedHere, useCapture } from "@/lib/capture";
import { shortcutCaps, useHotkeys } from "@/lib/hotkeys";
import { useArchivedIdeas, useBuilds, useIdeas } from "@/lib/items";
import { useListPicker } from "@/lib/list-picker";
import { scrollBehavior } from "@/lib/motion";
import { peopleQuery, sessionQuery } from "@/lib/queries";
import { dropUpNext, moveUpNext, setUpNext, splitQueue } from "@/lib/up-next";
import { useIsDesktop } from "@/lib/use-media-query";
import { useDay } from "@/lib/use-now";
import { useWarmSoon } from "@/lib/warm-soon";
import { WrappedWayIn } from "@/wrapped/WayIn";

// The way to the wishlists on phones, a pill in the header: on demand, so desktop (which has the sidebar) never loads it.
const WishlistLink = lazy(() =>
  import("@/components/wishlist/WishlistLink").then((m) => ({ default: m.WishlistLink })),
);

// The line that says what a tag filter hides (decision 0100): it loads soon after the first screen, or once one is on.
const TagNote = lazy(() => import("@/components/ideas/TagNote"));
const loadTagNote = () => import("@/components/ideas/TagNote");

// The archived tiles (decision 0094) load when the foot is opened: they are not in the inbox's first load.
const ArchivedIdeas = lazy(() => import("@/components/ideas/ArchivedIdeas"));
const loadArchived = () => void import("@/components/ideas/ArchivedIdeas");
// The phone's way in at the top opens the same ideas in a sheet.
const ArchivedSheet = lazy(() =>
  import("@/components/ideas/ArchivedIdeas").then((m) => ({ default: m.ArchivedSheet })),
);

export const Route = createFileRoute("/_app/ideas/")({
  component: Ideas,
});

/** The inbox's grid: two columns on phones, more on desktop. */
const gridClass = "grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-5 xl:grid-cols-4";

function Ideas() {
  // The archived list says "Archived yesterday" outside IdeaGroups: the whole page follows the day.
  useDay();
  useListPicker();
  const { items: all, isPending, error, refetch } = useIdeas();
  const { queue, rest: inbox } = splitQueue(all);
  // "Has a model" / "Needs designing", beside The rest: the shared filter row (ChipRow), one tap each, tap again to
  // see everything; ink means a filter is narrowing the grid. They narrow the inbox, not Up next (already picked), and
  // are only offered once an idea there has a model.
  // The idea U just put back in the inbox, for IdeaGroups to open its fold if it landed in one.
  const [reveal, setReveal] = useState<string>();
  const [modelFilter, setModelFilter] = useState<"model" | "design" | null>(null);
  const modelCount = inbox.filter((item) => modelOf(item)).length;
  const filter = modelCount > 0 ? modelFilter : null;
  const byModel = filter ? inbox.filter((item) => !!modelOf(item) === (filter === "model")) : inbox;
  // Tags (decision 0100): only this one, or all but it, remembered on this device; with the model chips, both apply.
  // Like them, a tag narrows the inbox, never Up next, which is already picked.
  // Each chip counts what picking it would leave on the grid: with a model chip on, the ideas that chip keeps.
  const uses = filter ? tagUsesAmong(inbox, byModel) : tagUses(inbox);
  const tagged = useTagFilter();
  const tagUse = uses.find((use) => use.key === tagged.filter?.key);
  const tagFilter = tagUse ? tagged.filter : null;
  // An idea captured on this device since the app opened shows whatever the tag filter says, so it never lands hidden.
  const everything = tagFilter
    ? byModel.filter((item) => capturedHere.has(item.id) || filterByTag([item], tagFilter).length > 0)
    : byModel;
  // The note's chunk comes shortly after the first screen, so a tap on a tag shows it at once.
  useWarmSoon(loadTagNote);
  // Ideas that were started stay here, after the rest: they are the builds that began as an idea.
  const { items: builds } = useBuilds();
  const started = startedIdeas(builds);
  const startedDrawn = useStartedDrawn();
  const { data: people } = useQuery(peopleQuery);
  const { data: user } = useQuery(sessionQuery);
  const me = user?.id;
  const { landed } = useCapture();
  const arrived = useArrived();
  // Up next comes first, so on a phone an idea you just captured can land under the fold: bring it
  // into view, so you see it land.
  useEffect(() => {
    if (!landed) return;
    const frame = requestAnimationFrame(() => {
      const card = document.querySelector(`main [data-picks] a[href^="/ideas/${landed}"]`);
      if (card && card.getBoundingClientRect().top > window.innerHeight * 0.6) {
        card.scrollIntoView({ block: "center", behavior: scrollBehavior() });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [landed]);
  const via = useVia();
  const byId = new Map(people?.map((person) => [person.id, person]));
  const queryClient = useQueryClient();
  const isDesktop = useIsDesktop();
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const menuFor = (item: (typeof all)[number], index: number): UpNextMenu => ({
    queued: index >= 0,
    onToggle: () => setUpNext(queryClient, item, index < 0),
    onMoveUp: index > 0 ? () => moveUpNext(queryClient, queue, item.id, -1) : undefined,
    onMoveDown: index >= 0 && index < queue.length - 1 ? () => moveUpNext(queryClient, queue, item.id, 1) : undefined,
    wish: item,
    canArchive: true,
  });
  // U, [ and ] act on the card J and K stopped on: the keyboard's way to the card's menu. A moved card keeps the focus.
  const picked = () => {
    const href = document.activeElement?.closest("main [data-picks] a[href^='/ideas/']")?.getAttribute("href");
    const id = href?.split("/").pop();
    return id ? all.find((idea) => idea.id === id) : undefined;
  };
  const onPicked =
    (act: (idea: (typeof all)[number]) => void, toggles = false, leaves = false) =>
    () => {
      const idea = picked();
      if (!idea || idea.pending) return;
      const queued = queue.some((item) => item.id === idea.id);
      // An archived idea leaves the page: focus goes to the next card (else the one before), so J keeps going from
      // there instead of starting again at the top.
      let neighbour: string | undefined;
      if (leaves) {
        const links = [...document.querySelectorAll<HTMLAnchorElement>("main [data-picks] a[href^='/ideas/']")];
        const here = links.findIndex((link) => link.getAttribute("href") === `/ideas/${idea.id}`);
        neighbour = (links[here + 1] ?? links[here - 1])?.getAttribute("href") ?? undefined;
      }
      act(idea);
      if (leaves) {
        // Only once the card has really left (an archive refused or held back offline leaves it, and focus with it).
        let left = 0;
        const own = `main [data-picks] a[href="/ideas/${idea.id}"]`;
        const land = () => {
          if (document.querySelector(own)) {
            if (++left < 30) setTimeout(land, 50);
            return;
          }
          const active = document.activeElement;
          // Focus already somewhere real (the person moved on) stays there.
          if (active && active !== document.body) return;
          const link = neighbour
            ? document.querySelector<HTMLElement>(`main [data-picks] a[href="${neighbour}"]`)
            : null;
          link?.focus();
        };
        requestAnimationFrame(() => setTimeout(land, 0));
        return;
      }
      // The card lands elsewhere in the page: the focused node is replaced, so find it again once it has, where it is
      // now (U moves it between Up next and the inbox). The copy it left fades out a moment longer, and focus there
      // would leave with it.
      const list = queued !== toggles ? "[aria-label='Up next']" : ":not([aria-label='Up next'])";
      // Back in the inbox it may land in a fold: that opens for it (IdeaGroups `reveal`), a render later, so look for it
      // again for a moment.
      if (list !== "[aria-label='Up next']") setReveal(idea.id);
      const target = `main [data-picks]${list} a[href="/ideas/${idea.id}"]`;
      let tries = 0;
      const find = () => {
        const link = document.querySelector<HTMLElement>(target);
        if (link) link.focus();
        else if (++tries < 12) setTimeout(find, 50);
      };
      requestAnimationFrame(() => setTimeout(find, 0));
    };
  useHotkeys({
    listUpNext: isDesktop
      ? onPicked((idea) => setUpNext(queryClient, idea, !queue.some((queued) => queued.id === idea.id)), true)
      : undefined,
    listArchive: isDesktop
      ? onPicked((idea) => void import("@/lib/archive").then((m) => m.archiveIdea(queryClient, idea)), false, true)
      : undefined,
    listMoveEarlier: isDesktop ? onPicked((idea) => moveUpNext(queryClient, queue, idea.id, -1)) : undefined,
    listMoveLater: isDesktop ? onPicked((idea) => moveUpNext(queryClient, queue, idea.id, 1)) : undefined,
  });
  // The model chips count what they would leave with the tag filter on, as the tag chips do with them.
  const underTag = tagFilter ? filterByTag(inbox, tagFilter) : inbox;
  const has = underTag.filter((item) => modelOf(item)).length;
  const filters = (modelCount > 0 || uses.length > 0) && (
    <IdeaFilters
      modelCount={modelCount}
      has={has}
      needs={underTag.length - has}
      model={filter}
      onModel={setModelFilter}
      uses={uses}
      tag={tagFilter}
      onTag={tagged.setFilter}
      lead={tagged.lead}
    />
  );
  const grid = (
    <>
      {tagUse && tagFilter && (
        // Its own boundary, a line tall while its chunk comes, so the grid under it never waits or jumps.
        <div className="-mt-1 mb-4 min-h-7 md:mt-0">
          <Suspense fallback={null}>
            <TagNote
              use={tagUse}
              filter={tagFilter}
              hidden={byModel.length - everything.length}
              onTag={tagged.setFilter}
            />
          </Suspense>
        </div>
      )}
      {filter && !everything.length && (
        // The filters that emptied the inbox stay right above, so this says which one takes you back.
        <p className="text-body text-ink-soft">
          {tagFilter && tagUse
            ? `${filter === "model" ? "No idea" : "Every idea"} ${tagFilter.mode === "only" ? "tagged" : "without"} ${tagUse.label} ${filter === "model" ? "has a model yet" : "has a model"}. Tap “${filter === "model" ? "Has a model" : "Needs designing"}” again to see them.`
            : filter === "model"
              ? "Nothing here has a model yet. Tap “Has a model” again to see every idea."
              : "Everything here has a model. Tap “Needs designing” again to see every idea."}
        </p>
      )}
      <IdeaGroups
        items={everything}
        // Under "The rest" (an h2) the time groups are h3; with no inbox heading they are the page's h2s, as the cards were.
        section={queue.length > 0 ? 3 : 2}
        filterKey={`${filter ?? "all"}-${tagFilter ? `${tagFilter.mode}:${tagFilter.key}` : "all"}`}
        reveal={reveal}
        person={(item) => byId.get(item.createdBy)}
        via={(item) => via(item.createdVia)}
        menuFor={(item) => menuFor(item, -1)}
        landed={(item) => item.id === landed || arrived.has(item.id)}
      />
    </>
  );

  return (
    <>
      <PageHeader
        title="Ideas"
        subtitle="The inbox. Every print starts as a half-thought."
        phoneAside={
          !isDesktop &&
          me && (
            // Its own boundary, so the header never waits for it; it grows leftwards, so search and the avatar stay put.
            <Suspense fallback={null}>
              <WishlistLink me={me} ideas={all} people={people ?? []} />
            </Suspense>
          )
        }
      />
      <WrappedWayIn />
      {!isPending && !isDesktop && <ArchivedWayIn />}
      {isPending ? (
        <div className={gridClass} aria-hidden>
          {Array.from({ length: 8 }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity.
            <CardSkeleton key={index} aspect="portrait" />
          ))}
        </div>
      ) : all.length || started.length ? (
        <>
          {queue.length > 0 && (
            <Section id="up-next-heading" title="Up next" count={queue.length} className="mb-8 md:mb-10">
              <UpNextStrip
                queue={queue}
                menuFor={menuFor}
                landed={(item) => item.id === landed || arrived.has(item.id)}
                dragFor={(item) =>
                  isDesktop && queue.length > 1
                    ? {
                        dragging: dragged === item.id,
                        over: over === item.id && dragged !== item.id,
                        onDragStart: () => setDragged(item.id),
                        onDragEnd: () => {
                          setDragged(null);
                          setOver(null);
                        },
                        onDragOver: () => setOver(item.id),
                        onDrop: () => {
                          if (dragged) dropUpNext(queryClient, queue, dragged, item.id);
                          setDragged(null);
                          setOver(null);
                        },
                      }
                    : undefined
                }
              />
            </Section>
          )}
          {!all.length && startedDrawn && (
            <p className="text-body text-ink-soft mb-2">Nothing new in the pot. What you started is below.</p>
          )}
          {inbox.length > 0 &&
            (queue.length > 0 ? (
              // One section for the inbox under Up next, the filters on its heading's second line; the newest cards sit
              // right under it (no heading of their own), the time groups after them.
              <Section id="inbox-heading" title="The rest" aside={filters || undefined} asideAfter>
                {grid}
              </Section>
            ) : (
              <>
                {filters && <div className="mb-4 md:mb-5">{filters}</div>}
                {grid}
              </>
            ))}
          <LazyStartedIdeas builds={builds} />
        </>
      ) : error ? (
        <IdeasUnreachable onRetry={() => void refetch()} />
      ) : (
        <IdeasEmpty />
      )}
      {!isPending && (
        // The page's foot: what is put away and what was deleted, quietly, under one margin.
        <div className="mt-10">
          <ArchivedFoot />
          <RecentlyDeletedLink className="" />
        </div>
      )}
    </>
  );
}

/** The server can't be reached and there is nothing to show yet. The offline strip above says why. */
function IdeasUnreachable({ onRetry }: { onRetry: () => void }) {
  return (
    <EmptyState
      illustration={<EmptyPot />}
      title="The pot is out of reach"
      action={
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      Your ideas will be here when the connection is back. Anything you capture meanwhile is kept on this device.
    </EmptyState>
  );
}

function IdeasEmpty() {
  const { setOpen } = useCapture();
  // On desktop the sidebar's "New idea" is the screen's one primary action.
  const isDesktop = useIsDesktop();
  return (
    <EmptyState
      illustration={<EmptyPot />}
      title="Nothing simmering yet"
      action={
        <Button
          variant={isDesktop ? "secondary" : "primary"}
          icon={PlusIcon}
          shortcut={shortcutCaps("capture")}
          onClick={() => setOpen(true)}
        >
          Capture an idea
        </Button>
      }
    >
      Snap a photo of something that could be printed, or jot down a line. Titles can wait; tidy up later.
    </EmptyState>
  );
}

/**
 * On a phone the foot is three screens down: a quiet "Archived 4" under the header opens them in a sheet (nothing is
 * drawn while there are none). It sits in the header's bottom padding, so the first photo moves by a few pixels only.
 */
function ArchivedWayIn() {
  const { items } = useArchivedIdeas();
  const [open, setOpen] = useState(false);
  const none = items.length === 0;
  // The sheet closes itself when the last idea is brought back; forget that it was open, or the next archive reopens it.
  useEffect(() => {
    if (none) setOpen(false);
  }, [none]);
  if (none) return null;
  return (
    // Up 8 px into the room under the subtitle, and clearly more room under it than Up next has above its strip, so it
    // reads as the header's footnote, not part of that heading (the first photo moves down 8 px for it).
    <div className="-mt-6 mb-3 h-5">
      <WayIn
        icon={ArchiveIcon}
        count={items.length}
        label={`Archived ideas, ${items.length}`}
        onOpen={() => setOpen(true)}
        onPrefetch={loadArchived}
      >
        Archived
      </WayIn>
      {open && (
        <Suspense fallback={null}>
          <ArchivedSheet open={open} onOpenChange={setOpen} />
        </Suspense>
      )}
    </div>
  );
}

/** The one quiet way to the archived ideas, at the foot of the inbox (decision 0094): nothing is drawn while there are none. */
function ArchivedFoot() {
  const { items } = useArchivedIdeas();
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  return (
    <div>
      <FootButton open={open} onOpen={() => setOpen(!open)} onPrefetch={loadArchived}>
        Archived {items.length}
      </FootButton>
      {open && (
        <Suspense fallback={null}>
          <ArchivedIdeas />
        </Suspense>
      )}
    </div>
  );
}
