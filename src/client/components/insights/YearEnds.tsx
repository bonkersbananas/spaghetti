import type { AttemptFile } from "@shared/api";
import { isOutcome, OUTCOME_LABELS } from "@shared/attempts";
import { dateFormat } from "@shared/date-format";
import { Link } from "@tanstack/react-router";
import { outcomeIcons } from "@/components/builds/Outcome";
import { CoverPicture } from "@/components/ui/CoverPicture";
import { CutName } from "@/components/ui/CutName";
import { MetaList } from "@/components/ui/MetaList";
import { Overline } from "@/components/ui/Overline";
import { cn } from "@/lib/cn";
import { itemName } from "@/lib/item-name";
import type { ItemView } from "@/lib/items";
import { coverOf, printCoverOf } from "@/lib/previews";

/** What a year's end shows of its build and attempt: as the app's lists hold them. */
export interface YearEnd {
  item: Pick<ItemView, "id" | "stage" | "title" | "note" | "linkTitle" | "photos" | "coverPhotoId" | "files"> & {
    attempts: { id: string; outcome: string | null; file: AttemptFile | null }[];
  };
  attempt: { id: string; outcome: string | null; printedAt: number; file: AttemptFile | null };
}

interface YearEndsProps {
  first: YearEnd;
  last: YearEnd;
  /** How many prints came between the two. */
  between: number;
  /** The year is over: its last print is the last, not just the latest. */
  finished: boolean;
  className?: string;
}

const inks = { success: "text-basil-ink", partial: "text-semolina-ink", failed: "text-tomato-ink" } as const;

/**
 * The print a year began with and the one it ended with (or has got to), side by side: large pictures, and under each
 * its name, how it went and its day. A failure is shown as any other print is.
 */
export function YearEnds({ first, last, between, finished, className }: YearEndsProps) {
  return (
    <div className={cn("flex flex-col gap-6", className)}>
      {/* The two share their rows, so how each went stands on one line whichever name is the longer. */}
      <div className="grid grid-cols-2 grid-rows-[auto_auto_auto_auto] gap-x-3 md:gap-x-5">
        <End id="year-first" label="First" {...first} />
        <End id="year-last" label={finished ? "Last" : "Latest"} {...last} />
      </div>
      <p className="font-display text-lead text-ink-soft m-0 text-center">
        {between} {between === 1 ? "print" : "prints"} in between.
      </p>
    </div>
  );
}

function End({ id, label, item, attempt }: YearEnd & { id: string; label: string }) {
  // The print's own photo, else its plate, else what its build leads with.
  const own = printCoverOf(item, attempt);
  const cover = own.kind === "note" ? coverOf(item) : own;
  const outcome = isOutcome(attempt.outcome) ? attempt.outcome : "success";
  const Icon = outcomeIcons[outcome];
  return (
    <section aria-labelledby={id} className="row-span-4 grid min-w-0 grid-rows-subgrid">
      <Overline as="h2" id={id} className="mb-3">
        {label}
        <span className="sr-only"> print</span>
      </Overline>
      <Link
        to="/builds/$buildId"
        params={{ buildId: item.id }}
        search={{ attempt: attempt.id }}
        className="pressable focus-ring row-span-3 grid min-w-0 grid-rows-subgrid rounded-lg"
      >
        <CoverPicture
          cover={cover}
          large
          label
          className="shadow-well aspect-3/4 w-full rounded-lg md:aspect-4/3 xl:aspect-3/4"
        />
        {/* A note card that is the name standing in has said it already: its row stays empty. */}
        <span className="mt-2.5 min-w-0">
          {!(cover.kind === "note" && cover.fromTitle) && (
            <CutName two className="text-body text-ink font-semibold text-balance">
              {itemName(item).text}
            </CutName>
          )}
        </span>
        <MetaList className="text-small text-ink-faint mt-0.5">
          <span className={cn("flex items-center gap-1.5 font-semibold", inks[outcome])}>
            <Icon size={16} weight="bold" aria-hidden />
            {OUTCOME_LABELS[outcome]}
          </span>
          {dateFormat({ day: "numeric", month: "short" }).format(attempt.printedAt)}
        </MetaList>
      </Link>
    </section>
  );
}
