import type { ComponentPropsWithRef, ReactNode } from "react";
import { cn } from "@/lib/cn";

/*
 * Tags on ideas (decision 0100): short words people give an idea ("40C3", "Gifts") to narrow the inbox by. The pieces
 * here are small, with their glyphs drawn inline: the Ideas screen's first load carries the filter chips.
 */

/** A small "#", the mark of a tag, drawn here so no icon joins a first load. */
function Hash({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="12"
      height="12"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      className={cn("shrink-0", className)}
    >
      <path d="M6.5 2.5 5 13.5M11 2.5 9.5 13.5M2.75 6h11M2.25 10.25h11" />
    </svg>
  );
}

/** An eye struck through: "all but this" on a tag filter. */
function Hidden() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <path d="M2.5 2.5 13.5 13.5M6.6 6.65A2 2 0 0 0 9.35 9.4M4.3 4.4C2.9 5.35 1.9 6.65 1.5 8c.9 2.6 3.5 4.5 6.5 4.5 1.3 0 2.5-.35 3.55-.95M7 3.55c.33-.03.66-.05 1-.05 3 0 5.6 1.9 6.5 4.5-.3.85-.75 1.65-1.35 2.35" />
    </svg>
  );
}

/** A cross for taking a tag off, drawn here (12 px). */
function Cross() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="12"
      height="12"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="m4 4 8 8M12 4l-8 8" />
    </svg>
  );
}

interface TagChipProps {
  children: string;
  /** Takes it off the idea (no undo: adding it again is one tap). Left out, the tag only shows. */
  onRemove?: () => void;
  className?: string;
}

/**
 * A tag an idea has: a fact, so a soft neutral pill like a `Chip`, its words after a faint "#"; the cross at its end
 * takes it off (44 px to tap).
 */
export function TagChip({ children, onRemove, className }: TagChipProps) {
  return (
    <span
      className={cn(
        "rounded-pill text-small bg-ink/6 text-ink-soft inline-flex h-7 shrink-0 items-center font-semibold md:h-6",
        onRemove ? "pl-2" : "px-2.5",
        className,
      )}
    >
      <Hash className="text-ink-faint mr-1" />
      {children}
      {onRemove && (
        <button
          type="button"
          data-roving=""
          aria-label={`Take off ${children}`}
          title="Take off"
          onClick={onRemove}
          className="pressable focus-ring touch-target text-ink-faint hover:text-ink rounded-pill relative ml-0.5 inline-flex h-full items-center pr-2 pl-1"
        >
          <Cross />
        </button>
      )}
    </span>
  );
}

/**
 * The quiet way to add a tag: "# Tag" in words, no ring and no fill, so an idea without tags shows no empty slot and the
 * dashed offers (`OfferChip`, a suggestion to take) keep their meaning. It opens the `TagField` line.
 */
export function TagButton({
  children = "Tag",
  className,
  ...props
}: Omit<ComponentPropsWithRef<"button">, "children"> & { children?: ReactNode }) {
  return (
    <button
      type="button"
      data-roving=""
      className={cn(
        "pressable focus-ring touch-target rounded-pill text-small text-ink-soft hover:bg-ink/5 hover:text-ink relative inline-flex h-7 shrink-0 items-center gap-1 px-2.5 font-semibold",
        className,
      )}
      {...props}
    >
      <Hash />
      {children}
    </button>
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
 * faint "#". On, it is "only this" (the ink pill with the count) or "all but this" (the ink pill, an eye struck through
 * and the words struck through, no count): either way ink means a filter is on, and the `FilterNote` under the row
 * says which in words. A tap turns it on as "only" and off again; the note offers the other way.
 */
export function TagFilterChip({ children, count, state, className, ...props }: TagFilterChipProps) {
  return (
    <button
      type="button"
      data-roving=""
      aria-pressed={state !== null}
      aria-label={state === "hide" ? `${children}, hidden` : `${children}, ${count}`}
      className={cn(
        "pressable focus-ring touch-target rounded-pill text-small relative inline-flex h-9 shrink-0 items-center gap-1.5 pr-3.5 pl-3 font-semibold md:h-8",
        state ? "bg-select text-on-select" : "bg-cream text-ink-soft shadow-soft hover:text-ink",
        className,
      )}
      {...props}
    >
      {state === "hide" ? <Hidden /> : <Hash className={state ? "opacity-70" : "text-ink-faint"} />}
      <span className={cn(state === "hide" && "decoration-on-select/60 line-through decoration-2")}>{children}</span>
      {state !== "hide" && (
        <span className={cn("tabular font-medium", state ? "opacity-70" : "text-ink-faint")}>{count}</span>
      )}
    </button>
  );
}

/**
 * The quiet line under a filter row while a filter hides ideas, so nothing seems lost: what it does in words ("Hiding
 * 23 from 40C3") and its actions as quiet words after it ("Only 40C3 instead", "Show all").
 */
export function FilterNote({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <p className="text-small text-ink-soft flex flex-wrap items-center gap-x-1 gap-y-0.5" aria-live="polite">
      <span className="mr-1">{children}</span>
      {actions}
    </p>
  );
}

/** One of `FilterNote`'s actions: quiet words, a 44 px tap. */
export function FilterNoteAction({ className, ...props }: ComponentPropsWithRef<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "pressable focus-ring touch-target text-ink hover:bg-ink/5 rounded-pill relative inline-flex h-7 items-center px-2 font-semibold",
        className,
      )}
      {...props}
    />
  );
}
