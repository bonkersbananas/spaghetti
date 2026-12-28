import type { Item } from "@shared/api";
import { printsOf } from "@shared/years";
import { Link } from "@tanstack/react-router";

interface YearInBookProps {
  year: number;
  /** Every build and idea; null until they are here, while the line's room is held. */
  items: readonly Item[] | null;
}

/**
 * "2026, in the book": the year just ended, in one quiet line that opens it. Today draws it under the date in the
 * first week of January; it says nothing of a year with no print that got a verdict.
 */
export default function YearInBook({ year, items }: YearInBookProps) {
  const prints = items && printsOf(items, year);
  if (!prints) return <span className="mt-1 block h-lh" />;
  if (!prints.length) return null;
  const worked = prints.filter(({ attempt }) => attempt.outcome === "success").length;
  return (
    <span className="mt-1 block">
      <Link to="/year" search={{ year }} className="hover:text-ink focus-ring touch-target relative rounded-sm">
        <span className="text-ink-soft decoration-ink/30 underline underline-offset-4">{year}, in the book</span>
        <span className="tabular">
          {" · "}
          {prints.length} {prints.length === 1 ? "print" : "prints"}
          {worked > 0 && `, ${worked} worked`}
        </span>
      </Link>
    </span>
  );
}
