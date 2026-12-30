import type { Spool } from "@shared/api";
import { outcomeLabel } from "@shared/attempts";
import { gramsText } from "@shared/ledger";
import { daysAgo } from "@shared/time";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/Button";
import { MetaList } from "@/components/ui/MetaList";
import { RemainingMeter } from "@/components/ui/RemainingMeter";
import { Section } from "@/components/ui/Section";
import { TimeText } from "@/components/ui/TimeText";
import { spoolUsageQuery } from "@/lib/pantry-queries";
import { useTimeText } from "@/lib/use-now";

/**
 * Grams left as the page's one big figure, with the two things to do about it: weigh the spool, or
 * change what it held when new. "About" because prints come off by the slicer's estimate.
 */
export function GramsHero({
  spool,
  disabled,
  onWeigh,
  onSetWeight,
}: {
  spool: Spool;
  disabled?: boolean;
  onWeigh: () => void;
  onSetWeight: () => void;
}) {
  const { gramsLeft, netGrams } = spool;
  const since = useTimeText((now) => (spool.weighedAt ? `weighed ${daysAgo(spool.weighedAt, now)}` : "since new"));
  if (gramsLeft === null) return null;
  return (
    <section
      aria-labelledby="grams-left"
      className="bg-cream shadow-soft flex flex-col gap-4 rounded-xl p-5 md:max-w-md"
    >
      <div className="flex flex-col gap-1">
        <span id="grams-left" className="text-small text-ink-soft font-semibold">
          Left on the spool
        </span>
        <span className="text-display text-ink tabular leading-none">
          {gramsLeft > 0 ? (
            <>
              <span className="text-small text-ink-faint mr-1.5 font-sans font-medium">about</span>
              {gramsText(gramsLeft)}
            </>
          ) : (
            "Empty"
          )}
        </span>
        <div className="mt-1 flex flex-wrap items-center gap-x-3">
          <RemainingMeter remaining={spool.remaining} showLabel />
          <MetaList className="text-small text-ink-faint">
            {[netGrams ? `of ${gramsText(netGrams)}` : "", since].filter(Boolean).map((piece) => (
              <span key={piece}>{piece}</span>
            ))}
          </MetaList>
        </div>
      </div>
      <div className="flex gap-2">
        <Button variant="primary" size="sm" disabled={disabled} onClick={onWeigh}>
          Weigh it
        </Button>
        <Button variant="quiet" size="sm" disabled={disabled} onClick={onSetWeight}>
          Set the weight
        </Button>
      </div>
    </section>
  );
}

/** What used the spool, newest first, quietly: "Bath tugboat, attempt 3 · 66 g". */
export function UsedBy({ spool }: { spool: Spool }) {
  const { data } = useQuery(spoolUsageQuery(spool.id));
  if (spool.gramsLeft === null || !data) return null;
  const rows = [
    ...data.usage.map((entry) => ({ at: entry.at, kind: "used" as const, entry })),
    ...data.weighings.map((weighing) => ({ at: weighing.at, kind: "weighed" as const, weighing })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 8);
  if (!rows.length) return null;
  return (
    <Section id="used-by" title="What used it" size="title">
      {/* On touch screens a row is 44 px and its link is the whole row; the margin keeps the list as far from its heading. */}
      <ul className="flex flex-col gap-2.5 md:max-w-md pointer-coarse:-my-2.5 pointer-coarse:gap-0">
        {rows.map((row) => (
          <li
            key={row.kind === "used" ? row.entry.attemptId : row.weighing.id}
            className="text-body relative flex items-baseline justify-between gap-4 pointer-coarse:min-h-11 pointer-coarse:items-center pointer-coarse:py-1"
          >
            {row.kind === "used" ? (
              <>
                <Link
                  to="/builds/$buildId"
                  params={{ buildId: row.entry.itemId }}
                  className="focus-ring text-ink flex min-w-0 flex-wrap gap-x-1 rounded-sm hover:underline pointer-coarse:after:absolute pointer-coarse:after:inset-0 pointer-coarse:after:content-['']"
                >
                  {/* A long name gives way, its comma with it; which attempt and how it went always show whole, on a line of
                      their own where a narrow column leaves the name less than 6 rem. */}
                  <span className="max-w-max shrink grow basis-24 truncate">
                    {row.entry.title || "Untitled build"},{" "}
                  </span>
                  <span>
                    attempt {row.entry.number}
                    <span className="text-ink-faint">
                      {" "}
                      · {outcomeLabel(row.entry.outcome)?.toLowerCase() ?? "no verdict yet"}
                    </span>
                  </span>
                </Link>
                <span className="text-ink-soft tabular shrink-0">
                  {row.entry.approximate ? "about " : ""}
                  {gramsText(row.entry.grams)}
                  {!row.entry.counted && <span className="sr-only"> (before the last weighing)</span>}
                </span>
              </>
            ) : (
              <>
                <span className="text-ink-soft">
                  Weighed <TimeText time={row.weighing.at} as={daysAgo} />
                </span>
                <span className="text-ink tabular shrink-0 font-semibold">
                  {gramsText(row.weighing.gramsLeft)} left
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}
