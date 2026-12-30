import type { Item } from "@shared/api";
import { OUTCOME_LABELS, type Outcome } from "@shared/attempts";
import { fixSentence, type Insights, type LongBuild, type RateRow } from "@shared/insights";
import { ENDS_FROM, neighbourYears, printsOf, shownYear, yearsWithPrints } from "@shared/years";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { outcomeDots } from "@/components/builds/Outcome";
import { OutcomeStrip } from "@/components/builds/OutcomeStrip";
import { OpenNotebook } from "@/components/illustrations/OpenNotebook";
import { MonthBars } from "@/components/insights/MonthBars";
import { Mosaic } from "@/components/insights/Mosaic";
import { RateRows } from "@/components/insights/RateRows";
import { YearEnds } from "@/components/insights/YearEnds";
import { PageHeader } from "@/components/shell/PageHeader";
import { CutName } from "@/components/ui/CutName";
import { EmptyState } from "@/components/ui/EmptyState";
import { BuildsIcon } from "@/components/ui/icons";
import { Photo } from "@/components/ui/Photo";
import { Section } from "@/components/ui/Section";
import { Skeleton } from "@/components/ui/Skeleton";
import { StepNav } from "@/components/ui/StepNav";
import { cn } from "@/lib/cn";
import { readYear } from "@/lib/filters";
import { useHotkeys } from "@/lib/hotkeys";
import { insightsQuery } from "@/lib/insights";
import { buildsQuery, ideasQuery } from "@/lib/items";
import { photoSrc } from "@/lib/previews";
import { useDay } from "@/lib/use-now";
import { WrappedWayIn } from "@/wrapped/WayIn";

export const Route = createFileRoute("/_app/year")({
  validateSearch: readYear,
  component: Year,
});

function Year() {
  const { year: asked } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // Which years have prints comes from the builds and ideas the app already holds: their attempts say when.
  const builds = useQuery(buildsQuery);
  const ideas = useQuery(ideasQuery);
  const items = [...(builds.data ?? []), ...(ideas.data ?? [])];
  const years = yearsWithPrints(items);
  // Wait for them before choosing, unless they aren't coming (offline with nothing saved).
  const choosing = builds.isLoading || ideas.isLoading;
  // "So far", the year and its month are the clock's: a page left open is redrawn when the day changes.
  useDay();
  const current = new Date().getFullYear();
  const year = shownYear(asked, current, years);
  // This year, or none, asked for: which year that means isn't known yet, and the title mustn't say the wrong one.
  const undecided = choosing && (asked ?? current) === current;
  const { data } = useQuery({ ...insightsQuery(year), enabled: !choosing });

  const { previous, next } = choosing ? {} : neighbourYears(year, years);
  const go = (to: number) => void navigate({ to: "/year", search: { year: to } });
  const goPrevious = previous === undefined ? undefined : () => go(previous);
  const goNext = next === undefined ? undefined : () => go(next);
  useHotkeys({ yearPrevious: goPrevious, yearNext: goNext });

  // The years either side, once this one is up: ← and → then answer at once.
  const loaded = !!data;
  useEffect(() => {
    if (!loaded) return;
    for (const other of [previous, next]) if (other !== undefined) void queryClient.prefetchQuery(insightsQuery(other));
  }, [loaded, queryClient, previous, next]);

  // In the header on a laptop, where it takes no room from the pictures; a row of its own under it on a phone.
  const steps = (className: string) =>
    (goPrevious || goNext) && (
      <StepNav
        label="Years"
        at={year}
        previous={goPrevious}
        next={goNext}
        previousText={{ label: String(previous), name: `Previous year, ${previous}` }}
        nextText={{ label: String(next), name: `Next year, ${next}` }}
        previousShortcut="yearPrevious"
        nextShortcut="yearNext"
        className={className}
      />
    );

  return (
    <>
      <PageHeader
        title={undecided ? "The year" : `${year}${year === current ? " so far" : ""}`}
        subtitle="What the prints add up to, and what helped."
        actions={steps("[&>span]:hidden")}
      />
      <WrappedWayIn stays />
      {steps("mb-10 md:hidden")}
      {!data ? (
        <div className="flex flex-col gap-8" aria-hidden>
          <Skeleton className="h-16 w-72 max-w-full" />
          <Skeleton className="h-44 w-full rounded-xl md:max-w-3xl" />
        </div>
      ) : data.prints === 0 ? (
        <EmptyState
          illustration={<OpenNotebook />}
          title={year < current ? `Nothing printed in ${year}` : "Nothing printed yet this year"}
        >
          {year < current
            ? "No print that year got a verdict."
            : "Once there are prints with a verdict, this page adds them up."}
        </EmptyState>
      ) : (
        <Story insights={data} finished={year < current} items={items} />
      )}
    </>
  );
}

