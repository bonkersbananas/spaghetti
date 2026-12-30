import type { ComponentPropsWithRef, PointerEvent, ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { Icon } from "./icons";

export type ChipTone = "neutral" | "tomato" | "basil" | "semolina";

const tones: Record<ChipTone, string> = {
  neutral: "bg-ink/6 text-ink-soft",
  tomato: "bg-tomato-soft text-tomato-ink",
  basil: "bg-basil-soft text-basil-ink",
  semolina: "bg-semolina-soft text-semolina-ink",
};

/** A suggestion that comes along if taken (Claude's tags from the photo): outlined, no fill, until it is picked. */
const suggestedTones: Record<ChipTone, string> = {
  neutral: "border border-dashed border-ink/30 text-ink-soft",
  tomato: "border border-dashed border-tomato/60 text-tomato-ink",
  basil: "border border-dashed border-basil/60 text-basil-ink",
  semolina: "border border-dashed border-semolina/70 text-semolina-ink",
};

const shape = "inline-flex shrink-0 items-center gap-1.5 font-semibold";
/**
 * Words that may be a whole sentence (someone's own reason) wrap at about 34 characters, never wider than their row.
 * `rounded-chip` is half a one-line chip's height or more, so one line is a pill and two read as a soft box. `h-fit`
 * keeps a short neighbour from stretching to a long one's height.
 */
const wraps = "h-fit max-w-full rounded-chip text-left whitespace-normal";
const base = `${shape} ${wraps} min-h-7 px-2.5 py-1 text-small md:min-h-6 md:py-0.75`;
const small = `${shape} rounded-pill h-5 px-1.5 text-caption md:h-6 md:px-2.5 md:text-small`;

interface ChipProps {
  tone?: ChipTone;
  icon?: Icon;
  /** Outlined instead of filled: a suggestion, not yet anyone's choice. */
  suggested?: boolean;
  /** Smaller on a phone, for the corner of a small tile (a spool's slot beside its disc); the usual size from `md`. */
  corner?: boolean;
  /** Drawn over a photo: the neutral tone is dark glass (veil) like every badge over a photo, since its 6 % tint would let the picture through. */
  onPhoto?: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * A chip's words in a box of their own, so a sentence wraps at about 34 characters. A `long` one (over 30: someone's own
 * sentence, not a tag's word or two) is a step lighter, as two in semibold tomato read as alerts. A chip does this to
 * bare words by itself; one with more than words in it (a suffix, a word for screen readers) wraps them in this.
 */
export const Words = ({ children, long }: { children: ReactNode; long?: boolean }) => (
  <span className={cn("max-w-[34ch] min-w-0 wrap-anywhere", long && "font-medium text-pretty")}>{children}</span>
);
const words = (children: ReactNode) =>
  typeof children === "string" ? <Words long={children.length > 30}>{children}</Words> : children;

/** A label: status, material, tag. Static; for filters use ToggleChip. */
export function Chip({
  tone = "neutral",
  icon: IconComponent,
  suggested,
  corner,
  onPhoto,
  children,
  className,
}: ChipProps) {
  return (
    <span
      className={cn(
        corner ? small : base,
        suggested
          ? suggestedTones[tone]
          : onPhoto && tone === "neutral"
            ? "bg-veil text-on-veil backdrop-blur-md"
            : tones[tone],
        className,
      )}
    >
      {IconComponent && <IconComponent size={14} weight="bold" className="shrink-0" aria-hidden />}
      {words(children)}
    </span>
  );
}

interface ToggleChipProps extends Omit<ComponentPropsWithRef<"button">, "children"> {
  /** Whether it is on. Leave out for a chip that only does something (no pressed state to announce). */
  selected?: boolean;
  icon?: Icon;
  /** How it looks when picked: ink (filters), or a tone for tags (a failure in tomato, a success in basil). */
  tone?: ChipTone;
  /** Starts with a picture (a spool disc, a swatch) that sits closer to the edge than a word would. */
  lead?: boolean;
  /**
   * `quiet`: words with no chip around them until picked, for a filter that must sit in running text (Ideas' filters are plain chips); picked, the same ink pill as a picked chip, tight around the label and count. With a `tone` other than neutral it is a status instead (Up next, My wishlist on an idea): picked, the tone's soft fill. `add`: not one more choice but the way to write your own, after the choices: a hairline
   * outline around faint words, no fill.
   */
  appearance?: "chip" | "quiet" | "add";
  /** How many it would show, after the label: faint at rest, in the pill's own ink once picked. */
  count?: number;
  /**
   * Offered by Claude or the printer and not picked yet: the dashed outline in its tone that marks what a tap
   * accepts (as `Chip suggested`), no fill. Picked, it looks like any picked chip.
   */
  suggested?: boolean;
  children: ReactNode;
}

const selectedTones: Record<ChipTone, string> = {
  neutral: "bg-select text-on-select",
  tomato: "bg-tomato-soft text-tomato-ink ring-1 ring-inset ring-tomato/40",
  basil: "bg-basil-soft text-basil-ink ring-1 ring-inset ring-basil/40",
  semolina: "bg-semolina-soft text-semolina-ink ring-1 ring-inset ring-semolina/50",
};

/**
 * A toggle offered by Claude or the printer, not picked yet: the suggested outcome tile's look (Outcome.tsx), a
 * dashed ring in the tone around ink-soft words, no fill, so it never reads as picked.
 */
const suggestedToggleTones: Record<ChipTone, string> = {
  neutral: "border-ink/30",
  tomato: "border-tomato",
  basil: "border-basil/70",
  semolina: "border-semolina",
};

/** A quiet toggle that is on and has a status colour (Up next, My wishlist): the tone's soft fill, no ring, never the ink pill that means "picked filter". */
const quietSelectedTones: Record<ChipTone, string> = {
  neutral: "bg-ink/8 text-ink",
  tomato: "bg-tomato-soft text-tomato-ink",
  basil: "bg-basil-soft text-basil-ink",
  semolina: "bg-semolina-soft text-semolina-ink",
};

/** A chip people tap to filter or pick. Without `selected` it is a button that adds something (a spool for a filament, a kind of change). */
export function ToggleChip({
  selected,
  icon: IconComponent,
  tone = "neutral",
  lead,
  appearance = "chip",
  count,
  suggested = false,
  children,
  className,
  ...props
}: ToggleChipProps) {
  const quiet = appearance === "quiet";
  return (
    <button
      type="button"
      data-roving=""
      aria-pressed={selected}
      className={cn(
        base,
        "pressable focus-ring touch-target relative",
        // An unpicked suggestion's 2 px dashed border comes out of its padding (border-box, fixed height), so it is
        // exactly as wide as when it is picked: a tap never moves the chips after it.
        quiet
          ? "h-7 px-2.5"
          : cn(
              "min-h-9 py-1.5 md:min-h-8 md:py-1",
              lead ? "gap-2 pr-3.5 pl-2" : suggested && !selected ? "px-3" : "px-3.5",
            ),
        selected
          ? quiet && tone !== "neutral"
            ? quietSelectedTones[tone]
            : selectedTones[tone]
          : quiet
            ? "text-ink-soft hover:bg-ink/5 hover:text-ink"
            : suggested
              ? cn("text-ink-soft hover:text-ink border-2 border-dashed", suggestedToggleTones[tone])
              : appearance === "add"
                ? "text-ink-faint hover:text-ink ring-ink/10 ring-1 ring-inset"
                : "bg-cream text-ink-soft shadow-soft hover:text-ink",
        className,
      )}
      {...props}
    >
      {IconComponent && (
        <IconComponent size={16} weight={selected ? "fill" : "regular"} className="shrink-0" aria-hidden />
      )}
      {words(children)}
      {count !== undefined && (
        <span className={cn("tabular font-medium", selected ? "opacity-70" : "text-ink-faint")}>{count}</span>
      )}
    </button>
  );
}

/**
 * A long row of choices cut short: the first `visible` plus any that are
 * picked, so a pick never hides, and the rest behind a "N more" chip
 * (`MoreChip`). Pass `expanded` once that chip was tapped. Shared by the tag
 * pickers and the spool page's Material and Finish rows.
 */
export function collapseChips<T>(
  items: readonly T[],
  { visible, picked, expanded }: { visible: number; picked: (item: T) => boolean; expanded: boolean },
): { shown: T[]; hidden: number } {
  const shown = expanded ? [...items] : items.filter((item, index) => index < visible || picked(item));
  return { shown, hidden: items.length - shown.length };
}

/**
 * "4 more": opens what `collapseChips` left out. A control, not one more choice: words and a caret with no pill, so
 * it never reads as a tag.
 */
export function MoreChip({
  hidden,
  onClick,
  onPointerDown,
  small,
}: {
  hidden: number;
  /** As tall as the small pills of names (`NameChips`), so its row keeps their rhythm; the hit area stays 44 px. */
  small?: boolean;
  onClick: () => void;
  /** A field's line that it belongs to keeps the focus (`TagField`'s offers). */
  onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      onPointerDown={onPointerDown}
      className={cn(
        "pressable focus-ring touch-target text-small text-ink-soft hover:text-ink rounded-pill relative inline-flex shrink-0 items-center gap-1 px-2 font-semibold",
        small ? "h-7 md:h-6" : "h-9 md:h-8",
      )}
    >
      {hidden} more
      {/* A small caret drawn here: an icon component would add to every screen's first load. */}
      <svg
        viewBox="0 0 16 16"
        width="14"
        height="14"
        aria-hidden
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m4 6 4 4 4-4" />
      </svg>
    </button>
  );
}
