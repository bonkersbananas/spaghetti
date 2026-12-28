import { Children, type ReactNode } from "react";
import { cn } from "@/lib/cn";

interface NameFactsProps {
  /** The name: two lines at most, then it gives way. */
  name: ReactNode;
  /** What must always be read whole: which attempt, when, how many. Empty ones are skipped. */
  children?: ReactNode;
  /** A fact said here only from md, before the others: a phone says it somewhere else on the row. */
  fromMd?: ReactNode;
  className?: string;
  /** The facts' own type, when they are as loud as the name. */
  factClassName?: string;
  /** One line from md, where a second would push a picture down. */
  oneLine?: boolean;
}

/**
 * A name with its facts behind it ("Headphone stand · attempt 3 · 2 days ago"). The name gives way to them: a long one
 * is cut after two lines and the facts sit whole on the line under it, never inside what is cut. A dot never begins a
 * line (it hangs in a gutter the frame clips, as MetaList's do).
 */
export function NameFacts({
  name,
  children,
  fromMd,
  className,
  factClassName = "text-small text-ink-faint font-medium",
  oneLine,
}: NameFactsProps) {
  const fact = (words: ReactNode, key: number | string, only?: string) => (
    <span key={key} className={cn("relative shrink-0 pl-3 whitespace-nowrap", factClassName, only)}>
      {/* Part of the row's words ("Gear wall · attempt 1"): read out, it is the pause between the name and the fact. */}
      <span className="text-ink-faint absolute left-0 w-3 text-center font-medium">{" · "}</span>
      {words}
    </span>
  );
  return (
    <span className="block min-w-0 overflow-x-clip">
      <span className={cn("-ml-3 flex flex-wrap items-baseline", oneLine && "md:flex-nowrap")}>
        <span className={cn("ml-3 line-clamp-2 min-w-0 break-words", oneLine && "md:line-clamp-1", className)}>
          {name}
        </span>
        {fromMd && fact(fromMd, "md", "max-md:hidden")}
        {Children.toArray(children).map((words, index) => (words === "" ? null : fact(words, index)))}
      </span>
    </span>
  );
}
