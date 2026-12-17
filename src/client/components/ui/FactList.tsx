import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A few facts about one thing, as label and value rows ("Build volume · 256 × 256 × 260 mm"): the labels are one quiet
 * column, the values start together beside them, and rows are told apart by space, not lines.
 * On a narrow card the value goes under its label's line only when it can't fit beside it.
 */
export function FactList({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("flex flex-col", className)}>{children}</dl>;
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="text-small flex flex-wrap items-baseline gap-x-4 gap-y-0.5 py-1.5">
      <dt className="text-ink-faint w-28 shrink-0">{label}</dt>
      <dd className="text-ink-soft tabular min-w-0 flex-1">{children}</dd>
    </div>
  );
}
