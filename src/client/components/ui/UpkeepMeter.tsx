import { cn } from "@/lib/cn";

/**
 * How far through its interval a task is: a thin bar that fills toward the next time it is due. It stays
 * basil while there is time and turns semolina once due: a fact, not an alarm.
 */
export function UpkeepMeter({
  fraction,
  label,
  mark,
  className,
}: {
  /** 0 at "just done", 1 when due; more than 1 is shown full. */
  fraction: number;
  /** What it says in words, for screen readers: "12 of 20 print hours". */
  label: string;
  /** A short, slim, fainter mark instead of a full-width bar, for a task that isn't due yet: it sits beside its words. */
  mark?: boolean;
  className?: string;
}) {
  const filled = Math.min(1, Math.max(0, fraction));
  return (
    // biome-ignore lint/a11y/useSemanticElements: a styled bar; <meter> can't be drawn to the design.
    <span
      role="meter"
      aria-label="Time since it was done"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(filled * 100)}
      aria-valuetext={label}
      className={cn(
        "bg-ink/8 block overflow-hidden rounded-full",
        mark ? "h-1 w-10 shrink-0 opacity-70" : "h-1.5 w-full",
        className,
      )}
    >
      <span
        className={cn(
          "duration-base block h-full rounded-full transition-[width] ease-out",
          fraction >= 1 ? "bg-semolina" : "bg-ink-soft",
        )}
        style={{ width: `${Math.max(filled * 100, filled > 0 ? 4 : 0)}%` }} // design-lint-ignore: a share of the bar is data
      />
    </span>
  );
}
