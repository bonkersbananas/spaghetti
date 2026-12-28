import { Children, type ReactNode } from "react";
import { cn } from "@/lib/cn";

interface NameFactsProps {
  /** The name: two lines at most, then it gives way. */
  name: ReactNode;
  /** What must always be read whole: which attempt, when, how many. Empty ones are skipped. */
  children: ReactNode;
  className?: string;
}

/**
 * A name with its facts behind it ("Headphone stand · attempt 3 · 2 days ago"). The name gives way to them: a long one
 * is cut after two lines and the facts sit whole on the line under it, never inside what is cut. A dot never begins a
 * line (it hangs in a gutter the frame clips, as MetaList's do).
 */
export function NameFacts({ name, children, className }: NameFactsProps) {
  const facts = Children.toArray(children).filter((child) => child !== "" && child !== null);
  return (
    <span className="block min-w-0 overflow-x-clip">
      <span className="-ml-3 flex flex-wrap items-baseline">
        <span className={cn("ml-3 line-clamp-2 min-w-0 break-words", className)}>{name}</span>
        {facts.map((fact, index) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: the facts are their place in the line.
            key={index}
            className="text-small text-ink-faint relative pl-3 font-medium whitespace-nowrap"
          >
            <span aria-hidden className="absolute left-0 w-3 text-center">
              ·
            </span>
            {fact}
          </span>
        ))}
      </span>
    </span>
  );
}
