import { nameEnd } from "@shared/name-end";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

interface CutNameProps {
  children: string;
  /** The face, size and ink. */
  className?: string;
  /** Draws a part of the name (a search marks the words it matched). */
  draw?: (part: string) => ReactNode;
}

/**
 * A name on one line that keeps the end that tells it from its siblings (`nameEnd`): "Pocket Slide Box (T1) 40x7… R10
 * 1R2C", so three prints of one family never look the same. A name that fits, or ends in plain words, reads as with
 * `truncate`. For a row or a card whose whole name is a tap away.
 */
export function CutName({ children, className, draw = (part) => part }: CutNameProps) {
  const [start, end] = nameEnd(children);
  if (!end) return <span className={cn("block min-w-0 truncate", className)}>{draw(children)}</span>;
  return (
    <span className={cn("flex min-w-0", className)}>
      <span className="min-w-0 truncate">{draw(start)}</span>
      <span className="shrink-0 whitespace-pre">{draw(end)}</span>
    </span>
  );
}
