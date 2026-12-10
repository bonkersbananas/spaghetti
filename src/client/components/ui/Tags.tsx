import type { ComponentPropsWithRef, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { OfferMore } from "./ForOffer";
import { PlusIcon } from "./icons";

/*
 * Tags on ideas (decision 0100): short words people give an idea ("40C3", "Gifts") to narrow the inbox by. The pieces
 * here are small, with their glyphs drawn inline: the Ideas screen's first load carries the filter chips.
 */

/** A small "#", the mark of a tag, drawn here so no icon joins a first load. */
export function Hash({ className }: { className?: string }) {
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

/** A cross for taking a tag off or dismissing an offer, drawn here (12 px). */
export function Cross() {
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
 * A tag an idea has: a fact, so a soft neutral pill like a `Chip`, its words after a faint "#"; the cross at its end,
 * after a hairline, takes it off (44 px to tap). Exactly as wide and tall as the offer (`TagOffer`) it may have been.
 */
export function TagChip({ children, onRemove, className }: TagChipProps) {
  return (
    <span
      className={cn(
        "rounded-pill text-small bg-ink/6 text-ink-soft inline-flex h-7 shrink-0 items-stretch border border-transparent font-semibold md:h-6",
        className,
      )}
    >
      {/* The metrics of a suggested tag's offer (OfferChip, OfferMore): taking one, the tag stands exactly where it was. */}
      <span className={cn("inline-flex items-center gap-1.5 pl-2.5", onRemove ? "pr-2.5" : "pr-3.5")}>
        <span className="inline-flex w-3.5 justify-center">
          <Hash className="text-ink-faint" />
        </span>
        {children}
      </span>
      {onRemove && (
        <OfferMore
          data-roving=""
          label={`Take off ${children}`}
          icon={<Cross />}
          onClick={onRemove}
          className="text-ink-faint"
        />
      )}
    </span>
  );
}

/**
 * The quiet way to add a tag: a plus and "Tag", the app's add wording (as "Add a file"), no ring and no fill, so it reads
 * as a control and never as one more tag; so an idea without tags shows no empty slot and the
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
      <PlusIcon size={14} weight="bold" aria-hidden />
      {children}
    </button>
  );
}
