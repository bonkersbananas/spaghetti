import type { Item, Person } from "@shared/api";
import { monthLabel, summaryLine } from "@shared/journal";
import { isOffTheBed } from "@shared/print-progress";
import { foldSame, isPhotographed, samePrintKey } from "@shared/same-print";
import { backBurnerIdea } from "@shared/today";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { lazy, Suspense, useMemo } from "react";
import { BedCards } from "@/components/builds/PrintingCard";
import { EmptyPot } from "@/components/illustrations/EmptyPot";
import { SpoolStrand } from "@/components/illustrations/SpoolStrand";
import { PageHeader } from "@/components/shell/PageHeader";
import { BackBurner } from "@/components/today/BackBurner";
import { InThePrinter } from "@/components/today/InThePrinter";
import { Lately } from "@/components/today/Lately";
import { NeedsYou } from "@/components/today/NeedsYou";
import { NotificationsOfferGate } from "@/components/today/NotificationsOfferGate";
import { PickUpAgain, pickUpAgain } from "@/components/today/PickUpAgain";
import { Since } from "@/components/today/Since";
import { UpNext, upNextIdeas } from "@/components/today/UpNext";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { CheckIcon, PlusIcon } from "@/components/ui/icons";
import { Section } from "@/components/ui/Section";
import { CardSkeleton, RowSkeleton } from "@/components/ui/Skeleton";
import { useVia } from "@/lib/agents-query";
import { askingAttempts, printingAttempts } from "@/lib/builds";
import { useCapture } from "@/lib/capture";
import { cn } from "@/lib/cn";
import { itemName } from "@/lib/item-name";
import { useBuilds, useIdeas } from "@/lib/items";
import { journalQuery, summaryQuery } from "@/lib/journal";
import { useListPicker } from "@/lib/list-picker";
import { duration, ease } from "@/lib/motion";
import { useScreenActions } from "@/lib/palette";
import { printerQuery, spoolsQuery } from "@/lib/pantry-queries";
import { peopleQuery } from "@/lib/queries";
import { useScout, waitingPicks } from "@/lib/scout";
import { useStickyColumn } from "@/lib/sticky-column";
import { useDueUpkeep } from "@/lib/upkeep";
import { useNow } from "@/lib/use-now";

const ScoutSection = lazy(() => import("@/components/scout/ScoutSection"));

export const Route = createFileRoute("/_app/today")({
  // Phones have no Today: what it showed is the top of the Journal (the Now block), so old links, push
  // notifications and the Home Screen icon (start_url /today) land there. Desktop keeps the page.
  beforeLoad: () => {
    if (!window.matchMedia("(min-width: 48rem)").matches) throw redirect({ to: "/journal", replace: true });
  },
  component: Today,
});

const everything = new URLSearchParams();

/** This month, local time: where the journal's "so far" sentence counts from. */
function thisMonth(now: number) {
  const date = new Date(now);
  return {
    start: new Date(date.getFullYear(), date.getMonth(), 1).getTime(),
    end: new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime() - 1,
  };
}

/**
 * The front door: what is printing, where to pick up again, what is loaded, what happened lately and one old
 * idea to look at again. Every section is drawn only when it has something to say, so a quiet day is a quiet
 * page; a brand-new notebook gets a welcome instead.
 */