const sentenceLink = "text-ink decoration-ink/30 hover:decoration-ink underline underline-offset-4";

/**
 * Where the blocks stand from lg. With the first and last print, those are a column of their own from xl, beside the
 * figures (closer together there, so that three digits still fit beside the share) and the months, over the other
 * pictures; between lg and xl, where that column would leave the figures no room, they are a row between the two.
 */
const plain = { wide: "lg:col-span-2", months: "lg:row-start-2", columns: "lg:row-start-3" };
const withEnds = {
  wide: "lg:col-span-2 xl:col-span-1 xl:gap-x-8",
  months: "lg:row-start-3 xl:row-start-2",
  columns: "lg:row-start-4 xl:row-start-3",
};

const percent = (insights: Insights) => Math.round((insights.outcomes.success / insights.prints) * 100);

function Story({ insights, finished, items }: { insights: Insights; finished: boolean; items: Item[] }) {
  const { outcomes, year } = insights;
  // The year's first and last print, from the builds this device holds: with their pictures, also offline.
  const prints = insights.prints >= ENDS_FROM ? printsOf(items, year) : [];
  const first = prints[0];
  const last = prints.at(-1);
  const ends = first && last && first !== last;
  const rows = ends ? withEnds : plain;
  const through = finished ? 11 : new Date().getMonth();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-12 pb-10 md:pb-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:gap-x-20 lg:gap-y-16">
      <section
        aria-label="In numbers"
        className={cn("flex flex-row flex-wrap items-end gap-x-8 gap-y-5 md:gap-16", rows.wide)}
      >
        <Figure value={String(insights.prints)} words={insights.prints === 1 ? "print" : "prints"} />
        {outcomes.success > 0 ? (
          <Link to="/journal" search={{ outcome: "success", year }} className="group focus-ring rounded-md">
            <Figure
              link
              value={`${percent(insights)}%`}
              words="worked"
              tone={percent(insights) > 0 ? "basil" : undefined}
            />
          </Link>
        ) : (
          <Figure value="0%" words="worked" />
        )}
        {(outcomes.partial > 0 || outcomes.failed > 0) && (
          <p className="text-lead text-ink-soft w-full text-balance">
            {outcomes.partial > 0 && (
              <Link to="/journal" search={{ outcome: "partial", year }} className={sentenceLink}>
                <Count outcome="partial" count={outcomes.partial} /> came out {OUTCOME_LABELS.partial.toLowerCase()}
              </Link>
            )}
            {outcomes.partial > 0 && outcomes.failed > 0 && ", and "}
            {outcomes.failed > 0 && (
              <Link to="/journal" search={{ outcome: "failed", year }} className={sentenceLink}>
                <Count outcome="failed" count={outcomes.failed} /> turned to spaghetti
              </Link>
            )}
            .
          </p>
        )}
      </section>

      {ends && (
        <YearEnds
          first={first}
          last={last}
          between={insights.prints - 2}
          finished={finished}
          className="max-w-2xl lg:col-span-2 lg:row-start-2 xl:col-span-1 xl:col-start-2 xl:row-span-2 xl:row-start-1"
        />
      )}

      {insights.made.length > 0 && (
        <div className={cn("contents lg:col-start-2 lg:flex lg:flex-col lg:gap-12", rows.columns)}>
          <Section id="made" title="What got made" size="overline">
            <Mosaic builds={insights.made} total={insights.madeTotal} />
          </Section>
          {insights.longestBuilds.length > 0 && <Tries builds={insights.longestBuilds} />}
        </div>
      )}

      <Section id="by-month" title="Prints by month" size="overline" className={cn(rows.wide, rows.months)}>
        <MonthBars months={insights.months} through={through} />
      </Section>

      <div className={cn("contents lg:col-start-1 lg:flex lg:flex-col lg:gap-16", rows.columns)}>
        {(insights.byMaterial.length > 0 || insights.byPlate.length > 0) && (
          <div className="grid gap-12 md:grid-cols-2 md:gap-12">
            {insights.byMaterial.length > 0 && (
              <Rates title="By material" id="by-material" rows={insights.byMaterial} year={year} />
            )}
            {insights.byPlate.length > 0 && <Rates title="By plate" id="by-plate" rows={insights.byPlate} />}
          </div>
        )}

        {insights.failures.length > 0 && (
          <Section id="went-wrong" title="What went wrong, and what helped" size="overline">
            <ul className="m-0 flex list-none flex-col gap-5 p-0">
              {insights.failures.map((failure, index) => {
                const fixed = fixSentence(failure.fixes);
                // The same fixes again (one attempt carried both tags) are said once, then pointed back to.
                const before = fixed
                  ? insights.failures.slice(0, index).find((other) => fixSentence(other.fixes) === fixed)
                  : undefined;
                return (
                  <li key={failure.slug} className="flex flex-col gap-0.5">
                    <Link
                      to="/search"
                      search={{ tag: failure.slug }}
                      className="font-display text-title text-ink focus-ring touch-target relative w-fit rounded-md text-pretty"
                    >
                      {failure.label}
                      {/* After a sentence, the count takes a line of its own: it isn't part of what was said. */}
                      <span
                        className={cn(
                          "text-ink-faint tabular text-lead font-sans",
                          failure.label.length > 30 ? "block" : "ml-2",
                        )}
                      >
                        noted on {failure.count} {failure.count === 1 ? "print" : "prints"}
                      </span>
                    </Link>
                    <p className="text-body text-ink-soft">
                      {before
                        ? `Fixed the same ways as ${before.label}.`
                        : fixed
                          ? `${fixed.charAt(0).toUpperCase()}${fixed.slice(1)}.`
                          : "Nothing has fixed it yet."}
                    </p>
                  </li>
                );
              })}
            </ul>
          </Section>
        )}
      </div>

      {insights.made.length === 0 && insights.longestBuilds.length > 0 && (
        <div className={cn("lg:col-start-2", rows.columns)}>
          <Tries builds={insights.longestBuilds} />
        </div>
      )}
    </div>
  );
}

