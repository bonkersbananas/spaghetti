import type { JournalEntry as Entry, Item, Person } from "@shared/api";
import { creditedTo } from "@shared/attempts";
import { Link } from "@tanstack/react-router";
import { JournalEntry } from "@/components/journal/JournalEntry";
import { Button } from "@/components/ui/Button";
import { Section } from "@/components/ui/Section";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/cn";

interface LatelyProps {
  /** "November so far". */
  label: string;
  /** The month in one sentence: null while it loads, "" when there is nothing to say yet. */
  summary: string | null;
  /** Newest first. */
  entries: Entry[];
  items: Map<string, Item>;
  people: Map<string, Person>;
  via: (agentId: string | null | undefined) => string | undefined;
}

/** How many of the newest entries Today shows. */
export const LATELY_ENTRIES = 3;

/**
 * The journal's head: the month in one sentence (the sentence the journal writes under the same heading), then
 * the newest entries as quiet rows. Hidden when there is nothing to say and nothing happened.
 */
export function Lately({ label, summary, entries, items, people, via }: LatelyProps) {
  if (!entries.length && !summary) return null;
  // In a month's first days the newest entries are still the month before's: those rows say their date, not just a
  // time of day, and with nothing from this month at all the block isn't headed with it.
  const today = new Date();
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1).getTime();
  // Said by the entries alone, without waiting for the sentence, so the heading doesn't change under the eye.
  const earlierOnly = !summary && entries.every((entry) => entry.at < monthStart);
  return (
    <Section
      id="today-lately"
      title={earlierOnly ? "Lately" : label}
      size="overline"
      aside={
        <Link
          to="/year"
          className="text-small text-ink-faint hover:text-ink focus-ring touch-target relative -my-2 rounded-sm py-2 whitespace-nowrap"
        >
          See the year
        </Link>
      }
      description={
        summary === null && !earlierOnly ? (
          <Skeleton className="h-6 w-64 max-w-full" />
        ) : (
          summary && <p className="font-display text-title text-ink">{summary}</p>
        )
      }
    >
      <div className="flex flex-col gap-1">
        {entries.slice(0, LATELY_ENTRIES).map((entry, index) => {
          const item = items.get(entry.itemId);
          if (!item) return null;
          const attempt = item.attempts.find((candidate) => candidate.id === entry.attemptId);
          return (
            // Phones show two: the third is a scroll further down a page that is already long.
            <div key={entry.key} className={cn(index >= 2 && "max-md:hidden")}>
              <JournalEntry
                entry={entry}
                item={item}
                person={people.get((attempt ? creditedTo(attempt) : entry.by) ?? "")}
                via={via(entry.via)}
                when={entry.at < monthStart ? "date" : "time"}
                compact
              />
            </div>
          );
        })}
      </div>
      <Link to="/journal" className="focus-ring self-start rounded-sm">
        <Button variant="quiet" size="sm" tabIndex={-1} className="-ml-3">
          See the whole journal
        </Button>
      </Link>
    </Section>
  );
}
