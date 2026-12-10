import type { ComponentPropsWithRef } from "react";
import { cn } from "@/lib/cn";
import { Hash } from "./Hash";

/* Tags as a page's filters (decision 0100): small, in the Ideas screen's first load. */

/** The chip's mark, drawn here so no icon joins a first load: a "#", or for "all but" an eye struck through. */
function Mark({ hide, className }: { hide: boolean; className?: string }) {
  if (!hide) return <Hash className={className} />;
  return (
    <svg
      viewBox="0 0 16 16"
      width={hide ? 14 : 12}
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth={hide ? 1.5 : 1.75}
      strokeLinecap="round"
      className={className}
    >
      <path
        d={
          hide
            ? "M2.5 2.5l11 11M6.6 6.6a2 2 0 0 0 2.8 2.8M4.3 4.4C2.8 5.4 1.9 6.7 1.5 8c.9 2.6 3.5 4.5 6.5 4.5 1.3 0 2.5-.4 3.5-1M7 3.5h1c3 0 5.6 1.9 6.5 4.5-.3.9-.8 1.7-1.4 2.4"
            : "M6.5 2.5 5 13.5M11 2.5 9.5 13.5M2.75 6h11M2.25 10.25h11"
        }
      />
    </svg>
  );
}

export type TagFilterState = "only" | "hide" | null;

interface TagFilterChipProps extends Omit<ComponentPropsWithRef<"button">, "children"> {
  children: string;
  /** How many ideas in the inbox carry it. */
  count: number;
  /** Off; "only" (just these ideas); "hide" (all but these). */
  state: TagFilterState;
}

/**
 * A tag among Ideas' filters: a filter chip like "Has a model" (cream at rest, the ink pill once on), its words after a
 * faint "#". On, it is "only this" (the ink pill, "#") or "all but this" (the ink pill, an eye struck through in place of
 * the "#"), the count kept either way so a tap never moves the chips after it: ink means a filter is on, and the `FilterNote` under the row
 * says which in words. A tap turns it on as "only" and off again; the note offers the other way.
 */
export function TagFilterChip({ children, count, state, className, ...props }: TagFilterChipProps) {
  return (
    <button
      type="button"
      data-roving=""
      aria-pressed={state !== null}
      aria-label={`${state === "hide" ? "All but " : ""}${children}, ${count}`}
      className={cn(
        "pressable focus-ring touch-target rounded-pill text-small relative inline-flex h-9 shrink-0 items-center gap-1.5 pr-3.5 pl-3 font-semibold md:h-8",
        state ? "bg-select text-on-select" : "bg-cream text-ink-soft shadow-soft hover:text-ink",
        className,
      )}
      {...props}
    >
      {/* One 14 px box for either mark, so turning "all but" on or off never moves the chips after it. */}
      <span className="inline-flex w-3.5 shrink-0 justify-center">
        <Mark
          hide={state === "hide"}
          className={state ? (state === "only" ? "opacity-70" : undefined) : "text-ink-faint"}
        />
      </span>
      {/* Struck through for "all but": the same width, so ink "40C3 6" alone says which way it is on. */}
      <span className={cn(state === "hide" && "decoration-on-select/70 line-through decoration-2")}>{children}</span>
      <span className={cn("tabular font-medium", state ? "opacity-70" : "text-ink-faint")}>{count}</span>
    </button>
  );
}