/** The builds that took the most attempts: their picture, name and how each attempt went. */
function Tries({ builds }: { builds: LongBuild[] }) {
  return (
    <Section id="tries" title="Took the most tries" size="overline" as="h3">
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {builds.map((build) => (
          <li key={build.itemId}>
            <Link
              to="/builds/$buildId"
              params={{ buildId: build.itemId }}
              className="pressable focus-ring hover:bg-ink/4 -mx-2 flex items-center gap-3.5 rounded-lg p-2"
            >
              {build.photo ? (
                <Photo
                  src={photoSrc(build.photo.id, "thumb")}
                  alt=""
                  color={build.photo.color}
                  className="size-14 shrink-0 rounded-md"
                />
              ) : (
                <span
                  className="bg-ink/5 text-ink-faint flex size-14 shrink-0 items-center justify-center rounded-md"
                  aria-hidden
                >
                  <BuildsIcon size={22} />
                </span>
              )}
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <CutName className="text-body text-ink font-semibold">
                  {build.title?.trim() || "Untitled build"}
                </CutName>
                <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <OutcomeStrip
                    // Few enough dots that "18 attempts" shares their line on a phone.
                    most={8}
                    attempts={build.outcomes.map((outcome, index) => ({
                      id: String(index),
                      number: index + 1,
                      outcome,
                      offBed: build.offBed?.[index] ?? false,
                    }))}
                  />
                  <span className="text-small text-ink-faint tabular whitespace-nowrap">{build.attempts} attempts</span>
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** A small outcome dot in the color the bars use, so a sentence explains the chart. Decorative: the words say it. */
function Dot({ outcome }: { outcome: Outcome }) {
  return (
    <span aria-hidden className={`${outcomeDots[outcome]} mr-2 inline-block size-2.5 rounded-full align-middle`} />
  );
}

/** A link's dot and its number, kept together: the dot never ends a line with its words on the next. */
function Count({ outcome, count }: { outcome: Outcome; count: number }) {
  return (
    <span className="whitespace-nowrap">
      <Dot outcome={outcome} />
      {count}
    </span>
  );
}

/** `link`: it stands in a link, and its word is underlined as the sentence's links are. */
function Figure({ value, words, tone, link }: { value: string; words: string; tone?: "basil"; link?: boolean }) {
  return (
    <p className="flex items-baseline gap-3">
      <span className={`font-display tabular text-figure ${tone === "basil" ? "text-basil-ink" : "text-ink"}`}>
        {value}
      </span>
      <span
        className={cn(
          "text-lead text-ink-soft",
          link && "decoration-ink/30 group-hover:decoration-ink underline underline-offset-4",
        )}
      >
        {words}
      </span>
    </p>
  );
}

/** `year`: each name leads to the Journal with that material's prints of the year. */
function Rates({ title, id, rows, year }: { title: string; id: string; rows: RateRow[]; year?: number }) {
  return (
    <Section id={id} title={title} size="overline" className="min-w-0">
      <RateRows
        rows={rows}
        label={
          year
            ? (row) => (
                <Link
                  to="/journal"
                  search={{ material: row.label, year }}
                  // On touch screens the link spreads over its whole row, a little past it (the row is the positioned
                  // ancestor, so the name's truncation doesn't clip it): the name, the bar and the figure are one 44 px tap.
                  className="focus-ring rounded-sm hover:underline pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1.5 pointer-coarse:after:content-['']"
                >
                  {row.label}
                </Link>
              )
            : undefined
        }
      />
    </Section>
  );
}
