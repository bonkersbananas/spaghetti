import { Children, type ReactNode } from "react";
import { cn } from "@/lib/cn";

interface MetaListProps {
  /** The pieces, in order: "Black PLA", "0.20 mm", "bed 60 °C". Empty ones are skipped. */
  children: ReactNode;
  className?: string;
  /** Classes for the dots between pieces. */
  separatorClassName?: string;
  /** The last two pieces wrap together as one, so a line never ends on a single piece ("brim" on its own). */
  keepEndTogether?: boolean;
}

/**
 * A line of short pieces with a dot between them ("Black PLA · 0.20 mm ·
 * Textured PEI") that wraps cleanly: a dot never begins or ends a line.
 *
 * Each piece carries its dot on its left, in a gutter the row hangs into;
 * the frame clips that gutter, so the dot of a piece that starts a line is
 * cut away, and nothing trails at the end of the line before. It clips
 * sideways only: a control in the line keeps its 44 px hit area.
 */
export function MetaList({ children, className, separatorClassName, keepEndTogether }: MetaListProps) {
  const items = Children.toArray(children).filter((child) => child !== "" && child !== null);
  if (!items.length) return null;
  const dot = (
    <span aria-hidden className={cn("text-ink-ghost absolute left-0 w-4 text-center", separatorClassName)}>
      ·
    </span>
  );
  const piece = (item: ReactNode, key: number | string) => (
    <span key={key} className="relative flex max-w-full min-w-0 items-center pl-4">
      {dot}
      {item}
    </span>
  );
  // The last two share one frame that wraps as a whole; inside it each still has its own dot.
  const together = keepEndTogether && items.length > 2;
  const single = together ? items.slice(0, -2) : items;
  return (
    <span className={cn("block min-w-0 overflow-x-clip", className)}>
      <span className="-ml-4 flex flex-wrap items-center gap-y-1">
        {single.map((item, index) => piece(item, index))}
        {together && (
          <span className="flex max-w-full min-w-0 flex-wrap items-center">
            {items.slice(-2).map((item, index) => piece(item, `end${index}`))}
          </span>
        )}
      </span>
    </span>
  );
}