function Today() {
  useListPicker();
  const stickyColumn = useStickyColumn();
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const { setOpen } = useCapture();
  const now = useNow(60_000);
  const builds = useBuilds();
  const ideas = useIdeas();
  const via = useVia();
  const { data: people } = useQuery(peopleQuery);
  const byId = useMemo(() => new Map<string, Person>(people?.map((person) => [person.id, person])), [people]);
  const printer = useQuery(printerQuery);
  const spools = useQuery(spoolsQuery);
  const hasDueUpkeep = useDueUpkeep().length > 0;
  const hasScoutPicks = waitingPicks(useScout()).length > 0;

  const month = thisMonth(now);
  const journal = useInfiniteQuery(journalQuery(everything));
  const summary = useQuery(summaryQuery(month.start, month.end));
  const page = journal.data?.pages[0];
  const items = useMemo(() => new Map<string, Item>(page?.items.map((item) => [item.id, item])), [page]);

  const live = printer.data?.bridge?.progress;
  const onBed = useMemo(() => printingAttempts(builds.items, now, live), [builds.items, now, live]);
  // Answered prints that still ask which build they are stay beside them until someone places them.
  const asking = useMemo(() => askingAttempts(builds.items, now), [builds.items, now]);
  const cards = useMemo(() => [...onBed, ...asking], [onBed, asking]);
  // Lately leaves out every print shown in a card above, the answered ones still asking too.
  const onBedIds = useMemo(() => new Set(cards.map(({ attempt }) => attempt.id)), [cards]);
  const waiting = useMemo(() => pickUpAgain(builds.items), [builds.items]);
  const queued = useMemo(() => upNextIdeas(ideas.items), [ideas.items]);
  const burner = useMemo(() => backBurnerIdea(ideas.items, now), [ideas.items, now]);
  // The newest entries, without the print already shown on the bed.
  const entries = useMemo(
    () =>
      foldSame(
        (page?.entries ?? []).filter((entry) => !(entry.attemptId && onBedIds.has(entry.attemptId))),
        // A run of identical prints is one row, the newest.
        (entry) => {
          const item = page?.items.find((one) => one.id === entry.itemId);
          const attempt = item?.attempts.find((one) => one.id === entry.attemptId);
          return item && attempt ? samePrintKey(attempt, attempt.print, isPhotographed(item.photos, attempt.id)) : null;
        },
      ).map(({ head }) => head),
    [page, onBedIds],
  );

  const toBuild = (buildId: string, attemptId: string) =>
    void navigate({ to: "/builds/$buildId", params: { buildId }, search: { attempt: attemptId, finish: "1" } });
  useScreenActions(
    "Today",
    onBed.slice(0, 3).map(({ item, attempt }) => ({
      id: `finish-${attempt.id}`,
      label: `Finish attempt ${attempt.number} of ${itemName(item).text}`,
      icon: CheckIcon,
      keywords: "finish print outcome done how did it go",
      run: () => toBuild(item.id, attempt.id),
    })),
  );

  const loading = builds.isPending || ideas.isPending;
  const brandNew = !loading && builds.items.length === 0 && ideas.items.length === 0;
  const hasPrinter = !!printer.data && Object.keys(printer.data.slots).length > 0 && (spools.data?.length ?? 0) > 0;
  const summaryText = summary.data ? summaryLine(summary.data) : "";
  const lately = entries.length > 0 || summaryText !== "";
  // "All quiet" only once everything that could fill the page has answered (not while offline with nothing saved:
  // a paused query isn't loading), or it would show first and then swap to the blocks.
  const settling = journal.isLoading || summary.isLoading || printer.isLoading || spools.isLoading;
  const quiet =
    !loading &&
    !settling &&
    !brandNew &&
    cards.length === 0 &&
    waiting.length === 0 &&
    queued.length === 0 &&
    !burner &&
    !hasScoutPicks &&
    !hasPrinter &&
    !lately;

  // The left column holds the prints, the scout's picks and the back burner; with none of them it is not drawn.
  const leftHasContent = loading || cards.length > 0 || hasScoutPicks || !!burner;

  const subtitle = new Date(now).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  // What is on the plate is counted and named on its own: what is still printing, then the prints that came off it
  // and wait for "how did it go?" (the words Builds uses), then an answered print that only asks which build it is,
  // "Which build?", whether or not something is printing.
  const printing = onBed.filter(({ attempt }) => !isOffTheBed(attempt));
  const toAnswer = onBed.filter(({ attempt }) => isOffTheBed(attempt));
  const sections = [
    { id: "today-bed", title: "On the bed", prints: printing },
    { id: "today-to-answer", title: "Prints to answer", prints: toAnswer },
    { id: "today-which-build", title: "Which build?", prints: asking },
  ].filter(({ prints }) => prints.length > 0);
  const bedSection =
    cards.length > 0 ? (
      <div className="flex flex-col gap-10">
        {sections.map(({ id, title, prints }, index) => (
          <Section
            key={id}
            id={index === 0 ? "today-bed" : id}
            title={title}
            size="overline"
            count={prints.length > 1 ? prints.length : undefined}
          >
            <BedCards prints={prints} people={byId} via={via} />
          </Section>
        ))}
      </div>
    ) : null;

  return (
    <>
      <PageHeader title="Today" subtitle={subtitle} />
      <Since />
      <NeedsYou comments={!loading} upkeep={hasDueUpkeep} />
      {brandNew ? (
        <EmptyState
          illustration={<EmptyPot />}
          title="Nothing on the stove yet"
          action={
            <Button variant="secondary" icon={PlusIcon} onClick={() => setOpen(true)}>
              New idea
            </Button>
          }
        >
          Capture an idea or start a build. What's printing and what to pick up next will show here.
        </EmptyState>
      ) : quiet ? (
        <EmptyState
          illustration={<SpoolStrand />}
          title="All quiet in the kitchen"
          action={
            <Link to="/ideas" className="focus-ring rounded-md">
              <Button variant="secondary" tabIndex={-1}>
                See the ideas
              </Button>
            </Link>
          }
        >
          Nothing is printing and nothing is waiting. Pick an idea and put it on the bed.
        </EmptyState>
      ) : (
        // On a phone the blocks run in one column in the order below (bed, up next, pick up, printer, month, back burner).
        // From lg they sit in two columns, the prints and the scout's picks on the left, and the printer, Up next, Pick up
        // again and the month in the sticky column on the right (a tall column of rows beside the cards, instead of a
        // blank half page); the wrappers vanish (display: contents) until then so `order` can mix them.
        <div className="flex flex-col gap-10 lg:flex-row lg:items-start lg:gap-14">
          <div
            data-picks
            className={cn(
              "contents lg:min-w-0 lg:flex-3 lg:flex-col lg:gap-10",
              leftHasContent ? "lg:flex" : "lg:hidden",
            )}
          >
            <div className="order-1 empty:hidden">
              {loading ? (
                <div className="flex flex-col gap-4" aria-hidden>
                  <CardSkeleton />
                  <RowSkeleton />
                  <RowSkeleton />
                  <RowSkeleton />
                </div>
              ) : (
                // The last print leaves the same way as the others, and the section with it.
                <AnimatePresence initial={false}>
                  {bedSection && (
                    <m.div
                      key="bed"
                      exit={{
                        opacity: 0,
                        scale: 0.98,
                        transition: { duration: reduce ? 0 : duration.base, ease: ease.inOut },
                      }}
                    >
                      {bedSection}
                    </m.div>
                  )}
                </AnimatePresence>
              )}
            </div>
            <div className="order-2 empty:hidden">
              {!loading && hasScoutPicks && (
                <Suspense fallback={null}>
                  <ScoutSection where="today" />
                </Suspense>
              )}
            </div>
            <div className="order-6 empty:hidden">
              {!loading && <BackBurner idea={burner} person={burner ? byId.get(burner.createdBy) : undefined} />}
            </div>
            {/* Last in the column, under what is happening: it never pushes a print waiting for its answer down. */}
            {leftHasContent && <NotificationsOfferGate className="order-7 empty:hidden" />}
          </div>
          <div
            ref={stickyColumn}
            className={cn(
              "sticky-column contents lg:min-w-0 lg:gap-10",
              // Alone (nothing on the bed, no picks, no back burner) it is the page: two columns of blocks, not a
              // narrow strip beside a blank half.
              leftHasContent
                ? "lg:flex lg:flex-2 lg:flex-col"
                : "lg:grid lg:flex-1 lg:grid-cols-2 lg:items-start lg:gap-x-14",
            )}
          >
            <div data-picks className="order-2 empty:hidden lg:order-2">
              {!loading && <UpNext ideas={ideas.items} />}
            </div>
            <div data-picks className="order-3 empty:hidden">
              {!loading && <PickUpAgain builds={builds.items} />}
            </div>
            <div className="order-4 empty:hidden lg:order-1">
              {printer.data && spools.data && (
                <InThePrinter setup={printer.data.setup} slots={printer.data.slots} spools={spools.data} />
              )}
            </div>
            <div className="order-5 empty:hidden lg:pt-4">
              <Lately
                label={`${monthLabel(month.start)} so far`}
                summary={summary.data ? summaryText : summary.isPending ? null : ""}
                entries={entries}
                items={items}
                people={byId}
                via={via}
              />
            </div>
          </div>
        </div>
      )}
      {/* With no left column to hold it (nothing on the bed, no picks, or a welcome instead of the columns) it sits last, at the column's width. */}
      {(brandNew || quiet || !leftHasContent) && <NotificationsOfferGate className="mt-10 empty:hidden lg:max-w-2xl" />}
    </>
  );
}
