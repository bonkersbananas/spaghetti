import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

interface DayLineProps {
  /** The heading level it stands for: one above the cards it names. */
  as?: "h2" | "h3";
  id?: string;
  className?: string;
  children: ReactNode;
}

/**
 * A quiet day word over a run of cards in one list of the same kind ("Today", "Yesterday", "Saturday"), where many
 * cards in a row would otherwise not say which day they came: this week's ideas. A label in the small faint face,
 * sentence case so it never reads as a group's overline, with no rule and nothing sticky.
 */
export function DayLine({ as: Tag = "h3", id, className, children }: DayLineProps) {
  return (
    <Tag id={id} className={cn("text-small text-ink-faint font-sans font-semibold", className)}>
      {children}
    </Tag>
  );
}
